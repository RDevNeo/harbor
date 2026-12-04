// The Person AI's answer for its bubble (persons.slint `PPart`): its markdown as the blocks Projects' chat draws
// (cards.ts `mdBlocks`, markdown.slint; bold drawn bold), its ```reply drafts as cards, its pictures and videos as
// tiles where they were (a click: Hub's viewer). The engine splits them (persons aiparts.ts).
import * as slint from "slint-ui";
import { mdBlocks } from "../../cards.ts";
import { fitImage } from "../../filecards.ts";
import type { Pixels } from "../../logos.ts";
import type { FileCardData, MdBlockData } from "../../window.ts";
import type { AiFileJson, AiMediaJson, AiPartJson } from "./view.ts";

/** A picture's tile (filecard.slint PicData). */
export interface PicJs {
  image: Pixels;
  x: number;
  y: number;
  w: number;
  h: number;
  video: boolean;
  dur: string;
  loading: boolean;
  at: number;
  tip: string;
  anim: number;
}

export interface PPartData {
  draft: boolean;
  text: string;
  block: MdBlockData;
  gap: number;
  /** A picture or video of the answer (`pic.at`: its place among the answer's, what a click opens), its caption. */
  has_pic: boolean;
  pic: PicJs;
  caption: string;
  /** A file the answer attached (`pic.at`: its place among the answer's files): the main chat's card, with Download. */
  has_file: boolean;
  file: FileCardData;
}

/** The largest a picture is drawn in the bubble (the bubble narrows it further when it's narrower). */
export const PIC_W = 360;
export const PIC_H = 320;
const NO_PX: Pixels = { width: 1, height: 1, data: new Uint8ClampedArray(4) };
const noPic = (at = 0): PicJs => ({ image: NO_PX, x: 0, y: 0, w: 0, h: 0, video: false, dur: "", loading: false, at, tip: "", anim: 0 });
/** A file's card until the caller draws it (FileCards.card). */
export const noFile = (name = "", path = ""): FileCardData => ({ key: "", name, kind: "", thumb: NO_PX, has_thumb: false, area: false, icon: "", tint: "#71717a", ext: "", meta: "", loading: false, failed: false, can_open: false, path, download: true, after: 0 });
const none = { has_pic: false, has_file: false, caption: "" };

/** A picture's tile at its own shape (`w`/`h` the file's, or the decoded picture's), up to PIC_W × PIC_H. */
export function picTile(m: AiMediaJson, at: number, px: Pixels | null): PicJs {
  const [w0, h0] = m.w && m.h ? [m.w, m.h] : px && px.width > 1 ? [px.width, px.height] : [null, null];
  // a video of unknown shape: 16:9 at full width (pictures: fitImage's default)
  const [w, h] = w0 === null && m.kind === "video" ? [PIC_W, Math.round((PIC_W * 9) / 16)] : fitImage(w0, h0, PIC_W, PIC_H);
  return { image: px ?? NO_PX, x: 0, y: 0, w, h, video: m.kind === "video", dur: "", loading: false, at, tip: m.caption || m.name, anim: 0 };
}

/** Projects' spacing is a blank 21px row of its 16px text; a bubble's 14px text gets half of it. */
const SCALE = 0.5;
/** Between a draft card and the text around it. */
export const DRAFT_GAP = 8;

const blank = (): MdBlockData => ({
  kind: "",
  text: slint.StyledText.fromPlainText(""),
  code: "",
  level: 0,
  marker: "",
  depth: 0,
  quote: 0,
  table: [],
  gap: 0,
  after: 0,
  bar_top: 0,
  bar_bottom: 0,
  trim: 0,
  plain: "",
  links: [],
  key: "",
});

/** The answer's pictures and videos in order (a part's `pic.at` indexes this). */
export const aiMedia = (parts: readonly AiPartJson[]): AiMediaJson[] => parts.flatMap((p) => (p.type === "media" ? p.media : []));
/** The answer's attached files in order (a file part's `pic.at` indexes this). */
export const aiFiles = (parts: readonly AiPartJson[]): AiFileJson[] => parts.flatMap((p) => (p.type === "file" ? p.files : []));

/** `owner`: whose markdown blocks these are (markdown.ts `registerBlock`), released by the caller when they go.
 *  Pictures come as tiles without their pixels (`picTile`'s size when the file's is known): the caller fills them in. */
export function aiSlintParts(parts: readonly AiPartJson[], owner: string | null = null): PPartData[] {
  const out: PPartData[] = [];
  let at = 0;
  let nth = 0;
  for (const p of parts) {
    if (p.type === "draft") {
      out.push({ ...none, draft: true, text: p.text, block: blank(), gap: out.length ? DRAFT_GAP : 0, pic: noPic(), file: noFile() });
      continue;
    }
    if (p.type === "media") {
      for (const m of p.media) out.push({ ...none, draft: false, text: "", block: blank(), gap: out.length ? DRAFT_GAP : 0, has_pic: true, pic: picTile(m, at++, null), caption: m.caption, file: noFile() });
      continue;
    }
    if (p.type === "file") {
      for (const f of p.files) out.push({ ...none, draft: false, text: "", block: blank(), gap: out.length ? DRAFT_GAP : 0, has_file: true, pic: noPic(nth++), file: noFile(f.name, f.path) });
      continue;
    }
    mdBlocks(p.text, -1, owner, true).forEach((b, i) => {
      const block = { ...b, gap: Math.round(b.gap * SCALE), after: Math.round(b.after * SCALE), bar_top: Math.round(b.bar_top * SCALE), bar_bottom: Math.round(b.bar_bottom * SCALE) };
      out.push({ ...none, draft: false, text: "", block, gap: i === 0 && out.length ? DRAFT_GAP : 0, pic: noPic(), file: noFile() });
    });
  }
  return out;
}
