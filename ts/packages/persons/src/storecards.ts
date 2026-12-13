// The person panel's STORES: one card per SpokPay store of someone in SpokPay; a click opens its site.
// `storeSlugs` / `storeCards` are pure. `PersonStores` keeps what SpokPay answered (memory and
// <dir>/spokpay-stores.json), so the panel shows cards at once (`now`) and reads SpokPay after (`read`, GETs only).
// Sources, one card per slug: the remembered links (spokpay-links.json), the imported notes, the CRM by Discord handle.
// The first two need no API, so cards still show without a key, without crm:read, rate limited or offline.
// Stores set in Edit person (Person.spokpayStores) replace all of these ([] = none); a Blox Survivors link adds its card.
// Their Discord server adds one too: the invite set in Edit person (Person.discordServer), else the first store's: the
// CRM's, else the one its site links to most (storediscord.ts). Its name and icon are Discord's public answer. None of
// the last two needs SpokPay's API, and SpokPay's pauses and theirs are apart.
// A store set by its own site (custom domain) opens that site; it shows as its SpokPay store: first the one whose slug
// or name is the domain's name (claraboustore.com: slug claraboustore, or "Clara Bou Store"), else the one the site's
// page names whose spokpay.com address redirects to the site (sharkrobux.com: "Shark Store", slug shark-store; see
// storesite.ts); else as the page's own name and icon, else as the domain.
import { readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { groupOf } from "./model/spokpay-group.ts";
import type { AppData, Person } from "./model/types.ts";
import { STORE_STATES, type OwnerStore, type SpStore } from "./spokpay-core.ts";
import { discordUsernames, isSlug, personStores, spError } from "./spokpay-view.ts";
import { isPlatformInvite, SPOKPAY_SERVER, storeInvite, type DiscordLook } from "./storediscord.ts";
import { bloxSub, discordCode, isInviteCode, isStoreEntry, siteHost } from "./storefields.ts";
import { sitePage, type SiteLook, type SiteWeb } from "./storesite.ts";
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

/** The letters and digits of a name, lowercase: "Clara Bou Store" and "clara-bou-store" are both "claraboustore". */
const bare = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** What a store's site is searched by in SpokPay's store list: its domain's name ("claraboustore"). */
export const siteName = (url: string): string => siteHost(url).split(".")[0]!;

/** The store of these whose slug or name is the site's domain name, if one. */
export function siteStore<T extends { slug: string; name: string }>(url: string, stores: readonly T[]): T | undefined {
  const key = bare(siteName(url));
  return key ? stores.find((s) => bare(s.slug) === key) ?? stores.find((s) => bare(s.name) === key) : undefined;
}

/** Their stores' slugs, deleted ones (as the CRM says) left out. CRM-only ones come last, so cards already shown stay put.
 *  The ones set in Edit person, when set, are the only ones (in or out of SpokPay): slugs or sites (https URLs). */
export function storeSlugs(p: Person, data: Pick<AppData, "stores">, links: Pick<SpLinks, "people" | "stores">, crm: readonly OwnerStore[]): string[] {
  if (p.spokpayStores) return p.spokpayStores.filter(isStoreEntry);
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
  /** "blox": their Blox Survivors partnership, "discord": their store's Discord server (slug ""). */
  kind: "spokpay" | "blox" | "discord";
  /** "" for a site no SpokPay store was found for. */
  slug: string;
  name: string;
  /** Its SpokPay address, which redirects to the store's current site (its own domain or <slug>.spokpay.com);
   *  set by its site, that site. */
  url: string;
  sub: string;
  /** "" when open or unknown. */
  state: "" | "frozen" | "closed";
  iconUrl: string | null;
}

/** One card per store: a slug, or a site (https URL) whose store `site` says (else the CRM's by name; else none: the
 *  name and icon its page shows, `look`). */
export function storeCards(stores: readonly string[], crm: readonly OwnerStore[], info: (slug: string) => StoreInfo | null, site: (url: string) => string | null = () => null, look: (url: string) => SiteLook | null = () => null): StoreCard[] {
  return stores.map((entry) => {
    const own = isSlug(entry) ? null : entry;
    const slug = own ? (site(own) ?? siteStore(own, crm)?.slug ?? "") : entry;
    const c = slug ? crm.find((s) => s.slug === slug) : undefined;
    const i = slug ? info(slug) : null;
    const state = c?.state === "closed" ? "closed" : c?.state === "frozen" || (!c && i?.frozen) ? "frozen" : "";
    const l = own ? look(own) : null;
    const name = c?.name || i?.name || l?.name || (own ? siteHost(own) : slug);
    return { kind: "spokpay", slug, name, url: own ?? `https://spokpay.com/${slug}`, sub: own ? bloxSub(own) : `spokpay.com/${slug}`, state, iconUrl: i?.iconUrl ?? l?.iconUrl ?? null };
  });
}

/** Their Blox Survivors partnership link as a card, or none. */
export const bloxCard = (p: Pick<Person, "bloxSurvivors">): StoreCard[] =>
  p.bloxSurvivors ? [{ kind: "blox", slug: "", name: "Blox Survivors", url: p.bloxSurvivors, sub: bloxSub(p.bloxSurvivors), state: "", iconUrl: null }] : [];

/** A Discord server as a card: what Discord says of its invite, else just "Discord". */
export const discordCard = (code: string, look: DiscordLook | null): StoreCard => ({ kind: "discord", slug: "", name: look?.name ?? "Discord", url: `https://discord.gg/${code}`, sub: `discord.gg/${code}`, state: "", iconUrl: look?.iconUrl ?? null });

/** The cards of what is set in Edit person alone (no store or invite looked up). */
export function ownCards(p: Pick<Person, "bloxSurvivors" | "discordServer">): StoreCard[] {
  const code = discordCode(p.discordServer ?? "");
  return [...bloxCard(p), ...(code ? [discordCard(code, null)] : [])];
}

/** The SpokPay store cards, and apart the ones that never count as a store: Blox Survivors, then Discord. The panel
 *  hangs those under the first store as tabs (with no store, the first is a card and the other hangs under it). */
export function splitCards<T extends { kind?: string }>(cards: readonly T[]): { stores: T[]; tabs: T[] } {
  const tabs = ["blox", "discord"].flatMap((k) => cards.find((c) => c.kind === k) ?? []);
  return { stores: cards.filter((c) => c.kind !== "blox" && c.kind !== "discord"), tabs };
}

const CRM_TTL = 10 * 60_000;
const INFO_TTL = 6 * 3_600_000;
/** After a failed read (offline, rate limited…) SpokPay isn't asked again for this long. */
const PAUSE = 60_000;
const READS_AT_ONCE = 4;
/** Once the stores are read, the cards wait this long at most for the Discord server; a later answer is kept for next time. */
const DISCORD_WAIT = 3_000;
/** A site's store is looked for among this many stores (each one GET of its spokpay.com address). */
const SITE_TRIES = 6;
const KEPT = 500;

type Kept<T> = Record<string, { at: number; v: T }>;
/** A site's page (SiteWeb.page), asked for once in a `read`: its store and its Discord are both read from it. */
type Page = SiteWeb["page"];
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

const readLook = (x: unknown): SiteLook | null | undefined => {
  if (x === null) return null;
  const l = obj(x);
  return typeof l.name === "string" ? { name: l.name, iconUrl: typeof l.iconUrl === "string" && l.iconUrl.startsWith("https://") ? l.iconUrl : null } : undefined;
};

const readServer = (x: unknown): DiscordLook | null | undefined => {
  if (x === null) return null;
  const l = obj(x);
  return typeof l.id === "string" && typeof l.name === "string" ? { id: l.id, name: l.name, iconUrl: typeof l.iconUrl === "string" && l.iconUrl.startsWith("https://") ? l.iconUrl : null } : undefined;
};

const readTies = (x: unknown): OwnerStore[] | undefined =>
  Array.isArray(x)
    ? x.map(obj).flatMap((s): OwnerStore[] => {
        const state = STORE_STATES.find((k) => k === s.state);
        return typeof s.slug === "string" && state ? [{ slug: s.slug, name: String(s.name ?? ""), state, role: String(s.role ?? ""), contact: String(s.contact ?? ""), ...(typeof s.server === "string" && isInviteCode(s.server) ? { server: s.server } : {}) }] : [];
      })
    : undefined;

export class PersonStores {
  private crm: Kept<OwnerStore[]> = {};
  /** null: SpokPay's store list doesn't have it. */
  private info: Kept<StoreInfo | null> = {};
  /** A site's host ("sharkrobux.com") → its store's slug; null: none found. */
  private sites: Kept<string | null> = {};
  /** A site's host → the name and icon its page shows (a site no store was found for); null: none. */
  private looks: Kept<SiteLook | null> = {};
  /** A store card's url → the Discord invite code its site links to; null: none. */
  private codes: Kept<string | null> = {};
  /** An invite code → its server; null: no such invite (any more). */
  private invites: Kept<DiscordLook | null> = {};
  /** After a failed read, when a site ("page:<url>") or Discord ("invites") may be asked again. */
  private webAfter = new Map<string, number>();
  private asking = new Map<string, Promise<void>>();
  private running = 0;
  private waiting: (() => void)[] = [];
  private pausedUntil = 0;
  private saving: Promise<void> = Promise.resolve();
  private readonly file: string;

  constructor(
    private readonly sp: Api,
    dir: string,
    /** `web`: a site's page, spokpay.com's redirects and Discord's invites (storesiteweb.ts); without it a site is
     *  matched by name only and no Discord server is looked up. */
    private readonly o: { offline?: boolean; now?: () => number; web?: SiteWeb } = {},
  ) {
    this.file = join(dir, "spokpay-stores.json");
    try {
      const j = obj(JSON.parse(readFileSync(this.file, "utf8")));
      this.crm = readKept(j.crm, readTies);
      this.info = readKept(j.info, readInfo);
      this.sites = readKept(j.sites, (x) => (x === null || (typeof x === "string" && isSlug(x)) ? x : undefined));
      this.looks = readKept(j.looks, readLook);
      this.codes = readKept(j.codes, (x) => (x === null || (typeof x === "string" && isInviteCode(x)) ? x : undefined));
      this.invites = readKept(j.invites, readServer);
    } catch {
      // none yet
    }
  }

  /** Every SpokPay store whose admin row is known here (slug, name, icon): no call. */
  knownStores(): { slug: string; name: string; iconUrl: string | null }[] {
    return Object.entries(this.info).flatMap(([slug, k]) => (k.v ? [{ slug, name: k.v.name, iconUrl: k.v.iconUrl }] : []));
  }

  /** The cards from what is known here: no call. */
  now(p: Person, data: Pick<AppData, "stores">): StoreCard[] {
    const stores = this.spokpay(p, data);
    return [...stores, ...bloxCard(p), ...this.discord(p, stores[0])];
  }

  /** The Discord server's card: the invite set by hand, whatever Discord says of it; else the first store's, unless
   *  Discord says it's no invite or SpokPay's own server (one it answered for before one not asked yet). */
  private discord(p: Person, first: StoreCard | undefined): StoreCard[] {
    const own = discordCode(p.discordServer ?? "");
    const found = own || !first ? [] : [this.crmServer(p, first), this.codes[first.url]?.v].filter((c): c is string => !!c && this.fits(c));
    const code = own || (found.find((c) => this.invites[c]) ?? found[0]);
    return code ? [discordCard(code, this.invites[code]?.v ?? null)] : [];
  }

  /** The store's server in the CRM, if it has one. */
  private crmServer(p: Person, store: StoreCard): string | undefined {
    return store.slug ? this.ties(p).find((s) => s.slug === store.slug)?.server : undefined;
  }

  /** Whether a found invite may be the store's, as far as is known here. */
  private fits(code: string): boolean {
    const look = this.invites[code]?.v;
    return !isPlatformInvite(code) && look !== null && look?.id !== SPOKPAY_SERVER;
  }

  /** Their SpokPay store slugs from what's known here (the CRM as last read): no call. A site set by hand counts as
   *  the store its card shows (once a `read` found it), as the panel's STORES does. */
  slugsOf(p: Person, data: Pick<AppData, "stores">): string[] {
    return [...new Set(this.spokpay(p, data).map((c) => c.slug).filter(isSlug))];
  }

  /** Whether one of their stores is a site whose store isn't known here yet (a `read` may find it). */
  unknownSites(p: Person, data: Pick<AppData, "stores">): boolean {
    return this.spokpay(p, data).some((c) => !c.slug);
  }

  private spokpay(p: Person, data: Pick<AppData, "stores">): StoreCard[] {
    const crm = this.ties(p);
    return storeCards(storeSlugs(p, data, this.sp.links(), crm), crm, (s) => this.info[s]?.v ?? null, (url) => this.sites[siteHost(url)]?.v ?? null, (url) => this.looks[siteHost(url)]?.v ?? null);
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
    const pages = new Map<string, ReturnType<Page>>();
    const page: Page = (url) => {
      const got = pages.get(url) ?? this.o.web?.page(url) ?? Promise.resolve(null);
      pages.set(url, got);
      return got;
    };
    const discord = this.readDiscord(p, this.spokpay(p, data)[0], page);
    // a site no store was found for yet: SpokPay's store list searched by its domain name, then by its page's name
    const crm = this.ties(p);
    const sites = this.spokpay(p, data).filter((c) => !c.slug && this.old(this.sites[siteHost(c.url)], INFO_TTL));
    await Promise.all(sites.map((c) => this.once(`site:${siteHost(c.url)}`, "stores:read", () => this.readSite(c.url, crm, page))));
    const todo = this.spokpay(p, data).filter((c) => c.slug && this.old(this.info[c.slug], INFO_TTL));
    await Promise.all(todo.map((c) => this.once(`info:${c.slug}`, "stores:read", () => this.readInfo(c))));
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([discord, new Promise<void>((r) => (timer = setTimeout(r, DISCORD_WAIT)))]);
    clearTimeout(timer);
    return this.now(p, data);
  }

  /** Their Discord server where the kept answers are old: the invite set by hand, else the CRM's, else the one on the
   *  first store's site. */
  private async readDiscord(p: Person, first: StoreCard | undefined, read: Page): Promise<void> {
    const own = discordCode(p.discordServer ?? "");
    if (own) return this.readInvite(own);
    if (!first) return;
    const crm = this.crmServer(p, first);
    if (crm && !isPlatformInvite(crm)) {
      await this.readInvite(crm);
      if (this.fits(crm)) return;
    }
    const { url } = first;
    if (this.old(this.codes[url], INFO_TTL)) {
      await this.onWeb(`page:${url}`, `page:${url}`, async () => {
        const page = await read(url);
        this.codes[url] = { at: this.time(), v: page && storeInvite(page.html) };
      });
    }
    const code = this.codes[url]?.v;
    if (code) await this.readInvite(code);
  }

  private async readInvite(code: string): Promise<void> {
    if (!this.old(this.invites[code], INFO_TTL)) return;
    await this.onWeb(`invite:${code}`, "invites", async (web) => {
      this.invites[code] = { at: this.time(), v: await web.invite(code) };
    });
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

  /** The store whose slug or name is the domain's name; else one the page names (or theirs in the CRM) whose spokpay.com
   *  address redirects to this site. A network error on the site's side leaves it unknown (asked again next time). */
  private async readSite(url: string, crm: readonly OwnerStore[], read: Page): Promise<void> {
    const host = siteHost(url);
    const keep = (hit: SpStore | undefined, look: SiteLook | null): void => {
      const at = this.time();
      this.sites[host] = { at, v: hit?.slug ?? null };
      if (hit) this.info[hit.slug] = { at, v: { name: hit.name, iconUrl: hit.iconUrl, frozen: hit.frozenAt !== null } };
      if (!hit) this.looks[host] = { at, v: look };
    };
    const byDomain = await this.sp.stores(siteName(url));
    const named = siteStore(url, byDomain);
    const web = this.o.web;
    if (named || !web) return keep(named, null);
    let failed = false;
    const page = await read(url).catch(() => ((failed = true), null));
    const look = page ? sitePage(page.html, page.url) : null;
    const found = new Map<string, { slug: string; name: string; full?: SpStore }>();
    const byName = look ? await this.sp.stores(look.name) : [];
    for (const s of [...byName, ...byDomain]) if (!found.has(s.slug)) found.set(s.slug, { slug: s.slug, name: s.name, full: s });
    for (const s of crm) if (s.state !== "deleted" && !found.has(s.slug)) found.set(s.slug, s);
    // the likeliest first: the page's very name
    const same = (n: string): number => (look && bare(n) === bare(look.name) ? 0 : 1);
    for (const s of [...found.values()].sort((a, b) => same(a.name) - same(b.name)).slice(0, SITE_TRIES)) {
      const to = await web.home(s.slug).catch(() => ((failed = true), null));
      if (to !== host) continue;
      const full = s.full ?? (await this.sp.stores(s.slug)).find((x) => x.slug === s.slug);
      if (full) return keep(full, null);
      this.sites[host] = { at: this.time(), v: s.slug };
      return;
    }
    if (!failed) keep(undefined, look);
    else if (look) this.looks[host] = { at: this.time(), v: look };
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

  /** `once` for a site or Discord: no key needed, none of SpokPay's reads or pauses; a failure stops only `lane`'s. */
  private onWeb(key: string, lane: string, read: (web: SiteWeb) => Promise<void>): Promise<void> {
    const had = this.asking.get(key);
    if (had) return had;
    const web = this.o.web;
    if (!web || this.o.offline || this.time() < (this.webAfter.get(lane) ?? 0)) return Promise.resolve();
    const run = (async () => {
      try {
        await read(web);
        this.save();
      } catch (e) {
        this.webAfter.set(lane, this.time() + Math.max(PAUSE, retryMs(e)));
      } finally {
        this.asking.delete(key);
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
        await writeFile(tmp, JSON.stringify({ crm: newest(this.crm), info: newest(this.info), sites: newest(this.sites), looks: newest(this.looks), codes: newest(this.codes), invites: newest(this.invites) }), { mode: 0o600 });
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
