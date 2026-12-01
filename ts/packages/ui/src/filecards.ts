// The files of a message, the same in every tab (DESIGN.md "Files in messages"): a card each (filecard.slint's
// `FileCard`) with a PDF's first page, a video's or odd picture's still, else the type's icon, colour and extension;
// "PDF · 2 pages · 65 KB"; and what a click does: the file comes here if it isn't (the card spins, a failure says why
// and a click tries again), then pictures and videos open in Hub's viewer and the rest in the system's app.
// A tab says where its files are and how they come (`FileFrom`), nothing else. Also a message's pictures, tiled.
import { existsSync } from "node:fs";
import { filekind, GLYPHS } from "@harbor/net";
import { FilePreviews, type PreviewTools } from "./filepreviews.ts";
import type { Pixels } from "./logos.ts";
import { Pictures } from "./pictures.ts";
import { type FileCardData, noPixels } from "./window.ts";

/** Previews download by themselves up to this many bytes; a larger file only when it's clicked. */
export const FILE_AUTO = 25 << 20;
const STILL_PX = 560;

/** One file of a message. */
export interface CardFile {
  /** Names it among all files (a route, or the chat and the path). "" when it can't be opened (still being sent). */
  key: string;
  name: string;
  type?: string | null;
  size: number | null;
  /** Its path as the message has it (Projects): what Download asks for. */
  path?: string;
  /** False: its preview never downloads it by itself (by default: up to FILE_AUTO, or of unknown size). */
  auto?: boolean;
  /** Its card has Download (a file an agent attached). */
  download?: boolean;
}

/** Where a tab's files are. */
export interface FileFrom {
  /** The file on this PC, when it's known to be here. */
  here(f: CardFile): string | null;
  /** Brings it here, or says why it can't. */
  fetch(f: CardFile): Promise<{ path: string | null; error: string }>;
}

export interface FileHost {
  changed(): void;
  toast(msg: string): void;
  /** Hub's viewer; `pictures`: the paths known to be pictures. */
  show(path: string, group: string[], pictures: string[]): void;
  /** The system's app for it; why not, or null. */
  openFile(path: string): Promise<string | null>;
  /** @harbor/media, once it's loaded. */
  media(): { preview: PreviewTools; images: Pick<typeof import("@harbor/media").images, "decodeBytes" | "FULL_PX"> } | null;
  native?(p: Pixels): Pixels;
}

/** The picture the viewer draws for a file: itself, or ffmpeg's still of one the decoder can't read (BMP, HEIC…).
 *  Without a still, itself: the viewer says why it can't be shown. */
export async function drawable(path: string, t: filekind.FileType, media: ReturnType<FileHost["media"]>): Promise<string> {
  if (t.kind !== "image" || t.direct || media === null) return path;
  return (await media.preview.still(path, media.images.FULL_PX).catch(() => null)) ?? path;
}

export class FileCards {
  private previews: FilePreviews;
  private pics: Pictures;
  private paths = new Map<string, string>();
  /** Downloads that failed on a click (why), and previews that couldn't come (not asked again by themselves). */
  private failed = new Map<string, string>();
  private missed = new Set<string>();
  private loading = new Set<string>();
  private fetching = new Map<string, Promise<{ path: string | null; error: string }>>();
  /** The cards drawn, for a click that only names one (`openKey`). */
  private drawn = new Map<string, { f: CardFile; from: FileFrom }>();

  constructor(private readonly host: FileHost) {
    this.previews = new FilePreviews(() => host.media()?.preview ?? null, () => host.changed(), { still: 480, pdf: STILL_PX });
    this.pics = new Pictures(
      () => host.changed(),
      (b, cap) => host.media()?.images.decodeBytes(b, cap).then((r) => r.image) ?? null,
      (p) => host.native?.(p) ?? p,
    );
  }

  /** The still of a file that's here (a picture the decoder can't read), or null until there is one. */
  still(path: string, t: filekind.FileType): string | null {
    return this.previews.get(path, t).still;
  }

  private here(f: CardFile, from: FileFrom): string | null {
    const p = this.paths.get(f.key) ?? from.here(f);
    return p !== null && existsSync(p) ? p : null;
  }

  private bring(f: CardFile, from: FileFrom): Promise<{ path: string | null; error: string }> {
    const going = this.fetching.get(f.key);
    if (going) return going;
    const p = from
      .fetch(f)
      .catch((e: unknown) => ({ path: null, error: e instanceof Error ? e.message : String(e) }))
      .then((r) => {
        if (r.path !== null) {
          if (this.paths.size >= 2000) this.paths.clear();
          this.paths.set(f.key, r.path);
        }
        return r;
      })
      .finally(() => this.fetching.delete(f.key));
    this.fetching.set(f.key, p);
    return p;
  }

  /** The card of `f` as it's drawn now. Only the cards drawn ask for their preview, and once. Its height depends on
   *  the file alone (`area`), so nothing moves when the preview comes or can't be made. */
  card(f: CardFile, from: FileFrom): FileCardData {
    const t = filekind.fileTypeOf(f.name, f.type);
    const pictured = t.kind === "pdf" || t.kind === "image" || t.kind === "video";
    const why = f.key === "" ? undefined : this.failed.get(f.key);
    if (f.key !== "") {
      if (this.drawn.size >= 2000) this.drawn.clear();
      this.drawn.set(f.key, { f, from });
    }
    const path = f.key === "" ? null : this.here(f, from);
    const auto = f.auto !== false && (f.size === null || f.size <= FILE_AUTO);
    // Nothing is fetched or decoded until the media package is here: its arrival draws the cards again.
    const ready = this.host.media() !== null;
    if (ready && pictured && path === null && auto && f.key !== "" && !this.missed.has(f.key) && !this.fetching.has(f.key)) {
      // Once by itself, whatever comes of it: a click asks again.
      if (this.missed.size >= 2000) this.missed.clear();
      this.missed.add(f.key);
      void this.bring(f, from).then((r) => r.path !== null && this.host.changed());
    }
    const info = ready && path !== null ? this.previews.get(path, t) : null;
    const px = pictured && info?.still ? this.pics.get(info.still, STILL_PX) : null;
    return {
      key: f.key,
      name: f.name || "file",
      kind: t.kind,
      thumb: px ?? noPixels,
      has_thumb: px !== null,
      area: pictured && f.key !== "" && (auto || path !== null),
      icon: GLYPHS[t.icon],
      tint: t.tint,
      ext: t.ext.length > 5 ? t.ext.slice(0, 4) : t.ext,
      meta: why !== undefined ? "Couldn't download · click to try again" : filekind.fileMeta(t, { size: f.size ?? info?.size ?? null, pages: info?.pages ?? null, duration: info?.duration ?? null }),
      loading: f.key !== "" && this.loading.has(f.key),
      failed: why !== undefined,
      can_open: f.key !== "",
      path: f.path ?? "",
      download: f.download === true,
      after: 0,
    };
  }

  /** The card drawn with that key was clicked. */
  openKey(key: string): void {
    const d = this.drawn.get(key);
    if (d) void this.open(d.f, d.from);
  }

  /** Opens `f`: downloaded first when it isn't here. */
  async open(f: CardFile, from: FileFrom): Promise<void> {
    if (f.key === "" || this.loading.has(f.key)) return;
    let path = this.here(f, from);
    if (path === null) {
      this.loading.add(f.key);
      this.failed.delete(f.key);
      this.host.changed();
      const got = await this.bring(f, from);
      this.loading.delete(f.key);
      if (got.path === null) {
        this.failed.set(f.key, got.error);
        this.host.changed();
        this.host.toast(`Couldn't download ${f.name}: ${got.error}`);
        return;
      }
      path = got.path;
    }
    this.failed.delete(f.key);
    this.host.changed();
    const t = filekind.fileTypeOf(f.name, f.type);
    if (t.kind === "image" || t.kind === "video") {
      const shown = await drawable(path, t, this.host.media());
      this.host.show(shown, [shown], t.kind === "image" ? [shown] : []);
      return;
    }
    const no = await this.host.openFile(path);
    if (no !== null) this.host.toast(`Couldn't open ${f.name}: ${no}`);
  }
}

/** The same card: nothing of it needs drawing again. */
export function sameFileCard(a: FileCardData, b: FileCardData): boolean {
  return a.key === b.key && a.name === b.name && a.thumb === b.thumb && a.has_thumb === b.has_thumb && a.area === b.area && a.meta === b.meta && a.loading === b.loading && a.failed === b.failed && a.can_open === b.can_open && a.download === b.download && a.path === b.path;
}

/** A picture's size in a message: at most 280 × 320, keeping its shape. */
export function fitImage(w: number | null, h: number | null, maxW = 280, maxH = 320): [number, number] {
  if (!w || !h) return [maxW, Math.round(maxW * 0.66)];
  const k = Math.min(1, maxW / w, maxH / h);
  return [Math.max(40, Math.round(w * k)), Math.max(40, Math.round(h * k))];
}

export interface Place {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A message's pictures and videos (filecard.slint's `PicGrid`): one keeps its shape (`fitImage`; a video of unknown
 *  size is 16:9); more go two by two in cropped cells, an odd last one takes the whole width. Each one's place, and
 *  the box they fill. */
export function pictureGrid(pics: readonly { width: number | null; height: number | null; video?: boolean }[], maxW = 280, cellH = 180, gap = 6): { places: Place[]; w: number; h: number } {
  const one = pics[0];
  if (one === undefined) return { places: [], w: 0, h: 0 };
  if (pics.length === 1) {
    const [w, h] = one.video && (!one.width || !one.height) ? [maxW, Math.round((maxW * 9) / 16)] : fitImage(one.width, one.height, maxW);
    return { places: [{ x: 0, y: 0, w, h }], w, h };
  }
  const half = Math.floor((maxW - gap) / 2);
  const places = pics.map((_, i) => {
    const alone = i === pics.length - 1 && i % 2 === 0;
    return { x: alone || i % 2 === 0 ? 0 : half + gap, y: Math.floor(i / 2) * (cellH + gap), w: alone ? maxW : half, h: cellH };
  });
  const rows = Math.ceil(pics.length / 2);
  return { places, w: maxW, h: rows * cellH + (rows - 1) * gap };
}
