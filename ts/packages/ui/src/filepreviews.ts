// What is shown of a file that's on this PC, in every tab (a composer's tiles, a message's cards), learnt once per file
// in the background (then drawn again): its size, a video's or audio file's length, and its still: the picture itself
// (sharp reads it), a frame of a video or of a picture only ffmpeg reads (BMP, HEIC…), a PDF's first page and page
// count. A tool that isn't installed leaves its part out: the type's icon and what is known are shown.
import { statSync } from "node:fs";
import { filekind } from "@harbor/net";

/** @harbor/media's preview.ts (the window loads that package after its first frame). */
export type PreviewTools = Pick<typeof import("@harbor/media").preview, "duration" | "still" | "pdfPage" | "pdfPages">;

export interface FileInfo {
  size: number | null;
  /** The file its picture is decoded from; null: none (yet). */
  still: string | null;
  duration: number | null;
  pages: number | null;
}

/** Files known at once: a few numbers each. */
const MAX_KNOWN = 1000;

export class FilePreviews {
  private known = new Map<string, FileInfo>();
  /** `px`: the stills' size (a video's or odd picture's width, a PDF page's long side): small for a composer's tiles,
   *  larger for a message's cards. `tools`: null while they aren't loaded yet. */
  constructor(
    private readonly tools: () => PreviewTools | null,
    private readonly changed: () => void,
    private readonly px: { still: number; pdf: number } = { still: 320, pdf: 240 },
  ) {}

  /** `t`: the file's type when its path doesn't say it (a received file without an extension). */
  get(path: string, t: filekind.FileType = filekind.fileType(path)): FileInfo {
    const hit = this.known.get(path);
    if (hit) return hit;
    let size: number | null = null;
    try {
      size = statSync(path).size;
    } catch {
      // gone
    }
    const info: FileInfo = { size, still: t.kind === "image" && t.direct ? path : null, duration: null, pages: null };
    const asks = t.kind === "video" || t.kind === "audio" || t.kind === "pdf" || (t.kind === "image" && !t.direct);
    const tools = this.tools();
    // Not loaded yet: asked again on the next draw.
    if (asks && tools === null) return info;
    if (this.known.size >= MAX_KNOWN) for (const k of [...this.known.keys()].slice(0, MAX_KNOWN / 4)) this.known.delete(k);
    this.known.set(path, info);
    if (!asks || tools === null) return info;
    const jobs: Promise<unknown>[] = [];
    if (t.kind === "video" || t.kind === "audio") jobs.push(tools.duration(path).then((d) => (info.duration = d)));
    if (t.kind === "video" || (t.kind === "image" && !t.direct)) jobs.push(tools.still(path, this.px.still).then((p) => (info.still = p)));
    if (t.kind === "pdf") jobs.push(tools.pdfPage(path, this.px.pdf).then((p) => (info.still = p)), tools.pdfPages(path).then((n) => (info.pages = n)));
    void Promise.all(jobs.map((j) => j.catch(() => null))).then(() => this.changed());
    return info;
  }

  /** Drops what's known of files no composer holds any more. */
  keepOnly(paths: Iterable<string>): void {
    const keep = new Set(paths);
    for (const k of [...this.known.keys()]) if (!keep.has(k)) this.known.delete(k);
  }
}
