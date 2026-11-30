// Hub's accounts (Discord, Gmail, WhatsApp, Instagram) in one registry: who each account is, how it's signed in (its
// runtimes), where it's used, and what AI may do with it are four separate records. README.md has the rules. No secret
// is ever in it, only where one is kept. The running Hub is its one writer; other processes read it (readRegistry).
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir } from "@harbor/store";

export const REGISTRY_VERSION = 1;
/** A local service Hub must never use, whatever a file says: it's another person's. */
export const REFUSED_PORTS: readonly number[] = [8795];

export type Kind = "discord" | "gmail" | "whatsapp" | "instagram";
export const KINDS: readonly Kind[] = ["discord", "gmail", "whatsapp", "instagram"];

/** Who the account is for its provider, as the provider said it. `value` is pinned; the username is how it reads. */
export interface Identity {
  /** Discord user id, Gmail address (lowercase), WhatsApp number (digits), Instagram user id. */
  value: string;
  username?: string;
}

/** Whose account it is. Unknown counts as someone else's. */
export type Owner = { who: "me" } | { who: "person"; name: string } | { who: "unknown" };
export const isMine = (a: { owner: Owner }): boolean => a.owner.who === "me";

export interface Account {
  /** Opaque and stable: never made from a name, an address, a port or a section. */
  id: string;
  rev: number;
  kind: Kind;
  /** The user's own name for it (null: what the provider calls it). */
  label: string | null;
  /** Null: not verified yet. */
  identity: Identity | null;
  owner: Owner;
  /** Taken off Hub's list: kept so adding it again gives the same account (its ids, its pacing). */
  removed?: true;
}

/** One sign-in of an account, or the service that holds it. */
export interface Runtime {
  /** A connection's id: it names its cache, its session and its read marks, so it never changes. */
  id: string;
  rev: number;
  account: string;
  kind: Kind;
  /** "discord-host": Discord Host on `host`. "local": this PC's own session. "none": nothing signs it in here. */
  type: "discord-host" | "local" | "none";
  /** The PC it runs on, "" for this one. */
  host: string;
  instance: { port: number } | null;
  /** Where the secret is kept on that PC (a file, relative to its home or to Hub's data), never the secret. */
  secret: string | null;
  /** Other connection ids that mean this one (those merged into it). */
  aliases: string[];
}

export type PlaceType = "persons" | "store" | "collector" | "project" | "coach";
/** A Persons section, a store, a project… `id` is that thing's own stable id ("main" where there's only one). */
export interface Place {
  type: PlaceType;
  id: string;
}

export interface Use {
  rev: number;
  place: Place;
  account: string;
  runtime: string;
  /** The place's account of that kind when none is named. At most one per place and kind. */
  default: boolean;
}

/** What AI may do with an account in one place: only by the user's own choice. Not there = nothing. */
export interface AiGrant {
  rev: number;
  place: Place;
  account: string;
  access: "read" | "read_send";
}

export interface RegistryData {
  version: typeof REGISTRY_VERSION;
  rev: number;
  accounts: Account[];
  runtimes: Runtime[];
  uses: Use[];
  ai: AiGrant[];
}

export interface RegistryChange {
  rev: number;
  /** The accounts whose record, runtimes, uses or grants changed. */
  accounts: string[];
}

/** Why an account can't be used: said to the user, never worked around with another account. */
export class ConnectionError extends Error {}

const TYPES: readonly PlaceType[] = ["persons", "store", "collector", "project", "coach"];
const KIND_NAME: Record<Kind, string> = { discord: "Discord", gmail: "Gmail", whatsapp: "WhatsApp", instagram: "Instagram" };
const ID = /^[\w-]{1,60}$/;
export const isPlace = (p: unknown): p is Place => !!p && typeof p === "object" && TYPES.includes((p as Place).type) && ID.test(String((p as Place).id));
export const samePlace = (a: Place, b: Place): boolean => a.type === b.type && a.id === b.id;

export const emptyRegistry = (): RegistryData => ({ version: REGISTRY_VERSION, rev: 0, accounts: [], runtimes: [], uses: [], ai: [] });
export const newAccountId = (): string => `acc_${randomBytes(8).toString("hex")}`;

/** <hub data>/connections (HUB_CONNECTIONS_DIR overrides, for rigs and tests). */
export const connectionsDir = (env: NodeJS.ProcessEnv = process.env): string => env.HUB_CONNECTIONS_DIR || join(dataDir(env), "connections");
export const registryFile = (dir: string): string => join(dir, "registry.json");

/** Checks the whole document. Anything wrong is an error: a damaged file is never half used nor written over. */
export function checkRegistry(d: RegistryData): RegistryData {
  const bad = (what: string): never => {
    throw new ConnectionError(`The connections registry is damaged (${what}): nothing was changed`);
  };
  if (!d || typeof d !== "object" || !Array.isArray(d.accounts) || !Array.isArray(d.runtimes) || !Array.isArray(d.uses) || !Array.isArray(d.ai)) return bad("its shape");
  if (d.version !== REGISTRY_VERSION) return bad(`version ${String(d.version)}`);
  if (!Number.isInteger(d.rev)) bad("its revision");
  const accounts = new Map<string, Account>();
  for (const a of d.accounts) {
    if (!ID.test(a.id) || accounts.has(a.id) || !KINDS.includes(a.kind)) bad("an account");
    if (a.identity !== null && (typeof a.identity?.value !== "string" || !a.identity.value)) bad("an identity");
    if (!["me", "person", "unknown"].includes(a.owner?.who)) bad("an owner");
    accounts.set(a.id, a);
  }
  const ids = new Set<string>();
  const runtimes = new Map<string, Runtime>();
  for (const r of d.runtimes) {
    if (accounts.get(r.account)?.kind !== r.kind || !["discord-host", "local", "none"].includes(r.type) || !Array.isArray(r.aliases)) bad("a runtime");
    for (const id of [r.id, ...r.aliases]) {
      if (!ID.test(id) || ids.has(id)) bad("a connection id");
      ids.add(id);
    }
    const port = r.instance?.port;
    if (r.type === "discord-host" && (!r.host || !Number.isInteger(port) || !r.secret)) bad("a Discord Host");
    if (port !== undefined && (port < 1024 || port > 65535 || REFUSED_PORTS.includes(port))) bad("a port Hub doesn't use");
    runtimes.set(r.id, r);
  }
  const seen = new Set<string>();
  const defaults = new Set<string>();
  for (const u of d.uses) {
    const r = runtimes.get(u.runtime);
    const key = JSON.stringify([u.place?.type, u.place?.id, u.runtime]);
    if (!isPlace(u.place) || !r || r.account !== u.account || accounts.get(u.account)?.removed || seen.has(key)) bad("a use");
    seen.add(key);
    const d1 = JSON.stringify([u.place.type, u.place.id, r!.kind]);
    if (u.default && defaults.has(d1)) bad("two defaults");
    if (u.default) defaults.add(d1);
  }
  for (const g of d.ai) if (!isPlace(g.place) || !accounts.has(g.account) || !["read", "read_send"].includes(g.access)) bad("an AI grant");
  return d;
}

/** The registry as it is on disk, null when there's none yet. Throws on one that can't be read. */
export function readRegistry(dir = connectionsDir()): RegistryData | null {
  const f = registryFile(dir);
  if (!existsSync(f)) return null;
  let d: RegistryData;
  try {
    d = JSON.parse(readFileSync(f, "utf8")) as RegistryData;
  } catch {
    throw new ConnectionError("The connections registry can't be read: nothing was changed");
  }
  return checkRegistry(d);
}

const useKey = (x: Use): string => JSON.stringify([x.place.type, x.place.id, x.runtime]);
const grantKey = (x: AiGrant): string => JSON.stringify([x.place.type, x.place.id, x.account]);

/** The records that changed get the new revision; the others keep theirs. */
function stamp<T extends { rev: number }>(before: readonly T[], after: T[], key: (x: T) => string, rev: number, changed: (x: T) => void): T[] {
  const was = new Map(before.map((x) => [key(x), x]));
  const out = after.map((x) => {
    const old = was.get(key(x));
    was.delete(key(x));
    if (old && JSON.stringify({ ...old, rev: 0 }) === JSON.stringify({ ...x, rev: 0 })) return old;
    changed(x);
    return { ...x, rev };
  });
  for (const gone of was.values()) changed(gone);
  return out;
}

export class Registry {
  private readonly listeners = new Set<(c: RegistryChange) => void>();
  private d: RegistryData;

  /** `dir` null: in memory only (the screenshot rig). */
  constructor(
    private readonly dir: string | null,
    d: RegistryData = emptyRegistry(),
  ) {
    this.d = checkRegistry(d);
  }

  get data(): Readonly<RegistryData> {
    return this.d;
  }

  get rev(): number {
    return this.d.rev;
  }

  onChange(f: (c: RegistryChange) => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  /** Every change goes through here: checked, written in one step, and only then seen. A failed write changes nothing. */
  update(fn: (d: RegistryData) => RegistryData): void {
    const next = fn(structuredClone(this.d));
    const rev = this.d.rev + 1;
    const touched = new Set<string>();
    const stamped: RegistryData = {
      version: REGISTRY_VERSION,
      rev,
      accounts: stamp(this.d.accounts, next.accounts, (x) => x.id, rev, (x) => touched.add(x.id)),
      runtimes: stamp(this.d.runtimes, next.runtimes, (x) => x.id, rev, (x) => touched.add(x.account)),
      uses: stamp(this.d.uses, next.uses, useKey, rev, (x) => touched.add(x.account)),
      ai: stamp(this.d.ai, next.ai, grantKey, rev, (x) => touched.add(x.account)),
    };
    const reordered = JSON.stringify(stamped.uses.map(useKey)) !== JSON.stringify(this.d.uses.map(useKey));
    if (!touched.size && !reordered) return;
    this.write(checkRegistry(stamped));
    this.d = stamped;
    const c = { rev, accounts: [...touched] };
    for (const l of [...this.listeners]) l(c);
  }

  private write(d: RegistryData): void {
    if (this.dir === null) return;
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const f = registryFile(this.dir);
    const tmp = `${f}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(d, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, f);
  }

  // ---------- accounts and runtimes ----------

  accounts(kind?: Kind): Account[] {
    return this.d.accounts.filter((a) => !a.removed && (!kind || a.kind === kind));
  }

  account(id: string): Account | undefined {
    return this.d.accounts.find((a) => a.id === id);
  }

  byIdentity(kind: Kind, value: string): Account | undefined {
    return this.d.accounts.find((a) => a.kind === kind && a.identity?.value === value);
  }

  runtimes(account?: string): Runtime[] {
    return this.d.runtimes.filter((r) => !account || r.account === account);
  }

  /** The runtime a connection id means: its own, or one merged into it. */
  runtime(connection: string): Runtime | undefined {
    return this.d.runtimes.find((r) => r.id === connection) ?? this.d.runtimes.find((r) => r.aliases.includes(connection));
  }

  accountOf(connection: string): Account | undefined {
    const r = this.runtime(connection);
    return r && this.account(r.account);
  }

  /** Gmail accounts with the same address as `id`: a suggestion for the user, never merged by Hub. */
  sameAddress(id: string): Account[] {
    const a = this.account(id);
    return a?.kind === "gmail" && a.identity ? this.accounts("gmail").filter((x) => x.id !== id && x.identity?.value === a.identity?.value) : [];
  }

  /** A new sign-in of this PC's, an account of its own until its provider says who it is. */
  addRuntime(r: Omit<Runtime, "rev" | "account" | "aliases">): Account {
    const id = newAccountId();
    this.update((d) => ({
      ...d,
      accounts: [...d.accounts, { id, rev: 0, kind: r.kind, label: null, identity: null, owner: { who: "unknown" } }],
      runtimes: [...d.runtimes, { ...r, rev: 0, account: id, aliases: [] }],
    }));
    return this.account(id)!;
  }

  /**
   * Who a connection's provider says it is. The first time, it's pinned: a Discord or WhatsApp identity already here is
   * that same account (one account, its sign-ins kept apart). After that only its username may change. False: it's
   * someone else than the pinned one, so the account must not be used.
   */
  sawIdentity(connection: string, seen: Identity): boolean {
    const r = this.runtime(connection);
    const a = r && this.account(r.account);
    if (!r || !a) return false;
    if (a.identity) {
      if (a.identity.value !== seen.value) return false;
      if (seen.username && a.identity.username !== seen.username) this.update((d) => ({ ...d, accounts: d.accounts.map((x) => (x.id === a.id ? { ...x, identity: { ...seen } } : x)) }));
      return true;
    }
    const same = a.kind === "discord" || a.kind === "whatsapp" ? this.byIdentity(a.kind, seen.value) : undefined;
    this.update((d) => {
      if (!same) return { ...d, accounts: d.accounts.map((x) => (x.id === a.id ? { ...x, identity: { ...seen } } : x)) };
      // (what AI was allowed is the kept account's alone; a place keeps the default it had)
      return {
        ...d,
        accounts: d.accounts.filter((x) => x.id !== a.id).map((x) => {
          if (x.id !== same.id || !x.removed) return x;
          const { removed: _r, ...back } = x;
          return back;
        }),
        runtimes: d.runtimes.map((x) => (x.account === a.id ? { ...x, account: same.id } : x)),
        uses: d.uses.map((x) => (x.account === a.id ? { ...x, account: same.id } : x)),
        ai: d.ai.filter((g) => g.account !== a.id),
      };
    });
    return true;
  }

  setLabel(id: string, label: string | null): void {
    this.update((d) => ({ ...d, accounts: d.accounts.map((a) => (a.id === id ? { ...a, label: label?.trim() || null } : a)) }));
  }

  /**
   * Takes an account off the list, with its uses and AI grants. It signs nothing out and deletes no session, cache or
   * history; adding it again gives the same account back, used nowhere.
   */
  removeAccount(id: string): void {
    this.update((d) => ({
      ...d,
      accounts: d.accounts.map((a) => (a.id === id ? { ...a, removed: true } : a)),
      uses: d.uses.filter((u) => u.account !== id),
      ai: d.ai.filter((g) => g.account !== id),
    }));
  }

  /** A removed account is on the list again, used nowhere. */
  restoreAccount(id: string): void {
    this.update((d) => ({
      ...d,
      accounts: d.accounts.map((a) => {
        if (a.id !== id) return a;
        const { removed: _r, ...back } = a;
        return back;
      }),
    }));
  }

  /** A sign-in that ended for good (the provider's sign-out was done): its record goes, and its account when it was the last. */
  dropRuntime(connection: string): void {
    this.update((d) => {
      const r = d.runtimes.find((x) => x.id === connection);
      if (!r) return d;
      const last = !d.runtimes.some((x) => x.account === r.account && x !== r);
      return {
        ...d,
        accounts: last ? d.accounts.filter((a) => a.id !== r.account) : d.accounts,
        runtimes: d.runtimes.filter((x) => x !== r),
        uses: d.uses.filter((u) => u.runtime !== r.id),
        ai: last ? d.ai.filter((g) => g.account !== r.account) : d.ai,
      };
    });
  }

  // ---------- where they're used ----------

  usesOf(account: string): Use[] {
    return this.d.uses.filter((u) => u.account === account);
  }

  /** The place's own uses, in order. */
  usesIn(place: Place, kind?: Kind): Use[] {
    return this.d.uses.filter((u) => samePlace(u.place, place) && (!kind || this.account(u.account)?.kind === kind));
  }

  /** The uses that count in a place: a store's own of that kind when it has any, else the Stores section's. */
  private effective(place: Place, kind: Kind): Use[] {
    const own = this.usesIn(place, kind);
    return own.length || place.type !== "store" ? own : this.usesIn({ type: "persons", id: "stores" }, kind);
  }

  /**
   * The account to use in a place: exactly `account` when it's named, else the place's default (or its only one). Never
   * another one instead: it throws, with the reason to show.
   */
  resolve(place: Place, kind: Kind, account?: string | null): { account: Account; runtime: Runtime; use: Use } {
    const uses = this.effective(place, kind);
    const found = account ? uses.filter((u) => u.account === account) : uses;
    if (account && !found.length) throw new ConnectionError("That account isn't used here: choose it in the section's + menu.");
    if (!found.length) throw new ConnectionError(`No ${KIND_NAME[kind]} account is used here: choose one in the section's + menu.`);
    const use = found.find((u) => u.default) ?? (found.length === 1 ? found[0] : undefined);
    if (!use) throw new ConnectionError("More than one account could be used here: choose which one.");
    return { account: this.account(use.account)!, runtime: this.runtime(use.runtime)!, use };
  }

  /**
   * The account is used in `place` too (with its only runtime unless one is named); the place's first of its kind is
   * its default. `instead`: in the place of that account there, its default with it. AI gets nothing by this.
   */
  addUse(place: Place, account: string, o: { runtime?: string; instead?: string } = {}): void {
    if (!isPlace(place)) throw new ConnectionError("No such place");
    const a = this.account(account);
    if (!a || a.removed) throw new ConnectionError("No such account");
    const mine = this.runtimes(account);
    const runtime = o.runtime ? mine.find((r) => r.id === o.runtime) : mine.length === 1 ? mine[0] : undefined;
    if (!runtime) throw new ConnectionError("Choose which of the account's sign-ins to use");
    const old = o.instead && o.instead !== account ? this.usesIn(place, a.kind).filter((u) => u.account === o.instead) : [];
    if (o.instead && o.instead !== account && !old.length) throw new ConnectionError("The account to change isn't used here any more");
    this.update((d) => {
      const here = d.uses.filter((u) => samePlace(u.place, place) && this.account(u.account)?.kind === a.kind);
      const had = here.find((u) => u.account === account);
      const gone = new Set(old.map(useKey));
      const isDefault = old.some((u) => u.default) || !here.length;
      const uses: Use[] = [];
      for (const u of d.uses) {
        if (!gone.has(useKey(u))) uses.push(had && useKey(u) === useKey(had) && isDefault ? { ...u, default: true } : u);
        else if (!had && useKey(u) === useKey(old[0]!)) uses.push({ rev: 0, place, account, runtime: runtime.id, default: isDefault });
      }
      if (!had && !old.length) uses.push({ rev: 0, place, account, runtime: runtime.id, default: isDefault });
      return { ...d, uses, ai: o.instead && old.length ? d.ai.filter((g) => !(samePlace(g.place, place) && g.account === o.instead)) : d.ai };
    });
  }

  /**
   * The account isn't used in `place` any more, nor by AI there. Nothing else: it stays signed in, with its caches and
   * history, and everywhere else it's used. No other account becomes the default.
   */
  removeUse(place: Place, account: string): void {
    this.update((d) => ({
      ...d,
      uses: d.uses.filter((u) => !(samePlace(u.place, place) && u.account === account)),
      ai: d.ai.filter((g) => !(samePlace(g.place, place) && g.account === account)),
    }));
  }

  setDefault(place: Place, account: string): void {
    const kind = this.account(account)?.kind;
    const pick = kind && this.usesIn(place, kind).find((u) => u.account === account);
    if (!pick) throw new ConnectionError("That account isn't used here");
    const key = useKey(pick);
    this.update((d) => ({ ...d, uses: d.uses.map((u) => (samePlace(u.place, place) && this.account(u.account)?.kind === kind ? { ...u, default: useKey(u) === key } : u)) }));
  }

  // ---------- AI ----------

  /** What the user let AI do with an account in one place; null: nothing. Being used there is never enough. */
  aiAccess(place: Place, account: string): AiGrant["access"] | null {
    return this.d.ai.find((g) => samePlace(g.place, place) && g.account === account)?.access ?? null;
  }

  /** The user's own choice (null: none). The account must be used there. */
  setAiAccess(place: Place, account: string, access: AiGrant["access"] | null): void {
    if (access && !this.usesIn(place).some((u) => u.account === account)) throw new ConnectionError("That account isn't used here");
    this.update((d) => {
      const rest = d.ai.filter((g) => !(samePlace(g.place, place) && g.account === account));
      return { ...d, ai: access ? [...rest, { rev: 0, place, account, access }] : rest };
    });
  }
}
