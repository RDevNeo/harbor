// Lottie animations (Discord's format-3 stickers, whose only form is their JSON) drawn as a still PNG: ThorVG's
// WebAssembly build (dotlottie-web, software renderer into a plain buffer, no browser or canvas), loaded the first
// time one is needed. The picture is the first frame, as Discord draws a sticker that doesn't animate, unless that
// one is blank or half drawn (stickers that fade or pop in): then the middle-most frame showing nearly all of it.
import { pathToFileURL } from "node:url";

type DotLottieLib = typeof import("@lottiefiles/dotlottie-web");

let lib: Promise<DotLottieLib> | undefined;

function dotLottie(): Promise<DotLottieLib> {
  lib ??= (async () => {
    const [m, wasm] = await Promise.all([import("@lottiefiles/dotlottie-web"), import("./lottiewasm.ts")]);
    // from the file on disk: never the CDN it would fetch from otherwise
    m.DotLottie.setWasmUrl(pathToFileURL(wasm.default).href);
    return m;
  })().catch((e: unknown) => {
    lib = undefined;
    throw e;
  });
  return lib;
}

/** Where the frames to try are, as fractions of the animation: the first, then from the middle out. */
const PICKS = [0, 0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.1, 0.9];

/** How much of a frame is drawn (pixels not fully transparent). */
function coverage(rgba: Uint8Array): number {
  let n = 0;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i]! > 8) n++;
  return n;
}

/** Which of the frames tried (in PICKS' order) to keep: the first one showing nearly as much as the fullest one. */
export function pickFrame(tried: readonly { frame: number; covered: number }[]): number | null {
  const most = Math.max(0, ...tried.map((t) => t.covered));
  if (most === 0) return null;
  return tried.find((t) => t.covered >= most * 0.85)!.frame;
}

export interface LottieStill {
  /** RGBA, straight alpha, `size` x `size`. */
  rgba: Uint8Array;
  size: number;
  frame: number;
}

/** One still of a Lottie animation's JSON, `size` px square (the animation fit inside); null when nothing shows. */
export async function renderLottie(json: string, size = 320): Promise<LottieStill | null> {
  const { DotLottie } = await dotLottie();
  const player = new DotLottie({ canvas: { width: size, height: size }, data: json, autoplay: false, loop: false });
  try {
    await new Promise<void>((done, fail) => {
      const t = setTimeout(() => fail(new Error("the animation didn't load")), 10_000);
      player.addEventListener("load", () => (clearTimeout(t), done()));
      player.addEventListener("loadError", (e) => (clearTimeout(t), fail(e.error ?? new Error("not a Lottie animation"))));
    });
    const last = Math.max(0, player.totalFrames - 1);
    const tried: { frame: number; covered: number }[] = [];
    for (const f of [...new Set(PICKS.map((p) => Math.round(p * last)))]) {
      player.setFrame(f);
      const buf = player.buffer;
      tried.push({ frame: f, covered: buf ? coverage(buf) : 0 });
    }
    const frame = pickFrame(tried);
    if (frame === null) return null;
    player.setFrame(frame);
    const buf = player.buffer;
    if (!buf || buf.length !== size * size * 4) return null;
    return { rgba: buf.slice(), size, frame };
  } finally {
    player.destroy();
  }
}

/** A Lottie animation's JSON as a PNG (see renderLottie); null when it can't be drawn. */
export async function lottiePng(json: string, size = 320): Promise<Uint8Array | null> {
  const still = await renderLottie(json, size);
  if (!still) return null;
  const sharp = (await import("sharp")).default;
  const png = await sharp(still.rgba, { raw: { width: still.size, height: still.size, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer();
  return new Uint8Array(png);
}
