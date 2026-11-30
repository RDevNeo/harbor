// The agents' Discord: off through every way there is, and the tools behind the gate, called here directly on a made-up
// Discord Host. Invented ids.
import { afterEach, expect, test } from "bun:test";
import { OFF as APP_OFF } from "../../mcp/src/discord.ts";
import { TOOLS } from "../../mcp/src/discordtools.ts";
import { ANA, BOB, FakeHost, rig } from "../../connections/test/fakehost.ts";
import { AgentDiscord, DiscordTools, OFF } from "../src/agent/index.ts";
import { PersonsRoutes, type Call } from "../src/routes.ts";
import { PersonsService } from "../src/service.ts";

const CH = "300000000000000003";
let stops: (() => void)[] = [];
afterEach(() => {
  for (const s of stops) s();
  stops = [];
});
function setup(user: FakeHost["user"] = ANA, mine = true) {
  const host = new FakeHost(user);
  const r = rig([{ host, user: ANA, mine }]);
  stops.push(() => host.stop(), () => r.hosts.stop());
  return { host, r, tools: new DiscordTools({ client: r.hosts.client(r.account(ANA.id))! }) };
}

test("off: the route and the engine's side refuse every tool, and nothing picks an account or turns it on", async () => {
  expect(OFF).toBe(APP_OFF);
  const agent = new AgentDiscord();
  for (const name of ["discord_status", "discord_send", "discord_login", ""]) expect(await agent.run(name, {})).toEqual({ error: OFF });
  expect(agent.info()).toMatchObject({ connection: null, account: null, status: "off", error: OFF });
  const routes = new PersonsRoutes(new PersonsService({ dir: "/nonexistent-hub-test", offline: true }), { agent });
  const call = (method: string, body: unknown) => routes.route({ method, path: ["v1", "persons", "agent", "discord"], query: [], body } as unknown as Call) as Promise<{ status: number; body: unknown }>;
  expect((await call("POST", { tool: "discord_dms", args: {}, chat: 1, account: "x", on: true })).body).toEqual({ error: OFF });
  expect((await call("PUT", { connection: "spokpay" })).status).toBe(405);
});

test("behind the gate: every listed tool is there but the app's notebook, and only its own arguments go", async () => {
  const { host, tools } = setup();
  const names = (TOOLS as { name: string }[]).map((t) => t.name).filter((n) => n !== "discord_notes");
  for (const n of ["discord_screenshot", "discord_open", "discord_view", "discord_onboarding", "discord_login", "discord_notes"]) await expect(tools.call(n, {})).rejects.toThrow("no tool");
  expect(names).toContain("discord_status");
  expect(await tools.call("discord_status", {})).toEqual({ text: "Signed in as Ana (@ana.test)." });
  await tools.call("discord_history", { channelId: CH, limit: 9999, savePath: "/tmp/x", _since: 1 });
  expect(host.calls).toEqual([{ name: "discord_history", args: { channelId: CH, limit: 500 }, files: [] }]);
  await expect(tools.call("discord_history", {})).rejects.toThrow("channel id");
  await expect(tools.call("discord_send", { channelId: CH, files: ["/etc/passwd"] })).rejects.toThrow("never as a path");
  expect(host.calls).toHaveLength(1);
});

test("behind the gate: signed out or the wrong account says so, and nothing is called", async () => {
  const out = setup(null);
  expect(await out.tools.call("discord_status", {})).toEqual({ text: "Sign in on the MacBook" });
  await expect(out.tools.call("discord_dms", {})).rejects.toThrow("Sign in on the MacBook");
  const wrong = setup(BOB);
  await expect(wrong.tools.call("discord_send", { channelId: CH, content: "x" })).rejects.toThrow("another account");
  expect([out.host.calls, wrong.host.calls]).toEqual([[], []]);
  const theirs = setup(ANA, false);
  await expect(theirs.tools.call("discord_join", { invite: "x", apply: true })).rejects.toThrow("someone else");
  expect(theirs.host.calls).toEqual([]);
});

test("behind the gate: one profile at a time, and none after Discord's first refusal; someone unknown isn't one", async () => {
  const { host, tools } = setup();
  host.answer = () => {
    throw new Error(`User not found: ${BOB.id}`);
  };
  await expect(tools.call("discord_member", { userId: [BOB.id] })).rejects.toThrow("one Discord user id");
  await expect(tools.call("discord_member", { userId: BOB.id })).rejects.toThrow("User not found");
  await expect(tools.call("discord_member", { userId: BOB.id })).rejects.toThrow("spaces out");
  const no = setup();
  no.host.answer = () => {
    throw new Error("Discord REST error 403");
  };
  await expect(no.tools.call("discord_member", { userId: BOB.id })).rejects.toThrow("403");
  await expect(no.tools.call("discord_member", { userId: BOB.id })).rejects.toThrow("refused one of these");
  expect([host.calls.length, no.host.calls.length]).toEqual([1, 1]);
});

test("behind the gate: a join that isn't made ends joins for the day, and a captcha is left to the person", async () => {
  const { host, tools } = setup();
  host.answer = (_n, a) => (a.apply ? { joined: false, captchaRequired: true } : { joined: false, dryRun: true });
  expect(await tools.call("discord_join", { invite: "abc" })).toEqual({ json: { joined: false, dryRun: true } });
  expect(JSON.stringify(await tools.call("discord_join", { invite: "abc", apply: true }))).toContain("on the MacBook");
  await expect(tools.call("discord_join", { invite: "def", apply: true })).rejects.toThrow("refused one of these");
  expect(host.calls).toHaveLength(2);
});
