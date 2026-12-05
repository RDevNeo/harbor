import { describe, expect, test } from "bun:test";
import { type Rows, syncKeyed, syncRows } from "../src/modelsync.ts";
import { drawFrom, drawnIds, refreshed, settled, timelineKey, unreadAt, unreadElsewhere, windowStart, withOlder } from "../src/tabs/persons/chatwindow.ts";
import { CHAT_PAGE, chatRows, type ChatJson, type MsgJson, type OutJson } from "../src/tabs/persons/view.ts";

const T = Date.parse("2026-11-28T12:00:00Z");
const msg = (n: number, over: Partial<MsgJson> = {}): MsgJson => ({ id: `m${n}`, fromMe: false, text: `text ${n}`, at: new Date(T + n * 1000).toISOString(), edited: false, subject: null, threadId: null, status: null, voice: false, embed: false, reply: null, files: [], ...over });
const span = (a: number, b: number): MsgJson[] => Array.from({ length: b - a }, (_, i) => msg(a + i));
const out = (key: string, text: string, over: Partial<OutJson> = {}): OutJson => ({ key, text, status: "sending", error: null, at: new Date(T + 900_000).toISOString(), subject: null, files: [], ...over });
const chat = (messages: MsgJson[], over: Partial<ChatJson> = {}): ChatJson => ({
  person: { id: "p", name: "Ana", initials: "A", color: "", avatar: null, avatarPath: null, presence: null, status: null },
  account: null, accounts: [{ id: "a:1", kind: "discord", label: "Discord" }], peer: "1", typing: null, more: true, unreadFrom: null, messages, outgoing: [], ai: [], ...over,
});
const ids = (c: ChatJson | null): string[] => (c?.messages ?? []).map((m) => m.id);

/** An ArrayModel whose rows are elements: each keeps its number while the window would keep its element. */
function elements() {
  const rows: string[] = [];
  const els: number[] = [];
  let made = 0;
  let sets = 0;
  const model: Rows<string> = {
    get length() {
      return rows.length;
    },
    rowData: (i) => rows[i],
    setRowData: (i, v) => {
      rows[i] = v;
      sets++;
    },
    remove: (i, n) => {
      rows.splice(i, n);
      els.splice(i, n);
    },
    splice: (i, del, ...add) => {
      rows.splice(i, del, ...add);
      els.splice(i, del, ...add.map(() => ++made));
    },
  };
  return { model, rows, of: (id: string) => els[rows.indexOf(id)], sets: () => sets };
}

describe("syncKeyed", () => {
  test("a row gone at the top and one new at the end: the others keep their elements (syncRows gave each the next one's)", () => {
    const was = ["a", "b", "c", "d", "e"];
    const now = ["b", "c", "d", "e", "f"];
    const old = elements();
    syncRows(old.model, was);
    const oldC = old.of("c");
    syncRows(old.model, now);
    expect(old.of("c")).not.toBe(oldC);

    const m = elements();
    const keys: string[] = [];
    syncKeyed(m.model, keys, was, was);
    const c = m.of("c");
    syncKeyed(m.model, keys, now, now);
    expect(m.rows).toEqual(now);
    expect(keys).toEqual(now);
    expect(m.of("c")).toBe(c);
    expect(m.sets()).toBe(0);
  });

  test("one key, another row: set in place (a row being sent becomes its message)", () => {
    const m = elements();
    const keys: string[] = [];
    syncKeyed(m.model, keys, ["a", "sending"], ["a", "o1"]);
    const el = m.of("sending");
    syncKeyed(m.model, keys, ["a", "message"], ["a", "o1"]);
    expect(m.of("message")).toBe(el);
    expect(m.sets()).toBe(1);
  });

  test("any change ends as asked, rows that only stay aren't touched, keys may come twice", () => {
    let seed = 7;
    const rnd = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    const m = elements();
    const keys: string[] = [];
    let was: string[] = [];
    for (let k = 0; k < 400; k++) {
      const now = was.filter(() => rnd(5) > 0);
      for (let i = rnd(6); i > 0; i--) now.splice(rnd(now.length + 1), 0, `r${rnd(60)}`);
      if (rnd(8) === 0 && now.length > 2) now.push(now.shift()!);
      syncKeyed(m.model, keys, now, now);
      expect(m.rows).toEqual(now);
      expect(keys.length).toBe(now.length);
      was = now;
    }
    expect(m.sets()).toBe(0);
    syncKeyed(m.model, keys, [], []);
    expect(m.rows).toEqual([]);
    expect(keys).toEqual([]);
  });
});

describe("the rows drawn", () => {
  const draw = (c: ChatJson, drawn: string[]) => {
    const rows = chatRows(c, T);
    const start = windowStart(rows, drawn);
    return { rows: rows.slice(start).map((r) => r.id), drawn: drawnIds(rows, start), start, all: rows };
  };

  test("messages that come in drop none above (slice(-shown) dropped one for each)", () => {
    const a = draw(chat(span(0, 100)), []);
    expect(a.drawn).toHaveLength(CHAT_PAGE);
    expect(a.drawn[0]).toBe("m60");
    const b = draw(chat(span(0, 103)), a.drawn);
    expect(b.rows.slice(0, a.rows.length)).toEqual(a.rows);
    expect(b.rows.slice(a.rows.length)).toEqual(["m100", "m101", "m102"]);
  });

  test("let go ([]): the newest page again; a chat that came in short fills up", () => {
    expect(draw(chat(span(0, 200)), []).drawn).toHaveLength(CHAT_PAGE);
    const few = draw(chat(span(95, 100)), []);
    expect(draw(chat(span(0, 100)), few.drawn).drawn).toHaveLength(CHAT_PAGE);
  });

  test("the top one deleted: the next one is the top; none left: the newest page", () => {
    const a = draw(chat(span(0, 100)), []);
    expect(draw(chat([...span(0, 60), ...span(61, 110)]), a.drawn).drawn[0]).toBe("m61");
    expect(draw(chat(span(500, 600)), a.drawn).drawn[0]).toBe("m560");
  });

  test("a page more, and a row jumped to: from there on, the lines over it too", () => {
    const a = draw(chat(span(0, 100)), []);
    const b = draw(chat(span(0, 100)), drawFrom(a.all, a.drawn, a.start - CHAT_PAGE));
    expect(b.start).toBe(a.start - CHAT_PAGE);
    const top = draw(chat(span(0, 100)), drawFrom(a.all, a.drawn, -5));
    expect(top.rows[0]!.startsWith("d")).toBe(true);
    expect(top.rows).toHaveLength(101);
    // the day line goes up with older messages of its day: the window doesn't
    const older = draw(chat([msg(-2), msg(-1), ...span(0, 100)]), top.drawn);
    expect(older.drawn[0]).toBe("m0");
  });
});

describe("a live refresh over older pages", () => {
  test("older pages stay; edits and deletions in what it covers are applied", () => {
    const prev = chat(span(0, 60), { more: false });
    const next = chat([...span(20, 30), ...span(31, 61)].map((m) => (m.id === "m25" ? { ...m, text: "edited" } : m)));
    const c = refreshed(prev, next, true);
    expect(ids(c)).toEqual([...span(0, 30), ...span(31, 61)].map((m) => m.id));
    expect(c.messages.find((m) => m.id === "m25")?.text).toBe("edited");
    // the start was reached: it isn't asked for again
    expect(c.more).toBe(false);
  });

  test("no message in common: the older ones go, no hidden gap", () => {
    expect(ids(refreshed(chat(span(0, 60)), chat(span(200, 250)), true))[0]).toBe("m200");
  });

  test("no older page read, another person or other chats: as the engine says", () => {
    const prev = chat(span(0, 60));
    expect(ids(refreshed(prev, chat(span(20, 60)), false))[0]).toBe("m20");
    expect(ids(refreshed(prev, chat(span(20, 60), { accounts: [] }), true))[0]).toBe("m20");
    expect(ids(refreshed(null, chat(span(20, 60)), true))[0]).toBe("m20");
  });

  test("another account of a service picked: another timeline, nothing of the one before stays", () => {
    const accounts = [{ id: "igor:1", kind: "discord", label: "Discord · Igor" }, { id: "fagner:1", kind: "discord", label: "Discord · Fagner", unread: 2 }, { id: "wa:55", kind: "whatsapp", label: "WhatsApp" }];
    const igor = chat(span(0, 60), { accounts, shown: ["igor:1", "wa:55"] });
    const fagner = chat([...span(30, 40), ...span(100, 110)], { accounts, shown: ["fagner:1", "wa:55"] });
    expect(timelineKey(igor)).not.toBe(timelineKey(fagner));
    // the same chats in another order, or an engine without `shown` (every chat): the same timeline as before
    expect(timelineKey(igor)).toBe(timelineKey({ ...igor, shown: ["wa:55", "igor:1"] }));
    expect(timelineKey(chat([], { accounts }))).toBe(timelineKey(chat([], { accounts: [...accounts].reverse() })));
    // older pages of the other timeline aren't kept, even with messages in common (their WhatsApp shows in both)
    expect(ids(refreshed(igor, fagner, true))).toEqual(ids(fagner));
    // the picker's count: unread on the chats not shown
    expect(unreadElsewhere(igor)).toBe(2);
    expect(unreadElsewhere(fagner)).toBe(0);
    expect(unreadElsewhere(chat([], { accounts }))).toBe(0);
  });

  test("an older page lands on the chat as it is now, with it or without it", () => {
    const page = { messages: span(0, 20), more: true };
    expect(ids(withOlder(chat(span(20, 62)), "m20", page))).toEqual(span(0, 62).map((m) => m.id));
    expect(ids(withOlder(chat(span(0, 62)), "m20", page))).toEqual(span(0, 62).map((m) => m.id));
    // the message it was asked before is gone (a gap): not put above
    expect(withOlder(chat(span(200, 250)), "m20", page)).toBeNull();
    expect(withOlder(chat(span(20, 60)), "m20", { messages: [], more: true })?.more).toBe(false);
  });
});

describe("a row being sent and its message", () => {
  const mine = (n: number, text: string): MsgJson => msg(n, { fromMe: true, text });

  test("the echo first, then the row goes: one row all along, under one key", () => {
    const a = chat(span(0, 3), { outgoing: [out("k", "hi")] });
    const b = chat([...span(0, 3), mine(3, "hi")], { outgoing: [out("k", "hi")] });
    const s = settled(a, b);
    expect([...s]).toEqual([["m3", "ok"]]);
    expect(chatRows(b, T, new Set(), s).filter((r) => r.kind === "out")).toEqual([]);
    const c = chat([...span(0, 3), mine(3, "hi")]);
    expect([...settled(b, c, s)]).toEqual([["m3", "ok"]]);
  });

  test("it joins my last message as the one it becomes does (its gap doesn't change)", () => {
    const at = { at: new Date(T + 4000).toISOString() };
    const sending = chatRows(chat([mine(3, "a")], { outgoing: [out("k", "hi", at)] }), T).find((r) => r.kind === "out");
    const there = chatRows(chat([mine(3, "a"), mine(4, "hi")]), T).find((r) => r.id === "m4");
    expect(sending?.first).toBe(false);
    expect(there?.first).toBe(false);
  });

  test("both at once, the text as the platform wrote it; two alike go in order", () => {
    const a = chat(span(0, 3), { outgoing: [out("k", "hi **you**")] });
    expect([...settled(a, chat([...span(0, 3), mine(3, "hi you")]))]).toEqual([["m3", "ok"]]);
    const two = chat([], { outgoing: [out("a", "ok"), out("b", "ok")] });
    expect([...settled(two, chat([mine(1, "ok"), mine(2, "ok")]))]).toEqual([["m1", "oa"], ["m2", "ob"]]);
  });

  test("theirs, an older one of mine, another text or a failed row isn't it", () => {
    const a = chat([mine(0, "hi")], { outgoing: [out("k", "hi")] });
    expect(settled(a, chat([mine(0, "hi"), msg(1, { text: "hi" })], { outgoing: [out("k", "hi")] })).size).toBe(0);
    expect(settled(a, chat([mine(0, "hi"), mine(1, "other")], { outgoing: [out("k", "hi")] })).size).toBe(0);
    const failed = chat([mine(0, "hi"), mine(1, "hi")], { outgoing: [out("k", "hi", { status: "failed" })] });
    expect(settled(a, failed).size).toBe(0);
    expect(settled(a, failed, new Map([["m1", "ok"]])).size).toBe(0);
  });
});

test("the unread line stays where the chat opened; a message received on screen brings none", () => {
  expect(unreadAt(null, "m5", true)).toBe("m5");
  expect(unreadAt("m5", null, false)).toBe("m5");
  expect(unreadAt(null, "m9", false)).toBe(null);
  expect(unreadAt("m5", "m9", true)).toBe("m9");
  expect(unreadAt("m5", null, true)).toBe("m5");
});
