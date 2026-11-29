// Connection.userOnce against a stand-in Discord (Bun.serve): each request asked once, every refusal thrown as it is (no
// second try, no login read again, no sign-out), null only for Unknown User. Nothing reaches Discord.
import { afterAll, beforeAll, beforeEach, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDiscord } from "../src/conn/discord.ts";
import { PersonsService } from "../src/service.ts";

const ID = "507955008076251161";
type Ws = { send(s: string): void };
let server: ReturnType<typeof Bun.serve>;
let ws: Ws | null = null;
let dir = "";
let service: PersonsService;
let sessions = 0;
let asked: string[] = [];
let profile: () => Response;
let user: () => Response;
const json = (status: number, body: unknown) => () => Response.json(body, { status });
const unknown = json(404, { message: "Unknown User", code: 10013 });

beforeAll(async () => {
  server = Bun.serve({
    port: 0,
    fetch(req, srv) {
      const u = new URL(req.url);
      if (req.headers.get("upgrade") === "websocket") return srv.upgrade(req, { data: undefined }) ? undefined : new Response("no", { status: 400 });
      const p = u.pathname.replace(/^\/api\/v9/, "");
      if (p === "/users/@me") return Response.json({ id: "100000000000000001", username: "me" });
      if (p === "/gateway") return Response.json({ url: `ws://127.0.0.1:${server.port}` });
      if (p === `/users/${ID}/profile`) return asked.push("profile"), profile();
      if (p === `/users/${ID}`) return asked.push("user"), user();
      return Response.json({ message: "Unknown", code: 0 }, { status: 404 });
    },
    websocket: {
      open(s) {
        ws = s;
        s.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 45_000 } }));
      },
      message(s, m) {
        if ((JSON.parse(String(m)) as { op: number }).op === 2)
          s.send(JSON.stringify({ op: 0, s: 1, t: "READY", d: { session_id: "s", user: { id: "100000000000000001", username: "me" }, users: [], guilds: [], private_channels: [], relationships: [], read_state: { entries: [] } } }));
      },
    },
  });
  dir = mkdtempSync(join(tmpdir(), "persons-once-"));
  writeFileSync(join(dir, "connections.json"), JSON.stringify({ version: 1, connections: [{ id: "stores", kind: "discord", section: "stores" }] }));
  service = new PersonsService({
    dir,
    factories: { discord: (ctx) => createDiscord(ctx, { origin: `http://127.0.0.1:${server.port}`, session: async (mode) => (sessions++, mode === "token" ? { token: "test-token" } : { ok: true }) }) },
  });
  await service.start();
  for (let i = 0; i < 300 && !(service.view("stores")?.connected && ws); i++) await Bun.sleep(10);
  await Bun.sleep(50);
});
afterAll(async () => {
  await service?.stop();
  server?.stop(true);
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  asked = [];
  profile = unknown;
  user = unknown;
});

let paced = 0;
const once = () => ((paced = 0), service.userOnce("stores", ID, async () => void paced++));
const failed = async (): Promise<Record<string, unknown>> => once().then(() => ({}), (e) => e as Record<string, unknown>);

it("reads the profile, else the user, pacing each request; Unknown User on both is null", async () => {
  profile = json(200, { user: { id: ID, username: "spectrier_", discriminator: "0" } });
  expect(await once()).toMatchObject({ id: ID, username: "spectrier_" });
  expect([asked, paced]).toEqual([["profile"], 1]);
  profile = unknown;
  user = json(200, { id: ID, username: "Ana", discriminator: "0420" });
  asked = [];
  expect(await once()).toMatchObject({ username: "Ana", discriminator: "0420" });
  expect([asked, paced]).toEqual([["profile", "user"], 2]);
  user = unknown;
  expect(await once()).toBeNull();
});

it("throws every refusal at once, the profile's too: one request, no login read again, still signed in", async () => {
  const before = sessions;
  for (const [status, body, want] of [
    [401, { message: "401: Unauthorized", code: 0 }, { status: 401 }],
    [403, { message: "You need to verify your account", code: 40002 }, { status: 403, code: 40002 }],
    [429, { message: "rate limited", retry_after: 0.01 }, { status: 429 }],
    [400, { captcha_key: ["captcha-required"] }, { status: 400, captcha: true }],
    [404, { message: "404: Not Found", code: 0 }, { status: 404, code: 0 }],
    [500, {}, { status: 500 }],
  ] as const) {
    asked = [];
    profile = json(status, body);
    expect(await failed()).toMatchObject(want);
    expect(asked).toEqual(["profile"]);
  }
  profile = unknown;
  user = json(403, { message: "Only bots can use this endpoint", code: 20001 });
  asked = [];
  expect(await failed()).toMatchObject({ status: 403, code: 20001 });
  expect(asked).toEqual(["profile", "user"]);
  expect(sessions).toBe(before);
  expect(service.view("stores")?.connected).toBe(true);
});

it("an empty answer isn't a not found", async () => {
  user = () => new Response(null, { status: 204 });
  expect(String((await failed()).message)).toContain("no user");
});

it("a verification Discord asks of the account stops it before any request", async () => {
  const say = (a: string | null) => ws!.send(JSON.stringify({ op: 0, s: 2, t: "USER_REQUIRED_ACTION_UPDATE", d: { required_action: a } }));
  say("REQUIRE_VERIFIED_PHONE");
  await Bun.sleep(50);
  expect(String((await failed()).message)).toContain("REQUIRE_VERIFIED_PHONE");
  expect(asked).toEqual([]);
  say(null);
  await Bun.sleep(50);
  expect(await once()).toBeNull();
});
