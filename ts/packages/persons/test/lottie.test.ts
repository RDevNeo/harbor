import { describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import sharp from "sharp";
import { lottiePng, pickFrame, renderLottie } from "../src/lottie.ts";
import { lottieStickerFile, lottieStickerRoute } from "../src/stickers.ts";

// Discord's built-in "Wave" sticker (id 749054660769218631, format 3): cdn.discordapp.com/stickers/<id>.json
const WAVE = gunzipSync(readFileSync(join(import.meta.dir, "fixtures", "discord-sticker-wave.json.gz"))).toString("utf8");

describe("Lottie stickers", () => {
  it("draws a real Discord Lottie sticker as a PNG with something on it", async () => {
    const png = await lottiePng(WAVE);
    expect(png).not.toBeNull();
    const { data, info } = await sharp(png!).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height, info.channels]).toEqual([320, 320, 4]);
    let drawn = 0;
    const colors = new Set<number>();
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! < 200) continue;
      drawn++;
      colors.add((data[i]! >> 4) * 256 + (data[i + 1]! >> 4) * 16 + (data[i + 2]! >> 4));
    }
    // Wumpus: a good part of the square, in several colours (not a blank or one-colour frame)
    expect(drawn).toBeGreaterThan(320 * 320 * 0.15);
    expect(colors.size).toBeGreaterThan(20);
    // transparent around it
    expect(data[3]).toBe(0);
  });

  it("keeps the first frame unless it shows much less than the fullest one", async () => {
    expect(pickFrame([{ frame: 0, covered: 900 }, { frame: 60, covered: 1000 }])).toBe(0);
    expect(pickFrame([{ frame: 0, covered: 10 }, { frame: 60, covered: 1000 }, { frame: 48, covered: 1000 }])).toBe(60);
    expect(pickFrame([{ frame: 0, covered: 0 }])).toBeNull();
    expect((await renderLottie(WAVE))?.frame).toBe(0);
  });

  it("isn't fooled by what isn't a Lottie animation", async () => {
    expect(await lottiePng("{}").catch(() => null)).toBeNull();
    expect(await lottiePng("not json").catch(() => null)).toBeNull();
  });

  it("downloads and draws a sticker once, then answers from disk; no network offline", async () => {
    const dir = mkdtempSync(join(tmpdir(), "persons-stickers-"));
    try {
      let asked = 0;
      const fetch = async (url: string): Promise<Response> => {
        asked++;
        expect(url).toBe("https://cdn.discordapp.com/stickers/749054660769218631.json");
        return new Response(WAVE, { headers: { "content-type": "application/json" } });
      };
      expect(await lottieStickerFile(dir, "749054660769218631", { offline: true, fetch })).toBeNull();
      const [a, b] = await Promise.all([lottieStickerFile(dir, "749054660769218631", { fetch }), lottieStickerFile(dir, "749054660769218631", { fetch })]);
      expect(a).toBe(join(dir, "stickers", "749054660769218631.png"));
      expect(b).toBe(a);
      expect(existsSync(a!)).toBe(true);
      expect(await lottieStickerFile(dir, "749054660769218631", { offline: true, fetch })).toBe(a);
      expect(asked).toBe(1);
      // only sticker ids reach a path or a URL
      expect(await lottieStickerFile(dir, "../../etc/passwd", { fetch })).toBeNull();
      expect(asked).toBe(1);
      // one that can't be had isn't asked for again right away
      const gone = async (): Promise<Response> => (asked++, new Response("", { status: 404 }));
      expect(await lottieStickerFile(dir, "12345678", { fetch: gone })).toBeNull();
      expect(await lottieStickerFile(dir, "12345678", { fetch: gone })).toBeNull();
      expect(asked).toBe(2);
      expect(lottieStickerRoute("749054660769218631", "Wave")).toBe("/v1/persons/sticker?id=749054660769218631&name=Wave");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
