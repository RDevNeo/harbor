import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostFailure, HostError, Pace, paceFile, parseHosts, registerHosts, relayCommand, sshCommand, SHARED, type HostClient } from "../src/index.ts";
import { ANA, BOB, FakeHost, rig, TOKEN, type Rig } from "./fakehost.ts";

const CH = "300000000000000003";
let up: { stop(): void }[] = [];
afterEach(() => {
  for (const x of up) x.stop();
  up = [];
});
function setup(user: FakeHost["user"] = ANA, mine = true, extra: { tokenFile?: string } = {}): { host: FakeHost; r: Rig; c: HostClient } {
  const host = new FakeHost(user);
  const r = rig([{ host, user: ANA, mine, ...extra }]);
  up.push(host, { stop: () => r.hosts.stop() });
  return { host, r, c: r.hosts.client(r.account(ANA.id))! };
}
const fails = async (p: Promise<unknown>): Promise<ReturnType<typeof hostFailure>> => hostFailure(await p.then(() => new Error("it worked"), (e: unknown) => e));
const until = async (ok: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !ok(); i++) await Bun.sleep(30);
  expect(ok()).toBe(true);
};

test("a call runs over there: the token is read there, the host sees its own address, and one session serves them all", async () => {
  const { host, r, c } = setup();
  host.answer = (name) => ({ name });
  expect((await c.status()).state).toBe("ready");
  expect((await c.read("discord_dms", { limit: 30 })).result).toEqual({ name: "discord_dms" });
  expect([...host.auth]).toEqual([`Bearer ${TOKEN}`]);
  expect([...host.hostHeaders]).toEqual([`127.0.0.1:${host.port}`]);
  expect(host.routes.filter((x) => !["GET /status", "POST /call"].includes(x))).toEqual([]);
  expect(r.hosts.client(r.account(ANA.id))).toBe(c);
});

test("the token is in no command, log, error, answer or file of Hub's, even when the host repeats it", async () => {
  const { host, r, c } = setup();
  host.answer = (name) => {
    if (name === "discord_guilds") throw new Error(`Bad header: Bearer ${TOKEN}`);
    return { echoed: `it was ${TOKEN}` };
  };
  const out = JSON.stringify([(await c.read("discord_dms", {})).result, await fails(c.read("discord_guilds", {}))]);
  expect(out).not.toContain(TOKEN);
  expect(out).toContain("[removed]");
  expect(relayCommand()).not.toContain(TOKEN);
  expect(sshCommand({ user: "u", hosts: ["h"] }, "h").join(" ")).not.toContain("token\n");
  expect(r.logs.join("\n")).not.toContain(TOKEN);
  for (const f of readdirSync(join(r.dir, "connections"), { recursive: true, withFileTypes: true })) if (f.isFile()) expect(readFileSync(join(f.parentPath, f.name), "utf8")).not.toContain(TOKEN);
});

test("the wrong account: nothing is called, on a read or a write, and another account's client isn't used", async () => {
  const bob = new FakeHost(BOB);
  const ana = new FakeHost(BOB); // Ana's instance is signed in as Bob
  const r = rig([{ host: ana, user: ANA, mine: true }, { host: bob, user: BOB, mine: false }]);
  up.push(ana, bob, { stop: () => r.hosts.stop() });
  const c = r.hosts.client(r.account(ANA.id))!;
  expect((await c.status()).state).toBe("wrong");
  expect((await fails(c.read("discord_dms", {}))).state).toBe("wrong");
  const w = await fails(c.write("discord_send", { channelId: CH, content: "hi" }, { pace: "send" }));
  expect([w.state, w.unsure]).toEqual(["wrong", false]);
  expect([ana.calls, bob.calls]).toEqual([[], []]);
  expect(bob.routes).toEqual([]);
});

test("the right id with another username is refused too", async () => {
  const { host, c } = setup({ ...ANA, username: "someone.else" });
  expect((await fails(c.write("discord_send", { channelId: CH, content: "hi" }, { pace: "send" }))).state).toBe("wrong");
  expect(host.calls).toEqual([]);
});

test("the account is checked after the pacing wait, right before the write", async () => {
  const { host, c } = setup();
  await c.write("discord_send", { channelId: CH, content: "one" }, { pace: "send" });
  const second = fails(c.write("discord_send", { channelId: CH, content: "two" }, { pace: "send" }));
  host.user = BOB; // while the second waits its second
  expect((await second).state).toBe("wrong");
  expect(host.calls.map((x) => x.args.content)).toEqual(["one"]);
});

test("a captcha or the sign-in page stops everything", async () => {
  const { host, c } = setup();
  host.captcha = true;
  expect((await fails(c.write("discord_send", { channelId: CH, content: "hi" }, { pace: "send" }))).error).toContain("captcha");
  host.captcha = false;
  host.user = null;
  expect((await c.status()).note).toBe("Sign in on the MacBook");
  expect((await fails(c.read("discord_dms", {}))).state).toBe("login");
  expect(host.calls).toEqual([]);
});

test("text that looks like shell goes as it is", async () => {
  const { host, r, c } = setup();
  const text = `$(touch ${r.tmp}/pwned) \`id\` '; rm -rf / #" \\ \n  😀 %s`;
  await c.write("discord_send", { channelId: CH, content: text }, { pace: "upload", files: [{ name: `a $(id) '";.txt`, data: new TextEncoder().encode("x") }] });
  expect(host.calls[0]!.args.content).toBe(text);
  expect(host.calls[0]!.files[0]!.path.endsWith(`/0/a $(id) '";.txt`)).toBe(true);
  expect(r.left()).toEqual([]);
});

test("files go in pieces to the relay's own folder and are removed: sent, refused, or the wrong account", async () => {
  const { host, r, c } = setup();
  const big = "x".repeat(700_000);
  const files = [{ name: "a.txt", data: new TextEncoder().encode(big) }, { name: "a.txt", data: new TextEncoder().encode("two") }];
  await c.write("discord_send", { channelId: CH }, { pace: "change", files });
  expect(host.calls[0]!.files.map((f) => f.text)).toEqual([big, "two"]);
  expect(host.calls[0]!.files.every((f) => f.path.startsWith(r.tmp))).toBe(true);
  expect(r.left()).toEqual([]);
  host.answer = () => {
    throw new Error("Channel not found");
  };
  await fails(c.write("discord_send", { channelId: CH }, { pace: "change", files }));
  expect(r.left()).toEqual([]);
  host.user = BOB;
  await fails(c.write("discord_send", { channelId: CH }, { pace: "change", files }));
  await until(() => r.left().length === 0);
  for (const name of ["../x", "/etc/passwd", ".ssh", "a/b", "a\\b", "a\nb"]) {
    host.user = ANA;
    await fails(c.write("discord_send", { channelId: CH }, { pace: "change", files: [{ name, data: new Uint8Array([1]) }] }));
    expect(r.left()).toEqual([]);
  }
  expect(host.calls).toHaveLength(2);
});

test("a send that times out may have gone: it isn't made again, and its files are removed", async () => {
  const { host, r, c } = setup();
  host.answer = () => new Promise((done) => setTimeout(() => done({ ok: true }), 2500));
  const f = await fails(c.write("discord_send", { channelId: CH, content: "once" }, { pace: "upload", ms: 1000, files: [{ name: "a", data: new Uint8Array(0x10).fill(65) }] }));
  expect(f.unsure).toBe(true);
  await Bun.sleep(300);
  expect(host.calls).toHaveLength(1);
  await until(() => r.left().length === 0);
  // it counts: it may have gone
  expect((JSON.parse(readFileSync(paceFile(join(r.dir, "connections"), "discord", ANA.id), "utf8")) as unknown[]).length).toBe(1);
});

test("the session lost while sending: unsure, not made again, and the relay removes the files by itself", async () => {
  const { host, r, c } = setup();
  host.answer = () => new Promise((done) => setTimeout(() => done({ ok: true }), 1500));
  const sending = fails(c.write("discord_send", { channelId: CH }, { pace: "upload", files: [{ name: "a", data: new Uint8Array([65]) }] }));
  await until(() => host.calls.length === 1);
  expect(r.left()).toHaveLength(1);
  r.hosts.stop();
  expect(await sending).toMatchObject({ unsure: true, state: "offline" });
  await until(() => r.left().length === 0);
  expect(host.calls).toHaveLength(1);
});

test("what a killed relay left is removed by the next one", async () => {
  const { r, c } = setup();
  mkdirSync(join(r.tmp, "hub-discord-999999999-abc"));
  mkdirSync(join(r.tmp, "someone-elses"));
  await c.status();
  expect(r.left()).toEqual(["someone-elses"]);
});

test("the MacBook offline: said so, nothing sent, no attempt storm, and back by itself", async () => {
  const { host, r, c } = setup();
  r.offline = true;
  expect(await c.status()).toEqual({ state: "offline", note: "The MacBook is offline" });
  expect(await fails(c.write("discord_send", { channelId: CH, content: "hi" }, { pace: "send" }))).toEqual({ error: "The MacBook is offline", unsure: false, state: "offline" });
  expect(host.routes).toEqual([]);
  expect(JSON.parse(readFileSync(paceFile(join(r.dir, "connections"), "discord", ANA.id), "utf8"))).toEqual([]);
  r.offline = false;
  // still waiting for its next attempt
  expect((await c.status()).state).toBe("offline");
  await Bun.sleep(450);
  expect((await c.status()).state).toBe("ready");
});

test("Discord Host not running, or without its token", async () => {
  const { host, c } = setup();
  host.stop();
  expect((await c.status()).state).toBe("down");
  const no = setup(ANA, true, { tokenFile: ".config/none/token" });
  expect((await no.c.status()).state).toBe("down");
  expect(no.host.routes).toEqual([]);
});

test("the relay refuses what Hub never does, whoever asks", async () => {
  const { host, r, c } = setup();
  const bad = async (tool: string, args: Record<string, unknown>): Promise<void> => {
    expect((await fails(c.write(tool, args, { pace: "change" }))).error).not.toBe("it worked");
  };
  for (const tool of ["discord_screenshot", "discord_open", "discord_view", "discord_notes", "discord_onboarding", "discord_status", "nothing"]) await bad(tool, { channelId: CH });
  await bad("discord_send", { channelId: CH, content: "x", files: ["/etc/passwd"] });
  await bad("discord_send", { channelId: CH, content: "x", savePath: "/tmp/x" });
  await bad("discord_send", { channelId: CH, content: "x", typing: true });
  await bad("discord_dm_open", { userId: ANA.id, _allowNew: true });
  await bad("discord_send", { content: "the open channel" });
  expect(host.calls).toEqual([]);
  expect(r.left()).toEqual([]);
});

test("someone else's account: nothing that moves its page or marks it read, no sign-in picture", async () => {
  const { host, c } = setup(ANA, false);
  expect(c.shared).toBe(true);
  for (const tool of ["discord_dm_open", "discord_ack", "discord_join", "discord_react", "discord_leave", "discord_edit"]) {
    expect(c.can(tool)).toBe(false);
    expect((await fails(c.write(tool, { channelId: CH }, { pace: "change" }))).error).toContain("doesn't use that tool");
  }
  host.user = null;
  await expect(c.signInPicture()).rejects.toThrow("your own account");
  expect(host.calls).toEqual([]);
  await Bun.sleep(1);
  host.user = ANA;
  for (const tool of SHARED) expect(c.can(tool)).toBe(true);
});

test("the sign-in picture: only at the sign-in page, before and after", async () => {
  const { host, c } = setup(null);
  host.answer = () => ({ result: "Captured.", images: [{ data: "AAAA", mimeType: "image/jpeg" }] });
  expect(await c.signInPicture()).toEqual({ data: "AAAA", mime: "image/jpeg" });
  expect(host.calls).toEqual([{ name: "discord_screenshot", args: {}, files: [] }]);
  await expect(c.signInPicture()).rejects.toThrow("Wait a few seconds");
  const signedIn = setup(ANA);
  await expect(signedIn.c.signInPicture()).rejects.toThrow("sign-in page");
  expect(signedIn.host.calls).toEqual([]);
  const mid = setup(null);
  mid.host.answer = host.answer;
  mid.host.afterCall = () => void (mid.host.user = ANA);
  await expect(mid.c.signInPicture()).rejects.toThrow("sign-in page");
});

test("writes go one at a time; a wait for messages holds nothing back and can be stopped", async () => {
  const { host, c } = setup();
  let now = 0;
  let most = 0;
  const stop = new AbortController();
  host.answer = async (name) => {
    if (name === "discord_waitForMessage") return new Promise(() => {});
    most = Math.max(most, ++now);
    await Bun.sleep(60);
    now--;
    return { ok: true };
  };
  const wait = fails(c.read("discord_waitForMessage", { timeoutMs: 120_000 }, { ms: 130_000, signal: stop.signal }));
  await Promise.all(["change", "react", "upload"].map((pace) => c.write("discord_edit", { channelId: CH, messageId: CH, content: "x" }, { pace: pace as "react" })));
  expect(most).toBe(1);
  expect((await c.read("discord_dms", {})).result).toEqual({ ok: true });
  stop.abort();
  expect((await wait).error).toBe("Stopped");
});

test("pacing: one log per real account, saved first, shared, kept when the account is added again", async () => {
  const { r, c } = setup();
  const file = paceFile(join(r.dir, "connections"), "discord", ANA.id);
  await c.write("discord_join", { invite: "x", apply: true }, { pace: "join" });
  // another client of the same account (Hub restarted, the account removed and added): the same count
  await expect(new Pace(file).reserve("join")).rejects.toThrow("spaces out");
  expect(paceFile("d", "discord", "1")).not.toBe(paceFile("d", "discord", "2"));
  const p = new Pace(join(r.dir, "p", "x.json"), () => 1000);
  p.merge([["send", 990], ["send", 990]]);
  p.merge([["send", 990], ["send", 990]]);
  expect(JSON.parse(readFileSync(join(r.dir, "p", "x.json"), "utf8"))).toEqual([["send", 990], ["send", 990]]);
  p.refused("profile");
  await expect(p.reserve("profile")).rejects.toThrow("refused");
});

test("pacing that can't be read or written: nothing goes", async () => {
  const { host, r, c } = setup();
  const file = paceFile(join(r.dir, "connections"), "discord", ANA.id);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, "{not json");
  expect((await fails(c.write("discord_send", { channelId: CH, content: "x" }, { pace: "send" }))).error).toContain("nothing was sent");
  expect(readFileSync(file, "utf8")).toBe("{not json");
  writeFileSync(file, "[]");
  chmodSync(join(file, ".."), 0o500);
  expect((await fails(c.write("discord_send", { channelId: CH, content: "x" }, { pace: "send" }))).error).toContain("nothing was sent");
  chmodSync(join(file, ".."), 0o700);
  expect(host.calls).toEqual([]);
});

test("Discord Host's own pacing isn't a send", async () => {
  const { host, c } = setup();
  host.answer = () => ({ paced: true, note: "Paced: too many. Tell the user instead of retrying." });
  expect(await fails(c.write("discord_send", { channelId: CH, content: "x" }, { pace: "send" }))).toMatchObject({ error: "Paced: too many.", unsure: false });
});

test("discord-hosts.json: only what it lists, and never the refused port", () => {
  const entry = (o: object = {}) => ({ port: 8790, tokenFile: ".config/h/token", user: { id: ANA.id, username: ANA.username }, name: "Ana", owner: { who: "me" }, ...o });
  const file = (...hosts: object[]) => JSON.stringify({ version: 1, machine: "Test-Mac", hosts });
  expect(parseHosts(file(entry())).hosts).toHaveLength(1);
  for (const bad of [{ port: 8795 }, { port: 80 }, { tokenFile: "/etc/passwd" }, { tokenFile: ".config/../x/token" }, { user: { id: "1", username: "a" } }, { owner: null }, { owner: { who: "unknown" } }]) expect(() => parseHosts(file(entry(bad)))).toThrow();
  expect(() => parseHosts(file(entry(), entry()))).toThrow("alike");
  expect(new HostError("x", "offline")).toBeInstanceOf(Error);
});

test("a delete (Persons' Delete message) also goes on someone else's account, only in the direct chat with that person", async () => {
  const TO = "400000000000000004";
  const dm = (channelId: string, ...ids: string[]) => ({ channelId, kind: "dm", recipients: ids.map((id) => ({ id })) });
  for (const mine of [true, false]) {
    const { host, c } = setup(ANA, mine);
    expect(c.can("discord_delete")).toBe(true);
    const del = (to?: string) => c.write("discord_delete", { channelId: CH, messageId: TO }, { pace: "change", ...(to ? { to } : {}) });
    host.dms = [dm(CH, BOB.id)];
    expect(await fails(del(TO))).toEqual({ error: "That chat isn't a direct one with them, so nothing was deleted.", unsure: false, state: null });
    if (!mine) expect((await fails(del())).error).toContain("must be said");
    expect(host.calls).toEqual([]);
    host.dms = [dm(CH, TO)];
    expect(await del(TO)).toEqual({ ok: true });
    expect(host.calls.map((x) => [x.name, x.args.channelId, x.args.messageId])).toEqual([["discord_delete", CH, TO]]);
  }
});

test("a send checks on the MacBook that the channel is the direct chat with that person, then who's signed in", async () => {
  const TO = "400000000000000004";
  const dm = (channelId: string, ...ids: string[]) => ({ channelId, kind: ids.length > 1 ? "group" : "dm", recipients: ids.map((id) => ({ id })) });
  for (const mine of [true, false]) {
    const { host, c } = setup(ANA, mine);
    const send = (to?: string) => c.write("discord_send", { channelId: CH, content: "hi" }, { pace: "react", ...(to ? { to } : {}) });
    for (const dms of [[], [dm(CH, BOB.id)], [dm(CH, TO, BOB.id)], [{ ...dm(CH, TO), kind: "group" }], [dm("300000000000000009", TO)]]) {
      host.dms = dms;
      expect(await fails(send(TO))).toEqual({ error: "That chat isn't a direct one with them, so nothing was sent.", unsure: false, state: null });
    }
    expect((await fails(send("not an id"))).unsure).toBe(false);
    // on someone else's account, who it goes to must always be said
    if (!mine) expect((await fails(send())).error).toContain("must be said");
    expect(host.calls).toEqual([]);
    host.dms = [dm(CH, TO)];
    host.routes.length = 0;
    expect(await send(TO)).toEqual({ ok: true });
    // Hub's own look, the relay's, the DMs, who's signed in again, and only then the send
    expect(host.routes).toEqual(["GET /status", "GET /status", "POST /call", "GET /status", "POST /call"]);
    expect(host.calls.map((x) => [x.name, x.args.channelId])).toEqual([["discord_send", CH]]);
  }
});

test("the list that names the recipient can't be read, or the account changes meanwhile: nothing is sent, and that's sure", async () => {
  const TO = "400000000000000004";
  const { host, c } = setup();
  host.answer = (name) => {
    if (name === "discord_dms") throw new Error("not now");
    return { ok: true };
  };
  expect((await fails(c.write("discord_send", { channelId: CH, content: "x" }, { pace: "react", to: TO }))).unsure).toBe(false);
  host.answer = (name) => {
    if (name === "discord_dms") host.user = BOB;
    return { dms: [{ channelId: CH, kind: "dm", recipients: [{ id: TO }] }] };
  };
  expect(await fails(c.write("discord_send", { channelId: CH, content: "x" }, { pace: "react", to: TO }))).toMatchObject({ unsure: false, state: "wrong" });
  expect(host.calls.map((x) => x.name)).toEqual(["discord_dms", "discord_dms"]);
});

test("a pending instance (nobody pinned): its status, picture and window only; every tool refused, there and here", async () => {
  const cat = new FakeHost(null);
  const ana = new FakeHost(ANA);
  const r = rig([{ host: ana, user: ANA, mine: true }]);
  up.push(cat, ana, { stop: () => r.hosts.stop() });
  mkdirSync(join(r.home, ".config/discord-host-cat"), { recursive: true });
  writeFileSync(join(r.home, ".config/discord-host-cat/token"), `${TOKEN}\n`);
  registerHosts(r.registry, { machine: "Test-Mac", hosts: [{ port: ana.port, tokenFile: ".config/host-0/token", user: { id: ANA.id, username: ANA.username }, name: "Ana", owner: { who: "me" } }], pending: [{ port: cat.port, tokenFile: ".config/discord-host-cat/token", made: "cat", owner: { who: "me" } }] });
  const acc = r.registry.data.runtimes.find((x) => x.secret === ".config/discord-host-cat/token")!.account;
  expect(r.registry.account(acc)).toMatchObject({ identity: null, owner: { who: "me" }, label: "Cat" });
  // no client for tools: only its sign-in
  expect(r.hosts.client(acc)).toBeNull();
  const s = r.hosts.signIn(acc)!;
  expect(await s.look()).toEqual({ state: "login", note: "Sign in on the MacBook", captcha: false, user: null });
  await s.show();
  await s.hide();
  expect(cat.routes.filter((x) => x !== "GET /status")).toEqual(["POST /show", "POST /hide"]);
  // the relay refuses a tool on it whatever asks
  const ch = (r.hosts as unknown as { channels: Map<string, { request(m: object, o: object): Promise<unknown> }> }).channels.get("Test-Mac")!;
  const rt = r.registry.runtimes(acc)[0]!.id;
  const refused = await ch.request({ op: "call", host: rt, tool: "discord_dms", args: {} }, { ms: 5000 }).then(() => "called", (e: unknown) => hostFailure(e).error);
  expect(refused).toBe("Sign in on the MacBook");
  expect(cat.calls).toEqual([]);
  // signed in there: who it is is said, nothing pinned by the look itself
  cat.user = BOB;
  expect((await s.look()).user).toEqual({ id: BOB.id, username: BOB.username });
  expect(r.registry.account(acc)!.identity).toBeNull();
  expect(ana.routes.filter((x) => x !== "GET /status")).toEqual([]);
});

test("someone else's instance: no window, no picture, no sign-in from Hub", async () => {
  const bob = new FakeHost(BOB);
  const r = rig([{ host: bob, user: BOB, mine: false }]);
  up.push(bob, { stop: () => r.hosts.stop() });
  expect(r.hosts.signIn(r.account(BOB.id))).toBeNull();
  const ch = (r.hosts as unknown as { channels: Map<string, unknown> }).channels;
  // (a client of its own, for what SHARED allows, starts the relay; asking it for the window is refused there too)
  const c = r.hosts.client(r.account(BOB.id))!;
  await c.status();
  const relay = ch.get("Test-Mac") as { request(m: object, o: object): Promise<unknown> };
  const rt = r.registry.runtimes(r.account(BOB.id))[0]!.id;
  for (const op of ["show", "hide", "picture"]) expect(await relay.request({ op, host: rt }, { ms: 5000 }).then(() => "done", (e: unknown) => hostFailure(e).error)).not.toBe("done");
  expect(bob.routes.filter((x) => x !== "GET /status")).toEqual([]);
});

test("discord-hosts.json: pending ones beside the hosts (an older Hub reads only those), written whole at 0600, pinned once", async () => {
  const { mkdtempSync, statSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { addPending, dropPending, pinPending, readHosts, writeHosts } = await import("../src/index.ts");
  const dir = mkdtempSync(join(tmpdir(), "hub-hosts-"));
  writeHosts(dir, { machine: "Test-Mac", hosts: [{ port: 9001, tokenFile: ".config/a/token", user: { id: ANA.id, username: ANA.username }, name: "Ana", owner: { who: "me" } }], pending: [] });
  const before = JSON.parse(readFileSync(join(dir, "discord-hosts.json"), "utf8")) as { hosts: unknown };
  addPending(dir, { port: 8800, tokenFile: ".config/discord-host-cat/token", made: "cat", owner: { who: "me" } });
  expect(statSync(join(dir, "discord-hosts.json")).mode & 0o777).toBe(0o600);
  const raw = JSON.parse(readFileSync(join(dir, "discord-hosts.json"), "utf8")) as { hosts: unknown; pending: unknown[] };
  expect(raw.hosts).toEqual(before.hosts);
  expect(raw.pending).toHaveLength(1);
  // clashes: its name, port or folder again
  expect(() => addPending(dir, { port: 8800, tokenFile: ".config/discord-host-dan/token", made: "dan", owner: { who: "me" } })).toThrow("taken");
  expect(() => addPending(dir, { port: 8801, tokenFile: ".config/discord-host-cat/token", made: "cat", owner: { who: "me" } })).toThrow("already");
  expect(() => addPending(dir, { port: 8795, tokenFile: ".config/discord-host-eve/token", made: "eve", owner: { who: "me" } })).toThrow();
  // a user already listed isn't pinned twice
  expect(() => pinPending(dir, ".config/discord-host-cat/token", { id: ANA.id, username: ANA.username })).toThrow("in Hub already");
  pinPending(dir, ".config/discord-host-cat/token", { id: BOB.id, username: BOB.username });
  const f = readHosts(dir)!;
  expect(f.pending).toEqual([]);
  expect(f.hosts.at(-1)).toEqual({ port: 8800, tokenFile: ".config/discord-host-cat/token", user: { id: BOB.id, username: BOB.username }, name: "Cat", owner: { who: "me" }, made: "cat" });
  // a host with a user is never dropped as pending
  dropPending(dir, ".config/discord-host-cat/token");
  expect(readHosts(dir)!.hosts).toHaveLength(2);
  expect(() => parseHosts(JSON.stringify({ version: 1, machine: "M", hosts: [], pending: [{ port: 8800, tokenFile: ".config/x/token", made: "xx", owner: { who: "person", name: "P" } }] }))).toThrow("owner");
});
