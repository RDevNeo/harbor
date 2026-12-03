import { afterEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hasNameOnlySticker } from "../src/conn/discord-core.ts";
import { forgetStickerPacks, loadStickerPacks, parseStickerPacks, standardSticker } from "../src/stickerpacks.ts";

// part of Discord's real GET /api/v10/sticker-packs (three packs that each have a "Wave")
const PACKS = readFileSync(join(import.meta.dir, "fixtures", "discord-sticker-packs.json"), "utf8");
const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "packs-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  forgetStickerPacks();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("standard stickers by name", () => {
  it("maps a name to its sticker, the first pack's when several have it", () => {
    const idx = parseStickerPacks(JSON.parse(PACKS));
    // Wumpus Beyond's Wave (Lottie), not Cheerful Choco's (APNG) or Clyde's
    expect(idx.get("wave")).toEqual({ id: "749054660769218631", format: 3 });
    expect(idx.get("sing")).toEqual({ id: expect.stringMatching(/^\d+$/), format: expect.any(Number) });
    expect(idx.get("nope")).toBeUndefined();
    expect(parseStickerPacks(null).size).toBe(0);
    expect(parseStickerPacks({ sticker_packs: [{ stickers: [{ id: "../x", name: "Bad", format_type: 3 }] }] }).size).toBe(0);
  });

  it("reads Discord's list once, keeps it on disk, answers by name in any case", async () => {
    const dir = tmp();
    let asked = 0;
    const fetch = async () => (asked++, new Response(PACKS));
    expect(standardSticker(dir, "Wave")).toBeNull();
    await loadStickerPacks(dir, { fetch });
    expect(standardSticker(dir, "Wave")).toEqual({ id: "749054660769218631", format: 3 });
    expect(standardSticker(dir, " wave ")?.id).toBe("749054660769218631");
    expect(standardSticker(dir, "My server's sticker")).toBeNull();
    expect(existsSync(join(dir, "sticker-packs.json"))).toBe(true);
    // a new run: from disk, no request
    forgetStickerPacks();
    await loadStickerPacks(dir, { fetch });
    expect(asked).toBe(1);
    expect(standardSticker(dir, "WAVE")?.id).toBe("749054660769218631");
    // a week later: asked again
    const old = (Date.now() - 8 * 24 * 3600_000) / 1000;
    utimesSync(join(dir, "sticker-packs.json"), old, old);
    await loadStickerPacks(dir, { fetch });
    expect(asked).toBe(2);
  });

  it("offline or failing: nothing, and not asked again right away", async () => {
    const dir = tmp();
    let asked = 0;
    await loadStickerPacks(dir, { offline: true, fetch: async () => (asked++, new Response(PACKS)) });
    expect(asked).toBe(0);
    await loadStickerPacks(dir, { fetch: async () => (asked++, new Response("", { status: 500 })) });
    await loadStickerPacks(dir, { fetch: async () => (asked++, new Response(PACKS)) });
    expect(asked).toBe(1);
    expect(standardSticker(dir, "Wave")).toBeNull();
  });

  it("tells old name-only copies apart", () => {
    expect(hasNameOnlySticker({ content: "[Sticker: Wave]" })).toBe(true);
    expect(hasNameOnlySticker({ content: "[Sticker: Wave]", stickers: [{ id: "1", name: "Wave", format: 3 }] })).toBe(false);
    expect(hasNameOnlySticker({ content: "hi" })).toBe(false);
  });
});
