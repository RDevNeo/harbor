// SpokEnvios alerts: a paid order of a partner store still awaiting delivery past the late threshold, and a customer
// writing in an order's chat, as Hub notifications (kind "envios": this PC's popup and the phones'). The SpokEnvios
// delivery API key (`dk_live_…`, one per delivery company) is pasted once and kept ONLY in <dir>/spokenvios.json (0600,
// never sent to the phone or the UI, never logged; only ever sent to SpokPay's delivery API), as spokpay.ts keeps the
// admin key. <dir>/spokenvios-settings.json holds the alert settings; <dir>/spokenvios-state.json what was announced,
// the event feed's cursor and the stores known, so a restart neither repeats an alert nor loses one. Every minute:
// GET /orders (every page) for the late ones, and GET /events after the cursor for the messages (SpokPay keeps the
// feed only while it's read at least every 10 minutes).
// The partner stores (Settings' list, with nothing awaiting delivery too): the API has no list of them, so they are
// gathered from the orders and events, from the ledger (GET /deliveries, the last 90 days the first time, then from
// its newest row on) and from Persons' own SpokPay stores matched to those ids; each one not seen in an order lately is
// asked GET /credits?store= (422 PARTNERSHIP_NOT_ACTIVE: not a partner, hidden). That runs at start, when a key is
// saved and every 6 hours, not every minute. The pure part is spokenvios-core.ts.
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writePrivate } from "@harbor/store";
import * as core from "./spokenvios-core.ts";
import type { EnviosOrder, EnviosSettings, LateMark, OwnStore } from "./spokenvios-core.ts";

const TIMEOUT = 20_000;
export const POLL_MS = 60_000;
/** After a 401 the key is tried again this rarely (it may be fixed on SpokPay's side). */
const BAD_KEY_RETRY_MS = 10 * 60_000;
/** Pages read in one look, at most (orders: 100 each; events: 100 each). */
const MAX_PAGES = 30;
/** Ledger pages (200 rows each) in one look, at most: 90 days were 60 pages; the rest is read on the next tick. */
const MAX_LEDGER_PAGES = 100;
/** Partnership checks (GET /credits) in one look, at most; the rest on the next. */
const MAX_CHECKS = 60;
/** After a failed stores look, the next one this much later. */
const STORES_RETRY_MS = 15 * 60_000;

export interface EnviosStatus {
  connected: boolean;
  /** "dk_live_…1a2b" */
  keyHint: string;
  savedAt: number | null;
  /** The last look that worked (ms). */
  checkedAt: number | null;
  error: string;
  /** Orders awaiting delivery at the last look, and how many of them are late. */
  waiting: number;
  late: number;
  base: string;
}

export interface EnviosStoreRow {
  id: string;
  name: string;
  /** Orders of it awaiting delivery at the last look. */
  waiting: number;
}

export interface EnviosView {
  status: EnviosStatus;
  settings: EnviosSettings;
  /** Every partner store known (orders, events, the ledger, Persons' own stores that partner), by name; not those
   *  SpokPay says aren't partners (unless picked). */
  stores: EnviosStoreRow[];
}

/** One alert, as Hub's notifier takes it. */
export interface EnviosAlert {
  key: string;
  title: string;
  body: string;
  url: string;
}

type Fetch = (url: URL, init: { method: string; headers: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;

export interface SpokEnviosOptions {
  dir: string;
  alert: (a: EnviosAlert) => void;
  /** Something the settings show changed (status, stores, settings). */
  changed?: () => void;
  log?: (...a: unknown[]) => void;
  fetch?: Fetch;
  /** The delivery API's base (`HUB_SPOKENVIOS_API` overrides the default). */
  base?: string;
  /** ms */
  now?: () => number;
  /** Persons' SpokPay stores (slug, name, icon): matched to the delivery API's store ids to find and name the user's
   *  own partner stores. No call: what Persons already knows. */
  ownStores?: () => readonly OwnStore[];
}

export interface SpokEnvios {
  status(): EnviosStatus;
  view(): EnviosView;
  settings(): EnviosSettings;
  /** Checks the key with one call (a 401 throws) and keeps it. */
  setKey(raw: string): Promise<EnviosStatus>;
  clearKey(): EnviosStatus;
  /** Merges `patch` (normalizeSettings) into the settings and keeps them. */
  setSettings(patch: unknown): EnviosSettings;
  /** One look: the orders, then the events. Never throws. */
  tick(): Promise<void>;
  start(): void;
  stop(): void;
}

interface Account {
  version: 1;
  key: string;
  savedAt: number;
}

interface State {
  version: 1;
  /** The event feed's cursor; null before the first read. */
  cursor: number | null;
  late: Record<string, LateMark>;
  stores: Record<string, StoreMark>;
  /** The ledger's next read starts here (ms: its newest row); null: the last 90 days. */
  ledgerSince: number | null;
  /** Persons' store slug → its delivery API id, as last matched. */
  own: Record<string, string>;
}

interface StoreMark {
  /** "" while only the ledger's rows named it (no order of it was visible). */
  name: string;
  /** Last seen in an order, an event or the ledger (ms). */
  seen: number;
  icon?: string | null;
  /** Whether SpokPay says it partners with the company now; absent: not asked yet. */
  partner?: boolean;
  /** When that was last known (an order of it listed, or GET /credits). */
  partnerAt?: number;
  /** Its newest ledger row (ms). */
  delivered?: number;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {});

export function createSpokEnvios(o: SpokEnviosOptions): SpokEnvios {
  const log = o.log ?? (() => {});
  const changed = o.changed ?? (() => {});
  const now = o.now ?? Date.now;
  const http: Fetch = o.fetch ?? ((url, init) => fetch(url, init));
  const base = o.base ?? (process.env.HUB_SPOKENVIOS_API || core.DEFAULT_BASE);
  const KEY_FILE = join(o.dir, "spokenvios.json");
  const SETTINGS_FILE = join(o.dir, "spokenvios-settings.json");
  const STATE_FILE = join(o.dir, "spokenvios-state.json");
  const readJson = (f: string): unknown => {
    try {
      return JSON.parse(readFileSync(f, "utf8"));
    } catch {
      return null;
    }
  };
  const write = (f: string, v: unknown): void => {
    try {
      writePrivate(f, JSON.stringify(v, null, 2));
    } catch (e) {
      log("spokenvios: can't write", f, e instanceof Error ? e.message : String(e));
    }
  };

  let acct: Account | null = (() => {
    const j = obj(readJson(KEY_FILE));
    return j.version === 1 && core.isKey(j.key) ? { version: 1, key: j.key, savedAt: typeof j.savedAt === "number" ? j.savedAt : 0 } : null;
  })();
  let settings = core.normalizeSettings(readJson(SETTINGS_FILE));
  const state: State = (() => {
    const j = obj(readJson(STATE_FILE));
    const late: Record<string, LateMark> = {};
    for (const [id, m] of Object.entries(obj(j.late))) {
      const x = obj(m);
      if ((x.stage === 1 || x.stage === 2) && typeof x.seen === "number") late[id] = { stage: x.stage, seen: x.seen };
    }
    const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
    const stores: State["stores"] = {};
    for (const [id, s] of Object.entries(obj(j.stores))) {
      const x = obj(s);
      if (typeof x.name !== "string") continue;
      const m: StoreMark = { name: x.name, seen: num(x.seen) ?? 0 };
      if (typeof x.icon === "string") m.icon = x.icon;
      if (typeof x.partner === "boolean") m.partner = x.partner;
      const partnerAt = num(x.partnerAt);
      const delivered = num(x.delivered);
      if (partnerAt !== undefined) m.partnerAt = partnerAt;
      if (delivered !== undefined) m.delivered = delivered;
      stores[id] = m;
    }
    const own: Record<string, string> = {};
    for (const [slug, id] of Object.entries(obj(j.own))) if (typeof id === "string") own[slug] = id;
    return { version: 1, cursor: typeof j.cursor === "number" && Number.isFinite(j.cursor) ? j.cursor : null, late, stores, ledgerSince: num(j.ledgerSince) ?? null, own };
  })();
  const saveState = (): void => write(STATE_FILE, state);

  let error = "";
  let checkedAt: number | null = null;
  let listed: EnviosOrder[] = [];
  /** No call before this (a bad key, the rate limit). */
  let pauseUntil = 0;
  /** Message ids announced in this run (a crash between the alert and the cursor's write repeats none of these). */
  const announced = new Set<string>();
  /** Orders whose store a message named but no list had: asked once (GET /orders/<id>). */
  const askedOrder = new Set<string>();
  /** The partner stores' last look (ledger, partnerships) in this run; null: due (at start). */
  let storesAt: number | null = null;
  /** The ledger had more pages than one look reads: the next tick goes on. */
  let ledgerMore = false;

  const status = (): EnviosStatus => {
    const t = now();
    return {
      connected: !!acct,
      keyHint: acct ? core.keyHint(acct.key) : "",
      savedAt: acct?.savedAt ?? null,
      checkedAt,
      error,
      waiting: acct ? listed.length : 0,
      late: acct ? listed.filter((x) => x.paidAt !== null && t - x.paidAt > settings.late.minutes * 60_000).length : 0,
      base,
    };
  };

  async function request(route: string, query: Record<string, string | number | undefined> = {}, key = acct?.key): Promise<unknown> {
    if (!key) throw new core.EnviosError(401, "NOT_CONNECTED", "Add the SpokEnvios key first");
    const url = new URL(`${base}${route}`);
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    let res: Response;
    try {
      res = await http(url, { method: "GET", headers: { Authorization: `Bearer ${key}`, Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT) });
    } catch (e) {
      throw new core.EnviosError(0, "NETWORK", `Can't reach SpokEnvios (${e instanceof Error && e.name === "TimeoutError" ? "timed out" : e instanceof Error ? e.message : String(e)})`);
    }
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      // not JSON
    }
    log("spokenvios GET", route.replace(/\/orders\/[^/]+/, "/orders/…"), res.status); // never the key, never the text
    if (!res.ok) throw core.errorFrom(res.status, body, res.headers.get("retry-after"));
    return body;
  }

  const mark = (id: string): StoreMark => (state.stores[id] ??= { name: "", seen: 0 });
  /** A store an order or event named: SpokPay lists only partners' orders, so it partners now. True: worth a save. */
  const noteStore = (s: core.EnviosStore): boolean => {
    if (!s.id || !s.name) return false;
    const had = state.stores[s.id];
    const was = had ? `${had.name}|${had.partner}` : "";
    const m = mark(s.id);
    m.name = s.name;
    m.seen = now();
    m.partner = true;
    m.partnerAt = now();
    return was !== `${m.name}|${m.partner}`;
  };
  const storeName = (id: string): string => state.stores[id]?.name ?? "";

  /** Every page of GET /orders; throws when one fails. */
  async function allOrders(): Promise<EnviosOrder[]> {
    const out: EnviosOrder[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = core.readOrders(await request("/orders", { limit: 100, order: "oldest", cursor: cursor ?? undefined }));
      out.push(...page.orders);
      cursor = page.cursor;
      if (cursor === null) return out;
    }
    log("spokenvios: more than", MAX_PAGES, "pages of orders; the rest next look");
    return out;
  }

  async function lookOrders(): Promise<void> {
    const orders = await allOrders();
    listed = orders;
    let dirty = false;
    for (const x of orders) dirty = noteStore(x.store) || dirty;
    const before = JSON.stringify(Object.entries(state.late).map(([id, m]) => [id, m.stage]));
    const r = core.lateAlerts(orders, state.late, settings, now());
    state.late = r.marks;
    if (r.alerts.length > core.SUMMARY_OVER) {
      o.alert(core.lateSummary(r.alerts, (a) => storeName(a.order.store.id) || a.order.store.name));
    } else for (const a of r.alerts) o.alert(core.lateNote(a, storeName(a.order.store.id)));
    if (r.alerts.length) log("spokenvios:", r.alerts.length, "late order alert(s)");
    if (dirty || before !== JSON.stringify(Object.entries(state.late).map(([id, m]) => [id, m.stage]))) saveState();
  }

  async function storeOfOrder(orderId: string): Promise<void> {
    if (askedOrder.has(orderId)) return;
    askedOrder.add(orderId);
    try {
      // GET /orders/:id answers the order itself
      const x = core.readOrder(await request(`/orders/${encodeURIComponent(orderId)}`));
      if (x) noteStore(x.store);
    } catch {
      // delivered and gone, or hidden: the alert says "A partner store"
    }
  }

  async function lookEvents(): Promise<void> {
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = core.readEvents(await request("/events", { after: state.cursor ?? undefined }));
      for (const e of page.events) {
        const awaiting = core.readAwaitingEvent(e);
        if (awaiting) noteStore(awaiting.store);
        const m = core.readMessageEvent(e);
        if (!m || announced.has(m.id) || !core.isCustomerMessage(m)) continue;
        if (!settings.messages.on || !core.storeAllowed(settings.messages.stores, m.storeId)) continue;
        if (now() - m.createdAt > core.FRESH_MS) continue;
        announced.add(m.id);
        if (!storeName(m.storeId)) await storeOfOrder(m.orderId);
        o.alert(core.messageNote(m, storeName(m.storeId)));
      }
      const moved = page.cursor !== null && page.cursor !== state.cursor;
      if (moved) state.cursor = page.cursor;
      if (moved || page.events.length) saveState();
      if (!page.hasMore) return;
    }
  }

  /** The ledger from `state.ledgerSince` (oldest first): which stores were delivered for, and the names of those whose
   *  orders SpokPay still shows (partners now). */
  async function lookLedger(t: number): Promise<void> {
    const from = state.ledgerSince ?? t - core.LEDGER_DAYS * 24 * 3600_000;
    let cursor: string | null = null;
    let newest = state.ledgerSince ?? 0;
    ledgerMore = true;
    for (let i = 0; i < MAX_LEDGER_PAGES; i++) {
      const page = core.readLedger(await request("/deliveries", { since: from, limit: 200, include: "orders", cursor: cursor ?? undefined }));
      for (const r of page.rows) {
        const m = mark(r.storeId);
        m.seen = Math.max(m.seen, r.processedAt);
        m.delivered = Math.max(m.delivered ?? 0, r.processedAt);
        newest = Math.max(newest, r.processedAt);
      }
      for (const x of page.stores) {
        const m = mark(x.id);
        if (x.name) m.name = x.name;
        if (x.iconUrl) m.icon = x.iconUrl;
        m.partner = true;
        m.partnerAt = t;
      }
      if (page.isDone) {
        ledgerMore = false;
        break;
      }
      cursor = page.cursor;
    }
    // the next read starts at the newest row (that one again: rows only add a store, never twice)
    if (newest > 0) state.ledgerSince = newest;
    else state.ledgerSince ??= from;
    if (ledgerMore) log("spokenvios: more than", MAX_LEDGER_PAGES, "ledger pages; the rest next look");
  }

  /** Persons' SpokPay stores matched to the ids known here: they name a store the ledger only had an id for, and keep
   *  their slug. */
  function matchOwn(): void {
    const own = o.ownStores?.() ?? [];
    if (!own.length) return;
    const known: Record<string, { name: string; icon?: string | null }> = {};
    for (const [id, m] of Object.entries(state.stores)) if (m.name || m.icon) known[id] = { name: m.name, icon: m.icon ?? null };
    state.own = core.matchOwnStores(own, known);
    for (const s of own) {
      const id = state.own[s.slug];
      const m = id ? state.stores[id] : undefined;
      if (m && !m.name && s.name) m.name = s.name;
    }
  }

  /** GET /credits for each store not known to partner lately: 200 is a partner, 422 PARTNERSHIP_NOT_ACTIVE isn't. */
  async function checkPartners(t: number): Promise<void> {
    const due = Object.entries(state.stores)
      .filter(([, m]) => m.partnerAt === undefined || t - m.partnerAt >= core.STORES_EVERY_MS)
      .sort(([, a], [, b]) => (b.delivered ?? b.seen) - (a.delivered ?? a.seen))
      .slice(0, MAX_CHECKS);
    for (const [id, m] of due) {
      try {
        await request("/credits", { store: id });
        m.partner = true;
      } catch (e) {
        if (!core.isNotPartner(e)) throw e;
        m.partner = false;
      }
      m.partnerAt = t;
    }
  }

  /** The partner stores' look: the ledger, Persons' stores, the partnerships. A failure is logged and leaves what is
   *  known; it never shows as the alerts' error. */
  async function lookStores(): Promise<void> {
    const t = now();
    try {
      await lookLedger(t);
      matchOwn();
      await checkPartners(t);
      storesAt = t;
    } catch (e) {
      storesAt = t - core.STORES_EVERY_MS + STORES_RETRY_MS; // tried: again in a while, not every minute
      ledgerMore = false;
      if (e instanceof core.EnviosError && e.status === 429) pauseUntil = now() + (e.retryAfter ?? 60) * 1000;
      log("spokenvios: stores look:", e instanceof core.EnviosError ? e.code : "error");
    } finally {
      saveState();
    }
  }

  let running: Promise<void> | null = null;
  /** A look asked for while one runs (a key just saved, Look now): one more after it, with what's new by then. */
  let queued: Promise<void> | null = null;
  function tick(): Promise<void> {
    if (running) {
      queued ??= running.then(() => {
        queued = null;
        return tick();
      });
      return queued;
    }
    if (!acct || now() < pauseUntil) return Promise.resolve();
    running = (async () => {
      const was = acct;
      try {
        await lookOrders();
        await lookEvents();
        if (acct === was) {
          error = "";
          checkedAt = now();
        }
        if (acct === was && (ledgerMore || storesAt === null || now() - storesAt >= core.STORES_EVERY_MS)) await lookStores();
      } catch (e) {
        if (acct === was) {
          error = e instanceof Error ? e.message : String(e);
          if (e instanceof core.EnviosError && e.status === 401) pauseUntil = now() + BAD_KEY_RETRY_MS;
          if (e instanceof core.EnviosError && e.status === 429) pauseUntil = now() + (e.retryAfter ?? 60) * 1000;
          log("spokenvios:", e instanceof core.EnviosError ? e.code : "error");
        }
      } finally {
        running = null;
        changed();
      }
    })();
    return running;
  }

  async function setKey(raw: string): Promise<EnviosStatus> {
    const key = String(raw ?? "").trim();
    if (!core.isKey(key)) throw new core.EnviosError(400, "INVALID_INPUT", "That is not a SpokEnvios key (dk_live_ and 64 characters)");
    await request("/orders", { limit: 1 }, key); // a 401 (wrong, revoked, replaced) throws
    // another key may be another company: its ledger is read from the start, its partners asked again
    if (acct?.key !== key) {
      state.ledgerSince = null;
      for (const m of Object.values(state.stores)) delete m.partnerAt;
    }
    acct = { version: 1, key, savedAt: now() };
    write(KEY_FILE, acct);
    storesAt = null;
    error = "";
    pauseUntil = 0;
    log("spokenvios: key saved", core.keyHint(key));
    changed();
    void tick();
    return status();
  }

  function clearKey(): EnviosStatus {
    acct = null;
    error = "";
    listed = [];
    checkedAt = null;
    try {
      rmSync(KEY_FILE, { force: true });
    } catch {
      // gone
    }
    log("spokenvios: key removed");
    changed();
    return status();
  }

  function setSettings(patch: unknown): EnviosSettings {
    settings = core.normalizeSettings(patch, settings);
    write(SETTINGS_FILE, settings);
    changed();
    return settings;
  }

  function view(): EnviosView {
    const counts = new Map<string, number>();
    for (const x of listed) counts.set(x.store.id, (counts.get(x.store.id) ?? 0) + 1);
    const picked = new Set([...(settings.late.stores ?? []), ...(settings.messages.stores ?? [])]);
    // a store SpokPay says isn't a partner is left out, and one the ledger only had an id for until it's known to be one
    const shown = (id: string): boolean => {
      const m = state.stores[id];
      return picked.has(id) || counts.has(id) || (!!m && m.partner !== false && (!!m.name || m.partner === true));
    };
    const ids = [...new Set([...Object.keys(state.stores), ...picked])].filter(shown);
    const stores = ids.map((id) => ({ id, name: storeName(id) || `Store ${id.slice(0, 6)}…`, waiting: counts.get(id) ?? 0 })).sort((a, b) => a.name.localeCompare(b.name));
    return { status: status(), settings, stores };
  }

  let timer: ReturnType<typeof setInterval> | null = null;
  return {
    status,
    view,
    settings: () => settings,
    setKey,
    clearKey,
    setSettings,
    tick,
    start() {
      if (timer) return;
      timer = setInterval(() => void tick(), POLL_MS);
      (timer as { unref?: () => void }).unref?.();
      setTimeout(() => void tick(), 5_000);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
