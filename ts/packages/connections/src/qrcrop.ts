// Discord's sign-in page as Discord Host photographs it is the whole 1280x768 page, where the QR code is a small square on
// the login card's right side: too small to scan from a screen. This finds the code by its three finder patterns (the
// 1:1:3:1:1 squares in three of its corners), crops the page to it and draws it big on a white border, so a phone scans
// it from across a desk. Only pixels are looked at: the code is never read, kept or logged here.

/** Where the code is in the picture: its top-left corner and its side, in pixels (its own quiet zone left out). */
export interface QrBox {
  x: number;
  y: number;
  size: number;
}

interface Hit {
  x: number;
  y: number;
  module: number;
  n: number;
}

/** Dark or light, per pixel, from RGBA: by luminance against the picture's own middle grey. */
function darkness(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) out[i] = 0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]! < 128 ? 1 : 0;
  return out;
}

/** Five runs dark, light, dark, light, dark in about 1:1:3:1:1: a finder pattern's line through its middle. */
function finderRuns(r: number[]): number | null {
  const total = r[0]! + r[1]! + r[2]! + r[3]! + r[4]!;
  if (total < 7) return null;
  const m = total / 7;
  const one = (v: number): boolean => Math.abs(v - m) < m * 0.6;
  return one(r[0]!) && one(r[1]!) && Math.abs(r[2]! - 3 * m) < m * 1.3 && one(r[3]!) && one(r[4]!) ? m : null;
}

/** Along one column (or row) through `at`, centred where it was seen: the pattern's centre on that line and its module. */
function cross(dark: Uint8Array, w: number, h: number, x: number, y: number, vertical: boolean): { c: number; module: number } | null {
  const len = vertical ? h : w;
  const pos = vertical ? y : x;
  const get = (i: number): number => (vertical ? dark[i * w + x]! : dark[y * w + i]!);
  if (!get(pos)) return null;
  // the middle dark run, then two runs either way
  let a = pos;
  while (a > 0 && get(a - 1)) a--;
  let b = pos;
  while (b < len - 1 && get(b + 1)) b++;
  const runs: number[] = [0, 0, b - a + 1, 0, 0];
  let i = a - 1;
  for (const [slot, want] of [[1, 0], [0, 1]] as const) {
    while (i >= 0 && get(i) === want) {
      runs[slot] = runs[slot]! + 1;
      i--;
    }
  }
  i = b + 1;
  for (const [slot, want] of [[3, 0], [4, 1]] as const) {
    while (i < len && get(i) === want) {
      runs[slot] = runs[slot]! + 1;
      i++;
    }
  }
  const m = finderRuns(runs);
  return m === null ? null : { c: (a + b) / 2, module: m };
}

/** The finder patterns' centres in the picture (each seen on more than one row, and across). */
function finders(dark: Uint8Array, w: number, h: number): Hit[] {
  const hits: Hit[] = [];
  for (let y = 0; y < h; y++) {
    // the row's runs, starting with a dark one
    const runs: number[] = [];
    const starts: number[] = [];
    let x = 0;
    while (x < w && !dark[y * w + x]) x++;
    while (x < w) {
      const v = dark[y * w + x]!;
      const s = x;
      while (x < w && dark[y * w + x] === v) x++;
      runs.push(x - s);
      starts.push(s);
    }
    for (let k = 0; k + 4 < runs.length; k += 2) {
      const m = finderRuns(runs.slice(k, k + 5));
      if (m === null) continue;
      const cx = Math.round(starts[k + 2]! + runs[k + 2]! / 2);
      const v = cross(dark, w, h, cx, y, true);
      if (!v || Math.abs(v.module - m) > m * 0.5) continue;
      const hz = cross(dark, w, h, cx, Math.round(v.c), false);
      if (!hz || Math.abs(hz.module - m) > m * 0.5) continue;
      const mod = (m + v.module + hz.module) / 3;
      const near = hits.find((p) => Math.abs(p.x - hz.c) < mod * 2 && Math.abs(p.y - v.c) < mod * 2);
      if (near) {
        near.x = (near.x * near.n + hz.c) / (near.n + 1);
        near.y = (near.y * near.n + v.c) / (near.n + 1);
        near.module = (near.module * near.n + mod) / (near.n + 1);
        near.n++;
      } else hits.push({ x: hz.c, y: v.c, module: mod, n: 1 });
    }
  }
  return hits.filter((p) => p.n >= 2);
}

/** The code in an RGBA picture: three finder patterns of one size at the corners of a right angle. Null: none there. */
export function findQr(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number): QrBox | null {
  const dark = darkness(rgba, w, h);
  const hits = finders(dark, w, h);
  let best: { box: QrBox; score: number } | null = null;
  const d = (p: Hit, q: Hit): number => Math.hypot(p.x - q.x, p.y - q.y);
  for (let i = 0; i < hits.length; i++)
    for (let j = i + 1; j < hits.length; j++)
      for (let k = j + 1; k < hits.length; k++) {
        const three = [hits[i]!, hits[j]!, hits[k]!];
        const mod = three.reduce((s, p) => s + p.module, 0) / 3;
        if (three.some((p) => Math.abs(p.module - mod) > mod * 0.35)) continue;
        // the corner is the one across from the longest side
        for (let c = 0; c < 3; c++) {
          const a = three[c]!;
          const b = three[(c + 1) % 3]!;
          const e = three[(c + 2) % 3]!;
          const l1 = d(a, b);
          const l2 = d(a, e);
          const hyp = d(b, e);
          if (l1 < mod * 10 || Math.abs(l1 - l2) > Math.max(l1, l2) * 0.12 || Math.abs(hyp - Math.SQRT2 * (l1 + l2) / 2) > hyp * 0.12) continue;
          const xs = [a.x, b.x, e.x, b.x + e.x - a.x];
          const ys = [a.y, b.y, e.y, b.y + e.y - a.y];
          // a finder's centre is 3.5 modules in from the code's edge
          const x0 = Math.min(...xs) - 3.5 * mod;
          const y0 = Math.min(...ys) - 3.5 * mod;
          const side = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + 7 * mod;
          const box = { x: Math.max(0, Math.floor(x0)), y: Math.max(0, Math.floor(y0)), size: Math.ceil(side) };
          box.size = Math.min(box.size, w - box.x, h - box.y);
          const score = l1 + l2;
          if (!best || score > best.score) best = { box, score };
        }
      }
  return best?.box ?? null;
}

/** On screen the code is drawn this big (px), on a white border of `QR_BORDER`. */
export const QR_SIDE = 360;
export const QR_BORDER = 40;

/**
 * Discord Host's picture of the sign-in page, cropped to its QR code and made big on a white border (PNG, in memory).
 * `found: false`: no code could be found, and the whole page comes back as it was.
 */
export async function cropSignInPicture(image: { data: string; mime: string }): Promise<{ data: string; mime: string; found: boolean }> {
  const sharp = (await import("sharp")).default;
  const input = Buffer.from(image.data, "base64");
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const box = findQr(data, info.width, info.height);
  if (!box) return { ...image, found: false };
  // the code alone (whatever is around it on the page may be dark): the white border is its quiet zone
  const { x: left, y: top, size: side } = box;
  const out = await sharp(input)
    .extract({ left, top, width: side, height: side })
    .resize(QR_SIDE, QR_SIDE, { kernel: "nearest" })
    .flatten({ background: "#ffffff" })
    .extend({ top: QR_BORDER, bottom: QR_BORDER, left: QR_BORDER, right: QR_BORDER, background: "#ffffff" })
    .png()
    .toBuffer();
  return { data: out.toString("base64"), mime: "image/png", found: true };
}
