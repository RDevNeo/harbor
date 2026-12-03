// A site's cookies from the user's browser (browsercookies.ts): a made-up Chromium cookie database in a made-up
// config folder, encrypted the way Chromium does on Linux without a keyring ("peanuts"): read from a copy (the
// browser's own file is never changed), decrypted, only the hosts asked for, expired ones left out.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createCipheriv, createHash, pbkdf2Sync } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browsers, decrypt, has, read } from "../src/browsercookies.ts";

let home = "";
let env: Record<string, string> = {};
const key = pbkdf2Sync("peanuts", "saltysalt", 1, 16, "sha1");
const enc = (host: string, value: string): Buffer => {
  const c = createCipheriv("aes-128-cbc", key, Buffer.alloc(16, " "));
  const plain = Buffer.concat([createHash("sha256").update(host).digest(), Buffer.from(value)]);
  return Buffer.concat([Buffer.from("v10"), c.update(plain), c.final()]);
};
// Chromium's time: microseconds since 1601
const chromeTime = (ms: number): number => (ms / 1000 + 11644473600) * 1e6;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "hub-cookies-test-"));
  env = { XDG_CONFIG_HOME: join(home, ".config"), HOME: home, HARBOR_NO_KEYCHAIN: "1", HARBOR_TEST_PLATFORM: "linux" };
  const dir = join(home, ".config", "net.imput.helium", "Default");
  mkdirSync(dir, { recursive: true });
  const db = new Database(join(dir, "Cookies"));
  db.run("CREATE TABLE meta (key TEXT, value TEXT)");
  db.run("INSERT INTO meta VALUES ('version', '24')");
  db.run("CREATE TABLE cookies (host_key TEXT, top_frame_site_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, has_expires INTEGER, samesite INTEGER)");
  const add = (host: string, name: string, value: string, expiresMs: number | null) =>
    db.run("INSERT INTO cookies VALUES (?, '', ?, '', ?, '/', ?, 1, 1, ?, 0)", [host, name, enc(host, value), expiresMs === null ? 0 : chromeTime(expiresMs), expiresMs === null ? 0 : 1]);
  add(".instagram.com", "sessionid", "1001%3Aabcdefghijkl%3A1", Date.now() + 86_400_000);
  add(".instagram.com", "ds_user_id", "1001", Date.now() + 86_400_000);
  add(".instagram.com", "old", "gone", Date.now() - 1000);
  add(".instagram.com", "csrftoken", "tok", null);
  add(".example.com", "sessionid", "not-this", Date.now() + 86_400_000);
  db.close();
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

test("the browsers that have a cookie database here, and whether one has a session (nothing decrypted)", async () => {
  expect(browsers(env)).toEqual(["Helium"]);
  expect(await has("Helium", /(^|\.)instagram\.com$/, ["sessionid"], env)).toBe(true);
  expect(await has("Helium", /(^|\.)tiktok\.com$/, ["sessionid"], env)).toBe(false);
  expect(await has("Brave", /(^|\.)instagram\.com$/, ["sessionid"], env)).toBe(false);
  expect(browsers({ ...env, HARBOR_TEST_PLATFORM: "darwin" })).toEqual([]);
});

test("a site's live cookies, decrypted, from a copy: the browser's file stays as it was", async () => {
  const file = join(home, ".config", "net.imput.helium", "Default", "Cookies");
  const before = [statSync(file).mtimeMs, readFileSync(file).toString("base64")];
  const got = await read("Helium", /(^|\.)instagram\.com$/, env);
  expect(got.map((c) => [c.name, c.value, c.domain]).sort()).toEqual([
    ["csrftoken", "tok", ".instagram.com"],
    ["ds_user_id", "1001", ".instagram.com"],
    ["sessionid", "1001%3Aabcdefghijkl%3A1", ".instagram.com"],
  ]);
  expect(got.find((c) => c.name === "csrftoken")!.expires).toBe(-1);
  expect([statSync(file).mtimeMs, readFileSync(file).toString("base64")]).toEqual(before);
  await expect(read("Brave", /x/, env)).rejects.toThrow("Brave isn't on this PC");
  await expect(read("Helium", /x/, { ...env, HARBOR_TEST_PLATFORM: "darwin" })).rejects.toThrow("Linux only");
});

test("a value that isn't for its host (or another key) isn't taken", () => {
  expect(decrypt(enc(".instagram.com", "x"), key, ".instagram.com", 24)).toBe("x");
  expect(decrypt(enc(".instagram.com", "x"), key, ".evil.com", 24)).toBeNull();
  expect(decrypt(enc(".instagram.com", "x"), pbkdf2Sync("other", "saltysalt", 1, 16, "sha1"), ".instagram.com", 24)).toBeNull();
});
