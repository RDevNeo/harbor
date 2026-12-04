// Discord accounts on Discord Host: one client per account, shared by everything that uses it, over one channel per PC.
// Headquarters' rules (its daemon's discord.ts): who's signed in is checked before each write, writes go one at a time,
// and a write is never made again by itself.
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { lock } from "@harbor/os";
import { Channel, HostError, machinesFile, OFFLINE, readMachine, sshCommand, type ChannelOptions, type RelayHost } from "./channel.ts";
import { Pace, paceFile, Paced, type PaceKind } from "./pace.ts";
import { isMine, REFUSED_PORTS, type Account, type Registry, type Runtime } from "./registry.ts";
import { READS, SHARED } from "./relay.ts";

const CALL_MS = 90_000;
/** Answers come this much later than the relay's own limit at most. */
const SLACK_MS = 10_000;
/** The relay's look at who the chat is with, before a send, takes this long at most. */
const RECIPIENT_MS = 45_000;
/** The slowest upload still waited for. */
const SLOWEST_BYTES_PER_S = 250_000;
/** Between two reads of Discord's API (Headquarters' READ_GAP_MS). */
export const READ_GAP_MS = 400;
/** Between two of the sign-in page's pictures. */
const PICTURE_GAP_MS = 3000;
const PUT_BYTES = 256 * 1024;

export type HostState = "ready" | "login" | "captcha" | "wrong" | "loading" | "down" | "offline" | "setup";
export interface HostStatus {
  state: HostState;
  /** What to say about it ("" when ready). */
  note: string;
}

const NOTES: Record<HostState, string> = {
  ready: "",
  login: "Sign in on the MacBook",
  captcha: "Discord wants a captcha: solve it in Discord's window on the MacBook",
  wrong: "Discord on the MacBook is signed in to another account, so this one isn't used",
  loading: "Discord is loading on the MacBook",
  down: "Discord isn't running on the MacBook",
  offline: OFFLINE,
  setup: "This account's Discord isn't set up here",
};
export const noteOf = (state: HostState): string => NOTES[state];

/** A failure in the user's words. `unsure`: it may have been done. */
export function hostFailure(e: unknown): { error: string; unsure: boolean; state: HostState | null } {
  if (!(e instanceof HostError)) return { error: e instanceof Error ? e.message : String(e), unsure: false, state: null };
  const state = Object.hasOwn(NOTES, e.code) && e.code !== "ready" ? (e.code as HostState) : null;
  return { error: state ? NOTES[state] : e.message, unsure: e.sent && e.code !== "refused", state };
}

export interface HostCall {
  ms?: number;
  signal?: AbortSignal;
}

export interface HostFile {
  name: string;
  data: Uint8Array;
}

export interface HostMe {
  id: string;
  username: string;
  name: string;
}

/** One Discord account. */
export class HostClient {
  private writes: Promise<unknown> = Promise.resolve();
  private reads: Promise<unknown> = Promise.resolve();
  private readAt = 0;
  private pictureAt = 0;
  private readonly seen = new Set<(s: HostStatus) => void>();
  /** As it was last. */
  last: HostStatus | null = null;

  constructor(
    readonly me: HostMe,
    /** Someone else's: used for less (relay.ts SHARED), never signed in from Hub. */
    readonly shared: boolean,
    private readonly key: string,
    private readonly channel: Channel,
    readonly pace: Pace,
    private readonly lockFile: string,
  ) {}

  /** Every status this account turns out to have, whoever asked. */
  onStatus(f: (s: HostStatus) => void): () => void {
    this.seen.add(f);
    return () => this.seen.delete(f);
  }

  private tell(state: HostState): HostStatus {
    const s = { state, note: NOTES[state] };
    this.last = s;
    for (const f of [...this.seen]) f(s);
    return s;
  }

  can(tool: string): boolean {
    return !this.shared || (SHARED as readonly string[]).includes(tool);
  }

  /** This Hub is the one running this account (another Hub process on this PC may be); null when it isn't. */
  hold(): { release(): void } | null {
    try {
      mkdirSync(dirname(this.lockFile), { recursive: true, mode: 0o700 });
    } catch {
      // no folder, no lock: it isn't run
    }
    return lock.hold(this.lockFile, false) ?? null;
  }

  /** How it is now (GET /status, nothing else). `now`: the user asked. */
  async status(now = false): Promise<HostStatus> {
    try {
      const r = (await this.channel.alive(this.key, now)).status as { ready?: boolean; page?: string; captcha?: boolean; user?: HostMe | null };
      if (r.user && (r.user.id !== this.me.id || r.user.username !== this.me.username)) return this.tell("wrong");
      if (r.captcha) return this.tell("captcha");
      if (r.ready && r.user) return this.tell("ready");
      return this.tell(r.page === "login" ? "login" : "loading");
    } catch (e) {
      const f = hostFailure(e);
      return this.tell(f.state ?? "offline");
    }
  }

  private async call(tool: string, args: Record<string, unknown>, o: HostCall & { upload?: string; now?: boolean; to?: string }): Promise<Record<string, unknown>> {
    const ms = o.ms ?? CALL_MS;
    try {
      return await this.channel.request({ op: "call", host: this.key, tool, args, ms, ...(o.upload ? { upload: o.upload } : {}), ...(o.to ? { to: o.to } : {}) }, { ms: ms + (o.to ? RECIPIENT_MS : 0) + SLACK_MS, now: o.now ?? false, ...(o.signal ? { signal: o.signal } : {}) });
    } catch (e) {
      const f = hostFailure(e);
      if (f.state) this.tell(f.state);
      throw e;
    }
  }

  /** A tool that only reads. One at a time with a gap between them, but a wait for messages or typing, which reads nothing. */
  async read(tool: (typeof READS)[number], args: Record<string, unknown>, o: HostCall = {}): Promise<{ result: unknown; images?: unknown }> {
    if (!(READS as readonly string[]).includes(tool)) throw new Error(`${tool} isn't a read`);
    if (tool === "discord_waitForMessage" || tool === "discord_waitForTyping") return (await this.call(tool, args, o)) as { result: unknown };
    const run = this.reads.then(async () => {
      const wait = this.readAt + READ_GAP_MS - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      try {
        return (await this.call(tool, args, o)) as { result: unknown; images?: unknown };
      } finally {
        this.readAt = Date.now();
      }
    });
    this.reads = run.catch(() => {});
    return run;
  }

  /**
   * A tool that changes something: one at a time, after its place in the account's log is taken, with the account
   * checked right before it (here and on the MacBook). `to` (a message to one person, always on someone else's account):
   * the MacBook checks that the channel is the direct chat with them too. Never made again by itself. `paced: true` in an answer is
   * Discord Host's own limit: nothing was done.
   */
  write(tool: string, args: Record<string, unknown>, o: HostCall & { pace: PaceKind; files?: HostFile[]; to?: string }): Promise<unknown> {
    const run = this.writes.then(() => this.writeNow(tool, args, o));
    this.writes = run.catch(() => {});
    return run;
  }

  private async writeNow(tool: string, args: Record<string, unknown>, o: HostCall & { pace: PaceKind; files?: HostFile[]; to?: string }): Promise<unknown> {
    const giveBack = await this.pace.reserve(o.pace);
    let upload: string | undefined;
    try {
      // asks the MacBook for its status first: one that's gone is known before anything could have been sent
      const s = await this.status(true);
      if (s.state !== "ready") throw new HostError(s.note, s.state);
      const bytes = (o.files ?? []).reduce((n, f) => n + f.data.byteLength, 0);
      if (o.files?.length) upload = await this.put(o.files);
      const r = (await this.call(tool, args, { ...o, ms: (o.ms ?? CALL_MS) + (bytes / SLOWEST_BYTES_PER_S) * 1000, ...(upload ? { upload } : {}) })).result;
      upload = undefined; // the relay removed them with the call
      if ((r as { paced?: unknown } | null)?.paced === true) {
        const note = (r as { note?: unknown }).note;
        throw new Paced(typeof note === "string" && note ? note.replace(/\s*Tell the user instead of retrying\.$/, "") : "Discord Host paced this.");
      }
      return r;
    } catch (e) {
      if (e instanceof Paced || (e instanceof HostError && !e.sent)) giveBack();
      throw e;
    } finally {
      if (upload) void this.channel.request({ op: "drop", upload }, { ms: 5000 }).catch(() => {});
    }
  }

  /** The files' bytes, over the same session, into the relay's private folder. */
  private async put(files: HostFile[]): Promise<string> {
    const upload = randomBytes(10).toString("hex");
    try {
      for (const [index, f] of files.entries())
        for (let at = 0; at < f.data.byteLength; at += PUT_BYTES)
          await this.channel.request({ op: "put", upload, index, name: f.name, data: Buffer.from(f.data.subarray(at, at + PUT_BYTES)).toString("base64") }, { ms: 30_000 });
      return upload;
    } catch (e) {
      void this.channel.request({ op: "drop", upload }, { ms: 5000 }).catch(() => {});
      // nothing was asked of Discord yet
      throw e instanceof HostError ? new HostError(hostFailure(e).error, e.code) : e;
    }
  }

  /** The sign-in page's picture, for the user to scan: only their own account's, only at the sign-in page, never kept. */
  async signInPicture(): Promise<{ data: string; mime: string }> {
    if (this.shared) throw new Error("Only your own account can be signed in from Hub");
    if (Date.now() - this.pictureAt < PICTURE_GAP_MS) throw new Error("Wait a few seconds before the next picture");
    this.pictureAt = Date.now();
    return (await this.channel.request({ op: "picture", host: this.key }, { ms: 45_000, now: true })).image as { data: string; mime: string };
  }
}

/** How the user's own instance is while it's signed in to (`HostSignIn.look`): its state, a captcha, who's there. */
export interface SignInLook {
  state: HostState;
  note: string;
  captcha: boolean;
  /** Who /status says is signed in (null: nobody yet). */
  user: { id: string; username: string } | null;
}

/**
 * The user's own instance while it's signed in to, also one Hub just made (no user pinned yet): its status, the sign-in
 * page's picture, and its window on that PC shown (a captcha, on the user's tap) or hidden again. Nothing else: no tool
 * is called on it from here.
 */
export class HostSignIn {
  constructor(
    /** Who must be there (null: nobody pinned yet, so whoever signs in is said). */
    readonly expect: { id: string; username: string } | null,
    private readonly key: string,
    private readonly channel: Channel,
    private readonly gap: { at: number },
  ) {}

  /** GET /status there, nothing else. */
  async look(now = true): Promise<SignInLook> {
    try {
      const r = (await this.channel.alive(this.key, now)).status as { ready?: boolean; page?: string; captcha?: boolean; user?: { id?: unknown; username?: unknown } | null };
      const user = r.user && typeof r.user.id === "string" && typeof r.user.username === "string" ? { id: r.user.id, username: r.user.username } : null;
      const captcha = r.captcha === true;
      const state: HostState = user && this.expect && (user.id !== this.expect.id || user.username !== this.expect.username) ? "wrong" : captcha ? "captcha" : r.ready && user ? "ready" : r.page === "login" ? "login" : "loading";
      return { state, note: NOTES[state], captcha, user };
    } catch (e) {
      const state = hostFailure(e).state ?? "offline";
      return { state, note: NOTES[state], captcha: false, user: null };
    }
  }

  /** The sign-in page's picture as Discord Host takes it (the whole page; qrcrop.ts finds the code in it). Never kept. */
  async picture(): Promise<{ data: string; mime: string }> {
    if (Date.now() - this.gap.at < PICTURE_GAP_MS) throw new Error("Wait a few seconds before the next picture");
    this.gap.at = Date.now();
    return (await this.channel.request({ op: "picture", host: this.key }, { ms: 45_000, now: true })).image as { data: string; mime: string };
  }

  /** Discord's window shown on that PC (POST /show), for a captcha: only when the user asks. */
  async show(): Promise<void> {
    await this.channel.request({ op: "show", host: this.key }, { ms: 20_000, now: true });
  }

  /** Hidden again (POST /hide), once it's signed in. */
  async hide(): Promise<void> {
    await this.channel.request({ op: "hide", host: this.key }, { ms: 20_000, now: true });
  }
}

export interface HostsOptions {
  /** <hub data>/connections. */
  dir: string;
  registry: Registry;
  /** Where Hub is installed (hub-machines is beside it). */
  installDir: string;
  log?: (...a: unknown[]) => void;
  /** Tests: the relay started another way, and shorter waits. */
  channel?: Partial<ChannelOptions>;
}

/** Every Discord account's client, by the registry. */
export class DiscordHosts {
  private readonly channels = new Map<string, Channel>();
  private readonly clients = new Map<string, { client: HostClient; made: string }>();
  /** What each PC's relay was told at its start: when the accounts change, its session is started again. */
  private readonly given = new Map<string, string>();
  private readonly pictureGaps = new Map<string, { at: number }>();

  constructor(private readonly o: HostsOptions) {}

  /** The account's instance, with or without a user pinned yet. */
  private instanceOf(a: Account | undefined): Runtime | undefined {
    if (!a || a.kind !== "discord" || a.removed) return undefined;
    return this.o.registry.runtimes(a.id).find((r) => r.type === "discord-host" && !!r.instance && !!r.secret && !REFUSED_PORTS.includes(r.instance.port));
  }

  private runtimeOf(a: Account | undefined): Runtime | undefined {
    if (!a || a.kind !== "discord" || !a.identity?.username) return undefined;
    return this.o.registry.runtimes(a.id).find((r) => r.type === "discord-host" && !!r.instance && !REFUSED_PORTS.includes(r.instance.port));
  }

  private relayHosts(machine: string): Record<string, RelayHost> {
    const out: Record<string, RelayHost> = {};
    for (const a of this.o.registry.accounts("discord")) {
      const r = this.runtimeOf(a);
      if (r && r.host === machine) out[r.id] = { port: r.instance!.port, tokenFile: r.secret!, user: { id: a.identity!.value, username: a.identity!.username! }, shared: !isMine(a) };
      // the user's own, not signed in to yet: only its status, picture and window (the relay refuses every tool)
      const p = !a.identity && isMine(a) ? this.instanceOf(a) : undefined;
      if (p && p.host === machine) out[p.id] = { port: p.instance!.port, tokenFile: p.secret!, user: null, shared: false };
    }
    return out;
  }

  /** The relay there was told of other accounts than there are now: its session starts again on the next request. */
  private fresh(machine: string, c: Channel): void {
    const was = this.given.get(machine);
    if (was !== undefined && was !== JSON.stringify(this.relayHosts(machine))) {
      this.given.delete(machine);
      c.reset();
    }
  }

  private channel(machine: string): Channel {
    let c = this.channels.get(machine);
    if (!c) {
      c = new Channel({
        commands: () => {
          const m = readMachine(machinesFile(this.o.installDir), machine);
          return m.hosts.map((address) => sshCommand(m, address));
        },
        hosts: () => {
          const h = this.relayHosts(machine);
          this.given.set(machine, JSON.stringify(h));
          return h;
        },
        ...(this.o.log ? { log: this.o.log } : {}),
        ...this.o.channel,
      });
      this.channels.set(machine, c);
    }
    return c;
  }

  /** An account's client, the same one each time; null when nothing signs it in here. */
  client(account: string): HostClient | null {
    const a = this.o.registry.account(account);
    const r = this.runtimeOf(a);
    if (!a || !r) return null;
    const me = { id: a.identity!.value, username: a.identity!.username!, name: a.label ?? a.identity!.username! };
    const made = JSON.stringify([me, r.host, r.instance, r.secret, isMine(a)]);
    const have = this.clients.get(a.id);
    if (have?.made === made) return have.client;
    const channel = this.channel(r.host);
    // (its relay was told about the accounts as they were)
    this.fresh(r.host, channel);
    const client = new HostClient(me, !isMine(a), r.id, channel, new Pace(paceFile(this.o.dir, "discord", me.id)), join(this.o.dir, "pace", `${r.id}.run.lock`));
    this.clients.set(a.id, { client, made });
    return client;
  }

  /** The user's own account's instance for its sign-in (also one with no user pinned yet); null for anyone else's. */
  signIn(account: string): HostSignIn | null {
    const a = this.o.registry.account(account);
    const r = this.instanceOf(a);
    if (!a || !r || !isMine(a)) return null;
    const channel = this.channel(r.host);
    this.fresh(r.host, channel);
    let gap = this.pictureGaps.get(r.id);
    if (!gap) this.pictureGaps.set(r.id, (gap = { at: 0 }));
    return new HostSignIn(a.identity?.username ? { id: a.identity.value, username: a.identity.username } : null, r.id, channel, gap);
  }

  stop(): void {
    for (const c of this.channels.values()) c.stop();
  }
}
