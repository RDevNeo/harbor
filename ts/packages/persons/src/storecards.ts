// The person panel's STORES: one card per SpokPay store of someone in SpokPay; a click opens its site.
// `storeSlugs` / `storeCards` are pure. `PersonStores` keeps what SpokPay answered (memory and
// <dir>/spokpay-stores.json), so the panel shows cards at once (`now`) and reads SpokPay after (`read`, GETs only).
// Sources, one card per slug: the remembered links (spokpay-links.json), the imported notes, the CRM by Discord handle.
// The first two need no API, so cards still show without a key, without crm:read, rate limited or offline.
// Stores set in Edit person (Person.spokpayStores) replace all of these ([] = none); a Blox Survivors link adds its card.
import { readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { groupOf } from "./model/spokpay-group.ts";
import type { AppData, Person } from "./model/types.ts";
import { STORE_STATES, type OwnerStore, type SpStore } from "./spokpay-core.ts";
import { discordUsernames, isSlug, personStores, spError } from "./spokpay-view.ts";
import { bloxSub } from "./storefields.ts";
import type { SpLinks, Spokpay } from "./spokpay.ts";

/** "C-7 · banana-buxx, destiny-robux · active". The status is the client's, never a store's state. */
const CLIENT_LINE = /^C-\d+ · (.+) · (?:active|at_risk|churned|onboarding)$/;

/** The slugs of the imported client line: a whole line of exactly that shape, every slug valid; else none. */
export function noteSlugs(notes: string | undefined): string[] {
  for (const line of (notes ?? "").split("\n")) {
    const m = CLIENT_LINE.exec(line.trim());
    if (!m) continue;
    const slugs = m[1]!.split(", ");
    if (slugs.every(isSlug)) return [...new Set(slugs)];
  }
  return [];
}

/** Their stores' slugs, deleted ones (as the CRM says) left out. CRM-only ones come last, so cards already shown stay put.
 *  The ones set in Edit person, when set, are the only ones (in or out of SpokPay). */
export function storeSlugs(p: Person, data: Pick<AppData, "stores">, links: Pick<SpLinks, "people" | "stores">, crm: readonly OwnerStore[]): string[] {
  if (p.spokpayStores) return p.spokpayStores.filter(isSlug);
  if (!groupOf(p)) return [];
  const deleted = new Set(crm.filter((s) => s.state === "deleted").map((s) => s.slug));
  const all = [links.people[p.id], ...personStores(p, data).map((s) => links.stores[s.id]), ...noteSlugs(p.notes), ...crm.map((s) => s.slug)];
  return [...new Set(all)].filter((s): s is string => typeof s === "string" && isSlug(s) && !deleted.has(s));
}

/** What SpokPay's store list says of a store. */
export interface StoreInfo {
  name: string;
  iconUrl: string | null;
  frozen: boolean;
}

export interface StoreCard {
  /** "blox": their Blox Survivors partnership (slug ""). */
  kind: "spokpay" | "blox";
  slug: string;
  name: string;
  /** Its SpokPay address, which redirects to the store's current site (its own domain or <slug>.spokpay.com). */
  url: string;
  sub: string;
  /** "" when open or unknown. */
  state: "" | "frozen" | "closed";
  iconUrl: string | null;
}

export function storeCards(slugs: readonly string[], crm: readonly OwnerStore[], info: (slug: string) => StoreInfo | null): StoreCard[] {
  return slugs.map((slug) => {
    const c = crm.find((s) => s.slug === slug);
    const i = info(slug);
    const state = c?.state === "closed" ? "closed" : c?.state === "frozen" || (!c && i?.frozen) ? "frozen" : "";
    return { kind: "spokpay", slug, name: c?.name || i?.name || slug, url: `https://spokpay.com/${slug}`, sub: `spokpay.com/${slug}`, state, iconUrl: i?.iconUrl ?? null };
  });
}

/** Their Blox Survivors partnership link as a card, or none. */
export const bloxCard = (p: Pick<Person, "bloxSurvivors">): StoreCard[] =>
  p.bloxSurvivors ? [{ kind: "blox", slug: "", name: "Blox Survivors", url: p.bloxSurvivors, sub: bloxSub(p.bloxSurvivors), state: "", iconUrl: null }] : [];

const CRM_TTL = 10 * 60_000;
const INFO_TTL = 6 * 3_600_000;
/** After a failed read (offline, rate limited…) SpokPay isn't asked again for this long. */
const PAUSE = 60_000;
const READS_AT_ONCE = 4;
const KEPT = 500;

type Kept<T> = Record<string, { at: number; v: T }>;
type Api = Pick<Spokpay, "status" | "stores" | "ownerTies" | "links">;

const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function readKept<T>(v: unknown, read: (x: unknown) => T | undefined): Kept<T> {
  const out: Kept<T> = {};
  for (const [k, x] of Object.entries(obj(v))) {
    const e = obj(x);
    const value = read(e.v);
    if (typeof e.at === "number" && value !== undefined) out[k] = { at: e.at, v: value };
  }
  return out;
}

const readInfo = (x: unknown): StoreInfo | null | undefined => {
  if (x === null) return null;
  const i = obj(x);
  return typeof i.name === "string" ? { name: i.name, iconUrl: typeof i.iconUrl === "string" ? i.iconUrl : null, frozen: i.frozen === true } : undefined;
};

const readTies = (x: unknown): OwnerStore[] | undefined =>
  Array.isArray(x)
    ? x.map(obj).flatMap((s): OwnerStore[] => {
        const state = STORE_STATES.find((k) => k === s.state);
        return typeof s.slug === "string" && state ? [{ slug: s.slug, name: String(s.name ?? ""), state, role: String(s.role ?? ""), contact: String(s.contact ?? "") }] : [];
      })
    : undefined;

export class PersonStores {
  private crm: Kept<OwnerStore[]> = {};
  /** null: SpokPay's store list doesn't have it. */
  private info: Kept<StoreInfo | null> = {};
  private asking = new Map<string, Promise<void>>();
  private running = 0;
  private waiting: (() => void)[] = [];
  private pausedUntil = 0;
  private saving: Promise<void> = Promise.resolve();
  private readonly file: string;

  constructor(
    private readonly sp: Api,
    dir: string,
    private readonly o: { offline?: boolean; now?: () => number } = {},
  ) {
    this.file = join(dir, "spokpay-stores.json");
    try {
      const j = obj(JSON.parse(readFileSync(this.file, "utf8")));
      this.crm = readKept(j.crm, readTies);
      this.info = readKept(j.info, readInfo);
    } catch {
      // none yet
    }
  }

  /** The cards from what is known here: no call. */
  now(p: Person, data: Pick<AppData, "stores">): StoreCard[] {
    return [...this.spokpay(p, data), ...bloxCard(p)];
  }

  private spokpay(p: Person, data: Pick<AppData, "stores">): StoreCard[] {
    const crm = this.ties(p);
    return storeCards(storeSlugs(p, data, this.sp.links(), crm), crm, (s) => this.info[s]?.v ?? null);
  }

  /** The cards once SpokPay is read where the kept answers are old. Never throws: a failed read keeps what is known. */
  async read(p: Person, data: Pick<AppData, "stores">): Promise<StoreCard[]> {
    const names = groupOf(p) ? discordUsernames(p) : [];
    const key = names.join(",");
    if (key && this.may("crm:read") && this.old(this.crm[key], CRM_TTL)) {
      await this.once(`crm:${key}`, "crm:read", async () => {
        this.crm[key] = { at: this.time(), v: await this.sp.ownerTies(names) };
      });
    }
    const todo = this.spokpay(p, data).filter((c) => this.old(this.info[c.slug], INFO_TTL));
    await Promise.all(todo.map((c) => this.once(`info:${c.slug}`, "stores:read", () => this.readInfo(c))));
    return this.now(p, data);
  }

  private ties(p: Person): OwnerStore[] {
    return this.crm[discordUsernames(p).join(",")]?.v ?? [];
  }

  /** The store list is a search by name or slug: only the very same slug counts. */
  private async readInfo(c: StoreCard): Promise<void> {
    const pick = (l: SpStore[]): SpStore | undefined => l.find((s) => s.slug === c.slug);
    const hit = pick(await this.sp.stores(c.slug)) ?? (c.name !== c.slug ? pick(await this.sp.stores(c.name)) : undefined);
    this.info[c.slug] = { at: this.time(), v: hit ? { name: hit.name, iconUrl: hit.iconUrl, frozen: hit.frozenAt !== null } : null };
  }

  private time(): number {
    return this.o.now?.() ?? Date.now();
  }

  private old(k: { at: number } | undefined, ttl: number): boolean {
    return !k || this.time() - k.at >= ttl;
  }

  private may(perm: "crm:read" | "stores:read"): boolean {
    const st = this.sp.status();
    return !this.o.offline && st.connected && st.permissions[perm] !== false && this.time() >= this.pausedUntil;
  }

  /** One read per key at a time (asked twice, the same one is awaited), a few at once in all; skipped while paused. */
  private once(key: string, perm: "crm:read" | "stores:read", read: () => Promise<void>): Promise<void> {
    const had = this.asking.get(key);
    if (had) return had;
    const run = (async () => {
      if (this.running >= READS_AT_ONCE) await new Promise<void>((r) => this.waiting.push(r));
      else this.running++;
      try {
        if (!this.may(perm)) return;
        await read();
        this.save();
      } catch (e) {
        // a missing permission stops its own reads only (status says so once asked again); anything else pauses them all
        if (spError(e).code !== "NOT_AUTHORIZED") this.pausedUntil = this.time() + Math.max(PAUSE, retryMs(e));
      } finally {
        this.asking.delete(key);
        const next = this.waiting.shift();
        if (next) next();
        else this.running--;
      }
    })();
    this.asking.set(key, run);
    return run;
  }

  /** Written in order, atomically, off the main thread; the newest entries only. */
  private save(): void {
    this.saving = this.saving
      .then(async () => {
        const newest = <T>(k: Kept<T>): Kept<T> =>
          Object.fromEntries(
            Object.entries(k)
              .sort((a, b) => b[1].at - a[1].at)
              .slice(0, KEPT),
          );
        const tmp = `${this.file}.${process.pid}.tmp`;
        await writeFile(tmp, JSON.stringify({ crm: newest(this.crm), info: newest(this.info) }), { mode: 0o600 });
        await rename(tmp, this.file);
      })
      .catch(() => {});
  }

  /** The file is written (tests). */
  saved(): Promise<void> {
    return this.saving;
  }
}

function retryMs(e: unknown): number {
  const s = Number((e as { retryAfter?: unknown } | null)?.retryAfter);
  return Number.isFinite(s) && s > 0 ? Math.min(s, 3600) * 1000 : 0;
}
