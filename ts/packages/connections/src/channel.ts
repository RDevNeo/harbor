// One lasting SSH session to the PC Discord Host runs on, with the relay (relay.ts) on its other end: every account on
// that PC shares it, so a call costs no SSH start, nothing listens on any port, and tokens stay over there. It connects
// when something is asked, waits longer after each failure, and never goes any other way.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ConnectionError, REFUSED_PORTS } from "./registry.ts";
import { relaySource } from "./relay.ts";

export interface RelayHost {
  port: number;
  tokenFile: string;
  /** Who must be signed in; null: the user's own instance, not signed in yet (only its status, picture and window). */
  user: { id: string; username: string } | null;
  /** Another person's instance: used for less (relay.ts SHARED). */
  shared: boolean;
}

/** Why a request failed. `sent`: it may have reached Discord, so whether it was done isn't known. */
export class HostError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly sent = false,
  ) {
    super(message);
  }
}

export const OFFLINE = "The MacBook is offline";
const offline = (): HostError => new HostError(OFFLINE, "offline");

export interface Machine {
  user: string;
  hosts: string[];
  identityFile?: string;
  port?: number;
}

/** The PC as hub-machines knows it (its machines.json): its user, its addresses, its key. */
export function readMachine(file: string, name: string): Machine {
  if (!existsSync(file)) throw new ConnectionError("Hub's list of the other PCs isn't here, so the MacBook can't be reached");
  const m = (JSON.parse(readFileSync(file, "utf8")) as Record<string, Partial<Machine>>)[name];
  const word = /^[A-Za-z0-9_][\w.-]*$/;
  if (!m || typeof m.user !== "string" || !word.test(m.user) || !Array.isArray(m.hosts) || !m.hosts.length || !m.hosts.every((h) => typeof h === "string" && /^[A-Za-z0-9][\w.:-]*$/.test(h))) throw new ConnectionError(`${name} isn't in Hub's list of the other PCs`);
  return { user: m.user, hosts: m.hosts, ...(m.identityFile ? { identityFile: m.identityFile } : {}), ...(Number.isInteger(m.port) ? { port: m.port! } : {}) };
}

/** What runs the relay there: Homebrew's Node, or whichever is on the PATH. Only constant text (base64: no quoting). */
export function relayCommand(): string {
  const code = Buffer.from(relaySource(REFUSED_PORTS)).toString("base64");
  return `PATH="/opt/homebrew/bin:/usr/local/bin:$PATH" exec node -e 'eval(Buffer.from("${code}","base64").toString())'`;
}

/** The ssh command for one of its addresses: this PC's own key, a computer already known by its host key, no forwards. */
export function sshCommand(m: Machine, address: string): string[] {
  const o = ["BatchMode=yes", "ConnectTimeout=4", "StrictHostKeyChecking=yes", "ServerAliveInterval=15", "ServerAliveCountMax=2", "ControlMaster=no", "ControlPath=none", "ForwardAgent=no", "ForwardX11=no", "ClearAllForwardings=yes", "LogLevel=ERROR"];
  const key = m.identityFile ? ["-o", "IdentitiesOnly=yes", "-i", m.identityFile.replace(/^~(?=\/)/, homedir())] : [];
  return ["ssh", "-T", ...o.flatMap((x) => ["-o", x]), ...key, ...(m.port ? ["-p", String(m.port)] : []), `${m.user}@${address}`, relayCommand()];
}

/** hub-machines' machines.json: HUB_MACHINES_CONFIG, else beside Hub's executable. */
export const machinesFile = (installDir: string, env: NodeJS.ProcessEnv = process.env): string => env.HUB_MACHINES_CONFIG || join(installDir, "hub-machines", "machines.json");

type Reply = { id: number; ok: boolean; error?: string; code?: string; sent?: boolean } & Record<string, unknown>;

export interface ChannelOptions {
  /** The commands to try, in order (one per address). */
  commands: () => string[][];
  hosts: () => Record<string, RelayHost>;
  /** Connected or not, changed. */
  onChange?: (up: boolean) => void;
  log?: (...a: unknown[]) => void;
  /** The first wait after a failure, doubled each time up to `maxBackoffMs` (tests shorten them). */
  backoffMs?: number;
  maxBackoffMs?: number;
  helloMs?: number;
}

type Proc = Bun.Subprocess<"pipe", "pipe", "ignore">;

export class Channel {
  private proc: Proc | null = null;
  private up = false;
  private connecting: Promise<void> | null = null;
  private next = 1;
  private readonly pending = new Map<number, (r: Reply | null) => void>();
  private failures = 0;
  private retryAt = 0;
  private stopped = false;

  constructor(private readonly o: ChannelOptions) {}

  connected(): boolean {
    return this.up;
  }

  /** When the next attempt may be made (ms), 0: now. */
  waitMs(): number {
    return Math.max(0, this.retryAt - Date.now());
  }

  /** Connected, or why not. `now`: the user asked, so it doesn't wait for the next attempt. */
  private async ensure(now: boolean): Promise<void> {
    if (this.stopped) throw new HostError("Hub is closing", "stopped");
    if (this.up) return;
    if (this.connecting) return this.connecting;
    if (!now && this.waitMs() > 0) throw offline();
    this.connecting = this.connect().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async connect(): Promise<void> {
    let commands: string[][] = [];
    try {
      commands = this.o.commands();
    } catch (e) {
      throw new HostError(e instanceof Error ? e.message : "The MacBook isn't set up here", "setup");
    }
    for (const cmd of commands) {
      if (this.stopped) break;
      let p: Proc;
      try {
        p = Bun.spawn(cmd, { stdin: "pipe", stdout: "pipe", stderr: "ignore" });
      } catch {
        continue;
      }
      this.proc = p;
      void this.read(p);
      const r = await this.raw({ op: "hello", hosts: this.o.hosts() }, this.o.helloMs ?? 12_000).catch(() => null);
      if (r?.ok && this.proc === p) {
        this.up = true;
        this.failures = 0;
        this.retryAt = 0;
        this.o.log?.("the MacBook answers");
        this.o.onChange?.(true);
        return;
      }
      this.drop(p);
    }
    const first = this.o.backoffMs ?? 5000;
    this.retryAt = Date.now() + Math.min(first * 2 ** this.failures, this.o.maxBackoffMs ?? 5 * 60_000);
    if (this.failures++ === 0) this.o.log?.("the MacBook doesn't answer");
    throw offline();
  }

  private async read(p: Proc): Promise<void> {
    const dec = new TextDecoder();
    let parts: string[] = [];
    try {
      for await (const chunk of p.stdout as unknown as AsyncIterable<Uint8Array>) {
        const lines = dec.decode(chunk, { stream: true }).split("\n");
        parts.push(lines[0]!);
        for (let i = 1; i < lines.length; i++) {
          this.line(parts.join(""));
          parts = [lines[i]!];
        }
      }
    } catch {
      // it ended
    }
    this.drop(p);
  }

  private line(text: string): void {
    let r: Reply;
    try {
      r = JSON.parse(text) as Reply;
    } catch {
      return;
    }
    this.pending.get(r?.id)?.(r);
  }

  /** The session ended: what was asked on it gets no answer. */
  private drop(p: Proc): void {
    if (this.proc !== p) return;
    const was = this.up;
    this.proc = null;
    this.up = false;
    try {
      void Promise.resolve(p.stdin.end()).catch(() => {});
    } catch {
      // closed already
    }
    const kill = setTimeout(() => p.kill(), 2000);
    void p.exited.then(() => clearTimeout(kill));
    for (const f of [...this.pending.values()]) f(null);
    if (was) {
      this.o.log?.("the MacBook went away");
      this.o.onChange?.(false);
    }
  }

  /** Writes one request and waits for its answer. Once written, no answer means nobody knows whether it was done. */
  private raw(m: Record<string, unknown>, ms: number, signal?: AbortSignal): Promise<Reply> {
    const p = this.proc;
    if (!p) return Promise.reject(offline());
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const done = (f: () => void): void => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", stop);
        this.pending.delete(id);
        f();
      };
      const stop = (): void => {
        void this.raw({ op: "cancel", call: id }, 5000).catch(() => {});
        done(() => reject(new HostError("Stopped", "stopped", true)));
      };
      const timer = setTimeout(() => done(() => reject(new HostError("The MacBook didn't answer in time", "timeout", true))), ms);
      this.pending.set(id, (r) => done(() => (r ? resolve(r) : reject(new HostError(OFFLINE, "offline", true)))));
      if (signal?.aborted) return done(() => reject(new HostError("Stopped", "stopped")));
      signal?.addEventListener("abort", stop, { once: true });
      try {
        p.stdin.write(`${JSON.stringify({ ...m, id })}\n`);
        void Promise.resolve(p.stdin.flush()).catch(() => this.drop(p));
      } catch {
        this.drop(p);
      }
    });
  }

  /** A request and its answer; every failure is a HostError. */
  async request(m: Record<string, unknown>, o: { ms: number; now?: boolean; signal?: AbortSignal }): Promise<Record<string, unknown>> {
    await this.ensure(o.now ?? false);
    const r = await this.raw(m, o.ms, o.signal);
    if (!r.ok) throw new HostError(r.error ?? "It didn't work", r.code ?? "relay", r.sent !== false);
    return r;
  }

  /** The relay answers now. A session that went quiet (the Mac slept) is closed, so the next request makes a new one. */
  async alive(host: string, now: boolean): Promise<Record<string, unknown>> {
    const ask = async (): Promise<Record<string, unknown>> => {
      await this.ensure(now);
      const p = this.proc;
      try {
        return await this.request({ op: "status", host }, { ms: 8000, now });
      } catch (e) {
        if (p && e instanceof HostError && e.code === "timeout") this.drop(p);
        throw e;
      }
    };
    const had = this.up;
    try {
      return await ask();
    } catch (e) {
      const lost = e instanceof HostError && (e.code === "timeout" || e.code === "offline");
      if (!lost) throw e;
      // only a status was asked: asking again is safe
      if (had && now) return await ask().catch(() => Promise.reject(offline()));
      throw offline();
    }
  }

  /** Ends the session so the next request starts one (the hosts changed, the user asked). */
  reset(): void {
    this.retryAt = 0;
    this.failures = 0;
    if (this.proc) this.drop(this.proc);
  }

  stop(): void {
    this.stopped = true;
    if (this.proc) this.drop(this.proc);
  }
}
