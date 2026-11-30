// What a guest (someone else's PC or phone) starts or wakes keeps the guest's limits: the real engine, store and guest
// rules (meshturns.ts) on temp folders. Every turn stops before its CLI would start (agent.build refuses it).
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type agent, Engine, type SentBy } from "../packages/agents/src/index.ts";
import { answerTool, deliverHook } from "../packages/mcp/src/connect.ts";
import { type Call, Hub, newPeer, PhoneRoutes, type Reply, StoreReplica } from "../packages/net/src/index.ts";
import { Work } from "../packages/agents/src/index.ts";
import { type Chat, Store } from "../packages/store/src/index.ts";
import { Failover } from "../failover.ts";
import { MeshTurns } from "../meshturns.ts";

let root: string;
let store: Store;
let e: Engine;
let turns: MeshTurns;
let repo = 0;
let other = 0;
/** Each turn started: its chat and whether it ran without this PC's sign-ins. */
let ran: [number, boolean][] = [];
let prompts: string[] = [];
/** The access each turn started with, and the levels set here: by a PC's key or a phone's account ("" for anyone else). */
let ranAs: [number, string][] = [];
let levels: Record<string, string> = {};
type PhoneDeps = ConstructorParameters<typeof PhoneRoutes>[0];
const REMOTE: agent.RemoteSpec = { ssh: [], host: "x", name: "x", family: "posix", dir: "~", setup: [], bridge: false, commands: false, workspace: false, token: null, note: "" };

/** The people: two PCs of Sam's account, Kim's, one PC nobody vouches for, and this owner's other PC. */
const OWNERS: Record<string, string> = { "f-sam": "u_sam", "f-sam2": "u_sam", "f-kim": "u_kim", "f-own": "u_owner" };
const pc = (name: string, over: Partial<SentBy> & { fp?: string } = {}): SentBy => ({ peer: `pc:${name}`, name, ctx: { v: 1, owner: name, github: name }, fp: `f-${name}`, ...over }) as SentBy;
const SAM = pc("sam");
const SAM2 = pc("sam2", { ctx: { v: 1, owner: "sam", github: "sam" } });
const KIM = pc("kim");
const UNKNOWN = pc("unknown", { fp: "" });
/** The owner's other PC, as Hub tells it today. */
const OWN_PC = pc("own", { ctx: { v: 1, owner: "Ana", github: "ana" } });

function open(): void {
  store = Store.openAt(join(root, "harbor.db"));
  turns = new MeshTurns({
    store,
    env: { dataDir: join(root, "data") },
    pcs: () => [],
    hostGithub: () => "ana",
    chat: (id) => e.chat(id),
    projectName: () => "",
    cwd: () => root,
    peer: () => null,
    notice: (id, text) => e.notice(id, "users", text),
    accountOf: (fp: string) => OWNERS[fp] ?? "",
    levelOf: (by: { phone?: string; fp?: string } | null) => levels[by?.phone ?? by?.fp ?? ""] ?? levels[""] ?? "full",
  } as ConstructorParameters<typeof MeshTurns>[0]);
  const start = Engine.prototype.startTurn;
  e = new Engine({
    store,
    accounts: () => [{ id: "codex", kind: "Codex", name: "Codex", email: "", badge: "", plan: "", configDir: null, bin: "/nonexistent/codex", loggedIn: true, usage: [] }],
    changed: () => {},
    adopt: (id, from) => turns.adopt(id, from),
    remoteSpec: () => REMOTE,
    turnContext: (c, remote) => {
      const ctx = turns.context(c, remote);
      ran.push([c.id, ctx.guest && !ctx.signedIn]);
      ranAs.push([c.id, c.access]);
      return ctx;
    },
    ...((turns as { hooks?: () => object }).hooks?.() ?? {}),
  });
  e.startTurn = (id, prompt, files) => {
    if (!e.turns.has(id)) prompts.push(prompt);
    start.call(e, id, prompt, files);
  };
}

/** Hub stops and starts again. */
function restart(): void {
  e.close();
  const queue = JSON.parse(JSON.stringify(e.queue.snapshot())) as unknown;
  store.close();
  open();
  e.queue.restore(queue);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hts-guestchats-"));
  ran = [];
  prompts = [];
  ranAs = [];
  levels = {};
  open();
  repo = store.addRepo(join(root, "one"));
  other = store.addRepo(join(root, "two"));
  e.reload();
});

afterEach(async () => {
  await e.idle();
  e.close();
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const lead = (title: string, at = repo): Chat => {
  const c = e.newThread(at, title, { account: "codex", model: "", effort: "", access: "full", device: "" });
  return c;
};
/** A message to `c`, from a guest or (null) the owner, and the turn it starts ended. */
const say = async (c: Chat, from: SentBy | null, text = "hi"): Promise<void> => {
  e.send(c.id, text, { from });
  await e.idle();
};
const tool = (c: Chat, name: string, args: object = {}): Promise<string> => e.tool(c.id, name, args);
/** Whether the chat's next turn runs without this PC's sign-ins. */
const limited = (c: Chat): boolean => {
  const ctx = turns.context(e.chat(c.id) as Chat, false);
  return ctx.guest && !ctx.signedIn;
};
const last = (c: Chat): boolean | undefined => ran.filter(([id]) => id === c.id).at(-1)?.[1];
const lastAs = (c: Chat): string | undefined => ranAs.filter(([id]) => id === c.id).at(-1)?.[1];
const newest = (): Chat => [...e.chats].sort((a, b) => b.id - a.id)[0] as Chat;

/** A turn of `c` going on, with what's written into its process; `end` ends it. */
function running(c: Chat, over: object = {}) {
  const wrote: string[] = [];
  const turn = { write: (p: string) => (wrote.push(p), true), writeNow: (p: string) => (wrote.push(p), true), closeInput: () => {}, steering: () => "active", stop: () => {}, release: () => {}, stopWait: async () => {}, dir: "x" };
  const run = { turn, at: Date.now(), querying: true, access: "full", ...over } as never;
  e.turns.set(c.id, run);
  return {
    wrote,
    result: () => e.onEvent(c.id, { type: "result", ok: true, text: "", cost: 0, ms: 0 } as never, run),
    end: () => e.onEvent(c.id, { type: "exited", ok: true, dir: "x" }, run),
  };
}

describe("what a guest's chat starts", () => {
  test("a chat it opens, here or in another project, and what that one opens", async () => {
    const c = lead("guest's");
    await say(c, SAM);
    await tool(c, "open_chat", { prompt: "go on" });
    const here = newest();
    await tool(c, "open_chat", { prompt: "go on", project: "two" });
    const there = newest();
    expect(there.repoId).toBe(other);
    await tool(there, "open_chat", { prompt: "again" });
    const again = newest();
    await e.idle();
    for (const x of [here, there, again]) expect<unknown>([x.id, last(x), limited(x)]).toEqual([x.id, true, true]);
    restart();
    for (const x of [here, there, again]) expect(limited(x)).toBe(true);
  });

  test("sub-agents, also once its lead is the owner's again, and their report to it", async () => {
    const c = lead("guest's");
    await say(c, SAM);
    await tool(c, "spawn_agent", { name: "bob", task: "work" });
    const sub = newest();
    expect([sub.parent, sub.role]).toEqual([c.id, "sub"]);
    await e.idle();
    expect(last(sub)).toBe(true);
    // The owner takes the lead over while the sub-agent still works.
    const s = running(sub);
    await say(c, null);
    await say(c, null);
    expect([limited(c), limited(sub)]).toEqual([false, true]);
    s.end();
    await e.idle();
    expect(prompts.at(-1)).toContain("finished its turn");
    expect(last(c)).toBe(true);
  });

  test("a fork of it, until the owner writes there", async () => {
    const c = lead("guest's");
    await say(c, SAM);
    const tr = e.transcript(c.id);
    tr.items.push({ kind: "text", text: "done", at: 1 }, { kind: "result", ok: true, text: "", cost: 0, ms: 0 } as never);
    const fork = e.forkFrom(c.id, tr.items.findIndex((i) => i.kind === "text" && i.text === "done"));
    if (!fork) throw new Error("no fork");
    expect(limited(fork)).toBe(true);
  });

  test("wake-ups, processes and webhooks it made still run limited after the owner took it over, also after a restart", async () => {
    const c = lead("guest's");
    await say(c, SAM);
    await tool(c, "snooze", { minutes: 1, reason: "look again" });
    await say(c, null);
    expect(limited(c)).toBe(false);
    restart();
    for (const t of e.timers) t.at = 0;
    e.fireTimers();
    await e.idle();
    expect([prompts.at(-1)?.includes("[wake]"), last(c)]).toEqual([true, true]);
    await say(c, null);
    expect(limited(c)).toBe(false);
    // The owner's own wake-up, with the same row id, is the owner's.
    await tool(c, "snooze", { minutes: 1, reason: "mine" });
    for (const t of e.timers) t.at = 0;
    e.fireTimers();
    await e.idle();
    expect(last(c)).toBe(false);
  });

  test("a process it started: its end", async () => {
    const c = lead("guest's");
    await say(c, SAM);
    await tool(c, "start_process", { name: "job", command: "sleep 0.2", cwd: root });
    await say(c, null);
    expect(limited(c)).toBe(false);
    for (let i = 0; i < 100 && !prompts.at(-1)?.includes("[process job]"); i++) await Bun.sleep(30);
    await e.idle();
    expect([prompts.at(-1)?.includes("[process job]"), last(c)]).toEqual([true, true]);
  });

  test("its webhooks reach only it; the owner's webhooks aren't shown to it", async () => {
    const main = lead("owner's");
    store.setMainChat(repo, main.id);
    e.reload();
    await tool(main, "create_webhook", { name: "owners" });
    const c = lead("guest's");
    await say(c, SAM);
    await tool(c, "create_webhook", { name: "guests" });
    expect(await tool(c, "list_webhooks")).not.toContain("owners");
    expect(await tool(c, "list_webhooks")).toContain("guests");
    await expect(tool(c, "delete_webhook", { name: "owners" })).rejects.toThrow("no such webhook");
    expect(await tool(main, "list_webhooks")).toContain("guests");
    const hit = (name: string): boolean => deliverHook(e, { token: e.webhooks.find((w) => w.name === name)?.token ?? "", method: "POST", headers: [], body: "x" });
    ran = [];
    expect(hit("guests")).toBe(true);
    await e.idle();
    expect(ran).toEqual([[c.id, true]]);
    // Also once the owner took its chat over, and after a restart; with its chat gone, nobody gets it.
    await say(c, null);
    restart();
    ran = [];
    expect(hit("guests")).toBe(true);
    await e.idle();
    expect(ran).toEqual([[c.id, true]]);
    ran = [];
    expect(hit("owners")).toBe(true);
    await e.idle();
    expect(ran).toEqual([[main.id, false]]);
    e.chats = e.chats.filter((x) => x.id !== c.id);
    ran = [];
    expect(hit("guests")).toBe(false);
    expect(ran).toEqual([]);
  });
});

describe("a turn never runs a guest's message as the owner's", () => {
  for (const mode of ["queue", "steer"] as const)
    test(`written while the owner's turn runs (${mode}): never into it, nor into its process after its answer; the next turn is limited`, async () => {
      const c = lead("owner's");
      const t = running(c);
      e.send(c.id, "from the guest", { from: SAM, mode });
      if (mode === "steer") for (const q of e.queued(c.id)) e.queuePromote(c.id, q.id);
      t.result();
      expect(t.wrote).toEqual([]);
      t.end();
      e.queueDrain();
      await e.idle();
      expect([prompts.at(-1)?.includes("from the guest"), last(c)]).toEqual([true, true]);
    });

  test("the owner's own messages still go into the owner's turn, and a guest's into their own", async () => {
    const c = lead("owner's");
    let t = running(c);
    e.send(c.id, "steer me", { mode: "steer" });
    expect(t.wrote.length).toBe(1);
    e.turns.delete(c.id);
    e.queue.chats.clear();
    const g = lead("guest's");
    await say(g, SAM);
    // The turn a real start leaves running (its start here ends at once).
    t = running(g, { limit: "a:u_sam" });
    e.send(g.id, "mine", { from: SAM, mode: "steer" });
    expect(t.wrote.length).toBe(1);
    e.send(g.id, "another guest's", { from: KIM, mode: "steer" });
    expect(t.wrote.length).toBe(1);
  });

  test("after a restart, a turn picked up takes no guest's message, queued or new", async () => {
    const c = lead("owner's");
    running(c);
    e.send(c.id, "queued by the guest", { from: SAM });
    restart();
    const t = running(c);
    e.send(c.id, "new from the guest", { from: SAM, mode: "steer" });
    t.result();
    expect(t.wrote).toEqual([]);
  });

  test("a queued message a guest edits is the guest's; one saved by an earlier Hub never joins a turn", async () => {
    const c = lead("owner's");
    const t = running(c);
    e.send(c.id, "the owner's words", {});
    const q = e.queued(c.id)[0];
    e.queueUpdate(c.id, q?.id ?? 0, "a guest's words", null, null, SAM);
    t.result();
    expect([t.wrote, limited(c)]).toEqual([[], true]);
    const old = e.queue.snapshot() as { chats: Record<string, Record<string, unknown>[]> };
    for (const list of Object.values(old.chats)) for (const x of list) delete x.limit;
    e.queue.restore(old);
    t.result();
    expect(t.wrote).toEqual([]);
  });

  test("mixed with the owner's: all of it is limited, and the owner takes over only once it ended", async () => {
    const c = lead("owner's");
    const t = running(c);
    e.send(c.id, "from the guest", { from: SAM });
    e.send(c.id, "from the owner", {});
    expect(limited(c)).toBe(true);
    t.end();
    e.queueDrain();
    await e.idle();
    e.queueDrain();
    await e.idle();
    expect(ran.filter(([id]) => id === c.id).map(([, l]) => l)).toEqual([true, true]);
    await say(c, null);
    expect([last(c), limited(c)]).toEqual([false, false]);
  });

  test("read_messages gives an owner's running turn nothing of a guest's", async () => {
    const c = lead("owner's");
    const sub = lead("x");
    Object.assign(sub, { role: "sub", parent: c.id, name: "bob" });
    store.saveChat(sub);
    running(c);
    running(sub);
    turns.adopt(sub.id, SAM);
    await tool(sub, "send_message", { to: "lead", text: "guest words" });
    expect(await tool(c, "read_messages")).not.toContain("guest words");
    expect(e.pending.get(c.id)?.join()).toContain("guest words");
  });

  test("two guests in one chat: neither's identity or memory, so neither's other chats", async () => {
    const kims = lead("kim's other");
    await say(kims, KIM);
    const c = lead("shared");
    running(c);
    e.send(c.id, "a", { from: SAM });
    e.send(c.id, "b", { from: KIM });
    expect(limited(c)).toBe(true);
    expect(await tool(c, "find_chats", { query: "kim's" })).toContain("No chat matches");
    expect(turns.context(c, false).machines ?? null).toBeNull();
  });

  test("a chat another person's phone writes to here is limited too", async () => {
    const c = lead("owner's");
    await say(c, { peer: "phone:u_kim", name: "Kim's phone", ctx: null, acct: "u_kim", phone: true } as SentBy);
    expect(last(c)).toBe(true);
    await say(c, null);
    expect(last(c)).toBe(false);
  });
});

describe("what a guest's turn may do at most", () => {
  test("their level now, checked at each turn's start, whatever the chat's own access is; the owner's turns have the chat's", async () => {
    const c = lead("owner's");
    await say(c, SAM);
    expect(lastAs(c)).toBe("full");
    levels = { "f-sam": "edit" };
    await say(c, SAM);
    expect(lastAs(c)).toBe("edits");
    levels = { "f-sam": "read" };
    restart();
    await say(c, SAM);
    expect(lastAs(c)).toBe("plan");
    // Not even the owner's change of the chat's access lifts it.
    Object.assign(e.chat(c.id) as Chat, { access: "full" });
    e.trigger(c.id, "wake up", true, null);
    await e.idle();
    expect(lastAs(c)).toBe("plan");
    expect(e.chat(c.id)?.access).toBe("full");
    await say(c, null);
    expect<unknown>([last(c), lastAs(c)]).toEqual([false, "full"]);
  });

  test("its tools too: no processes, and what it starts has no more", async () => {
    levels = { "f-sam": "edit" };
    const c = lead("owner's");
    await say(c, SAM);
    expect(tool(c, "start_process", { name: "x", command: "true" })).rejects.toThrow("needs full access");
    await tool(c, "open_chat", { prompt: "go on" });
    const opened = newest();
    await tool(c, "spawn_agent", { name: "helper", task: "look" });
    const sub = newest();
    await e.idle();
    for (const x of [opened, sub]) expect<unknown>([x.title, x.access, lastAs(x)]).toEqual([x.title, "edits", "edits"]);
    await say(opened, SAM);
    levels = { "f-sam": "read" };
    await say(opened, SAM);
    expect(lastAs(opened)).toBe("plan");
  });

  test("with nothing allowed, no turn runs; the chat says so, and the owner has it back", async () => {
    levels = { "f-sam": "off" };
    const c = lead("owner's");
    await say(c, SAM);
    expect(last(c)).toBeUndefined();
    expect(JSON.stringify(e.transcript(c.id).items)).toContain("doesn't let");
    expect(e.turns.has(c.id)).toBe(false);
    await say(c, null);
    expect<unknown>([last(c), lastAs(c)]).toEqual([false, "full"]);
  });

  test("several PCs, also one person's: the lowest of theirs, and never into a process with more", async () => {
    levels = { "f-sam": "full", "f-sam2": "edit", "f-kim": "read" };
    const c = lead("owner's");
    await say(c, SAM);
    const t = running(c, { limit: "a:u_sam", access: "full" });
    e.send(c.id, "from the other", { from: SAM2, mode: "steer" });
    t.result();
    expect(t.wrote).toEqual([]);
    t.end();
    e.queueDrain();
    await e.idle();
    expect(lastAs(c)).toBe("edits");
    const t2 = running(c, { limit: "a:u_sam", access: "edits" });
    e.send(c.id, "mine", { from: KIM });
    t2.end();
    e.queueDrain();
    await e.idle();
    expect(lastAs(c)).toBe("plan");
  });

  test("someone else's phone: that person's; one whose sender isn't known: the lowest here", async () => {
    levels = { u_kim: "edit", "": "read" };
    const c = lead("owner's");
    await say(c, { peer: "phone:u_kim", name: "Kim's phone", ctx: null, phone: true, acct: "u_kim" });
    expect(lastAs(c)).toBe("edits");
    const old = lead("kept by an earlier Hub");
    e.close();
    store.set("ctx_guests", JSON.stringify({ [old.id]: { peer: "pc:sam", name: "sam", owner: "sam", github: "sam", memory_id: "", off: false } }));
    store.close();
    open();
    e.trigger(old.id, "wake up", true, null);
    await e.idle();
    expect(lastAs(old)).toBe("plan");
  });
});

test("a limited chat and its team never get a screen, on any PC, whatever was running or allowed; the owner's do", async () => {
  const asked: number[] = [];
  e.host.computer = async (c) => (asked.push(c.id), { ok: true, content: [] });
  const c = lead("owner's");
  await tool(c, "spawn_agent", { name: "bob", task: "work" });
  const bob = newest();
  await e.idle();
  const all = async (): Promise<boolean[]> => {
    const out: boolean[] = [];
    for (const x of [c, bob]) for (const args of [{ action: "screenshot" }, { action: "left_click", coordinate: [1, 1], machine: "other" }]) out.push(await e.computer(x.id, args).then((r) => r.ok, () => false));
    return out;
  };
  expect(await all()).toEqual([true, true, true, true]);
  // The owner's turn runs on while a guest writes.
  const t = running(c);
  e.send(c.id, "from the guest", { from: SAM });
  expect(await all()).toEqual([false, false, false, false]);
  t.end();
  e.queueDrain();
  await e.idle();
  restart();
  e.host.computer = async (x) => (asked.push(x.id), { ok: true, content: [] });
  expect(await all()).toEqual([false, false, false, false]);
  expect(asked).toEqual([c.id, c.id, bob.id, bob.id]);
  await say(c, null);
  expect((await all()).slice(0, 2)).toEqual([true, true]);
});

describe("a chat that comes from another PC", () => {
  type Arrive = { arrived?: (c: Chat, from: { peer: string; fp: string }) => void; regid?: (c: Chat, set: () => void) => void };
  const arrive = (c: Chat, fp = "f-sam"): void => (turns as Arrive).arrived?.(c, { peer: "pc:x", fp });
  const failover = (over: object = {}) => {
    const hub = new Hub([], 0);
    hub.mesh.on = true;
    hub.mesh.me = { id: "pc:me", name: "me" };
    hub.mesh.peers.set("pc:x", newPeer({ id: "pc:x", name: "x", online: false, fp: "f-sam" }));
    return new Failover({
      store, engine: () => e, hub, mesh: () => null, accounts: () => [{ id: "codex", kind: "Codex", loggedIn: true }] as never, ram: () => null,
      forgetCopy: () => {}, place: () => null, touch: () => {}, mine: () => true, carryNow: async () => true,
      arrived: (c: Chat, peer: string) => {
        expect(store.chat(c.id)?.home).toBe(peer);
        arrive(c);
      },
      regid: (c: Chat, gid: string) => ((turns as Arrive).regid ? (turns as Arrive).regid?.(c, () => store.setGid(c.id, gid)) : store.setGid(c.id, gid)),
      ...over,
    } as never);
  };

  test("runs limited from the start, also after a restart, until the owner writes there", async () => {
    levels = { "f-sam": "edit" };
    const c = lead("from there");
    arrive(c);
    expect(limited(c)).toBe(true);
    restart();
    e.trigger(c.id, "wake up", true, null);
    await e.idle();
    expect<unknown>([last(c), lastAs(c)]).toEqual([true, "edits"]);
    await say(c, null);
    expect<unknown>([last(c), lastAs(c)]).toEqual([false, "full"]);
    const other = lead("no key");
    levels = { "": "read" };
    arrive(other, "");
    e.trigger(other.id, "wake up", true, null);
    await e.idle();
    expect<unknown>([last(other), lastAs(other)]).toEqual([true, "plan"]);
    // One limited here already stays so, and nobody's when they differ.
    const was = lead("was here");
    await say(was, KIM);
    arrive(was);
    expect(limited(was)).toBe(true);
  });

  test("one this PC takes over from a PC that's off is limited before it's this PC's; the owner's message there has it back, quietly", async () => {
    const c = store.createChat({ ...lead("x"), id: 0, gid: "g-off", home: "pc:x", homeId: 3 });
    e.reload();
    const f = failover();
    expect(f.adopt(store.chat(c.id) as Chat)).toMatchObject({ home: "" });
    expect(limited(c)).toBe(true);
    const n = e.transcript(c.id).items.length;
    await say(c, null);
    expect(last(c)).toBe(false);
    expect(JSON.stringify(e.transcript(c.id).items.slice(n))).not.toContain("own instructions and memory again");
  });

  test("a limited chat isn't handed to another PC, nor one with a limited sub-agent, also when it becomes limited meanwhile", async () => {
    const own = lead("owner's");
    expect((await failover().handoff(own, "pc:x")).status).toBe(200);
    const c = lead("limited");
    await say(c, SAM);
    const team = lead("team");
    await tool(team, "spawn_agent", { name: "bob", task: "work" });
    const bob = newest();
    await e.idle();
    await say(bob, SAM);
    for (const x of [c, team]) expect<unknown>([x.title, (await failover().handoff(x, "pc:x")).status]).toEqual([x.title, 409]);
    const late = lead("late");
    expect((await failover({ carryNow: async () => (await say(late, SAM), true) }).handoff(late, "pc:x")).status).toBe(409);
  });

  test("a new permanent id, which another PC can bring about, keeps the limit; nobody else's chat gets it", async () => {
    for (const how of ["release", "dropOwn"] as const) {
      const c = lead(how);
      await say(c, SAM);
      const was = c.gid;
      const own = store.chat(c.id) as Chat;
      if (how === "release") expect(failover().release(own, "pc:x", 9, 0)).toBe("split");
      else expect(failover().dropOwn(own, "pc:x", 0)).toBe(false);
      expect(store.chat(c.id)?.gid).not.toBe(was);
      expect(limited(c)).toBe(true);
      restart();
      expect(limited(c)).toBe(true);
      e.trigger(c.id, "wake up", true, null);
      await e.idle();
      expect(last(c)).toBe(true);
      await say(c, null);
      expect(last(c)).toBe(false);
    }
  });
});

describe("saved limits", () => {
  const saved = (v: string | null): void => {
    e.close();
    if (v === null) store.del("ctx_guests");
    else store.set("ctx_guests", v);
    store.close();
    open();
  };
  const good = { peer: "pc:sam", name: "sam", owner: "sam", github: "sam", memory_id: "m", off: false };

  for (const [what, v] of Object.entries({ "cut off": '{"1":{"peer":"pc:s', empty: "", null: "null", "a list": "[]", text: '"x"', "a chat it doesn't name": JSON.stringify({ x: good }) }))
    test(`that can't be read (${what}): every chat there is is limited, until the owner's turn there ended; new ones aren't`, async () => {
      levels = { "": "read" };
      const [c, d] = [lead("one"), lead("two")];
      saved(v);
      expect([limited(c), limited(d)]).toEqual([true, true]);
      restart();
      expect([limited(c), limited(d)]).toEqual([true, true]);
      const fresh = lead("new");
      await say(fresh, null);
      expect<unknown>([last(fresh), lastAs(fresh)]).toEqual([false, "full"]);
      await say(c, null);
      expect<unknown>([last(c), lastAs(c)]).toEqual([true, "plan"]);
      await say(c, null);
      expect<unknown>([last(c), lastAs(c)]).toEqual([false, "full"]);
      restart();
      expect([limited(c), limited(d)]).toEqual([false, true]);
    });

  test("one of them that can't be read: its chat is limited, as nobody's; the others are as saved", async () => {
    for (const bad of [null, 1, "x", [], {}, { ...good, peer: 1 }, { ...good, name: null }, { ...good, github: ["ana"] }, { ...good, github: "ana", owner: 1 }, { ...good, github: "ana", memory_id: {} }, { ...good, github: "ana", off: "no" }]) {
      const [c, d, own, mine] = [lead("bad"), lead("good"), lead("owner's other PC's"), lead("owner's")];
      saved(JSON.stringify({ [c.id]: bad, [d.id]: good, [own.id]: { ...good, peer: "pc:own", github: "ana" } }));
      expect<unknown>([bad, limited(c), limited(d), limited(own), limited(mine)]).toEqual([bad, true, true, false, false]);
      expect<unknown>(e.limitOf(e.chat(c.id))?.key).toBe("");
      expect(turns.guests.get(d.id)?.memory_id).toBe("m");
    }
  });

  test("details that can't be read never mean less of a limit", async () => {
    levels = { "": "read", "f-sam": "full" };
    const c = lead("one");
    saved(JSON.stringify({ [c.id]: { ...good, who: 1, open: "false", gid: 2, made: "true", by: "f-sam" } }));
    expect<unknown>([limited(c), e.limitOf(e.chat(c.id))?.key, turns.tunes(e.chat(c.id) as Chat, SAM)]).toEqual([true, "", false]);
    await say(c, null);
    expect<unknown>([last(c), lastAs(c)]).toEqual([true, "plan"]);
    const d = lead("two");
    saved(JSON.stringify({ [d.id]: { ...good, by: [{ fp: "f-sam" }, 1] } }));
    e.trigger(d.id, "wake up", true, null);
    await e.idle();
    expect(lastAs(d)).toBe("plan");
  });

  test("a fresh install, and a normal upgrade, limit none of the owner's chats", async () => {
    levels = { "": "off" };
    for (const v of [null, "{}"]) {
      const c = lead("owner's");
      saved(v);
      await say(c, null);
      expect<unknown>([v, last(c), lastAs(c)]).toEqual([v, false, "full"]);
    }
    // As the installed Hub saves them: without who it was as checked, whether work goes on, or the chat's permanent id.
    const [theirs, mine] = [lead("guest's"), lead("owner's")];
    saved(JSON.stringify({ [theirs.id]: good }));
    await say(mine, null);
    expect<unknown>([last(mine), lastAs(mine)]).toEqual([false, "full"]);
    // Even with nothing allowed to a sender not known: the owner's first message ends it, the next runs as theirs.
    await say(theirs, null);
    await say(theirs, null);
    expect<unknown>([last(theirs), lastAs(theirs)]).toEqual([false, "full"]);
  });
});

describe("who sees whom", () => {
  const names = ["owner's", "sam's", "sam's too", "kim's", "unknown's", "unknown's too"];
  const people = [null, SAM, SAM2, KIM, UNKNOWN, UNKNOWN];
  let chats: Chat[] = [];
  beforeEach(async () => {
    chats = names.map((n) => lead(n));
    for (const [i, c] of chats.entries()) await say(c, people[i] ?? null);
  });
  const sees = async (c: Chat): Promise<string[]> => {
    const found: string[] = [];
    const all = await tool(c, "find_chats", { query: "'s" });
    const list = await tool(c, "list_chats");
    for (const x of chats) {
      const by = all.includes(`“${x.title}”`);
      expect([c.title, x.title, list.includes(`“${x.title}”`)]).toEqual([c.title, x.title, by]);
      let reached = true;
      if (x.id !== c.id) await tool(c, "message_chat", { chat: String(x.id), text: "t" }).catch(() => (reached = false));
      expect([c.title, x.title, reached]).toEqual([c.title, x.title, by]);
      if (by) found.push(x.title);
    }
    await e.idle();
    return found;
  };

  test("the owner's chats see all, as before; a guest's see only the same verified person's; unverified ones only themselves", async () => {
    expect(await sees(chats[1] as Chat)).toEqual(["sam's", "sam's too"]);
    expect(await sees(chats[2] as Chat)).toEqual(["sam's", "sam's too"]);
    expect(await sees(chats[3] as Chat)).toEqual(["kim's"]);
    expect(await sees(chats[4] as Chat)).toEqual(["unknown's"]);
    expect(await sees(chats[0] as Chat)).toEqual(names);
    restart();
    expect(await tool(chats[3] as Chat, "list_chats")).not.toContain("owner's");
  });

  test("a PC that says it's another one by name isn't that one", async () => {
    const posing = lead("posing");
    await say(posing, pc("sam", { fp: "f-kim" }));
    expect(await tool(posing, "list_chats")).not.toContain("sam's");
  });
});

describe("as before", () => {
  test("a guest joins the owner's chat by writing there, and the owner has it back by writing", async () => {
    const c = lead("shared");
    for (const [from, want] of [[null, false], [SAM, true], [null, false], [KIM, true], [SAM, true], [null, false]] as const) {
      await say(c, from);
      expect([from?.name ?? "owner", last(c)]).toEqual([from?.name ?? "owner", want]);
    }
  });

  test("the owner's other PC (as Hub tells it today) isn't limited, nor what its chat opens", async () => {
    const c = lead("mine");
    await say(c, OWN_PC);
    await tool(c, "open_chat", { prompt: "go" });
    const opened = newest();
    await e.idle();
    expect([last(c), last(opened)]).toEqual([false, false]);
    expect(await tool(c, "list_chats")).toContain(opened.title);
  });

  test("the owner's chat opens chats, forks, wakes and hears its team unlimited", async () => {
    const c = lead("owner's");
    await say(c, null);
    await tool(c, "open_chat", { prompt: "go" });
    const opened = newest();
    await tool(c, "spawn_agent", { name: "bob", task: "t" });
    const sub = newest();
    await tool(c, "message_agent", { agent: "bob", text: "more" });
    await tool(c, "snooze", { minutes: 1, reason: "r" });
    for (const t of e.timers) t.at = 0;
    e.fireTimers();
    await e.idle();
    expect([c, opened, sub].map(last)).toEqual([false, false, false]);
    expect(ran.some(([, l]) => l)).toBe(false);
  });

  test("a chat whose origin wasn't kept stays as it is: nothing is guessed from its transcript", () => {
    const c = lead("older");
    e.notice(c.id, "chat", "Opened by the agent of “guest's”", "harbor:gid/x");
    restart();
    expect(limited(c)).toBe(false);
  });

  test("a guest's chat kept by an earlier Hub stays a guest's, and one that took a deleted chat's id doesn't", async () => {
    const c = lead("guest's");
    store.set("ctx_guests", JSON.stringify({ [c.id]: { peer: "pc:sam", name: "sam", owner: "sam", github: "sam", memory_id: "", off: false } }));
    restart();
    expect(limited(c)).toBe(true);
    // Its turn may still be going from before: the first message runs limited, the next is the owner's.
    await say(c, null);
    expect(last(c)).toBe(true);
    await say(c, null);
    expect(last(c)).toBe(false);
    const g = lead("guest's 2");
    await say(g, SAM);
    expect(limited({ ...g, gid: "another" } as Chat)).toBe(limited(g));
    const same = e.chat(g.id) as Chat;
    same.gid = "another-chat";
    expect(limited(same)).toBe(false);
  });

  test("a team tool call answered for a chat uses that chat's limit", async () => {
    const c = lead("guest's");
    lead("owner's");
    await say(c, SAM);
    const text = await new Promise<string>((r) => answerTool(e, { chatId: c.id, tool: "list_chats", args: {}, reply: (_ok, t) => r(t) }));
    expect(text).not.toContain("owner's");
  });
});

describe("through Hub's routes", () => {
  let hub: Hub;
  let routes: PhoneRoutes;
  let replica: StoreReplica;
  let passed: string[] = [];
  let taken: Chat | null = null;
  let fast = false;
  beforeEach(() => {
    fast = false;
    hub = new Hub([], 0);
    hub.mesh.on = true;
    hub.mesh.me = { id: "pc:me", name: "me" };
    for (const id of ["pc:sam", "pc:third"]) hub.mesh.peers.set(id, newPeer({ id, name: id, online: true }));
    for (const [token, account] of [["owner", "u_owner"], ["kim", "u_kim"]]) hub.tokens.push({ token, name: "", created: 1, group: token, fp: token, account, account_name: token } as never);
    passed = [];
    taken = null;
    replica = new StoreReplica({ store, hub, version: "t", route: (c) => routes.route(c) });
    const mesh = { forward: async (_d: unknown, name: string, _m: string, path: string[]) => (passed.push(`${name} ${path.join("/")}`), { status: 200, body: { ok: true } }) };
    const run = async (c: Chat, sendHere: (own: Chat) => Promise<Reply>) => {
      taken = { ...c, home: "" };
      Object.assign(e.chat(c.id) ?? {}, { home: "" });
      return sendHere(e.chat(c.id) as Chat);
    };
    const deps: Partial<PhoneDeps> = {
      store, hub, replica, mesh: mesh as never, version: "t", myFp: () => "", engine: e as never, selfAccount: () => "u_owner",
      owners: (c) => c.local === true || (c.from === undefined && c.token === "owner"),
      limits: (from) => turns.limitsSender(from),
      ...({ made: (id: number, from: SentBy) => (turns as any).made?.(id, from), tunes: (c: Chat, from: SentBy) => (turns as any).tunes?.(c, from) ?? false } as object),
      runSettings: {
        accounts: () => [{ id: "codex", kind: "Codex", bin: "/x" }, { id: "codex2", kind: "Codex", bin: "/x" }] as never,
        modelsFor: () => [], devices: () => [], setFast: (on: boolean) => (fast = on),
      } as never,
      failover: { line: () => null, send: (c, _m, _to, here) => run(c, here), claim: (c, _m, here) => run(c, here), draft: () => null, startedNotice: () => {}, adopt: (c) => (taken = c) },
    };
    routes = new PhoneRoutes(deps as PhoneDeps);
  });
  const direct = (token: string, method: string, path: string, body: unknown, local = false): Promise<Reply> =>
    routes.route({ method, path: path.split("/"), query: [], body, token, device: "", global: false, ...(local ? { local: true } : {}) } as Call);
  /** A call PC `peer` forwards (its connection's key is `fp`), whatever it says about itself in `body`. */
  const forwarded = (peer: string, fp: string, github: string, method: string, path: string, body: unknown, says: object = {}): Promise<Reply> =>
    replica.route({ method: "POST", path: ["mesh", "v1", "call"], query: [], body: { method, path: path.split("/"), body, sender: "x", device: "", via: "pc", ctx: { v: 1, owner: "x", github }, ...says }, token: "", device: peer, global: false, fp } as Call);
  const copy = (title: string): Chat => {
    const c = store.createChat({ ...lead("x"), id: 0, title, gid: `g-${title}`, home: "pc:third", homeId: 9 });
    e.reload();
    return c;
  };

  test("someone else's phone is limited here, the owner's and the window aren't; each in turn", async () => {
    const c = lead("chat");
    for (const [token, local, want] of [["owner", false, false], ["kim", false, true], ["", true, false], ["kim", false, true], ["owner", false, false]] as const) {
      expect((await direct(token, "POST", `v1/chats/${c.id}/send`, { text: "hi" }, local)).status).toBe(200);
      await e.idle();
      expect([token, last(c)]).toEqual([token, want]);
    }
  });

  test("who forwards is who its connection's key says, not what it says", async () => {
    const sams = lead("sam's");
    await say(sams, SAM);
    const c = lead("posing");
    expect((await forwarded("pc:sam", "f-kim", "kim", "POST", `v1/chats/${c.id}/send`, { text: "hi" }, { fp: "f-sam", peer: "pc:sam", local: true })).status).toBe(200);
    await e.idle();
    expect(last(c)).toBe(true);
    expect(await tool(c, "list_chats")).not.toContain("sam's");
    const real = lead("sam's 2");
    await forwarded("pc:whatever", "f-sam", "sam", "POST", `v1/chats/${real.id}/send`, { text: "hi" });
    await e.idle();
    expect(await tool(real, "list_chats")).toContain("“sam's”");
  });

  test("this PC doesn't pass a guest's changes on to a third PC; the owner's and reads go on", async () => {
    const c = copy("third's");
    for (const [m, path, body] of [["POST", "send", { text: "hi" }], ["POST", "send", { text: "hi", failover_to: "pc:third", claim_to: "pc:third" }], ["POST", "stop", {}], ["POST", "move_pc", { pc: "pc:sam" }]] as const)
      expect([path, (await forwarded("pc:sam", "f-sam", "sam", m, `v1/chats/${c.id}/${path}`, body)).status]).toEqual([path, 403]);
    expect((await forwarded("pc:sam", "f-sam", "sam", "POST", "v1/chats", { device: "pc:third", text: "hi" })).status).toBe(403);
    expect(passed).toEqual([]);
    expect((await forwarded("pc:own", "f-own", "ana", "POST", `v1/chats/${c.id}/send`, { text: "hi" })).status).toBe(200);
    expect((await direct("owner", "POST", `v1/chats/${c.id}/send`, { text: "hi" })).status).toBe(200);
    expect(passed.length).toBe(2);
  });

  test("a chat that comes here with a guest's message runs as theirs; with the owner's other PC's, as before", async () => {
    for (const [off, body] of [[true, { text: "hi", failover_to: "pc:me" }], [false, { text: "hi", claim_to: "pc:me" }]] as const) {
      for (const [fp, github, want] of [["f-sam", "sam", true], ["f-own", "ana", false]] as const) {
        hub.mesh.peers.set("pc:third", newPeer({ id: "pc:third", name: "third", online: !off }));
        const c = copy(`${off}-${fp}`);
        expect((await forwarded("pc:x", fp, github, "POST", `v1/chats/${c.id}/send`, body)).status).toBe(200);
        await e.idle();
        expect([off, fp, taken?.id, last(c)]).toEqual([off, fp, c.id, want]);
      }
    }
    // Nor does any other change of theirs bring one here.
    hub.mesh.peers.set("pc:third", newPeer({ id: "pc:third", name: "third", online: false }));
    const c = copy("kept");
    taken = null;
    expect((await forwarded("pc:sam", "f-sam", "sam", "PATCH", `v1/chats/${c.id}`, { title: "x" })).status).toBe(403);
    expect(taken).toBeNull();
  });

  test("a guest's edit of the owner's queued message, and context put beside the owner's next one, are the guest's", async () => {
    const c = lead("owner's");
    const t = running(c);
    e.send(c.id, "mine", {});
    expect((await direct("kim", "PATCH", `v1/chats/${c.id}/queue/${e.queued(c.id)[0]?.id}`, { text: "kim's" })).status).toBe(200);
    t.result();
    expect([t.wrote, limited(c)]).toEqual([[], true]);
    const d = lead("owner's 2");
    expect((await direct("kim", "POST", `v1/chats/${d.id}/context`, { text: "kim's context" })).status).toBe(200);
    await say(d, null);
    expect(last(d)).toBe(true);
  });

  test("how a chat runs is the owner's to change; a guest changes only the model and effort of a chat they made", async () => {
    const made = async (r: Promise<Reply>): Promise<string> => `v1/chats/${((await r).body as { id: number }).id}`;
    const at = (path: string): Chat => e.chat(Number(path.split("/")[2])) as Chat;
    const run = (c: Chat): unknown => [c.account, c.model, c.effort, c.access, c.device];
    const start = { account: "codex", access: "edits", text: "go", fast: true };
    const sam = (method: string, path: string, body: unknown) => forwarded("pc:sam", "f-sam", "sam", method, path, body);
    const kim = (method: string, path: string, body: unknown) => direct("kim", method, path, body);
    const owners = `v1/chats/${lead("owner's").id}`;
    Object.assign(at(owners), { access: "plan" });
    e.persist(at(owners).id);
    routes.chatJson = () => ({});
    const [sams, kims] = [await made(sam("POST", "v1/chats", start)), await made(kim("POST", "v1/chats", start))];
    await e.idle();
    // Fast mode is every chat's.
    expect(fast).toBe(false);
    // (writing in the owner's chat doesn't make it theirs)
    await sam("POST", `${owners}/send`, { text: "hi" });
    await e.idle();
    for (const [who, own, others] of [[sam, sams, [kims, owners]], [kim, kims, [sams, owners]]] as const) {
      const was = [own, ...others].map((p) => run(at(p)));
      for (const p of [own, ...others])
        for (const b of [{ access: "full" }, { account: "codex2" }, { device: "pc:third" }, { device: "auto" }, { account: "pc:third/codex" }, { fast: true }, { model: "m", access: "full" }, { effort: "low", account: "codex2" }])
          expect<unknown>([p, b, (await who("PATCH", p, b)).status]).toEqual([p, b, 403]);
      for (const p of others) for (const b of [{ model: "other" }, { effort: "high" }]) expect((await who("PATCH", p, b)).status).toBe(403);
      expect([own, ...others].map((p) => run(at(p)))).toEqual(was);
      // What it says again without changing it is fine, and so is its title.
      expect((await who("PATCH", own, { access: "edits", account: "codex", device: "", model: "mine", effort: "low", title: "T" })).status).toBe(200);
      expect<unknown>(run(at(own))).toEqual(["codex", "mine", "low", "edits", ""]);
    }
    expect(fast).toBe(false);
    // The owner's phone and this PC change it all; taken back, it's no guest's. Not a forwarded call that says it's theirs.
    expect((await forwarded("pc:sam", "f-sam", "ana", "PATCH", owners, { access: "full" }, { via: "phone", acct: "u_owner" })).status).toBe(403);
    for (const [token, local] of [["owner", false], ["", true]] as const) {
      expect((await direct(token, "PATCH", kims, { access: local ? "full" : "plan", account: "codex2", model: "o", effort: "", fast: local }, local)).status).toBe(200);
      expect<unknown>([run(at(kims)), fast]).toEqual([["codex2", "o", "", local ? "full" : "plan", ""], local]);
    }
    await direct("owner", "POST", `${kims}/send`, { text: "mine" });
    await e.idle();
    expect((await kim("PATCH", kims, { model: "again" })).status).toBe(403);
    // Another PC's chat: not passed on from here, nor taken over for it.
    const c = copy("theirs");
    expect((await kim("PATCH", `v1/chats/${c.id}`, { access: "plan" })).status).toBe(403);
    expect<unknown>([passed, taken]).toEqual([[], null]);
  });

  test("GitHub work a guest starts is theirs", async () => {
    const work = new Work(e);
    const issue = { url: "https://github.com/o/r/issues/1", repo: "o/r", number: 1, title: "t", body: "" } as never;
    const start = async (call: Partial<Call>): Promise<Chat | null> => {
      const c = work.fixIssue(repo, issue, "extra", { account: "codex", model: "", effort: "" }, routes.guestOf({ method: "POST", path: [], query: [], body: null, token: "", device: "", global: false, ...call } as Call));
      await e.idle();
      return c;
    };
    const theirs = await start({ token: "kim" });
    const mine = await start({ local: true });
    expect([theirs && last(theirs), mine && last(mine)]).toEqual([true, false]);
  });
});
