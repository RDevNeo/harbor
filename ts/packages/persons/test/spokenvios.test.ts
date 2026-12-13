// SpokEnvios alerts: the pure part (spokenvios-core.ts), then spokenvios.ts against a fake delivery API (never the real one).
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as core from "../src/spokenvios-core.ts";
import { createSpokEnvios, type EnviosAlert } from "../src/spokenvios.ts";

const KEY = `dk_live_${"ab12".repeat(16)}`;
const BASE = "https://spokpay.test/delivery/v1";
const H = 3600_000;
const T0 = Date.UTC(2026, 11, 12, 15, 0);

const order = (id: string, paidAt: number | null, store = { id: "st1", name: "Meoow Store" }, orderNumber: number | null = 100) => ({
  id,
  orderNumber,
  store: { ...store, iconUrl: null, bannerUrl: null },
  paidAt,
  claimedByYou: false,
  recipient: { robloxUsername: "x", robloxUserId: "1", avatarUrl: null, gamepass: null },
  lines: [],
});
const msgEvent = (cursor: number, m: Partial<{ id: string; authorType: string; authorName: string; isSystem: boolean; fromYou: boolean; content: string; createdAt: number; attachments: unknown[] }>, orderId = "o1", storeId = "st1", orderNumber: number | null = 100) => ({
  cursor,
  body: {
    id: `ev${cursor}`,
    event: "message.created",
    createdAt: m.createdAt ?? cursor,
    data: { orderId, orderNumber, storeId, message: { id: `m${cursor}`, authorType: "customer", authorName: "Ana", isSystem: false, content: "Oi, cadê meu pedido?", attachments: [], createdAt: cursor, fromYou: false, ...m } },
  },
});

describe("spokenvios-core: keys and answers", () => {
  it("accepts only dk_live_ + 64 hex, and hints without the key", () => {
    expect(core.isKey(KEY)).toBe(true);
    expect(core.isKey(KEY.toUpperCase())).toBe(false);
    expect(core.isKey(`${KEY}0`)).toBe(false);
    expect(core.isKey(`spk_admin_${"ab12".repeat(16)}`)).toBe(false);
    expect(core.keyHint(KEY)).toBe("dk_live_…ab12");
    expect(core.keyHint(KEY)).not.toContain(KEY.slice(8, 30));
  });
  it("reads orders and events, and refuses what isn't them", () => {
    const r = core.readOrders({ orders: [order("o1", T0), { id: "bad" }], cursor: "c2" });
    expect(r.orders).toEqual([{ id: "o1", orderNumber: 100, store: { id: "st1", name: "Meoow Store" }, paidAt: T0 }]);
    expect(r.cursor).toBe("c2");
    expect(core.readOrders({ orders: [], cursor: null }).cursor).toBeNull();
    expect(() => core.readOrders({ nope: 1 })).toThrow(/order list/);
    const e = core.readEvents({ events: [msgEvent(5, {}).body, { id: "x", event: "webhook.test", createdAt: 1, data: {} }], cursor: 5, hasMore: true });
    expect(e.cursor).toBe(5);
    expect(e.hasMore).toBe(true);
    expect(e.events.map((x) => x.event)).toEqual(["message.created", "webhook.test"]);
    expect(core.readMessageEvent(e.events[1]!)).toBeNull();
    expect(core.readMessageEvent(e.events[0]!)).toMatchObject({ orderId: "o1", storeId: "st1", authorType: "customer", content: "Oi, cadê meu pedido?" });
    expect(core.orderUrl("st1", 100)).toBe("https://www.spokpay.com/store/st1/orders/100");
    expect(core.orderUrl("st1", null)).toBe("");
  });
  it("words a refusal as what to do", () => {
    expect(core.errorFrom(401, { error: { code: "UNAUTHORIZED", message: "x" } }).message).toMatch(/invalid, revoked or replaced/);
    expect(core.errorFrom(429, null, "12")).toMatchObject({ code: "LIMIT_REACHED", retryAfter: 12 });
  });
});

describe("spokenvios-core: the ledger and the user's own stores", () => {
  it("reads the ledger's rows and the stores its orders name", () => {
    const r = core.readLedger({ deliveries: [{ storeId: "a", processedAt: 5 }, { storeId: "" }, { storeId: "b" }], orders: [order("o1", T0, { id: "a", name: "Neobux" }), { id: "x" }], cursor: "c", isDone: false });
    expect(r.rows).toEqual([{ storeId: "a", processedAt: 5 }, { storeId: "b", processedAt: 0 }]);
    expect(r.stores).toEqual([{ id: "a", name: "Neobux", iconUrl: null }]);
    expect(r.isDone).toBe(false);
    expect(core.readLedger({ deliveries: [], cursor: "", isDone: true })).toMatchObject({ rows: [], stores: [], cursor: null, isDone: true });
    expect(() => core.readLedger({ orders: [] })).toThrow(/delivery ledger/);
    expect(core.isNotPartner(core.errorFrom(422, { error: { code: "PARTNERSHIP_NOT_ACTIVE", message: "x" } }))).toBe(true);
    expect(core.isNotPartner(core.errorFrom(404, null))).toBe(false);
  });
  it("matches Persons' stores to delivery ids by icon, else by a name only one store has", () => {
    const known = { id1: { name: "Clara Bou Store", icon: "https://x/storage/1" }, id2: { name: "Neobux", icon: null }, id3: { name: "Twin" }, id4: { name: "twin" } };
    expect(
      core.matchOwnStores(
        [
          { slug: "claraboustore", name: "Clara Bou (renamed)", iconUrl: "https://x/storage/1" },
          { slug: "neobux", name: "NeoBux", iconUrl: "https://x/storage/9" },
          { slug: "twin", name: "Twin", iconUrl: null },
          { slug: "robuxparadise", name: "Robux Paradise", iconUrl: null },
        ],
        known,
      ),
    ).toEqual({ claraboustore: "id1", neobux: "id2" });
  });
});

describe("spokenvios-core: which messages are a customer's", () => {
  const m = (over: Partial<core.EnviosMessage>): core.EnviosMessage => ({ orderId: "o1", orderNumber: 1, storeId: "s", id: "m", authorType: "customer", authorName: "Ana", isSystem: false, fromYou: false, content: "oi", attachments: 0, createdAt: 0, ...over });
  it("a customer's own words only", () => {
    expect(core.isCustomerMessage(m({}))).toBe(true);
    expect(core.isCustomerMessage(m({ isSystem: true }))).toBe(false);
    expect(core.isCustomerMessage(m({ fromYou: true }))).toBe(false);
    for (const t of ["staff", "partner_staff", "bot", "ai", ""]) expect(core.isCustomerMessage(m({ authorType: t }))).toBe(false);
  });
  it("says what a message without text sent", () => {
    expect(core.messageText(m({ content: "  a\n b " }))).toBe("a b");
    expect(core.messageText(m({ content: "", attachments: 1 }))).toBe("Sent a picture");
    expect(core.messageText(m({ content: "", attachments: 3 }))).toBe("Sent 3 pictures");
    expect(core.messageNote(m({ orderNumber: 7, storeId: "st1" }), "Meoow Store")).toEqual({ key: "envios:chat:o1", title: "Meoow Store · order #7", body: "Ana: oi", url: "https://www.spokpay.com/store/st1/orders/7" });
  });
});

describe("spokenvios-core: settings and store filters", () => {
  it("defaults: 2 h, one reminder at 6 h, every store, both on", () => {
    expect(core.normalizeSettings(null)).toEqual(core.defaultSettings());
    expect(core.defaultSettings()).toEqual({ late: { on: true, minutes: 120, remindMinutes: 360, stores: null }, messages: { on: true, stores: null } });
  });
  it("merges a patch, checking each part", () => {
    const base = core.defaultSettings();
    const s = core.normalizeSettings({ late: { minutes: 90 }, messages: { stores: ["a", "a", "b", 3, "bad id!"] } }, base);
    expect(s.late).toEqual({ on: true, minutes: 90, remindMinutes: 360, stores: null });
    expect(s.messages.stores).toEqual(["a", "b"]);
    expect(core.normalizeSettings({ late: { minutes: -5, on: "yes" } }, base).late).toEqual(base.late);
    // a reminder not after the first alert is none
    expect(core.normalizeSettings({ late: { minutes: 360 } }, base).late.remindMinutes).toBe(0);
    expect(core.normalizeSettings({ late: { stores: null } }, { ...base, late: { ...base.late, stores: ["x"] } }).late.stores).toBeNull();
  });
  it("null is every store", () => {
    expect(core.storeAllowed(null, "x")).toBe(true);
    expect(core.storeAllowed(["a"], "x")).toBe(false);
    expect(core.storeAllowed(["a", "x"], "x")).toBe(true);
    expect(core.storeAllowed([], "x")).toBe(false);
  });
});

describe("spokenvios-core: late orders, once each (and the reminder)", () => {
  const s = core.defaultSettings();
  const o = (id: string, paidAt: number, store = "st1") => ({ id, orderNumber: 1, store: { id: store, name: store }, paidAt });

  it("alerts when an order crosses the threshold, not before, and only once", () => {
    let marks: Record<string, core.LateMark> = {};
    let r = core.lateAlerts([o("a", T0)], marks, s, T0 + 119 * 60_000);
    expect(r.alerts).toEqual([]);
    marks = r.marks;
    r = core.lateAlerts([o("a", T0)], marks, s, T0 + 121 * 60_000);
    expect(r.alerts.map((a) => [a.order.id, a.stage, a.minutes])).toEqual([["a", 1, 121]]);
    marks = r.marks;
    for (const t of [122, 180, 300, 359]) {
      r = core.lateAlerts([o("a", T0)], marks, s, T0 + t * 60_000);
      expect(r.alerts).toEqual([]);
      marks = r.marks;
    }
    r = core.lateAlerts([o("a", T0)], marks, s, T0 + 361 * 60_000);
    expect(r.alerts.map((a) => [a.stage, a.minutes])).toEqual([[2, 361]]);
    marks = r.marks;
    r = core.lateAlerts([o("a", T0)], marks, s, T0 + 48 * H);
    expect(r.alerts).toEqual([]);
  });
  it("an order found past both (first start, Hub off for hours) gets one alert", () => {
    const r = core.lateAlerts([o("a", T0)], {}, s, T0 + 7 * H);
    expect(r.alerts.length).toBe(1);
    expect(r.marks.a?.stage).toBe(2);
    expect(core.lateAlerts([o("a", T0)], r.marks, s, T0 + 8 * H).alerts).toEqual([]);
  });
  it("no reminder when it's off", () => {
    const off = core.normalizeSettings({ late: { remindMinutes: 0 } });
    const r1 = core.lateAlerts([o("a", T0)], {}, off, T0 + 3 * H);
    expect(r1.alerts.length).toBe(1);
    expect(core.lateAlerts([o("a", T0)], r1.marks, off, T0 + 20 * H).alerts).toEqual([]);
  });
  it("only the picked stores, and nothing when off or unpaid", () => {
    const picked = core.normalizeSettings({ late: { stores: ["st2"] } });
    const r = core.lateAlerts([o("a", T0, "st1"), o("b", T0, "st2")], {}, picked, T0 + 3 * H);
    expect(r.alerts.map((a) => a.order.id)).toEqual(["b"]);
    expect(Object.keys(r.marks)).toEqual(["b"]);
    // st1 picked later: its late order is announced then
    expect(core.lateAlerts([o("a", T0, "st1"), o("b", T0, "st2")], r.marks, s, T0 + 3 * H).alerts.map((a) => a.order.id)).toEqual(["a"]);
    expect(core.lateAlerts([o("a", T0)], {}, core.normalizeSettings({ late: { on: false } }), T0 + 3 * H).alerts).toEqual([]);
    expect(core.lateAlerts([{ ...o("a", T0), paidAt: null }], {}, s, T0 + 3 * H).alerts).toEqual([]);
  });
  it("keeps a mark while its order is gone a while (released, back), drops it after; never on a partial list", () => {
    const first = core.lateAlerts([o("a", T0)], {}, s, T0 + 3 * H).marks;
    const gone = core.lateAlerts([], first, s, T0 + 4 * H).marks;
    expect(gone.a).toBeDefined();
    expect(core.lateAlerts([o("a", T0)], gone, s, T0 + 5 * H).alerts).toEqual([]);
    expect(core.lateAlerts([], first, s, T0 + 3 * H + core.MARK_KEEP_MS).marks.a).toBeUndefined();
    expect(core.lateAlerts([], first, s, T0 + 3 * H + core.MARK_KEEP_MS, false).marks.a).toBeDefined();
  });
  it("says how long, in the notification", () => {
    expect(core.waitText(45)).toBe("45 min");
    expect(core.waitText(125)).toBe("2 h 05 min");
    const n = core.lateNote({ order: { id: "o1", orderNumber: 42, store: { id: "st1", name: "Meoow Store" }, paidAt: T0 }, stage: 1, minutes: 125 }, "");
    expect(n).toEqual({ key: "envios:late:o1", title: "Order #42 waiting 2 h 05 min", body: "Meoow Store · paid 2 h 05 min ago, not delivered yet", url: "https://www.spokpay.com/store/st1/orders/42" });
    expect(core.lateNote({ order: { id: "o1", orderNumber: 42, store: { id: "st1", name: "M" }, paidAt: T0 }, stage: 2, minutes: 361 }, "M").title).toBe("Order #42 still waiting · 6 h 01 min");
  });
});

// ---------- spokenvios.ts against a fake API ----------

interface Fake {
  orders: ReturnType<typeof order>[];
  events: { cursor: number; body: unknown }[];
  status: number;
  calls: string[];
  auths: string[];
  /** GET /deliveries' rows; null: the route answers 404 (as before the ledger was read). */
  ledger: { storeId: string; processedAt: number; orderId: string }[] | null;
  /** Orders `include=orders` names, by id (only partners' orders, as SpokPay does). */
  ledgerOrders: Record<string, ReturnType<typeof order>>;
  /** Store ids GET /credits answers 200 for; others 422 PARTNERSHIP_NOT_ACTIVE. null: 404. */
  partners: string[] | null;
}

function fakeApi(): { api: Fake; fetch: (url: URL, init: { headers: Record<string, string> }) => Promise<Response> } {
  const api: Fake = { orders: [], events: [], status: 200, calls: [], auths: [], ledger: null, ledgerOrders: {}, partners: null };
  const fetch = async (url: URL, init: { headers: Record<string, string> }): Promise<Response> => {
    api.calls.push(`${url.pathname.replace("/delivery/v1", "")}${url.search}`);
    api.auths.push(init.headers.Authorization ?? "");
    if (api.status !== 200) return new Response(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "no" } }), { status: api.status });
    const route = url.pathname.replace("/delivery/v1", "");
    if (route === "/orders") {
      // two to a page, to read every page
      const at = Number(url.searchParams.get("cursor") ?? "0");
      const page = api.orders.slice(at, at + 2);
      return Response.json({ orders: page, cursor: at + 2 < api.orders.length ? String(at + 2) : null });
    }
    if (route.startsWith("/orders/")) {
      const o = api.orders.find((x) => x.id === decodeURIComponent(route.slice(8)));
      return o ? Response.json(o) : new Response(JSON.stringify({ error: { code: "ORDER_NOT_FOUND", message: "x" } }), { status: 404 });
    }
    if (route === "/events") {
      const after = url.searchParams.has("after") ? Number(url.searchParams.get("after")) : -1;
      const all = api.events.filter((e) => e.cursor > after);
      const page = all.slice(0, 2);
      return Response.json({ events: page.map((e) => e.body), cursor: page.at(-1)?.cursor ?? (after < 0 ? null : after), hasMore: all.length > 2 });
    }
    if (route === "/deliveries" && api.ledger) {
      // three to a page, oldest first, from `since`
      const since = Number(url.searchParams.get("since") ?? "0");
      const all = api.ledger.filter((r) => r.processedAt >= since).sort((a, b) => a.processedAt - b.processedAt);
      const at = Number(url.searchParams.get("cursor") ?? "0");
      const page = all.slice(at, at + 3);
      const isDone = at + 3 >= all.length;
      const orders = url.searchParams.get("include") === "orders" ? [...new Set(page.map((r) => r.orderId))].flatMap((id) => (api.ledgerOrders[id] ? [api.ledgerOrders[id]] : [])) : undefined;
      return Response.json({ deliveries: page.map((r) => ({ id: `d${r.processedAt}`, storeId: r.storeId, orderId: r.orderId, processedAt: r.processedAt, type: "payment", amount: 10 })), cursor: isDone ? "" : String(at + 3), isDone, ...(orders ? { orders } : {}) });
    }
    if (route === "/credits" && api.partners) {
      const store = url.searchParams.get("store") ?? "";
      return api.partners.includes(store) ? Response.json({ store, balance: 0 }) : new Response(JSON.stringify({ error: { code: "PARTNERSHIP_NOT_ACTIVE", message: "No active partnership" } }), { status: 422 });
    }
    return new Response("{}", { status: 404 });
  };
  return { api, fetch };
}

describe("spokenvios.ts", () => {
  let dir: string;
  let now: number;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-spokenvios-"));
    now = T0;
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const make = (f: ReturnType<typeof fakeApi>, alerts: EnviosAlert[], logs: string[] = []) =>
    createSpokEnvios({ dir, base: BASE, fetch: f.fetch as never, now: () => now, alert: (a) => alerts.push(a), log: (...a) => logs.push(a.map(String).join(" ")) });

  it("keeps a key only after SpokEnvios takes it, 0600, and never logs or shows it", async () => {
    const f = fakeApi();
    const logs: string[] = [];
    const e = make(f, [], logs);
    await expect(e.setKey("dk_live_nope")).rejects.toThrow(/not a SpokEnvios key/);
    f.api.status = 401;
    await expect(e.setKey(KEY)).rejects.toThrow(/invalid, revoked or replaced/);
    expect(fs.existsSync(path.join(dir, "spokenvios.json"))).toBe(false);
    f.api.status = 200;
    const st = await e.setKey(`  ${KEY}\n`);
    expect(st).toMatchObject({ connected: true, keyHint: "dk_live_…ab12" });
    expect(f.api.auths.at(-1)).toBe(`Bearer ${KEY}`);
    const file = path.join(dir, "spokenvios.json");
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.stringify(e.view())).not.toContain(KEY);
    await e.tick();
    expect(logs.join("\n")).not.toContain(KEY);
    for (const f2 of fs.readdirSync(dir).filter((x) => x !== "spokenvios.json")) expect(fs.readFileSync(path.join(dir, f2), "utf8")).not.toContain(KEY);
    // a second instance (a restart) has it
    expect(make(f, []).status().connected).toBe(true);
    e.clearKey();
    expect(fs.existsSync(file)).toBe(false);
  });

  it("late orders: every page read, one alert per order, the reminder, none again after a restart", async () => {
    const f = fakeApi();
    const alerts: EnviosAlert[] = [];
    let e = make(f, alerts);
    await e.setKey(KEY);
    f.api.orders = [order("o1", T0 - 60_000, { id: "st1", name: "Meoow Store" }, 11), order("o2", T0, { id: "st2", name: "Lulu" }, 12), order("o3", T0 + 30 * 60_000, { id: "st1", name: "Meoow Store" }, 13)];
    await e.tick();
    expect(alerts).toEqual([]);
    expect(f.api.calls.filter((c) => c.startsWith("/orders?")).length).toBeGreaterThanOrEqual(2);
    now = T0 + 2 * H + 30_000;
    await e.tick();
    expect(alerts.map((a) => a.key)).toEqual(["envios:late:o1", "envios:late:o2"]);
    expect(alerts[0]).toMatchObject({ title: "Order #11 waiting 2 h 01 min", url: "https://www.spokpay.com/store/st1/orders/11" });
    expect(e.view().status).toMatchObject({ waiting: 3, late: 2 });
    now += 60_000;
    await e.tick();
    expect(alerts.length).toBe(2);
    // a restart: what was announced stays announced
    e.stop();
    e = make(f, alerts);
    now += 60_000;
    await e.tick();
    expect(alerts.length).toBe(2);
    now = T0 + 6 * H + 5 * 60_000;
    await e.tick();
    expect(alerts.slice(2).map((a) => [a.key, a.title])).toEqual([
      ["envios:late:o1", "Order #11 still waiting · 6 h 06 min"],
      ["envios:late:o2", "Order #12 still waiting · 6 h 05 min"],
      ["envios:late:o3", "Order #13 waiting 5 h 35 min"],
    ]);
    now += 10 * H;
    await e.tick();
    // o3's reminder (paid last), then nothing more for any of them
    expect(alerts.slice(5).map((a) => a.title)).toEqual(["Order #13 still waiting · 15 h 35 min"]);
    now += 24 * H;
    await e.tick();
    expect(alerts.length).toBe(6);
    // the stores seen, for the pickers
    expect(e.view().stores.map((s) => [s.id, s.name, s.waiting])).toEqual([["st2", "Lulu", 1], ["st1", "Meoow Store", 2]]);
  });

  it("late orders: only the picked stores; many at once are one note", async () => {
    const f = fakeApi();
    const alerts: EnviosAlert[] = [];
    const e = make(f, alerts);
    await e.setKey(KEY);
    e.setSettings({ late: { stores: ["st2"] } });
    f.api.orders = [order("o1", T0, { id: "st1", name: "A" }), order("o2", T0, { id: "st2", name: "B" })];
    now = T0 + 3 * H;
    await e.tick();
    expect(alerts.map((a) => a.key)).toEqual(["envios:late:o2"]);
    e.setSettings({ late: { stores: null } });
    f.api.orders.push(...["o3", "o4", "o5", "o6"].map((id) => order(id, T0, { id: "st3", name: "C" })));
    await e.tick();
    expect(alerts.slice(1)).toEqual([{ key: "envios:late", title: "5 SpokEnvios orders waiting", body: "A, C · the oldest 3 h 00 min", url: "" }]);
    // the settings survive a restart
    expect(make(f, []).settings().late.stores).toBeNull();
  });

  it("customer messages: only theirs, only fresh, only the picked stores", async () => {
    const f = fakeApi();
    const alerts: EnviosAlert[] = [];
    const e = make(f, alerts);
    await e.setKey(KEY);
    f.api.orders = [order("o1", T0, { id: "st1", name: "Meoow Store" }, 77)];
    const at = T0 - 60_000;
    f.api.events = [
      // a week-old backlog: history, never announced
      msgEvent(1, { createdAt: T0 - 3 * 24 * H }),
      msgEvent(2, { authorType: "staff", createdAt: at }),
      msgEvent(3, { isSystem: true, createdAt: at }),
      msgEvent(4, { fromYou: true, authorType: "partner_staff", createdAt: at }),
      msgEvent(5, { authorType: "bot", createdAt: at }),
      msgEvent(6, { createdAt: at, content: "Cadê?" }, "o1", "st1", 77),
      msgEvent(7, { createdAt: at, content: "Outra loja" }, "o9", "st9", 5),
      { cursor: 8, body: { id: "ev8", event: "webhook.test", createdAt: at, data: { companyId: "c" } } },
    ];
    e.setSettings({ messages: { stores: ["st1"] } });
    await e.tick();
    expect(alerts).toEqual([{ key: "envios:chat:o1", title: "Meoow Store · order #77", body: "Ana: Cadê?", url: "https://www.spokpay.com/store/st1/orders/77" }]);
    // every page was read and the cursor kept
    expect(JSON.parse(fs.readFileSync(path.join(dir, "spokenvios-state.json"), "utf8")).cursor).toBe(8);
    // all stores: a store no list had is named from its order when SpokPay still has it, else "A partner store"
    e.setSettings({ messages: { stores: null } });
    f.api.events.push(msgEvent(9, { createdAt: now, content: "Oi" }, "o9", "st9", 5));
    await e.tick();
    expect(alerts.at(-1)).toMatchObject({ key: "envios:chat:o9", title: "A partner store · order #5" });
    // off: nothing
    e.setSettings({ messages: { on: false } });
    f.api.events.push(msgEvent(10, { createdAt: now }));
    await e.tick();
    expect(alerts.length).toBe(2);
  });

  it("the event cursor survives a restart: the next look starts after it, nothing announced twice", async () => {
    const f = fakeApi();
    const alerts: EnviosAlert[] = [];
    const e = make(f, alerts);
    await e.setKey(KEY);
    f.api.events = [msgEvent(1, { createdAt: now }), msgEvent(2, { createdAt: now })];
    await e.tick();
    expect(alerts.map((a) => a.key)).toEqual(["envios:chat:o1", "envios:chat:o1"]); // one key: Hub merges them into one note
    e.stop();
    f.api.calls = [];
    const again: EnviosAlert[] = [];
    const e2 = make(f, again);
    await e2.tick();
    expect(f.api.calls.find((c) => c.startsWith("/events"))).toBe("/events?after=2");
    expect(again).toEqual([]);
    f.api.events.push(msgEvent(3, { createdAt: now, content: "De novo" }));
    await e2.tick();
    expect(again.map((a) => a.body)).toEqual(["Ana: De novo"]);
  });

  it("a key refused later shows the error and waits before asking again", async () => {
    const f = fakeApi();
    const e = make(f, []);
    await e.setKey(KEY);
    f.api.status = 401;
    await e.tick();
    expect(e.status().error).toMatch(/invalid, revoked or replaced/);
    const n = f.api.calls.length;
    now += 60_000;
    await e.tick();
    expect(f.api.calls.length).toBe(n);
    f.api.status = 200;
    now += 11 * 60_000;
    await e.tick();
    expect(e.status().error).toBe("");
  });

  it("partner stores: the ledger and the partnership check list them with nothing awaiting; non-partners stay out", async () => {
    const f = fakeApi();
    f.api.ledger = [
      { storeId: "neo", processedAt: T0 - 80 * 24 * H, orderId: "c1" },
      { storeId: "clara", processedAt: T0 - 10 * 24 * H, orderId: "c2" },
      { storeId: "rp", processedAt: T0 - 5 * 24 * H, orderId: "c3" }, // an ex-partner: no order shown, no partnership
      { storeId: "mystery", processedAt: T0 - 4 * 24 * H, orderId: "c4" }, // a partner whose orders aren't shown
      { storeId: "old", processedAt: T0 - 200 * 24 * H, orderId: "c5" }, // past the 90 days
    ];
    f.api.ledgerOrders = { c1: order("c1", T0, { id: "neo", name: "Neobux" }), c2: order("c2", T0, { id: "clara", name: "Clara Bou Store" }) };
    f.api.partners = ["neo", "clara", "mystery", "shark"];
    f.api.orders = [order("o1", T0, { id: "shark", name: "Shark Store" })];
    const own = [{ slug: "mystery-store", name: "Mystery", iconUrl: null }];
    const e = createSpokEnvios({ dir, base: BASE, fetch: f.fetch as never, now: () => now, alert: () => {}, ownStores: () => own });
    await e.setKey(KEY);
    await e.tick();
    expect(e.view().stores.map((s) => [s.id, s.name, s.waiting])).toEqual([
      ["clara", "Clara Bou Store", 0],
      ["neo", "Neobux", 0],
      ["shark", "Shark Store", 1],
      ["mystery", "Store myster…", 0],
    ]);
    // the first read went 90 days back and walked every page; partners shown by an order or the ledger weren't asked
    const ledgerCalls = f.api.calls.filter((c) => c.startsWith("/deliveries"));
    expect(ledgerCalls.length).toBe(2);
    expect(new URL(`https://x${ledgerCalls[0]}`).searchParams.get("since")).toBe(String(T0 - 90 * 24 * H));
    expect(ledgerCalls[0]).toContain("include=orders");
    expect(f.api.calls.filter((c) => c.startsWith("/credits")).sort()).toEqual(["/credits?store=mystery", "/credits?store=rp"]);
    const state = JSON.parse(fs.readFileSync(path.join(dir, "spokenvios-state.json"), "utf8"));
    expect(state.stores.rp.partner).toBe(false);
    expect(state.ledgerSince).toBe(T0 - 4 * 24 * H);

    // every minute: orders and events only, no ledger or partnership calls
    f.api.calls = [];
    for (let i = 0; i < 5; i++) {
      now += 60_000;
      await e.tick();
    }
    expect(f.api.calls.filter((c) => c.startsWith("/deliveries") || c.startsWith("/credits"))).toEqual([]);

    // six hours on: the ledger from its newest row; a new partner shows, a store that stopped partnering leaves
    f.api.ledger.push({ storeId: "wiz", processedAt: now, orderId: "c6" });
    f.api.ledgerOrders.c6 = order("c6", now, { id: "wiz", name: "Wiz Store" });
    f.api.partners = ["neo", "shark", "wiz"];
    f.api.calls = [];
    now = T0 + 6 * H + 10 * 60_000;
    await e.tick();
    expect(new URL(`https://x${f.api.calls.find((c) => c.startsWith("/deliveries"))}`).searchParams.get("since")).toBe(String(T0 - 4 * 24 * H));
    expect(e.view().stores.map((s) => s.name)).toEqual(["Neobux", "Shark Store", "Wiz Store"]);

    // a restart keeps the list without asking anything first
    const again = createSpokEnvios({ dir, base: BASE, fetch: f.fetch as never, now: () => now, alert: () => {} });
    expect(again.view().stores.map((s) => s.name)).toEqual(["Neobux", "Shark Store", "Wiz Store"]);
  });

  it("partner stores: Persons' own store names a store the ledger only had an id for", async () => {
    const f = fakeApi();
    f.api.ledger = [{ storeId: "neo", processedAt: T0 - H, orderId: "c1" }];
    f.api.ledgerOrders = { c1: order("c1", T0, { id: "neo", name: "neobux" }) };
    f.api.partners = ["neo"];
    const e = createSpokEnvios({ dir, base: BASE, fetch: f.fetch as never, now: () => now, alert: () => {}, ownStores: () => [{ slug: "neobux", name: "Neobux", iconUrl: null }] });
    await e.setKey(KEY);
    await e.tick();
    expect(e.view().stores.map((s) => [s.id, s.name])).toEqual([["neo", "neobux"]]);
    expect(JSON.parse(fs.readFileSync(path.join(dir, "spokenvios-state.json"), "utf8")).own).toEqual({ neobux: "neo" });
  });

  it("partner stores: a failed look keeps the alerts working, says nothing in the status, and is tried again later", async () => {
    const f = fakeApi();
    const logs: string[] = [];
    const e = make(f, [], logs);
    await e.setKey(KEY);
    await e.tick();
    expect(e.status().error).toBe("");
    expect(logs.join("\n")).toContain("stores look");
    f.api.calls = [];
    now += 5 * 60_000;
    await e.tick();
    expect(f.api.calls.some((c) => c.startsWith("/deliveries"))).toBe(false);
    now += 11 * 60_000;
    await e.tick();
    expect(f.api.calls.some((c) => c.startsWith("/deliveries"))).toBe(true);
    expect(logs.join("\n")).not.toContain(KEY);
  });
});
