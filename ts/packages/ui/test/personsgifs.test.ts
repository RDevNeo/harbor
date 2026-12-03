// The chat's animated GIFs (tabs/persons/gifs.ts): frames read with sharp, thinned to a budget, played only while a
// message showing them is in view and the tab is on screen.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sharpLib } from "@harbor/media";
import { frameDelay, frameStep, Gifs, sharpAnim, thinned, type Anim } from "../src/tabs/persons/gifs.ts";

const dir = mkdtempSync(join(tmpdir(), "persons-gifs-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** An animated GIF of `n` frames (each a solid gray), `w` x `h`, `delay` ms each. */
async function gif(n: number, w: number, h: number, delay: number): Promise<Uint8Array> {
  const sharp = await sharpLib();
  const raw = new Uint8Array(w * h * n * 4);
  for (let i = 0; i < n; i++) raw.fill(Math.round((255 * i) / Math.max(1, n - 1)), i * w * h * 4, (i + 1) * w * h * 4);
  for (let i = 3; i < raw.length; i += 4) raw[i] = 255;
  const out = await sharp(raw, { raw: { width: w, height: h * n, channels: 4, pageHeight: h } }).gif({ delay: Array(n).fill(delay), loop: 0 }).toBuffer();
  return new Uint8Array(out);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("GIF frames", () => {
  test("delays as browsers play them; long GIFs thinned to the budget", () => {
    expect([frameDelay(0), frameDelay(10), frameDelay(15), frameDelay(70)]).toEqual([100, 100, 20, 70]);
    expect(frameStep(12, 300 * 155 * 4)).toBe(1);
    expect(frameStep(500, 4)).toBe(3);
    expect(frameStep(100, 1 << 20, 25 << 20)).toBe(4);
    const px = (v: number) => ({ width: 1, height: 1, data: new Uint8ClampedArray([v, v, v, 255]) });
    const t = thinned([px(0), px(1), px(2), px(3), px(4)], [10, 20, 30, 40, 50], 2);
    expect(t.frames.map((f) => f.data[0])).toEqual([0, 2, 4]);
    expect(t.delays).toEqual([30, 70, 50]);
  });

  test("sharp reads every frame of an animated GIF, fitted into the cap; a still one isn't animated", async () => {
    const read = sharpAnim(sharpLib);
    const a = (await read(await gif(4, 40, 20, 80), 20))!;
    expect(a.frames.length).toBe(4);
    expect(a.frames.map((f) => [f.width, f.height])).toEqual(Array(4).fill([20, 10]));
    expect(a.delays).toEqual([80, 80, 80, 80]);
    // each its own (the GIF's palette rounds the grays)
    const grays = a.frames.map((f) => f.data[0]!);
    expect(grays[0]).toBe(0);
    expect(grays.every((v, i) => i === 0 || v > grays[i - 1]! + 40)).toBe(true);
    expect(await read(await gif(1, 10, 10, 100), 100)).toBeNull();
    expect(await read(new Uint8Array([1, 2, 3]), 100)).toBeNull();
  });
});

describe("GIF player", () => {
  const px = (v: number) => ({ width: 1, height: 1, data: new Uint8ClampedArray([v, 0, 0, 255]) });
  const anim: Anim = { frames: [px(1), px(2), px(3)], delays: [20, 20, 20] };

  test("plays only while a row showing it is in view and the tab is on screen", async () => {
    const f = join(dir, "a.gif");
    writeFileSync(f, "x");
    let drawn = 0;
    const g = new Gifs(() => drawn++, async () => anim);
    expect(g.slot(f, 600, "m1")).toBe(0);
    await wait(10);
    expect(drawn).toBe(1);
    expect(g.slot(f, 600, "m1")).toBe(1);
    expect(g.frames.rowCount()).toBe(1);
    expect(g.playing()).toEqual([]);
    g.seen("", "m1");
    expect(g.playing()).toEqual([f]);
    await wait(70);
    const at = g.frames.rowData(0)!.data[0];
    expect(at).toBeGreaterThan(0);
    // out of view: stays on its frame
    g.seen("m1", "");
    expect(g.playing()).toEqual([]);
    const still = g.frames.rowData(0)!.data[0];
    await wait(60);
    expect(g.frames.rowData(0)!.data[0]).toBe(still);
    // in view, tab hidden: still
    g.seen("", "m1");
    g.shown(false);
    expect(g.playing()).toEqual([]);
    g.shown(true);
    expect(g.playing()).toEqual([f]);
    // the row isn't drawn any more
    g.keep(new Set());
    expect(g.playing()).toEqual([]);
    g.stop();
  });

  test("a still picture (or one that can't be read) isn't animated", async () => {
    const f = join(dir, "b.gif");
    writeFileSync(f, "x");
    const g = new Gifs(() => {}, async () => null);
    g.slot(f, 600, "m");
    await wait(10);
    expect(g.slot(f, 600, "m")).toBe(0);
    expect(g.slot(join(dir, "missing.gif"), 600, "m")).toBe(0);
    g.stop();
  });
});
