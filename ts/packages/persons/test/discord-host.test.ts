// Persons' Discord through the real service and the real relay, on a made-up Discord Host. Every id is invented.
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DiscordHosts, relayCommand } from "@harbor/connections";
import { ANA, BOB, FakeHost, TOKEN } from "../../connections/test/fakehost.ts";
import { createDiscord, UNSURE } from "../src/conn/discord.ts";
import { SENT_LOOKUP } from "../src/conn/discord-inbox.ts";
import { PersonsRoutes, type Call } from "../src/routes.ts";
import { PersonsService } from "../src/service.ts";
import type { Person } from "../src/model/types.ts";

const P = { id: "500000000000000005", username: "pat.test", name: "Pat" };
const Q = { id: "600000000000000006", username: "quinn.test", name: "Quinn" };
const CP = "510000000000000005";
const CQ = "610000000000000006";
let n = 0n;
const nextId = (): string => ((((BigInt(Date.now()) - 1420070400000n) << 22n) + ++n)).toString();
type Msg = { id: string; content: string; author: typeof P; timestamp: string; attachments?: unknown[]; replyTo?: unknown; edited?: string };

/** Discord behind a host: DMs, messages, sends, and the event a wait answers with. */
class World {
  chats = new Map<string, { who: typeof P; messages: Msg[] }>([[CP, { who: P, messages: [] }], [CQ, { who: Q, messages: [] }]]);
  unread = new Map<string, string>();
  listed = [CP, CQ];
  waits: ((m: unknown) => void)[] = [];
  typers: ((m: unknown) => void)[] = [];
  /** Presence waits: each with what it was given. */
  watchers: { known: Record<string, string | null>; answer: (m: unknown) => void }[] = [];
  presences: Record<string, string | null> = {};
  onSend: ((m: Msg, cid: string) => unknown) | null = null;
  /** Discord Host from 2026-12-12 says the message a send made. */
  saysSent = false;
  constructor(readonly host: FakeHost, readonly me: typeof ANA) {
    host.answer = (name, a) => this.answer(name, a);
  }
  add(cid: string, author: typeof P, content: string, more: Partial<Msg> = {}): Msg {
    const m = { id: nextId(), content, author, timestamp: new Date().toISOString(), ...more };
    this.chats.get(cid)!.messages.push(m);
    for (const w of this.waits.splice(0)) w({ matches: [{ id: m.id, channelId: cid, guildId: null, author }] });
    return m;
  }
  /** Someone starts (or stops) typing in a chat: what a typing wait answers with. */
  type(cid: string, who: { id: string }, typing = true): void {
    for (const w of this.typers.splice(0)) w({ timedOut: false, events: [{ channelId: cid, guildId: null, userId: who.id, typing, at: Date.now() }] });
  }
  /** Someone's status changes in Discord: a presence wait that has it otherwise answers with it. */
  presence(who: { id: string }, status: string | null): void {
    this.presences[who.id] = status;
    for (const w of this.watchers.splice(0)) this.watch(w.known, w.answer);
  }
  private watch(known: Record<string, string | null>, answer: (m: unknown) => void): boolean {
    const differ: Record<string, string | null> = {};
    for (const id of Object.keys(known)) if ((this.presences[id] ?? null) !== known[id]) differ[id] = this.presences[id] ?? null;
    if (Object.keys(differ).length) answer({ timedOut: false, presences: differ });
    else this.watchers.push({ known, answer });
    return true;
  }
  private answer(name: string, a: Record<string, unknown>): unknown {
    const chat = this.chats.get(String(a.channelId));
    switch (name) {
      case "discord_dms":
        return { dms: this.listed.slice(0, a.limit as number).map((id) => ({ channelId: id, kind: "dm", name: "x", recipients: [this.chats.get(id)!.who], lastMessageId: this.chats.get(id)!.messages.at(-1)?.id ?? null })) };
      case "discord_unread":
        return { channels: [...this.unread].map(([channelId, lastReadMessageId]) => ({ channelId, lastReadMessageId, lastMessageId: this.chats.get(channelId)!.messages.at(-1)!.id })) };
      case "discord_history": {
        let l = chat!.messages;
        if (a.after) l = l.filter((m) => BigInt(m.id) > BigInt(a.after as string));
        if (a.before) l = l.filter((m) => BigInt(m.id) < BigInt(a.before as string));
        return { channel: { id: a.channelId }, messages: a.around ? l : l.slice(-(a.limit as number)) };
      }
      case "discord_send": {
        if (this.onSend) return this.onSend({ id: nextId(), content: String(a.content ?? ""), author: this.me, timestamp: new Date().toISOString() }, String(a.channelId));
        const made = this.add(String(a.channelId), this.me, String(a.content ?? ""), Array.isArray(a.files) ? { attachments: a.files.map((_, i) => ({ name: "f", url: `https://cdn.discordapp.com/attachments/1/${i}/f` })) } : {});
        return this.saysSent ? { ok: true, message: { ...made, channelId: a.channelId } } : { ok: true };
      }
      case "discord_delete": {
        const i = chat?.messages.findIndex((m) => m.id === a.messageId) ?? -1;
        if (i < 0 || chat!.messages[i]!.author.id !== this.me.id) throw new Error("Cannot delete that message");
        chat!.messages.splice(i, 1);
        return { ok: true, channelId: a.channelId, messageId: a.messageId };
      }
      case "discord_waitForMessage":
        return new Promise((r) => this.waits.push(r));
      case "discord_waitForTyping":
        return new Promise((r) => this.typers.push(r));
      case "discord_waitForPresence":
        return new Promise((r) => this.watch(a.known as Record<string, string | null>, r));
      case "discord_member":
        return { id: a.userId, username: "pat.test", globalName: "Pat", avatarUrl: `https://cdn.discordapp.com/avatars/${String(a.userId)}/abc123.png?size=256` };
      case "discord_find_user":
        return { matches: [P, Q].filter((u) => u.username === a.query).map((u) => ({ id: u.id, username: u.username, globalName: u.name })) };
      case "discord_dm_open":
        this.listed.push(CQ);
        return { channelId: CQ, recipients: [{ id: Q.id }], created: true };
      default:
        return { ok: true };
    }
  }
  count(name: string): number {
    return this.host.calls.filter((c) => c.name === name).length;
  }
}

interface Rig {
  s: PersonsService;
  routes: PersonsRoutes;
  ana: World;
  bob: World;
  dir: string;
  online: boolean;
  id(who: typeof ANA): string;
  call(method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }>;
  person(p: typeof P, at?: Partial<Person>): Person;
}
let stops: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const s of stops.reverse()) await s();
  stops = [];
});

async function rig(o: { pollMs?: number; people?: (typeof P)[]; before?: (r: { ana: World; bob: World }) => void } = {}): Promise<Rig> {
  const root = mkdtempSync(join(tmpdir(), "hub-discord-host-"));
  const dir = join(root, "persons");
  const conns = join(root, "connections");
  const home = join(root, "home");
  const tmp = join(root, "tmp");
  for (const d of [dir, conns, tmp, join(home, ".config/a"), join(home, ".config/b")]) mkdirSync(d, { recursive: true });
  for (const x of ["a", "b"]) writeFileSync(join(home, `.config/${x}/token`), TOKEN);
  const ana = new World(new FakeHost(ANA), ANA);
  const bob = new World(new FakeHost(BOB), BOB);
  o.before?.({ ana, bob });
  writeFileSync(
    join(conns, "discord-hosts.json"),
    JSON.stringify({
      version: 1,
      machine: "Test-Mac",
      hosts: [
        { port: ana.host.port, tokenFile: ".config/a/token", user: { id: ANA.id, username: ANA.username }, name: "Ana", owner: { who: "me" } },
        { port: bob.host.port, tokenFile: ".config/b/token", user: { id: BOB.id, username: BOB.username }, name: "Bob", owner: { who: "person", name: "Bob" } },
      ],
    }),
  );
  const at = new Date().toISOString();
  const person = (p: typeof P, more: Partial<Person> = {}): Person => ({ id: `p_${p.username.split(".")[0]}`, name: p.name, discordId: p.id, storeIds: [], listIds: ["neobux"], createdAt: at, updatedAt: at, ...more });
  writeFileSync(join(dir, "data.json"), JSON.stringify({ version: 8, people: (o.people ?? [P]).map((p) => person(p)), stores: [], lists: [{ id: "neobux", name: "Neobux", accountId: "gmail" }, { id: "spokpay", name: "SpokPay", accountId: "spokpay" }], readSince: at, updatedAt: at }));
  const r = { online: true } as Rig;
  const s = new PersonsService({
    dir,
    connections: conns,
    factories: { discord: (ctx) => createDiscord(ctx, { pollMs: o.pollMs ?? 600_000, retryMs: 40 }) },
    discord: (registry) =>
      new DiscordHosts({ dir: conns, registry, installDir: "", channel: { commands: () => (r.online ? [["env", `HOME=${home}`, `TMPDIR=${tmp}`, "sh", "-c", relayCommand()]] : [["false"]]), backoffMs: 50, maxBackoffMs: 100 } }),
  });
  await s.start();
  stops.push(() => ana.host.stop(), () => bob.host.stop(), () => s.stop());
  const routes = new PersonsRoutes(s);
  Object.assign(r, {
    s, routes, ana, bob, dir, person,
    id: (who: typeof ANA) => s.registry.byIdentity("discord", who.id)!.id,
    call: async (method: string, path: string, body?: unknown) => {
      const [p, query] = path.split("?");
      return (await routes.route({ method, path: ["v1", "persons", ...p!.split("/")], query: [...new URLSearchParams(query ?? "")], body } as unknown as Call)) as { status: number; body: Record<string, unknown> };
    },
  });
  return r;
}
const until = async (ok: () => boolean | undefined, what = "it"): Promise<void> => {
  for (let i = 0; i < 160 && !ok(); i++) await Bun.sleep(25);
  if (!ok()) throw new Error(`${what} didn't happen`);
};
const connected = (r: Rig, who: typeof ANA) => () => r.s.views().find((v) => v.account === r.id(who))?.connected;
const texts = (r: Rig, who: typeof ANA, p: typeof P): string[] => (r.s.views().find((v) => v.account === r.id(who))?.convos[p.id]?.messages ?? []).map((m) => m.content);

test("picker: the accounts and how they are; choosing one needs no sign-in; a change and a removal touch that section alone", async () => {
  const r = await rig();
  expect(r.s.metas.filter((m) => m.kind === "discord")).toEqual([]);
  const list = async (section: string) => (await r.call("GET", `accounts?section=${section}&kind=discord`)).body.accounts as { id: string; label: string; ready: boolean; used: boolean; owner: string; canSignIn: boolean }[];
  expect((await list("neobux")).map((a) => [a.label, a.ready, a.used, a.owner])).toEqual([["Ana · @ana.test", true, false, "me"], ["Bob · @bob.test", true, false, "Bob"]]);
  for (const section of ["neobux", "stores"]) expect((await r.call("POST", "accounts/use", { section, account: r.id(ANA) })).body).toEqual({ ok: true });
  expect(r.s.metas.filter((m) => m.kind === "discord")).toHaveLength(1);
  await until(connected(r, ANA));
  expect((await list("neobux")).map((a) => a.used)).toEqual([true, false]);
  // Stores changes to Bob's: Creators stays on Ana's
  expect((await r.call("POST", "accounts/use", { section: "stores", account: r.id(BOB), instead: r.id(ANA) })).body).toEqual({ ok: true });
  expect(r.s.metas.filter((m) => m.kind === "discord").map((m) => [m.section, m.also])).toEqual([["neobux", undefined], ["stores", undefined]]);
  expect((await r.call("POST", "accounts/unuse", { section: "neobux", account: r.id(ANA) })).body).toEqual({ ok: true });
  expect((await list("neobux")).map((a) => [a.ready, a.used])).toEqual([[true, false], [true, false]]);
  // only status and tool calls: nobody was signed in or out, and no window was touched
  for (const w of [r.ana, r.bob]) expect(new Set(w.host.routes)).toEqual(new Set(["GET /status", ...(w.host.calls.length ? ["POST /call"] : [])]));
  expect(r.s.registry.data.ai).toEqual([]);
});

test("one listener and one poll per account, however many sections use it", async () => {
  const r = await rig({ before: ({ ana }) => ana.add(CP, P, "hi") });
  for (const section of ["spokpay", "stores", "personal", "neobux"] as const) await r.s.addUse(section, r.id(ANA));
  await until(() => texts(r, ANA, P).includes("hi") && r.ana.waits.length > 0, "the first read");
  await Bun.sleep(500);
  expect([r.ana.waits.length, r.ana.count("discord_dms"), r.ana.count("discord_unread"), r.ana.count("discord_history")]).toEqual([1, 1, 1, 1]);
  expect(r.ana.host.calls.find((c) => c.name === "discord_unread")!.args).toEqual({ countTop: 0 });
  expect(r.ana.host.calls.find((c) => c.name === "discord_waitForMessage")!.args).toEqual({ includeSelf: true, dmsOnly: true, maxMatches: 1, timeoutMs: 120_000 });
  // taken off one section, it keeps going; off the last one, its listener ends
  await r.s.removeUse("stores", r.id(ANA));
  expect(connected(r, ANA)()).toBe(true);
  for (const section of ["spokpay", "personal", "neobux"] as const) await r.s.removeUse(section, r.id(ANA));
  expect(r.s.metas.filter((m) => m.kind === "discord")).toEqual([]);
  // its chats are still there when it's chosen again
  expect(JSON.parse(readFileSync(join(r.dir, `discord-cache-${r.s.registry.runtimes(r.id(ANA))[0]!.id}.json`), "utf8")).conversations[P.id].messages).toHaveLength(1);
  r.ana.host.user = null;
  await r.s.addUse("stores", r.id(ANA));
  await until(() => texts(r, ANA, P).includes("hi"), "the cache");
});

test("a person's Discord status shows on their row and chat and follows Discord; what Discord doesn't know shows nothing", async () => {
  const r = await rig();
  r.bob.presences[P.id] = "online";
  await r.s.addUse("neobux", r.id(BOB));
  const pat = () => r.s.rowInfo(r.s.data!.people.find((p) => p.id === "p_pat")!, "neobux");
  await until(() => pat().presence === "online", "online from the first answer");
  expect(pat().status).toEqual({ dot: "online", text: "Online", tone: "online" });
  expect((await r.call("GET", "chat/p_pat?section=neobux")).body.person).toMatchObject({ presence: "online" });
  await until(() => r.bob.watchers.length > 0, "waiting");
  // only tracked people are asked about, never the account itself
  expect(Object.keys(r.bob.watchers[0]!.known)).toEqual([P.id]);
  r.bob.presence(P, "dnd");
  await until(() => pat().presence === "dnd", "do not disturb");
  r.bob.presence(P, null);
  await until(() => pat().presence === undefined, "not known any more");
  expect(pat().status).toBeUndefined();
});

test("someone typing in a DM shows in their row and chat until their message comes; the account's own and strangers' don't", async () => {
  const r = await rig();
  await r.s.addUse("neobux", r.id(BOB));
  const id = r.s.metas.find((m) => m.kind === "discord")!.id;
  const typing = (): string | undefined => r.s.view(id)?.typing[P.id]?.kind;
  await until(() => r.bob.typers.length > 0 && r.bob.count("discord_history") > 0, "the typing wait");
  expect(r.bob.host.calls.find((c) => c.name === "discord_waitForTyping")!.args).toEqual({ dmsOnly: true, timeoutMs: 120_000 });
  r.bob.type(CQ, Q);
  await until(() => r.bob.typers.length > 0, "waiting again");
  r.bob.type(CP, BOB);
  await until(() => r.bob.typers.length > 0, "waiting again");
  expect(Object.keys(r.s.view(id)!.typing)).toEqual([]);
  r.bob.type(CP, P);
  await until(() => typing() === "typing", "typing shown");
  expect((await r.call("GET", "chat/p_pat?section=neobux")).body.typing).toBe("typing");
  expect(r.s.rowInfo(r.s.data!.people.find((p) => p.id === "p_pat")!, "neobux").typing).toBe("typing");
  // a stop ends it; a start again, then their message ends it too
  await until(() => r.bob.typers.length > 0, "waiting again");
  r.bob.type(CP, P, false);
  await until(() => typing() === undefined, "stopped");
  await until(() => r.bob.typers.length > 0, "waiting again");
  r.bob.type(CP, P);
  await until(() => typing() === "typing", "typing again");
  r.bob.add(CP, P, "done typing");
  await until(() => texts(r, BOB, P).includes("done typing"), "the message");
  expect(typing()).toBeUndefined();
});

test("a change made in the registry by another part of Hub is followed, and an account taken off the list stops", async () => {
  const r = await rig();
  r.s.registry.addUse({ type: "persons", id: "neobux" }, r.id(ANA));
  await until(connected(r, ANA));
  const id = r.s.registry.runtimes(r.id(ANA))[0]!.id;
  // off and on again at once: one connection, running
  r.s.registry.removeUse({ type: "persons", id: "neobux" }, r.id(ANA));
  r.s.registry.addUse({ type: "persons", id: "stores" }, r.id(ANA));
  await until(() => r.s.view(id)?.section === "stores" && connected(r, ANA)(), "following");
  r.s.registry.removeAccount(r.id(ANA));
  await until(() => !r.s.view(id), "stopping");
  expect((await r.call("GET", "accounts?section=stores&kind=discord")).body.accounts).toMatchObject([{ label: "Bob · @bob.test" }]);
  expect((await r.s.send("p_pat", id, "x")).ok).toBe(false);
  expect(r.ana.count("discord_send")).toBe(0);
});

test("a new message is heard and read; people who aren't in Persons aren't; nothing is marked read by opening a shared account's chat", async () => {
  const r = await rig();
  await r.s.addUse("neobux", r.id(BOB));
  await until(() => r.bob.waits.length > 0 && r.bob.count("discord_history") > 0, "the first poll");
  await Bun.sleep(100);
  r.bob.add(CP, P, "heard");
  await until(() => texts(r, BOB, P).includes("heard"), "hearing");
  await until(() => r.bob.waits.length > 0, "listening again");
  const reads = r.bob.count("discord_history");
  r.bob.add(CQ, Q, "someone else");
  await Bun.sleep(700);
  expect(r.bob.count("discord_history")).toBe(reads);
  await r.call("GET", `chat/p_pat?section=neobux`);
  r.s.markSeen("p_pat", r.s.metas.find((m) => m.kind === "discord")!.id);
  await Bun.sleep(300);
  expect(r.bob.host.calls.map((c) => c.name).filter((x) => !["discord_dms", "discord_unread", "discord_history", "discord_member", "discord_waitForMessage", "discord_waitForTyping", "discord_waitForPresence"].includes(x))).toEqual([]);
  // history on open reads nothing that's already here
  const before = r.bob.count("discord_history");
  await r.s.loadHistory(r.s.metas.find((m) => m.kind === "discord")!.id, P.id);
  expect(r.bob.count("discord_history")).toBe(before);
});

test("a send: checked, sent once, found, and said which account it's from", async () => {
  const r = await rig({ before: ({ ana }) => ana.add(CP, P, "hi") });
  await r.s.addUse("neobux", r.id(ANA));
  await until(() => texts(r, ANA, P).includes("hi"), "the first read");
  const chat = (await r.call("GET", "chat/p_pat?section=neobux")).body as { from: string; account: { id: string } };
  expect(chat.from).toBe("Discord · Ana · @ana.test");
  const res = await r.s.send("p_pat", chat.account.id.split(":")[0]!, "hello $(id)", { files: [{ name: "a.txt", type: "text/plain", data: new TextEncoder().encode("x") }] });
  expect(res).toMatchObject({ ok: true, message: { content: "hello $(id)", fromMe: true } });
  expect(r.ana.count("discord_send")).toBe(1);
  expect(texts(r, ANA, P)).toEqual(["hi", "hello $(id)"]);
  expect(r.s.views().find((v) => v.kind === "discord")!.outgoing).toEqual({});
});

test("a send to a Discord Host that says the message it made reads no history for it", async () => {
  const r = await rig({ before: ({ ana }) => ana.add(CP, P, "hi") });
  await r.s.addUse("neobux", r.id(ANA));
  await until(() => texts(r, ANA, P).includes("hi"), "the first read");
  r.ana.saysSent = true;
  const id = r.s.metas.find((m) => m.kind === "discord")!.id;
  // the read a send makes for its message (the listener reads apart)
  const lookups = (): number => r.ana.host.calls.filter((c) => c.name === "discord_history" && c.args.limit === SENT_LOOKUP).length;
  const res = await r.s.send("p_pat", id, "said back");
  const made = r.ana.chats.get(CP)!.messages.at(-1)!;
  expect(res).toMatchObject({ ok: true, message: { id: made.id, content: "said back", fromMe: true, channelId: CP } });
  expect(lookups()).toBe(0);
  expect(texts(r, ANA, P)).toEqual(["hi", "said back"]);
  // a message it says is in another chat isn't taken: the newest are read for it
  r.ana.onSend = (m, cid) => ({ ok: true, message: { ...r.ana.add(cid, ANA, m.content), channelId: CQ } });
  const res2 = await r.s.send("p_pat", id, "read back");
  expect(res2).toMatchObject({ ok: true, message: { id: r.ana.chats.get(CP)!.messages.at(-1)!.id, content: "read back" } });
  expect(lookups()).toBe(1);
});

test("Delete message: your own, on either account (the other person's too), in the DM with them; theirs has none", async () => {
  for (const who of [ANA, BOB]) {
    const r = await rig({ before: (w) => {
      const world = who === ANA ? w.ana : w.bob;
      world.add(CP, P, "theirs");
      world.add(CP, who, "mine");
    } });
    const world = who === ANA ? r.ana : r.bob;
    await r.s.addUse("neobux", r.id(who));
    await until(() => texts(r, who, P).length === 2, "the first read");
    const chat = (await r.call("GET", "chat/p_pat?section=neobux")).body as { messages: { id: string; text: string; del: string | null }[] };
    expect(chat.messages.map((m) => [m.text, m.del])).toEqual([["theirs", null], ["mine", "everyone"]]);
    const [theirs, mine] = chat.messages;
    expect((await r.call("POST", "chat/p_pat/delete", { section: "neobux", messageId: theirs!.id })).body).toEqual({ ok: false, error: "This message can't be deleted here" });
    expect((await r.call("POST", "chat/p_pat/delete", { section: "neobux", messageId: "123" })).body).toMatchObject({ ok: false });
    expect(world.count("discord_delete")).toBe(0);
    expect((await r.call("POST", "chat/p_pat/delete", { section: "neobux", messageId: mine!.id })).body).toEqual({ ok: true });
    expect(world.count("discord_delete")).toBe(1);
    expect(texts(r, who, P)).toEqual(["theirs"]);
    expect(((await r.call("GET", "chat/p_pat?section=neobux")).body as { messages: unknown[] }).messages).toHaveLength(1);
  }
});

test("a message that may have gone isn't sent again, and leaves the list when it shows up", async () => {
  const r = await rig({ before: ({ ana }) => ana.add(CP, ANA, "same words") });
  await r.s.addUse("neobux", r.id(ANA));
  await until(() => texts(r, ANA, P).length === 1, "the first read");
  const id = r.s.metas.find((m) => m.kind === "discord")!.id;
  const sent: string[] = [];
  r.s.onSent((e) => sent.push(e.peer));
  let late: Msg | null = null;
  r.ana.onSend = (m) => ((late = m), { ok: true }); // the page took it, but it isn't in the chat
  const res = await r.s.send("p_pat", id, "same words");
  expect(res).toEqual({ ok: false, unsure: true, error: `It isn't in the chat. ${UNSURE}` });
  expect([r.ana.count("discord_send"), sent]).toEqual([1, []]);
  expect(r.s.view(id)!.outgoing[P.id]).toHaveLength(1);
  await until(() => r.ana.waits.length > 0, "listening");
  r.ana.add(CP, ANA, late!["content"]);
  await until(() => !r.s.view(id)!.outgoing[P.id], "its leaving");
  expect([r.ana.count("discord_send"), sent]).toEqual([1, [P.id]]);
});

test("the MacBook offline: the chats stay readable, a send says why, and nothing else is tried", async () => {
  const r = await rig({ pollMs: 150, before: ({ ana }) => ana.add(CP, P, "kept") });
  await r.s.addUse("neobux", r.id(ANA));
  await until(() => texts(r, ANA, P).includes("kept"), "the first read");
  const id = r.s.metas.find((m) => m.kind === "discord")!.id;
  await r.s.stop();
  r.online = false;
  const calls = r.ana.host.routes.length;
  const s = new PersonsService({ dir: r.dir, connections: join(r.dir, "../connections"), factories: { discord: (ctx) => createDiscord(ctx, { pollMs: 100, retryMs: 30 }) }, discord: (registry) => new DiscordHosts({ dir: join(r.dir, "../connections"), registry, installDir: "", channel: { commands: () => [["false"]], backoffMs: 20 } }) });
  stops.push(() => s.stop());
  await s.start();
  await until(() => s.view(id)?.state.error === "The MacBook is offline", "offline");
  expect(s.view(id)!.connected).toBe(false);
  expect(s.view(id)!.convos[P.id]!.messages.map((m) => m.content)).toEqual(["kept"]);
  expect(await s.send("p_pat", id, "hi")).toEqual({ ok: false, error: "The MacBook is offline" });
  expect([r.ana.host.routes.length, r.bob.host.routes.length]).toEqual([calls, 0]);
});

test("no fallback: the wrong account, a section without one, or one taken off is an error, never another account", async () => {
  const r = await rig({ pollMs: 150, people: [P, Q] });
  await r.s.addUse("neobux", r.id(ANA));
  await r.s.addUse("spokpay", r.id(BOB));
  await until(connected(r, ANA));
  await until(connected(r, BOB));
  const ana = r.s.registry.runtimes(r.id(ANA))[0]!.id;
  // Ana's instance is signed in as someone else
  r.ana.host.user = BOB;
  expect((await r.s.send("p_pat", ana, "x")).error).toContain("another account");
  await until(() => r.s.view(ana)?.state.host === "wrong", "the mismatch");
  expect((await r.call("GET", "lookup?section=neobux&kind=discord&q=pat.test")).body.error).toContain("another account");
  expect((await r.call("GET", "lookup?section=stores&kind=discord&q=pat.test")).body.error).toContain("No Discord account is used here");
  expect((await r.call("GET", "lookup?kind=discord&q=pat.test")).body.error).toContain("Open a section");
  await expect(r.s.addContact("discord", "quinn.test", "", false, { section: "neobux" })).rejects.toThrow("isn't connected");
  // a chat that names an account taken off isn't sent on another one
  await r.s.addUse("neobux", r.id(BOB), { instead: r.id(ANA) });
  expect(await r.call("POST", "chat/p_pat/send", { section: "neobux", account: `${ana}:${P.id}`, text: "x" })).toMatchObject({ status: 404 });
  expect((await r.s.send("p_pat", ana, "x")).ok).toBe(false);
  // a section with no account doesn't borrow another section's
  expect(r.s.chatChoices(r.s.person("p_pat")!, "stores")).toEqual({ choices: [], current: undefined });
  expect([r.ana.count("discord_send"), r.bob.count("discord_send")]).toEqual([0, 0]);
});

test("someone not in the DM list: a shared account opens no DM; the user's own does, on their send alone", async () => {
  const r = await rig({ people: [Q], before: ({ ana, bob }) => ((ana.listed = [CP]), (bob.listed = [CP])) });
  await r.s.addUse("neobux", r.id(BOB));
  await r.s.addUse("stores", r.id(ANA));
  await until(connected(r, ANA));
  await until(connected(r, BOB));
  const of = (who: typeof ANA) => r.s.registry.runtimes(r.id(who))[0]!.id;
  expect((await r.s.send("p_quinn", of(BOB), "x")).error).toContain("no open DM");
  expect([r.bob.count("discord_dm_open"), r.bob.count("discord_send")]).toEqual([0, 0]);
  await r.s.loadHistory(of(ANA), Q.id);
  expect(r.ana.count("discord_dm_open")).toBe(0);
  expect((await r.s.send("p_quinn", of(ANA), "x")).ok).toBe(true);
  expect([r.ana.count("discord_dm_open"), r.ana.count("discord_send")]).toEqual([1, 1]);
});

test("a username being saved: Discord Host's local find_user once when not known yet, nothing sent; Add friend only says where their profile is", async () => {
  const r = await rig({ people: [P] });
  await r.s.addUse("neobux", r.id(ANA));
  await until(connected(r, ANA));
  await until(() => r.ana.waits.length > 0 && r.s.knownDiscord({ ...r.person(Q), discordUsername: "quinn.test" }) !== null, "the list");
  const before = r.ana.host.calls.length;
  // known from the account's own DM list: matched at once
  const known = await r.call("POST", "people", { discordUsername: "quinn.test", listIds: ["neobux"] });
  expect((known.body.person as Person).discordId).toBe(Q.id);
  const unknown = await r.call("POST", "people", { discordUsername: "nobody.test", listIds: ["neobux"] });
  expect((unknown.body.person as Person).discordId).toBe("");
  const friend = await r.call("POST", "chat/p_pat/friend", { section: "neobux" });
  expect(friend.body.open).toBe(`/users/${P.id}`);
  // saved again: the miss isn't asked again
  await r.call("PATCH", `person/${(unknown.body.person as Person).id}`, { discordUsername: "@Nobody.test" });
  expect(r.ana.host.calls.slice(before).map((c) => c.name).filter((x) => !["discord_dms", "discord_unread", "discord_history", "discord_member", "discord_waitForMessage", "discord_waitForTyping"].includes(x))).toEqual(["discord_find_user"]);
  expect(r.ana.host.calls.slice(before).find((c) => c.name === "discord_find_user")?.args).toMatchObject({ query: "nobody.test" });
});

test("Discord can't be signed in to or out of; the old direct sign-in is gone", async () => {
  const r = await rig();
  await r.s.addUse("neobux", r.id(ANA));
  await until(connected(r, ANA));
  const id = r.s.metas.find((m) => m.kind === "discord")!.id;
  expect((await r.call("POST", "connections", { section: "stores", kind: "discord" })).status).toBe(400);
  expect((await r.call("POST", `connections/${id}/disconnect`)).body.error).toContain("doesn't sign Discord out");
  expect((await r.call("DELETE", `connections/${id}`)).body.error).toContain("doesn't sign Discord out");
  expect(connected(r, ANA)()).toBe(true);
  expect(r.ana.host.routes.some((x) => !["GET /status", "POST /call"].includes(x))).toBe(false);
  // no Discord connection at all when the hosts aren't set up: its chats stay readable
  const root = mkdtempSync(join(tmpdir(), "hub-discord-none-"));
  mkdirSync(join(root, "persons"));
  writeFileSync(join(root, "persons/connections.json"), JSON.stringify({ version: 1, connections: [{ id: "spokpay", kind: "discord", section: "spokpay" }] }));
  writeFileSync(join(root, "persons/discord-cache-spokpay.json"), JSON.stringify({ version: 1, conversations: { [P.id]: { channelId: CP, messages: [{ id: "1", channelId: CP, authorId: BOB.id, fromMe: true, content: "old", timestamp: "2026-11-01T10:00:00Z" }] } } }));
  writeFileSync(join(root, "persons/data.json"), JSON.stringify({ version: 8, people: [r.person(P, { listIds: ["spokpay"] })], stores: [], lists: [], updatedAt: "" }));
  const s = new PersonsService({ dir: join(root, "persons"), connections: join(root, "connections"), factories: { discord: (ctx) => createDiscord(ctx) } });
  stops.push(() => s.stop());
  await s.start();
  await until(() => s.view("spokpay")?.convos[P.id]?.messages.length === 1, "the cache");
  expect(s.view("spokpay")!.state).toMatchObject({ status: "signed-out", error: "This account's Discord isn't set up here" });
  expect((await s.send("p_pat", "spokpay", "x")).ok).toBe(false);
});

test("the sign-in picture: the user's own account, at its sign-in page, through the route, saved nowhere", async () => {
  const r = await rig({ before: ({ ana }) => void (ana.host.user = null) });
  await r.s.addUse("neobux", r.id(ANA));
  await until(() => r.s.views().find((v) => v.kind === "discord")?.state.host === "login", "the sign-in page");
  const list = (await r.call("GET", "accounts?section=neobux&kind=discord")).body.accounts as { canSignIn: boolean; note: string }[];
  expect(list.map((a) => [a.canSignIn, a.note])).toEqual([[true, "Sign in on the MacBook"], [false, ""]]);
  const real = r.ana.host.answer;
  r.ana.host.answer = (name, a) => (name === "discord_screenshot" ? { result: "x", images: [{ data: "UElDVFVSRQ==", mimeType: "image/jpeg" }] } : real(name, a));
  expect((await r.call("POST", `accounts/${r.id(ANA)}/picture`)).body).toEqual({ ok: true, data: "UElDVFVSRQ==", mime: "image/jpeg" });
  expect((await r.call("POST", `accounts/${r.id(BOB)}/picture`)).body.error).toContain("your own account");
  expect(readFileSync(join(r.dir, "persons.log"), "utf8")).not.toContain("UElDVFVSRQ");
  expect(readFileSync(join(r.dir, "persons.log"), "utf8")).not.toContain(TOKEN);
});
