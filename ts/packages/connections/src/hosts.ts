// The Discord Hosts this Hub may use: <connections>/discord-hosts.json, written by hand when they're set up (README.md).
// It names the PC (one of hub-machines' machines.json), each instance and who must be signed in there, and where that PC
// keeps the instance's token. Nothing is ever looked for: an instance that isn't listed doesn't exist for Hub.
// Hub adds to it too: an instance its setup script made on that PC (macsetup.ts) is `pending` until someone signs in
// there, then it's a host like the others, its user pinned from the instance's /status. An older Hub reads `hosts` only.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeDurable } from "./durable.ts";
import { ConnectionError, newAccountId, REFUSED_PORTS, type Owner, type Registry } from "./registry.ts";

export interface HostEntry {
  port: number;
  /** The token's file on that PC, relative to its home. */
  tokenFile: string;
  /** Who must be signed in: both must match, before every call. */
  user: { id: string; username: string };
  /** How it reads in Hub ("Ana"). */
  name: string;
  owner: Owner;
  /** Hub's setup script made it on that PC (`name` is the one it was made with): only such an instance may Hub remove. */
  made?: string;
}

/** An instance Hub made that nobody signed in to yet: the user's own, with no user to check (only its status, sign-in
 *  picture and window are used). */
export interface PendingEntry {
  port: number;
  tokenFile: string;
  /** What it was made with: lowercase letters and digits ("ana"), its launchd label and folders on that PC follow. */
  made: string;
  owner: { who: "me" };
}

export interface HostsFile {
  /** The PC's name in hub-machines' machines.json. */
  machine: string;
  hosts: HostEntry[];
  pending: PendingEntry[];
}

const TOKEN_FILE = /^\.config\/[\w-]+\/token$/;
/** A name for a new instance: its label (ink.fagner.discord-host-<name>) and folders are made from it. */
export const INSTANCE_NAME = /^[a-z0-9]{2,20}$/;
/** How an instance's name reads in Hub ("ana" → "Ana"). */
export const instanceTitle = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);
const hostsFile = (dir: string): string => join(dir, "discord-hosts.json");

export function parseHosts(text: string): HostsFile {
  const bad = (what: string): never => {
    throw new ConnectionError(`discord-hosts.json isn't right (${what})`);
  };
  let raw: { version?: unknown; machine?: unknown; hosts?: unknown; pending?: unknown };
  try {
    raw = JSON.parse(text) as typeof raw;
  } catch {
    return bad("not JSON");
  }
  if (raw?.version !== 1 || typeof raw.machine !== "string" || !/^[\w.-]{1,80}$/.test(raw.machine) || !Array.isArray(raw.hosts)) return bad("its shape");
  const hosts = (raw.hosts as Partial<HostEntry>[]).map((h): HostEntry => {
    const { port, tokenFile, user, name, owner, made } = h;
    if (!Number.isInteger(port) || port! < 1024 || port! > 65535 || REFUSED_PORTS.includes(port!)) return bad("a port");
    if (typeof tokenFile !== "string" || !TOKEN_FILE.test(tokenFile)) return bad("a token file");
    if (!/^\d{15,21}$/.test(String(user?.id)) || !/^[\w.]{2,32}$/.test(String(user?.username))) return bad("a user");
    if (owner?.who !== "me" && !(owner?.who === "person" && typeof owner.name === "string" && owner.name)) return bad("an owner");
    if (made !== undefined && (typeof made !== "string" || !INSTANCE_NAME.test(made))) return bad("a name");
    return { port: port!, tokenFile, user: { id: user!.id, username: user!.username }, name: typeof name === "string" && name.trim() ? name.trim() : user!.username, owner, ...(made ? { made } : {}) };
  });
  if (raw.pending !== undefined && !Array.isArray(raw.pending)) return bad("its shape");
  const pending = ((raw.pending ?? []) as Partial<PendingEntry>[]).map((h): PendingEntry => {
    const { port, tokenFile, made, owner } = h;
    if (!Number.isInteger(port) || port! < 1024 || port! > 65535 || REFUSED_PORTS.includes(port!)) return bad("a port");
    if (typeof tokenFile !== "string" || !TOKEN_FILE.test(tokenFile)) return bad("a token file");
    if (typeof made !== "string" || !INSTANCE_NAME.test(made)) return bad("a name");
    if (owner?.who !== "me") return bad("an owner");
    return { port: port!, tokenFile, made, owner: { who: "me" } };
  });
  const all = [...hosts, ...pending];
  for (const of of [all.map((h) => h.port), hosts.map((h) => h.user.id), all.map((h) => h.tokenFile), all.flatMap((h) => (h.made ? [h.made] : []))]) if (new Set<unknown>(of).size !== of.length) return bad("two hosts alike");
  return { machine: raw.machine, hosts, pending };
}

/** The file as text: what an older Hub reads, and the pending ones beside it. */
export function hostsText(f: HostsFile): string {
  const doc = { version: 1, machine: f.machine, hosts: f.hosts, ...(f.pending.length ? { pending: f.pending } : {}) };
  const text = `${JSON.stringify(doc, null, 2)}\n`;
  parseHosts(text); // never written when it wouldn't be read back
  return text;
}

/** Written whole, in one step, on disk before this returns (0600). */
export function writeHosts(dir: string, f: HostsFile): void {
  writeDurable(hostsFile(dir), hostsText(f));
}

/** Why an instance can't be made with that name, port or token file, by the file (null: it can). */
export function hostClash(f: HostsFile, o: { made?: string; port?: number; tokenFile?: string }): string | null {
  const all = [...f.hosts, ...f.pending];
  if (o.made !== undefined && all.some((h) => h.made === o.made || h.tokenFile === `.config/discord-host-${o.made}/token`)) return `There's a Discord called ${o.made} already`;
  if (o.port !== undefined && (REFUSED_PORTS.includes(o.port) || all.some((h) => h.port === o.port))) return `Port ${o.port} is taken`;
  if (o.tokenFile !== undefined && all.some((h) => h.tokenFile === o.tokenFile)) return "That instance's folder is taken";
  return null;
}

/** A new instance Hub made, not signed in to yet, added to the file. */
export function addPending(dir: string, e: PendingEntry): HostsFile {
  const f = readHosts(dir);
  if (!f) throw new ConnectionError("discord-hosts.json isn't here, so Hub doesn't know the MacBook");
  const why = hostClash(f, e);
  if (why) throw new ConnectionError(why);
  const next = { ...f, pending: [...f.pending, e] };
  writeHosts(dir, next);
  return next;
}

/** That pending instance is signed in to `user` now: a host like the others, with its user to check from now on. Refused
 *  when the file has that user already (the same account twice). */
export function pinPending(dir: string, tokenFile: string, user: { id: string; username: string }): HostsFile {
  const f = readHosts(dir);
  const p = f?.pending.find((h) => h.tokenFile === tokenFile);
  if (!f || !p) throw new ConnectionError("That Discord isn't waiting for its sign-in any more");
  if (f.hosts.some((h) => h.user.id === user.id)) throw new ConnectionError("That Discord account is in Hub already");
  const next = { ...f, hosts: [...f.hosts, { port: p.port, tokenFile: p.tokenFile, user, name: instanceTitle(p.made), owner: p.owner, made: p.made }], pending: f.pending.filter((h) => h !== p) };
  writeHosts(dir, next);
  return next;
}

/** A pending instance taken off the file (it was removed from its PC). Only a pending one: a host with a user stays. */
export function dropPending(dir: string, tokenFile: string): HostsFile | null {
  const f = readHosts(dir);
  if (!f?.pending.some((h) => h.tokenFile === tokenFile)) return f;
  const next = { ...f, pending: f.pending.filter((h) => h.tokenFile !== tokenFile) };
  writeHosts(dir, next);
  return next;
}

/** The file, null when these aren't set up here. Throws on one that's wrong. */
export function readHosts(dir: string): HostsFile | null {
  const f = hostsFile(dir);
  return existsSync(f) ? parseHosts(readFileSync(f, "utf8")) : null;
}

/** The registry follows the file: each host is the runtime of the account with its user id (made when there's none). */
export function registerHosts(reg: Registry, f: Omit<HostsFile, "pending"> & { pending?: PendingEntry[] }): void {
  reg.update((d) => {
    for (const h of f.hosts) {
      let a = d.accounts.find((x) => x.kind === "discord" && x.identity?.value === h.user.id);
      if (!a) {
        a = { id: newAccountId(), rev: 0, kind: "discord", label: h.name, identity: { value: h.user.id, username: h.user.username }, owner: h.owner };
        d.accounts.push(a);
      } else {
        a.owner = h.owner;
        a.label ??= h.name;
        a.identity = { value: h.user.id, username: h.user.username };
      }
      const on = { type: "discord-host" as const, host: f.machine, instance: { port: h.port }, secret: h.tokenFile };
      const r = d.runtimes.find((x) => x.account === a.id);
      if (r) Object.assign(r, on);
      else d.runtimes.push({ id: `discord-${a.id.slice(4)}`, rev: 0, account: a.id, kind: "discord", aliases: [], ...on });
    }
    // one Hub made and nobody signed in to yet: its runtime is found by where its token is (its account has no user)
    for (const p of f.pending ?? []) {
      const on = { type: "discord-host" as const, host: f.machine, instance: { port: p.port }, secret: p.tokenFile };
      const r = d.runtimes.find((x) => x.kind === "discord" && x.host === f.machine && x.secret === p.tokenFile);
      if (r) {
        Object.assign(r, on);
        continue;
      }
      const a = { id: newAccountId(), rev: 0, kind: "discord" as const, label: instanceTitle(p.made), identity: null, owner: { who: "me" as const } };
      d.accounts.push(a);
      d.runtimes.push({ id: `discord-${a.id.slice(4)}`, rev: 0, account: a.id, kind: "discord", aliases: [], ...on });
    }
    // one that's no longer listed isn't used any more
    for (const r of d.runtimes) {
      const pending = (f.pending ?? []).some((p) => r.host === f.machine && r.secret === p.tokenFile);
      const listed = r.type !== "discord-host" || pending || f.hosts.some((h) => d.accounts.some((a) => a.id === r.account && a.identity?.value === h.user.id));
      if (!listed) Object.assign(r, { type: "none", host: "", instance: null, secret: null });
    }
    return d;
  });
}
