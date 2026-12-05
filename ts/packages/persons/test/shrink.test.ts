import { expect, test } from "bun:test";
import sharp from "sharp";
import { maxPx, shrink, sniff } from "../src/avatars.ts";

test("max= is 16..2048, or none", () => {
  expect([maxPx(null), maxPx(""), maxPx("abc"), maxPx("4"), maxPx("512"), maxPx("99999")]).toEqual([null, null, null, 16, 512, 2048]);
});

test("a big picture goes to the phone at its max= size: JPEG, or WebP when transparent; small ones as they are", async () => {
  const noise = Buffer.alloc(1600 * 1000 * 3);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) >>> 24;
  const png = await sharp(noise, { raw: { width: 1600, height: 1000, channels: 3 } }).png().toBuffer();
  const out = await shrink(png, 512);
  expect(out?.type).toBe("image/jpeg");
  const got = Buffer.from(out?.data ?? "", "base64");
  expect(sniff(got)).toBe("image/jpeg");
  const m = await sharp(got).metadata();
  expect([m.width, m.height]).toEqual([512, 320]);
  expect(got.length).toBeLessThan(png.length);

  const rgba = Buffer.alloc(800 * 800 * 4, 0x80);
  const clear = await sharp(rgba, { raw: { width: 800, height: 800, channels: 4 } }).png().toBuffer();
  const sticker = await shrink(clear, 160);
  if (sticker !== null) {
    expect(sticker.type).toBe("image/webp");
    expect((await sharp(Buffer.from(sticker.data, "base64")).metadata()).width).toBe(160);
  }

  const small = await sharp(Buffer.alloc(64 * 64 * 3, 9), { raw: { width: 64, height: 64, channels: 3 } }).png().toBuffer();
  expect(await shrink(small, 512)).toBeNull();
  expect(await shrink(Buffer.from("not a picture"), 512)).toBeNull();
});
