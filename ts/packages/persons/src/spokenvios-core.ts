// SpokEnvios alerts, the pure part: the delivery API's answers checked, the alert settings, which orders are late and
// which were already announced, and which order-chat messages are a customer's. spokenvios.ts does the I/O.
// The contract is SpokPay's own source (github fagnersales/spokpay):
//   convex/deliveryCompanies/api/{http,routes}.ts     `Authorization: Bearer dk_live_<64 hex>`, 600 calls a minute,
//                                                     `{ error: { code, message } }` (401 UNAUTHORIZED)
//   convex/charges/delivery/validators.ts             companyApiOrderValidator (GET /orders, order.awaiting_delivery)
//   convex/conversations/adapters/system.ts           notifyCompaniesOfMessage (message.created)
//   convex/validators.ts                              messageAuthorTypeValidator: customer, staff, partner_staff, bot, ai
//   convex/deliveryCompanies/integration/rules.ts     the event feed is kept while it's read every 10 minutes; events
//                                                     are kept 7 days; `after` is the last event's cursor (a number)
//   convex/deliveryCompanies/api/routes.ts            GET /deliveries?since=&limit=&cursor=&include=orders (the ledger:
//                                                     `{ deliveries, cursor, isDone, orders }`, rows carry `storeId`;
//                                                     `orders` only those of stores partnered now), GET /credits?store=
//                                                     (422 PARTNERSHIP_NOT_ACTIVE without an active partnership)

export const DEFAULT_BASE = "https://modest-chipmunk-857.convex.site/delivery/v1";
export const KEY_FORMAT = /^dk_live_[0-9a-f]{64}$/;
/** SpokPay's site: an order's page is `/store/<store id>/orders/<order number>` (its own assistant's order cards). */
export const SITE = "https://www.spokpay.com";

export const isKey = (s: unknown): s is string => typeof s === "string" && KEY_FORMAT.test(s);
/** "dk_live_…1a2b": enough to tell keys apart, never the key. */
export const keyHint = (s: unknown): string => (isKey(s) ? `dk_live_…${s.slice(-4)}` : "");

/** The order's page on SpokPay, "" without an order number. */
export function orderUrl(storeId: string, orderNumber: number | null): string {
  if (orderNumber === null || !/^[\w-]{1,80}$/.test(storeId)) return "";
  return `${SITE}/store/${storeId}/orders/${orderNumber}`;
}

export class EnviosError extends Error {
  override readonly name = "EnviosError";
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const obj = (v: unknown): Json => (isObj(v) ? v : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const bad = (what: string): EnviosError => new EnviosError(502, "BAD_ANSWER", `SpokEnvios answered an unexpected ${what}`);

/** A refusal as the delivery API answers it, in words that say what to do. */
export function errorFrom(status: number, body: unknown, retryAfter?: string | null): EnviosError {
  const e = isObj(body) && isObj(body.error) ? body.error : null;
  const code = typeof e?.code === "string" ? e.code : status === 401 ? "UNAUTHORIZED" : status === 429 ? "LIMIT_REACHED" : `HTTP_${status}`;
  const after = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : undefined;
  const hint =
    status === 401 || code === "UNAUTHORIZED" || code === "UNAUTHENTICATED"
      ? "The SpokEnvios key is invalid, revoked or replaced (one live key per company)."
      : status === 429
        ? `SpokEnvios' rate limit: trying again${after ? ` in ${after} s` : " in a minute"}.`
        : str(e?.message) || `SpokEnvios answered ${status}`;
  return new EnviosError(status, code, hint, after);
}

// ---------- answers ----------

export interface EnviosStore {
  id: string;
  name: string;
}

/** An order awaiting delivery, as far as the alerts need it (companyApiOrderValidator). */
export interface EnviosOrder {
  id: string;
  orderNumber: number | null;
  store: EnviosStore;
  /** ms; null when SpokPay has none (then it can't be late). */
  paidAt: number | null;
}

export function readOrder(v: unknown): EnviosOrder | null {
  const o = obj(v);
  const id = str(o.id);
  const store = obj(o.store);
  if (!id || !str(store.id)) return null;
  return { id, orderNumber: numOrNull(o.orderNumber), store: { id: str(store.id), name: str(store.name) }, paidAt: numOrNull(o.paidAt) };
}

/** GET /orders: `{ orders, cursor }`; a short page with a cursor isn't the end, only `cursor: null` is. */
export function readOrders(body: unknown): { orders: EnviosOrder[]; cursor: string | null } {
  if (!isObj(body) || !Array.isArray(body.orders)) throw bad("order list");
  const cursor = typeof body.cursor === "string" && body.cursor !== "" ? body.cursor : null;
  return { orders: body.orders.map(readOrder).filter((x): x is EnviosOrder => x !== null), cursor };
}

/** A store as the ledger's orders name it (`store { id, name, iconUrl }`). */
export interface LedgerStore {
  id: string;
  name: string;
  iconUrl: string | null;
}

/** GET /deliveries (include=orders): the stores of its rows, when each was last paid for, and the stores its orders
 *  name (SpokPay includes an order only while its store partners with the company). `isDone` ends the walk. */
export function readLedger(body: unknown): { rows: { storeId: string; processedAt: number }[]; stores: LedgerStore[]; cursor: string | null; isDone: boolean } {
  if (!isObj(body) || !Array.isArray(body.deliveries)) throw bad("delivery ledger");
  const rows = body.deliveries.flatMap((x) => {
    const d = obj(x);
    const storeId = str(d.storeId);
    return storeId ? [{ storeId, processedAt: numOrNull(d.processedAt) ?? 0 }] : [];
  });
  const stores = (Array.isArray(body.orders) ? body.orders : []).flatMap((x): LedgerStore[] => {
    const s = obj(obj(x).store);
    return str(s.id) ? [{ id: str(s.id), name: str(s.name), iconUrl: str(s.iconUrl) || null }] : [];
  });
  const cursor = typeof body.cursor === "string" && body.cursor !== "" ? body.cursor : null;
  return { rows, stores, cursor, isDone: body.isDone === true || cursor === null };
}

/** GET /credits answering this: the store has no active partnership with the company (or doesn't exist). */
export const isNotPartner = (e: unknown): boolean => e instanceof EnviosError && e.code === "PARTNERSHIP_NOT_ACTIVE";

/** The ledger is read this far back the first time, then from its last row on. */
export const LEDGER_DAYS = 90;
/** The partner stores (ledger, partnership checks) are looked at again this often, and when a key is saved. */
export const STORES_EVERY_MS = 6 * 3600_000;

/** A SpokPay store Persons knows (its admin list: slug, name, icon), to name and find the user's own partner stores. */
export interface OwnStore {
  slug: string;
  name: string;
  iconUrl: string | null;
}

const nameKey = (s: string): string => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * Persons' SpokPay stores (slugs; SpokPay's admin API never gives a store's id) matched to the delivery API's store ids
 * (`known`: id → name and icon as orders named them). An icon is the same Convex storage URL on both sides, so it
 * decides; else the same name, when exactly one known store has it. Returns slug → id.
 */
export function matchOwnStores(own: readonly OwnStore[], known: Readonly<Record<string, { name: string; icon?: string | null }>>): Record<string, string> {
  const byIcon = new Map<string, string>();
  const byName = new Map<string, string | null>();
  for (const [id, k] of Object.entries(known)) {
    if (k.icon) byIcon.set(k.icon, id);
    const n = nameKey(k.name);
    if (n) byName.set(n, byName.has(n) ? null : id);
  }
  const out: Record<string, string> = {};
  for (const s of own) {
    const id = (s.iconUrl && byIcon.get(s.iconUrl)) || byName.get(nameKey(s.name)) || null;
    if (id) out[s.slug] = id;
  }
  return out;
}

export interface EnviosEvent {
  id: string;
  event: string;
  createdAt: number;
  data: Json;
}

/** GET /events: `{ events, cursor, hasMore }`; `cursor` stays the one sent when nothing is new. */
export function readEvents(body: unknown): { events: EnviosEvent[]; cursor: number | null; hasMore: boolean } {
  if (!isObj(body) || !Array.isArray(body.events)) throw bad("event feed");
  const events = body.events.flatMap((x): EnviosEvent[] => {
    const e = obj(x);
    return typeof e.event === "string" ? [{ id: str(e.id), event: e.event, createdAt: numOrNull(e.createdAt) ?? 0, data: obj(e.data) }] : [];
  });
  return { events, cursor: numOrNull(body.cursor), hasMore: body.hasMore === true };
}

export const AUTHOR_TYPES = ["customer", "staff", "partner_staff", "bot", "ai"] as const;

/** A message in an order's chat (`message.created`). */
export interface EnviosMessage {
  orderId: string;
  orderNumber: number | null;
  storeId: string;
  id: string;
  authorType: string;
  authorName: string;
  isSystem: boolean;
  fromYou: boolean;
  content: string;
  attachments: number;
  /** ms */
  createdAt: number;
}

export function readMessageEvent(e: EnviosEvent): EnviosMessage | null {
  if (e.event !== "message.created") return null;
  const d = e.data;
  const m = obj(d.message);
  const orderId = str(d.orderId);
  if (!orderId || !str(m.id)) return null;
  return {
    orderId,
    orderNumber: numOrNull(d.orderNumber),
    storeId: str(d.storeId),
    id: str(m.id),
    authorType: str(m.authorType),
    authorName: str(m.authorName),
    isSystem: m.isSystem === true,
    fromYou: m.fromYou === true,
    content: str(m.content),
    attachments: Array.isArray(m.attachments) ? m.attachments.length : 0,
    createdAt: numOrNull(m.createdAt) ?? e.createdAt,
  };
}

/** The order an `order.awaiting_delivery` event carries. */
export const readAwaitingEvent = (e: EnviosEvent): EnviosOrder | null => (e.event === "order.awaiting_delivery" ? readOrder(e.data.order) : null);

/** A customer wrote: not SpokPay's system lines, not the company's own, not staff, bots or the AI. */
export const isCustomerMessage = (m: EnviosMessage): boolean => m.authorType === "customer" && !m.isSystem && !m.fromYou;

/** The message's line in a notification: its text, or what it attached. */
export function messageText(m: EnviosMessage): string {
  const t = m.content.replace(/\s+/g, " ").trim();
  if (t) return t;
  return m.attachments > 0 ? (m.attachments === 1 ? "Sent a picture" : `Sent ${m.attachments} pictures`) : "Sent a message";
}

// ---------- settings ----------

export interface EnviosSettings {
  late: {
    on: boolean;
    /** An order paid this many minutes ago and still awaiting delivery is late. */
    minutes: number;
    /** One more alert once it waited this long (minutes); 0: none. */
    remindMinutes: number;
    /** Store ids; null: every partner store. */
    stores: string[] | null;
  };
  messages: {
    on: boolean;
    stores: string[] | null;
  };
}

export const LATE_CHOICES = [30, 60, 90, 120, 180, 240, 360] as const;
export const REMIND_CHOICES = [0, 240, 360, 480, 720] as const;

export function defaultSettings(): EnviosSettings {
  return { late: { on: true, minutes: 120, remindMinutes: 360, stores: null }, messages: { on: true, stores: null } };
}

const minutesIn = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : d);
const storesIn = (v: unknown): string[] | null => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && /^[\w-]{1,80}$/.test(x)))] : null);

/** Settings as saved or sent (PATCH), every part checked; what's missing or wrong takes `base`'s. */
export function normalizeSettings(v: unknown, base: EnviosSettings = defaultSettings()): EnviosSettings {
  const o = obj(v);
  const l = isObj(o.late) ? o.late : {};
  const m = isObj(o.messages) ? o.messages : {};
  const late = {
    on: typeof l.on === "boolean" ? l.on : base.late.on,
    minutes: minutesIn(l.minutes, 1, 7 * 24 * 60, base.late.minutes),
    remindMinutes: minutesIn(l.remindMinutes, 0, 7 * 24 * 60, base.late.remindMinutes),
    stores: "stores" in l ? storesIn(l.stores) : base.late.stores,
  };
  // a reminder at or before the first alert is none
  if (late.remindMinutes !== 0 && late.remindMinutes <= late.minutes) late.remindMinutes = 0;
  return {
    late,
    messages: { on: typeof m.on === "boolean" ? m.on : base.messages.on, stores: "stores" in m ? storesIn(m.stores) : base.messages.stores },
  };
}

/** Whether a store passes a picker: null is every store. */
export const storeAllowed = (stores: readonly string[] | null, id: string): boolean => stores === null || stores.includes(id);

// ---------- late orders ----------

/** What was announced for an order: stage 1 the first alert, 2 the reminder. `seen`: last listed (ms). */
export interface LateMark {
  stage: 1 | 2;
  seen: number;
}

export interface LateAlert {
  order: EnviosOrder;
  stage: 1 | 2;
  /** Whole minutes since payment. */
  minutes: number;
}

/** A mark whose order wasn't listed for this long is dropped (delivered, refunded); one back meanwhile (released by
 *  a store member) keeps its mark and isn't announced again. */
export const MARK_KEEP_MS = 3 * 24 * 3600_000;

/**
 * The orders listed now (`orders`: the whole list, every page) against what was announced (`marks`): the alerts to
 * send, and the marks to keep. An order is announced once when it waited past `late.minutes`, and once more past
 * `late.remindMinutes` (when set); one found already past both (a first start, Hub off for hours) gets one alert,
 * marked as both. Stores off in the picker get nothing and no mark, so turning one on later announces what's late
 * there then. `complete`: false when the list may be partial (a page failed): nothing is dropped then.
 */
export function lateAlerts(orders: readonly EnviosOrder[], marks: Readonly<Record<string, LateMark>>, s: EnviosSettings, now: number, complete = true): { alerts: LateAlert[]; marks: Record<string, LateMark> } {
  const next: Record<string, LateMark> = {};
  const alerts: LateAlert[] = [];
  const listed = new Set<string>();
  for (const o of orders) {
    listed.add(o.id);
    const had = marks[o.id];
    if (had) next[o.id] = { ...had, seen: now };
    if (!s.late.on || o.paidAt === null || !storeAllowed(s.late.stores, o.store.id)) continue;
    const waited = now - o.paidAt;
    const minutes = Math.floor(waited / 60_000);
    const remind = s.late.remindMinutes > s.late.minutes ? s.late.remindMinutes : 0;
    const want: 0 | 1 | 2 = remind && waited > remind * 60_000 ? 2 : waited > s.late.minutes * 60_000 ? 1 : 0;
    const stage = had?.stage ?? 0;
    if (want > stage) {
      alerts.push({ order: o, stage: stage === 0 ? 1 : 2, minutes });
      next[o.id] = { stage: want === 2 ? 2 : 1, seen: now };
    }
  }
  for (const [id, m] of Object.entries(marks)) {
    if (listed.has(id)) continue;
    if (!complete || now - m.seen < MARK_KEEP_MS) next[id] = m;
  }
  return { alerts: alerts.sort((a, b) => b.minutes - a.minutes), marks: next };
}

/** "45 min", "2 h 05 min". */
export function waitText(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes));
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

/** "#1234", or "an order" without a number. */
export const orderLabel = (n: number | null): string => (n === null ? "an order" : `#${n}`);

/** A message older than this when read is history (Hub was off, or the feed's first read): never announced. */
export const FRESH_MS = 10 * 60_000;

/** The notification for a late order: who, which, how long. */
export function lateNote(a: LateAlert, storeName: string): { key: string; title: string; body: string; url: string } {
  const store = storeName || a.order.store.name || "A partner store";
  const title = a.stage === 1 ? `Order ${orderLabel(a.order.orderNumber)} waiting ${waitText(a.minutes)}` : `Order ${orderLabel(a.order.orderNumber)} still waiting · ${waitText(a.minutes)}`;
  return { key: `envios:late:${a.order.id}`, title, body: `${store} · paid ${waitText(a.minutes)} ago, not delivered yet`, url: orderUrl(a.order.store.id, a.order.orderNumber) };
}

/** Several late at once (a first start): one note for them all. */
export function lateSummary(alerts: readonly LateAlert[], name: (a: LateAlert) => string): { key: string; title: string; body: string; url: string } {
  const stores = [...new Set(alerts.map(name))];
  const oldest = alerts.reduce((m, a) => Math.max(m, a.minutes), 0);
  return {
    key: "envios:late",
    title: `${alerts.length} SpokEnvios orders waiting`,
    body: `${stores.slice(0, 3).join(", ")}${stores.length > 3 ? ` and ${stores.length - 3} more` : ""} · the oldest ${waitText(oldest)}`,
    url: "",
  };
}

/** The notification for a customer's message: the store and order, their words. Keyed by order: a burst is one. */
export function messageNote(m: EnviosMessage, storeName: string): { key: string; title: string; body: string; url: string } {
  const who = m.authorName.trim();
  return {
    key: `envios:chat:${m.orderId}`,
    title: `${storeName || "A partner store"} · order ${orderLabel(m.orderNumber)}`,
    body: `${who ? `${who}: ` : ""}${messageText(m)}`,
    url: orderUrl(m.storeId, m.orderNumber),
  };
}

/** More late orders than this in one look are announced as one summary. */
export const SUMMARY_OVER = 3;
