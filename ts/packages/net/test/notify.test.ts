import { describe, expect, test } from "bun:test";
import { MemKv } from "../src/kv.ts";
import {
  aliveNotes,
  asks,
  defaultPrefs,
  Desktop,
  excerpt,
  hm,
  loadPrefs,
  meshNotes,
  newNote,
  Notes,
  Notifier,
  noteJson,
  notesWire,
  parseNotes,
  phoneWants,
  forPhone,
  prefsOn,
  prRefreshDue,
  quietAt,
  savePrefs,
  type NotifyProc,
  type PrItem,
} from "../src/notify.ts";
import { wire } from "../src/wire.ts";
import { personal } from "../src/guest.ts";
import { notify as osNotify } from "@harbor/os";

function note(kind: string, key: string, title: string) {
  return newNote({ kind, key, title });
}

describe("notify", () => {
  test("notes_coalesce_per_key", () => {
    const n = new Notes();
    const [, start] = n.since(0);
    const a = n.push(note("done", "chat:1", "api finished"));
    const b = n.push(note("done", "chat:1", "api finished again"));
    n.push(note("ci", "ci:repo", "CI failed"));
    const [all, last] = n.since(start);
    expect(all.length).toBe(2);
    expect(b.id).toBeGreaterThan(a.id);
    expect(last).toBeGreaterThanOrEqual(b.id);
    expect(all[0]?.count).toBe(2);
    expect(all[0]?.title).toBe("api finished again");
    expect(n.since(last)[0].length).toBe(0);
    expect(n.since(last + 1000)[0].length).toBe(2);
    n.push(note("input", "chat:2", "api needs you"));
    const c = n.push(note("done", "chat:2", "api finished"));
    expect([c.kind, c.title, c.count]).toEqual(["input", "api needs you", 2]);
  });

  test("coalescing lasts 90 seconds; the list keeps a day and 200", () => {
    let t = 1000;
    const n = new Notes({ clock: () => t });
    n.push(note("done", "k", "a"));
    t += 89;
    expect(n.push(note("done", "k", "b")).count).toBe(2);
    t += 90;
    expect(n.push(note("done", "k", "c")).count).toBe(1);
    t += 24 * 3600 + 1;
    n.push(note("done", "other", "d"));
    expect(n.since(0)[0].map((x) => x.title)).toEqual(["d"]);
    for (let i = 0; i < 250; i++) n.push(note("done", `k${i}`, "x"));
    expect(n.since(0)[0].length).toBe(200);
  });

  test("ids start at the start time in ms", () => {
    const n = new Notes({ startMs: 1_761_600_000_000 });
    expect(n.last()).toBe(1_761_600_000_000);
    expect(n.push(note("done", "a", "x")).id).toBe(1_761_600_000_001);
    expect(n.push(note("done", "b", "x")).id).toBe(1_761_600_000_002);
    expect(new Notes().last()).toBeGreaterThan(1_761_600_000_000);
  });

  test("waiting_returns_when_one_comes", async () => {
    const n = new Notes();
    const [, last] = n.since(0);
    const got = n.wait(last, 5000);
    setTimeout(() => n.push(note("done", "chat:1", "x")), 100);
    expect((await got)[0].length).toBe(1);
    const t0 = Date.now();
    expect((await n.wait(n.since(0)[1], 200))[0]).toEqual([]);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(190);
  });

  test("/v1/alive since and wait_ms", async () => {
    const n = new Notes();
    expect(await aliveNotes(n, {})).toBeNull();
    expect(await aliveNotes(n, { since: -1 })).toBeNull();
    const first = await aliveNotes(n, { since: 0, wait_ms: 5000 });
    expect(JSON.parse(wire(first))).toEqual({ notes: [], last: n.last() });
    const start = n.last();
    n.push(note("done", "chat:1", "x"));
    const got = JSON.parse(wire(await aliveNotes(n, { since: start }))) as { notes: { id: number }[]; last: number };
    expect(got.notes.length).toBe(1);
    expect(got.last).toBe(n.last());
    const t0 = Date.now();
    const none = JSON.parse(wire(await aliveNotes(n, { since: n.last(), wait_ms: 150 }))) as { notes: unknown[] };
    expect(none.notes).toEqual([]);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(140);
    const waiting = aliveNotes(n, { since: n.last(), wait_ms: 5000 });
    setTimeout(() => n.push(note("input", "chat:2", "y")), 50);
    expect((JSON.parse(wire(await waiting)) as { notes: unknown[] }).notes.length).toBe(1);
    const future = JSON.parse(wire(await aliveNotes(n, { since: n.last() + 1000 }))) as { notes: unknown[] };
    expect(future.notes.length).toBe(2);
  });

  test("questions_and_excerpts", () => {
    expect(asks("Done.\n\nShould I also update the docs?")).toBe(true);
    expect(asks("Which one do you want: **A** or **B?**")).toBe(true);
    expect(asks("Fixed it. Tests pass.")).toBe(false);
    expect(asks("Is it ok? Yes.\n\nShipped.")).toBe(false);
    expect(excerpt("First part.\n\n## Summary\n- **Fixed** the `parser`")).toBe("Summary Fixed the parser");
    expect([...excerpt("x".repeat(500))].length).toBeLessThanOrEqual(160);
    expect(excerpt("é".repeat(200))).toBe(`${"é".repeat(159)}…`);
  });

  test("the_mesh_gets_only_this_pcs_own_notes", () => {
    const n = new Notes();
    const start = n.last();
    n.push(note("done", "chat:1", "a"));
    n.push(note("pc", "pc:x", "x went offline"));
    n.relay("desk", [note("done", "chat:2", "b")]);
    const [own] = n.ownSince(start);
    expect(own.map((x) => x.key)).toEqual(["chat:1"]);
    expect(n.since(start)[0].length).toBe(3);
    expect(n.since(start)[0][2]?.from).toBe("desk");
  });

  test("/mesh/v1/notes and relayed notes on the wire", () => {
    const n = new Notes();
    expect(JSON.parse(wire(meshNotes(n, null)))).toEqual({ notes: [], last: n.last() });
    const start = n.last();
    n.push(newNote({ kind: "done", key: "chat:1", title: "a", chat: "g1", reply: true }));
    n.push(note("pc", "pc:x", "x"));
    expect(JSON.parse(wire(meshNotes(n, "0")))).toEqual({ notes: [], last: n.last() });
    const got = JSON.parse(wire(meshNotes(n, String(start)))) as { notes: Record<string, unknown>[] };
    expect(got.notes.map((x) => x.key)).toEqual(["chat:1"]);
    const text = wire(notesWire(n.since(start)[0].slice(0, 1), 5));
    expect(text).toContain('"away":false,"body":"","chat":"g1","count":1,"id":');
    expect(Object.keys(noteJson(newNote({ kind: "k" })) as object)).toEqual(["id", "at", "kind", "key", "title", "body", "count", "away", "reply"]);
    const back = parseNotes((JSON.parse(text) as { notes: unknown }).notes);
    expect(back[0]).toMatchObject({ key: "chat:1", chat: "g1", reply: true, url: "", from: "" });
    expect(parseNotes("x")).toEqual([]);
    const m = new Notes();
    m.relay("laptop", back);
    expect(m.since(0)[0][0]?.from).toBe("laptop");
  });

  test("prefs_and_quiet_hours", () => {
    const p = defaultPrefs();
    expect(prefsOn(p, "done") && prefsOn(p, "input") && !prefsOn(p, "agent")).toBe(true);
    expect(quietAt(p, 23 * 60)).toBe(false);
    p.quiet = true;
    expect(quietAt(p, 23 * 60) && quietAt(p, 3 * 60) && !quietAt(p, 12 * 60)).toBe(true);
    p.quiet_from = "13:00";
    p.quiet_to = "14:30";
    expect(quietAt(p, 13 * 60 + 10) && !quietAt(p, 14 * 60 + 30)).toBe(true);
    expect(hm("7:05")).toBe(425);
    expect(hm("25:00")).toBeNull();
    expect(hm("nope")).toBeNull();
  });

  test("prefs are kept in kv notify", () => {
    const kv = new MemKv();
    expect(loadPrefs(kv)).toEqual(defaultPrefs());
    const p = { ...defaultPrefs(), kinds: { agent: true, ci: false }, quiet: true, away_only: true };
    savePrefs(kv, p);
    expect(kv.get("notify")).toBe('{"kinds":{"agent":true,"ci":false},"quiet":true,"quiet_from":"22:00","quiet_to":"07:00","away_only":true}');
    expect(loadPrefs(kv)).toEqual({ ...p, quiet: false, away_only: false });
    kv.set("notify", "{bad");
    expect(loadPrefs(kv)).toEqual(defaultPrefs());
    expect(prefsOn(p, "agent")).toBe(true);
    expect(prefsOn(p, "ci")).toBe(false);
    expect(prRefreshDue({ prefs: p, phonesPaired: false, loading: false, now: 700, last: 0, ghInstalled: true })).toBe(false);
    expect(prRefreshDue({ prefs: p, phonesPaired: true, loading: false, now: 700, last: 0, ghInstalled: true })).toBe(true);
    expect(prRefreshDue({ prefs: p, phonesPaired: true, loading: false, now: 500, last: 0, ghInstalled: true })).toBe(false);
  });

  interface Fake {
    args: string[];
    proc: NotifyProc;
    say(line: string): void;
    end(): void;
    killed: boolean;
  }

  function fakeSend() {
    const runs: Fake[] = [];
    const send = (args: string[]): NotifyProc => {
      const queue: string[] = [];
      let wake: (() => void) | null = null;
      let ended = false;
      let exit: () => void = () => {};
      const exited = new Promise<void>((r) => (exit = r));
      const lines: AsyncIterable<string> = {
        [Symbol.asyncIterator]: () => ({
          async next() {
            while (queue.length === 0 && !ended) await new Promise<void>((r) => (wake = r));
            const v = queue.shift();
            return v === undefined ? { done: true, value: undefined } : { done: false, value: v };
          },
        }),
      };
      const fake: Fake = {
        args,
        say: (l) => {
          queue.push(l);
          wake?.();
        },
        end: () => {
          ended = true;
          wake?.();
          exit();
        },
        killed: false,
        proc: { pid: 100 + runs.length, lines, kill: () => (fake.killed = true), exited },
      };
      runs.push(fake);
      return fake.proc;
    };
    return { runs, send };
  }

  test("seen: a chat looked at or a person read takes their notifications away, on phones and this desktop", async () => {
    const { runs, send } = fakeSend();
    const closed: number[] = [];
    const d = new Desktop({ send, close: (id) => closed.push(id), localMinute: () => 12 * 60 });
    const notes = new Notes({ clock: () => 1000 });
    const notifier = new Notifier({ notes, desktop: d });
    // nothing was posted for it: nothing to take away
    notifier.seenChat("g");
    expect(notes.since(0)[0].map((n) => n.kind)).toEqual([]);
    notifier.post("input", "chat:g", "api needs you", "Which one?", "g", true);
    runs[0]?.say("7");
    await new Promise((r) => setTimeout(r, 0));
    notifier.post("input", "secret:g:k1", "api asks for a key", "", "g", false);
    runs[1]?.say("8");
    await new Promise((r) => setTimeout(r, 0));
    notifier.post("input", "chat:other", "other needs you", "", "other", true);
    runs[2]?.say("9");
    await new Promise((r) => setTimeout(r, 0));
    notifier.seenChat("g");
    expect(closed.sort()).toEqual([7, 8]);
    expect(runs[0]?.killed && runs[1]?.killed).toBe(true);
    expect(runs[2]?.killed).toBe(false);
    const seen = notes.since(0)[0].filter((n) => n.kind === "seen");
    expect(seen.map((n) => [n.key, n.chat])).toEqual([["seen:chat:g", "g"]]);
    // opened again (every frame it's on screen): no second note until something new is posted for it
    notifier.seenChat("g");
    expect(notes.since(0)[0].filter((n) => n.kind === "seen").length).toBe(1);
    // a person: their conversation goes once read; it stays on this PC (not the mesh's)
    notifier.seenPerson("p1");
    notifier.notePerson({ id: "p1", name: "Ana", section: "personal", account: "a:1", channel: "whatsapp", pic: "", color: "#000000", lines: [{ id: "m1", text: "hi", at: 1 }] });
    notifier.seenPerson("p1");
    notifier.seenPerson("p1");
    expect(notes.since(0)[0].filter((n) => n.kind === "seen").map((n) => n.key)).toEqual(["seen:chat:g", "seen:person:p1"]);
    expect(notes.ownSince(0)[0].map((n) => n.key)).not.toContain("seen:person:p1");
    expect(notes.ownSince(0)[0].map((n) => n.key)).toContain("seen:chat:g");
    for (const r of runs) r.end();
    await d.idle();
  });

  test("SpokEnvios on a phone app without its channel: sent as an \"input\" it already posts; owner-only, never to the mesh", async () => {
    const notes = new Notes({ clock: () => 1000 });
    const notifier = new Notifier({ notes });
    notifier.post("envios", "envios:chat:o1", "Meoow Store · order #7", "Ana: oi", "", false, "https://www.spokpay.com/store/s/orders/7");
    const old = (await aliveNotes(notes, { since: 1, wait_ms: 0 })) as { notes: { kind: string; url: string; chat?: string }[] };
    expect(old.notes.map((n) => [n.kind, n.url, n.chat])).toEqual([["input", "https://www.spokpay.com/store/s/orders/7", undefined]]);
    const fresh = (await aliveNotes(notes, { since: 1, wait_ms: 0, kinds: ["input", "limit", "pc", "person", "envios"] })) as { notes: { kind: string }[] };
    expect(fresh.notes.map((n) => n.kind)).toEqual(["envios"]);
    expect(forPhone([{ kind: "person", key: "person:x" }], undefined)).toEqual([{ kind: "person", key: "person:x" }]);
    expect(personal({ kind: "envios", key: "envios:late:o1" })).toBe(true);
    expect(personal({ kind: "input", key: "envios:late" })).toBe(true);
    expect(notes.ownSince(1)[0]).toEqual([]);
  });

  test("SpokEnvios: rings on phones, and a click on its popup opens the order's page", async () => {
    expect(phoneWants("envios", "envios:late:o1")).toBe(true);
    const { runs, send } = fakeSend();
    const opened: string[] = [];
    const d = new Desktop({ send, localMinute: () => 12 * 60, openUrl: (u) => opened.push(u) });
    const notes = new Notes();
    const notifier = new Notifier({ notes, desktop: d });
    notifier.post("envios", "envios:late:o1", "Order #12 waiting 2 h 05 min", "Meoow Store · paid 2 h 05 min ago", "", false, "https://www.spokpay.com/store/s1/orders/12");
    const [n] = notes.since(0)[0];
    expect(n?.phone).toBe(true);
    expect(n?.url).toBe("https://www.spokpay.com/store/s1/orders/12");
    expect(runs[0]?.args).toEqual(["-a", "Hub", "-p", "-u", "normal", "-A", "default=Open", "Order #12 waiting 2 h 05 min", "Meoow Store · paid 2 h 05 min ago"]);
    runs[0]?.say("5");
    runs[0]?.say("default");
    runs[0]?.end();
    await d.idle();
    expect(opened).toEqual(["https://www.spokpay.com/store/s1/orders/12"]);
    expect(d.takeOpen()).toEqual([]);
    // off in Settings › Notifications: no popup here (the phones still get the note)
    d.prefs = { ...d.prefs, kinds: { envios: false } };
    notifier.post("envios", "envios:chat:o2", "Meoow Store · order #13", "Ana: cadê?", "", false, "https://www.spokpay.com/store/s1/orders/13");
    expect(runs.length).toBe(1);
    expect(notes.since(0)[0].length).toBe(2);
  });

  test("the desktop popup: settings, replacing quietly, a click opens the chat", async () => {
    const { runs, send } = fakeSend();
    let t = 0;
    const d = new Desktop({ send, mono: () => t, localMinute: () => 12 * 60 });
    const notifier = new Notifier({ notes: new Notes(), desktop: d });
    notifier.post("input", "chat:g", "api needs you", "Which one?", "g", true);
    expect(runs[0]?.args).toEqual(["-a", "Hub", "-p", "-u", "critical", "-A", "default=Open", "api needs you", "Which one?"]);
    runs[0]?.say("7");
    await new Promise((r) => setTimeout(r, 0));
    t = 10_000;
    notifier.post("input", "chat:g", "api needs you", "again", "g", true);
    expect(runs[0]?.killed).toBe(true);
    expect(runs[1]?.args).toEqual([
      "-a", "Hub", "-p", "-u", "critical", "--replace-id=7", "-h", "boolean:suppress-sound:true", "-h", "boolean:transient:true", "-A", "default=Open", "api needs you (2)", "again",
    ]);
    runs[1]?.say("7");
    runs[1]?.say("default");
    runs[1]?.end();
    runs[0]?.end();
    await d.idle();
    expect(d.takeOpen()).toEqual(["g"]);
    expect(d.takeOpen()).toEqual([]);

    d.focused = true;
    notifier.post("done", "chat:h", "x finished", "", "h", true);
    expect(runs.length).toBe(2);
    d.focused = false;
    notifier.post("agent", "chat:s", "sub finished", "", "s", true);
    expect(runs.length).toBe(2);
    d.prefs = { ...defaultPrefs(), quiet: true, quiet_from: "11:00", quiet_to: "13:00" };
    notifier.post("done", "chat:q", "quiet", "", "", false);
    expect(runs.length).toBe(2);
    d.prefs = { ...defaultPrefs(), away_only: true };
    d.frame(true, true);
    expect(d.atPc()).toBe(true);
    d.frame(false, false);
    notifier.post("done", "chat:r", "away?", "", "", false);
    expect(runs.length).toBe(3);
    expect(runs[2]?.args).toEqual(["-a", "Hub", "-p", "-u", "normal", "away?", ""]);
  });

  test("a note records whether the user was away", () => {
    const notes = new Notes();
    const d = new Desktop({ send: () => null, clock: () => 1000 });
    const n = new Notifier({ notes, desktop: d });
    d.frame(true, true);
    d.atPcAt = 1000 - 119;
    n.post("done", "a", "t", "x".repeat(300), "", false);
    n.push(newNote({ kind: "done", key: "b" }), false);
    d.atPcAt = 1000 - 120;
    n.push(newNote({ kind: "done", key: "c" }), false);
    const [all] = notes.since(0);
    expect(all.map((x) => x.away)).toEqual([false, false, true]);
    expect([...(all[0]?.body ?? "")].length).toBe(240);
  });

  test("events become notes", () => {
    const notes = new Notes();
    const n = new Notifier({ notes });
    const chat = { gid: "g1", title: "Fix login", name: "tests", home: "", project: "harbor" };
    n.noteTurn(chat, false, false, "Done.\n\nShould I ship it?");
    n.noteTurn({ ...chat, gid: "g2" }, false, true, "boom");
    n.noteTurn({ ...chat, gid: "g3" }, true, false, "");
    n.noteTurn({ ...chat, gid: "g4", project: null, title: "" }, false, false, "ok");
    n.noteTurn({ ...chat, gid: "g5", home: "ts:other" }, false, false, "ok");
    n.noteTurn({ ...chat, gid: "" }, false, false, "ok");
    n.noteTurn(null, false, false, "ok");
    const got = notes.since(0)[0].map((x) => [x.kind, x.key, x.title, x.body, x.chat, x.reply]);
    expect(got).toEqual([
      ["input", "chat:g1", "Fix login needs you", "harbor · Should I ship it?", "g1", true],
      ["done", "chat:g2", "Fix login stopped with an error", "harbor · boom", "g2", true],
      ["agent", "chat:g3", "tests finished", "harbor", "g3", true],
      ["done", "chat:g4", "A chat finished", "ok", "g4", true],
    ]);

    const m = new Notes();
    const l = new Notifier({ notes: m });
    l.noteLimit({ gid: "g", title: "Fix", home: "" }, "claude", "Claude", true, "resets at 5");
    l.noteLimit({ gid: "g", title: "Fix", home: "" }, "claude", "Claude", false, "resets at 5");
    l.noteLimit({ gid: "g", title: "Fix", home: "x" }, "claude", "Claude", false, "ignored");
    l.noteResumed({ gid: "g", title: "Fix" }, "claude2", "Claude 2", "continuing", false);
    expect(m.since(0)[0].map((x) => [x.kind, x.key, x.title, x.body, x.act])).toEqual([
      ["input", "chat:g", "Fix waits for you", "Claude: resets at 5", "continue"],
      ["limit", "limit:claude", "Claude hit its usage limit", "Fix: resets at 5", ""],
      ["limit", "limit:claude2", "Claude 2: usage limit reset", "Fix · continuing", ""],
    ]);
  });

  test("the phone rings only for a limit hit, a PC gone, an agent that needs you and a person's message", () => {
    const notes = new Notes();
    const n = new Notifier({ notes });
    n.noteLimit({ gid: "g", title: "Fix", home: "" }, "claude", "Claude", false, "resets at 5");
    n.noteResumed({ gid: "g", title: "Fix" }, "claude2", "Claude 2", "continuing", true);
    n.post("limit", "warn:claude", "Usage warning", "80%", "", false);
    n.post("limit", "limit:claude3", "Usage cap reached", "paused", "", false);
    n.post("pc", "deliver:a.png", "a.png", "saved", "", false);
    n.post("pc", "providers:me", "Claude Code updated", "", "", false);
    const pc = (online: boolean) => [{ id: "ts:a", name: "Acer", online }];
    n.notePeers(pc(true), true);
    n.notePeers(pc(false), true);
    const got = notes.since(0)[0].map((x) => [x.key, x.phone]);
    expect(got).toEqual([
      ["limit:claude", true],
      ["limit:claude2", false],
      ["warn:claude", false],
      ["limit:claude3", true],
      ["deliver:a.png", false],
      ["providers:me", false],
      ["pc:ts:a", true],
    ]);
    // on the wire only when false
    const wired = notes.since(0)[0].map((x) => (noteJson(x) as { phone?: boolean }).phone);
    expect(wired).toEqual([undefined, false, false, undefined, false, false, undefined]);
    expect(parseNotes(notes.since(0)[0].map(noteJson)).map((x) => x.phone)).toEqual(got.map((x) => x[1] as boolean));
  });

  test("a person's messages: one note per burst, each line kept, phones only, not relayed to the mesh", () => {
    const notes = new Notes();
    let popped = 0;
    const desktop = new Desktop({ send: () => (popped++, null) });
    const n = new Notifier({ notes, desktop });
    const who = { id: "p_1", name: "Ana Souza", section: "stores", account: "stores:123", channel: "discord", pic: "", color: "#10b981" };
    n.notePerson({ ...who, lines: [{ id: "m1", text: "Oi Igor!", at: 100 }, { id: "m2", text: "Tudo bem?", at: 101 }] });
    n.notePerson({ ...who, lines: [{ id: "m3", text: "A loja caiu", at: 102 }] });
    n.notePerson({ ...who, lines: [] });
    const [got] = notes.since(0);
    expect(got.map((x) => [x.kind, x.key, x.title, x.body, x.count])).toEqual([
      ["person", "person:p_1:m1", "Ana Souza", "Tudo bem?", 1],
      ["person", "person:p_1:m3", "Ana Souza", "A loja caiu", 1],
    ]);
    expect(popped).toBe(0);
    const wire = JSON.parse(JSON.stringify(noteJson(got[0]!))) as unknown;
    expect(parseNotes([wire])[0]!.person).toEqual({ ...who, lines: [{ id: "m1", text: "Oi Igor!", at: 100 }, { id: "m2", text: "Tudo bem?", at: 101 }] });
    expect(notes.ownSince(1)[0]).toEqual([]);
  });

  test("a store writing in its SpokPay chat also pops up on this desktop, unless turned off", () => {
    const notes = new Notes();
    const shown: string[][] = [];
    const desktop = new Desktop({ send: (args) => (shown.push(args), null), localMinute: () => 12 * 60 });
    const n = new Notifier({ notes, desktop });
    const store = { id: "p_2", name: "Clara", section: "spokpay", account: "spokpay-chat:clara-bou-store", channel: "spokpay", pic: "", color: "#10b981" };
    n.notePerson({ ...store, lines: [{ id: "s1", text: "O saque não caiu", at: 100 }] });
    expect(shown.map((a) => a.slice(-2))).toEqual([["Clara · SpokPay chat", "O saque não caiu"]]);
    expect(notes.since(0)[0].map((x) => [x.kind, x.title, x.person?.channel])).toEqual([["person", "Clara · SpokPay chat", "spokpay"]]);
    desktop.prefs = { ...desktop.prefs, kinds: { storechat: false } };
    n.notePerson({ ...store, lines: [{ id: "s2", text: "oi?", at: 101 }] });
    expect(shown).toHaveLength(1);
    // the phones get it all the same
    expect(notes.since(0)[0]).toHaveLength(2);
  });

  test("PCs going offline and back", () => {
    const notes = new Notes();
    const n = new Notifier({ notes });
    const pc = (online: boolean) => [{ id: "ts:a", name: "laptop", online }];
    n.notePeers(pc(false), true);
    n.notePeers(pc(true), true);
    expect(notes.since(0)[0]).toEqual([]);
    n.notePeers(pc(false), true);
    n.notePeers(pc(false), true);
    n.notePeers(pc(true), true);
    expect(notes.since(0)[0].map((x) => [x.kind, x.key, x.title, x.body])).toEqual([["pc", "pc:ts:a", "laptop is back online", ""]]);
    n.notePeers([{ id: "ts:b", name: "", online: true }], true);
    n.notePeers([{ id: "ts:b", name: "", online: false }], false);
    n.notePeers([{ id: "ts:b", name: "", online: true }], true);
    expect(notes.since(0)[0].length).toBe(1);
  });

  test("a PC that stops answering is a note", () => {
    const notes = new Notes();
    const n = new Notifier({ notes });
    n.notePeers([{ id: "ts:b", name: "", online: true }], true);
    n.notePeers([{ id: "ts:b", name: "", online: false }], true);
    expect(notes.since(0)[0].map((x) => [x.title, x.body, x.reply])).toEqual([["A PC went offline", "Hub there doesn't answer any more.", false]]);
  });

  test("failed checks once per head commit, not on the first list", () => {
    const notes = new Notes();
    const n = new Notifier({ notes });
    const pr = (over: Partial<PrItem> = {}): PrItem => ({ repo: "org/harbor", number: 7, head: "aaa", title: "Fix it", url: "https://example.test/pr/7", author: "sam", state: "open", checks: "failing", ...over });
    n.noteChecks({ viewer: "sam", items: [pr()] });
    expect(notes.since(0)[0]).toEqual([]);
    n.noteChecks({ viewer: "sam", items: [pr(), pr({ number: 8, author: "other" }), pr({ number: 9, state: "closed" }), pr({ number: 10, checks: "passing" })] });
    expect(notes.since(0)[0]).toEqual([]);
    n.noteChecks({ viewer: "sam", items: [pr({ head: "bbb" }), pr({ number: 11, repo: "org/other", head: "c" })] });
    expect(notes.since(0)[0].map((x) => [x.kind, x.key, x.title, x.body, x.url])).toEqual([
      ["ci", "ci:org/harbor#7", "Checks failed on #7 in harbor", "Fix it", "https://example.test/pr/7"],
      ["ci", "ci:org/other#11", "Checks failed on #11 in other", "Fix it", "https://example.test/pr/7"],
    ]);
  });
});

// notify-send: where the system has no notifications Harbor posts itself (Linux).
test.if(!osNotify.available())("a notifier that isn't installed fails quietly: no unhandled error", async () => {
  const { spawnNotifySend } = await import("../src/notify.ts");
  const saved = process.env.PATH;
  process.env.PATH = "/nonexistent";
  try {
    expect(spawnNotifySend(["Hub", "test"])).toBeNull();
    await Bun.sleep(50);
  } finally {
    process.env.PATH = saved;
  }
});

test("notify-send's arguments, as macOS's notifications read them", async () => {
  const { notifySendArgs } = await import("../src/notify.ts");
  expect(notifySendArgs(["-a", "Hub", "-p", "-u", "critical", "--replace-id=7", "-h", "boolean:suppress-sound:true", "-h", "boolean:transient:true", "-A", "default=Open", "Done (2)", "The build passed"])).toEqual({
    title: "Done (2)",
    body: "The build passed",
    replace: 7,
    quiet: true,
    actions: ["default"],
  });
  expect(notifySendArgs(["-a", "Hub", "Test", "Works"])).toEqual({ title: "Test", body: "Works", replace: null, quiet: false, actions: [] });
});

test("macOS's stand-in speaks notify-send's protocol: an id, then the click", async () => {
  const { osNotifySend } = await import("../src/notify.ts");
  const p = osNotifySend(["-a", "Hub", "-p", "-A", "default=Open", "T", "B"]);
  if (!p) throw new Error("no proc");
  const it = p.lines[Symbol.asyncIterator]();
  expect(String((await it.next()).value)).toMatch(/^\d+$/);
  p.kill();
  await p.exited;
  expect((await it.next()).done).toBe(true);
  const once = osNotifySend(["-a", "Hub", "--replace-id=42", "T", "B"]);
  const first = await once?.lines[Symbol.asyncIterator]().next();
  expect(String(first?.value)).toBe("42");
  await once?.exited;
});
