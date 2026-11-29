// Someone saved by Discord username: their id found while saving, later, or when a Discord connects or learns of them.
// Stand-in connections first, then the real Discord connection against a stand-in gateway. Nothing reaches Discord.
import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDiscord } from "../src/conn/discord.ts";
import { normalizeQuery, rankUsers } from "../src/conn/discord-core.ts";
import type { ConnContext, Connection } from "../src/conn/types.ts";
import { cleanUsername, exactUser } from "../src/model/data.ts";
import type { ChannelUser, ConnState, Person } from "../src/model/types.ts";
import { PersonsRoutes } from "../src/routes.ts";
import { PersonsService } from "../src/service.ts";

const T0 = "2026-11-20T10:00:00.000Z";
const GOTA = "714211877864865824";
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
    discordWaitMs: 40,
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

const gota = { name: "Gota", discordUsername: ".gotazzxp", storeIds: ["s1"] };

it("a leading dot stays in the username, and only exact, unique names match", () => {
  expect(cleanUsername(" @.gotazzxp ")).toBe(".gotazzxp");
  expect(normalizeQuery("@.Gotazzxp")).toBe(".gotazzxp");
  expect(rankUsers([user("1", "gotazzxp"), user(GOTA, ".gotazzxp")], ".gotazzxp").map((u) => u.id)).toEqual([GOTA]);
  expect(exactUser([user("1", "gotazzxp"), user(GOTA, ".gotazzxp")], "@.GOTAZZXP")?.id).toBe(GOTA);
  expect(exactUser([user("1", "ana", { bot: true }), user("2", "ana", { discriminator: "1234" })], "ana")).toBeNull();
  expect(exactUser([user("1", "ana"), user("2", "ana")], "ana")).toBeNull();
});

describe("adding someone by username", () => {
  it("found: the person and their chat have the channel at once; the section's Discord is asked first", async () => {
    const { call, fake, order } = await setup();
    fake("stores").users = [user("999999999999999999", ".gotazzxp2"), user(GOTA, ".gotazzxp", { globalName: "Gota A" })];
    const r = await call("POST", "people", { ...gota, discordUsername: "@.GotaZZxp", socials: ["tiktok.com/@gotacusujo", "https://youtube.com/@gota"] });
    expect(r.body.person).toMatchObject({ discordId: GOTA, discordUsername: ".gotazzxp", displayName: "Gota A", name: "Gota", socials: ["https://www.tiktok.com/@gotacusujo", "https://www.youtube.com/@gota"] });
    expect(order).toEqual(["stores"]);
    const chat = (await call("GET", `chat/${r.body.person.id}`)).body;
    expect(chat.account).toMatchObject({ conn: "stores", kind: "discord" });
    expect(chat.peer).toBe(GOTA);
    expect((await call("GET", `person/${r.body.person.id}`)).body.socials.map((x: { url: string }) => x.url)).toEqual(["https://www.tiktok.com/@gotacusujo", "https://www.youtube.com/@gota"]);
  });

  it("already seen by another Discord: no search; someone in no section gets the id but no chat through it", async () => {
    const { call, fake, order } = await setup();
    fake("spokpay").seen = [user(GOTA, ".gotazzxp")];
    const r = await call("POST", "people", { ...gota, storeIds: [] });
    expect(r.body.person.discordId).toBe(GOTA);
    expect(order).toEqual([]);
    expect((await call("GET", `chat/${r.body.person.id}`, null, "")).body.account).toBeNull();
  });

  it("not found, paced or offline: saved anyway, and the chat says why where there's a Discord", async () => {
    const a = await setup();
    a.fake("stores").fail = true;
    const r = await a.call("POST", "people", gota);
    expect(r.body).toMatchObject({ ok: true, person: { discordId: "", discordUsername: ".gotazzxp" } });
    expect(a.order).toEqual(["stores", "spokpay"]);
    expect((await a.call("GET", `chat/${r.body.person.id}`)).body).toMatchObject({ account: null, noDiscord: { username: ".gotazzxp", owner: null } });
    const lone = await a.call("POST", "people", { discordUsername: "lone" });
    expect((await a.call("GET", `chat/${lone.body.person.id}`, null, "")).body.noDiscord).toBeNull();
    const b = await setup([], { connected: false });
    expect((await b.call("POST", "people", gota)).body).toMatchObject({ ok: true, person: { discordId: "" } });
    expect(b.order).toEqual([]);
  });

  it("someone else's account (an identity or a linked person's): that person, and nothing saved", async () => {
    const linked = { id: "pl", name: "L", discordId: OTHER, storeIds: [], listIds: [], createdAt: T0, updatedAt: T0 };
    const { s, call, fake } = await setup([
      { id: "pi", name: "Ivo", identities: [{ kind: "discord", value: GOTA, section: "stores" }] },
      { id: "pk", name: "Kim", links: [{ person: linked, at: T0, added: { fields: {}, identities: [], storeIds: [], listIds: [], socials: [], notes: "", owned: [] } }] },
    ]);
    fake("stores").users = [user(GOTA, ".gotazzxp"), user(OTHER, "other")];
    expect((await call("POST", "people", gota)).body).toEqual({ ok: false, existing: "pi", error: "Ivo already has that" });
    expect((await call("POST", "people", { discordUsername: "other" })).body.existing).toBe("pk");
    expect(s.data!.people.map((p) => p.id)).toEqual(["pi", "pk"]);
  });

  it("submitted twice at once: one person, found or not", async () => {
    const { s, call, fake } = await setup();
    for (const users of [[user(GOTA, ".gotazzxp")], []]) {
      fake("stores").users = users;
      const body = { ...gota, discordUsername: users.length ? ".gotazzxp" : "nobody" };
      const two = await Promise.all([call("POST", "people", body), call("POST", "people", body)]);
      expect(two.map((x) => x.body.ok).sort()).toEqual([false, true]);
    }
    expect(s.data!.people).toHaveLength(2);
  });

  it("found after the wait: saved without it, then added (a new revision), unless they changed meanwhile", async () => {
    const { s, call, fake } = await setup();
    const f = fake("stores");
    f.users = [user(GOTA, ".gotazzxp"), user(OTHER, "other")];
    let open = (): void => {};
    f.gate = new Promise<void>((r) => (open = r));
    const a = (await call("POST", "people", gota)).body.person;
    const b = (await call("POST", "people", { name: "B", discordUsername: "other" })).body.person;
    expect([a.discordId, b.discordId]).toEqual(["", ""]);
    s.updatePerson(b.id, (p) => ({ ...p, discordUsername: "renamed" }));
    const rev = s.rev;
    open();
    await Bun.sleep(20);
    expect(s.person(a.id)!.discordId).toBe(GOTA);
    expect(s.person(b.id)).toMatchObject({ discordId: "", discordUsername: "renamed" });
    expect(s.rev).toBeGreaterThan(rev);
  });
});

describe("editing the username", () => {
  const ana = { id: "pa", name: "Ana", discordId: OTHER, discordUsername: "ana", avatar: "x", displayName: "Ana S", profileAt: new Date().toISOString() };

  it("the same one keeps the id; another drops the old account and finds the new one", async () => {
    const { s, call, fake, order } = await setup([ana]);
    await call("PATCH", "person/pa", { discordUsername: "@ANA" });
    expect(s.person("pa")).toMatchObject({ discordId: OTHER, avatar: "x", displayName: "Ana S" });
    expect(order).toEqual([]);
    const gone = (await call("PATCH", "person/pa", { discordUsername: "nobody" })).body.person;
    expect(gone).toMatchObject({ discordId: "", discordUsername: "nobody" });
    expect([gone.avatar, gone.displayName, gone.profileAt]).toEqual([undefined, undefined, undefined]);
    fake("stores").users = [user(GOTA, ".gotazzxp")];
    expect((await call("PATCH", "person/pa", { discordUsername: ".gotazzxp" })).body.person.discordId).toBe(GOTA);
  });

  it("an id sent wins, clearing both clears it, notes don't search, and nobody is left without anything", async () => {
    const { s, call, order } = await setup([ana, { id: "pw", discordUsername: "waits" }]);
    await call("PATCH", "person/pa", { discordId: GOTA, discordUsername: "ana2" });
    expect(s.person("pa")).toMatchObject({ discordId: GOTA, discordUsername: "ana2" });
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
    const { s, call, fake } = await setup([ana, { id: "pb", name: "Bia", discordId: GOTA, discordUsername: ".gotazzxp" }]);
    fake("stores").users = [user(GOTA, ".gotazzxp")];
    await call("PATCH", "person/pa", { discordUsername: ".gotazzxp" });
    expect(s.person("pa")!.discordId).toBe("");
    expect((await call("GET", "chat/pa")).body.noDiscord).toEqual({ username: ".gotazzxp", owner: "Bia" });
  });
});

describe("someone waiting for their id, however recent profileAt is", () => {
  const waiting = { ...gota, id: "pg", profileAt: new Date().toISOString() };

  it("found among the accounts a Discord knows when it connects, with no search", async () => {
    const { s, fake, connect, order } = await setup([waiting], { connected: false });
    fake("stores").seen = [user(GOTA, ".gotazzxp")];
    expect(s.person("pg")!.discordId).toBe("");
    connect("stores");
    expect(s.person("pg")!.discordId).toBe(GOTA);
    expect(fake("stores").awaited).toEqual([]);
    expect(order).toEqual([]);
  });

  it("the real connection: READY, a friend request and a new DM each give it, only for the names waited for", async () => {
    const ME = "100000000000000001";
    const sockets: { send(x: string): void }[] = [];
    const ops: number[] = [];
    const dispatch = (t: string, d: unknown): void => sockets.at(-1)!.send(JSON.stringify({ op: 0, s: 2, t, d }));
    const server: ReturnType<typeof Bun.serve> = Bun.serve({
      port: 0,
      fetch(req, srv) {
        if (req.headers.get("upgrade") === "websocket") return srv.upgrade(req, { data: undefined }) ? undefined : new Response("no", { status: 400 });
        const p = new URL(req.url).pathname.replace(/^\/api\/v9/, "");
        if (p === "/users/@me") return Response.json({ id: ME, username: "me" });
        if (p === "/gateway") return Response.json({ url: `ws://127.0.0.1:${server.port}` });
        return Response.json({ message: "Unknown", code: 0 }, { status: 404 });
      },
      websocket: {
        open(ws) {
          sockets.push(ws);
          ws.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 45_000 } }));
        },
        message(_ws, m) {
          const { op } = JSON.parse(String(m)) as { op: number };
          ops.push(op);
          if (op === 2) dispatch("READY", { session_id: "s", user: { id: ME, username: "me" }, users: [], guilds: [{ id: "300000000000000001" }], private_channels: [], relationships: [{ id: GOTA, type: 4, user: { id: GOTA, username: ".gotazzxp" } }], read_state: { entries: [] } });
        },
      },
    });
    cleanup.push(() => server.stop(true));
    const dir = mkdtempSync(join(tmpdir(), "persons-username-"));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const person = (id: string, discordUsername: string) => ({ id, name: id, discordId: "", discordUsername, profileAt: new Date().toISOString(), storeIds: [], listIds: [], createdAt: T0, updatedAt: T0 });
    writeFileSync(join(dir, "data.json"), JSON.stringify({ version: 8, updatedAt: T0, readSince: T0, stores: [], lists: [], people: [person("pg", ".gotazzxp"), person("pf", "Friend"), person("pd", "dm.er")] }));
    writeFileSync(join(dir, "connections.json"), JSON.stringify({ version: 1, connections: [{ id: "stores", kind: "discord", section: "stores" }] }));
    const told: string[] = [];
    const s = new PersonsService({
      dir,
      factories: {
        discord: (ctx) =>
          createDiscord({ ...ctx, emit: (e) => { if (e.type === "users") told.push(...e.users.map((u) => u.username)); ctx.emit(e); } }, { origin: `http://127.0.0.1:${server.port}`, session: async (mode) => (mode === "token" ? { token: "test-token" } : { ok: true }) }),
      },
    });
    cleanup.push(() => s.stop());
    const until = async (f: () => boolean): Promise<void> => {
      for (let i = 0; i < 300 && !f(); i++) await Bun.sleep(10);
    };
    await s.start();
    await until(() => !!s.person("pg")!.discordId);
    expect(s.person("pg")!.discordId).toBe(GOTA);
    dispatch("RELATIONSHIP_ADD", { id: "400000000000000002", type: 4, user: { id: "400000000000000002", username: "stranger" } });
    dispatch("RELATIONSHIP_ADD", { id: OTHER, type: 4, user: { id: OTHER, username: "friend" } });
    dispatch("CHANNEL_CREATE", { id: "500000000000000001", type: 1, recipients: [{ id: "400000000000000001", username: "dm.er" }] });
    await until(() => !!s.person("pf")!.discordId && !!s.person("pd")!.discordId);
    expect(s.person("pf")!.discordId).toBe(OTHER);
    expect(s.person("pd")!.discordId).toBe("400000000000000001");
    expect(told).not.toContain("stranger");
    expect(ops).not.toContain(8); // no member search
  });
});
