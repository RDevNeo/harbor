// Which chat is the Coach: the one Hub linked by its permanent id (gid), never one with its title or project's name.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Call } from "../../../packages/net/src/index.ts";
import { createRoutineEngine, withContext } from "../engine.ts";

interface Chat { id: number; gid: string; title: string; project_id: number | null; role: string; retired: boolean; updated_ms: number }
interface Card { seq: number; kind: string; text?: string; markdown?: string }
type Coach = { messages: { id: string; role: string; text: string; chips: { key: string; label: string }[] }[]; ready: boolean; running: boolean };

const chat = (id: number, over: Partial<Chat> = {}): Chat => ({ id, gid: `g-${id}`, title: "Coach", project_id: 7, role: "lead", retired: false, updated_ms: id, ...over });
/** A message Routine sent: with today's stats. */
const asked = (text: string): Card => ({ seq: 1, kind: "user", text: withContext(text, "Plan: Igor") });
const said = (text: string, seq = 2): Card => ({ seq, kind: "text", markdown: text });

/** A made-up Hub: its projects, chats and their cards; what Routine asked of it. */
class FakeHub {
  projects = [{ id: 7, name: "creators", path: "/h/creators" }];
  chats: Chat[] = [];
  cards = new Map<number, Card[]>();
  calls: string[] = [];
  down = false;
  itemsDown = false;
  sendFails = false;
  noGid = false;
  private last = 100;

  call = async (method: string, path: string, _q?: Record<string, string>, body?: unknown) => {
    this.calls.push(`${method} ${path}`);
    const b = (body ?? {}) as { text?: string; title?: string; project_id?: number };
    if (path === "v1/state") return this.down ? { status: 503, body: { error: "Hub is starting" } } : { status: 200, body: { projects: this.projects, chats: this.chats } as never };
    if (method === "POST" && path === "v1/chats") {
      const c = chat(++this.last, { title: b.title ?? "", project_id: b.project_id ?? null });
      this.chats.push(c);
      this.cards.set(c.id, b.text ? [{ seq: 1, kind: "user", text: b.text }] : []);
      return { status: 200, body: (this.noGid ? { id: c.id } : { id: c.id, gid: c.gid }) as never };
    }
    const m = /^v1\/chats\/(\d+)\/(items|send)$/.exec(path);
    const id = Number(m?.[1]);
    if (!m || !this.chats.some((c) => c.id === id)) return { status: 404, body: { error: "no such chat" } };
    if (m[2] === "items") return this.itemsDown ? { status: 500, body: {} } : { status: 200, body: { items: this.cards.get(id) ?? [], running: false, queued: 0 } as never };
    if (this.sendFails) return { status: 409, body: { error: "not now" } };
    const list = this.cards.get(id) ?? [];
    this.cards.set(id, [...list, { seq: list.length + 1, kind: "user", text: b.text ?? "" }]);
    return { status: 200, body: { ok: true } };
  };

  made = (): number => this.calls.filter((c) => c === "POST v1/chats").length;
  sent = (): string[] => this.calls.filter((c) => c.endsWith("/send"));
}

const KEY = "schedule-fixer:coach-hub";

/** Routine on `hub`; `saved`: its Coach link as an earlier Hub (or this one) left it. The same `dir` again: a restart. */
function routine(hub: FakeHub, saved?: unknown, dir = mkdtempSync(join(tmpdir(), "coach-"))) {
  const file = join(dir, "store.json");
  if (saved !== undefined) writeFileSync(file, JSON.stringify({ [KEY]: JSON.stringify(saved) }));
  const e = createRoutineEngine();
  void e.start?.({ store: null as never, dir, env: {}, changed: () => {}, log: () => {}, call: hub.call });
  const r = async (method: string, path: string, body: unknown = null) => (await e.route({ method, path: path.split("/"), query: [], body, token: "", device: "", global: false } satisfies Call))!;
  return {
    dir,
    r,
    get: async (): Promise<Coach> => (await r("GET", "v1/routine/coach")).body as unknown as Coach,
    say: (text: string) => r("POST", "v1/routine/coach", { text }),
    onDisk: () => JSON.parse((JSON.parse(readFileSync(file, "utf8")) as Record<string, string>)[KEY] ?? "{}") as { gid?: string; chat?: number | null },
  };
}

describe("the Coach's existing chat", () => {
  test("is kept by its saved id and linked for good, beside a newer chat called Coach and another project called creators", async () => {
    const hub = new FakeHub();
    hub.projects.push({ id: 8, name: "creators", path: "/other/creators" });
    hub.chats = [chat(3), chat(50), chat(51, { project_id: 8 })];
    hub.cards.set(3, [asked("hi"), said("Hello.")]);
    for (const id of [50, 51]) hub.cards.set(id, [asked("not yours"), said("Not the Coach.")]);
    const c = routine(hub, { chat: 3, sent: null });
    expect((await c.get()).messages.map((m) => m.text)).toEqual(["hi", "Hello."]);
    expect((await c.say("again")).status).toBe(200);
    expect(hub.sent()).toEqual(["POST v1/chats/3/send"]);
    expect(hub.made()).toBe(0);
    expect(c.onDisk().gid).toBe("g-3");
  });

  test("stays linked when it's renamed, moved to another project or gets another local id", async () => {
    const hub = new FakeHub();
    hub.chats = [chat(3)];
    hub.cards.set(3, [asked("hi")]);
    const a = routine(hub, { chat: 3, sent: null });
    await a.get();
    // Its row is another id now, and the old id is some other chat's.
    hub.projects = [];
    hub.chats = [chat(9, { gid: "g-3", title: "Training", project_id: 2 }), chat(3, { gid: "g-new" })];
    hub.cards = new Map([[9, [asked("hi"), said("Still me.")]], [3, [asked("someone else's")]]]);
    const b = routine(hub, undefined, a.dir);
    expect((await b.get()).messages.map((m) => m.text)).toEqual(["hi", "Still me."]);
    await b.say("more");
    expect(hub.sent()).toEqual(["POST v1/chats/9/send"]);
    expect(hub.made()).toBe(0);
  });
});

describe("a saved id that isn't clearly the Coach's", () => {
  const wrong: [string, (hub: FakeHub) => void][] = [
    ["its chat is gone", (hub) => void (hub.chats = [chat(50)])],
    ["it's a sub-agent's", (hub) => void (hub.chats = [chat(3, { role: "sub" }), chat(50)])],
    ["it's retired", (hub) => void (hub.chats = [chat(3, { retired: true }), chat(50)])],
    ["it has no permanent id", (hub) => void (hub.chats = [chat(3, { gid: "" }), chat(50)])],
    ["Routine never wrote there (the id went to another chat)", (hub) => void hub.cards.set(3, [{ seq: 1, kind: "user", text: "fix the build" }, said("<routine-stats> is only the agent's words here")])],
  ];
  for (const [why, set] of wrong)
    test(`${why}: no chat is guessed, it says so, and only a message starts one`, async () => {
      const hub = new FakeHub();
      hub.chats = [chat(3), chat(50)];
      hub.cards.set(3, [asked("hi")]);
      hub.cards.set(50, [asked("not yours"), said("Not the Coach.")]);
      set(hub);
      const before = hub.chats.map((c) => c.gid);
      const first = routine(hub, { chat: 3, sent: null });
      const v = await first.get();
      expect(v.messages.length).toBe(1);
      expect(v.messages[0]?.text).toContain("still in Projects");
      // Opened again and again, over restarts: the same note, no chat made, nothing written to any.
      let c = first;
      for (let i = 0; i < 3; i++) {
        c = routine(hub, undefined, c.dir);
        expect((await c.get()).messages[0]?.text).toBe(v.messages[0]?.text ?? "");
      }
      expect([hub.made(), hub.sent()]).toEqual([0, []]);
      // One message: one new chat, linked; the old ones are as they were.
      expect((await c.say("start")).status).toBe(200);
      expect((await c.say("again")).status).toBe(200);
      expect([hub.made(), hub.sent()]).toEqual([1, ["POST v1/chats/101/send", "POST v1/chats/101/send"]]);
      expect(hub.chats.map((x) => x.gid)).toEqual([...before, "g-101"]);
      c = routine(hub, undefined, c.dir);
      expect((await c.get()).messages.map((m) => m.text)).toEqual(["start", "again"]);
      expect(hub.made()).toBe(1);
    });

  test("it's decided once: the same id isn't taken later", async () => {
    const hub = new FakeHub();
    hub.chats = [chat(50)];
    const a = routine(hub, { chat: 3, sent: null });
    await a.get();
    hub.chats.push(chat(3));
    hub.cards.set(3, [asked("a later chat with that id")]);
    expect((await routine(hub, undefined, a.dir).get()).messages[0]?.text).toContain("still in Projects");
  });
});

describe("while Hub can't tell", () => {
  test("nothing is decided or made: the chats, or the saved chat's messages, can't be read yet", async () => {
    for (const k of ["down", "itemsDown"] as const) {
      const hub = new FakeHub();
      hub.chats = [chat(3)];
      hub.cards.set(3, [asked("hi"), said("Hello.")]);
      hub[k] = true;
      const c = routine(hub, { chat: 3, sent: null });
      expect((await c.get()).messages).toEqual([]);
      expect((await c.say("x")).status).toBe(503);
      expect([hub.made(), hub.sent()]).toEqual([0, []]);
      hub[k] = false;
      expect((await c.get()).messages.map((m) => m.text)).toEqual(["hi", "Hello."]);
    }
  });
});

describe("a first Coach", () => {
  test("no link saved: a chat called Coach isn't taken; the first message makes one", async () => {
    const hub = new FakeHub();
    hub.chats = [chat(50)];
    hub.cards.set(50, [asked("not yours"), said("Not the Coach.")]);
    const c = routine(hub);
    expect(await c.get()).toMatchObject({ messages: [], ready: true });
    expect(hub.made()).toBe(0);
    await c.say("hi");
    expect([hub.made(), hub.sent()]).toEqual([1, ["POST v1/chats/101/send"]]);
    expect(c.onDisk().gid).toBe("g-101");
  });

  test("two messages at once make one chat", async () => {
    const hub = new FakeHub();
    const c = routine(hub);
    expect((await Promise.all([c.say("one"), c.say("two")])).map((x) => x.status)).toEqual([200, 200]);
    expect([hub.made(), hub.sent().length]).toEqual([1, 2]);
  });

  test("a message that fails after the chat is made doesn't make another, also after a restart", async () => {
    const hub = new FakeHub();
    hub.sendFails = true;
    const a = routine(hub);
    expect((await a.say("hi")).status).toBe(409);
    hub.sendFails = false;
    expect((await routine(hub, undefined, a.dir).say("hi")).status).toBe(200);
    expect(hub.made()).toBe(1);
  });

  test("a chat made on another PC, not listed here yet, is waited for, then used; gone later, it says so", async () => {
    const hub = new FakeHub();
    const call = hub.call;
    let made: Chat | undefined;
    // Its copy comes here later: only its permanent id is known at first.
    hub.call = async (method, path, q, body) => {
      const r = await call(method, path, q, body);
      if (method !== "POST" || path !== "v1/chats") return r;
      made = hub.chats.pop();
      return { status: 200, body: { id: null, gid: made?.gid } as never };
    };
    const a = routine(hub);
    expect((await a.say("hi")).status).toBe(503);
    const b = routine(hub, undefined, a.dir);
    expect((await b.get()).messages).toEqual([]);
    expect((await b.say("hi")).status).toBe(503);
    if (made) hub.chats.push(made);
    expect((await b.say("hi")).status).toBe(200);
    expect([hub.made(), hub.sent()]).toEqual([1, ["POST v1/chats/101/send"]]);
    // Seen once, it's really gone when it's no longer there.
    hub.chats = [];
    expect((await b.get()).messages[0]?.text).toContain("can't tell");
  });

  test("a new chat whose permanent id isn't in the answer is looked up", async () => {
    const hub = new FakeHub();
    hub.noGid = true;
    const c = routine(hub);
    expect((await c.say("hi")).status).toBe(200);
    expect(c.onDisk().gid).toBe("g-101");
  });

  test("two projects called creators: none is picked, and it says so", async () => {
    const hub = new FakeHub();
    hub.projects.push({ id: 8, name: "Creators", path: "/other" });
    const c = routine(hub);
    expect((await c.get()).messages[0]?.text).toContain("More than one project");
    const r = await c.say("hi");
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.body)).toContain("More than one project");
    expect(hub.made()).toBe(0);
    // What it says to do works, also when both folders are called creators.
    hub.projects = [{ id: 7, name: "creators", path: "/h/creators" }, { id: 8, name: "Videos", path: "/other/creators" }];
    expect(await c.get()).toMatchObject({ messages: [], ready: true });
    hub.projects = [{ id: 7, name: "Work", path: "/h/creators" }, { id: 8, name: "Videos", path: "/other/creators" }];
    expect((await c.say("hi")).status).toBe(409);
    hub.projects = [];
    expect(await c.get()).toMatchObject({ messages: [], ready: false });
    expect((await c.say("hi")).status).toBe(404);
  });
});

test("another chat's actions never run: not one called Coach, nor the old chat's in a new one", async () => {
  const act = (n: number): string => `Done.\n\`\`\`sf-action\n{"type":"log","goal":"water","amount":${n}}\n\`\`\``;
  const hub = new FakeHub();
  hub.chats = [chat(3)];
  hub.cards.set(3, [asked("hi"), said("Hello.")]);
  const c = routine(hub, { chat: 3, sent: null });
  await c.r("POST", "v1/routine/act", { act: "plan", id: "basic" });
  const logged = async () => Object.values(((await c.r("GET", "v1/routine")).body as { data: { entries: Record<string, { amount: number }[]> } }).data.entries).flat().map((e) => e.amount);
  await c.get();
  hub.chats.push(chat(60));
  hub.cards.set(60, [asked("x"), said(act(999))]);
  await c.get();
  expect(await logged()).toEqual([]);
  hub.cards.set(3, [asked("hi"), said("Hello."), { seq: 3, kind: "user", text: "drank" }, said(act(250), 4)]);
  await c.get();
  expect(await logged()).toEqual([250]);
  // The Coach's chat is deleted: a new one's first action runs, with the same words at the same place too.
  hub.chats = [chat(60)];
  expect((await c.get()).messages[0]?.text).toContain("still in Projects");
  await c.say("hi");
  hub.cards.set(101, [asked("hi"), said("Hello."), { seq: 3, kind: "user", text: "drank" }, said(act(250), 4)]);
  await c.get();
  expect(await logged()).toEqual([250, 250]);
});

test("an import keeps this PC's Coach and what it logged, whatever the file says", async () => {
  const hub = new FakeHub();
  hub.chats = [chat(3), chat(50)];
  hub.cards.set(3, [asked("hi"), said("Hello.")]);
  hub.cards.set(50, [asked("x"), said("Not the Coach.")]);
  const c = routine(hub, { chat: 3, sent: null });
  await c.r("POST", "v1/routine/act", { act: "plan", id: "basic" });
  await c.get();
  const bundle = (await c.r("GET", "v1/routine/export")).body as { items: Record<string, string> };
  for (const link of [{ chat: 50, sent: null }, { chat: 50, gid: "g-50", sent: null }]) {
    const items = { ...bundle.items, [KEY]: JSON.stringify(link), "schedule-fixer:coach-actions": JSON.stringify({ baselined: true, done: {} }) };
    expect((await c.r("POST", "v1/routine/import", { text: JSON.stringify({ ...bundle, items }), confirm: true })).status).toBe(200);
    expect((await c.get()).messages.map((m) => m.text)).toEqual(["hi", "Hello."]);
  }
  expect(c.onDisk().gid).toBe("g-3");
  // Nor does an import on a Hub with no Coach bring one.
  const d = routine(hub);
  await d.r("POST", "v1/routine/import", { text: JSON.stringify({ ...bundle, items: { ...bundle.items, [KEY]: JSON.stringify({ chat: 50, gid: "g-50", sent: null }) } }), confirm: true });
  expect((await d.get()).messages).toEqual([]);
});
