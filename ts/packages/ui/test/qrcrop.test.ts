// Discord's sign-in picture cropped to its QR code (@harbor/connections qrcrop.ts), on a made-up login page: a real QR code
// (of made-up text) drawn where Discord draws it, among dark card colours and white text. The crop must still decode,
// with a QR decoder when this PC has one (zbarimg), and module by module always. The code's text is never printed.
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { cropSignInPicture, findQr, QR_BORDER, QR_SIDE } from "../../connections/src/qrcrop.ts";

const TEXT = "https://discord.com/ra/made-up-test-code-0123456789abcdefghijklmnopqrstuvwxyz";
const W = 1280;
const H = 768;

async function modulesOf(text: string): Promise<{ size: number; data: Uint8Array }> {
  const { default: QRCode } = await import("qrcode");
  const q = QRCode.create(text, { errorCorrectionLevel: "M" });
  return { size: q.modules.size, data: q.modules.data as Uint8Array };
}

/** A login page as Discord Host photographs it: background, card, white lines of text on the left, the code on the right. */
async function loginPage(text: string, scale = 4): Promise<{ png: Buffer; at: { x: number; y: number; side: number } }> {
  const px = new Uint8ClampedArray(W * H * 4);
  const fill = (x: number, y: number, w: number, h: number, c: [number, number, number]): void => {
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + w; i++) {
        const o = (j * W + i) * 4;
        [px[o], px[o + 1], px[o + 2], px[o + 3]] = [c[0], c[1], c[2], 255];
      }
  };
  fill(0, 0, W, H, [88, 101, 242]); // the blue background
  fill(248, 180, 784, 408, [49, 51, 56]); // the card
  for (let i = 0; i < 6; i++) fill(280, 220 + i * 50, 380 - i * 30, 12, [242, 243, 245]); // text and fields
  fill(280, 520, 420, 40, [88, 101, 242]); // the button
  const m = await modulesOf(text);
  const side = m.size * scale;
  const box = { x: 760, y: 220, pad: 8 };
  fill(box.x, box.y, side + 2 * box.pad, side + 2 * box.pad, [255, 255, 255]);
  for (let i = 0; i < m.size * m.size; i++) if (m.data[i]) fill(box.x + box.pad + (i % m.size) * scale, box.y + box.pad + Math.floor(i / m.size) * scale, scale, scale, [6, 6, 7]);
  fill(760, box.y + side + 2 * box.pad + 20, 176, 14, [242, 243, 245]); // "Log in with QR Code"
  const png = await sharp(Buffer.from(px.buffer), { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
  return { png, at: { x: box.x + box.pad, y: box.y + box.pad, side } };
}

/** The module grid read back from the crop (its border off): each module's centre, dark or light. */
async function readBack(png: Buffer, size: number): Promise<Uint8Array> {
  const { data, info } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
  const out = new Uint8Array(size * size);
  const step = QR_SIDE / size;
  for (let r = 0; r < size; r++)
    for (let c = 0; c < size; c++) {
      const x = Math.floor(QR_BORDER + (c + 0.5) * step);
      const y = Math.floor(QR_BORDER + (r + 0.5) * step);
      out[r * size + c] = data[y * info.width + x]! < 128 ? 1 : 0;
    }
  return out;
}

function zbar(png: Buffer): string | null {
  if (!Bun.which("zbarimg")) return null;
  const dir = mkdtempSync(join(tmpdir(), "hub-qrcrop-"));
  try {
    const f = join(dir, "qr.png");
    writeFileSync(f, png);
    const r = Bun.spawnSync(["zbarimg", "-q", "--raw", f], { stdout: "pipe", stderr: "ignore" });
    return r.stdout.toString().trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the code is found where it is on the page", async () => {
  const page = await loginPage(TEXT);
  const { data, info } = await sharp(page.png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const box = findQr(data, info.width, info.height)!;
  expect(box).not.toBeNull();
  expect(Math.abs(box.x - page.at.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(box.y - page.at.y)).toBeLessThanOrEqual(2);
  expect(Math.abs(box.size - page.at.side)).toBeLessThanOrEqual(3);
});

for (const scale of [3, 4, 5])
  test(`the crop is the code alone, big on a white border, and it decodes (modules ${scale}px on the page)`, async () => {
    const page = await loginPage(TEXT, scale);
    const out = await cropSignInPicture({ data: page.png.toString("base64"), mime: "image/png" });
    expect(out.found).toBe(true);
    expect(out.mime).toBe("image/png");
    const png = Buffer.from(out.data, "base64");
    const meta = await sharp(png).metadata();
    expect([meta.width, meta.height]).toEqual([QR_SIDE + 2 * QR_BORDER, QR_SIDE + 2 * QR_BORDER]);
    // the border is white all round
    const { data, info } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
    for (let i = 0; i < info.width; i++) for (const y of [0, QR_BORDER - 1, info.height - 1]) expect(data[y * info.width + i]).toBeGreaterThan(240);
    // module by module, it's the code that was drawn
    const m = await modulesOf(TEXT);
    const back = await readBack(png, m.size);
    let wrong = 0;
    for (let i = 0; i < back.length; i++) if (back[i] !== m.data[i]) wrong++;
    expect(wrong).toBe(0);
    // and a QR decoder reads it (compared, never printed)
    const read = zbar(png);
    if (read !== null) expect(read === TEXT).toBe(true);
  });

test("a page without a code comes back whole, not cropped", async () => {
  const blank = await sharp({ create: { width: W, height: H, channels: 4, background: "#313338" } }).png().toBuffer();
  const out = await cropSignInPicture({ data: blank.toString("base64"), mime: "image/png" });
  expect(out.found).toBe(false);
  expect(out.data).toBe(blank.toString("base64"));
});
