// Discord's embeds: normalised, merged from partial updates, and drawn as cards or as pictures and videos.
import { describe, expect, it } from "bun:test";
import * as core from "../src/conn/discord-core.ts";
import { cleanText, embedCard, embedFile, slimEmbed, slimEmbeds, webUrl } from "../src/model/embeds.ts";
import type { EmbedMedia, Message } from "../src/model/types.ts";

const src = (m: EmbedMedia): string => m.proxy ?? m.url;

describe("slimEmbed", () => {
  it("keeps what's shown, as plain limited text and http(s) links only", () => {
    const e = slimEmbed({
      type: "rich",
      url: "javascript:alert(1)",
      title: "**Hi** [there](https://x.com)\u202e",
      description: "y".repeat(5000),
      color: 0xff8800,
      author: { name: "Bot", url: "https://bot.com/" },
      footer: { text: "foot" },
      fields: [{ name: "A", value: "1", inline: true }, { name: "", value: "" }],
      thumbnail: { url: "file:///etc/passwd" },
      image: { url: "https://u:p@x.com/a.png", proxy_url: "https://images-ext-1.discordapp.net/a.png", width: 10, height: 20 },
    })!;
    expect(e.url).toBeUndefined();
    expect(e.title).toBe("Hi there");
    expect([...e.description!].length).toBe(2000);
    expect(e).toMatchObject({ color: 0xff8800, author: "Bot", authorUrl: "https://bot.com/", footer: "foot", fields: [{ name: "A", value: "1", inline: true }] });
    expect(e.thumbnail).toBeUndefined();
    expect(e.image).toEqual({ url: "https://images-ext-1.discordapp.net/a.png", proxy: "https://images-ext-1.discordapp.net/a.png", width: 10, height: 20 });
  });
  it("drops empty and odd ones, ten at most", () => {
    expect(slimEmbeds([{}, null, 3, { type: "link" }, { title: "ok" }])).toEqual([{ type: "rich", title: "ok" }]);
    expect(slimEmbeds(Array.from({ length: 20 }, () => ({ title: "x" })))).toHaveLength(10);
    expect(slimEmbeds("nope")).toEqual([]);
  });
  it("cleans text and addresses", () => {
    expect(cleanText("a\u0000b\n\n\n\nc  d", 50)).toBe("a b\n\nc d");
    expect(cleanText("😀😀😀", 2)).toBe("😀…");
    expect(webUrl("ftp://a.com")).toBeUndefined();
    expect(webUrl("https://a:b@a.com")).toBeUndefined();
  });
});

describe("MESSAGE_UPDATE", () => {
  const prev: Message = { id: "1", channelId: "5", authorId: "9", fromMe: false, content: "see https://a.com", timestamp: "t", unread: true, reply: { id: "0", content: "q" }, attachments: [{ name: "f", url: "u" }] };

  it("with only embeds adds them and loses nothing", () => {
    const next = core.updateMessage(prev, { id: "1", channel_id: "5", embeds: [{ type: "link", url: "https://a.com", title: "A" }] }, "me");
    expect(next).toEqual({ ...prev, embeds: [{ type: "link", url: "https://a.com/", title: "A" }] });
  });
  it("with only the text keeps the embeds", () => {
    const next = core.updateMessage({ ...prev, embeds: [{ type: "link", title: "A" }] }, { id: "1", content: "new", edited_timestamp: "x" }, "me");
    expect(next).toMatchObject({ content: "new", edited: true, unread: true, embeds: [{ title: "A" }] });
  });
  it("removes suppressed embeds, and shows them again", () => {
    const off = core.updateMessage({ ...prev, embeds: [{ type: "link", title: "A" }] }, { id: "1", flags: 4, embeds: [{ title: "A" }] }, "me");
    expect(off.embeds).toBeUndefined();
    expect(off.embedsOff).toBe(true);
    // embeds alone don't undo it
    expect(core.updateMessage(off, { id: "1", embeds: [{ title: "A" }] }, "me").embeds).toBeUndefined();
    const on = core.updateMessage(off, { id: "1", flags: 0, embeds: [{ title: "A" }] }, "me");
    expect(on.embedsOff).toBeUndefined();
    expect(on.embeds).toHaveLength(1);
  });
  it("leaves a forward's text and embeds (its own are empty)", () => {
    const fwd: Message = { ...prev, forwarded: true, embeds: [{ type: "link", title: "A" }] };
    expect(core.updateMessage(fwd, { id: "1", content: "", embeds: [] }, "me")).toEqual(fwd);
  });
  it("the answer to a send keeps the embeds that came before it", () => {
    const got: Message = { ...prev, embeds: [{ type: "link", title: "A" }] };
    expect(core.keepEmbeds(got, prev).embeds).toEqual(got.embeds!);
    expect(core.keepEmbeds(got, { ...prev, content: "other" }).embeds).toBeUndefined();
  });
  it("a new message carries its embeds, or says they're off", () => {
    const raw = { id: "1580000000000000000", channel_id: "5", author: { id: "9" }, content: "", embeds: [{ title: "Bot" }] };
    expect(core.slimMessage(raw, "me")).toMatchObject({ embed: true, embeds: [{ type: "rich", title: "Bot" }] });
    expect(core.slimMessage({ ...raw, flags: 4 }, "me")).toMatchObject({ embedsOff: true });
  });
});

describe("how an embed is drawn", () => {
  it("a direct picture, a GIF and a video file as files", () => {
    const pic = slimEmbed({ type: "image", url: "https://a.com/cat%20x.png", thumbnail: { url: "https://a.com/cat%20x.png", proxy_url: "https://images-ext-1.discordapp.net/x/cat.png", width: 800, height: 400 } })!;
    expect(embedFile(pic)).toEqual({ name: "cat x.png", src: "https://images-ext-1.discordapp.net/x/cat.png", video: false, gif: false, width: 800, height: 400, poster: null });
    const gif = slimEmbed({ type: "gifv", url: "https://tenor.com/view/x", provider: { name: "Tenor" }, thumbnail: { url: "https://media.tenor.com/x.png", width: 498, height: 280 }, video: { url: "https://media.tenor.com/x.mp4", width: 498, height: 280 } })!;
    expect(embedFile(gif)).toMatchObject({ name: "x.mp4", video: true, gif: true, poster: "https://media.tenor.com/x.png" });
    const vid = slimEmbed({ type: "video", url: "https://a.com/v.mp4", video: { url: "https://a.com/v.mp4", proxy_url: "https://images-ext-1.discordapp.net/x/v.mp4" } })!;
    expect(embedFile(vid)).toMatchObject({ video: true, gif: false, poster: "https://images-ext-1.discordapp.net/x/v.mp4?format=jpeg" });
  });
  it("YouTube as a card whose picture plays in the browser", () => {
    const yt = slimEmbed({ type: "video", url: "https://www.youtube.com/watch?v=x", title: "V", description: "long", color: 0xff0000, provider: { name: "YouTube" }, author: { name: "Chan" }, thumbnail: { url: "https://i.ytimg.com/vi/x/max.jpg", width: 1280, height: 720 }, video: { url: "https://www.youtube.com/embed/x", width: 1280, height: 720 } })!;
    expect(embedFile(yt)).toBeNull();
    expect(embedCard(yt, src)).toMatchObject({ site: "YouTube", author: "Chan", title: "V", text: "", color: "#ff0000", thumb: null, media: { src: "https://i.ytimg.com/vi/x/max.jpg", w: 1280, h: 720, play: true } });
  });
  it("a wide site picture goes large, a logo stays small", () => {
    const of = (w: number, h: number) => embedCard({ type: "link", title: "T", thumbnail: { url: "https://a.com/i.png", width: w, height: h } }, src);
    expect(of(1200, 630)).toMatchObject({ thumb: null, media: { w: 1200, play: false } });
    expect(of(512, 512)).toMatchObject({ thumb: { w: 512 }, media: null });
  });
});
