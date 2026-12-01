// Decoded pictures by file and size class, shared by what draws them (avatars, stills, a message's pictures). The files
// are read and decoded off the main thread. Pictures nothing asked for lately go once there are more than `BUDGET`.
import { statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { ByteLru } from "@harbor/store";
import type { Pixels } from "./logos.ts";

const BUDGET = 96 * 2 ** 20;
/** One asked for this recently may be on screen: it stays (or it would be decoded again on every draw). */
const SHOWN_MS = 60_000;
/** A file larger than this isn't read for a picture. */
const MAX_FILE = 60 * 2 ** 20;

interface Got {
  mtime: number;
  px: Pixels | null;
  asked: number;
}

export class Pictures {
  private done: ByteLru<string, Got>;
  private busy = new Set<string>();

  /** `decode`: null while the decoder isn't loaded yet (asked again on the next draw). */
  constructor(
    private readonly changed: () => void,
    private readonly decode: (bytes: Uint8Array, cap: number) => Promise<Pixels> | null,
    private readonly native: (p: Pixels) => Pixels = (p) => p,
    budget = BUDGET,
    private readonly now: () => number = Date.now,
  ) {
    this.done = new ByteLru({ budget, size: (g) => 64 + (g.px ? g.px.width * g.px.height * 4 : 0), pinned: (_, g) => this.now() - g.asked < SHOWN_MS });
  }

  get(path: string | null | undefined, cap = 96): Pixels | null {
    if (!path) return null;
    const key = `${cap}:${path}`;
    let st: { mtimeMs: number; size: number };
    try {
      st = statSync(path);
    } catch {
      return null;
    }
    const hit = this.done.get(key);
    if (hit) hit.asked = this.now();
    if (hit && hit.mtime === st.mtimeMs) return hit.px;
    if (!this.busy.has(key)) {
      this.busy.add(key);
      const job = st.size > MAX_FILE ? Promise.resolve(null) : readFile(path).then((b) => this.decode(new Uint8Array(b.buffer, b.byteOffset, b.byteLength), cap));
      void job
        .then(
          (px) => this.done.set(key, { mtime: st.mtimeMs, px: px ? this.native(px) : null, asked: this.now() }),
          () => this.done.set(key, { mtime: st.mtimeMs, px: null, asked: this.now() }),
        )
        .finally(() => {
          this.busy.delete(key);
          this.changed();
        });
    }
    return hit?.px ?? null;
  }
}
