// Send message when it fails: the lead goes to Sent, the person to the place picked, and the message waits to be sent
// again by hand. The real Persons service and bridge on throwaway folders, with made-up connections: nothing goes out.
import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConnContext, Connection } from "../../../packages/persons/src/conn/types.ts";
import type { ChannelUser, ConnState, Message, Person, SendResult } from "../../../packages/persons/src/model/types.ts";
import { PersonsService } from "../../../packages/persons/src/service.ts";
import { CUT } from "../../../packages/persons/src/store.ts";
import { Collector, collectorRoute, type SendAnswer } from "../engine.ts";
import { listOf, type CreatorRecord } from "../lib/types.ts";
import { livePersons } from "../persons-bridge.ts";
import type { DetailView } from "../view.ts";

const T0 = "2026-11-20T10:00:00.000Z";
const ROH = "700000000000000010";
const PACED = "Paced: Hub spaces out new DMs. The next one can go in about 2 min.";
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), "failedsend-"));
  cleanup.push(() => rmSync(d, { recursive: true, force: true }));
  return d;
};

interface World {
  connected: boolean;
  users: ChannelUser[];
  lookupFails: string;
  answer: () => SendResult | Promise<SendResult>;
  tried: [string, string, string][];
}

async function persons(dir: string, w: World): Promise<PersonsService> {
  const make = (ctx: ConnContext): Connection => {
    const state = (): ConnState => ({ status: w.connected ? "connected" : "signed-out", me: null, gateway: w.connected ? "up" : "down" });
    return {
      id: ctx.id, kind: ctx.kind, section: ctx.section, state,
      start: async () => {}, connect: async () => state(), disconnect: async () => state(), stop: async () => {},
      track: async () => ({}), user: async () => null,
      lookup: async () => {
        if (w.lookupFails) throw new Error(w.lookupFails);
        return { matches: w.users };
      },
      history: async () => ({ channelId: null, messages: [] }),
      send: async (peer, text) => {
        w.tried.push([ctx.id, peer, text]);
        return w.answer();
      },
    };
  };
  const s = new PersonsService({ dir, factories: { discord: make, gmail: make } });
  await s.start();
  await Bun.sleep(5);
  return s;
}

async function setup(people: Partial<Person>[] = []) {
  const dir = tmp();
  writeFileSync(join(dir, "data.json"), JSON.stringify({ version: 8, updatedAt: T0, readSince: T0, stores: [{ id: "shark", name: "Shark Store" }], lists: [{ id: "creators", name: "Creators", accountId: "gmail" }], people: people.map((p) => ({ name: "", discordId: "", storeIds: [], listIds: [], createdAt: T0, updatedAt: T0, ...p })) }));
  writeFileSync(join(dir, "connections.json"), JSON.stringify({ version: 1, connections: [{ id: "sd", kind: "discord", section: "stores" }, { id: "sg", kind: "gmail", section: "stores" }] }));
  const w: World = { connected: true, users: [{ id: ROH, username: "heyaroh", globalName: null, avatar: null, avatarUrl: "" }], lookupFails: "", answer: () => ({ ok: true }), tried: [] };
  let s: PersonsService | null = await persons(dir, w);
  cleanup.push(() => s?.stop());
  const c = new Collector(tmp(), { offline: false, changed: () => {}, log: () => {}, persons: livePersons(() => s), sleep: async () => {}, fetch: async () => new Response("", { status: 404 }) });
  const lead = (o: Partial<CreatorRecord> = {}): CreatorRecord =>
    ({ platform: "youtube", platform_id: "UC1", name: "HeyaRoh", handle: "@roh", profile_url: null, avatar_url: null, subscriber_count: 1, video_count: null, view_count: null, description: null, links: [], country: null, discovered_via: "", captured_at: T0, ...o }) as CreatorRecord;
  c.data.creators.push(lead());
  const call = async (method: string, path: string, body: unknown = null, query: [string, string][] = []) =>
    (await collectorRoute(c, { method, path: ["v1", "collector", path], query, body, token: "", device: "", global: false } as never))! as { status: number; body: unknown };
  const send = async (o: Record<string, unknown> = {}) => {
    const r = await call("POST", "send", { id: "youtube:UC1", channel: "sd", to: "heyaroh", subject: "", text: "Oi Roh", template: "", place: "store:shark", recorded: true, ...o });
    return { status: r.status, body: r.body as SendAnswer };
  };
  const compose = async (q: Record<string, string> = {}) => (await call("GET", "compose", null, [["id", "youtube:UC1"], ...Object.entries(q)])).body as { channel: string; to: string; subject: string; text: string; place: string; guard: { already: string | null } | null };
  return {
    w, c, call, send, compose, lead, dir,
    get s() { return s!; },
    /** Persons gone (null), or Hub restarted. */
    down: () => { const x = s; s = null; cleanup.push(() => x?.stop()); },
    restart: async () => { await s!.stop(); s = await persons(dir, w); return s; },
    rec: () => c.data.creators[0]!,
    people: () => s!.data!.people,
    out: (id = "sd", peer = ROH) => s!.view(id)!.outgoing[peer] ?? [],
    row: async () => ((await call("GET", "")).body as { creators: { sentLine: string; sentFailed: boolean }[] }).creators.at(-1)!,
    detail: async () => (await call("GET", "creator", null, [["id", "youtube:UC1"]])).body as DetailView,
  };
}

describe("Collector: a send that fails", () => {
  it("paced: the lead is in Sent with why, the person in the store, the message failed in their chat", async () => {
    const t = await setup();
    t.w.answer = () => ({ ok: false, error: `${PACED} Tell the user instead of retrying.` });
    const r = await t.send();
    expect(r).toMatchObject({ status: 200, body: { ok: false, recorded: true, error: PACED, notice: `Not sent: ${PACED} They're in Sent and in Persons › Shark Store, with the message to retry.` } });
    expect(t.people()).toHaveLength(1);
    expect(t.people()[0]).toMatchObject({ id: r.body.person, name: "HeyaRoh", discordId: ROH, storeIds: ["shark"], listIds: [] });
    expect(t.out()).toMatchObject([{ text: "Oi Roh", status: "failed" }]);
    expect(listOf(t.rec())).toBe("sent");
    expect(t.rec().contacted).toMatchObject({ via: "discord", error: PACED, person: r.body.person!, place: "store:shark", placeLabel: "Shark Store" });
    expect(t.rec().contacted?.unsure).toBeUndefined();
    expect(await t.row()).toMatchObject({ sentFailed: true, sentLine: expect.stringMatching(/^Discord · not sent · \d+ \w+ \d{4}$/) });
    expect((await t.detail()).contacted).toBe(`Not sent: ${PACED} (Persons › Shark Store)`);
    expect(t.c.data.log.at(-1)).toMatchObject({ tone: "error", text: `NOT SENT Discord to HeyaRoh (heyaroh): ${PACED} They're in Persons › Shark Store.` });
    expect(t.c.data.settings).toMatchObject({ lastChannel: "sd", lastPlace: "store:shark" });
    expect(t.w.tried).toHaveLength(1);
  });

  it("an older phone (no `recorded`) gets it as an error, never as sent", async () => {
    const t = await setup();
    t.w.answer = () => ({ ok: false, error: PACED });
    expect(await t.send({ recorded: undefined })).toMatchObject({ status: 409 });
    expect(listOf(t.rec())).toBe("sent");
  });

  it("the composer opens on it again; trying again never leaves two of it, and once sent nothing of the failure is left", async () => {
    const t = await setup();
    t.w.answer = () => ({ ok: false, error: PACED });
    await t.send();
    expect(await t.compose()).toMatchObject({ channel: "sd", to: "heyaroh", text: "Oi Roh", place: "store:shark" });
    await t.send();
    expect(t.out()).toHaveLength(1);
    expect(t.people()).toHaveLength(1);
    t.w.answer = () => ({ ok: true });
    expect(await t.send()).toMatchObject({ status: 200, body: { ok: true, notice: "Sent to HeyaRoh. They're in Persons › Shark Store." } });
    expect(t.out()).toEqual([]);
    expect(t.rec().contacted?.error).toBeUndefined();
    expect(t.rec().contacted?.unsent).toBeUndefined();
    expect((await t.compose()).text).toBe("");
  });

  it("Retry in Persons that goes clears the failure; one going now isn't sent twice", async () => {
    const t = await setup();
    t.w.answer = () => ({ ok: false, error: PACED });
    const r = await t.send();
    let go = (_: SendResult): void => {};
    t.w.answer = () => new Promise<SendResult>((res) => (go = res));
    t.s.retry(r.body.person!, "sd", t.out()[0]!.key, ROH);
    const again = await t.send();
    expect([again.status, again.body.recorded]).toEqual([409, undefined]);
    expect(t.w.tried).toHaveLength(2);
    go({ ok: true });
    await Bun.sleep(5);
    expect(t.out()).toEqual([]);
    expect(t.rec().contacted).toMatchObject({ via: "discord", person: r.body.person!, place: "store:shark" });
    expect(t.rec().contacted?.error).toBeUndefined();
    expect(t.rec().contacted?.unsent).toBeUndefined();
    expect(await t.row()).toMatchObject({ sentFailed: false });
  });

  it("a username not looked up: the person by it, no id, no second one; the message stays on the lead; found later, they're it", async () => {
    const t = await setup();
    t.w.lookupFails = PACED;
    const r = await t.send({ to: "@HeyaRoh" });
    expect(r.body).toMatchObject({ ok: false, recorded: true, notice: `Not sent: ${PACED} They're in Sent and in Persons › Shark Store. Send message on them starts with this message.` });
    expect(t.people()[0]).toMatchObject({ discordId: "", discordUsername: "HeyaRoh", storeIds: ["shark"] });
    expect(t.rec().contacted?.unsent).toMatchObject({ channel: "sd", to: "@HeyaRoh", text: "Oi Roh", place: "store:shark" });
    expect((await t.send()).body.person).toBe(r.body.person!);
    expect([t.people().length, t.w.tried.length]).toEqual([1, 0]);
    expect((await t.compose()).text).toBe("Oi Roh");
    // Persons' own background find takes them
    t.w.lookupFails = "";
    t.s.lookForDiscord(r.body.person!);
    await Bun.sleep(5);
    expect(t.people()[0]!.discordId).toBe(ROH);
    // …and a message from their chat there is this lead's
    await t.s.send(r.body.person!, "sd", "Oi");
    expect(t.rec().contacted).toMatchObject({ to: ROH, person: r.body.person! });
    expect(t.rec().contacted?.error).toBeUndefined();
  });

  it("a person saved by username gets their id from the send that finds it", async () => {
    const t = await setup([{ id: "p1", name: "Roh", discordUsername: "@HeyaRoh", listIds: ["creators"] }]);
    expect((await t.send()).body).toMatchObject({ ok: true, person: "p1" });
    expect(t.people()).toHaveLength(1);
    expect(t.people()[0]).toMatchObject({ id: "p1", discordId: ROH, storeIds: ["shark"], listIds: ["creators"] });
  });

  it("disconnected, the daily limit, an account Collector wasn't given: nothing is sent, the message waits failed in the chat", async () => {
    // (by a username whose id Persons has: that chat, with nothing looked up)
    const off = await setup([{ id: "p1", name: "Roh", discordId: ROH, discordUsername: "heyaroh" }]);
    off.w.connected = false;
    off.w.lookupFails = "looked up";
    await off.restart();
    expect((await off.send()).body).toMatchObject({ ok: false, recorded: true, person: "p1", error: expect.stringContaining("isn't connected") });
    expect(off.out()).toMatchObject([{ text: "Oi Roh", status: "failed", error: expect.stringContaining("isn't connected") }]);
    expect(off.people()).toHaveLength(1);
    expect(off.w.tried).toEqual([]);

    const t = await setup();
    t.s.registry.addUse({ type: "collector", id: "main" }, t.s.registry.addRuntime({ type: "local", kind: "discord", id: "other", host: "" } as never).id);
    expect(t.s.registry.usesIn({ type: "collector", id: "main" }, "discord").some((u) => u.runtime === "sd")).toBe(false);
    expect((await t.send({ to: ROH })).body).toMatchObject({ ok: false, recorded: true, error: expect.stringContaining("Collector doesn't use") });
    expect(t.out()).toMatchObject([{ status: "failed" }]);

    const now = new Date().toISOString();
    const mails = Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, fromMe: true, content: "x", subject: "Oi", timestamp: now }) as unknown as Message);
    (t.s as unknown as { onEvent(id: string, ev: unknown): void }).onEvent("sg", { type: "messages", peerId: "x@x.com", messages: mails });
    expect((await t.send({ channel: "sg", to: "Roh@X.com", subject: "Parceria" })).body).toMatchObject({ ok: false, recorded: true, error: expect.stringContaining("30 new emails") });
    expect(t.out("sg", "roh@x.com")).toMatchObject([{ text: "Oi Roh", subject: "Parceria", status: "failed" }]);
    expect(t.w.tried).toEqual([]);
  });

  it("a mistake in the form moves nothing and makes nobody", async () => {
    const t = await setup();
    for (const o of [{ id: "youtube:nope" }, { place: "store:gone" }, { channel: "nope" }, { channel: "none-instagram" }, { to: "" }, { to: "123" }, { text: " " }, { channel: "sg", to: "roh@x.com", subject: "" }, { channel: "sg", to: "roh", subject: "s" }]) {
      const r = await t.send(o);
      expect([r.status, r.body.recorded]).toEqual([409, undefined]);
    }
    // a message that just went (a double click)
    (t.s as unknown as { onEvent(id: string, ev: unknown): void }).onEvent("sd", { type: "messages", peerId: ROH, messages: [{ id: "m1", fromMe: true, content: "x", timestamp: new Date(Date.now() - 1000).toISOString() }] });
    expect((await t.send({ to: ROH })).status).toBe(409);
    expect([listOf(t.rec()), t.rec().contacted, t.people().length, t.w.tried.length]).toEqual(["available", undefined, 0, 0]);
  });

  it("a failure never replaces a message that went; its text is kept beside it", async () => {
    const t = await setup();
    await t.send();
    const went = t.rec().contacted!;
    t.w.answer = () => ({ ok: false, error: "Discord said no" });
    expect((await t.send({ text: "Outra" })).body).toMatchObject({ ok: false, recorded: true });
    expect(t.rec().contacted).toMatchObject({ ...went, unsent: { text: "Outra" } });
    expect(t.rec().contacted?.error).toBeUndefined();
    expect(t.out()).toMatchObject([{ text: "Outra", status: "failed" }]);
    expect(await t.row()).toMatchObject({ sentFailed: false });
    expect((await t.compose()).text).toBe("Outra");
  });

  it("unsure: said so, the text isn't put back in the composer, which warns; seen in the chat, it went", async () => {
    const t = await setup();
    t.w.answer = () => ({ ok: false, error: "No answer.", unsure: true });
    const r = await t.send();
    expect(r.body.notice).toBe("May not have been sent: No answer. They're in Sent and in Persons › Shark Store: check the chat before sending it again.");
    expect((await t.row()).sentLine).toContain("Discord · may not have been sent · ");
    expect((await t.detail()).contacted).toBe("May not have been sent: No answer. (Persons › Shark Store)");
    const c = await t.compose();
    expect([c.text, c.guard?.already]).toEqual(["", "The last message may have gone: check their chat in Persons first."]);
    // kept through a restart, still not known
    await t.restart();
    expect(t.out()).toMatchObject([{ status: "failed", unsure: true }]);
    expect((await t.compose()).guard?.already).toContain("may have gone");
    // a definite failure after it doesn't make the first one surely not sent
    t.w.answer = () => ({ ok: false, error: PACED });
    await t.send();
    expect(t.rec().contacted?.unsure).toBe(true);
    expect(t.out()).toHaveLength(2);
  });

  it("an exception on the way says it may have gone, and keeps the text", async () => {
    const t = await setup();
    t.s.send = async () => {
      throw new Error("boom");
    };
    expect((await t.send()).body).toMatchObject({ ok: false, recorded: true, unsure: true, error: "boom" });
    expect(t.rec().contacted).toMatchObject({ unsure: true, unsent: { text: "Oi Roh", unsure: true } });
    expect((await t.compose()).guard?.already).toContain("may have gone");
  });

  it("Persons not up: the lead is in Sent, and nobody says they're in Persons", async () => {
    const t = await setup();
    await t.compose();
    t.down();
    const r = await t.send();
    expect(r.body).toMatchObject({ ok: false, recorded: true, notice: "Not sent: Persons isn't up. They're in Sent, but not in Persons. Send message on them starts with this message." });
    expect(r.body.person).toBeUndefined();
    expect(t.rec().contacted).toMatchObject({ person: null, error: "Persons isn't up.", unsent: { text: "Oi Roh", place: "store:shark" } });
    expect((await t.detail()).contacted).toBe("Not sent: Persons isn't up. (not in Persons)");
  });

  it("failed messages survive a restart as failed, one cut while sending as maybe sent; none is sent again by itself", async () => {
    const t = await setup();
    t.w.answer = () => ({ ok: false, error: PACED });
    const r = await t.send();
    t.w.answer = () => new Promise<SendResult>(() => {});
    void t.s.send(r.body.person!, "sd", "Cut", { peer: ROH });
    void t.s.send(r.body.person!, "sd", "With a file", { peer: ROH, files: [{ name: "a.png", type: "image/png", data: new Uint8Array([1]) }] });
    expect(t.w.tried).toHaveLength(3);
    const s = await t.restart();
    expect(JSON.parse(readFileSync(join(t.dir, "outgoing.json"), "utf8")).outgoing.sd[ROH]).toHaveLength(2);
    const out = s.view("sd")!.outgoing[ROH]!;
    expect(out.map((o) => [o.text, o.status, o.error, !!o.unsure])).toEqual([["Oi Roh", "failed", PACED, false], ["Cut", "failed", CUT, true]]);
    await Bun.sleep(20);
    expect(t.w.tried).toHaveLength(3);
    s.dismiss("sd", ROH, out[0]!.key);
    s.dismiss("sd", ROH, out[1]!.key);
    s.flush();
    expect(JSON.parse(readFileSync(join(t.dir, "outgoing.json"), "utf8")).outgoing).toEqual({});
  });
});
