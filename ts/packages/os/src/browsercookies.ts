// A site's cookies from the user's own browser (Helium first, else Chrome, Chromium or Brave): how Hub takes over a
// sign-in the user already has (Instagram) without a password typed anywhere. Linux only for now: the cookie database
// is copied to a private temporary folder (the browser's profile is never opened or changed), read there, and its
// encrypted values decrypted with the browser's key from the desktop keyring (`secret-tool`, asked without blocking),
// else Chromium's built-in one. Values are only returned, never logged. macOS (the Keychain asks the user) and Windows
// (DPAPI) aren't done: `sources()` is empty there and `read()` says so.
import { spawn } from "node:child_process";
import { createDecipheriv, createHash, pbkdf2Sync } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configHome } from "./paths.ts";
import { platform } from "./platform.ts";

type Env = Record<string, string | undefined>;

/** A browser whose cookies can be read: its name, its profile folder under ~/.config, the keyring's names for its key. */
interface Source {
  name: string;
  dir: string;
  apps: string[];
}

const SOURCES: readonly Source[] = [
  { name: "Helium", dir: "net.imput.helium/Default", apps: ["helium", "chromium", "Helium"] },
  { name: "Google Chrome", dir: "google-chrome/Default", apps: ["chrome", "chromium"] },
  { name: "Chromium", dir: "chromium/Default", apps: ["chromium"] },
  { name: "Brave", dir: "BraveSoftware/Brave-Browser/Default", apps: ["brave", "chromium"] },
];

export interface Cookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  /** Seconds since the epoch; -1 for a session cookie. */
  expires: number;
  secure: boolean;
  httpOnly: boolean;
}

export class CookieError extends Error {
  constructor(
    readonly code: "unsupported" | "no_browser" | "not_signed_in" | "keyring" | "unreadable",
    message: string,
  ) {
    super(message);
  }
}

const sourceDir = (s: Source, env: Env): string => join(configHome(env), s.dir);

/** The browsers this PC has a cookie database for, Helium first (none off Linux). */
export function browsers(env: Env = process.env): string[] {
  if (platform(env) !== "linux") return [];
  return SOURCES.filter((s) => existsSync(join(sourceDir(s, env), "Cookies"))).map((s) => s.name);
}

/** The keyring's password for a browser's cookies (null: none, or no keyring), without blocking the thread. */
function keyringPassword(app: string): Promise<Buffer | null> {
  return new Promise((resolve) => {
    let out = Buffer.alloc(0);
    let done = false;
    const finish = (v: Buffer | null): void => {
      if (done) return;
      done = true;
      resolve(v);
    };
    try {
      const p = spawn("secret-tool", ["lookup", "application", app], { stdio: ["ignore", "pipe", "ignore"] });
      const t = setTimeout(() => {
        p.kill();
        finish(null);
      }, 10_000);
      p.stdout.on("data", (b: Buffer) => {
        out = Buffer.concat([out, b]);
      });
      p.on("error", () => finish(null));
      p.on("close", (code) => {
        clearTimeout(t);
        finish(code === 0 && out.length ? out : null);
      });
    } catch {
      finish(null);
    }
  });
}

const deriveKey = (password: Buffer | string): Buffer => pbkdf2Sync(password, "saltysalt", 1, 16, "sha1");

/** One encrypted value (v10/v11, AES-128-CBC), checked against its host's hash on newer databases; null when the key
 *  isn't the one. Exported for tests. */
export function decrypt(enc: Uint8Array, key: Buffer, hostKey: string, dbVersion: number): string | null {
  const buf = Buffer.from(enc);
  const prefix = buf.subarray(0, 3).toString();
  if (prefix !== "v10" && prefix !== "v11") return null;
  try {
    const d = createDecipheriv("aes-128-cbc", key, Buffer.alloc(16, " "));
    let plain = Buffer.concat([d.update(buf.subarray(3)), d.final()]);
    if (dbVersion >= 24) {
      const h = createHash("sha256").update(hostKey).digest();
      if (plain.length < 32 || !plain.subarray(0, 32).equals(h)) return null;
      plain = plain.subarray(32);
    }
    const s = plain.toString("utf8");
    return /^[\x20-\x7e]*$/.test(s) ? s : null;
  } catch {
    return null;
  }
}

type Row = { host_key: string; name: string; value: string; encrypted_value: Uint8Array | null; path: string; expires_utc: bigint | number; has_expires: bigint | number; is_secure: bigint | number; is_httponly: bigint | number; top_frame_site_key?: string | null };

/** The rows of the hosts that match, from a private copy of the database (removed after). */
async function rowsOf(dir: string, host: RegExp): Promise<{ rows: Row[]; dbVersion: number }> {
  const tmp = await mkdtemp(join(tmpdir(), "hub-cookies-"));
  try {
    for (const f of ["Cookies", "Cookies-journal", "Cookies-wal"]) if (existsSync(join(dir, f))) await copyFile(join(dir, f), join(tmp, f));
    const { Database } = await import("bun:sqlite");
    const db = new Database(join(tmp, "Cookies"), { readonly: true, safeIntegers: true });
    try {
      const v = db.query("SELECT value FROM meta WHERE key='version'").get() as { value?: unknown } | null;
      const rows = (db.query("SELECT * FROM cookies").all() as Row[]).filter((r) => host.test(String(r.host_key).replace(/^\./, "")));
      return { rows, dbVersion: Number(v?.value ?? 0) };
    } finally {
      db.close();
    }
  } catch (e) {
    throw new CookieError("unreadable", `The browser's cookies couldn't be read: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** Whether a browser has a cookie by that name for those hosts (no values read, nothing decrypted). */
export async function has(browser: string, host: RegExp, names: readonly string[], env: Env = process.env): Promise<boolean> {
  const s = SOURCES.find((x) => x.name.toLowerCase() === browser.toLowerCase());
  if (!s || platform(env) !== "linux") return false;
  const dir = sourceDir(s, env);
  if (!existsSync(join(dir, "Cookies"))) return false;
  try {
    const { rows } = await rowsOf(dir, host);
    return rows.some((r) => names.includes(String(r.name)));
  } catch {
    return false;
  }
}

/**
 * The live cookies of the hosts that match (`host` is tested on the domain without its leading dot), decrypted, from a
 * browser by name ("Helium", "Google Chrome", "Chromium", "Brave"). Throws a CookieError that says what to do.
 */
export async function read(browser: string, host: RegExp, env: Env = process.env, now = Date.now()): Promise<Cookie[]> {
  if (platform(env) !== "linux") throw new CookieError("unsupported", "Importing a browser's sign-in works on Linux only for now");
  const s = SOURCES.find((x) => x.name.toLowerCase() === browser.toLowerCase());
  if (!s) throw new CookieError("no_browser", `Unknown browser: ${browser}`);
  const dir = sourceDir(s, env);
  if (!existsSync(join(dir, "Cookies"))) throw new CookieError("no_browser", `${s.name} isn't on this PC (no cookies found)`);
  const { rows, dbVersion } = await rowsOf(dir, host);
  const enc = rows.filter((r) => r.encrypted_value && r.encrypted_value.length);
  const keys: Buffer[] = [];
  // (HARBOR_NO_KEYCHAIN: no keyring asked, Chromium's built-in key only: tests)
  for (const app of env.HARBOR_NO_KEYCHAIN ? [] : s.apps) {
    const pw = await keyringPassword(app);
    if (pw) keys.push(deriveKey(pw));
  }
  keys.push(deriveKey("peanuts"));
  const key = keys.find((k) => enc.every((r) => decrypt(r.encrypted_value!, k, String(r.host_key), dbVersion) !== null));
  if (enc.length && !key) throw new CookieError("keyring", `${s.name}'s cookies couldn't be read: unlock the desktop keyring and try again`);
  const out: Cookie[] = [];
  for (const r of rows) {
    const value = r.encrypted_value?.length ? decrypt(r.encrypted_value, key!, String(r.host_key), dbVersion) : String(r.value ?? "");
    const exp = Number(r.expires_utc);
    const expires = Number(r.has_expires) && exp ? Math.floor(exp / 1e6 - 11644473600) : -1;
    if (value === null || (expires !== -1 && expires * 1000 < now) || r.top_frame_site_key) continue;
    out.push({ name: String(r.name), value, domain: String(r.host_key), path: String(r.path || "/"), expires, secure: !!Number(r.is_secure), httpOnly: !!Number(r.is_httponly) });
  }
  return out;
}
