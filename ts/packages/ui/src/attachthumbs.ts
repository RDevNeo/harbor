import { basename } from "node:path";
import { filekind } from "@harbor/net";
import { audio as osAudio } from "@harbor/os";
import { drawable, type FileHost } from "./filecards.ts";
import { FilePreviews } from "./filepreviews.ts";
import type { Pixels } from "./logos.ts";
import { isImage } from "./logic/images.ts";
import { type FileItem, noPixels } from "./window.ts";

/** What is known of a file besides its name. */
export interface Look {
  /** The picture its tile shows; null: none (yet), a chip. */
  still: string | null;
  image: boolean;
  video: boolean;
  meta: string;
  audio: "" | "play" | "pause";
}

/** A picture by its name alone. */
const plain = (p: string): Look => ({ still: isImage(p) ? p : null, image: isImage(p), video: false, meta: "", audio: "" });

/** A composer's attachments as `FileItem`s (attach.slint), in every tab: an image is a tile showing its picture, anything else (or an image
 * that can't be decoded) a chip. Each picture is decoded once, small (`CAP` px on its long side: a 64 px picture on
 * a scaled or zoomed screen), and handed to the window as its own image, so redraws share it. */
export class AttachThumbs {
  static readonly CAP = 256;
  /** null: being decoded; false: it can't be. */
  private got = new Map<string, Pixels | null | false>();

  constructor(
    /** null: decoding isn't available yet. */
    private decode: (path: string, cap: number) => Promise<Pixels> | null,
    /** A picture arrived (or failed): the composer's files want building again. */
    private loaded: () => void,
    private native: (p: Pixels) => Pixels = (p) => p,
  ) {}

  /** `numbered`: images wear the number an agent's prompt calls them by (`[Image #N]`), never in a message to a person. */
  items(files: readonly string[], look: (path: string) => Look = plain, numbered = true): FileItem[] {
    let n = 0;
    let tiles = 0;
    let chips = 0;
    return files.map((p) => {
      const l = look(p);
      const t = l.still === null ? false : this.thumb(l.still);
      const tile = t !== false;
      return {
        name: basename(p),
        image: l.image,
        tile,
        thumb: t || noPixels,
        number: numbered && isImage(p) ? ++n : 0,
        slot: tile ? tiles++ : chips++,
        video: l.video,
        meta: l.meta,
        opens: true,
        audio: l.audio,
      };
    });
  }

  /** Pictures of files no draft holds any more are let go. */
  keep(attached: Iterable<readonly string[]>): void {
    const live = new Set<string>();
    for (const list of attached) for (const p of list) live.add(p);
    for (const p of this.got.keys()) if (!live.has(p)) this.got.delete(p);
  }

  private thumb(path: string): Pixels | null | false {
    const got = this.got.get(path);
    if (got !== undefined) return got;
    const job = this.decode(path, AttachThumbs.CAP);
    // Nothing decodes yet (the media package is still loading): a blank tile, asked again on the next build.
    if (job === null) return null;
    this.got.set(path, null);
    job.then(
      (image) => {
        if (this.got.get(path) !== null) return;
        this.got.set(path, this.native(image));
        this.loaded();
      },
      () => {
        if (this.got.get(path) !== null) return;
        this.got.set(path, false);
        this.loaded();
      },
    );
    return null;
  }
}

type Playing = { path: string; handle: osAudio.Playing | null; pos: number; since: number };

/** A composer's attachments, the same in every tab: the strip's items (a picture, a video's still or a PDF's first
 * page as a tile, the rest as chips, an audio file's with its play button; the tip has its type, length or pages, and
 * size), and what a click does (pictures and videos in Hub's viewer, browsing them all; the rest in the system's app). */
export class Attached {
  private previews: FilePreviews;
  private thumbs: AttachThumbs;
  /** An attached audio file playing here: where it was paused (s), and since when it plays (ms). */
  private playing: Playing | null = null;

  constructor(
    private readonly host: Omit<FileHost, "openFile" | "media"> & {
      openFile(path: string): Promise<string | null>;
      media(): (NonNullable<ReturnType<FileHost["media"]>> & { images: Pick<typeof import("@harbor/media").images, "decode"> }) | null;
    },
  ) {
    this.previews = new FilePreviews(() => host.media()?.preview ?? null, () => host.changed());
    this.thumbs = new AttachThumbs(
      (p, cap) => host.media()?.images.decode(p, null, cap).then((r) => r.image) ?? null,
      () => host.changed(),
      (p) => host.native?.(p) ?? p,
    );
  }

  /** The items of `list`; `all`: every composer's files, whose pictures are kept. */
  items(list: readonly string[], all: Iterable<readonly string[]>, numbered: boolean): FileItem[] {
    const held = [...all].flat();
    this.previews.keepOnly(held);
    this.thumbs.keep([held.flatMap((f) => this.previews.get(f).still ?? [])]);
    if (this.playing && !list.includes(this.playing.path)) this.stop();
    return this.thumbs.items(
      list,
      (p) => {
        const t = filekind.fileType(p);
        const info = this.previews.get(p);
        return {
          still: info.still,
          image: t.kind === "image",
          video: t.kind === "video",
          meta: filekind.fileMeta(t, info),
          audio: t.kind !== "audio" ? "" : this.playing?.path === p && this.playing.handle ? "pause" : "play",
        };
      },
      numbered,
    );
  }

  /** `list[i]` was clicked. */
  async open(list: readonly string[], i: number): Promise<void> {
    const f = list[i];
    if (f === undefined) return;
    const kind = filekind.fileType(f).kind;
    if (kind !== "image" && kind !== "video") {
      const no = await this.host.openFile(f);
      if (no !== null) this.host.toast(`Couldn't open ${basename(f)}: ${no}`);
      return;
    }
    const seen = list.map((path) => ({ path, t: filekind.fileType(path) })).filter((x) => x.t.kind === "image" || x.t.kind === "video");
    const shown = await Promise.all(seen.map((x) => drawable(x.path, x.t, this.host.media())));
    const at = shown[seen.findIndex((x) => x.path === f)];
    if (at !== undefined) this.host.show(at, shown, shown.filter((_, j) => seen[j]?.t.kind === "image"));
  }

  /** An audio file's play / pause: played here, from where it was paused. */
  play(f: string | undefined): void {
    if (f === undefined) return;
    const cur = this.playing;
    if (cur?.path === f && cur.handle) {
      cur.handle.stop();
      cur.handle = null;
      cur.pos += (Date.now() - cur.since) / 1000;
      this.host.changed();
      return;
    }
    cur?.handle?.stop();
    const st: Playing = { path: f, handle: null, pos: cur?.path === f ? cur.pos : 0, since: Date.now() };
    st.handle = osAudio.play(f, st.pos, 1, (error) => {
      if (this.playing !== st) return;
      this.playing = null;
      if (error) this.host.toast(`Couldn't play it: ${error}`);
      this.host.changed();
    });
    if (!st.handle) {
      this.host.toast("No audio player on this PC (install ffmpeg, or mpv)");
      return;
    }
    this.playing = st;
    this.host.changed();
  }

  /** Whether one plays now. */
  get sounds(): boolean {
    return this.playing?.handle != null;
  }

  stop(): void {
    this.playing?.handle?.stop();
    this.playing = null;
  }
}

/** Rows are the same when the model needn't change: a picture that arrived makes a new row. */
export function sameFile(a: FileItem, b: FileItem): boolean {
  return a.name === b.name && a.image === b.image && a.tile === b.tile && a.number === b.number && a.slot === b.slot && a.thumb === b.thumb && a.video === b.video && a.meta === b.meta && a.opens === b.opens && a.audio === b.audio;
}
