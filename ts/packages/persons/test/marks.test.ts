// The PC's side: pills over the drawn text, the composer's @ list, cards' sizes (ui/src/tabs/persons).
import { describe, expect, it } from "bun:test";
import { inlineLayout, parseCustom, plainEmoji } from "../../ui/src/tabs/persons/emoji.ts";
import { messageLinks } from "../../ui/src/tabs/persons/links.ts";
import { drawnSpans, findMentionable, mentionInsert, mentionQuery, pillWords } from "../../ui/src/tabs/persons/marks.ts";
import { CARD_MEDIA, cardRows, chatRows, type CardJson, type ChatJson, type MsgJson } from "../../ui/src/tabs/persons/view.ts";

describe("pills", () => {
  it("are at their words in the drawn text, in bytes, past accents and custom emoji", () => {
    const text = "é <:pog:123456789012345678> @Ana Paula!";
    const from = text.indexOf("@");
    const drawn = inlineLayout(text).text;
    const spans = drawnSpans(text, [{ from, to: from + 10, kind: "user", me: true }]);
    const bytes = Buffer.from(drawn);
    expect(spans.map((s) => bytes.subarray(s.from, s.to).toString())).toEqual(["@Ana Paula"]);
    const words = pillWords(drawn, spans);
    expect(words.map((w) => [bytes.subarray(w.from, w.to).toString(), w.me])).toEqual([["@Ana", true], ["Paula", true]]);
    expect(words[0]!.next).toBe(words[1]!.from);
    expect(drawnSpans("abc", [{ from: 2, to: 9, kind: "user" }])).toEqual([]);
  });
  it("take the link colour without being links", () => {
    const text = "@Igor https://a.com";
    const r = messageLinks(text, [{ from: 0, to: 5 }]);
    expect(r.links.map((l) => l.url)).toEqual(["https://a.com"]);
    expect(r.markdown).toContain("](<mention:>)");
    expect(messageLinks("@https://x.com", [{ from: 0, to: 14 }]).links).toEqual([]);
  });
  it("custom emoji in code stay as typed", () => {
    expect(parseCustom("`<:a1:123456789012345678>`")).toEqual([{ kind: "text", text: "`<:a1:123456789012345678>`" }]);
    expect(plainEmoji("`<:a1:123456789012345678>` <:b1:123456789012345678>")).toBe("`<:a1:123456789012345678>` :b1:");
  });
});

describe("the composer's @", () => {
  const people = [{ id: "1", name: "Ana Paula", username: "ana.p" }, { id: "2", name: "Igor", username: "fenoxer" }];
  it("is found at the cursor (bytes)", () => {
    expect(mentionQuery("é @an", Buffer.byteLength("é @an"))).toEqual({ at: 3, q: "an" });
    expect(mentionQuery("@", 1)).toEqual({ at: 0, q: "" });
    expect(mentionQuery("mail@x", 6)).toBeNull();
    expect(mentionQuery("@Ana ", 5)).toBeNull();
  });
  it("offers who fits, and puts their name in", () => {
    expect(findMentionable(people, "")).toHaveLength(2);
    expect(findMentionable(people, "pau").map((p) => p.id)).toEqual(["1"]);
    expect(findMentionable(people, "FEN").map((p) => p.id)).toEqual(["2"]);
    expect(findMentionable(people, "zz")).toEqual([]);
    expect(mentionInsert(people[0]!, people)).toBe("@Ana Paula ");
    expect(mentionInsert({ id: "3", name: "Igor", username: "igor2" }, people)).toBe("@igor2 ");
  });
});

describe("cards and links' pictures", () => {
  const card = (over: Partial<CardJson> = {}): CardJson => ({ url: null, site: "", author: "", authorUrl: null, title: "", text: "", color: null, fields: [], footer: "", thumb: null, media: null, ...over });
  it("keep the picture's place, and lose it when it can't be had", () => {
    const c = card({ title: "T", media: { src: "/m", w: 1200, h: 600, play: false } });
    expect(cardRows([c])[0]).toMatchObject({ media: "/m", mediaW: CARD_MEDIA, mediaH: CARD_MEDIA / 2 });
    expect(cardRows([c], new Set(["/m"]))[0]).toMatchObject({ media: "", mediaH: 0 });
    expect(cardRows([card({ media: c.media })], new Set(["/m"]))).toEqual([]);
  });
  it("a picture's own link is hidden while the picture shows", () => {
    const file = { name: "a.png", url: "/f", raw: "", type: null, size: null, width: 10, height: 10, kind: "image", image: true, duration: null, embed: true };
    const m: MsgJson = { id: "1", fromMe: false, text: "https://a.com/a.png", at: "2026-11-29T10:00:00Z", edited: false, subject: null, threadId: null, status: null, voice: false, embed: false, reply: null, files: [file], hideText: true };
    const chat = { person: { name: "Ana" }, account: null, accounts: [], messages: [m], outgoing: [], ai: [] } as unknown as ChatJson;
    const row = (gone = new Set<string>()) => chatRows(chat, Date.now(), gone).find((r) => r.kind === "msg")!;
    expect(row()).toMatchObject({ text: "", images: [{ url: "/f", embed: true }] });
    expect(row(new Set(["/f"]))).toMatchObject({ text: "https://a.com/a.png", images: [] });
  });
});
