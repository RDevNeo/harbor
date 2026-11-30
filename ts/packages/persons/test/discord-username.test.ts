// Someone saved by Discord username: their id found among whom their sections' Discords know (Hub's own, then Discord
// Host's discord_find_user: friends, DM contacts, server members; nothing is sent to Discord), when saved or later.
// discord-host.test.ts: the real connection.
import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeQuery, rankUsers } from "../src/conn/discord-core.ts";
import type { ConnContext, Connection } from "../src/conn/types.ts";
import { cleanUsername, exactUser, matchDiscordUser } from "../src/model/data.ts";
import type { ChannelUser, ConnState, Person } from "../src/model/types.ts";
import { PersonsRoutes } from "../src/routes.ts";
import { PersonsService } from "../src/service.ts";

const T0 = "2026-11-20T10:00:00.000Z";
const FAY = "700000000000000010";
const OTHER = "123456789012345678";
const user = (id: string, username: string, x: Partial<ChannelUser> = {}): ChannelUser => ({ id, username, globalName: null, avatar: null, avatarUrl: "", ...x });
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

interface Fake {
  ctx: ConnContext;
  connected: boolean;
  users: ChannelUser[];
  seen: ChannelUser[];
  awaited: string[];
  lookups: string[];
  gate: Promise<unknown> | null;
  fail: boolean;
}

async function setup(people: Partial<Person>[] = [], o: { connected?: boolean; users?: ChannelUser[] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "persons-username-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "data.json"), JSON.stringify({ version: 8, updatedAt: T0, readSince: T0, stores: [{ id: "s1", name: "Loja" }], lists: [{ id: "spokpay", name: "SpokPay", accountId: "spokpay" }], people: people.map((p) => ({ name: "", discordId: "", storeIds: ["s1"], listIds: [], createdAt: T0, updatedAt: T0, ...p })) }));
  writeFileSync(join(dir, "connections.json"), JSON.stringify({ version: 1, connections: [{ id: "spokpay", kind: "discord", section: "spokpay" }, { id: "stores", kind: "discord", section: "stores" }] }));
  const fakes = new Map<string, Fake>();
  const order: string[] = [];
  const s = new PersonsService({
    dir,
    discordWaitMs: 30,
    factories: {
      discord: (ctx): Connection => {
        const f: Fake = { ctx, connected: o.connected ?? true, users: o.users ?? [], seen: [], awaited: [], lookups: [], gate: null, fail: false };
        fakes.set(ctx.id, f);
        const state = (): ConnState => ({ status: f.connected ? "connected" : "signed-out", me: null, gateway: "up" });
        return {
          id: ctx.id, kind: ctx.kind, section: ctx.section, state,
          start: async () => {}, connect: async () => state(), disconnect: async () => state(), stop: async () => {},
          track: async () => ({}), user: async () => null,
          known: (n) => exactUser(f.seen, n),
          waitFor: (n) => { f.awaited = n; },
          lookup: async (q) => {
            f.lookups.push(q);
            order.push(ctx.id);
            await f.gate;
            if (f.fail) throw new Error("paced");
            return { matches: f.users };
          },
          history: async () => ({ channelId: null, messages: [] }),
          send: async () => ({ ok: false, error: "never in tests" }),
        };
      },
    },
  });
  cleanup.push(() => s.stop());
  await s.start();
  await Bun.sleep(5);
  const r = new PersonsRoutes(s);
  const call = async (method: string, path: string, body: unknown = null, section = "stores") => {
    const a = (await r.route({ method, path: ["v1", "persons", ...path.split("/")], query: [["section", section]], body }))!;
    return { status: a.status, body: a.body as Record<string, any> };
  };
  const fake = (id: string): Fake => fakes.get(id)!;
  const connect = (id: string): void => {
    fake(id).connected = true;
    fake(id).ctx.emit({ type: "state", state: { status: "connected", me: null, gateway: "up" } });
  };
  return { s, call, fake, connect, order };
}

const fay = { name: "Fay", discordUsername: ".fay_test", storeIds: ["s1"] };

it("a leading dot stays in the username, and only exact, unique names match", () => {
  expect(cleanUsername(" @.fay_test ")).toBe(".fay_test");
  expect(normalizeQuery("@.Fay_test")).toBe(".fay_test");
  expect(rankUsers([user("1", "fay_test"), user(FAY, ".fay_test")], ".fay_test").map((u) => u.id)).toEqual([FAY]);
  expect(exactUser([user("1", "fay_test"), user(FAY, ".fay_test")], "@.FAY_TEST")?.id).toBe(FAY);
  expect(exactUser([user("1", "ana", { bot: true }), user("2", "ana", { discriminator: "1234" })], "ana")).toBeNull();
  expect(exactUser([user("1", "ana"), user("2", "ana")], "ana")).toBeNull();
});

describe("adding someone by username", () => {
  it("already known: the person and their chat have the channel at once, with no search", async () => {
    const { call, fake, order } = await setup();
    fake("stores").seen = [user("999999999999999999", ".fay_test2"), user(FAY, ".fay_test", { globalName: "Fay A" })];
    const r = await call("POST", "people", { ...fay, discordUsername: "@.FaY_tEst", socials: ["tiktok.com/@faytestvids", "https://youtube.com/@fay"] });
    expect(r.body.person).toMatchObject({ discordId: FAY, discordUsername: ".fay_test", displayName: "Fay A", name: "Fay", socials: ["https://www.tiktok.com/@faytestvids", "https://www.youtube.com/@fay"] });
    expect(order).toEqual([]);
    const chat = (await call("GET", `chat/${r.body.person.id}`)).body;
    expect(chat.account).toMatchObject({ conn: "stores", kind: "discord" });
    expect(chat.peer).toBe(FAY);
    expect((await call("GET", `person/${r.body.person.id}`)).body.socials.map((x: { url: string }) => x.url)).toEqual(["https://www.tiktok.com/@faytestvids", "https://www.youtube.com/@fay"]);
  });

  it("known only to another section's Discord: not used", async () => {
    const { call, fake, order } = await setup();
    fake("spokpay").seen = [user(FAY, ".fay_test")];
    fake("spokpay").users = [user(FAY, ".fay_test")];
    const r = await call("POST", "people", fay);
    expect(r.body.person.discordId).toBe("");
    // only the Stores Discord was asked
    expect(order).toEqual(["stores"]);
    fake("spokpay").ctx.emit({ type: "users", users: fake("spokpay").seen });
    expect((await call("GET", `person/${r.body.person.id}`)).body.discordId ?? "").toBe("");
  });

  it("not found, or offline: saved anyway, and the chat says why where there's a Discord", async () => {
    const a = await setup();
    a.fake("stores").users = [user("1", "fay_test2")];
    const r = await a.call("POST", "people", fay);
    expect(r.body).toMatchObject({ ok: true, person: { discordId: "", discordUsername: ".fay_test" } });
    expect(a.order).toEqual(["stores"]);
    expect((await a.call("GET", `chat/${r.body.person.id}`)).body).toMatchObject({ account: null, noDiscord: { username: ".fay_test", owner: null } });
    const lone = await a.call("POST", "people", { discordUsername: "lone" });
    expect((await a.call("GET", `chat/${lone.body.person.id}`, null, "")).body.noDiscord).toBeNull();
    const b = await setup([], { connected: false });
    expect((await b.call("POST", "people", fay)).body).toMatchObject({ ok: true, person: { discordId: "" } });
    expect(b.order).toEqual([]);
  });

  it("someone else's account (an identity or a linked person's): that person, and nothing saved", async () => {
    const linked = { id: "pl", name: "L", discordId: OTHER, storeIds: [], listIds: [], createdAt: T0, updatedAt: T0 };
    const { s, call, fake } = await setup([
      { id: "pi", name: "Ivo", identities: [{ kind: "discord", value: FAY, section: "stores" }] },
      { id: "pk", name: "Kim", links: [{ person: linked, at: T0, added: { fields: {}, identities: [], storeIds: [], listIds: [], socials: [], notes: "", owned: [] } }] },
    ]);
    fake("stores").seen = [user(FAY, ".fay_test"), user(OTHER, "other")];
    expect((await call("POST", "people", fay)).body).toEqual({ ok: false, existing: "pi", error: "Ivo already has that" });
    expect((await call("POST", "people", { discordUsername: "other", storeIds: ["s1"] })).body.existing).toBe("pk");
    expect(s.data!.people.map((p) => p.id)).toEqual(["pi", "pk"]);
  });

  it("submitted twice at once: one person, found or not", async () => {
    const { s, call, fake } = await setup();
    for (const users of [[user(FAY, ".fay_test")], []]) {
      fake("stores").seen = users;
      const body = { ...fay, discordUsername: users.length ? ".fay_test" : "nobody" };
      const two = await Promise.all([call("POST", "people", body), call("POST", "people", body)]);
      expect(two.map((x) => x.body.ok).sort()).toEqual([false, true]);
    }
    expect(s.data!.people).toHaveLength(2);
  });
});

describe("editing the username", () => {
  const ana = { id: "pa", name: "Ana", storeIds: ["s1"], discordId: OTHER, discordUsername: "ana", avatar: "x", displayName: "Ana S", profileAt: new Date().toISOString() };

  it("the same one keeps the id; another drops the old account and finds the new one", async () => {
    const { s, call, fake, order } = await setup([ana]);
    await call("PATCH", "person/pa", { discordUsername: "@ANA" });
    expect(s.person("pa")).toMatchObject({ discordId: OTHER, avatar: "x", displayName: "Ana S" });
    expect(order).toEqual([]);
    const gone = (await call("PATCH", "person/pa", { discordUsername: "nobody" })).body.person;
    expect(gone).toMatchObject({ discordId: "", discordUsername: "nobody" });
    expect([gone.avatar, gone.displayName, gone.profileAt]).toEqual([undefined, undefined, undefined]);
    fake("stores").seen = [user(FAY, ".fay_test")];
    expect((await call("PATCH", "person/pa", { discordUsername: ".fay_test" })).body.person.discordId).toBe(FAY);
  });

  it("an id sent wins, clearing both clears it, notes don't search, and nobody is left without anything", async () => {
    const { s, call, order } = await setup([ana, { id: "pw", discordUsername: "waits" }]);
    await call("PATCH", "person/pa", { discordId: FAY, discordUsername: "ana2" });
    expect(s.person("pa")).toMatchObject({ discordId: FAY, discordUsername: "ana2" });
    expect(s.person("pa")!.avatar).toBeUndefined();
    await call("PATCH", "person/pa", { discordId: "", discordUsername: "" });
    expect(s.person("pa")!.discordId).toBe("");
    expect(s.person("pa")!.discordUsername).toBeUndefined();
    await call("PATCH", "person/pw", { notes: "x" });
    expect((await call("PATCH", "person/pw", { discordId: "", discordUsername: "" })).status).toBe(400);
    expect(s.person("pw")!.discordUsername).toBe("waits");
    expect(order).toEqual([]);
  });

  it("another person's account leaves them without one, and the chat says whose it is", async () => {
    const { s, call, fake } = await setup([ana, { id: "pb", name: "Bia", discordId: FAY, discordUsername: ".fay_test" }]);
    fake("stores").seen = [user(FAY, ".fay_test")];
    await call("PATCH", "person/pa", { discordUsername: ".fay_test" });
    expect(s.person("pa")!.discordId).toBe("");
    expect((await call("GET", "chat/pa")).body.noDiscord).toEqual({ username: ".fay_test", owner: "Bia" });
  });
});

describe("someone waiting for their id, however recent profileAt is", () => {
  const waiting = { ...fay, id: "pg", profileAt: new Date().toISOString() };

  it("found among the accounts a Discord knows when it connects, with no search", async () => {
    const { s, fake, connect, order } = await setup([waiting], { connected: false });
    fake("stores").seen = [user(FAY, ".fay_test")];
    expect(s.person("pg")!.discordId).toBe("");
    connect("stores");
    expect(s.person("pg")!.discordId).toBe(FAY);
    expect(fake("stores").awaited).toEqual([]);
    expect(order).toEqual([]);
  });

  it("learned later by a Discord of their sections", async () => {
    const { s, fake, order } = await setup([waiting]);
    expect(fake("stores").awaited).toEqual([".fay_test"]);
    fake("stores").ctx.emit({ type: "users", users: [user(FAY, ".fay_test")] });
    expect(s.person("pg")!.discordId).toBe(FAY);
    expect(order).toEqual([]);
  });
});

describe("a typed name to an account (matchDiscordUser)", () => {
  it("@ and case aside: the username, else the one display name; never a guess", () => {
    const bad = user(FAY, "bad_guizikayt", { globalName: "Gui" });
    expect(matchDiscordUser([bad], "@Bad_Guizikayt")?.id).toBe(FAY);
    expect(matchDiscordUser([bad], " bad_guizikayt ")?.id).toBe(FAY);
    expect(matchDiscordUser([user("1", "gui"), bad], "gui")?.id).toBe("1");
    expect(matchDiscordUser([user("1", "x"), bad], "GUI")?.id).toBe(FAY);
    expect(matchDiscordUser([user("1", "x", { globalName: "Gui" }), bad], "gui")).toBeNull();
    expect(matchDiscordUser([user("1", "x", { globalName: "Gui", bot: true }), bad], "gui")?.id).toBe(FAY);
    expect(matchDiscordUser([bad], "bad_guiz")).toBeNull();
    expect(matchDiscordUser([bad], "@")).toBeNull();
  });
});

describe("looked up on the Discord of their section", () => {
  it("found when saved: the id is kept, and its chat is there", async () => {
    const { call, fake, order } = await setup();
    fake("stores").users = [user("1", "bad_guizikayt2"), user(FAY, "bad_guizikayt", { globalName: "Gui" })];
    const r = await call("POST", "people", { name: "Gui", discordUsername: "@Bad_Guizikayt", storeIds: ["s1"] });
    expect(r.body.person).toMatchObject({ discordId: FAY, discordUsername: "bad_guizikayt", displayName: "Gui" });
    expect(fake("stores").lookups).toEqual(["Bad_Guizikayt"]);
    expect(order).toEqual(["stores"]);
    expect((await call("GET", `chat/${r.body.person.id}`)).body.peer).toBe(FAY);
  });

  it("someone in SpokPay: its Discord (account #2) is asked, not the Stores one", async () => {
    const { s, call, fake, order } = await setup([{ id: "ps", name: "Sp", storeIds: [], listIds: ["spokpay"], discordId: "", discordUsername: "old" }]);
    fake("spokpay").users = [user(FAY, ".fay_test")];
    fake("stores").users = [user(OTHER, ".fay_test")];
    await call("PATCH", "person/ps", { discordUsername: ".fay_test" }, "spokpay");
    expect(s.person("ps")!.discordId).toBe(FAY);
    expect(order).toEqual(["spokpay"]);
  });

  it("a miss is asked once, not again on each save or chat opened; paced is asked again", async () => {
    const { s, call, fake, order } = await setup([{ id: "pw", name: "W", discordUsername: "x" }]);
    await call("PATCH", "person/pw", { discordUsername: "nobody" });
    await call("PATCH", "person/pw", { discordUsername: "@NOBODY" });
    await call("GET", "chat/pw");
    await call("GET", "chat/pw");
    await Bun.sleep(5);
    expect(order).toEqual(["stores"]);
    fake("stores").fail = true;
    await call("PATCH", "person/pw", { discordUsername: "other" });
    fake("stores").fail = false;
    fake("stores").users = [user(OTHER, "other")];
    await call("GET", "chat/pw");
    await Bun.sleep(5);
    expect(order).toEqual(["stores", "stores", "stores"]);
    expect(s.person("pw")!.discordId).toBe(OTHER);
  });

  it("an answer after the save stopped waiting: kept when it comes", async () => {
    const { s, call, fake } = await setup();
    let open!: () => void;
    fake("stores").gate = new Promise<void>((r) => (open = r));
    fake("stores").users = [user(FAY, ".fay_test")];
    const r = await call("POST", "people", fay);
    expect(r.body.person.discordId).toBe("");
    open();
    await Bun.sleep(5);
    expect(s.person(r.body.person.id)!.discordId).toBe(FAY);
  });

  it("someone waiting from before: opening their chat looks them up", async () => {
    const { s, call, fake, order } = await setup([{ id: "pg", name: "G", discordUsername: ".fay_test" }]);
    fake("stores").users = [user(FAY, ".fay_test")];
    expect(order).toEqual([]);
    await call("GET", "chat/pg");
    await Bun.sleep(5);
    expect(order).toEqual(["stores"]);
    expect(s.person("pg")!.discordId).toBe(FAY);
  });
});
