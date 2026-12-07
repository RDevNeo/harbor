// Persons' connections.json → Hub's connections registry (packages/connections). Every step can be run again, and the
// registry is written last: until then, the next start does it all again.
//   1. takeDiscord: a backup in <connections>/before-registry/ (its manifest.json last: the sign it's whole, with every
//      file's sum), read back and on disk (durable.ts), and only then connections.json without Discord. An older Hub then finds no Discord to sign in to. It must be done with Hub
//      stopped BEFORE this version is first started (scripts/connections-prepare.ts): a start of it that fails earlier
//      than this puts the older Hub back. A build that finds it not done refuses to be installed
//      (packages/connections/src/prepared.ts). It's done again here too, whatever was done before;
//   2. Discord connections of one account (by the account's own id, from the messages it sent) become one: its cache,
//      audio marks and read marks, everyone's and linked people's, under the first one's id. What's here and what's in
//      the backup are put together, so nothing newer than the backup is lost;
//   3. the agents' Discord pacing goes into that account's log (the first time);
//   4. registry.json.
// What an older Hub added after a rollback is taken in the same way. Gmail, WhatsApp and Instagram keep their ids,
// sessions and caches as they are. connections.json stays as their copy for an older Hub (writeMirror).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { checkRegistry, durableDir, emptyRegistry, keepDurable, makeDurable, newAccountId, Pace, paceFile, readRegistry, Registry, type Account, type Identity, type Kind, type Place, type RegistryData, type Runtime, type Use, writeDurable } from "@harbor/connections";
import { carryOver } from "./conn/discord-inbox.ts";
import { fileSuffix } from "./conn/gmail-core.ts";
import { cmpId, discordCacheFile, isSnowflake, type StoredConversation } from "./conn/discord-core.ts";
import type { ConnMeta } from "./conn/types.ts";
import type { ChannelKind } from "./model/types.ts";
import { neobuxShares } from "./model/neobux.ts";
import { personalShares } from "./model/personal.ts";
import { isSection } from "./model/accounts.ts";
import { laterMark } from "./model/readState.ts";
import type { AppData, Message, Person, SectionId } from "./model/types.ts";
import { loadConnections, saveConnections } from "./store.ts";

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

/** Whose account these caches of one connection are (both must say the same). */
const identityIn = (caches: readonly Record<string, StoredConversation>[]): Identity | null => {
  const id = discordOwner(Object.fromEntries(caches.flatMap((c, i) => Object.entries(c).map(([peer, x]) => [`${i}:${peer}`, x]))));
  return id ? { value: id } : null;
};

/** Who a Gmail or WhatsApp connection is, as its provider said, from its own files (nothing else is read out of them). */
export function storedIdentity(dir: string, m: ConnMeta): Identity | null {
  try {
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

/** The file or folder of a sign-in's session in Persons' folder (Gmail's account file, WhatsApp's auth folder, Instagram's
 *  session): only the session, never its chats' cache. */
export const sessionPath = (kind: Exclude<Kind, "discord">, id: string): string => (kind === "gmail" ? gmailAccountFile(id) : kind === "whatsapp" ? join(`whatsapp-${id}`, "auth") : `${kind}-${id}.json`);

/** Where a local connection keeps its session, in Hub's data. */
function sessionOf(kind: Kind, id: string): string | null {
  if (kind === "gmail") return `persons/${gmailAccountFile(id)}`;
  if (kind === "whatsapp") return `persons/whatsapp-${id}/auth`;
  return kind === "instagram" || kind === "tiktok" ? `persons/${kind}-${id}.json` : null;
}

/** A connection's kind as the registry knows sign-ins: the SpokPay chat (the admin key's) is none. */
export function regKind(k: ChannelKind): Kind {
  if (k === "spokpay") throw new Error("The SpokPay chat isn't a sign-in");
  return k;
}

/** A Persons connection's runtime in the registry. */
export const localRuntime = (kind: Kind, id: string): Omit<Runtime, "rev" | "account" | "aliases"> =>
  kind === "discord" ? { id, kind, type: "none", host: "", instance: null, secret: null } : { id, kind, type: "local", host: "", instance: null, secret: sessionOf(kind, id) };

const section = (id: SectionId): Place => ({ type: "persons", id });

/** `have` with these connections too. Pure. `who`: each one's verified identity. */
export function registryFor(metas: readonly ConnMeta[], who: (m: ConnMeta) => Identity | null, have: RegistryData = emptyRegistry()): RegistryData {
  const d = structuredClone(have);
  const { accounts, runtimes, uses } = d;
  for (const m of metas) {
    const identity = who(m);
    // one Discord user, or one WhatsApp number, is one account; a Gmail address alone doesn't say it is
    const same = identity && (m.kind === "discord" || m.kind === "whatsapp") ? accounts.find((a) => a.kind === m.kind && a.identity?.value === identity.value) : undefined;
    const account: Account = same ?? { id: newAccountId(), rev: 1, kind: regKind(m.kind), label: null, identity, owner: { who: "unknown" } };
    if (!same) accounts.push(account);
    delete account.removed;
    // Discord's old sign-ins end here: its one runtime answers for all their ids. Each WhatsApp sign-in stays its own.
    const one = same && m.kind === "discord" ? runtimes.find((r) => r.account === same.id) : undefined;
    if (one) one.aliases.push(m.id);
    else runtimes.push({ ...localRuntime(regKind(m.kind), m.id), rev: 1, account: account.id, aliases: [] });
    const runtime = one?.id ?? m.id;
    for (const s of [m.section, ...(m.also ?? [])]) {
      if (uses.some((u) => u.place.type === "persons" && u.place.id === s && u.runtime === runtime)) continue;
      const first = !uses.some((u) => u.place.type === "persons" && u.place.id === s && runtimes.find((r) => r.id === u.runtime)?.kind === m.kind);
      uses.push({ rev: 1, place: section(s), account: account.id, runtime, default: first });
    }
  }
  return checkRegistry({ ...d, rev: Math.max(1, d.rev) });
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

/** Persons' connections as the registry has them: one per sign-in used in a section, its first section first. A use in
 *  Creators (gone since data version 9; retireCreatorUses takes them out) counts as Neobux's, for a registry read only. */
export function metasOf(reg: Registry): ConnMeta[] {
  const out: ConnMeta[] = [];
  for (const u of reg.data.uses) {
    const r = reg.runtime(u.runtime);
    if (u.place.type !== "persons" || !r) continue;
    const s = (u.place.id === CREATORS_PLACE ? "neobux" : u.place.id) as SectionId;
    if (!isSection(s)) continue;
    const m = out.find((x) => x.id === r.id);
    if (!m) out.push({ id: r.id, kind: r.kind, section: s });
    else if (m.section !== s && !m.also?.includes(s)) m.also = [...(m.also ?? []), s];
  }
  return out;
}

/** Persons' Creators section, which data version 9 took away. */
const CREATORS_PLACE = "creators";

/**
 * Creators is no longer a Persons section (data version 9): its uses of sign-ins go. A sign-in that served nothing
 * else in Persons serves Neobux instead (which used to write through Creators' logins), as Neobux's default of its kind
 * when Neobux has none. Nothing is signed out and no chat is touched. Returns the sign-ins whose Creators use went.
 */
export function retireCreatorUses(reg: Registry): string[] {
  const inCreators = (u: { place: { type: string; id: string } }): boolean => u.place.type === "persons" && u.place.id === CREATORS_PLACE;
  const gone = reg.data.uses.filter(inCreators);
  if (!gone.length) return [];
  reg.update((d) => {
    const uses = d.uses.filter((u) => !inCreators(u));
    const kindOf = (runtime: string) => d.runtimes.find((r) => r.id === runtime)?.kind;
    for (const u of gone) {
      if (uses.some((x) => x.runtime === u.runtime && x.place.type === "persons")) continue;
      const neobux = uses.filter((x) => x.place.type === "persons" && x.place.id === "neobux" && kindOf(x.runtime) === kindOf(u.runtime));
      uses.push({ ...u, place: { type: "persons", id: "neobux" }, default: !neobux.some((x) => x.default) });
    }
    return { ...d, uses };
  });
  return gone.map((u) => u.runtime);
}

/** Tests stop it after any write: called with each one's name. */
export type Wrote = (what: string) => void;

const manifestOf = (to: string): string => join(to, "manifest.json");
const sha256 = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");

/** What the backup is: the connections there were, and each file as it was written. Its own sum is written with it. */
interface Manifest {
  version: 1;
  at: string;
  connections: ConnMeta[];
  files: { name: string; size: number; sha256: string }[];
}

/** The backup, every file read and compared. Null: there's none; "damaged": it isn't what was written. */
export function readBackup(to: string): Manifest | "damaged" | null {
  if (!existsSync(manifestOf(to))) return null;
  try {
    const { sum, ...m } = readJson(manifestOf(to)) as Manifest & { sum: string };
    if (m.version !== 1 || sum !== sha256(JSON.stringify(m))) return "damaged";
    const same = m.files.every((f) => {
      const data = readFileSync(join(to, f.name));
      return data.byteLength === f.size && sha256(data) === f.sha256;
    });
    return same ? m : "damaged";
  } catch {
    return "damaged";
  }
}

/** What's backed up, as it's called in Persons' folder and in the backup. */
function backedUp(dir: string): [string, string][] {
  const names = (existsSync(dir) ? readdirSync(dir) : []).filter((n) => ["connections.json", "data.json", "audio.json", "agents.json"].includes(n) || isCache(n));
  return [...names.map((n): [string, string] => [n, n]), ["discord/agent-pace.json", "agent-pace.json"] as [string, string]].filter(([from]) => existsSync(join(dir, from)));
}
const isCache = (name: string): boolean => /^discord-cache[\w-]*\.json$/.test(name);

/**
 * Throws unless connections.json still has every Discord connection there was, so that a first backup, or one in place of
 * a damaged one, can be made from it. Others there were show in the chats here, and in what can be read of that backup.
 */
function checkSource(dir: string, to: string, current: readonly ConnMeta[], known: (id: string) => boolean, damaged: boolean): void {
  const lost = new Error("Neither connections.json nor its backup has every Discord connection there was: nothing was changed");
  const has = (id: string): boolean => known(id) || current.some((m) => m.id === id);
  const discords = current.filter((m) => m.kind === "discord");
  if (damaged && !discords.length) throw lost;
  const caches = new Set(discords.map((m) => discordCacheFile(m.id)));
  if (existsSync(dir) && readdirSync(dir).some((n) => isCache(n) && !caches.has(n) && !known(n === "discord-cache.json" ? "stores" : n.slice("discord-cache-".length, -".json".length)))) throw lost;
  for (const name of ["manifest.json", "connections.json"]) {
    let list: unknown;
    try {
      list = (readJson(join(to, name)) as { connections?: unknown }).connections;
    } catch {
      continue;
    }
    if (Array.isArray(list) && list.some((m: Partial<ConnMeta> | null) => m?.kind === "discord" && !has(String(m.id)))) throw lost;
  }
}

/**
 * A backup with every Discord connection there is, read back, compared and on disk. The first one, or one in place of a
 * damaged one, is all of it, from a whole connections.json; a good one only gets what it lacks, and its files stay.
 */
function backUp(dir: string, to: string, current: readonly ConnMeta[], known: (id: string) => boolean, wrote: Wrote): void {
  const had = readBackup(to);
  const good = had === "damaged" ? null : had;
  if (!good) checkSource(dir, to, current, known, had === "damaged");
  const more = current.filter((m) => m.kind === "discord" && !good?.connections.some((x) => x.id === m.id));
  // all of it read, and readable, before anything is written
  const copies = !good || more.length
    ? backedUp(dir)
        .filter(([, name]) => !good || (more.some((m) => discordCacheFile(m.id) === name) && !good.files.some((f) => f.name === name)))
        .map(([from, name]) => {
          const data = readFileSync(join(dir, from));
          JSON.parse(data.toString("utf8"));
          return { name, data };
        })
    : [];
  durableDir(to);
  for (const { name, data } of copies) {
    writeDurable(join(to, name), data);
    wrote(`backup ${name}`);
  }
  if (!good || more.length) {
    const m: Manifest = {
      version: 1,
      at: good?.at ?? new Date().toISOString(),
      connections: good ? [...good.connections, ...more] : [...current],
      files: [...(good?.files ?? []), ...copies.map(({ name, data }) => ({ name, size: data.byteLength, sha256: sha256(data) }))],
    };
    writeDurable(manifestOf(to), `${JSON.stringify({ ...m, sum: sha256(JSON.stringify(m)) }, null, 2)}\n`);
    wrote("backup manifest");
  }
  // (one that was there may not be on disk yet)
  const now = readBackup(to);
  if (now === null || now === "damaged" || current.some((m) => m.kind === "discord" && !now.connections.some((x) => x.id === m.id))) throw new Error("The backup can't be read back as it was written: connections.json wasn't changed");
  for (const name of [...now.files.map((f) => f.name), "manifest.json"]) makeDurable(join(to, name));
}

/**
 * Takes the Discord connections, and nothing else, out of connections.json, once they and their chats are backed up, on
 * disk: from then on an older Hub finds none. The migration reads them from the backup. Safe to run again, also after a
 * power cut; what can't be read stops it with nothing changed. Only with Hub stopped (or by the Hub that's starting).
 */
export function takeDiscord(dir: string, connections: string, wrote: Wrote = () => {}): ConnMeta[] {
  const reg = readRegistry(connections);
  const current = allConnections(dir);
  const discords = current.filter((m) => m.kind === "discord");
  backUp(dir, join(connections, BACKUP), current, (id) => !!reg?.runtimes.some((r) => r.id === id || r.aliases.includes(id)), wrote);
  if (discords.length) {
    saveConnections(dir, current.filter((m) => m.kind !== "discord"));
    wrote("connections.json without Discord");
  } else if (existsSync(join(dir, "connections.json"))) makeDurable(join(dir, "connections.json"));
  return discords;
}

export interface MigrationReport {
  /** Nothing to do: the registry has them all. */
  already: boolean;
  /** Each connection that was: the runtime and account it is now. */
  connections: { id: string; kind: Kind; sections: SectionId[]; runtime: string; account: string; verified: boolean }[];
}

const readCache = (file: string): Record<string, StoredConversation>[] => (existsSync(file) ? [(readJson(file) as { conversations?: Record<string, StoredConversation> }).conversations ?? {}] : []);

/** The registry, with every connection there is. Throws, with what was there kept, when it can't be. */
export function openRegistry(dir: string, connections: string, wrote: Wrote = () => {}): { registry: Registry; report: MigrationReport } {
  const have = readRegistry(connections);
  const backup = join(connections, BACKUP);
  if (!have || allConnections(dir).some((m) => m.kind === "discord")) takeDiscord(dir, connections, wrote);
  const others = allConnections(dir);
  // (a registry that has them all needs no backup: one that's gone or damaged since doesn't matter)
  const got = readBackup(backup);
  const kept = got === "damaged" ? null : got;
  const was = kept?.connections ?? [];
  const all = [...was.map((m) => (m.kind === "discord" ? m : others.find((x) => x.id === m.id))).filter((m): m is ConnMeta => !!m), ...others.filter((m) => !was.some((x) => x.id === m.id))];
  const known = (id: string): boolean => !!have?.runtimes.some((r) => r.id === id || r.aliases.includes(id));
  if (have && all.every((m) => known(m.id))) {
    const registry = new Registry(connections, have);
    writeMirror(dir, metasOf(registry));
    return { registry, report: { already: true, connections: [] } };
  }
  // Personal's and Neobux's shares, worked out here for the last time
  const metas = have ? all.filter((m) => !known(m.id)) : neobuxShares(personalShares(all, `personal-instagram-${randomBytes(3).toString("hex")}`));
  if (!have) {
    writeMirror(dir, metas);
    wrote("connections.json with its shares");
  }

  const cachesOf = (id: string): Record<string, StoredConversation>[] => (kept ? [backup, dir] : [dir]).flatMap((d) => readCache(join(d, discordCacheFile(id))));
  const data = registryFor(metas, (m) => (m.kind === "discord" ? identityIn(cachesOf(m.id)) : storedIdentity(dir, m)), have ?? emptyRegistry());
  const draft = new Registry(null, data);
  const now = (id: string): string => draft.runtime(id)?.id ?? id;

  for (const r of data.runtimes.filter((x) => x.kind === "discord" && metas.some((m) => m.id !== x.id && x.aliases.includes(m.id)))) {
    const caches = [r.id, ...r.aliases].flatMap(cachesOf);
    // (the pictures' times, kept beside the chats, are only of the one here)
    const file = join(dir, discordCacheFile(r.id));
    const rest = existsSync(file) ? (readJson(file) as Obj) : {};
    const text = JSON.stringify({ version: 1, ...rest, conversations: mergeCaches(caches) });
    keepDurable(file, text);
    wrote(`chats of ${r.id}`);
  }
  const audio = join(dir, "audio.json");
  if (existsSync(audio)) {
    const a = readJson(audio) as { items?: Record<string, Obj> };
    const items = renameAudio(a.items ?? {}, now);
    if (JSON.stringify(items) !== JSON.stringify(a.items)) writeDurable(audio, JSON.stringify({ ...a, items }));
    else makeDurable(audio);
    wrote("audio.json");
  }
  const people = join(dir, "data.json");
  if (existsSync(people)) {
    const d = readJson(people) as AppData;
    const next = Array.isArray(d.people) ? renameSeen(d, now) : d;
    if (next !== d) writeDurable(people, `${JSON.stringify(next, null, 2)}\n`);
    else makeDurable(people);
    wrote("data.json");
  }
  // what the agents' tools sent counts for the account they were on: the one picked, else Stores'
  const paced = join(backup, "agent-pace.json");
  if (!have && kept && existsSync(paced)) {
    const picked = existsSync(join(backup, "agents.json")) ? (readJson(join(backup, "agents.json")) as { discord?: unknown }).discord : null;
    const discords = was.filter((m) => m.kind === "discord");
    const on = discords.find((m) => m.id === picked) ?? discords.find((m) => m.section === "stores") ?? discords[0];
    const identity = on && draft.accountOf(on.id)?.identity?.value;
    if (identity) new Pace(paceFile(connections, "discord", identity)).merge(readJson(paced) as [string, number][]);
    wrote("pacing");
  }

  const registry = new Registry(connections, have ?? emptyRegistry());
  registry.update(() => data);
  wrote("registry.json");
  writeMirror(dir, metasOf(registry));
  wrote("connections.json");
  return {
    registry,
    report: {
      already: false,
      connections: metas.map((m) => ({ id: m.id, kind: regKind(m.kind), sections: [m.section, ...(m.also ?? [])], runtime: now(m.id), account: draft.accountOf(m.id)!.id, verified: !!draft.accountOf(m.id)!.identity })),
    },
  };
}
