// SpokPay's store chats in Persons: the admin API's store chat contract (spokpay-core.ts), its client
// (spokpay.ts), the connection (conn/spokpay-chat.ts), whose store a chat is (model/spokpay-chat.ts) and the whole path in
// the service (unread, notifications, Send on SpokPay chat). All against the mock: nothing reaches SpokPay.
import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attachmentFile, createSpokpayStoreChats, STORE_CHAT_ID, movedChats, toMessage } from "../src/conn/spokpay-chat.ts";
import type { ConnContext, Connection } from "../src/conn/types.ts";
import { peerOf, validPeer } from "../src/model/accounts.ts";
import { normalizeData } from "../src/model/data.ts";
import { storeChatGuesses, storeChatOwners, slugTitle, storesOfPeople, withStoreChat } from "../src/model/spokpay-chat.ts";
import type { ConnEvent, Person } from "../src/model/types.ts";
import { PersonsRoutes } from "../src/routes.ts";
import { PersonsService, type Incoming } from "../src/service.ts";
import * as core from "../src/spokpay-core.ts";
import { createStoreChatMock, MOCK_KEY } from "../src/spokpay-chat-mock.ts";
import { createSpokpay } from "../src/spokpay.ts";

const dirs: string[] = [];
const stops: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const s of stops.splice(0)) await s();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), "hub-storechat-"));
  dirs.push(d);
  return d;
};
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const T0 = "2026-12-01T10:00:00.000Z";
const CLARA = { slug: "clara-bou-store", name: "Clara Bou Store" };
const SHARK = { slug: "shark-store", name: "Shark Store" };

function client(o: { legacy?: boolean; stores?: { slug: string; name: string }[] } = {}) {
  const mock = createStoreChatMock({ stores: () => o.stores ?? [CLARA, SHARK], ...(o.legacy ? { legacy: true } : {}) });
  const api = createSpokpay({ dir: tmp(), base: mock.base, memoryKey: mock.key, fetch: mock.fetch });
  return { mock, api };
}

describe("the store chat contract (spokpay-core.ts)", () => {
  it("reads a full list row, and a /waiting row as the store's", () => {
    const full = core.readChatRows({ storeChats: [{ chatId: "abc12345def", storeName: "Clara", storeSlug: "clara", storeIconUrl: null, lastMessagePreview: "oi", lastMessageSide: "spokpay", lastMessageAt: 5, waitingOn: "store", unread: false }, { chatId: "x" }] });
    expect(full).toEqual([{ chatId: "abc12345def", storeName: "Clara", storeSlug: "clara", storeIconUrl: null, lastMessagePreview: "oi", lastMessageSide: "spokpay", lastMessageAt: 5, waitingOn: "store", unread: false }]);
    const waiting = core.readChatRows({ storeChats: [{ chatId: "abc12345def", storeName: "Clara", storeSlug: null, lastMessagePreview: "oi", lastMessageAt: 5, unread: true }] }, true);
    expect(waiting[0]).toMatchObject({ storeSlug: null, lastMessageSide: "store", waitingOn: "spokpay", unread: true });
    expect(() => core.readChatRows({})).toThrow(/unexpected store chat list/);
  });

  it("reads a page oldest first, and each side's author", () => {
    const page = core.readChatPage({
      chat: { chatId: "abc12345def", store: { name: "Clara", slug: "clara" }, waitingOn: "spokpay", lastMessageAt: 9 },
      messages: [
        { messageId: "m2", author: { kind: "spokpay", name: "SpokPay", adminName: "Igor" }, text: "oi!", attachments: [], createdAt: 9 },
        { messageId: "m1", author: { kind: "store", name: "Clara" }, text: "ajuda", attachments: [{ url: "https://x/a.png", name: "a.png", contentType: "image/png" }], createdAt: 3 },
        { messageId: "bad", author: { kind: "eve" }, text: "?", createdAt: 1 },
      ],
      hasMore: true,
    });
    expect(page.messages.map((m) => [m.messageId, m.side, m.name, m.adminName])).toEqual([["m1", "store", "Clara", null], ["m2", "spokpay", "SpokPay", "Igor"]]);
    expect(page.hasMore).toBe(true);
    const msg = toMessage(page.messages[0]!, "abc12345def", "clara");
    expect(msg).toMatchObject({ id: "m1", fromMe: false, authorId: "store:clara", content: "ajuda", attachments: [{ name: "a.png", url: "https://x/a.png", type: "image/png" }] });
    expect(toMessage(page.messages[1]!, "abc12345def", "clara")).toMatchObject({ fromMe: true, status: "sent" });
  });

  it("checks a reply as SpokPay checks it", () => {
    expect(core.buildChatReply("  oi  ")).toEqual({ text: "oi" });
    expect(() => core.buildChatReply("  ")).toThrow("Write the message");
    expect(() => core.buildChatReply("x".repeat(4001))).toThrow(/4001 characters/);
  });

  it("tells a route this SpokPay doesn't have from a refusal", () => {
    expect(core.isMissingRoute(core.errorFrom(404, null))).toBe(true);
    expect(core.isMissingRoute(core.errorFrom(400, { error: { code: "INVALID_INPUT", message: "The path must be /assistant/v1/admin/store-chats/<chatId>/messages." } }))).toBe(true);
    expect(core.isMissingRoute(core.errorFrom(404, { error: { code: "SPOKPAY_THREAD_NOT_FOUND", message: "x" } }))).toBe(false);
    expect(core.chatRefusal(core.errorFrom(404, { error: { code: "SPOKPAY_THREAD_NOT_FOUND", message: "x" } }))).toMatch(/no chat with SpokPay yet/);
  });

  it("asks for both store chat permissions", () => {
    expect(core.PERMISSIONS).toContain("store-chats:read");
    expect(core.PERMISSIONS).toContain("store-chats:write");
  });
});

describe("the store chat client (spokpay.ts), on the mock", () => {
  it("lists every chat, reads pages, answers as SpokPay once per key, marks read", async () => {
    const { mock, api } = client();
    mock.storeWrites(CLARA.slug, "o saque não caiu");
    const { rows, full } = await api.storeChats();
    expect(full).toBe(true);
    expect(rows.map((r) => [r.storeSlug, r.lastMessageSide, r.unread])).toEqual([[CLARA.slug, "store", true], [SHARK.slug, "store", false]]);
    const chatId = rows[0]!.chatId;
    const page = await api.chatMessages(chatId, { limit: 2 });
    expect(page.messages.map((m) => m.text)).toEqual(["Mando sim, só um minuto.", "o saque não caiu"]);
    expect(page.hasMore).toBe(true);
    const older = await api.chatMessages(chatId, { limit: 50, before: page.messages[0]!.messageId });
    expect(older.messages).toHaveLength(2);
    const a = await api.chatReply(chatId, "Vou ver aqui!", "k1");
    const b = await api.chatReply(chatId, "Vou ver aqui!", "k1");
    expect(a.message?.messageId).toBe(b.message!.messageId);
    expect(a.message).toMatchObject({ side: "spokpay", text: "Vou ver aqui!" });
    expect(mock.chat(CLARA.slug)!.messages.filter((m) => m.text === "Vou ver aqui!")).toHaveLength(1);
    mock.storeWrites(CLARA.slug, "obrigado");
    expect(await api.chatRead(chatId)).toBe(true);
    expect((await api.storeChats()).rows[0]!.unread).toBe(false);
    expect(await api.chatOfStore(CLARA.slug)).toMatchObject({ chatId, waitingOn: "spokpay" });
  });

  it("works with a SpokPay without the full list or the read mark (only what's waiting)", async () => {
    const { mock, api } = client({ legacy: true });
    mock.storeWrites(SHARK.slug, "socorro");
    mock.chat(CLARA.slug)!.messages.push({ messageId: "sp1", side: "spokpay", name: "SpokPay", text: "pronto", createdAt: Date.now() });
    const first = await api.storeChats();
    expect(first.full).toBe(false);
    expect(first.rows.map((r) => r.storeSlug)).toEqual([SHARK.slug]);
    await api.storeChats();
    // the missing list is asked again only after a while
    expect(mock.calls.filter((c) => c === "GET /admin/store-chats")).toHaveLength(1);
    expect(await api.chatRead(first.rows[0]!.chatId)).toBe(false);
    expect(await api.chatOfStore(CLARA.slug)).toMatchObject({ waitingOn: "store" });
  });

  it("says a store has no chat yet, and a key that can't", async () => {
    const empty = createStoreChatMock({ stores: () => [CLARA], seed: false });
    const api = createSpokpay({ dir: tmp(), base: empty.base, memoryKey: empty.key, fetch: empty.fetch });
    expect(await api.chatOfStore(CLARA.slug)).toBeNull();
    const other = createSpokpay({ dir: tmp(), base: empty.base, memoryKey: `spk_admin_${"1".repeat(64)}`, fetch: empty.fetch });
    await expect(other.storeChats()).rejects.toMatchObject({ status: 401 });
  });

  it("never writes the mock's key over the user's own", async () => {
    const dir = tmp();
    const { mock } = client();
    const api = createSpokpay({ dir, base: mock.base, memoryKey: MOCK_KEY, fetch: mock.fetch });
    expect(api.status().connected).toBe(true);
    api.clearKey();
    expect(await Bun.file(join(dir, "spokpay.json")).exists()).toBe(false);
  });
});

/** SpokPay's file storage as the tests see it: each link's bytes (a link missing answers 404), and the links asked. */
function storage(files: Record<string, string> = {}) {
  const asked: string[] = [];
  const fetch = (async (u: string | URL | Request) => {
    const url = String(u);
    asked.push(url);
    const body = files[url];
    return body === undefined ? new Response("gone", { status: 404 }) : new Response(body, { status: 200, headers: { "Content-Type": "image/jpeg" } });
  }) as typeof globalThis.fetch;
  return { files, asked, fetch };
}

function storeChats(api: ReturnType<typeof client>["api"], dir = tmp(), files?: ReturnType<typeof storage>) {
  const events: ConnEvent[] = [];
  const ctx: ConnContext = { id: STORE_CHAT_ID, kind: "spokpay", section: "spokpay", dir, emit: (e) => events.push(e), log: () => {}, openExternal: () => {} };
  const c = createSpokpayStoreChats(ctx, { api, pollMs: 60_000, firstMs: 5, ...(files ? { fetch: files.fetch } : {}) });
  stops.push(() => c.stop());
  return { c, events, dir, look: async () => (c as Connection & { connect(): Promise<unknown> }).connect().then(() => tick(80)) };
}

describe("the SpokPay chat connection (conn/spokpay-chat.ts)", () => {
  it("brings a followed store's chat, then only what's new, and sends as SpokPay", async () => {
    const { mock, api } = client();
    const { c, events, look } = storeChats(api);
    await c.start();
    expect(c.state()).toMatchObject({ status: "connected", me: { globalName: "SpokPay" } });
    await c.track([CLARA.slug, "Not a slug"]);
    await look();
    const msgs = events.filter((e) => e.type === "messages");
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ peerId: CLARA.slug });
    expect((msgs[0] as { messages: unknown[] }).messages).toHaveLength(3);
    // Shark isn't anyone's: never read
    expect(mock.calls.some((x) => x.includes(mock.chat(SHARK.slug)!.chatId))).toBe(false);
    events.length = 0;
    await look();
    expect(events.filter((e) => e.type === "messages")).toHaveLength(0);
    mock.storeWrites(CLARA.slug, "Pedido #4821 não chegou");
    await look();
    const fresh = events.filter((e) => e.type === "messages") as { messages: { content: string; fromMe: boolean }[] }[];
    expect(fresh.map((e) => e.messages.map((m) => [m.content, m.fromMe]))).toEqual([[["Pedido #4821 não chegou", false]]]);
    const sent = await c.send(CLARA.slug, "Já vejo, um minuto", []);
    expect(sent).toMatchObject({ ok: true, message: { fromMe: true, content: "Já vejo, um minuto" } });
    expect(mock.chat(CLARA.slug)!.messages.at(-1)).toMatchObject({ side: "spokpay", text: "Já vejo, um minuto" });
    expect(await c.send(CLARA.slug, "foto", [{ name: "a.png", type: "image/png", data: new Uint8Array([1]) }])).toMatchObject({ ok: false, error: expect.stringMatching(/text only/) });
    await c.markRead?.(CLARA.slug);
    expect(mock.calls).toContain(`POST /admin/store-chats/${mock.chat(CLARA.slug)!.chatId}/read`);
    // older pages by message id
    const first = (await c.history(CLARA.slug)).messages[0]!;
    expect((await c.history(CLARA.slug, first.id)).messages).toEqual([]);
  });

  it("finds a followed store's chat by its slug when SpokPay lists only what waits", async () => {
    const { mock, api } = client({ legacy: true });
    mock.chat(CLARA.slug) ?? (await api.storeChats());
    mock.chat(CLARA.slug)!.messages.push({ messageId: "sp9", side: "spokpay", name: "SpokPay", text: "resolvido", createdAt: Date.now() });
    const { c, events, look } = storeChats(api);
    await c.start();
    await c.track([CLARA.slug]);
    await look();
    expect(mock.calls).toContain(`GET /admin/stores/${CLARA.slug}/chat`);
    const got = events.filter((e) => e.type === "messages") as { messages: { content: string }[] }[];
    expect(got[0]!.messages.at(-1)!.content).toBe("resolvido");
  });

  it("is signed out while there's no key, saying where it's added", async () => {
    const api = createSpokpay({ dir: tmp(), fetch: async () => new Response("{}") });
    const { c } = storeChats(api);
    await c.start();
    expect(c.state()).toMatchObject({ status: "signed-out", me: null });
    expect(c.state().error).toMatch(/SpokPay API/);
    expect(await c.send(CLARA.slug, "oi", [])).toMatchObject({ ok: false });
  });

  it("keeps the chats it read for the next start", async () => {
    const { api } = client();
    const dir = tmp();
    const one = storeChats(api, dir);
    await one.c.start();
    await one.c.track([CLARA.slug]);
    await one.look();
    await one.c.stop();
    const two = storeChats(api, dir);
    const cached = await two.c.track([CLARA.slug]);
    expect(cached[CLARA.slug]?.messages).toHaveLength(3);
  });

  it("drops a store's old chat when SpokPay has a new one for the store", async () => {
    const dir = tmp();
    const one = storeChats(client().api, dir);
    await one.c.start();
    await one.c.track([CLARA.slug]);
    await one.look();
    await one.c.stop();
    const { api } = client(); // the same stores, new chat and message ids
    const two = storeChats(api, dir);
    await two.c.start();
    await two.c.track([CLARA.slug]);
    await two.look();
    expect((await two.c.track([CLARA.slug]))[CLARA.slug]?.messages).toHaveLength(3);
  });

  it("downloads the pictures a store sent (once), only its own messages', and finds a moved one again", async () => {
    const { mock, api } = client();
    const A = "https://modest-chipmunk-857.convex.cloud/api/storage/601ce1b1-f39d-4c75-bb8c-bc2263f6d902";
    const B = "https://modest-chipmunk-857.convex.cloud/api/storage/c105ccef-f345-48a0-bcca-d3ae15ca3604";
    const files = storage({ [A]: "jpeg A" });
    const { c, look } = storeChats(api, tmp(), files);
    await c.start();
    await c.track([CLARA.slug]);
    const m = mock.storeWrites(CLARA.slug, "Oiii gente, boa tarde!!", undefined, [
      { url: A, name: "WhatsApp Image 2026-12-12 at 13.19.47.jpeg", contentType: "image/jpeg" },
      { url: B, name: "Novo Set Royal Regalia.png", contentType: "image/png" },
    ])!;
    await look();
    const [p1, p2] = await Promise.all([c.fetchAttachment!(A, "WhatsApp Image 2026-12-12 at 13.19.47.jpeg"), c.fetchAttachment!(A, "WhatsApp Image 2026-12-12 at 13.19.47.jpeg")]);
    expect(p1).toBe(p2);
    expect(p1.endsWith(attachmentFile(A, "WhatsApp Image 2026-12-12 at 13.19.47.jpeg"))).toBe(true);
    expect(readFileSync(p1, "utf8")).toBe("jpeg A");
    expect(await c.fetchAttachment!(A, "x.jpeg")).toBe(p1);
    expect(files.asked).toEqual([A]);
    // a link none of its messages has: refused, never fetched
    await expect(c.fetchAttachment!("https://example.com/a.png", "a.png")).rejects.toThrow(/Not a SpokPay chat attachment/);
    expect(files.asked).toEqual([A]);
    // the file moved on SpokPay: the chat is read again and the new link downloaded
    const B2 = `${B}-moved`;
    files.files[B2] = "png B";
    m.attachments![1]!.url = B2;
    const pb = await c.fetchAttachment!(B, "Novo Set Royal Regalia.png");
    expect(readFileSync(pb, "utf8")).toBe("png B");
    expect(files.asked).toEqual([A, B, B2]);
    // gone for good (and not kept): says so
    const C = "https://modest-chipmunk-857.convex.cloud/api/storage/2f625ae5-8837-43be-b3ae-2f60377d40f5";
    mock.storeWrites(CLARA.slug, "mais uma", undefined, [{ url: C, name: "c.jpeg", contentType: "image/jpeg" }]);
    await look();
    await expect(c.fetchAttachment!(C, "c.jpeg")).rejects.toThrow(/HTTP 404/);
    expect(attachmentFile(A, "../../etc/passwd")).toBe("spokpay-601ce1b1-f39d-4c75-bb8c-bc2263f6d902-_.._etc_passwd");
  });

  it("reads only the followed chats that moved", () => {
    const row = (slug: string, at: number) => ({ chatId: `chat${slug}xx`, storeName: slug, storeSlug: slug, storeIconUrl: null, lastMessagePreview: "", lastMessageSide: "store" as const, lastMessageAt: at, waitingOn: "spokpay" as const, unread: true });
    const moved = movedChats([row("a", 1), row("b", 5), row("c", 9)], new Set(["a", "b"]), new Map([["a", 1]]));
    expect(moved.map((r) => r.storeSlug)).toEqual(["b"]);
  });
});

const person = (o: Partial<Person> & { id: string }): Person => ({ name: o.id, discordId: "", storeIds: [], listIds: ["spokpay"], createdAt: T0, updatedAt: T0, ...o });

describe("whose store chat it is (model/spokpay-chat.ts)", () => {
  it("is their store set in Edit person, else an identity the store chats list found", () => {
    expect(peerOf(person({ id: "a", spokpayStores: ["https://shop.example", "clara-bou-store"] }), "spokpay", "spokpay")).toBe("clara-bou-store");
    const found = withStoreChat(person({ id: "a", spokpayStores: ["other"] }), "clara-bou-store");
    expect(peerOf(found, "spokpay", "spokpay")).toBe("clara-bou-store");
    expect(validPeer("spokpay", "clara-bou-store")).toBe(true);
    expect(validPeer("spokpay", "Clara Bou")).toBe(false);
    // data.json keeps it
    const d = normalizeData({ version: 8, people: [found], stores: [], lists: [], updatedAt: T0 });
    expect(d.people[0]!.identities).toEqual([{ kind: "spokpay", value: "clara-bou-store", section: "spokpay" }]);
  });

  it("gives a listed chat to the one SpokPay person whose store it is and whose own isn't listed", () => {
    const people = [
      person({ id: "has", spokpayStores: ["clara-bou-store"] }),
      person({ id: "ana", notes: "x" }),
      person({ id: "twin1" }),
      person({ id: "twin2" }),
      person({ id: "out", listIds: ["neobux"] }),
    ];
    const of: Record<string, string[]> = { ana: ["ana-store"], twin1: ["shared"], twin2: ["shared"], out: ["out-store"] };
    const owners = storeChatOwners({ people }, ["clara-bou-store", "ana-store", "shared", "out-store"], (p) => of[p.id] ?? []);
    expect(owners).toEqual([{ personId: "ana", slug: "ana-store" }]);
    expect(storesOfPeople({ people }, (p) => of[p.id] ?? [])).toEqual([
      { slug: "clara-bou-store", name: "Clara Bou Store" },
      { slug: "ana-store", name: "Ana Store" },
      { slug: "shared", name: "Shared" },
    ]);
    expect(slugTitle("shark-store")).toBe("Shark Store");
  });

  it("gives someone with no store chat yet their first store's, a site set in Edit person as its store (SEND ON)", () => {
    const people = [
      // Edit person set their store by its site: the store cards found its slug
      person({ id: "ufloop", spokpayStores: ["https://larpbux.com/"] }),
      // a slug set by hand, or a chat found already: theirs as it is
      person({ id: "has", spokpayStores: ["clara-bou-store"] }),
      withStoreChat(person({ id: "found" }), "shark-store"),
      // their first store is someone's chat already: the next one
      person({ id: "second" }),
      person({ id: "twin1" }),
      person({ id: "twin2" }),
      person({ id: "none" }),
      person({ id: "out", listIds: ["neobux"] }),
    ];
    const of: Record<string, string[]> = { ufloop: ["larpstore"], has: ["clara-bou-store"], found: ["x"], second: ["shark-store", "second-store"], twin1: ["shared"], twin2: ["shared"], out: ["out-store"] };
    expect(storeChatGuesses({ people }, (p) => of[p.id] ?? [])).toEqual([
      { personId: "ufloop", slug: "larpstore" },
      { personId: "second", slug: "second-store" },
    ]);
    const ufloop = withStoreChat(people[0]!, "larpstore");
    expect(peerOf(ufloop, "spokpay", "spokpay")).toBe("larpstore");
    expect(storeChatGuesses({ people: [ufloop] }, () => ["larpstore"])).toEqual([]);
  });
});

describe("store chats in Persons (service)", () => {
  async function setup() {
    const dir = tmp();
    const now = new Date().toISOString();
    writeFileSync(join(dir, "data.json"), JSON.stringify({ version: 8, updatedAt: now, readSince: now, stores: [], people: [{ id: "clara", name: "Clara", discordId: "", spokpayStores: [CLARA.slug], spokpayGroup: "clients", storeIds: [], listIds: ["spokpay"], createdAt: T0, updatedAt: T0 }] }));
    writeFileSync(join(dir, "connections.json"), JSON.stringify({ version: 1, connections: [] }));
    const { mock, api } = client({ stores: [CLARA] });
    let conn: Connection | null = null;
    const files = storage();
    const s = new PersonsService({ dir, factories: { spokpay: (ctx) => (conn = createSpokpayStoreChats(ctx, { api, pollMs: 60_000, firstMs: 5, fetch: files.fetch })) } });
    stops.push(() => s.stop());
    const got: Incoming[] = [];
    s.onIncoming((m) => got.push(m));
    await s.start();
    await tick(50);
    const look = async () => {
      await (conn as unknown as Connection).connect();
      await tick(120);
    };
    return { s, mock, got, look, files, dir };
  }

  it("serves the pictures a store sent through the file route (desktop and phone), with or without the account", async () => {
    const { s, mock, look, files } = await setup();
    const url = "https://modest-chipmunk-857.convex.cloud/api/storage/4b3563ce-85eb-4b5b-82c1-02e8ad27ac68";
    files.files[url] = "jpeg bytes";
    mock.storeWrites(CLARA.slug, "to mandando ai nas imagens", undefined, [{ url, name: "WhatsApp Image.jpeg", contentType: "image/jpeg" }]);
    await look();
    const r = new PersonsRoutes(s);
    const ask = (q: Record<string, string>) => r.route({ method: "GET", path: ["v1", "persons", "file"], query: Object.entries(q), body: null });
    const named = await ask({ account: STORE_CHAT_ID, url, name: "WhatsApp Image.jpeg", path: "1" });
    const path = (named?.body as { path?: string } | undefined)?.path ?? "";
    expect(named?.status).toBe(200);
    expect(path).toContain("spokpay-4b3563ce");
    expect(readFileSync(path, "utf8")).toBe("jpeg bytes");
    // no account (an older link): the connection whose message has it
    expect(await s.fetchAttachment(url, "WhatsApp Image.jpeg")).toBe(path);
    // another chat's link through this account: not downloaded
    expect(await s.fetchAttachment("https://cdn.discordapp.com/attachments/1/2/a.png", "a.png", STORE_CHAT_ID).catch(() => null)).toBeNull();
    expect(files.asked).toEqual([url]);
  });

  it("shows the store's chat under the person, counts and notifies what the store writes, and sends as SpokPay", async () => {
    const { s, mock, got, look } = await setup();
    await look();
    const p = s.person("clara")!;
    const { choices, current } = s.chatChoices(p, "spokpay");
    expect(choices.map((c) => [c.conn.id, c.peer, c.conn.label])).toEqual([[STORE_CHAT_ID, CLARA.slug, "SpokPay chat"]]);
    expect(current?.conn.id).toBe(STORE_CHAT_ID);
    expect(s.accountName(STORE_CHAT_ID)).toBe("SpokPay chat");
    // the seeded history is older than read state: nothing unread, nothing told
    expect(s.rowInfo(p, "spokpay").unread).toBe(0);
    expect(got).toEqual([]);
    mock.storeWrites(CLARA.slug, "O cliente não recebeu o pedido");
    await look();
    expect(s.rowInfo(s.person("clara")!, "spokpay")).toMatchObject({ unread: 1, channel: "spokpay" });
    expect(got.map((g) => [g.person.id, g.section, g.account, g.channel, g.lines.map((l) => l.text)])).toEqual([["clara", "spokpay", `${STORE_CHAT_ID}:${CLARA.slug}`, "spokpay", ["O cliente não recebeu o pedido"]]]);
    const r = await s.send("clara", STORE_CHAT_ID, "Vou verificar agora");
    expect(r.ok).toBe(true);
    expect(mock.chat(CLARA.slug)!.messages.at(-1)).toMatchObject({ side: "spokpay", text: "Vou verificar agora" });
    // a reply reads the chat (here and on SpokPay)
    expect(s.rowInfo(s.person("clara")!, "spokpay").unread).toBe(0);
    await tick(20);
    expect(mock.calls).toContain(`POST /admin/store-chats/${mock.chat(CLARA.slug)!.chatId}/read`);
  });

  it("is in SEND ON for someone whose store was set by its site once their chat is known; Edit person's stores reset it", async () => {
    const dir = tmp();
    const now = new Date().toISOString();
    writeFileSync(join(dir, "data.json"), JSON.stringify({ version: 8, updatedAt: now, readSince: now, stores: [], lists: [{ id: "spokpay", name: "SpokPay", accountId: "spokpay" }], people: [{ id: "uf", name: "ufloop", discordId: "", spokpayStores: ["https://larpbux.com/"], spokpayGroup: "clients", storeIds: [], listIds: ["spokpay"], createdAt: T0, updatedAt: T0 }] }));
    writeFileSync(join(dir, "connections.json"), JSON.stringify({ version: 1, connections: [] }));
    const { api } = client({ stores: [{ slug: "larpstore", name: "Larp Store" }] });
    const s = new PersonsService({ dir, factories: { spokpay: (ctx) => createSpokpayStoreChats(ctx, { api, pollMs: 60_000, firstMs: 5 }) } });
    stops.push(() => s.stop());
    await s.start();
    const sendOn = (section: "spokpay" | null) => s.chatChoices(s.person("uf")!, section).choices.map((c) => [c.conn.id, c.peer, c.conn.label]);
    // a site alone isn't a store's slug: no chat to offer
    expect(sendOn(null)).toEqual([]);
    // the engine's storeChatGuesses, with the store its card found
    s.updatePerson("uf", (p) => withStoreChat(p, "larpstore"));
    for (const section of [null, "spokpay"] as const) expect(sendOn(section)).toEqual([[STORE_CHAT_ID, "larpstore", "SpokPay chat"]]);
    const r = new PersonsRoutes(s);
    const patch = (body: unknown) => r.route({ method: "PATCH", path: ["v1", "persons", "person", "uf"], query: [["section", "spokpay"]], body });
    // other fields, or the same stores: the chat stays
    await patch({ notes: "x", spokpayStores: ["https://larpbux.com/"] });
    expect(peerOf(s.person("uf")!, "spokpay", "spokpay")).toBe("larpstore");
    // other stores: found again from those
    await patch({ spokpayStores: ["clara-bou-store"] });
    expect(s.person("uf")!.identities ?? []).toEqual([]);
    expect(sendOn(null)).toEqual([[STORE_CHAT_ID, "clara-bou-store", "SpokPay chat"]]);
  });

  it("isn't one of Settings › Connections' sign-ins", async () => {
    const { s } = await setup();
    expect(await s.accountsFor("spokpay", "spokpay")).toEqual([]);
    expect(s.registry.data.runtimes.some((r) => r.id === STORE_CHAT_ID)).toBe(false);
    await expect(s.addConnection("spokpay", "spokpay")).rejects.toThrow(/SpokPay API key/);
  });
});
