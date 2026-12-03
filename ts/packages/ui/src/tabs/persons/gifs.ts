// Animated pictures in the chat (Discord's GIF picker, .gif files and links, GIF stickers). Each GIF's frames are
// decoded once (sharp, off the main thread, at most `cap` pixels a side and FRAME_BUDGET bytes: longer ones keep every
// n-th frame) and drawn through one image per GIF, `frames` (PersonsBus.anim-frames; a tile's `anim` is its place + 1),
// which a timer swaps to the next frame. Only GIFs of messages in view (PersonsBus.anim-seen) play, only while the tab
// is on screen; the rest stay on the frame they were at. Decoded GIFs not playing go once there are more than BUDGET
// bytes of them (decoded again when they come back into view).
import { statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import * as slint from "slint-ui";
import type { Pixels } from "../../logos.ts";

export interface Anim {
  frames: Pixels[];
  /** How long each frame shows, in ms. */
  delays: number[];
}

/** A picture file's frames; null when it isn't animated (or can't be read). */
export type DecodeAnim = (bytes: Uint8Array, cap: number) => Promise<Anim | null>;

const BUDGET = 96 * 2 ** 20;
const FRAME_BUDGET = 24 * 2 ** 20;
const MAX_FRAMES = 240;
const MAX_FILE = 16 * 2 ** 20;

/** A GIF frame's delay as browsers play it: 0-10 ms (meant as "as fast as you can") is 100 ms, nothing under 20. */
export const frameDelay = (ms: number | undefined): number => (!ms || ms <= 10 ? 100 : Math.max(20, Math.round(ms)));

/** Which of `n` frames of `frameBytes` each are kept so they fit `budget` and `max`: every `step`-th. */
export const frameStep = (n: number, frameBytes: number, budget = FRAME_BUDGET, max = MAX_FRAMES): number => Math.max(1, Math.ceil(n / max), Math.ceil((n * frameBytes) / budget));

/** Frames by `step`: each kept one shows as long as those it stands for. */
export function thinned(frames: readonly Pixels[], delays: readonly number[], step: number): Anim {
  if (step <= 1) return { frames: [...frames], delays: [...delays] };
  const out: Anim = { frames: [], delays: [] };
  for (let i = 0; i < frames.length; i += step) {
    out.frames.push(frames[i]!);
    out.delays.push(delays.slice(i, i + step).reduce((a, b) => a + b, 0));
  }
  return out;
}

type Sharp = typeof import("sharp").default;

/** sharp's reading of an animated GIF/WebP: every frame whole (disposal applied), fitted into `cap`, RGBA. */
export function sharpAnim(lib: () => Promise<Sharp>): DecodeAnim {
  return async (bytes, cap) => {
    const sharp = await lib();
    const opts = { animated: true, limitInputPixels: 8192 * 8192, failOn: "none" as const };
    const meta = await sharp(bytes, opts)
      .metadata()
      .catch(() => null);
    if (!meta) return null;
    const pages = meta.pages ?? 1;
    const w = meta.width ?? 0;
    const ph = meta.pageHeight ?? meta.height ?? 0;
    if (pages < 2 || !w || !ph) return null;
    const k = Math.min(1, cap / w, cap / ph);
    const tw = Math.max(1, Math.round(w * k));
    const th = Math.max(1, Math.round(ph * k));
    const step = frameStep(pages, tw * th * 4);
    let pipe = sharp(bytes, opts);
    if (k < 1) pipe = pipe.resize({ width: tw, kernel: "linear" });
    const out = await pipe.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const fh = out.info.pageHeight ?? th;
    const fw = out.info.width;
    const n = Math.floor(out.info.height / fh);
    const fb = fw * fh * 4;
    const frames: Pixels[] = [];
    const delays: number[] = [];
    for (let i = 0; i < n; i++) {
      frames.push({ width: fw, height: fh, data: new Uint8ClampedArray(out.data.buffer, out.data.byteOffset + i * fb, fb) });
      delays.push(frameDelay(meta.delay?.[i]));
    }
    return n < 2 ? null : thinned(frames, delays, step);
  };
}

interface Slot {
  /** Its place in `frames`, + 1. */
  n: number;
  path: string;
  cap: number;
  mtime: number;
  /** undefined: not read (yet, or let go); null: not animated. */
  anim: Anim | null | undefined;
  busy: boolean;
  at: number;
  /** When its frame changes next (performance.now). */
  due: number;
  rows: Set<string>;
  used: number;
}

export class Gifs {
  /** The frame each GIF shows now. */
  readonly frames = new slint.ArrayModel<Pixels>([]);
  private slots = new Map<string, Slot>();
  private seenRows = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private on = true;

  constructor(
    /** A GIF was read: the chat is drawn again (its tiles get their `anim`). */
    private readonly changed: () => void,
    private readonly decode: DecodeAnim,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /**
   * The animation of a picture file a message row shows: its place in `frames` + 1, or 0 (not animated, or not read
   * yet: read now, and the chat drawn again once it is).
   */
  slot(path: string | null | undefined, cap: number, row: string): number {
    if (!path) return 0;
    const key = `${cap}:${path}`;
    let mtime: number;
    let size: number;
    try {
      const st = statSync(path);
      mtime = st.mtimeMs;
      size = st.size;
    } catch {
      return 0;
    }
    let s = this.slots.get(key);
    if (s && s.mtime !== mtime) {
      s.anim = undefined;
      s.mtime = mtime;
    }
    if (!s) {
      s = { n: 0, path, cap, mtime, anim: undefined, busy: false, at: 0, due: 0, rows: new Set(), used: 0 };
      this.slots.set(key, s);
    }
    s.rows.add(row);
    s.used = this.now();
    if (s.anim === undefined && size <= MAX_FILE) this.read(s);
    if (s.n && s.anim !== null) this.schedule();
    return s.anim === null ? 0 : s.n;
  }

  /** A message row came into view (`on`) and/or one left it (`off`): "" for none. */
  seen(off: string, on: string): void {
    if (off) {
      const c = (this.seenRows.get(off) ?? 0) - 1;
      if (c > 0) this.seenRows.set(off, c);
      else this.seenRows.delete(off);
    }
    if (on) this.seenRows.set(on, (this.seenRows.get(on) ?? 0) + 1);
    for (const s of this.slots.values()) if (s.anim === undefined && s.n && this.plays(s)) this.read(s);
    this.schedule();
  }

  /** The rows drawn now: the others are out of view (and their GIFs no longer theirs). */
  keep(rows: ReadonlySet<string>): void {
    for (const r of this.seenRows.keys()) if (!rows.has(r)) this.seenRows.delete(r);
    for (const s of this.slots.values()) for (const r of s.rows) if (!rows.has(r)) s.rows.delete(r);
  }

  /** The tab came on screen or left it: GIFs play only while it's there. */
  shown(on: boolean): void {
    this.on = on;
    if (on) {
      const t = this.now();
      for (const s of this.slots.values()) s.due = Math.max(s.due, t);
    }
    this.schedule();
  }

  stop(): void {
    this.on = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Playing now (tests). */
  playing(): string[] {
    return [...this.slots.values()].filter((s) => s.anim && this.plays(s)).map((s) => s.path);
  }

  private plays(s: Slot): boolean {
    if (!this.on) return false;
    for (const r of s.rows) if (this.seenRows.has(r)) return true;
    return false;
  }

  private read(s: Slot): void {
    if (s.busy) return;
    s.busy = true;
    const mtime = s.mtime;
    void readFile(s.path)
      .then((b) => this.decode(new Uint8Array(b.buffer, b.byteOffset, b.byteLength), s.cap))
      .then(
        (a) => a,
        () => null,
      )
      .then((a) => {
        s.busy = false;
        if (s.mtime !== mtime) return;
        s.anim = a && a.frames.length > 1 ? a : null;
        if (!s.anim) return;
        if (!s.n) {
          this.frames.push(s.anim.frames[0]!);
          s.n = this.frames.rowCount();
          s.at = 0;
        } else this.frames.setRowData(s.n - 1, s.anim.frames[(s.at %= s.anim.frames.length)]!);
        s.due = this.now() + s.anim.delays[s.at]!;
        this.trim();
        this.changed();
        this.schedule();
      });
  }

  /** Decoded GIFs over BUDGET: the ones not playing go, the least recently drawn first. */
  private trim(): void {
    const bytes = (s: Slot): number => (s.anim ? s.anim.frames.reduce((a, f) => a + f.data.byteLength, 0) : 0);
    let total = 0;
    for (const s of this.slots.values()) total += bytes(s);
    if (total <= BUDGET) return;
    const idle = [...this.slots.values()].filter((s) => s.anim && !this.plays(s)).sort((a, b) => a.used - b.used);
    for (const s of idle) {
      if (total <= BUDGET) break;
      total -= bytes(s);
      s.anim = undefined;
    }
  }

  private schedule(): void {
    if (this.timer) return;
    let next = Infinity;
    for (const s of this.slots.values()) if (s.anim && s.n && this.plays(s)) next = Math.min(next, s.due);
    if (next === Infinity) return;
    this.timer = setTimeout(() => this.tick(), Math.max(16, next - this.now()));
  }

  private tick(): void {
    this.timer = null;
    const t = this.now();
    for (const s of this.slots.values()) {
      const a = s.anim;
      if (!a || !s.n || !this.plays(s) || s.due > t) continue;
      // behind (a busy main thread, a long stall): on to the frame of now, not every one missed
      let guard = a.frames.length;
      while (s.due <= t && guard-- > 0) {
        s.at = (s.at + 1) % a.frames.length;
        s.due += a.delays[s.at]!;
      }
      if (s.due <= t) s.due = t + a.delays[s.at]!;
      this.frames.setRowData(s.n - 1, a.frames[s.at]!);
    }
    this.schedule();
  }
}
