// What an account did lately, so everything that uses it (Persons, AI) counts together: one log per real account (its
// kind and pinned identity), so adding it again never starts over. A place is taken in the log, on disk, before the
// thing is done; when the log can't be read or written, it isn't done. It keeps the load low and mistakes few; Discord
// Host has limits of its own on top.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { lock } from "@harbor/os";
import type { Kind } from "./registry.ts";

export const DAY = 24 * 3600;
export type PaceKind = "dm" | "upload" | "send" | "react" | "change" | "join" | "profile" | "avatar";
type Entry = [string, number];

interface Limit {
  label: string;
  gap: number;
  hour: number;
  day: number;
}

const LIMITS: Record<PaceKind, Limit> = {
  dm: { label: "new DMs", gap: 120, hour: 4, day: 10 },
  upload: { label: "file uploads", gap: 20, hour: 15, day: 60 },
  send: { label: "messages", gap: 1, hour: 120, day: 600 },
  react: { label: "reactions", gap: 1, hour: 120, day: 600 },
  change: { label: "changes", gap: 1, hour: 120, day: 600 },
  // one the user asked for at a time
  join: { label: "servers joined", gap: 600, hour: 2, day: 5 },
  profile: { label: "profiles read", gap: 10, hour: 10, day: 30 },
  avatar: { label: "pictures read", gap: 0, hour: 40, day: 40 },
};

/** Waits this short just happen; longer ones are said. */
const WAIT_UP_TO = 5;

export class Paced extends Error {}

const mins = (secs: number): string => (secs < 60 ? `${secs} s` : `${Math.floor((secs + 59) / 60)} min`);

/** Seconds to wait before `kind` (0: now). Throws Paced when that's too long to just wait. */
export function paceWait(kind: PaceKind, log: readonly Entry[], at: number): number {
  const l = LIMITS[kind];
  const of = (k: string): number[] => log.filter(([x, t]) => x === k && at - t < DAY).map(([, t]) => t).sort((a, b) => a - b);
  const stopped = of(`stop:${kind}`).at(-1);
  if (stopped !== undefined) throw new Paced(`Discord refused one of these, so Hub does no more for now. The next one can go in about ${mins(stopped + DAY - at)}.`);
  const times = of(kind);
  const hour = times.filter((t) => at - t < 3600).length;
  if (times.length >= l.day) throw new Paced(`Paced: ${times.length} ${l.label} in the last day is Hub's limit. The next one can go in about ${mins(times[times.length - l.day]! + DAY - at)}.`);
  if (hour >= l.hour) throw new Paced(`Paced: ${hour} ${l.label} in the last hour is Hub's limit. The next one can go in about ${mins(times[times.length - l.hour]! + 3600 - at)}.`);
  const last = times.at(-1);
  const left = last === undefined ? 0 : last + l.gap - at;
  if (left > WAIT_UP_TO) throw new Paced(`Paced: Hub spaces out ${l.label}. The next one can go in about ${mins(left)}.`);
  return Math.max(0, left);
}

/** A real account's log file: the same for its kind and identity whatever its ids in Hub. */
export const paceFile = (dir: string, kind: Kind, identity: string): string => join(dir, "pace", `${createHash("sha256").update(`${kind}:${identity}`).digest("hex").slice(0, 20)}.json`);

export class Pace {
  constructor(
    private readonly file: string,
    private readonly now: () => number = () => Math.floor(Date.now() / 1000),
    private readonly sleep: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  /** The log, changed and written in one step under its lock. Throws when it can't be, and then nothing may be done. */
  private change<T>(fn: (log: Entry[], at: number) => { log: Entry[] | null; out: T }): T {
    let held: { release(): void } | null | undefined;
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      held = lock.hold(`${this.file}.lock`, false);
      if (held === null || held === undefined) throw new Error("busy");
      let log: Entry[] = [];
      if (existsSync(this.file)) {
        const v = JSON.parse(readFileSync(this.file, "utf8")) as unknown;
        if (!Array.isArray(v) || !v.every((e) => Array.isArray(e) && typeof e[0] === "string" && typeof e[1] === "number")) throw new Error("damaged");
        log = v as Entry[];
      }
      const at = this.now();
      const r = fn(log.filter(([, t]) => at - t < DAY), at);
      if (r.log) {
        const tmp = `${this.file}.${process.pid}.tmp`;
        writeFileSync(tmp, JSON.stringify(r.log), { mode: 0o600 });
        renameSync(tmp, this.file);
      }
      return r.out;
    } catch (e) {
      if (e instanceof Paced) throw e;
      throw new Error("Hub can't keep count of what this account sends, so nothing was sent.");
    } finally {
      held?.release();
    }
  }

  /** Takes a place for `kind`, after a short wait if one is due; returns what gives it back. */
  async reserve(kind: PaceKind): Promise<() => void> {
    for (;;) {
      const got = this.change<{ wait: number } | { at: number }>((log, at) => {
        const wait = paceWait(kind, log, at);
        return wait > 0 ? { log: null, out: { wait } } : { log: [...log, [kind, at]], out: { at } };
      });
      if ("wait" in got) {
        await this.sleep(got.wait * 1000);
        continue;
      }
      let given = false;
      // only when it surely wasn't done
      return () => {
        if (given) return;
        given = true;
        try {
          this.change((log) => {
            const i = log.findLastIndex(([k, t]) => k === kind && t === got.at);
            return { log: i < 0 ? null : log.toSpliced(i, 1), out: null };
          });
        } catch {
          // counted though it wasn't done: the next one waits a little longer
        }
      };
    }
  }

  /** Discord refused one: no more of `kind` for a day. */
  refused(kind: PaceKind): void {
    this.change((log, at) => ({ log: [...log, [`stop:${kind}`, at]], out: null }));
  }

  /** Puts an older log's entries in (the same entry twice counts once: it can be run again). */
  merge(entries: readonly Entry[]): void {
    this.change((log, at) => {
      const seen = new Map<string, number>();
      const count = (l: readonly Entry[]): Map<string, number> => {
        const m = new Map<string, number>();
        for (const e of l) m.set(JSON.stringify(e), (m.get(JSON.stringify(e)) ?? 0) + 1);
        return m;
      };
      const here = count(log);
      const out = [...log];
      for (const e of entries.filter(([, t]) => at - t < DAY)) {
        const k = JSON.stringify(e);
        seen.set(k, (seen.get(k) ?? 0) + 1);
        if (seen.get(k)! > (here.get(k) ?? 0)) out.push(e);
      }
      return { log: out, out: null };
    });
  }
}
