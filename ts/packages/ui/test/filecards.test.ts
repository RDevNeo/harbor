import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newOpened, transcriptCards } from "../src/cards.ts";
import { FileCards, type FileFrom, type FileHost, pictureGrid } from "../src/filecards.ts";
import { Pictures } from "../src/pictures.ts";
import { filekind } from "@harbor/net";
const { fileMeta, fileType, fileTypeOf, extOf, lengthText, sizeText } = filekind;
import { needsStill, restFiles } from "../src/tabs/persons/view.ts";

describe("the composer's attachment tiles", () => {
  test("each file's kind by its extension, any case", () => {
    const kinds = (names: string[]): string[] => names.map((n) => fileType(n).kind);
    expect(kinds(["a.JPG", "b.png", "c.webp", "d.gif", "e.avif", "f.svg", "g.bmp", "h.HEIC"])).toEqual(Array(8).fill("image"));
    expect(kinds(["/x/screenrecording-2026-11-27_12-19-33.mp4", "a.mov", "a.mkv", "a.webm", "a.avi", "a.mpv"])).toEqual(Array(6).fill("video"));
    expect(kinds(["a.mp3", "a.ogg", "a.opus", "a.wav", "a.m4a", "a.flac"])).toEqual(Array(6).fill("audio"));
    expect(kinds(["contract.PDF"])).toEqual(["pdf"]);
    expect(kinds(["a.docx", "a.xlsx", "a.csv", "a.txt", "a.zip", "a.apk", "README", ".bashrc"])).toEqual(Array(8).fill("file"));
  });

  test("pictures sharp reads go straight to the decoder; BMP and HEIC through ffmpeg", () => {
    expect(fileType("a.jpeg").direct).toBe(true);
    expect(fileType("a.bmp").direct).toBe(false);
    expect(fileType("a.heic").direct).toBe(false);
  });

  test("other files get their type's icon, colour and extension", () => {
    expect(fileType("report.docx")).toMatchObject({ icon: "FILE_TEXT", ext: "DOCX" });
    expect(fileType("app-release.apk")).toMatchObject({ icon: "SMARTPHONE", ext: "APK" });
    expect(fileType("files.zip")).toMatchObject({ icon: "ARCHIVE", ext: "ZIP" });
    expect(fileType("sheet.xlsx").tint).not.toBe(fileType("report.docx").tint);
    expect(fileType("noext")).toMatchObject({ icon: "FILE", ext: "" });
    expect(extOf("C:\\Users\\me\\a.Tar.GZ")).toBe("gz");
  });

  test("sizes and lengths as people read them", () => {
    expect(sizeText(980)).toBe("980 B");
    expect(sizeText(812 * 1024)).toBe("812 KB");
    expect(sizeText(12.34 * 1024 * 1024)).toBe("12 MB");
    expect(sizeText(2.5 * 1024 * 1024)).toBe("2.5 MB");
    expect(sizeText(1000 * 1024)).toBe("1.0 MB");
    expect(lengthText(7.4)).toBe("0:07");
    expect(lengthText(272)).toBe("4:32");
    expect(lengthText(3725)).toBe("1:02:05");
  });

  test("the line under the name: type, length or pages, size, each when known", () => {
    expect(fileMeta(fileType("a.mp4"), { size: 2.5 * 1024 * 1024, duration: 42 })).toBe("MP4 · 0:42 · 2.5 MB");
    expect(fileMeta(fileType("a.pdf"), { size: 812 * 1024, pages: 3 })).toBe("PDF · 3 pages · 812 KB");
    expect(fileMeta(fileType("a.pdf"), { pages: 1 })).toBe("PDF · 1 page");
    expect(fileMeta(fileType("a.mp3"), { size: null, duration: null })).toBe("MP3");
  });
});

describe("files in the chat's bubbles", () => {
  test("a received file without an extension gets its type from its MIME type", () => {
    expect(fileTypeOf("comprovante", "application/pdf").kind).toBe("pdf");
    expect(fileTypeOf("comprovante", "application/pdf").ext).toBe("PDF");
    expect(fileTypeOf("planilha", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").ext).toBe("XLSX");
    expect(fileTypeOf("a.pdf", "application/octet-stream").kind).toBe("pdf");
    expect(fileTypeOf("x", null).kind).toBe("file");
  });

  test("file cards: every file that isn't a picture, a video or the bubble's audio", () => {
    const f = (name: string, kind: string, o: Record<string, unknown> = {}) => ({ name, url: `/f/${name}`, raw: name, type: null, size: 1, width: null, height: null, kind, image: kind === "image", video: kind === "video", duration: null, ...o });
    const files = [f("a.jpg", "image"), f("b.mp4", "video"), f("c.ogg", "audio"), f("d.pdf", "file"), f("e.mp3", "audio"), f("f.zip", "file")];
    expect(restFiles({ files, voice: false }).map((x) => x.name)).toEqual(["d.pdf", "e.mp3", "f.zip"]);
    expect(needsStill("IMG_1.HEIC")).toBe(true);
    expect(needsStill("photo", "image/heic")).toBe(true);
    expect(needsStill("a.jpg")).toBe(false);
    expect(needsStill("a.pdf")).toBe(false);
  });
});

const dir = mkdtempSync(join(tmpdir(), "hub-filecards-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const settle = () => new Promise((r) => setTimeout(r, 30));

describe("the shared file cards", () => {
  const still = join(dir, "page.jpg");
  writeFileSync(still, "x");
  const make = () => {
    const log: string[] = [];
    const host: FileHost = {
      changed: () => void log.push("changed"),
      toast: (m) => void log.push(`toast ${m}`),
      show: (p, _, pics) => void log.push(`show ${p} ${pics.length}`),
      openFile: async (p) => (log.push(`open ${p}`), null),
      media: () => ({
        preview: { duration: async () => 42, still: async () => still, pdfPage: async (p) => (p.includes("bad") ? null : still), pdfPages: async (p) => (p.includes("bad") ? null : 2) },
        images: { FULL_PX: 4096, decodeBytes: async () => ({ image: { width: 2, height: 2, data: new Uint8ClampedArray(16) }, dims: [2, 2] as [number, number] }) },
      }),
    };
    return { cards: new FileCards(host), log };
  };
  const local: FileFrom = { here: (f) => f.path ?? null, fetch: async () => ({ path: null, error: "gone" }) };

  test("a PDF's page and count come in the place kept for them; a bad one keeps its icon there", async () => {
    const { cards } = make();
    for (const name of ["doc.pdf", "bad.pdf"]) {
      const path = join(dir, name);
      writeFileSync(path, "x".repeat(2048));
      const f = { key: path, name, size: 2048, path };
      const first = cards.card(f, local);
      expect(first).toMatchObject({ kind: "pdf", area: true, has_thumb: false, ext: "PDF", meta: "PDF · 2 KB" });
      await settle();
      cards.card(f, local);
      await settle();
      const then = cards.card(f, local);
      expect(then.area).toBe(true);
      expect(then.has_thumb).toBe(name === "doc.pdf");
      if (name === "doc.pdf") expect(then.meta).toBe("PDF · 2 pages · 2 KB");
    }
  });

  test("a preview downloads by itself once, up to 25 MB; a click tries again and says why it fails", async () => {
    const { cards, log } = make();
    let asks = 0;
    const from: FileFrom = { here: () => null, fetch: async () => (asks++, { path: null, error: "Media not available" }) };
    const small = { key: "k1", name: "a.pdf", size: 1000 };
    cards.card(small, from);
    await settle();
    cards.card(small, from);
    cards.card({ key: "k2", name: "b.pdf", size: 26 << 20 }, from);
    cards.card({ key: "k3", name: "c.zip", size: 10 }, from);
    cards.card({ key: "k4", name: "d.pdf", size: null, auto: false }, from);
    cards.card({ key: "", name: "sending.pdf", size: 10 }, from);
    await settle();
    expect(asks).toBe(1);
    expect(cards.card({ key: "k2", name: "b.pdf", size: 26 << 20 }, from).area).toBe(false);
    cards.openKey("k1");
    expect(cards.card(small, from).loading).toBe(true);
    await settle();
    expect(asks).toBe(2);
    expect(log).toContain("toast Couldn't download a.pdf: Media not available");
    expect(cards.card(small, from)).toMatchObject({ failed: true, loading: false, area: true });
  });

  test("a click opens pictures and videos in the viewer, the rest in the system's app", async () => {
    const { cards, log } = make();
    for (const name of ["a.webp", "b.heic", "c.mp4", "d.docx"]) {
      writeFileSync(join(dir, name), "x");
      await cards.open({ key: name, name, size: 1, path: join(dir, name) }, local);
    }
    expect(log.filter((l) => l !== "changed")).toEqual([`show ${join(dir, "a.webp")} 1`, `show ${still} 1`, `show ${join(dir, "c.mp4")} 0`, `open ${join(dir, "d.docx")}`]);
  });

  test("a message's pictures: one keeps its shape, more go two by two", () => {
    expect(pictureGrid([{ width: 1080, height: 2340 }])).toEqual({ places: [{ x: 0, y: 0, w: 148, h: 320 }], w: 148, h: 320 });
    expect(pictureGrid([{ width: null, height: null, video: true }]).h).toBe(158);
    const three = pictureGrid(Array(3).fill({ width: 1, height: 1 }));
    expect(three.places.map((p) => p.w)).toEqual([137, 137, 280]);
    expect([three.w, three.h]).toEqual([280, 366]);
  });

  test("a preview that comes in a Projects chat redraws its card without reading its text again", () => {
    const { cards } = make();
    const open = newOpened();
    const items = [{ kind: "user" as const, text: "see this", files: ["/x/a.zip"], at: 1, mentions: [], sender: "", intent: "" }];
    let meta = "ZIP";
    const build = () => transcriptCards(items, false, [], open, "", 0, () => [], null, null, () => [{ ...cards.card({ key: "", name: "a.zip", size: null }, local), meta }])[1];
    const one = build();
    expect(one?.files[0]?.name).toBe("a.zip");
    expect(build()).toBe(one);
    meta = "ZIP · 3 KB";
    const two = build();
    expect(two?.files[0]?.meta).toBe("ZIP · 3 KB");
    expect(two?.blocks).toBe(one?.blocks);
  });
});

test("decoded pictures stay within their budget, but never one asked for lately", async () => {
  let now = 0;
  const px = { width: 10, height: 10, data: new Uint8ClampedArray(400) };
  let decodes = 0;
  const pics = new Pictures(() => {}, async () => (decodes++, px), (p) => p, 600, () => now);
  const files = ["1", "2", "3"].map((n) => join(dir, `p${n}`));
  for (const f of files) {
    writeFileSync(f, "x");
    pics.get(f);
    await settle();
  }
  // All on screen: none was dropped for being over.
  expect(files.map((f) => pics.get(f) !== null)).toEqual([true, true, true]);
  now = 120_000;
  writeFileSync(join(dir, "p4"), "x");
  pics.get(join(dir, "p4"));
  await settle();
  expect(decodes).toBe(4);
  expect(pics.get(files[0])).toBeNull();
});
