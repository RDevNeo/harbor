// Adding pictures and files, the one way every tab does it (DESIGN.md "Attachments"): the system's file picker, a
// picture pasted from the clipboard, and what a composer keeps of them (its limits said, never a file left out without a
// word). Composers show them with attach.slint's strip, filled by attachthumbs.ts.
import { statSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { dataDir } from "@harbor/store";

export interface PickOpts {
  title: string;
  /** Several at once (a composer); false: one (an icon). */
  multiple?: boolean;
  /** Only pictures: any Hub can show, or the photo formats people's services take. */
  pictures?: "all" | "photos";
  /** The folder it starts in. */
  dir?: string;
  /** Where a picker that can't open is said; without it, the window's own toast says it. */
  say?: (msg: string) => void;
}

/** The files picked; [] when cancelled. */
export async function pickFiles(o: PickOpts): Promise<string[]> {
  const { picker } = await import("@harbor/media");
  const before = picker.toast()?.msg;
  const got = await picker.pick({
    title: o.title,
    multiple: o.multiple ?? true,
    ...(o.pictures ? { filter: ["Images", o.pictures === "photos" ? picker.PHOTOS : picker.IMAGES] as const } : {}),
    ...(o.dir !== undefined ? { dir: o.dir } : {}),
  });
  const err = picker.toast()?.msg;
  if (got.length === 0 && err !== undefined && err !== before) o.say?.(err);
  return got;
}

/** The picture on the clipboard, saved under Hub's pastes folder; null when there's none. */
export async function pastedImage(): Promise<string | null> {
  const { clipboard } = await import("@harbor/media");
  const clip = await clipboard.read();
  if (clip?.type !== "image") return null;
  const dir = join(dataDir(), "pastes");
  await mkdir(dir, { recursive: true });
  const png = clip.bytes[0] === 0x89 && clip.bytes[1] === 0x50;
  const path = join(dir, `pasted-${Date.now()}.${png ? "png" : "jpg"}`);
  await writeFile(path, clip.bytes);
  return path;
}

/** What one message takes. */
export interface Limits {
  max: number;
  /** Said when there are more ("Up to 10 files a message"). */
  full: string;
  /** The most bytes of one file. */
  bytes: number;
  /** Whether it's a kind it takes ("is not a picture" when not). */
  picture?: (path: string) => boolean;
}

const sizeOf = (path: string): number | null => {
  try {
    return statSync(path).size;
  } catch {
    return null;
  }
};

/** `got` joins `have`, each file once and in order. What its limits leave out is in `said` ("" when nothing is). */
export function addFiles(have: readonly string[], got: readonly string[], l?: Limits, size: (path: string) => number | null = sizeOf): { files: string[]; said: string } {
  const files = [...have];
  const said: string[] = [];
  let over = 0;
  for (const p of got) {
    if (files.includes(p)) continue;
    if (l) {
      const n = size(p);
      const why = n === null ? "can't be read" : l.picture && !l.picture(p) ? "is not a picture" : n > l.bytes ? `is over ${l.bytes >> 20} MB` : "";
      if (why !== "") {
        said.push(`${basename(p)} ${why}`);
        continue;
      }
      if (files.length >= l.max) {
        over++;
        continue;
      }
    }
    files.push(p);
  }
  if (l && over > 0) said.push(`${l.full}: ${over} not attached`);
  return { files, said: said.join("; ") };
}
