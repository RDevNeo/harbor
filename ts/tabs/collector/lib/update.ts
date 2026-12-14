// Update: every lead of one list read again from its platform. Each of the four lists (Available, Approved, Sent,
// Restricted) has its own job; they all share one pool of readers per platform, so two pages updating at once read no
// faster than one, and a lead in two jobs (it changed list in between) is read once. The platforms go side by side; one
// that refuses (or fails too often in a row) is left alone, its other leads not reached, and the rest go on. A search
// on a platform goes first: its leads wait for it. A job is kept in state.json with the leads' own data, so a restart
// goes on with the leads left. How a lead is read and kept is the engine's (UpdaterDeps.read).
import { BLOCKED_LIMIT, PROFILE_DELAY_MS } from "./social.ts";
import type { CreatorPlatform } from "./types.ts";

export const UPDATE_LISTS = ["available", "approved", "bigdogs", "sent", "nocontact", "restricted"] as const;
export type UpdateList = (typeof UPDATE_LISTS)[number];

/** How many leads each platform updates at once, whichever pages asked (their profile reads go through `ReadGate`:
 *  TikTok's two take turns reading it, one's link pages and pictures while the other reads). Instagram: the user's own
 *  session. */
export const READ_POOL: Record<CreatorPlatform, number> = { youtube: 5, tiktok: 2, instagram: 1 };
/** Profile reads at once on a platform, whoever asks (`ReadGate`). TikTok's one at a time, as a run reads its
 *  creators: two at once had its WAF answer the second 403 while the first solved its challenge. */
export const READ_AT_ONCE: Record<CreatorPlatform, number> = { youtube: 5, tiktok: 1, instagram: 1 };
/** Least time between two profile reads' starts on a platform (a run's pace between two creators); Instagram's client
 *  keeps its own 2.5 s between any two calls. */
export const READ_GAP_MS: Record<CreatorPlatform, number> = { youtube: 350, tiktok: 0, instagram: 0 };
/** A pause after a read ends before the next starts: TikTok's is a run's pause after each creator. */
export const READ_REST_MS: Record<CreatorPlatform, number> = { youtube: 0, tiktok: PROFILE_DELAY_MS, instagram: 0 };
/** Restarts in a row without one lead done before a job gives up (Hub may be crashing on it). */
const RESUMES_MAX = 3;

const ORDER: readonly CreatorPlatform[] = ["youtube", "tiktok", "instagram"];
const LABEL: Record<CreatorPlatform, string> = { youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram" };

export interface UpdateJob {
  /** The list's leads when it started (record ids). */
  ids: string[];
  /** The leads done: "" updated, else why not ("Not found"). */
  done: Record<string, string>;
  /** Platforms left alone, and why: their other leads weren't reached. */
  left: Partial<Record<CreatorPlatform, string>>;
  startedAt: number;
  /** 0 while it goes. */
  endedAt: number;
  /** "" while it goes; "stopped" by the user; "restarted": cut by Hub restarting over and over. */
  end: "" | "done" | "stopped" | "restarted";
  resumes: number;
}
export type UpdateJobs = Partial<Record<UpdateList, UpdateJob>>;

export type ReadOutcome =
  | { r: "ok" }
  /** Not updated, and why; `answered`: the platform did answer (not found, private, no videos…), nothing is wrong with it. */
  | { r: "failed"; why: string; answered?: boolean }
  /** The platform refused: nothing more is asked of it. */
  | { r: "refused"; why: string }
  /** Nothing was read: a search on the platform began (tried again after it). */
  | { r: "held" }
  /** Nobody wants it any more (stopped, Hub closing), or the lead was removed: nothing kept. */
  | { r: "dropped" };

export interface UpdaterDeps {
  jobs: () => UpdateJobs;
  exists: (id: string) => boolean;
  /** Why a platform can't be read now ("resting until 14:20"), "" when it can. */
  closed: (p: CreatorPlatform) => string;
  /** What goes first on a platform (a search), and when it's over. */
  hold: (p: CreatorPlatform) => { why: string; over: Promise<unknown> } | null;
  /** `open`: whether it may still begin (false once its platform was left alone, e.g. while it waited for its turn). */
  read: (id: string, wanted: () => boolean, open: () => boolean) => Promise<ReadOutcome>;
  /** A lead was done, or a job ended (`ended`: the line to log). */
  moved: (ended?: string) => void;
}

const platformOf = (id: string): CreatorPlatform => id.slice(0, id.indexOf(":")) as CreatorPlatform;
const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

export class Updater {
  private closing = false;
  private started = false;
  private readonly workers: Record<CreatorPlatform, number> = { youtube: 0, tiktok: 0, instagram: 0 };
  /** Leads being read now. */
  private readonly now = new Set<string>();
  /** Reads in a row that failed, by platform. */
  private readonly bad: Record<CreatorPlatform, number> = { youtube: 0, tiktok: 0, instagram: 0 };
  /** The list whose lead goes next, by platform (the pages take turns). */
  private readonly turn: Record<CreatorPlatform, number> = { youtube: 0, tiktok: 0, instagram: 0 };
  private waiters: (() => void)[] = [];
  /** What a platform waits for now, said by a read ("waiting 60 s"). */
  readonly notes: Partial<Record<CreatorPlatform, string>> = {};

  constructor(private readonly o: UpdaterDeps) {}

  private running(): [UpdateList, UpdateJob][] {
    const jobs = this.o.jobs();
    return UPDATE_LISTS.flatMap((l): [UpdateList, UpdateJob][] => (jobs[l] && !jobs[l]!.endedAt ? [[l, jobs[l]!]] : []));
  }

  /** Whether any page is updating. */
  active(): boolean {
    return !this.closing && this.started && this.running().length > 0;
  }

  /** Until no page is updating. */
  settled(): Promise<void> {
    return this.active() ? new Promise((r) => this.waiters.push(r)) : Promise.resolve();
  }

  /** Starts updating a list's leads (`again`: goes on with the ones the last update didn't update); why not, else null. */
  start(list: UpdateList, ids: string[], again = false): string | null {
    const jobs = this.o.jobs();
    const last = jobs[list];
    if (last && !last.endedAt) return "It's updating already.";
    let job: UpdateJob;
    if (again) {
      if (!last) return "Nothing to try again.";
      // the ones updated stay done; a removed lead isn't one any more
      const left = last.ids.filter((id) => this.o.exists(id));
      job = { ...last, ids: left, done: Object.fromEntries(left.filter((id) => last.done[id] === "").map((id) => [id, ""])) };
    } else job = { ids: [...ids], done: {}, left: {}, startedAt: 0, endedAt: 0, end: "", resumes: 0 };
    if (!job.ids.length) return "There are no leads here.";
    Object.assign(job, { left: {}, startedAt: Date.now(), endedAt: 0, end: "", resumes: 0 });
    // read just now for another page that's still updating
    for (const [, other] of this.running()) for (const id of job.ids) if (other.done[id] === "") job.done[id] = "";
    if (!this.running().length) this.fresh();
    jobs[list] = job;
    this.started = true;
    this.go();
    return null;
  }

  /** After Hub started: the jobs it cut go on with the leads left. */
  resume(): void {
    if (this.closing || this.started) return;
    this.started = true;
    for (const [list, job] of this.running()) {
      if (job.resumes >= RESUMES_MAX) this.end(list, job, "restarted");
      else job.resumes++;
    }
    if (this.running().length) this.go();
  }

  /** Stops a list's update: what's being read only for it is dropped. */
  stop(list: UpdateList): void {
    const job = this.o.jobs()[list];
    if (job && !job.endedAt) this.end(list, job, "stopped");
  }

  /** The finished update's line goes. */
  dismiss(list: UpdateList): void {
    const jobs = this.o.jobs();
    if (jobs[list]?.endedAt) delete jobs[list];
  }

  /** Hub is closing: the jobs stay as they are, to go on at the next start. */
  dispose(): void {
    this.closing = true;
    this.wake();
  }

  reading(id: string): boolean {
    return this.now.has(id);
  }

  private fresh(): void {
    for (const p of ORDER) {
      this.bad[p] = 0;
      delete this.notes[p];
    }
  }

  private wake(): void {
    const w = this.waiters;
    this.waiters = [];
    for (const f of w) f();
  }

  private end(list: UpdateList, job: UpdateJob, how: "done" | "stopped" | "restarted"): void {
    job.end = how;
    job.endedAt = Date.now();
    this.o.moved(`Update of ${list[0]!.toUpperCase()}${list.slice(1)}: ${jobLine(job)}.`);
    if (!this.running().length) this.wake();
  }

  private open(job: UpdateJob, id: string): boolean {
    return !has(job.done, id) && job.left[platformOf(id)] === undefined;
  }

  /** The lead to read next on a platform: the pages take turns. */
  private next(p: CreatorPlatform): string | null {
    const jobs = this.running();
    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[(this.turn[p] + i) % jobs.length]![1];
      const id = job.ids.find((x) => platformOf(x) === p && !this.now.has(x) && this.open(job, x));
      if (id === undefined) continue;
      this.turn[p] = (this.turn[p] + i + 1) % jobs.length;
      return id;
    }
    return null;
  }

  private wanted(id: string): boolean {
    return !this.closing && this.running().some(([, j]) => j.ids.includes(id) && !has(j.done, id));
  }

  private go(): void {
    for (const p of ORDER) this.pump(p);
    this.check();
  }

  private pump(p: CreatorPlatform): void {
    if (this.closing || this.next(p) === null) return;
    while (this.workers[p] < READ_POOL[p]) {
      this.workers[p]++;
      void this.work(p).finally(() => {
        this.workers[p]--;
        // a job that started while this one was ending
        this.pump(p);
      });
    }
  }

  private async work(p: CreatorPlatform): Promise<void> {
    // never synchronously from the click that started it
    await Promise.resolve();
    while (!this.closing) {
      const why = this.o.closed(p);
      if (why) return this.leave(p, why);
      const hold = this.o.hold(p);
      if (hold) {
        if (this.next(p) === null) return;
        await Promise.race([hold.over, this.settled()]);
        continue;
      }
      const id = this.next(p);
      if (id === null) return;
      this.now.add(id);
      let out: ReadOutcome;
      try {
        out = this.o.exists(id) ? await this.o.read(id, () => this.wanted(id), () => this.wanted(id) && this.running().some(([, j]) => j.ids.includes(id) && this.open(j, id))) : { r: "dropped" };
      } catch (e) {
        out = { r: "failed", why: e instanceof Error ? e.message : String(e) };
      } finally {
        this.now.delete(id);
      }
      if (this.closing) return;
      this.took(p, id, out);
    }
  }

  private took(p: CreatorPlatform, id: string, out: ReadOutcome): void {
    if (out.r === "dropped" && !this.o.exists(id)) {
      // removed meanwhile: not one of this update's leads any more
      for (const [, j] of this.running()) j.ids = j.ids.filter((x) => x !== id);
    } else if (out.r === "ok" || out.r === "failed") {
      const why = out.r === "failed" ? out.why || "Couldn't be read" : "";
      for (const [, j] of this.running())
        if (j.ids.includes(id) && !has(j.done, id)) {
          j.done[id] = why;
          j.resumes = 0;
        }
      this.bad[p] = out.r === "failed" && !out.answered ? this.bad[p] + 1 : 0;
      if (this.bad[p] >= BLOCKED_LIMIT) {
        this.bad[p] = 0;
        this.leave(p, `stopped: ${BLOCKED_LIMIT} reads in a row failed (${why})`);
      }
    } else if (out.r === "refused") this.leave(p, out.why);
    this.o.moved();
    this.check();
  }

  /** A platform is left alone: its leads not read yet aren't reached. */
  private leave(p: CreatorPlatform, why: string): void {
    delete this.notes[p];
    for (const [, j] of this.running()) if (j.left[p] === undefined && j.ids.some((id) => platformOf(id) === p && !has(j.done, id))) j.left[p] = why;
    this.o.moved();
    this.check();
  }

  private check(): void {
    for (const [list, job] of this.running()) if (!job.ids.some((id) => this.open(job, id) || (this.now.has(id) && !has(job.done, id)))) this.end(list, job, "done");
  }
}

/** A page's update as it's shown (the PC and the phone draw the same words). */
export interface UpdateView {
  running: boolean;
  /** 0 to 1. */
  progress: number;
  /** "Updating 42 of 166 · 3 failed", "Updated 160 of 166 · 6 failed · 14:32", "Stopped at 42 of 166 · 14:32". */
  line: string;
  /** "YouTube 30/90 · TikTok 10/50 (waiting for the search)"; once it ended, only the platforms left alone and why. */
  detail: string;
  /** What trying the others again is called: "Retry failed", "Continue" ("" nothing left). */
  again: string;
  /** Each lead's state: "queued", "updating", "updated" or "failed: <why>" (absent: not reached). */
  leads: Record<string, string>;
}

const count = (job: UpdateJob): { all: number; done: number; ok: number; failed: number } => {
  const done = job.ids.filter((id) => has(job.done, id));
  const ok = done.filter((id) => job.done[id] === "").length;
  return { all: job.ids.length, done: done.length, ok, failed: done.length - ok };
};

/** "14:32" on this PC's clock. */
const CLOCK_FMT = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
export const clock = (t: number): string => (Number.isFinite(t) ? CLOCK_FMT.format(new Date(t)) : "Invalid Date");

/** What a job says about itself, without when. */
export function jobLine(job: UpdateJob): string {
  const n = count(job);
  const failed = n.failed ? ` · ${n.failed} failed` : "";
  if (!job.endedAt) return `Updating ${n.done} of ${n.all}${failed}`;
  if (job.end === "restarted") return `Stopped at ${n.done} of ${n.all}: Hub restarted${failed}`;
  if (job.end === "stopped") return `Stopped at ${n.done} of ${n.all}${failed}`;
  const missed = n.all - n.done;
  return `Updated ${n.ok} of ${n.all}${failed}${missed ? ` · ${missed} not reached` : ""}`;
}

export function updatesView(jobs: UpdateJobs, u: Pick<Updater, "reading" | "notes">, hold: UpdaterDeps["hold"]): Partial<Record<UpdateList, UpdateView>> {
  const out: Partial<Record<UpdateList, UpdateView>> = {};
  for (const list of UPDATE_LISTS) {
    const job = jobs[list];
    if (!job) continue;
    const running = !job.endedAt;
    const n = count(job);
    const parts: string[] = [];
    for (const p of ORDER) {
      const ids = job.ids.filter((id) => platformOf(id) === p);
      if (!ids.length) continue;
      const done = ids.filter((id) => has(job.done, id)).length;
      const left = job.left[p];
      if (running) {
        const why = left ?? (done < ids.length ? (hold(p)?.why ?? u.notes[p]) : undefined);
        parts.push(`${LABEL[p]} ${done}/${ids.length}${why ? ` (${why})` : ""}`);
      } else if (left) parts.push(`${LABEL[p]} ${left}`);
    }
    const leads: Record<string, string> = {};
    for (const id of job.ids) {
      const why = job.done[id];
      if (why !== undefined) leads[id] = why === "" ? "updated" : `failed: ${why}`;
      else if (running && u.reading(id)) leads[id] = "updating";
      else if (running && job.left[platformOf(id)] === undefined) leads[id] = "queued";
    }
    out[list] = {
      running,
      progress: n.all ? n.done / n.all : 0,
      line: running ? jobLine(job) : `${jobLine(job)} · ${clock(job.endedAt)}`,
      detail: parts.join(" · "),
      again: running || n.ok === n.all ? "" : n.done < n.all ? "Continue" : "Retry failed",
      leads,
    };
  }
  return out;
}

/** state.json's jobs, the bad ones dropped. */
export function parseJobs(raw: unknown): UpdateJobs {
  const out: UpdateJobs = {};
  if (!raw || typeof raw !== "object") return out;
  for (const list of UPDATE_LISTS) {
    const j = (raw as Record<string, unknown>)[list] as Partial<UpdateJob> | undefined;
    if (!j || typeof j !== "object" || !Array.isArray(j.ids) || !j.done || typeof j.done !== "object") continue;
    const ids = j.ids.filter((x): x is string => typeof x === "string" && ORDER.includes(platformOf(x)));
    if (!ids.length) continue;
    const texts = <K extends string>(o: unknown, keys: readonly K[]): Partial<Record<K, string>> => {
      const r: Partial<Record<K, string>> = {};
      for (const k of keys) if (o && typeof o === "object" && has(o, k) && typeof (o as Record<string, unknown>)[k] === "string") r[k] = (o as Record<K, string>)[k];
      return r;
    };
    const endedAt = Number(j.endedAt) || 0;
    out[list] = {
      ids,
      done: texts(j.done, ids) as Record<string, string>,
      left: texts(j.left, ORDER),
      startedAt: Number(j.startedAt) || 0,
      endedAt,
      end: !endedAt ? "" : j.end === "stopped" || j.end === "restarted" ? j.end : "done",
      resumes: Number(j.resumes) || 0,
    };
  }
  return out;
}

/**
 * Who may read profiles on a platform now: READ_AT_ONCE reads at once, READ_GAP_MS between two starts and READ_REST_MS
 * after one ends, whoever asks (an update, an opening detail, the background check). An opening detail goes first.
 */
export class ReadGate {
  private readonly on: Record<CreatorPlatform, number> = { youtube: 0, tiktok: 0, instagram: 0 };
  private readonly nextAt: Record<CreatorPlatform, number> = { youtube: 0, tiktok: 0, instagram: 0 };
  private readonly queue: Record<CreatorPlatform, (() => void)[]> = { youtube: [], tiktok: [], instagram: [] };

  constructor(private readonly sleep: (ms: number) => Promise<void>) {}

  busy(p: CreatorPlatform): boolean {
    return this.on[p] > 0;
  }

  async through<T>(p: CreatorPlatform, first: boolean, f: () => Promise<T>): Promise<T> {
    if (this.on[p] < READ_AT_ONCE[p]) this.on[p]++;
    else await new Promise<void>((r) => (first ? this.queue[p].unshift(r) : this.queue[p].push(r)));
    try {
      const now = Date.now();
      const at = Math.max(now, this.nextAt[p]);
      this.nextAt[p] = at + READ_GAP_MS[p];
      if (at > now) await this.sleep(at - now);
      return await f();
    } finally {
      if (READ_REST_MS[p]) this.nextAt[p] = Math.max(this.nextAt[p], Date.now() + READ_REST_MS[p]);
      // the place goes straight to whoever waits
      const next = this.queue[p].shift();
      if (next) next();
      else this.on[p]--;
    }
  }
}
