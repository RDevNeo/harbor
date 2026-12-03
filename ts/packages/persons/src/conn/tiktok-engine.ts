// Hub's TikTok engine (../../tiktok/engine.mjs) as a child process: Playwright driving the logged-in tiktok.com messages
// page in the user's own browser build, headless. It runs apart from Hub's process because a browser and its pipes don't
// belong on the window's thread (a page load is seconds of work, a hang or crash there must not touch Hub), and because
// the browser profile can be held by one process only: the engine opens it for a command and lets it go after a minute
// idle, so the agents' tiktok tool (which shares the profile and the pacing file) gets its turn.
//
// The engine's files ship inside Hub's bundle and are installed once per version into <hub data>/apps/tiktok/engine-<sum>
// (`bun install --frozen-lockfile`: playwright-core alone, pinned with its hash; no browser is downloaded, it uses the
// user's own). Hub's runtime runs it as Bun. Commands are JSON lines on stdin, answers on stdout, its log in
// <hub data>/apps/tiktok/engine.log. One engine for every TikTok connection of this Hub (`sharedEngine`): never two
// processes over one profile.
import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { paths } from "@harbor/os";
import { dataDir, privateDir } from "@harbor/store";
import ENGINE from "../../tiktok/engine.mjs" with { type: "text" };
import LOCK_FILE from "../../tiktok/bun.lock" with { type: "text" };

type Json = Record<string, unknown>;
// (imported as text: Bun's types would call it the parsed lockfile)
const LOCK = LOCK_FILE as unknown as string;
const obj = (v: unknown): Json => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {});

/** The engine's package.json (the same as ../../tiktok/package.json; a test checks they match). */
export const ENGINE_PACKAGE = {
  name: "hub-tiktok-engine",
  version: "1.0.0",
  private: true,
  description: "Hub's TikTok engine: the logged-in tiktok.com messages page, driven headless with Playwright",
  type: "module",
  main: "engine.mjs",
  dependencies: { "playwright-core": "1.65.2" },
};

/** Where the engine keeps the browser profile and the pacing file: the tiktok tool's own folder, shared with it. */
export const tiktokDataDir = (): string => process.env.HUB_TIKTOK_DIR ?? join(paths.dataHome(), "tiktok-mcp");

/** An engine's answer that says no: its code (not_logged_in, captcha, profile_in_use, chat_not_found, paced…). */
export class TtError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** The engine as the connection sees it (a test's stand-in implements it too). */
export interface TtEngine {
  request(op: string, args?: Json, waitMs?: number): Promise<Json>;
  stop(): Promise<void>;
}

function root(): string {
  return privateDir(join(privateDir(join(dataDir(), "apps")), "tiktok"));
}

/** The engine installed for this version of Hub (once): its folder. */
async function ensureEngine(): Promise<string> {
  const sum = createHash("sha256").update(ENGINE).update(LOCK).update(JSON.stringify(ENGINE_PACKAGE)).digest("hex").slice(0, 12);
  const r = root();
  const target = join(r, `engine-${sum}`);
  if (existsSync(join(target, ".installed"))) return target;
  const tmp = `${target}.tmp-${process.pid}`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true, mode: 0o700 });
  try {
    writeFileSync(join(tmp, "engine.mjs"), ENGINE, { mode: 0o600 });
    writeFileSync(join(tmp, "bun.lock"), LOCK, { mode: 0o600 });
    writeFileSync(join(tmp, "package.json"), `${JSON.stringify(ENGINE_PACKAGE, null, 2)}\n`, { mode: 0o600 });
    // the lockfile pins the one package and its hash; no install scripts run (no browser download: it uses the user's)
    await run(["install", "--frozen-lockfile", "--production", "--ignore-scripts", "--no-progress"], tmp, 300_000);
    writeFileSync(join(tmp, ".installed"), new Date().toISOString());
    for (const n of readdirSync(r)) if (/^engine-[0-9a-f]+$/.test(n) && n !== `engine-${sum}`) rmSync(join(r, n), { recursive: true, force: true });
    try {
      renameSync(tmp, target);
    } catch (e) {
      if (!existsSync(join(target, ".installed"))) throw e;
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return target;
}

const bun = (): { exe: string; env: Record<string, string> } => ({ exe: process.env.HARBOR_TIKTOK_BUN ?? process.execPath, env: { BUN_BE_BUN: "1" } });

function run(args: string[], cwd: string, ms: number): Promise<void> {
  const b = bun();
  return new Promise((resolve, reject) => {
    const child = spawn(b.exe, args, { cwd, env: { ...process.env, ...b.env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d: Buffer) => void (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => void (out += d.toString()));
    const timer = setTimeout(() => child.kill("SIGKILL"), ms);
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`Hub couldn't install its TikTok engine: ${out.trim().split("\n").slice(-2).join(" ") || `exit ${code}`}`));
    });
  });
}

/** The engine process, started on the first request and again after it ends. */
export class ChildTtEngine implements TtEngine {
  private child: ChildProcess | undefined;
  private starting: Promise<ChildProcess> | undefined;
  private next = 1;
  private readonly waiting = new Map<number, { ok: (r: Json) => void; no: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();

  constructor(private readonly say: (s: string) => void = () => {}) {}

  private async spawnChild(): Promise<ChildProcess> {
    const dir = await ensureEngine();
    const b = bun();
    const logFile = join(root(), "engine.log");
    const log = openSync(logFile, "a", 0o600);
    // Hub's environment (the keyring's session bus for the cookie import, the user's folders), without anything that
    // looks like a secret
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/TOKEN|SECRET|PASSWORD|API_KEY|_KEY$/i.test(k)) env[k] = v;
    Object.assign(env, b.env);
    const child = spawn(b.exe, [join(dir, "engine.mjs"), tiktokDataDir()], { cwd: dir, env, stdio: ["pipe", "pipe", log] });
    closeSync(log);
    child.on("error", (e) => this.say(`tiktok engine: ${e.message}`));
    child.on("exit", () => {
      if (this.child === child) this.child = undefined;
      for (const [, w] of this.waiting) {
        clearTimeout(w.timer);
        w.no(new TtError("engine_stopped", "TikTok's engine stopped"));
      }
      this.waiting.clear();
    });
    createInterface({ input: child.stdout as NodeJS.ReadableStream }).on("line", (l) => {
      let v: Json;
      try {
        v = obj(JSON.parse(l));
      } catch {
        return;
      }
      const w = typeof v.id === "number" ? this.waiting.get(v.id) : undefined;
      if (!w) return;
      this.waiting.delete(v.id as number);
      clearTimeout(w.timer);
      if (v.ok === true) w.ok(obj(v.result));
      else w.no(new TtError(typeof v.code === "string" ? v.code : "error", typeof v.error === "string" && v.error ? v.error : "TikTok failed"));
    });
    this.child = child;
    return child;
  }

  private async ensure(): Promise<ChildProcess> {
    if (this.child && this.child.exitCode === null) return this.child;
    this.starting ??= this.spawnChild().finally(() => (this.starting = undefined));
    return this.starting;
  }

  async request(op: string, args: Json = {}, waitMs = 180_000): Promise<Json> {
    const child = await this.ensure();
    const id = this.next++;
    return new Promise((ok, no) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        no(new TtError("timeout", "TikTok didn't answer in time"));
      }, waitMs);
      this.waiting.set(id, { ok, no, timer });
      child.stdin?.write(`${JSON.stringify({ ...args, id, op })}\n`);
    });
  }

  async stop(): Promise<void> {
    const child = this.child;
    if (!child) return;
    child.stdin?.write(`${JSON.stringify({ id: 0, op: "stop" })}\n`);
    await new Promise<void>((r) => {
      if (child.exitCode !== null) return r();
      const t = setTimeout(() => {
        child.kill("SIGKILL");
        r();
      }, 5000);
      child.once("exit", () => {
        clearTimeout(t);
        r();
      });
    });
  }
}

let shared: ChildTtEngine | null = null;
/** This Hub's one engine (one browser profile: never two processes over it). */
export function sharedEngine(say?: (s: string) => void): ChildTtEngine {
  shared ??= new ChildTtEngine(say);
  return shared;
}
