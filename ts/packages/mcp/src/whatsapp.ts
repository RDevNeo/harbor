// The WhatsApp app (a linked device of the user's personal account): `harbor app whatsapp`, the
// MCP server an agent's turn runs, relays tool calls to the host (whatsapphost.ts), which starts
// when needed. Also what the Settings card, the hub's phone routes and the app's keeper use.
import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, rmSync } from "node:fs";
import { createConnection } from "node:net";
import type { Readable, Writable } from "node:stream";
import { createInterface } from "node:readline";
import type { Pending } from "./apps.ts";
import { selfCommand } from "./appsetup.ts";
import * as setup from "./whatsappsetup.ts";
import { phoneOf } from "./whatsappstore.ts";
import { askRemote, claimHere, remoteOf } from "./remotehost.ts";
import { INSTRUCTIONS, tools } from "./whatsapptools.ts";

export const NAME = setup.NAME;
export const HOST = setup.HOST;
export { INSTRUCTIONS };

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** One request to the host, if it's running. */
export function ask(req: Obj, waitMs: number, sock = setup.socket()): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const s = createConnection({ path: sock });
    let buf = "";
    let done = false;
    const finish = (f: () => void): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      s.destroy();
      f();
    };
    const timer = setTimeout(() => finish(() => reject(new Error("WhatsApp didn't answer in time."))), waitMs);
    const answer = (): void => {
      let v: Obj;
      try {
        v = obj(JSON.parse(buf));
      } catch {
        return finish(() => reject(new Error("WhatsApp's host stopped.")));
      }
      if (v.ok === true) finish(() => resolve(v.result ?? null));
      else finish(() => reject(new Error(str(v.error) ?? "WhatsApp failed.")));
    };
    s.setEncoding("utf8");
    s.once("connect", () => s.write(`${JSON.stringify(req)}\n`));
    s.on("data", (d: string) => {
      buf += d;
      const i = buf.indexOf("\n");
      if (i >= 0) {
        buf = buf.slice(0, i);
        answer();
      }
    });
    s.once("end", answer);
    s.once("error", (e) => finish(() => reject(e)));
  });
}

const canConnect = (sock = setup.socket()): Promise<boolean> =>
  new Promise((resolve) => {
    const s = createConnection({ path: sock });
    s.once("connect", () => {
      s.destroy();
      resolve(true);
    });
    s.once("error", () => resolve(false));
  });

/** Starts the host, detached, with only what it needs of this process's environment. */
function spawnHost(): void {
  const cmd = selfCommand();
  const exe = cmd?.[0];
  if (cmd === undefined || exe === undefined) throw new Error("Can't find Hub's binary.");
  const log = openSync(setup.logPath(), "a", 0o600);
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && (["HOME", "PATH", "LANG", "TZ", "HARBOR_DATA_DIR", "HARBOR_HOME", "SSL_CERT_FILE"].includes(k) || k.startsWith("XDG_") || k.startsWith("HARBOR_WHATSAPP_"))) env[k] = v;
  }
  try {
    const child = spawn(exe, [...cmd.slice(1), "app", HOST], { env, detached: true, stdio: ["ignore", "ignore", log] });
    child.on("error", () => {});
    child.unref();
  } finally {
    closeSync(log);
  }
}

/** Another PC of the account runs WhatsApp now (the vault's lease): its mesh address, or undefined. */
export const remote = () => remoteOf(setup.root());

/** One request to the host, started if it wasn't; on the PC that runs it, when that's another. */
export async function request(req: Obj, waitMs: number): Promise<unknown> {
  const r = remote();
  if (r) return askRemote(NAME, r, req, waitMs);
  return requestHere(req, waitMs);
}

/** One request to this PC's own host, started if it wasn't (also what `/mesh/v1/app` runs for the account's other PCs). */
export async function requestHere(req: Obj, waitMs: number): Promise<unknown> {
  if (!(await canConnect())) {
    spawnHost();
    const until = Date.now() + 15_000;
    while (!(await canConnect())) {
      if (Date.now() > until) throw new Error("WhatsApp's host didn't start.");
      await sleep(50);
    }
  }
  return ask(req, waitMs);
}

/**
 * A link with no WhatsApp, for screenshots (scripts/shot --env HARBOR_FAKE_WHATSAPP=…): "qr" shows a
 * link waiting for the phone, "linked" a linked account; "rig" starts unlinked and follows Sign in,
 * Cancel and Sign out, and its QR "is scanned" after 20 s (the phone rig, ts/rig/phonehub.ts).
 */
const fakeMode = (): string | undefined => {
  const m = process.env.HARBOR_FAKE_WHATSAPP || undefined;
  if (m !== "rig") return m;
  if (rigMode === "qr" && Date.now() - rigSince > 20_000) rigMode = "linked";
  return rigMode;
};
let rigMode = "idle";
let rigSince = 0;
const rigTo = (m: string): void => {
  rigMode = m;
  rigSince = Date.now();
};
/** The made-up account of the fakes (+1 555 123 4567). */
const FAKE_JID = "15551234567@s.whatsapp.net";

function fakeStatus(mode: string): Obj {
  if (mode === "idle") return { phase: "idle", linked: false, account: null, pairing: null, error: null, sync: "", busy: 0 };
  const linkedNow = mode === "linked";
  return {
    phase: linkedNow ? "open" : "pairing",
    linked: linkedNow,
    account: linkedNow ? { jid: FAKE_JID, name: "Sam" } : null,
    pairing: linkedNow ? null : { qr: "https://wa.me/settings/linked_devices#2@not-a-real-link-code-made-up-for-a-screenshot", code: null, note: "Scan with WhatsApp" },
    error: null,
    sync: "",
    busy: 0,
  };
}

export const signedIn = (): boolean => (fakeMode() !== undefined ? fakeMode() === "linked" : remote()?.account ? true : setup.linked() !== undefined);

/**
 * A number as people write it: "+1 555 123 4567", "+55 21 98765 4321", else the country code
 * (by its first digits) and the rest in groups.
 */
export function formatPhone(phone: string): string {
  const d = phone.replace(/\D/g, "");
  if (d.length < 7) return phone;
  if (d.startsWith("1") && d.length === 11) return `+1 ${d.slice(1, 4)} ${d.slice(4, 7)} ${d.slice(7)}`;
  if (d.startsWith("55") && (d.length === 12 || d.length === 13)) {
    const n = d.slice(4);
    return `+55 ${d.slice(2, 4)} ${n.slice(0, n.length - 4)} ${n.slice(-4)}`;
  }
  const one = d[0] === "1" || d[0] === "7";
  const two = /^(2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58])/.test(d);
  const cc = d.slice(0, one ? 1 : two ? 2 : 3);
  const groups = d.slice(cc.length).match(/\d{1,4}(?=(\d{4})*$)/g) ?? [];
  return `+${cc} ${groups.join(" ")}`;
}

/** Who is linked, as the card says it: the number, else the name. */
function who(jid: string, name: string | undefined): string {
  const phone = phoneOf(jid);
  return phone !== undefined ? formatPhone(phone) : (name ?? "you");
}

export function accountName(): string | undefined {
  if (fakeMode() === "linked") return who(FAKE_JID, "Sam");
  const r = remote();
  if (r?.account) return r.account;
  const l = setup.linked();
  if (l === undefined) return undefined;
  return who(l.jid, l.name !== "" ? l.name : undefined);
}

/** The linked number's digits (Settings › Connections puts it with Persons' WhatsApp of the same number), or undefined. */
export function linkedNumber(): string | undefined {
  const digits = (p: string | undefined): string | undefined => p?.replace(/\D/g, "") || undefined;
  if (fakeMode() === "linked") return digits(phoneOf(FAKE_JID));
  const r = remote();
  if (r?.account) {
    const d = r.account.replace(/\D/g, "");
    return d.length >= 7 && /^[+\d\s()-]+$/.test(r.account) ? d : undefined;
  }
  const l = setup.linked();
  return l === undefined ? undefined : digits(phoneOf(l.jid));
}

/** The host's status, or what's known without it. Doesn't start anything. */
export async function status(): Promise<Obj> {
  const f = fakeMode();
  if (f !== undefined) return fakeStatus(f);
  const r = remote();
  try {
    // On the PC that runs it: its status, and where.
    if (r) return { ...obj(await askRemote(NAME, r, { op: "status" }, 5000)), host: r.pc.name };
    return obj(await ask({ op: "status" }, 3000));
  } catch (e) {
    if (r) return { phase: "remote", linked: r.account !== "", account: r.account === "" ? null : { jid: "", name: r.account }, pairing: null, error: e instanceof Error ? e.message : String(e), sync: "", busy: 0, host: r.pc.name };
    const l = setup.linked();
    return { phase: "stopped", linked: l !== undefined, account: l === undefined ? null : { jid: l.jid, name: l.name }, pairing: null, error: null, sync: "", busy: 0 };
  }
}

export type CardLine = { text: string; tone: 0 | 1 | 2 };

/**
 * The card's line, the same on the desktop and the phone (the hub sends it). Tone 1: in progress,
 * 2: trouble. Linked: "Signed in as +1 555 123 4567", like the other apps' cards; a link that isn't
 * up says so first ("Connecting… · +1 555…"), so the row keeps one line.
 */
export function cardLine(s: Obj, about: string): CardLine {
  const p = obj(s.pairing);
  if (s.pairing !== null && s.pairing !== undefined) return { text: str(p.note) ?? "Linking…", tone: 1 };
  const err = str(s.error);
  const acct = obj(s.account);
  if (s.linked !== true) return err !== undefined ? { text: err, tone: 2 } : { text: about, tone: 0 };
  const as = who(str(acct.jid) ?? "", str(acct.name));
  // Another PC of the account runs it: one link, one PC (WhatsApp would drop or ban a second copy of the keys).
  const host = str(s.host);
  if (host !== undefined) {
    if (str(s.phase) === "remote") return { text: `Signed in as ${as} · Runs on ${host}, which this PC can't reach now`, tone: 2 };
    return { text: `Signed in as ${as} · Runs on ${host}`, tone: str(s.phase) === "closed" ? 2 : 0 };
  }
  switch (str(s.phase)) {
    case "open":
      return str(s.sync) !== undefined ? { text: `Syncing chats (${String(s.sync)}) · ${as}`, tone: 1 } : { text: `Signed in as ${as}`, tone: 0 };
    case "connecting":
    case "installing":
      return { text: `Connecting… · ${as}`, tone: 1 };
    case "closed":
      return { text: `Offline, retrying · ${as}`, tone: 2 };
    default:
      return { text: `Signed in as ${as}`, tone: 0 };
  }
}

let lastCard: { at: number; s: Obj | undefined } | undefined;

/** The card's line, read off the UI thread every few seconds: answers from the last look. */
export function card(about: string, changed: () => void = () => {}): CardLine {
  if (lastCard === undefined || Date.now() - lastCard.at > 4000) {
    lastCard = { at: Date.now(), s: lastCard?.s };
    void status().then((s) => {
      lastCard = { at: lastCard?.at ?? Date.now(), s };
      changed();
    });
  }
  return lastCard.s === undefined ? { text: signedIn() ? `Signed in as ${accountName() ?? "you"}` : about, tone: 0 } : cardLine(lastCard.s, about);
}

const SHORT = 60_000;

/** Starts a link on this PC: its QR, for WhatsApp › Settings › Linked devices › Link a device. */
export async function link(): Promise<Obj> {
  if (process.env.HARBOR_FAKE_WHATSAPP === "rig") rigTo("qr");
  const f = fakeMode();
  if (f !== undefined) return fakeStatus(f);
  // Linked here, run here: the account's other PCs then reach it through this one.
  await claimHere(NAME);
  return obj(await request({ op: "link" }, SHORT));
}

export async function cancel(): Promise<void> {
  if (process.env.HARBOR_FAKE_WHATSAPP === "rig") return rigTo("idle");
  const r = remote();
  await (r ? askRemote(NAME, r, { op: "cancel" }, 15_000) : ask({ op: "cancel" }, 15_000)).catch(() => {});
}

/** Unlinks: WhatsApp drops this device and what Harbor stored of the account goes. */
export async function unlink(): Promise<void> {
  if (process.env.HARBOR_FAKE_WHATSAPP === "rig") return rigTo("idle");
  const r = remote();
  if (r) await askRemote(NAME, r, { op: "signout" }, 30_000);
  else if (await canConnect()) await ask({ op: "signout" }, 30_000);
  else {
    await request({ op: "signout" }, 30_000);
  }
}

export function signOut(): void {
  void unlink().catch(() => {});
}

/** The Settings card's link: follows the host until linked, putting the QR in `Pending`. */
export async function login(signal: AbortSignal, update: (p: Pending) => void): Promise<void> {
  await link();
  for (;;) {
    await sleep(400);
    if (signal.aborted) {
      await cancel();
      throw new Error("Linking was cancelled.");
    }
    if (signedIn()) return;
    const s = await status();
    const p = obj(s.pairing);
    if (s.pairing === null || s.pairing === undefined) {
      if (signedIn()) return;
      throw new Error(str(s.error) ?? "Linking stopped.");
    }
    const out: Pending = {};
    const qr = str(p.qr);
    const note = str(p.note);
    if (qr !== undefined) out.qr = qr;
    if (note !== undefined) out.note = note;
    update(out);
  }
}

/**
 * The app's keeper: a linked PC keeps its host (and so its link) running, so messages are stored
 * as they come and WhatsApp doesn't drop an idle device; the host's notices become Harbor
 * notifications. Returns what stops it.
 */
let hostGate: () => boolean = () => true;

/** Whether this PC may run its own host now (singlehost.ts: not while another PC of the account holds the lease, or while it's being taken). */
export function setHostGate(f: () => boolean): void {
  hostGate = f;
}

const mayHost = (): boolean => hostGate();

export function keep(notify: (n: { key: string; title: string; body: string }) => void, everyMs = 60_000): () => void {
  const look = (): void => {
    readNotices(notify);
    if (!signedIn() || remote() !== undefined || !mayHost()) return;
    void canConnect().then((up) => {
      if (!up && signedIn() && remote() === undefined && mayHost()) {
        try {
          spawnHost();
        } catch {
          // the next look tries again
        }
      }
    });
  };
  const first = setTimeout(look, 5000);
  const timer = setInterval(look, everyMs);
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}

function readNotices(notify: (n: { key: string; title: string; body: string }) => void): void {
  const p = setup.noticesPath();
  if (!existsSync(p)) return;
  let text = "";
  try {
    text = readFileSync(p, "utf8");
  } catch {
    return;
  }
  rmSync(p, { force: true });
  for (const l of text.split("\n")) {
    try {
      const n = obj(JSON.parse(l));
      notify({ key: str(n.key) ?? "whatsapp", title: str(n.title) ?? "WhatsApp", body: str(n.body) ?? "" });
    } catch {
      // a partial line
    }
  }
}

const NOT_LINKED = "WhatsApp isn't linked on this PC. The user links it in Hub: Settings › Connections › WhatsApp (Link for the AI on its card, PC or phone).";
const WAIT = 700_000;
const MAX_TEXT = 80_000;

export async function call(name: string, args: unknown): Promise<Obj> {
  if (!signedIn() && remote() === undefined) {
    if (!(await canConnect())) return { content: [{ type: "text", text: NOT_LINKED }], isError: name !== "status" };
  }
  try {
    const r = obj(await request({ op: "call", name, args: args ?? {} }, WAIT));
    const content = Array.isArray(r.content) ? r.content.map(obj) : [];
    for (const c of content) if (typeof c.text === "string" && c.text.length > MAX_TEXT) c.text = `${c.text.slice(0, MAX_TEXT)}\n…[cut: narrow the request]`;
    return { content, isError: r.isError === true };
  } catch (e) {
    return { content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true };
  }
}

/** Serves the tools on `input`/`output` until the agent's turn ends; calls run side by side (a wait mustn't hold the rest). */
export function serve(input: Readable, output: Writable, version = "0"): Promise<void> {
  const reply = (body: Obj): void => {
    output.write(`${JSON.stringify({ jsonrpc: "2.0", ...body })}\n`);
  };
  const lines = createInterface({ input });
  lines.on("line", (line) => {
    let req: Obj;
    try {
      req = obj(JSON.parse(line));
    } catch {
      return;
    }
    if (!("id" in req)) return;
    const id = req.id ?? null;
    const params = obj(req.params);
    switch (str(req.method) ?? "") {
      case "initialize":
        reply({ id, result: { protocolVersion: str(params.protocolVersion) ?? "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: NAME, version }, instructions: INSTRUCTIONS } });
        break;
      case "tools/list":
        reply({ id, result: { tools: tools() } });
        break;
      case "tools/call":
        void call(str(params.name) ?? "", params.arguments).then((r) => reply({ id, result: r }));
        break;
      case "ping":
        reply({ id, result: {} });
        break;
      default:
        reply({ id, error: { code: -32601, message: "unknown method" } });
    }
  });
  return new Promise((resolve) => lines.once("close", () => resolve()));
}

/** `harbor app whatsapp`. */
export const run = (version?: string): Promise<void> => serve(process.stdin, process.stdout, version);
