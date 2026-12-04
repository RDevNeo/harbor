import { describe, expect, it } from "bun:test";
import { aiParts, aiPartsJson, type AiMediaPort } from "../src/aiparts.ts";
import * as media from "../../media/src/media.ts";

describe("aiParts", () => {
  it("splits drafts fenced as ```reply from the markdown around them", () => {
    expect(aiParts("Try this:\n```reply\nOi Luma!\nTudo bem?\n```\nor wait.")).toEqual([
      { type: "text", text: "Try this:" },
      { type: "draft", text: "Oi Luma!\nTudo bem?" },
      { type: "text", text: "or wait." },
    ]);
  });
  it("keeps a streaming (unclosed) draft up to the end", () => {
    expect(aiParts("```reply\nstreaming")).toEqual([{ type: "draft", text: "streaming" }]);
  });
  it("leaves other fences as markdown", () => {
    expect(aiParts("```js\ncode\n```")).toEqual([{ type: "text", text: "```js\ncode\n```" }]);
  });
  it("finds several drafts and plain answers", () => {
    expect(aiParts("No draft here.")).toEqual([{ type: "text", text: "No draft here." }]);
    expect(aiParts("```reply\nA\n```\n```reply pt\nB\n```").map((p) => p.text)).toEqual(["A", "B"]);
    expect(aiParts("")).toEqual([]);
  });
  it("gives the phone the text parts as blocks: bold, lists and inline code, no literal markers", () => {
    const parts = aiPartsJson("The payment is fixed.\n\n- **#28853 is paid.** Approved.\n- Deliver to `Rafarib113`.\n\n```reply\nOpa Yagas\n```");
    expect(parts.map((p) => p.type)).toEqual(["text", "draft"]);
    const text = parts[0];
    if (text?.type !== "text") throw new Error("no text part");
    expect(text.blocks[0]).toEqual({ type: "paragraph", spans: [{ text: "The payment is fixed." }] });
    const list = text.blocks[1];
    if (list?.type !== "list") throw new Error("no list");
    expect(list.items.length).toBe(2);
    const first = list.items[0]?.[0];
    expect(first?.type === "paragraph" && first.spans[0]).toEqual({ text: "#28853 is paid.", bold: true });
    expect(JSON.stringify(text.blocks)).not.toContain("**");
    expect(JSON.stringify(text.blocks)).toContain('"code":true');
    expect(parts[1]).toEqual({ type: "draft", text: "Opa Yagas" });
  });

  it("shows pictures and videos where they were, plain links to one too, each once (the main chat's media rules)", () => {
    // The engine's port (tabs/persons/engine.ts), with made-up file facts: both cards are the same 54785-byte PNG.
    const sizes: Record<string, number> = { "/up/1277/08115b.png": 54785, "/tmp/neobux-card/discord-igorcosta.png": 54785, "/up/clip.mp4": 9 };
    const port: AiMediaPort = {
      linked: (md) => media.linkedMedia(md),
      parts: (md) => media.parts(md),
      strip: (md) => media.stripRefs(md),
      find: (md) => media.find(md, null),
      facts: (p) => ({ w: p.endsWith(".png") ? 1080 : null, h: p.endsWith(".png") ? 1350 : null, size: sizes[p] ?? null }),
    };
    const text = [
      "Fiz a imagem com o seu Discord:",
      "",
      "![Cartão de contato no Discord](/up/1277/08115b.png)",
      "",
      "[discord-igorcosta.png](/tmp/neobux-card/discord-igorcosta.png)",
      "",
      "And the clip: [clip](/up/clip.mp4), plus [the doc](/tmp/a.pdf).",
      "",
      "```reply",
      "Me chama lá",
      "```",
    ].join("\n");
    const parts = aiPartsJson(text, port);
    expect(parts.map((p) => p.type)).toEqual(["text", "media", "text", "media", "draft"]);
    const card = parts[1];
    if (card?.type !== "media") throw new Error("no picture");
    expect(card.media).toEqual([{ name: "08115b.png", caption: "Cartão de contato no Discord", kind: "image", url: "/v1/image?path=%2Fup%2F1277%2F08115b.png&max=512", path: "/up/1277/08115b.png", w: 1080, h: 1350 }]);
    // older apps draw the link as before
    expect(card.blocks.length).toBe(1);
    // the same picture's temp file (same size and kind) isn't shown again
    const clip = parts[3];
    if (clip?.type !== "media") throw new Error("no clip");
    expect(clip.media.map((m) => [m.kind, m.path, m.url, m.poster])).toEqual([["video", "/up/clip.mp4", "/v1/media?path=%2Fup%2Fclip.mp4", "/v1/image?path=%2Fup%2Fclip.mp4&max=512"]]);
    // a paragraph's text stays, without its picture; other links stay links
    expect(parts[2]).toMatchObject({ type: "text", text: "And the clip: , plus [the doc](/tmp/a.pdf)." });
    // without the port (an engine that has none), the answer is markdown as before
    expect(aiPartsJson("![x](/up/a.png)").map((p) => p.type)).toEqual(["text"]);
  });

  it("shows the files it attached as the main chat's cards with Download, each after the paragraph that links it", () => {
    const port: AiMediaPort = { linked: (md) => media.linkedMedia(md), parts: (md) => media.parts(md), strip: (md) => media.stripRefs(md), find: (md) => media.find(md, null) };
    const pdf = "/d/hub/uploads/1277/files/0123456789abcdef0123/proposta.pdf";
    const zip = "/d/hub/uploads/1277/files/abcdefabcdefabcdef01/kit.zip";
    const text = [`Here is the proposal: [proposta.pdf](${pdf} "65536 bytes")`, "", "Then the rest.", "", `[kit.zip](${zip} "2048 bytes")`, "", "[not kept](/tmp/x.pdf)"].join("\n");
    const parts = aiPartsJson(text, port);
    expect(parts.map((p) => p.type)).toEqual(["text", "file", "text", "file", "text"]);
    const first = parts[1];
    if (first?.type !== "file") throw new Error("no file");
    expect(first.files).toEqual([{ name: "proposta.pdf", kind: "PDF", meta: expect.any(String), glyph: expect.any(String), url: `/v1/file?path=${encodeURIComponent(pdf)}&chat=1277`, size: 65536, path: pdf }]);
    // a paragraph of nothing but the link goes (the card stands for it); one with words keeps them, its link too
    expect(parts[0]).toMatchObject({ text: `Here is the proposal: [proposta.pdf](${pdf} "65536 bytes")` });
    expect(parts[2]).toMatchObject({ text: "Then the rest." });
    expect(parts[4]).toMatchObject({ text: "[not kept](/tmp/x.pdf)" });
  });
});
