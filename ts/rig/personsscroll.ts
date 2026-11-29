// Where a Persons chat's scroll is after each thing that happens in it: rig/personsscroll.sh (headless sway, no network).
// The real PersonsTab (tabs/persons/ui.ts) and the real persons.slint, on an engine of made-up messages: nothing real
// is read or sent. Probes put into the pane's source give, after each turn of Slint's loop, how far the view is from
// its end (`end`) and where a row stands in it (`y`). Each case prints what moved; exit 1 when one moved too much.
// PERSONS_BENCH_TS=DIR runs another checkout's ts/ (a before / after comparison).
import { readFileSync } from "node:fs";
import { join } from "node:path";

const TS = process.env.PERSONS_BENCH_TS || join(import.meta.dir, "..");
const UI = join(TS, "packages/ui");
const slint = (await import(join(TS, "node_modules/slint-ui/dist/index.js"))) as typeof import("slint-ui");
const { processEvents } = (await import(join(TS, "node_modules/slint-ui/rust-module.cjs"))) as { processEvents: () => unknown };

const FONTS = join(import.meta.dir, "../../assets/fonts");
const put = (src: string, after: string, at: number, add: string): string => {
  const i = src.indexOf(after, at);
  if (i < 0) throw new Error(`persons.slint has no "${after}"`);
  return src.slice(0, i + after.length) + add + src.slice(i + after.length);
};
let page = readFileSync(join(UI, "slint/persons.slint"), "utf8");
page = put(page, "export global PersonsBus {", 0, " in-out property <string> probe-id; in-out property <length> probe-y; in-out property <length> probe-cy; in-out property <length> probe-ch; in-out property <length> probe-vh; in property <length> probe-to; in property <int> probe-rev; in-out property <int> probe-dim; ");
const pane = () => page.indexOf("component ChatPane ");
page = put(page, "for m[i] in PersonsBus.msgs: MsgRow {", pane(), " property <length> pr-y: m.id == PersonsBus.probe-id ? self.y + sv.content-y : -99999px; changed pr-y => { if m.id == PersonsBus.probe-id { PersonsBus.probe-y = self.y + sv.content-y; } } ");
page = put(
  page,
  "sv := Scroll {",
  pane(),
  " property <int> pr-rev: PersonsBus.probe-rev; changed pr-rev => { self.content-y = max(min(0px, self.visible-height - self.content-height), min(0px, PersonsBus.probe-to)); self.scrolled(); }" +
    " property <length> pr-sum: self.content-y + 3 * self.content-height + 7 * self.visible-height; changed pr-sum => { PersonsBus.probe-cy = self.content-y; PersonsBus.probe-ch = self.content-height; PersonsBus.probe-vh = self.visible-height; } ",
);
// a row drawn see-through (it's fading in): counted, so one that was already on screen shows up
page = put(page, "opacity: root.landed ? 1 : 0;", page.indexOf("component MsgRow "), " changed landed => { if !self.landed { PersonsBus.probe-dim += 1; } } ");
const src = `
import "${FONTS}/Geist-Regular.ttf";
import "${FONTS}/Geist-Medium.ttf";
import "${FONTS}/Geist-SemiBold.ttf";
import "${FONTS}/lucide.ttf";
${page}
export component W inherits Window {
  width: 1280px; height: 800px;
  default-font-family: "Geist";
  in property <bool> on: true;
  if root.on: PersonsPage { width: root.width; height: root.height; }
}`;
const built = slint.loadSource(src, join(UI, "slint/bench.slint"), { style: "fluent" }) as Record<string, unknown>;
const w = new (built.W as new () => { PersonsBus: Record<string, unknown>; on: boolean; show(): void })();
const bus = w.PersonsBus;

// ---------- the made-up engine ----------

type Msg = Record<string, unknown> & { id: string; fromMe: boolean; text: string; at: string };
const words = "the quick brown fox jumps over the lazy dog while the store owner asks about the new page and its price".split(" ");
const para = (n: number, k: number): string => Array.from({ length: n }, (_, i) => words[(i + k) % words.length]).join(" ");
const T0 = Date.now() - 3 * 3600_000;
let made = 0;
const msg = (over: Partial<Msg> = {}): Msg => {
  const n = made++;
  return {
    id: `m${n}`, fromMe: n % 3 === 0, text: para(4 + ((n * 7) % 60), n), at: new Date(T0 + n * 20_000).toISOString(), edited: false, subject: null,
    threadId: null, status: n % 3 === 0 ? "sent" : null, voice: false, embed: false, reply: null, files: [], ...over,
  };
};
const HELD = 130;
interface Eng { rev: number; people: string[]; msgs: Msg[]; old: Msg[]; out: Record<string, unknown>[]; unreadFrom: string | null; unread: number; typing: string | null; slowOlder: number; bumpOnOlder: boolean }
const fresh = (): Eng => {
  made = 0;
  const all = Array.from({ length: HELD + 100 }, () => msg());
  return { rev: 1, people: ["p1", "p2"], msgs: all.slice(100), old: all.slice(0, 100), out: [], unreadFrom: null, unread: 0, typing: null, slowOlder: 0, bumpOnOlder: false };
};
let eng = fresh();
let wake: (() => void)[] = [];
const bump = (): void => {
  eng.rev++;
  for (const f of wake.splice(0)) f();
};
const state = (): Record<string, unknown> => ({
  rev: eng.rev, unread: 0, connections: [], stores: [], lists: [{ id: "creators", name: "Creators", accountId: "a" }],
  people: eng.people.map((id) => ({
    id, name: `Person ${id}`, initials: "P", color: "#888888", avatar: null, avatarPath: null, storeIds: [], listIds: ["creators"], settled: {}, search: id,
    rows: { creators: { status: "", tone: "muted", at: null, unread: id === "p1" ? eng.unread : 0, aiUnread: 0, typing: eng.typing, channel: "discord" } },
  })),
});
const chat = (id: string): Record<string, unknown> => ({
  person: { id, name: `Person ${id}`, initials: "P", color: "#888888", avatar: null, avatarPath: null, presence: null, status: null },
  account: { id: "a:1", conn: "a", kind: "discord", section: "creators", label: "Discord", to: "", connected: true }, accounts: [{ id: "a:1", conn: "a", kind: "discord", label: "Discord" }],
  peer: "1", relation: "friend", typing: eng.typing, more: true, unreadFrom: id === "p1" ? eng.unreadFrom : null,
  // (the other chat is another length: coming back to p1's place can't be where the view just was)
  messages: structuredClone(id === "p1" ? eng.msgs : eng.msgs.slice(0, 25)), outgoing: id === "p1" ? structuredClone(eng.out) : [], ai: [], aiOn: true, aiChat: null,
});
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const call = async (method: string, path: string, q?: Record<string, string>): Promise<{ status: number; body: unknown }> => {
  if (path === "v1/persons/state") {
    if (q?.rev && Number(q.rev) === eng.rev) await new Promise<void>((r) => wake.push(r));
    return { status: 200, body: state() };
  }
  const m = /^v1\/persons\/chat\/(\w+)(\/\w+)?$/.exec(path);
  if (!m) return { status: path.startsWith("v1/persons/person/") ? 404 : 200, body: {} };
  if (method === "GET") {
    await wait(2);
    if (!q?.before) return { status: 200, body: chat(m[1]!) };
    const at = eng.msgs.findIndex((x) => x.id === q.before);
    if (at === 0 && eng.old.length) {
      eng.msgs = [...eng.old.splice(-50), ...eng.msgs];
      // the engine's state changes with the page it read: the open chat reloads before this answer is back
      if (eng.bumpOnOlder) bump();
    }
    await wait(eng.slowOlder);
    const older = eng.msgs.slice(0, eng.msgs.findIndex((x) => x.id === q.before));
    return { status: 200, body: { messages: structuredClone(older), more: older.length > 0 } };
  }
  if (m[2] === "/read") {
    await wait(20);
    eng.unread = 0;
    eng.unreadFrom = null;
    bump();
    return { status: 200, body: { ok: true } };
  }
  if (m[2] === "/send") {
    // as service.ts does: the row being sent, the platform's own echo of it, then the row goes
    const text = String((sent.pop() ?? "") || "hello there");
    eng.out = [{ key: `k${made}`, text, status: "sending", error: null, at: new Date().toISOString(), subject: null, files: [] }];
    bump();
    await wait(250);
    eng.msgs = [...eng.msgs, msg({ fromMe: true, text, status: "sent", at: new Date().toISOString() })];
    bump();
    await wait(120);
    eng.out = [];
    bump();
    await wait(200);
    eng.msgs = eng.msgs.map((x, i) => (i === eng.msgs.length - 1 ? { ...x, status: "read" } : x));
    bump();
    return { status: 200, body: { ok: true } };
  }
  return { status: 200, body: { ok: true } };
};
const sent: string[] = [];
const theirs = (text = para(20 + (made % 30), made)): void => {
  eng.msgs = [...eng.msgs, msg({ fromMe: false, text, status: null, at: new Date().toISOString() })];
  eng.unread = 1;
  eng.unreadFrom = eng.msgs.at(-1)!.id;
  bump();
};

const { personsUi } = (await import(join(UI, "src/tabs/persons/ui.ts"))) as typeof import("../packages/ui/src/tabs/persons/ui.ts");
bus.side_hidden = false;
w.show();
void personsUi.mount({ win: w, call, dark: () => false, toast: () => {}, openExternal: () => {}, shown: () => true, onChanged: () => {} });

// ---------- measuring ----------

interface Shot { cy: number; end: number; y: number; ch: number }
const read = (): Shot => {
  const cy = Number(bus.probe_cy), ch = Number(bus.probe_ch), vh = Number(bus.probe_vh);
  return { cy, ch, end: Math.round((ch - vh + cy) * 10) / 10, y: Math.round(Number(bus.probe_y) * 10) / 10 };
};
/** Runs the window for `ms`; what each turn of its loop (a frame at most) left on screen. */
const run = async (ms: number): Promise<Shot[]> => {
  const out: Shot[] = [];
  const t = performance.now();
  while (performance.now() - t < ms) {
    processEvents();
    out.push(read());
    await Bun.sleep(4);
  }
  return out;
};
const on = (name: string, ...a: unknown[]): unknown => (bus[name] as (...x: unknown[]) => unknown)(...a);
const scrollTo = async (cy: number): Promise<void> => {
  bus.probe_to = cy;
  bus.probe_rev = Number(bus.probe_rev) + 1;
  await run(120);
};
const rows = (): { id: string; kind: string }[] => {
  const m = bus.msgs as { length: number; rowData(i: number): { id: string; kind: string } };
  return Array.from({ length: m.length }, (_, i) => m.rowData(i));
};
/** Watches row `id` from now on. */
const watch = async (id: string): Promise<number> => {
  bus.probe_id = "";
  await run(20);
  bus.probe_y = -99999;
  bus.probe_id = id;
  await run(40);
  return read().y;
};
/** A message row that starts in the view (not across its top), well below the top. */
const inView = async (): Promise<string> => {
  for (const r of rows()) {
    if (r.kind !== "msg") continue;
    const y = await watch(r.id);
    if (y > 80 && y < 500) return r.id;
  }
  return "";
};
const reopen = async (e: Partial<Eng> = {}, wipe = true): Promise<void> => {
  // a case starts with no place kept from the one before: a chat left scrolled up opens there, not at its unread line
  if (wipe) await scrollTo(-99999);
  on("open_person", "p2", "creators", "");
  await run(150);
  if (wipe) {
    eng = { ...fresh(), rev: eng.rev + 1, ...e };
    bump();
  }
  await run(150);
  on("open_person", "p1", "creators", "");
  await run(1100);
};
const spread = (shots: Shot[], from: number): number => Math.max(0, ...shots.map((s) => Math.abs(s.y - from)));
let bad = 0;
const only = process.argv[2] ?? "";
const check = async (name: string, f: () => Promise<[ok: boolean, what: string]>): Promise<void> => {
  if (only && !name.startsWith(only)) return;
  const [ok, what] = await f();
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "BAD "} ${name}: ${what}`);
};

await run(400);

await check("1a at the end, 6 messages come in", async () => {
  await reopen();
  const before = read().end;
  let back = 0;
  const ends: number[] = [];
  for (let i = 0; i < 6; i++) {
    const h0 = read().ch;
    const s = await run(0);
    theirs();
    s.push(...(await run(700)));
    // how far above the end the view was, more than what the new row itself put below it (the glide)
    back = Math.max(back, ...s.map((x) => x.end - Math.max(0, x.ch - h0)));
    ends.push(s.at(-1)!.end);
  }
  return [Math.max(...ends.map(Math.abs)) <= 1 && back <= 1, `end before ${before}, after each ${ends.join(" ")}; ${Math.round(back)} px further up than the new row at worst`];
});
await check("1b opened at its unread line, then scrolled to the end: messages come in", async () => {
  await reopen({ unread: 12, unreadFrom: "m218" });
  const placed = read().end;
  await scrollTo(-99999);
  const ends: number[] = [];
  let worst = 0;
  for (let i = 0; i < 25; i++) {
    theirs(para(8 + i, i));
    const s = await run(700);
    worst = Math.max(worst, ...s.map((x) => x.end));
    ends.push(s.at(-1)!.end);
  }
  return [worst < 300 && Math.max(...ends.map(Math.abs)) <= 1, `opened ${placed} px above the end; after each ${ends.join(" ")}; furthest from the end ${worst} px`];
});
await check("1c at the end, a burst of 70 messages", async () => {
  await reopen();
  for (let i = 0; i < 70; i++) {
    theirs(para(6 + (i % 20), i));
    await run(10);
  }
  await run(900);
  const a = read().end;
  const n = rows().length;
  const last = eng.msgs.at(-1)!.id;
  const y = await watch(last);
  const s = await run(2500);
  return [Math.abs(a) <= 1 && spread(s, y) <= 1 && rows().length <= 80, `end ${a}; ${n} rows drawn, ${rows().length} later; the last row moved ${spread(s, y)} px meanwhile`];
});
await check("2a at the end, a message sent (the row being sent, the real one, its ticks)", async () => {
  await reopen();
  const out: string[] = [];
  let worst = 0, shrank = 0, dims = 0;
  for (let i = 0; i < 4; i++) {
    const text = para(5 + i * 9, i);
    bus.draft = text;
    sent.push(text);
    const dim0 = Number(bus.probe_dim);
    on("send");
    const s = await run(1500);
    for (let k = 1; k < s.length; k++) shrank = Math.max(shrank, s[k - 1]!.ch - s[k]!.ch);
    dims = Math.max(dims, Number(bus.probe_dim) - dim0);
    worst = Math.max(worst, ...s.map((x) => x.end));
    out.push(String(s.at(-1)!.end));
  }
  return [out.every((x) => Math.abs(Number(x)) <= 1) && worst < 260 && shrank < 1 && dims <= 1, `end after each ${out.join(" ")}; furthest from it ${worst} px; the conversation shrank by up to ${Math.round(shrank)} px; rows faded in per message ${dims}`];
});
await check("2b scrolled up, a message sent", async () => {
  await reopen();
  await scrollTo(-900);
  const text = "sent from up here";
  bus.draft = text;
  sent.push(text);
  const from = read().end;
  on("send");
  const s = await run(1600);
  return [Math.abs(s.at(-1)!.end) <= 1, `${from} px above the end before, ${s.at(-1)!.end} after`];
});
await check("3a scrolled up, messages come in, ticks and typing change", async () => {
  await reopen();
  await scrollTo(-1500);
  const id = await inView();
  const from = read().y;
  let moved = 0;
  for (let i = 0; i < 12; i++) {
    theirs(para(5 + i * 5, i));
    moved = Math.max(moved, spread(await run(150), from));
    eng.typing = i % 2 ? "typing" : null;
    eng.msgs = eng.msgs.map((x) => (x.fromMe ? { ...x, status: i % 2 ? "read" : "delivered" } : x));
    bump();
    moved = Math.max(moved, spread(await run(150), from));
  }
  const there = rows().some((r) => r.id === id);
  return [there && moved <= 1, `row ${id} at ${from}; moved up to ${moved} px; ${there ? "still drawn" : "NOT DRAWN any more"}`];
});
await check("3b scrolled up, rows above, across the top and below grow (edits), one above goes", async () => {
  await reopen();
  await scrollTo(-1500);
  const id = await inView();
  const from = read().y;
  const ids = rows().filter((r) => r.kind === "msg").map((r) => r.id);
  const k = ids.indexOf(id);
  const got: string[] = [];
  const edit = async (what: string, d: number): Promise<void> => {
    const t = ids[k + d];
    eng.msgs = eng.msgs.map((x) => (x.id === t ? { ...x, text: `${x.text} ${para(60, 3)}`, edited: true } : x));
    bump();
    got.push(`${what} ${spread(await run(250), from)}`);
  };
  await edit("far above", -4);
  await edit("2 above", -2);
  await edit("below", 2);
  eng.msgs = eng.msgs.filter((x) => x.id !== ids[k - 5]);
  bump();
  got.push(`deleted above ${spread(await run(250), from)}`);
  return [got.every((x) => Number(x.split(" ").at(-1)) <= 1), `row ${id} moved px: ${got.join(", ")}`];
});
await check("4a at the top: rows in memory, then the engine's older page", async () => {
  await reopen();
  const got: string[] = [];
  for (let i = 0; i < 6; i++) {
    await scrollTo(-60);
    const id = rows().filter((r) => r.kind === "msg")[1]!.id;
    const n = rows().length;
    await watch(id);
    await scrollTo(0);
    const s = await run(500);
    const want = s[0]!.y;
    got.push(`${rows().length - n} rows ${Math.round(spread(s, want))}px`);
  }
  return [got.every((x) => Number(/ (\d+)px/.exec(x)![1]) <= 1) && rows().length > 180, got.join(", ") + `; ${rows().length} rows drawn`];
});
await check("4b the page comes while a live refresh does, and stays after more", async () => {
  await reopen({ slowOlder: 60, bumpOnOlder: true });
  for (let i = 0; i < 3; i++) await scrollTo(-60), await scrollTo(0), await run(200);
  const n0 = rows().length;
  const first0 = eng.msgs[0]!.id;
  await scrollTo(-60);
  await scrollTo(0);
  await run(500);
  const n1 = rows().length;
  const id = await inView();
  const from = read().y;
  let moved = 0;
  for (let i = 0; i < 4; i++) {
    theirs(para(9, i));
    moved = Math.max(moved, spread(await run(200), from));
  }
  return [n1 > n0 && rows().length >= n1 && moved <= 1, `${n0} rows, ${n1} after the engine's page (${first0} was its first), ${rows().length} after 4 messages; row ${id} moved ${moved} px`];
});
await check("5a a reply's quote jumped to, then back at the end: messages come in", async () => {
  await reopen();
  eng.msgs = eng.msgs.map((x, i) => (i === eng.msgs.length - 2 ? { ...x, reply: { id: eng.msgs.at(-20)!.id, text: "q", fromMe: false } } : x));
  const target = eng.msgs.at(-20)!.id;
  bump();
  await run(300);
  on("jump_reply", eng.msgs.at(-2)!.id);
  await run(700);
  const at = await watch(target);
  await scrollTo(-99999);
  let worst = 0;
  for (let i = 0; i < 25; i++) {
    theirs(para(8, i));
    worst = Math.max(worst, ...(await run(250)).map((x) => x.end));
  }
  return [at > 0 && at < 700 && worst < 300, `jumped: the original at ${at}; then furthest from the end ${worst} px`];
});
await check("5b left scrolled up, another chat, back", async () => {
  await reopen();
  await scrollTo(-1200);
  const id = await inView();
  const from = read().y;
  await reopen({}, false);
  const y = await watch(id);
  return [Math.abs(y - from) <= 1, `row ${id} at ${from}, back at ${y}`];
});
await check("5c opened at its unread line: it's near the top and nothing moves once it's read", async () => {
  await reopen({ unread: 20, unreadFrom: "m210" });
  const line = rows().some((r) => r.kind === "unread");
  const y = await watch("m210");
  const s = await run(600);
  return [line && y > 20 && y < 120 && spread(s, y) <= 1, `unread line ${line ? "drawn" : "NOT DRAWN"}, its first message at ${y}, moved ${spread(s, y)} px after`];
});
await check("5d opened with the history still being read (a refresh answers first)", async () => {
  await reopen({ unread: 20, unreadFrom: "m210" });
  on("open_person", "p2", "creators", "");
  await run(150);
  eng.unread = 20;
  eng.unreadFrom = "m210";
  on("open_person", "p1", "creators", "");
  bump();
  await run(1100);
  const y = await watch("m210");
  return [y > 20 && y < 120, `its first unread message at ${y}`];
});
await check("6 scrolled up, the window gets narrower and wider (the details panel)", async () => {
  await reopen();
  await scrollTo(-1500);
  const id = await inView();
  const from = read().y;
  on("toggle_panel");
  await run(300);
  const y1 = read().y;
  on("toggle_panel");
  await run(300);
  return [read().y === -99999 ? false : read().end > 100, `row ${id} at ${from}, ${y1} with the panel toggled, ${read().y} with it back; ${read().end} px above the end`];
});
await check("7 scrolled up, the tab left and come back to (its page is built anew)", async () => {
  await reopen();
  await scrollTo(-1500);
  const id = await inView();
  const from = read().y;
  personsUi.shown?.(false);
  w.on = false;
  await run(200);
  w.on = true;
  personsUi.shown?.(true);
  await run(600);
  const y = await watch(id);
  theirs();
  const s = await run(500);
  return [Math.abs(y - from) <= 1 && spread(s, y) <= 1, `row ${id} at ${from}, back at ${y}; moved ${spread(s, y)} px by a message after`];
});
console.log(bad ? `${bad} moved` : "nothing moved");
process.exit(bad ? 1 : 0);
