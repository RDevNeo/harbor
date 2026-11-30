// The agents' Discord: every account through Discord Host, picked on every call (yours unless one is named, never another
// one), and the tools themselves, on made-up Discord Hosts. Invented ids; nothing reaches Discord.
import { afterEach, expect, test } from "bun:test";
import { TOOLS } from "../../mcp/src/discordtools.ts";
import { ANA, BOB, FakeHost, rig } from "../../connections/test/fakehost.ts";
import { AgentDiscord, DiscordTools } from "../src/agent/index.ts";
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

/** Yours (Ana) and Bob's, each on its own made-up Discord Host. */
function two(o: { anaIn?: boolean } = {}) {
  const ana = new FakeHost(o.anaIn === false ? null : ANA);
  const bob = new FakeHost(BOB);
  const r = rig([{ host: ana, user: ANA, mine: true }, { host: bob, user: BOB, mine: false }]);
  stops.push(() => ana.stop(), () => bob.stop(), () => r.hosts.stop());
  const agent = new AgentDiscord({ accounts: () => r.registry.accounts("discord"), client: (id) => r.hosts.client(id) });
  return { ana, bob, r, agent };
}

test("on: yours by default, someone else's only by name, each answer says which; the route reaches it", async () => {
  const { ana, bob, agent } = two();
  expect(await agent.run("discord_history", { channelId: CH })).toMatchObject({ account: "@ana.test (yours)", json: { ok: true } });
  expect(await agent.run("discord_history", { channelId: CH, account: "@bob.test" })).toMatchObject({ account: "@bob.test (Bob's)" });
  expect(await agent.run("discord_history", { channelId: CH, account: BOB.id })).toMatchObject({ account: "@bob.test (Bob's)" });
  expect([ana.calls.map((c) => c.name), bob.calls.map((c) => c.name)]).toEqual([["discord_history"], ["discord_history", "discord_history"]]);
  // a name that isn't one: said, nothing called
  expect(await agent.run("discord_history", { channelId: CH, account: "carol" })).toEqual({ error: "Hub has no Discord account carol. Its accounts: @ana.test (yours), @bob.test (Bob's)." });
  const status = await agent.run("discord_status", {});
  expect("text" in status && status.text).toBe("@ana.test (yours), the default: signed in\n@bob.test (Bob's): signed in\nTools use @ana.test (yours) unless a call names another account (`account`: its username). Use someone else's account only when the user asked for it.");
  expect(agent.info().accounts).toEqual([{ account: "@ana.test (yours)", whose: "yours", default: true }, { account: "@bob.test (Bob's)", whose: "Bob", default: false }]);
  const routes = new PersonsRoutes(new PersonsService({ dir: "/nonexistent-hub-test", offline: true }), { agent });
  const call = (method: string, body: unknown) => routes.route({ method, path: ["v1", "persons", "agent", "discord"], query: [], body } as unknown as Call) as Promise<{ status: number; body: unknown }>;
  expect((await call("POST", { tool: "discord_dms", args: { account: "bob.test" }, chat: 1 })).body).toMatchObject({ account: "@bob.test (Bob's)" });
  expect((await call("PUT", {})).status).toBe(405);
});

test("not signed in: said, nothing tried, and never another account", async () => {
  const { ana, bob, agent } = two({ anaIn: false });
  expect(await agent.run("discord_send", { channelId: CH, content: "oi" })).toEqual({ error: "@ana.test (yours) can't be used now: Sign in on the MacBook. Nothing was done, and no other account was used. Tell the user." });
  expect(await agent.run("discord_status", { account: "ana.test" })).toMatchObject({ text: "@ana.test (yours): Sign in on the MacBook" });
  expect([ana.calls, bob.calls]).toEqual([[], []]);
  // no account of yours: a call must name one
  const lone = new FakeHost(BOB);
  const r = rig([{ host: lone, user: BOB, mine: false }]);
  stops.push(() => lone.stop(), () => r.hosts.stop());
  const only = new AgentDiscord({ accounts: () => r.registry.accounts("discord"), client: (id) => r.hosts.client(id) });
  expect(await only.run("discord_dms", {})).toEqual({ error: "None of Hub's Discord accounts is yours (@bob.test (Bob's)): name one with `account` only if the user asked for it." });
  expect(lone.calls).toEqual([]);
});

test("someone else's account: a send names its one person and goes only to the direct chat with them; no edits, deletes or joins", async () => {
  const { bob, agent } = two();
  expect(await agent.run("discord_send", { channelId: CH, content: "oi", account: "bob.test" })).toMatchObject({ error: expect.stringContaining("toUserId") });
  bob.dms = [{ channelId: CH, kind: "dm", recipients: [{ id: "400000000000000004" }] }];
  expect(await agent.run("discord_send", { channelId: CH, content: "oi", account: "bob.test", toUserId: "500000000000000005" })).toMatchObject({ error: expect.stringContaining("isn't a direct one") });
  expect(bob.calls).toEqual([]);
  expect(await agent.run("discord_send", { channelId: CH, content: "oi", account: "bob.test", toUserId: "400000000000000004" })).toMatchObject({ account: "@bob.test (Bob's)" });
  expect(bob.calls.map((c) => [c.name, c.args])).toEqual([["discord_send", { content: "oi", channelId: CH }]]);
  for (const t of ["discord_edit", "discord_delete", "discord_join", "discord_dm_open", "discord_ack"]) expect(await agent.run(t, { channelId: CH, messageId: CH, account: "bob.test", invite: "x", userId: CH })).toMatchObject({ error: expect.stringContaining("someone else") });
  expect(bob.calls).toHaveLength(1);
});

test("the tools: every listed tool is there but the app's notebook, and only its own arguments go", async () => {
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

test("the tools: signed out or the wrong account says so, and nothing is called", async () => {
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

test("the tools: one profile at a time, and none after Discord's first refusal; someone unknown isn't one", async () => {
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

test("the tools: a join that isn't made ends joins for the day, and a captcha is left to the person", async () => {
  const { host, tools } = setup();
  host.answer = (_n, a) => (a.apply ? { joined: false, captchaRequired: true } : { joined: false, dryRun: true });
  expect(await tools.call("discord_join", { invite: "abc" })).toEqual({ json: { joined: false, dryRun: true } });
  expect(JSON.stringify(await tools.call("discord_join", { invite: "abc", apply: true }))).toContain("on the MacBook");
  await expect(tools.call("discord_join", { invite: "def", apply: true })).rejects.toThrow("refused one of these");
  expect(host.calls).toHaveLength(2);
});
