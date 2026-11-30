// The Discord Hosts this Hub may use: <connections>/discord-hosts.json, written by hand when they're set up (README.md).
// It names the PC (one of hub-machines' machines.json), each instance and who must be signed in there, and where that PC
// keeps the instance's token. Nothing is ever looked for: an instance that isn't listed doesn't exist for Hub.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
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
}

export interface HostsFile {
  /** The PC's name in hub-machines' machines.json. */
  machine: string;
  hosts: HostEntry[];
}

const TOKEN_FILE = /^\.config\/[\w-]+\/token$/;

export function parseHosts(text: string): HostsFile {
  const bad = (what: string): never => {
    throw new ConnectionError(`discord-hosts.json isn't right (${what})`);
  };
  let raw: { version?: unknown; machine?: unknown; hosts?: unknown };
  try {
    raw = JSON.parse(text) as typeof raw;
  } catch {
    return bad("not JSON");
  }
  if (raw?.version !== 1 || typeof raw.machine !== "string" || !/^[\w.-]{1,80}$/.test(raw.machine) || !Array.isArray(raw.hosts)) return bad("its shape");
  const hosts = (raw.hosts as Partial<HostEntry>[]).map((h): HostEntry => {
    const { port, tokenFile, user, name, owner } = h;
    if (!Number.isInteger(port) || port! < 1024 || port! > 65535 || REFUSED_PORTS.includes(port!)) return bad("a port");
    if (typeof tokenFile !== "string" || !TOKEN_FILE.test(tokenFile)) return bad("a token file");
    if (!/^\d{15,21}$/.test(String(user?.id)) || !/^[\w.]{2,32}$/.test(String(user?.username))) return bad("a user");
    if (owner?.who !== "me" && !(owner?.who === "person" && typeof owner.name === "string" && owner.name)) return bad("an owner");
    return { port: port!, tokenFile, user: { id: user!.id, username: user!.username }, name: typeof name === "string" && name.trim() ? name.trim() : user!.username, owner };
  });
  for (const of of [hosts.map((h) => h.port), hosts.map((h) => h.user.id), hosts.map((h) => h.tokenFile)]) if (new Set<unknown>(of).size !== of.length) return bad("two hosts alike");
  return { machine: raw.machine, hosts };
}

/** The file, null when these aren't set up here. Throws on one that's wrong. */
export function readHosts(dir: string): HostsFile | null {
  const f = join(dir, "discord-hosts.json");
  return existsSync(f) ? parseHosts(readFileSync(f, "utf8")) : null;
}

/** The registry follows the file: each host is the runtime of the account with its user id (made when there's none). */
export function registerHosts(reg: Registry, f: HostsFile): void {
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
    // one that's no longer listed isn't used any more
    for (const r of d.runtimes) {
      const listed = r.type !== "discord-host" || f.hosts.some((h) => d.accounts.some((a) => a.id === r.account && a.identity?.value === h.user.id));
      if (!listed) Object.assign(r, { type: "none", host: "", instance: null, secret: null });
    }
    return d;
  });
}
