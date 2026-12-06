// TikTok direct messages: who a person is on TikTok (their @username, or the TikTok profile among their socials), the
// engine's chat list and messages as Persons' (tiktok-core.ts), and the connection over a stand-in engine: nothing runs a
// browser and nothing is sent anywhere. It checks the gentle reading (the list only; a chat opened only when its line
// changed for someone followed, or when the person is opened), the import, sends to existing chats only, and pacing.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTiktok } from "../src/conn/tiktok.ts";
import { changedChats, chatMark, idTime, imageUrl, parseImageUrl, toMessages, type TtChat, withImage } from "../src/conn/tiktok-core.ts";
import { ENGINE_PACKAGE, type TtEngine, TtError } from "../src/conn/tiktok-engine.ts";
import type { ConnContext } from "../src/conn/types.ts";
import { chatsFor, normTiktok, peerOf, tiktokFromSocials, validPeer } from "../src/model/accounts.ts";
import { normalizeData } from "../src/model/data.ts";
import type { ConnEvent, Person } from "../src/model/types.ts";

// a real message id from TikTok's page: its top 32 bits are 2026-12-03 19:52:12 UTC
const MSG_ID = "7715168003293595188";
const CONV = "0:1:7000000000000000002:7000000000000000001";
const ME = { username: "mara.studio", nickname: "Mara Studio", id: "7000000000000000001" };
const chat = (x: Partial<TtChat> = {}): TtChat => ({ name: "Lia 👗", username: "lia.dias", preview: "Oi!", time: "16:52", unread: false, unreadCount: null, convId: CONV, avatar: "", ...x });
const person = (x: Partial<Person> = {}): Person => ({ id: "p1", name: "Dani", discordId: "", storeIds: [], listIds: ["creators"], createdAt: "", updatedAt: "", ...x });

describe("tiktok-core", () => {
  test("a message id carries its time; anything else isn't one", () => {
    expect(new Date(idTime(MSG_ID)!).toISOString()).toBe("2026-12-03T19:52:12.000Z");
    expect(idTime("123")).toBeNull();
    expect(idTime(null)).toBeNull();
    expect(idTime("tt-abc")).toBeNull();
  });

  test("messages: TikTok's ids and times, who wrote them, and stable ids for one without", () => {
    const now = Date.parse("2026-12-03T20:00:00Z");
    const ms = toMessages(
      [
        { id: MSG_ID, sender: "me", kind: "text", text: "OIi, vc faz parcerias no momento?", divider: "16:52", url: null, image: null },
        { id: null, sender: "them", kind: "video", text: "", divider: "16:52", url: "https://www.tiktok.com/@x/video/1", image: null },
        { id: null, sender: "them", kind: "text", text: "sim", divider: null, url: null, image: null },
      ],
      { convId: CONV, me: ME.id, peer: "lia.dias", now },
    );
    expect(ms[0]).toMatchObject({ id: MSG_ID, fromMe: true, authorId: ME.id, channelId: CONV, timestamp: "2026-12-03T19:52:12.000Z", content: "OIi, vc faz parcerias no momento?" });
    expect(ms[1]).toMatchObject({ fromMe: false, authorId: "lia.dias", content: "🎥 Video\nhttps://www.tiktok.com/@x/video/1" });
    // order holds: no id → just before the next known time (or now)
    expect(Date.parse(ms[1]!.timestamp)).toBeLessThan(Date.parse(ms[2]!.timestamp));
    expect(Date.parse(ms[2]!.timestamp)).toBeLessThan(now);
    // the same read again gives the same ids
    const again = toMessages([{ id: null, sender: "them", kind: "text", text: "sim", divider: null, url: null, image: null }], { convId: CONV, me: ME.id, peer: "lia.dias", now });
    expect(again[0]!.id).toBe(ms[2]!.id);
  });

  test("an image message: a placeholder until its picture is kept, then the picture alone; chtt:// URLs checked", () => {
    const [m] = toMessages([{ id: MSG_ID, sender: "me", kind: "image", text: "", divider: "10:21", url: null, image: "blob:https://www.tiktok.com/x" }], { convId: CONV, me: ME.id, peer: "lia.dias" });
    expect(m).toMatchObject({ content: "🖼 Image", fromMe: true });
    // a blob: URL lives only in TikTok's page: never an attachment by itself
    expect(m!.attachments).toBeUndefined();
    const url = imageUrl("creators-tiktok-1", MSG_ID, "image.jpg");
    expect(withImage(m!, [{ name: "image.jpg", url, type: "image/jpeg" }])).toMatchObject({ content: "", attachments: [{ url }] });
    expect(parseImageUrl(url)).toEqual({ connId: "creators-tiktok-1", msgId: MSG_ID, name: "image.jpg" });
    expect(parseImageUrl("chtt://creators-tiktok-1/..%2F..%2Fx/image.jpg")).toBeNull();
    expect(parseImageUrl(`chtt://creators-tiktok-1/${MSG_ID}/..%2Fdata.json`)).toBeNull();
    expect(parseImageUrl("https://p16-sign.tiktokcdn.com/a.jpg")).toBeNull();
  });

  test("the list: only chats of people followed whose line changed since the last look; our own message back isn't news", () => {
    const tracked = new Set(["lia.dias"]);
    const marks = new Map([["lia.dias", chatMark(chat())], ["other", "x"]]);
    expect(changedChats([chat()], tracked, marks)).toEqual([]);
    expect(changedChats([chat({ preview: "Oi, tudo bem?", time: "17:01" })], tracked, marks).map((c) => c.username)).toEqual(["lia.dias"]);
    // first look: no mark yet, nothing opened
    expect(changedChats([chat({ preview: "new" })], tracked, new Map())).toEqual([]);
    // someone not followed is never opened
    expect(changedChats([chat({ username: "other", preview: "new" })], tracked, marks)).toEqual([]);
    // an unknown @username isn't opened from the list
    expect(changedChats([chat({ username: null, preview: "new" })], tracked, marks)).toEqual([]);
    // what Hub sent coming back in the list (not unread): not news
    expect(changedChats([chat({ preview: "Obrigado!", time: "17:05" })], tracked, marks, new Map([["lia.dias", "Obrigado!"]]))).toEqual([]);
    expect(changedChats([chat({ preview: "Obrigado!", time: "17:05", unread: true })], tracked, marks, new Map([["lia.dias", "Obrigado!"]])).length).toBe(1);
  });
});

describe("who someone is on TikTok", () => {
  test("their @username, else the TikTok profile among their socials", () => {
    expect(normTiktok("@Lia.Dias")).toBe("lia.dias");
    expect(normTiktok("https://www.tiktok.com/@lia.dias?lang=pt")).toBe("lia.dias");
    expect(normTiktok("tiktok.com/@a.b_c")).toBe("a.b_c");
    expect(normTiktok("not a handle!")).toBe("");
    expect(tiktokFromSocials(["https://www.youtube.com/@x", "https://www.tiktok.com/@lia.dias"])).toBe("lia.dias");
    expect(peerOf(person({ socials: ["https://www.tiktok.com/@lia.dias"] }), "tiktok")).toBe("lia.dias");
    expect(peerOf(person({ tiktok: "lia.alt", socials: ["https://www.tiktok.com/@lia.dias"] }), "tiktok")).toBe("lia.alt");
    expect(validPeer("tiktok", "lia.dias")).toBe(true);
    expect(validPeer("tiktok", "@lia.dias")).toBe(false);
  });

  test("a section's TikTok account is a chat with them (their social is enough)", () => {
    const conns = [{ id: "creators-tiktok-1", kind: "tiktok" as const, section: "creators" as const }, { id: "g", kind: "gmail" as const, section: "creators" as const }];
    const p = person({ socials: ["https://www.tiktok.com/@lia.dias"] });
    expect(chatsFor(p, conns, "creators").map((c) => [c.conn.id, c.peer])).toEqual([["creators-tiktok-1", "lia.dias"]]);
    expect(chatsFor(person(), conns, "creators")).toEqual([]);
  });

  test("data.json keeps a person's TikTok @username (and a TikTok identity)", () => {
    const d = normalizeData({ version: 8, people: [{ id: "p1", name: "Lia", tiktok: "@Lia.Dias", identities: [{ kind: "tiktok", value: "https://www.tiktok.com/@lia2", section: "creators" }], storeIds: [], listIds: ["creators"] }], stores: [], lists: [] });
    expect(d.people[0]!.tiktok).toBe("lia.dias");
    expect(d.people[0]!.identities).toEqual([{ kind: "tiktok", value: "lia2", section: "creators" }]);
  });
});

test("the engine's package.json is the one Hub installs", () => {
  expect(JSON.parse(readFileSync(join(import.meta.dir, "..", "tiktok", "package.json"), "utf8"))).toEqual(ENGINE_PACKAGE);
});

/** A stand-in engine: answers from the test's script, records what was asked. */
class FakeEngine implements TtEngine {
  asked: { op: string; args: Record<string, unknown> }[] = [];
  chats: TtChat[] = [chat()];
  messages: Record<string, unknown>[] = [{ id: MSG_ID, sender: "me", kind: "text", text: "OIi, vc faz parcerias no momento?", divider: "16:52", url: null, image: null }];
  fail: Record<string, TtError | undefined> = {};
  /** Sends answer the way TikTok's page shows a message just sent: without its id yet. */
  send = false;
  account = ME;
  stopped = 0;
  async request(op: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    this.asked.push({ op, args });
    const f = this.fail[op];
    if (f) throw f;
    if (op === "import") return { source: "Helium", cookies: 30, account: this.account };
    if (op === "inbox") return { account: this.account, chats: this.chats };
    if (op === "read") return { account: this.account, header: { username: args.user, nickname: "Lia 👗", avatar: "" }, convId: CONV, messages: this.messages };
    if (op === "send") return { verified: true, message: { id: this.send ? null : "7715200000000000000", sender: "me", kind: "text", text: args.text, divider: null, url: null, image: null } };
    return {};
  }
  ops(): string[] {
    return this.asked.map((a) => a.op);
  }
  async stop(): Promise<void> {
    this.stopped++;
  }
}

describe("the TikTok connection", () => {
  let dir: string;
  let events: ConnEvent[];
  let eng: FakeEngine;
  const ctx = (): ConnContext => ({ id: "creators-tiktok-1", kind: "tiktok", section: "creators", dir, emit: (e) => events.push(e), log: () => {}, openExternal: () => {} });
  const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "hub-tiktok-test-"));
    events = [];
    eng = new FakeEngine();
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("no sign-in: signed out, and nothing is asked of TikTok", async () => {
    const c = createTiktok(ctx(), { engine: eng, pollMs: 10, firstMs: 1 });
    await c.start();
    expect(c.state().status).toBe("signed-out");
    await tick(30);
    expect(eng.asked).toEqual([]);
    await c.stop();
  });

  test("Import: the browser's sign-in, checked on TikTok, kept (0600) as who it is", async () => {
    const c = createTiktok(ctx(), { engine: eng, pollMs: 100_000, firstMs: 100_000 });
    await c.start();
    const st = await c.setSession!("");
    expect(eng.asked[0]).toEqual({ op: "import", args: { from: "Helium" } });
    expect(st).toMatchObject({ status: "connected", me: { id: ME.id, username: "mara.studio", globalName: "Mara Studio" } });
    const file = join(dir, "tiktok-creators-tiktok-1.json");
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ username: "mara.studio", userId: ME.id, source: "Helium" });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    // a restart starts from it, signed in, without a look yet
    await c.stop();
    const again = createTiktok(ctx(), { engine: eng, pollMs: 100_000, firstMs: 100_000 });
    await again.start();
    expect(again.state()).toMatchObject({ status: "connected", me: { username: "mara.studio" } });
    await again.stop();
  });

  test("Import that finds no TikTok sign-in: nothing is kept", async () => {
    eng.fail.import = new TtError("not_logged_in", "Helium has no TikTok sign-in: sign in to tiktok.com there first");
    const c = createTiktok(ctx(), { engine: eng, pollMs: 100_000 });
    await c.start();
    await expect(c.setSession!("Helium")).rejects.toThrow("no TikTok sign-in");
    expect(existsSync(join(dir, "tiktok-creators-tiktok-1.json"))).toBe(false);
    expect(c.state().status).toBe("signed-out");
    await c.stop();
  });

  test("the list is read; a chat is opened only when its line changed for someone followed", async () => {
    const c = createTiktok(ctx(), { engine: eng, pollMs: 20, firstMs: 1 });
    await c.start();
    await c.setSession!("");
    await c.track(["lia.dias"]);
    await tick(15);
    // first look: the list only
    expect(eng.ops().filter((o) => o === "read")).toEqual([]);
    expect(eng.ops()).toContain("inbox");
    // their line changes: that chat is opened once, its new messages come in
    eng.chats = [chat({ preview: "Oi! Faço sim", time: "17:10" }), chat({ username: "someone", convId: "c2", preview: "spam", time: "17:11" })];
    eng.messages = [...eng.messages, { id: "7715300000000000000", sender: "them", kind: "text", text: "Oi! Faço sim", divider: "17:10", url: null, image: null }];
    await tick(80);
    const reads = eng.asked.filter((a) => a.op === "read");
    expect(reads.length).toBe(1);
    expect(reads[0]!.args).toMatchObject({ user: "lia.dias", convId: CONV });
    const got = events.filter((e) => e.type === "messages");
    expect(got.length).toBe(1);
    expect(got[0]).toMatchObject({ type: "messages", peerId: "lia.dias" });
    expect((got[0] as { messages: { content: string; fromMe: boolean }[] }).messages.map((m) => [m.content, m.fromMe])).toEqual([["OIi, vc faz parcerias no momento?", true], ["Oi! Faço sim", false]]);
    await c.stop();
  });

  test("nobody followed: the list isn't even read", async () => {
    const c = createTiktok(ctx(), { engine: eng, pollMs: 10, firstMs: 1 });
    await c.start();
    await c.setSession!("");
    await c.track([]);
    await tick(40);
    expect(eng.ops()).toEqual(["import"]);
    await c.stop();
  });

  test("opening the person: the cached chat at once, read from TikTok behind, and not again right after", async () => {
    const c = createTiktok(ctx(), { engine: eng, pollMs: 100_000, firstMs: 100_000 });
    await c.start();
    await c.setSession!("");
    await c.track(["lia.dias"]);
    const first = await c.history("lia.dias");
    expect(first.messages).toEqual([]);
    await tick();
    expect(eng.ops().filter((o) => o === "read").length).toBe(1);
    expect(events.some((e) => e.type === "messages")).toBe(true);
    const second = await c.history("lia.dias");
    expect(second.messages.map((m) => m.id)).toEqual([MSG_ID]);
    await tick();
    expect(eng.ops().filter((o) => o === "read").length).toBe(1);
    // no older pages
    expect((await c.history("lia.dias", MSG_ID)).messages).toEqual([]);
    await c.stop();
  });

  test("a picture sent (from the phone too): kept once, shown as the picture, its file served; a placeholder is replaced", async () => {
    const PIC_ID = "7716180558711801396";
    const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    const first = eng.messages[0]!;
    const c = createTiktok(ctx(), { engine: eng, pollMs: 20, firstMs: 1 });
    await c.start();
    await c.setSession!("");
    await c.track(["lia.dias"]);
    await tick(15);
    // their line changes; the picture hadn't loaded in the page yet: a placeholder
    eng.messages = [first, { id: PIC_ID, sender: "me", kind: "image", text: "", divider: "10:21", url: null, image: null }];
    eng.chats = [chat({ preview: "You sent a 📷", time: "10:21" })];
    await tick(80);
    expect((await c.track(["lia.dias"]))["lia.dias"]!.messages.at(-1)).toMatchObject({ id: PIC_ID, content: "🖼 Image" });
    // the next read brings it: kept (0600), attached, and sent on as a changed message
    events = [];
    eng.messages = [first, { id: PIC_ID, sender: "me", kind: "image", text: "", divider: "10:21", url: null, image: "blob:https://www.tiktok.com/x", imageData: { type: "image/png", base64: PNG.toString("base64") } }];
    eng.chats = [chat({ preview: "You sent a 📷", time: "10:22" })];
    await tick(80);
    const reads = eng.asked.filter((a) => a.op === "read");
    expect(reads.length).toBe(2);
    expect(reads[1]!.args.haveImages).toEqual([]);
    type M = { id: string; content: string; attachments?: { name: string; url: string; type?: string }[] };
    const got = events.filter((e) => e.type === "messages").flatMap((e) => (e as { messages: M[] }).messages);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ id: PIC_ID, content: "", attachments: [{ name: "image.png", type: "image/png", url: `chtt://creators-tiktok-1/${PIC_ID}/image.png` }] });
    const file = await c.fetchAttachment!(got[0]!.attachments![0]!.url, "image.png");
    expect(readFileSync(file)).toEqual(PNG);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    await expect(c.fetchAttachment!(`chtt://another/${PIC_ID}/image.png`, "image.png")).rejects.toThrow();
    // read again: the picture isn't asked for again, and stays
    events = [];
    eng.messages = [first, { id: PIC_ID, sender: "me", kind: "image", text: "", divider: "10:21", url: null, image: "blob:https://www.tiktok.com/y" }, { id: "7716190000000000000", sender: "them", kind: "text", text: "Show", divider: null, url: null, image: null }];
    eng.chats = [chat({ preview: "Show", time: "10:30" })];
    await tick(80);
    expect(eng.asked.filter((a) => a.op === "read").at(-1)!.args.haveImages).toEqual([PIC_ID]);
    expect(events.filter((e) => e.type === "messages").flatMap((e) => (e as { messages: M[] }).messages.map((m) => m.content))).toEqual(["Show"]);
    expect((await c.track(["lia.dias"]))["lia.dias"]!.messages.find((m) => m.id === PIC_ID)).toMatchObject({ content: "", attachments: [{ type: "image/png" }] });
    await c.stop();
  });

  test("a message without TikTok's id keeps its first time when read again (it doesn't become new, unread, on every read)", async () => {
    const c = createTiktok(ctx(), { engine: eng, pollMs: 20, firstMs: 1 });
    await c.start();
    await c.setSession!("");
    await c.track(["lia.dias"]);
    await tick(15);
    eng.messages = [...eng.messages, { id: null, sender: "them", kind: "text", text: "sim", divider: null, url: null, image: null }];
    eng.chats = [chat({ preview: "sim", time: "17:01", unread: true })];
    await tick(80);
    const at = (await c.track(["lia.dias"]))["lia.dias"]!.messages.at(-1)!;
    expect(at.content).toBe("sim");
    events = [];
    await tick(30);
    eng.chats = [chat({ preview: "sim", time: "17:02" })];
    await tick(80);
    expect(eng.asked.filter((a) => a.op === "read").length).toBe(2);
    expect((await c.track(["lia.dias"]))["lia.dias"]!.messages.at(-1)).toMatchObject({ id: at.id, timestamp: at.timestamp });
    expect(events.filter((e) => e.type === "messages")).toEqual([]);
    await c.stop();
  });

  test("what Hub sent itself (no TikTok id yet) gives way to TikTok's copy when a read brings it", async () => {
    const c = createTiktok(ctx(), { engine: eng, pollMs: 20, firstMs: 1 });
    await c.start();
    await c.setSession!("");
    await c.track(["lia.dias"]);
    await tick(15);
    eng.send = true;
    const r = await c.send("lia.dias", "Oi Dani!");
    expect(r.ok).toBe(true);
    const own = r.message!.id;
    expect(idTime(own)).toBeNull();
    events = [];
    eng.messages = [...eng.messages, { id: "7716200000000000000", sender: "me", kind: "text", text: "Oi  Dani!", divider: null, url: null, image: null }, { id: "7716200100000000000", sender: "them", kind: "text", text: "Oi!", divider: null, url: null, image: null }];
    eng.chats = [chat({ preview: "Oi!", time: "17:20", unread: true })];
    await tick(80);
    const msgs = (await c.track(["lia.dias"]))["lia.dias"]!.messages;
    expect(msgs.map((m) => m.content)).toEqual(["OIi, vc faz parcerias no momento?", "Oi  Dani!", "Oi!"]);
    expect(events.some((e) => e.type === "delete" && e.messageId === own)).toBe(true);
    await c.stop();
  });

  test("send: text to an existing chat, through the engine (paced there); files and new chats refused", async () => {
    const c = createTiktok(ctx(), { engine: eng, pollMs: 100_000, firstMs: 100_000 });
    await c.start();
    await c.setSession!("");
    await c.track(["lia.dias"]);
    const r = await c.send("lia.dias", "Oi Dani!");
    expect(eng.asked.at(-1)).toMatchObject({ op: "send", args: { user: "lia.dias", text: "Oi Dani!" } });
    expect(r).toMatchObject({ ok: true, message: { fromMe: true, content: "Oi Dani!", status: "sent" } });
    expect(await c.send("lia.dias", "pic", [{ name: "a.png", type: "image/png", data: new Uint8Array(1) } as never])).toMatchObject({ ok: false });
    eng.fail.send = new TtError("chat_not_found", "There's no TikTok chat with @nobody among the 3 most recent: Hub only answers chats that exist (they write first, or you start it in TikTok)");
    expect(await c.send("nobody", "Oi")).toMatchObject({ ok: false, error: expect.stringContaining("only answers chats that exist") });
    eng.fail.send = new TtError("paced", "Not sent: at least 10 s between TikTok messages. It can go in 7 s.");
    expect(await c.send("lia.dias", "again")).toMatchObject({ ok: false, error: expect.stringContaining("It can go in 7 s") });
    // no answer: it may have gone, never sent again by itself
    eng.fail.send = new TtError("timeout", "TikTok didn't answer in time");
    expect(await c.send("lia.dias", "again")).toMatchObject({ ok: false, unsure: true });
    expect(eng.ops().filter((o) => o === "send").length).toBe(4);
    await c.stop();
  });

  test("TikTok signed it out (or shows a captcha): signed out, looks stop until Import again", async () => {
    const c = createTiktok(ctx(), { engine: eng, pollMs: 10, firstMs: 1 });
    await c.start();
    await c.setSession!("");
    await c.track(["lia.dias"]);
    eng.fail.inbox = new TtError("captcha", "TikTok is asking for a captcha: open tiktok.com/messages in your browser, solve it there, then Import again");
    await tick(30);
    expect(c.state()).toMatchObject({ status: "signed-out", error: expect.stringContaining("captcha") });
    const n = eng.ops().filter((o) => o === "inbox").length;
    await tick(40);
    expect(eng.ops().filter((o) => o === "inbox").length).toBe(n);
    // a busy profile (the agents' tool) is only waited out
    eng.fail.inbox = new TtError("profile_in_use", "busy");
    await c.setSession!("");
    await tick(30);
    expect(c.state().status).toBe("connected");
    await c.stop();
  });

  test("another TikTok account in the browser isn't used", async () => {
    const c = createTiktok(ctx(), { engine: eng, pollMs: 10, firstMs: 1 });
    await c.start();
    await c.setSession!("");
    await c.track(["lia.dias"]);
    eng.account = { username: "someoneelse", nickname: "", id: "999" };
    await tick(30);
    expect(c.state()).toMatchObject({ status: "signed-out", error: expect.stringContaining("@someoneelse") });
    await c.stop();
  });

  test("Sign out forgets it here only (the browser and the agents' tool stay signed in)", async () => {
    const c = createTiktok(ctx(), { engine: eng, pollMs: 100_000, firstMs: 100_000 });
    await c.start();
    await c.setSession!("");
    await c.signOut!();
    expect(existsSync(join(dir, "tiktok-creators-tiktok-1.json"))).toBe(false);
    expect(c.state().status).toBe("signed-out");
    expect(eng.ops()).toEqual(["import"]);
    await c.stop();
  });
});
