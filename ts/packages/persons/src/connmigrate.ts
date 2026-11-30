// Persons' connections.json → Hub's connections registry (packages/connections), once. Every step can be run again, and
// the registry is written last: until it's there, the next start does it all again from the backup.
//   1. a backup in <connections>/before-registry/ (its manifest.json last: the sign it's whole);
//   2. connections.json without Discord: from here on, an older Hub put back finds no Discord to sign in to by itself;
//   3. Discord connections of one account (by the account's own id, from the messages it sent) become one: its cache,
//      audio marks and read marks, everyone's and linked people's, under the first one's id;
//   4. the agents' Discord pacing goes into that account's log;
//   5. registry.json.
// Gmail, WhatsApp and Instagram keep their ids, sessions and caches as they are: only their place in the registry is
// written. connections.json stays as their copy for an older Hub (writeMirror).
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { checkRegistry, emptyRegistry, newAccountId, Pace, paceFile, readRegistry, Registry, type Account, type Identity, type Kind, type Place, type RegistryData, type Runtime, type Use } from "@harbor/connections";
import { carryOver } from "./conn/discord-inbox.ts";
import { fileSuffix } from "./conn/gmail-core.ts";
import { cmpId, discordCacheFile, isSnowflake, type StoredConversation } from "./conn/discord-core.ts";
import type { ConnMeta } from "./conn/types.ts";
import { neobuxShares } from "./model/neobux.ts";
import { personalShares } from "./model/personal.ts";
import { laterMark } from "./model/readState.ts";
import type { AppData, Message, Person, SectionId } from "./model/types.ts";
import { loadConnections, saveConnections, writeAtomic } from "./store.ts";

export const BACKUP = "before-registry";

type Obj = Record<string, unknown>;
const readJson = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

/** connections.json, all of it or an error: an entry that can't be read must not be lost by being left out. */
function allConnections(dir: string): ConnMeta[] {
  const file = join(dir, "connections.json");
  if (!existsSync(file)) return [];
  const raw = (readJson(file) as { connections?: unknown }).connections;
  const list = loadConnections(dir);
  if (!Array.isArray(raw) || raw.length !== list.length) throw new Error("connections.json has an entry that can't be read: nothing was changed");
  return list;
}

/** Whose account a Discord connection was: the one author of all the messages it sent. Null when that isn't certain. */
export function discordOwner(conversations: Record<string, { messages: { authorId: string; fromMe: boolean }[] }>): string | null {
  const ids = new Set(Object.values(conversations).flatMap((c) => c.messages.filter((m) => m.fromMe).map((m) => m.authorId)));
  const [id] = ids;
  return ids.size === 1 && isSnowflake(id) ? id : null;
}

/** The identity a connection's provider gave it, from its own files (nothing else of them is read out). */
export function storedIdentity(dir: string, m: ConnMeta): Identity | null {
  try {
    if (m.kind === "discord") {
      const id = discordOwner((readJson(join(dir, discordCacheFile(m.id))) as { conversations: Record<string, StoredConversation> }).conversations);
      return id ? { value: id } : null;
    }
    if (m.kind === "gmail") {
      const a = (readJson(join(dir, gmailAccountFile(m.id))) as { account?: unknown }).account;
      return typeof a === "string" && /^[^\s@]+@[^\s@]+$/.test(a) ? { value: a.toLowerCase(), username: a.toLowerCase() } : null;
    }
    if (m.kind === "whatsapp") {
      const me = (readJson(join(dir, `whatsapp-${m.id}`, "auth", "creds.json")) as { me?: { id?: unknown } }).me;
      const n = /^(\d{8,15})(?::\d+)?@s\.whatsapp\.net$/.exec(String(me?.id ?? ""))?.[1];
      return n ? { value: n, username: `+${n}` } : null;
    }
  } catch {
    // not signed in, or nothing that says who it is
  }
  return null;
}

const gmailAccountFile = (id: string): string => `gmail-account${fileSuffix(id)}.json`;

/** Where a local connection keeps its session, in Hub's data. */
function sessionOf(kind: Kind, id: string): string | null {
  if (kind === "gmail") return `persons/${gmailAccountFile(id)}`;
  if (kind === "whatsapp") return `persons/whatsapp-${id}/auth`;
  return kind === "instagram" ? `persons/instagram-${id}.json` : null;
}

/** A Persons connection's runtime in the registry. */
export const localRuntime = (kind: Kind, id: string): Omit<Runtime, "rev" | "account" | "aliases"> =>
  kind === "discord" ? { id, kind, type: "none", host: "", instance: null, secret: null } : { id, kind, type: "local", host: "", instance: null, secret: sessionOf(kind, id) };

const section = (id: SectionId): Place => ({ type: "persons", id });

/** The registry for these connections. Pure. `who`: each one's verified identity. */
export function registryFor(metas: readonly ConnMeta[], who: (m: ConnMeta) => Identity | null): RegistryData {
  const accounts: Account[] = [];
  const runtimes: Runtime[] = [];
  const uses: Use[] = [];
  for (const m of metas) {
    const identity = who(m);
    // one Discord user, or one WhatsApp number, is one account; a Gmail address alone doesn't say it is
    const same = identity && (m.kind === "discord" || m.kind === "whatsapp") ? accounts.find((a) => a.kind === m.kind && a.identity?.value === identity.value) : undefined;
    const account = same ?? { id: newAccountId(), rev: 1, kind: m.kind, label: null, identity, owner: { who: "unknown" as const } };
    if (!same) accounts.push(account);
    // Discord's old sign-ins end here: its one runtime answers for all their ids. Each WhatsApp sign-in stays its own.
    const one = same && m.kind === "discord" ? runtimes.find((r) => r.account === same.id) : undefined;
    if (one) one.aliases.push(m.id);
    else runtimes.push({ ...localRuntime(m.kind, m.id), rev: 1, account: account.id, aliases: [] });
    const runtime = one?.id ?? m.id;
    for (const s of [m.section, ...(m.also ?? [])]) {
      const place = section(s);
      if (uses.some((u) => u.place.id === s && u.runtime === runtime)) continue;
      const first = !uses.some((u) => u.place.id === s && runtimes.find((r) => r.id === u.runtime)?.kind === m.kind);
      uses.push({ rev: 1, place, account: account.id, runtime, default: first });
    }
  }
  return checkRegistry({ ...emptyRegistry(), rev: 1, accounts, runtimes, uses });
}

/** Two copies of a message: what either knows; read when either was. */
function mergeMessage(a: Message, b: Message): Message {
  const out = carryOver(b, carryOver(a, { ...b }));
  if (!a.unread || !b.unread) delete out.unread;
  return out;
}

/** Caches of one account's chats as one: each person once, each message once. */
export function mergeCaches(list: readonly Record<string, StoredConversation>[]): Record<string, StoredConversation> {
  const out: Record<string, StoredConversation> = {};
  for (const conversations of list)
    for (const [peer, c] of Object.entries(conversations)) {
      const have = out[peer];
      const byId = new Map((have?.messages ?? []).map((m) => [m.id, m]));
      for (const m of c.messages) {
        const x = byId.get(m.id);
        byId.set(m.id, x ? mergeMessage(x, m) : m);
      }
      out[peer] = { ...c, channelId: have?.channelId || c.channelId, messages: [...byId.values()].sort((a, b) => cmpId(a.id, b.id)) };
    }
  return out;
}

/** Read marks under the ids that mean them now (a linked person's own too). The same object when nothing changes. */
export function renameSeen<T extends { people: Person[] }>(d: T, now: (id: string) => string): T {
  const one = (p: Person): Person => {
    let seen = p.seen;
    if (Object.keys(seen ?? {}).some((k) => now(k.split(":")[0]!) !== k.split(":")[0])) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(seen!)) {
        const i = k.indexOf(":");
        const key = now(i < 0 ? k : k.slice(0, i)) + (i < 0 ? "" : k.slice(i));
        out[key] = laterMark(out[key], v)!;
      }
      seen = out;
    }
    const links = p.links?.map((l) => {
      const person = one(l.person);
      return person === l.person ? l : { ...l, person };
    });
    const linked = links?.some((l, i) => l !== p.links![i]);
    if (seen === p.seen && !linked) return p;
    return { ...p, ...(seen ? { seen } : {}), ...(linked ? { links: links! } : {}) };
  };
  const people = d.people.map(one);
  return people.some((p, i) => p !== d.people[i]) ? { ...d, people } : d;
}

/** audio.json's marks under the ids that mean them now; a transcript either one has is kept. */
export function renameAudio(items: Record<string, Obj>, now: (id: string) => string): Record<string, Obj> {
  const out: Record<string, Obj> = {};
  for (const [k, v] of Object.entries(items)) {
    const i = k.indexOf(":");
    const key = i < 0 ? k : now(k.slice(0, i)) + k.slice(i);
    const x: Obj = { ...out[key], ...v, ...(out[key]?.transcript !== undefined ? { transcript: out[key].transcript } : {}) };
    if (x.transcript !== undefined) {
      delete x.failed;
      delete x.attempts;
    }
    out[key] = x;
  }
  return out;
}

/** connections.json for an older Hub: every connection but Discord's, which it would sign in to directly. */
export function writeMirror(dir: string, metas: readonly ConnMeta[]): void {
  const list = metas.filter((m) => m.kind !== "discord");
  if (JSON.stringify(list) !== JSON.stringify(loadConnections(dir)) || !existsSync(join(dir, "connections.json"))) saveConnections(dir, list);
}

/** Persons' connections as the registry has them: one per sign-in used in a section, its first section first. */
export function metasOf(reg: Registry): ConnMeta[] {
  const out: ConnMeta[] = [];
  for (const u of reg.data.uses) {
    const r = reg.runtime(u.runtime);
    if (u.place.type !== "persons" || !r) continue;
    const s = u.place.id as SectionId;
    const m = out.find((x) => x.id === r.id);
    if (!m) out.push({ id: r.id, kind: r.kind, section: s });
    else m.also = [...(m.also ?? []), s];
  }
  return out;
}

function backUp(dir: string, to: string): void {
  if (existsSync(join(to, "manifest.json"))) return;
  mkdirSync(to, { recursive: true, mode: 0o700 });
  const names = readdirSync(dir).filter((n) => ["connections.json", "data.json", "audio.json", "agents.json"].includes(n) || /^discord-cache[\w-]*\.json$/.test(n));
  const files = [...names.map((n) => [n, n]), ["discord/agent-pace.json", "agent-pace.json"]].filter(([from]) => existsSync(join(dir, from!)));
  for (const [from, name] of files) {
    copyFileSync(join(dir, from!), join(to, `${name}.tmp`));
    renameSync(join(to, `${name}.tmp`), join(to, name!));
  }
  writeAtomic(join(to, "manifest.json"), `${JSON.stringify({ version: 1, at: new Date().toISOString(), files: files.map(([, name]) => name) }, null, 2)}\n`);
}

export interface MigrationReport {
  /** Nothing to do: the registry was there. */
  already: boolean;
  /** Each connection that was: the runtime and account it is now. */
  connections: { id: string; kind: Kind; sections: SectionId[]; runtime: string; account: string; verified: boolean }[];
}

/** The registry, made from Persons' connections the first time. Throws, with what was there kept, when it can't be. */
export function openRegistry(dir: string, connections: string): { registry: Registry; report: MigrationReport } {
  const have = readRegistry(connections);
  if (have) {
    const registry = new Registry(connections, have);
    writeMirror(dir, metasOf(registry));
    return { registry, report: { already: true, connections: [] } };
  }
  const backup = join(connections, BACKUP);
  const current = allConnections(dir);
  backUp(dir, backup);
  // Discord's are in the backup alone once step 2 was done
  const was = allConnections(backup);
  const others = current.filter((m) => m.kind !== "discord");
  const merged = [...was.map((m) => (m.kind === "discord" ? m : others.find((x) => x.id === m.id))).filter((m): m is ConnMeta => !!m), ...others.filter((m) => !was.some((x) => x.id === m.id))];
  // Personal's and Neobux's shares, worked out here for the last time
  const metas = neobuxShares(personalShares(merged, `personal-instagram-${randomBytes(3).toString("hex")}`));
  writeMirror(dir, metas);

  const data = registryFor(metas, (m) => storedIdentity(m.kind === "discord" ? backup : dir, m));
  const draft = new Registry(null, data);
  const now = (id: string): string => draft.runtime(id)?.id ?? id;

  for (const r of data.runtimes.filter((x) => x.aliases.length)) {
    const caches = [r.id, ...r.aliases].map((id) => join(backup, discordCacheFile(id))).filter((f) => existsSync(f)).map((f) => readJson(f) as { conversations: Record<string, StoredConversation> });
    if (caches.length) writeAtomic(join(dir, discordCacheFile(r.id)), JSON.stringify({ version: 1, conversations: mergeCaches(caches.map((c) => c.conversations)) }));
  }
  const audio = join(dir, "audio.json");
  if (existsSync(audio)) {
    const a = readJson(audio) as { items?: Record<string, Obj> };
    const items = renameAudio(a.items ?? {}, now);
    if (JSON.stringify(items) !== JSON.stringify(a.items)) writeAtomic(audio, JSON.stringify({ ...a, items }));
  }
  const people = join(dir, "data.json");
  if (existsSync(people)) {
    const d = readJson(people) as AppData;
    const next = Array.isArray(d.people) ? renameSeen(d, now) : d;
    if (next !== d) writeAtomic(people, `${JSON.stringify(next, null, 2)}\n`);
  }
  // what the agents' tools sent counts for the account they were on: the one picked, else Stores'
  const paced = join(backup, "agent-pace.json");
  if (existsSync(paced)) {
    const picked = existsSync(join(backup, "agents.json")) ? (readJson(join(backup, "agents.json")) as { discord?: unknown }).discord : null;
    const discords = was.filter((m) => m.kind === "discord");
    const on = discords.find((m) => m.id === picked) ?? discords.find((m) => m.section === "stores") ?? discords[0];
    const identity = on && draft.accountOf(on.id)?.identity?.value;
    if (identity) new Pace(paceFile(connections, "discord", identity)).merge(readJson(paced) as [string, number][]);
  }

  const registry = new Registry(connections, emptyRegistry());
  registry.update(() => data);
  return {
    registry,
    report: {
      already: false,
      connections: metas.map((m) => ({ id: m.id, kind: m.kind, sections: [m.section, ...(m.also ?? [])], runtime: now(m.id), account: draft.accountOf(m.id)!.id, verified: !!draft.accountOf(m.id)!.identity })),
    },
  };
}
