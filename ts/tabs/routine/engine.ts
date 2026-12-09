// Routine (Schedule Fixer, moved into Hub), engine side: its data lives here, in <data dir>/routine/store.json, as the
// key-value map Schedule Fixer kept (`schedule-fixer:data`, `:walking`, `:ride:<id>`…), so its exports import 1:1.
// The PC window (packages/ui/src/tabs/routine) and Hub for Android call the same routes:
//   GET  v1/routine                 {rev, data, walking, ride}            everything the screens draw
//   POST v1/routine/act             {act, …} (lib/actions.ts)             a change; answers like GET
//   POST v1/routine/walking         {days, from, to}                      the phone's Health Connect read (km per day)
//   GET  v1/routine/pending         {rev, pending, logged}                today's goals still to do (the tab bars' count)
//   GET  v1/routine/view?sel=…      what the phone's screens draw (view.ts: today, history, goals, wake-up times)
//   POST v1/routine/ride            {active: {goalId, session, distM, gainM} | null}   the phone's ride being recorded
//   POST v1/routine/ride/finish     {goal, points: Fix[], movingMs, at}   a finished ride: summarized here, logged, its track kept
//   POST v1/routine/import          {text} | {code}                       a Schedule Fixer export (JSON, SFX1:, or its code)
//   GET  v1/routine/export          the export bundle (Schedule Fixer's format)
//   GET  v1/routine/coach           {messages, running, ready}            the Coach chat: the Hub chat linked by its gid
//   POST v1/routine/coach           {text}                                says it to the Coach (today's stats attached)
//   POST v1/routine/coach/undo      {key}                                 undoes what one of the Coach's actions logged
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { err, ok, type Call, type Json, type Reply } from "../../packages/net/src/index.ts";
import type { TabEngine, TabEngineCtx } from "../api.ts";
import { apply, parseAct } from "./lib/actions.ts";
import { coachSummary } from "./lib/coach.ts";
import { actionLabel, blockKey, checkAction, extractActions, type TimerState } from "./lib/coachActions.ts";
import { dateKey } from "./lib/date.ts";
import { activeGoals } from "./lib/plans.ts";
import { isPaused } from "./lib/session.ts";
import { DATA_KEY, defaultData, migrate, totalsFrom, uid } from "./lib/store.ts";
import { EXPORT_APP, ImportError, readByCode, readExport, restore, ROUTINE_PREFIX, type ExportBundle } from "./lib/transfer.ts";
import type { AppData } from "./lib/types.ts";
import { mergeWalk, type WalkDays } from "./lib/walking.ts";
import { filterFixes, summarize, type Fix } from "./lib/track.ts";
import { fullView, pendingToday, type ActiveRide } from "./view.ts";

const WALK_KEY = `${ROUTINE_PREFIX}walking`;
const COACH_KEY = `${ROUTINE_PREFIX}coach-hub`;
const ACTIONS_KEY = `${ROUTINE_PREFIX}coach-actions`;
/** What a new Coach chat is called and the project it's made in. Neither says which chat is the Coach: its gid does. */
export const COACH_TITLE = "Coach";
export const COACH_PROJECT = "creators";
/** A chat just made on another PC may take a while to show here: not gone before this. */
const NEW_CHAT_MS = 10 * 60_000;
const CTX_OPEN = "\n\n<routine-stats>\n";
const CTX_CLOSE = "\n</routine-stats>";
const LOST = "Hub can't tell which chat was your Coach, so it isn't showing one. Nothing was deleted by this: if the chat still exists, it's still in Projects. Your next message here starts a new Coach chat.";
const TWO_PROJECTS = `More than one project is called “${COACH_PROJECT}”, so Hub won't pick one for a new Coach chat. In Projects, keep that name on only the one to use, then write here.`;
const WAIT = "Hub can't read the Coach's chat right now: try again in a moment";
const KEEP_ACTIONS = 400;
const TIMER_MAX_AGE_MS = 10 * 60_000;

export const withContext = (text: string, context?: string): string => (context ? `${text}${CTX_OPEN}${context}${CTX_CLOSE}` : text);
export const stripContext = (text: string): string => text.replace(/\s*<routine-stats>[\s\S]*?<\/routine-stats>\s*/g, "").trim();

interface CoachSaved {
  /** The Coach chat's permanent id, "" for none. Only this says which chat it is. */
  gid: string;
  /** Its id on this PC when last seen. Before the gid was kept (no `gid` in what's saved) it was the link. */
  chat: number | null;
  /** The saved link, from before the gid was kept, is still to be checked (once). */
  unchecked: boolean;
  /** There was a Coach chat that can't be told now. */
  lost: boolean;
  /** When its chat was made (ms), until it's seen in Hub's list. */
  made: number;
  /** Today's stats go along once a day, or again when they changed. */
  sent: { day: string; hash: string } | null;
}
/** Which chat is the Coach. `wait`: Hub can't tell now, so nothing is decided or made; `none`: there's none (`lost`: not any more). */
type CoachChat = { kind: "chat"; id: number } | { kind: "wait" } | { kind: "none"; lost: boolean };
interface ActionRecord {
  ok: boolean;
  label: string;
  old?: boolean;
  entryId?: string;
  undone?: boolean;
}
interface ActionsSaved {
  baselined: boolean;
  done: Record<string, ActionRecord>;
}

export interface CoachMessage {
  id: string;
  role: "user" | "agent";
  text: string;
  at: number;
  done: boolean;
  chips: { key: string; ok: boolean; label: string; canUndo: boolean; undone: boolean }[];
}

const hash = (s: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
};

const asJson = (v: unknown): Json => JSON.parse(JSON.stringify(v)) as Json;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The engine's state: the key-value map, written whole through a temporary file. */
export class RoutineStore {
  items: Record<string, string> = {};
  rev = 1;
  /** The ride the phone is recording (not kept: it's on the phone until it ends). */
  ride: Json = null;

  constructor(private readonly file: string | null) {
    if (file && existsSync(file)) {
      try {
        const v = JSON.parse(readFileSync(file, "utf8")) as unknown;
        if (v && typeof v === "object") for (const [k, s] of Object.entries(v)) if (typeof s === "string") this.items[k] = s;
      } catch {
        // a damaged file: start over (the next write replaces it)
      }
    }
  }

  save(): void {
    this.rev++;
    if (!this.file) return;
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.items), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  data(): AppData {
    const v = this.items[DATA_KEY];
    if (!v) return defaultData();
    try {
      return migrate(JSON.parse(v));
    } catch {
      return defaultData();
    }
  }

  setData(d: AppData): void {
    this.items[DATA_KEY] = JSON.stringify(d);
  }

  json<T>(key: string, fallback: T): T {
    try {
      const v = this.items[key];
      return v ? (JSON.parse(v) as T) : fallback;
    } catch {
      return fallback;
    }
  }

  walking(): WalkDays {
    const v = obj(this.json<unknown>(WALK_KEY, {}));
    return obj(v.days) as WalkDays;
  }

  state(): Json {
    return asJson({ rev: this.rev, data: this.data(), walking: this.walking(), ride: this.ride });
  }
}

/** A chat card of the hub's items: who wrote it and its text. */
interface Card {
  seq: number;
  kind: string;
  text?: string;
  markdown?: string;
  at?: number;
}

/** The hub's cards as Coach messages: each user card a message, the text cards after it one reply. */
export function cardsToMessages(cards: Card[], running: boolean): Omit<CoachMessage, "chips">[] {
  const out: Omit<CoachMessage, "chips">[] = [];
  let reply: Omit<CoachMessage, "chips"> | null = null;
  for (const c of cards) {
    const at = typeof c.at === "number" ? c.at * 1000 : 0;
    if (c.kind === "user") {
      reply = null;
      out.push({ id: String(c.seq), role: "user", text: stripContext(c.markdown ?? c.text ?? ""), at, done: true });
    } else if (c.kind === "text") {
      const text = c.markdown ?? c.text ?? "";
      if (!reply) {
        reply = { id: String(c.seq), role: "agent", text, at, done: true };
        out.push(reply);
      } else reply.text = [reply.text, text].filter(Boolean).join("\n\n");
    }
  }
  const last = out[out.length - 1];
  if (running && last?.role === "agent") last.done = false;
  return out;
}

export function createRoutineEngine(): TabEngine & { store(): RoutineStore } {
  let s = new RoutineStore(null);
  let ctx: TabEngineCtx | null = null;

  const changed = (): void => {
    s.save();
    ctx?.changed();
  };

  // ---------- the Coach ----------

  const coachSaved = (): CoachSaved => {
    const v = obj(s.json<unknown>(COACH_KEY, {}));
    const sent = obj(v.sent);
    const chat = typeof v.chat === "number" ? v.chat : null;
    return {
      gid: typeof v.gid === "string" ? v.gid : "",
      chat,
      unchecked: typeof v.gid !== "string" && chat !== null,
      lost: v.lost === true,
      made: typeof v.made === "number" ? v.made : 0,
      sent: typeof sent.day === "string" && typeof sent.hash === "string" ? { day: sent.day, hash: sent.hash } : null,
    };
  };
  const setCoach = ({ gid, chat, lost, made, sent }: CoachSaved): void => {
    s.items[COACH_KEY] = JSON.stringify({ gid, chat, sent, ...(lost ? { lost } : {}), ...(made > 0 ? { made } : {}) });
    s.save();
  };
  const actions = (): ActionsSaved => {
    const v = obj(s.json<unknown>(ACTIONS_KEY, {}));
    return { baselined: v.baselined === true, done: obj(v.done) as Record<string, ActionRecord> };
  };
  const setActions = (a: ActionsSaved): void => {
    const keys = Object.keys(a.done);
    const done = keys.length > KEEP_ACTIONS ? Object.fromEntries(keys.slice(-KEEP_ACTIONS).map((k) => [k, a.done[k]])) : a.done;
    s.items[ACTIONS_KEY] = JSON.stringify({ ...a, done });
  };

  /** Hub's chats and the projects a new Coach chat could be made in, or null while Hub can't say. */
  const hubState = async (): Promise<{ chats: Record<string, unknown>[]; projects: number[] } | null> => {
    const r = await ctx?.call("GET", "v1/state");
    const st = obj(r?.body);
    if (!r || r.status >= 300 || !Array.isArray(st.chats) || !Array.isArray(st.projects)) return null;
    const all = st.projects.map(obj);
    // By name; by folder only when none has the name, so renaming one is enough to choose between several.
    const named = all.filter((p) => String(p.name ?? "").trim().toLowerCase() === COACH_PROJECT);
    const projects = named.length > 0 ? named : all.filter((p) => String(p.path ?? "").replace(/\/+$/, "").split("/").pop()?.toLowerCase() === COACH_PROJECT);
    return { chats: st.chats.map(obj), projects: projects.flatMap((p) => (typeof p.id === "number" ? [p.id] : [])) };
  };

  /** A chat that could be the Coach's: a conversation of its own, that Hub still runs and knows for good. */
  const usable = (c: Record<string, unknown>): boolean => typeof c.id === "number" && typeof c.gid === "string" && c.gid !== "" && c.role !== "sub" && c.retired !== true;

  /**
   * The Coach's chat among Hub's, by its permanent id. A link saved before that was kept is checked once, as Hub gives
   * a deleted chat's id to a later one: its chat must be one Routine wrote to (its messages carry the day's stats, as
   * Person Hub's did). Any doubt: no chat, and never another one by its title or project.
   */
  const findCoach = async (chats: Record<string, unknown>[]): Promise<CoachChat> => {
    const c = coachSaved();
    if (c.unchecked) {
      const old = chats.find((x) => x.id === c.chat);
      let ours = false;
      if (old && usable(old)) {
        const r = await ctx?.call("GET", `v1/chats/${c.chat}/items`);
        const cards = obj(r?.body).items;
        if (!r || r.status >= 300 || !Array.isArray(cards)) return { kind: "wait" };
        ours = cards.map(obj).some((x) => x.kind === "user" && String(x.markdown ?? x.text ?? "").includes(CTX_OPEN.trim()));
      }
      // (a message may have made the Coach's chat meanwhile)
      if (coachSaved().unchecked) setCoach(ours ? { ...c, gid: String(old?.gid), made: 0 } : { ...c, gid: "", chat: null, lost: true, sent: null });
      return findCoach(chats);
    }
    if (c.gid === "") return { kind: "none", lost: c.lost };
    const now = chats.find((x) => x.gid === c.gid && usable(x));
    if (!now) return c.made > 0 && Date.now() - c.made < NEW_CHAT_MS ? { kind: "wait" } : { kind: "none", lost: true };
    const id = now.id as number;
    if (id !== c.chat || c.made > 0) setCoach({ ...c, chat: id, made: 0 });
    return { kind: "chat", id };
  };

  /** Makes the Coach's chat, with nothing said yet, and links it before anything else can fail. Its id here, or why not. */
  const makeCoach = async (projects: number[]): Promise<{ id: number } | Reply> => {
    const [project, ...more] = projects;
    if (project === undefined) return err(404, `No Hub project named “${COACH_PROJECT}”: add it in Projects first`);
    if (more.length > 0) return err(409, TWO_PROJECTS);
    const r = await ctx?.call("POST", "v1/chats", {}, { project_id: project, text: "", title: COACH_TITLE });
    if (!r || r.status >= 300) return r ?? err(503, "Routine is starting");
    const b = obj(r.body);
    let id = typeof b.id === "number" ? b.id : null;
    let gid = typeof b.gid === "string" ? b.gid : "";
    if (id === null || gid === "") {
      const made = (await hubState())?.chats.find((c) => usable(c) && (gid !== "" ? c.gid === gid : id !== null && c.id === id));
      if (made) [id, gid] = [made.id as number, made.gid as string];
    }
    if (gid === "") return err(502, "Hub made the Coach's chat but didn't say which one it is: look for it in Projects");
    // Nothing of an earlier chat's counts in this one: not the stats sent there, nor what its messages logged.
    setActions({ baselined: true, done: {} });
    setCoach({ gid, chat: id, unchecked: false, lost: false, made: Date.now(), sent: null });
    return id === null ? err(503, WAIT) : { id };
  };

  const timerState = (d: AppData) => (g: { id: string }): TimerState => {
    const t = d.timers[g.id];
    return t ? (isPaused(t) ? "paused" : "running") : "idle";
  };

  /** Runs the Coach's new action blocks once each; what was there at the first look is only marked seen. */
  const runActions = (msgs: Omit<CoachMessage, "chips">[]): boolean => {
    const a = actions();
    const baseline = !a.baselined;
    let d = s.data();
    let touched = baseline;
    let dataChanged = false;
    for (const m of msgs) {
      if (m.role !== "agent" || !m.done) continue;
      extractActions(m.text).blocks.forEach((b, i) => {
        const key = blockKey(m.id, i, b.raw);
        if (a.done[key]) return;
        touched = true;
        if (baseline) {
          a.done[key] = { ok: true, label: "", old: true };
          return;
        }
        if (!b.ok) {
          a.done[key] = { ok: false, label: `Couldn't log: ${b.error}` };
          return;
        }
        const checked = checkAction(b.action, activeGoals(d.goals), timerState(d));
        if ("error" in checked) {
          a.done[key] = { ok: false, label: `Couldn't log: ${checked.error}` };
          return;
        }
        const { goal } = checked;
        const act = b.action;
        const day = dateKey(new Date(m.at || Date.now()));
        if (act.type === "log") {
          const id = uid();
          d = apply(d, { act: "log", goal: goal.id, amount: act.amount, day, id });
          a.done[key] = { ok: true, label: actionLabel(act, goal), entryId: id };
        } else if (act.type === "undo") {
          d = apply(d, { act: "undo", goal: goal.id, day });
          a.done[key] = { ok: true, label: actionLabel(act, goal) };
        } else if (Date.now() - m.at > TIMER_MAX_AGE_MS) a.done[key] = { ok: false, label: `Couldn't log: ${goal.name} stopwatch (too late)` };
        else {
          d = apply(d, { act: "timer", goal: goal.id, cmd: act.cmd });
          a.done[key] = { ok: true, label: actionLabel(act, goal) };
        }
        dataChanged = true;
      });
    }
    a.baselined = true;
    if (dataChanged) s.setData(d);
    if (touched) setActions(a);
    return touched;
  };

  const coach = async (): Promise<Reply> => {
    if (!ctx) return err(503, "Routine is starting");
    const empty = (ready: boolean, note = ""): Reply =>
      ok(asJson({ messages: note === "" ? [] : [{ id: "note", role: "agent", text: note, at: 0, done: true, chips: [] }], running: false, ready, project: COACH_PROJECT }));
    const st = await hubState();
    const found = st ? await findCoach(st.chats) : null;
    if (st === null || found === null || found.kind === "wait") return empty(true);
    // A note shows as a message, so the PC and every phone show it as they are.
    if (found.kind === "none") return empty(st.projects.length > 0, [found.lost ? LOST : "", st.projects.length > 1 ? TWO_PROJECTS : ""].filter(Boolean).join("\n\n"));
    const r = await ctx.call("GET", `v1/chats/${found.id}/items`);
    if (r.status >= 300) return empty(true);
    const body = obj(r.body);
    const running = body.running === true || Number(body.queued ?? 0) > 0;
    const cards = (Array.isArray(body.items) ? body.items : []).map((x) => obj(x) as unknown as Card);
    const msgs = cardsToMessages(cards, running);
    if (runActions(msgs)) changed();
    const a = actions();
    const messages: CoachMessage[] = msgs.slice(-80).map((m) => ({
      ...m,
      text: m.role === "agent" ? extractActions(m.text).text : m.text,
      chips:
        m.role === "agent" && m.done
          ? extractActions(m.text).blocks.flatMap((b, i) => {
              const key = blockKey(m.id, i, b.raw);
              const rec = a.done[key];
              if (!rec || rec.old) return [];
              return [{ key, ok: rec.ok, label: rec.label, canUndo: !!rec.entryId && !rec.undone, undone: !!rec.undone }];
            })
          : [],
    }));
    return ok(asJson({ messages, running, ready: true, project: COACH_PROJECT }));
  };

  const sendToCoach = async (t: string): Promise<Reply> => {
    if (!ctx) return err(503, "Routine is starting");
    const st = await hubState();
    const found = st ? await findCoach(st.chats) : null;
    if (st === null || found === null || found.kind === "wait") return err(503, WAIT);
    const to = found.kind === "chat" ? found : await makeCoach(st.projects);
    if (!("id" in to)) return to;
    const d = s.data();
    const goals = activeGoals(d.goals);
    const now = new Date();
    const summary = coachSummary({ now, plan: d.plan, goals, totals: totalsFrom(d.entries), entries: d.entries, walk: s.walking() });
    const { sent } = coachSaved();
    const day = dateKey(now);
    const context = !sent || sent.day !== day || sent.hash !== hash(summary) ? summary : undefined;
    const r = await ctx.call("POST", `v1/chats/${to.id}/send`, {}, { text: withContext(t, context) });
    if (r.status >= 300) return r;
    if (context) setCoach({ ...coachSaved(), sent: { day, hash: hash(context) } });
    changed();
    return ok({ ok: true });
  };

  /** One at a time: two messages to a Coach with no chat yet make one chat. */
  let sending: Promise<unknown> = Promise.resolve();
  const coachSend = (text: string): Promise<Reply> => {
    const t = text.trim();
    if (t === "") return Promise.resolve(err(400, "nothing to send"));
    const r = sending.then(() => sendToCoach(t));
    sending = r.catch(() => {});
    return r;
  };

  const coachUndo = (key: string): Reply => {
    const a = actions();
    const rec = a.done[key];
    if (!rec?.entryId || rec.undone) return err(404, "nothing to undo");
    s.setData(apply(s.data(), { act: "remove", entry: rec.entryId }));
    a.done[key] = { ...rec, undone: true };
    setActions(a);
    changed();
    return ok({ ok: true });
  };

  // ---------- routes ----------

  const route = async (call: Call): Promise<Reply | null> => {
    const p = call.path;
    if (p[0] !== "v1" || p[1] !== "routine") return null;
    const at = `${call.method} ${p.slice(2).join("/")}`;
    const b = obj(call.body);
    try {
      switch (at) {
        case "GET ":
          return ok(s.state());
        case "POST act": {
          const a = parseAct(call.body);
          if (typeof a === "string") return err(400, a);
          const before = s.items[DATA_KEY];
          s.setData(apply(s.data(), a));
          if (s.items[DATA_KEY] !== before) changed();
          return ok(s.state());
        }
        case "POST walking": {
          const days = obj(b.days) as WalkDays;
          const from = typeof b.from === "string" ? b.from : "";
          const to = typeof b.to === "string" ? b.to : "";
          if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return err(400, "walking needs from and to (YYYY-MM-DD)");
          const saved = obj(s.json<unknown>(WALK_KEY, {}));
          s.items[WALK_KEY] = JSON.stringify({ ...saved, days: mergeWalk(s.walking(), days, from, to) });
          changed();
          return ok(s.state());
        }
        case "GET pending": {
          // `logged`: how many entries, so the owner's other PCs know this one's Routine is the one with them (net's
          // tabrelay.ts)
          const d = s.data();
          return ok({ rev: s.rev, pending: pendingToday(d), logged: Object.values(d.entries).reduce((n, l) => n + l.length, 0) });
        }
        case "GET view": {
          const sel = call.query.find(([k]) => k === "sel")?.[1] ?? "all";
          return ok(asJson({ rev: s.rev, ...fullView(s.data(), s.walking(), s.ride as ActiveRide | null, sel) }));
        }
        case "POST ride/finish": {
          const goal = typeof b.goal === "string" ? b.goal : "";
          const raw = Array.isArray(b.points) ? (b.points as unknown[]) : [];
          const points: Fix[] = raw.map(obj).map((p) => ({
            t: Number(p.t),
            lat: Number(p.lat),
            lon: Number(p.lon),
            acc: Number(p.acc),
            ...(typeof p.alt === "number" ? { alt: p.alt } : {}),
            ...(typeof p.altAcc === "number" ? { altAcc: p.altAcc } : {}),
            ...(typeof p.speed === "number" ? { speed: p.speed } : {}),
            ...(typeof p.seg === "number" ? { seg: p.seg } : {}),
          }));
          const movingMs = Number(b.movingMs);
          if (!goal || !Number.isFinite(movingMs) || movingMs < 0) return err(400, "ride/finish needs goal and movingMs");
          const kept = filterFixes(points);
          const ride = summarize(kept, movingMs);
          const id = uid();
          const at = Number.isFinite(Number(b.at)) ? Number(b.at) : Date.now();
          s.setData(apply(s.data(), { act: "ride", goal, ride, at, id }));
          s.items[`${ROUTINE_PREFIX}ride:${id}`] = JSON.stringify(kept);
          s.ride = null;
          changed();
          return ok(asJson({ ride, id }));
        }
        case "POST ride": {
          s.ride = b.active === null || b.active === undefined ? null : asJson(b.active);
          s.rev++;
          ctx?.changed();
          return ok(s.state());
        }
        case "POST import": {
          const read = typeof b.code === "string" && b.code.trim() !== "" ? await readByCode(b.code) : await readExport(typeof b.text === "string" ? b.text : "");
          if (b.confirm !== true) return ok(asJson({ summary: read.summary }));
          restore(read.bundle, s.items);
          changed();
          return ok(asJson({ summary: read.summary, state: s.state() }));
        }
        case "GET export": {
          const items: Record<string, string> = {};
          for (const [k, v] of Object.entries(s.items)) if (k.startsWith(ROUTINE_PREFIX)) items[k] = v;
          const bundle: ExportBundle = { app: EXPORT_APP, kind: "export", v: 1, exportedAt: new Date().toISOString(), items };
          return ok(asJson(bundle));
        }
        case "GET coach":
          return await coach();
        case "POST coach":
          return await coachSend(typeof b.text === "string" ? b.text : "");
        case "POST coach/undo":
          return coachUndo(typeof b.key === "string" ? b.key : "");
        default:
          return err(404, `no route ${call.method} v1/routine/${p.slice(2).join("/")}`);
      }
    } catch (e) {
      if (e instanceof ImportError) return err(400, e.message);
      return err(500, e instanceof Error ? e.message : String(e));
    }
  };

  return {
    id: "routine",
    start: (c) => {
      ctx = c;
      s = new RoutineStore(join(c.dir, "store.json"));
      // Screenshots (scripts/shot --env HARBOR_FAKE_ROUTINE=1): Igor's Plan with two weeks of made-up days.
      if (c.env.HARBOR_FAKE_ROUTINE === "1" && !s.items[DATA_KEY]) {
        s.setData(fakeData());
        s.items[WALK_KEY] = JSON.stringify({ days: fakeWalk() });
        s.save();
      }
    },
    route,
    store: () => s,
  };
}

/** Made-up data for screenshots: Igor's Plan, the last 16 days partly done, today half done, a stopwatch paused. */
export function fakeData(now = new Date()): AppData {
  let d = apply(defaultData(), { act: "plan", id: "igor" }, now.getTime());
  const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  for (let i = 16; i >= 1; i--) {
    const at = day0.getTime() - i * 86400_000;
    const k = dateKey(new Date(at));
    for (const g of d.goals) {
      const part = (i * 7 + g.name.length) % 5 === 0 ? 0.4 : 1;
      if ((i + g.name.length) % 6 === 0) continue;
      const entry: AppData["entries"][string][number] = { id: uid(), goalId: g.id, amount: Math.round(g.target * part), at };
      if (g.kind === "ride") entry.ride = { km: 8 + (i % 5), gainM: 40 + i * 3, durationSec: g.target, avgKmh: 18, thumb: [[0, 0.2], [0.3, 0.1], [0.6, 0.4], [0.9, 0.3], [1, 0.8], [0.5, 1], [0.1, 0.7], [0, 0.2]] };
      d = { ...d, entries: { ...d.entries, [k]: [...(d.entries[k] ?? []), entry] } };
    }
  }
  const t = now.getTime();
  d = apply(d, { act: "log", goal: "water", amount: 1750 }, t);
  d = apply(d, { act: "log", goal: "pushups", amount: 36 }, t);
  d = apply(d, { act: "log", goal: "abs", amount: 15 }, t);
  d = apply(d, { act: "timer", goal: "plank", cmd: "start" }, t - 75_000);
  d = apply(d, { act: "timer", goal: "plank", cmd: "pause" }, t);
  return d;
}

function fakeWalk(now = new Date()): WalkDays {
  const out: WalkDays = {};
  for (let i = 0; i < 56; i++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const km = Math.round((2 + 4 * Math.abs(Math.sin(i * 1.7)) + (day.getDay() === 0 ? 3 : 0)) * 100) / 100;
    out[dateKey(day)] = i % 9 === 4 ? { km, approx: true } : { km };
  }
  return out;
}

export const routineEngine = createRoutineEngine();
