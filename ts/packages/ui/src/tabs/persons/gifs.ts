// Animated pictures in the chat (Discord's GIF picker, .gif files and links, GIF stickers). Each GIF's frames are
// decoded once (sharp, off the main thread, at most `cap` pixels a side and FRAME_BUDGET bytes: longer ones keep every
// n-th frame) and drawn through one image per GIF, `frames` (PersonsBus.anim-frames; a tile's `anim` is its place + 1),
// which a timer swaps to the next frame. A GIF plays only while all of these hold: the window has the OS focus
// (`focus`), the Persons tab is on screen (`shown`), its message is in the open chat (`keep`) and inside the chat's
// view (PersonsBus.anim-seen), and it's one of the MAX_PLAYING nearest the bottom. The rest stay on the frame they
// were at, and with none playing there's no timer at all. GIFs of a chat that closed are let go (their places in
// `frames` reused); decoded GIFs of the open chat not playing go once there are more than BUDGET bytes of them
// (decoded again when they play).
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
/** At most this many GIFs play at once: those nearest the bottom (the newest messages). */
export const MAX_PLAYING = 4;
const NO_PX: Pixels = { width: 1, height: 1, data: new Uint8ClampedArray(4) };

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
  key: string;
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
  /** The open chat's rows drawn now, oldest first: their place. */
  private order = new Map<string, number>();
  /** Places in `frames` let go (a closed chat's GIFs), given to the next GIF read. */
  private free: number[] = [];
  /** The GIFs playing now (see the top). */
  private live = new Set<Slot>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private on = true;
  private focused = true;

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
      s = { key, n: 0, path, cap, mtime, anim: undefined, busy: false, at: 0, due: 0, rows: new Set(), used: 0 };
      this.slots.set(key, s);
    }
    s.rows.add(row);
    s.used = this.now();
    // read once to know it's animated (and get its place); after that only when it plays
    if (s.anim === undefined && size <= MAX_FILE && (!s.n || this.live.has(s))) this.read(s);
    return s.anim === null ? 0 : s.n;
  }

  /** A message row came into the chat's view (`on`) and/or one left it (`off`): "" for none. */
  seen(off: string, on: string): void {
    if (off) {
      const c = (this.seenRows.get(off) ?? 0) - 1;
      if (c > 0) this.seenRows.set(off, c);
      else this.seenRows.delete(off);
    }
    if (on) this.seenRows.set(on, (this.seenRows.get(on) ?? 0) + 1);
    this.update();
  }

  /** The open chat's rows drawn now, oldest first (none: no chat open). GIFs no row of it shows are let go. */
  keep(rows: Iterable<string>): void {
    this.order = new Map();
    let i = 0;
    for (const r of rows) this.order.set(r, i++);
    for (const r of this.seenRows.keys()) if (!this.order.has(r)) this.seenRows.delete(r);
    for (const s of this.slots.values()) {
      for (const r of s.rows) if (!this.order.has(r)) s.rows.delete(r);
      if (s.rows.size) continue;
      // another chat's (or scrolled far off): its frames go, its place is reused
      this.slots.delete(s.key);
      if (s.n) {
        this.frames.setRowData(s.n - 1, NO_PX);
        this.free.push(s.n);
      }
    }
    this.update();
  }

  /** The tab came on screen or left it: GIFs play only while it's there. */
  shown(on: boolean): void {
    this.on = on;
    this.update();
  }

  /** The window got the OS focus or lost it (or was minimized, hidden): GIFs play only while it has it. */
  focus(on: boolean): void {
    this.focused = on;
    this.update();
  }

  stop(): void {
    this.on = false;
    this.update();
  }

  /** Playing now (tests). */
  playing(): string[] {
    return [...this.live].filter((s) => s.anim).map((s) => s.path);
  }

  /** The frame timer is set (tests). */
  ticking(): boolean {
    return this.timer !== null;
  }

  /** Which GIFs play now; those that just began are read if they need it, their clocks start from now, and the timer is
   *  set for them alone (none: no timer). */
  private update(): void {
    const was = this.live;
    this.live = new Set();
    if (this.on && this.focused) {
      const last = (s: Slot): number => {
        let m = -1;
        for (const r of s.rows) if (this.seenRows.has(r)) m = Math.max(m, this.order.get(r) ?? 0);
        return m;
      };
      const cands = [...this.slots.values()].map((s) => ({ s, at: s.n && s.anim !== null ? last(s) : -1 })).filter((c) => c.at >= 0);
      cands.sort((a, b) => b.at - a.at);
      for (const c of cands.slice(0, MAX_PLAYING)) this.live.add(c.s);
    }
    const t = this.now();
    for (const s of this.live) {
      if (!was.has(s)) s.due = Math.max(s.due, t);
      if (s.anim === undefined) this.read(s);
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.schedule();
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
        // changed meanwhile, or let go (its chat closed)
        if (s.mtime !== mtime || this.slots.get(s.key) !== s) return;
        s.anim = a && a.frames.length > 1 ? a : null;
        if (!s.anim) return;
        if (!s.n) {
          const n = this.free.pop();
          if (n) this.frames.setRowData(n - 1, s.anim.frames[0]!);
          else this.frames.push(s.anim.frames[0]!);
          s.n = n ?? this.frames.rowCount();
          s.at = 0;
        } else this.frames.setRowData(s.n - 1, s.anim.frames[(s.at %= s.anim.frames.length)]!);
        s.due = this.now() + s.anim.delays[s.at]!;
        this.trim();
        this.changed();
        this.update();
      });
  }

  /** Decoded GIFs over BUDGET: the ones not playing go, the least recently drawn first (their frame now kept, copied:
   *  a frame is a view on the whole decoded GIF). */
  private trim(): void {
    const bytes = (s: Slot): number => (s.anim ? s.anim.frames.reduce((a, f) => a + f.data.byteLength, 0) : 0);
    let total = 0;
    for (const s of this.slots.values()) total += bytes(s);
    if (total <= BUDGET) return;
    const idle = [...this.slots.values()].filter((s) => s.anim && !this.live.has(s)).sort((a, b) => a.used - b.used);
    for (const s of idle) {
      if (total <= BUDGET) break;
      total -= bytes(s);
      const f = s.anim!.frames[s.at]!;
      if (s.n) this.frames.setRowData(s.n - 1, { width: f.width, height: f.height, data: f.data.slice() });
      s.anim = undefined;
    }
  }

  private schedule(): void {
    if (this.timer) return;
    let next = Infinity;
    for (const s of this.live) if (s.anim && s.n) next = Math.min(next, s.due);
    if (next === Infinity) return;
    this.timer = setTimeout(() => this.tick(), Math.max(16, next - this.now()));
  }

  private tick(): void {
    this.timer = null;
    const t = this.now();
    for (const s of this.live) {
      const a = s.anim;
      if (!a || !s.n || s.due > t) continue;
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
