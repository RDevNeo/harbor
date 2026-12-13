// SpokEnvios alerts: a paid order of a partner store still awaiting delivery past the late threshold, and a customer
// writing in an order's chat, as Hub notifications (kind "envios": this PC's popup and the phones'). The SpokEnvios
// delivery API key (`dk_live_…`, one per delivery company) is pasted once and kept ONLY in <dir>/spokenvios.json (0600,
// never sent to the phone or the UI, never logged; only ever sent to SpokPay's delivery API), as spokpay.ts keeps the
// admin key. <dir>/spokenvios-settings.json holds the alert settings; <dir>/spokenvios-state.json what was announced,
// the event feed's cursor and the stores seen, so a restart neither repeats an alert nor loses one. Every minute:
// GET /orders (every page) for the late ones, and GET /events after the cursor for the messages (SpokPay keeps the
// feed only while it's read at least every 10 minutes). The pure part is spokenvios-core.ts.
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writePrivate } from "@harbor/store";
import * as core from "./spokenvios-core.ts";
import type { EnviosOrder, EnviosSettings, LateMark } from "./spokenvios-core.ts";

const TIMEOUT = 20_000;
export const POLL_MS = 60_000;
/** After a 401 the key is tried again this rarely (it may be fixed on SpokPay's side). */
const BAD_KEY_RETRY_MS = 10 * 60_000;
/** Pages read in one look, at most (orders: 100 each; events: 100 each). */
const MAX_PAGES = 30;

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
  /** Every partner store seen (orders, events), by name. */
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
  stores: Record<string, { name: string; seen: number }>;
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
    const stores: State["stores"] = {};
    for (const [id, s] of Object.entries(obj(j.stores))) {
      const x = obj(s);
      if (typeof x.name === "string") stores[id] = { name: x.name, seen: typeof x.seen === "number" ? x.seen : 0 };
    }
    return { version: 1, cursor: typeof j.cursor === "number" && Number.isFinite(j.cursor) ? j.cursor : null, late, stores };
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

  const noteStore = (s: core.EnviosStore): boolean => {
    if (!s.id || !s.name) return false;
    const had = state.stores[s.id];
    state.stores[s.id] = { name: s.name, seen: now() };
    return had?.name !== s.name;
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
    acct = { version: 1, key, savedAt: now() };
    write(KEY_FILE, acct);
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
    const ids = new Set([...Object.keys(state.stores), ...(settings.late.stores ?? []), ...(settings.messages.stores ?? [])]);
    const stores = [...ids].map((id) => ({ id, name: storeName(id) || `Store ${id.slice(0, 6)}…`, waiting: counts.get(id) ?? 0 })).sort((a, b) => a.name.localeCompare(b.name));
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
