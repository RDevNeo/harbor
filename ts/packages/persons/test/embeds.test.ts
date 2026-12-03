// Discord's embeds: normalised, merged from partial updates, and drawn as cards or as pictures and videos.
import { describe, expect, it } from "bun:test";
import * as core from "../src/conn/discord-core.ts";
import { cleanText, embedCard, embedFile, embedGif, gifLink, gifUrl, slimEmbed, slimEmbeds, webUrl } from "../src/model/embeds.ts";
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

describe("a message read again", () => {
  const prev: Message = { id: "1", channelId: "5", authorId: "9", fromMe: false, content: "see https://a.com", timestamp: "t", unread: true, reply: { id: "0", content: "q" }, attachments: [{ name: "f", url: "u" }] };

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

describe("GIFs (Discord's GIF picker: Tenor, Giphy)", () => {
  it("finds the GIF file of a GIF's media", () => {
    expect(gifUrl("https://media.tenor.com/mxUNCGs_GsgAAAPo/anime-black-butler.mp4")).toBe("https://media.tenor.com/mxUNCGs_GsgAAAAd/anime-black-butler.gif");
    expect(gifUrl("https://media1.tenor.com/m/mxUNCGs_GsgAAAAC/anime-black-butler.gif")).toBe("https://media.tenor.com/mxUNCGs_GsgAAAAd/anime-black-butler.gif");
    expect(gifUrl("https://media.tenor.com/5ukoibFWggYAAAAe/head-kiss.png")).toBe("https://media.tenor.com/5ukoibFWggYAAAAd/head-kiss.gif");
    expect(gifUrl("https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.mp4")).toBe("https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif");
    expect(gifUrl("https://media4.giphy.com/media/v1.Y2lkPTc5/l0MYt5jPR6QX5pnqM/200w.webp")).toBe("https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif");
    expect(gifUrl("https://i.giphy.com/l0MYt5jPR6QX5pnqM.webp")).toBe("https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif");
    expect(gifUrl("https://giphy.com/gifs/cat-funny-l0MYt5jPR6QX5pnqM")).toBe("https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif");
    expect(gifUrl("https://i.imgur.com/AbCd123.gifv")).toBe("https://i.imgur.com/AbCd123.gif");
    expect(gifUrl("https://a.com/x/dance.gif?v=1")).toBe("https://a.com/x/dance.gif?v=1");
    expect(gifUrl("https://a.com/x/dance.png")).toBeNull();
    expect(gifUrl("https://tenor.com/view/anime-black-butler-sebastian-bow-gif-11174852380199951048")).toBeNull();
    expect(gifUrl("javascript:alert(1).gif")).toBeNull();
    expect(gifLink("https://tenor.com/view/anime-black-butler-sebastian-bow-gif-11174852380199951048")).toBe(true);
    expect(gifLink("https://tenor.com/pt-BR/view/x-gif-123")).toBe(true);
    expect(gifLink("https://tenor.com/")).toBe(false);
    expect(gifLink("https://example.com/page")).toBe(false);
  });
  it("Discord's gifv embed is drawn as its GIF, animated, with no card", () => {
    const e = slimEmbed({
      type: "gifv",
      url: "https://tenor.com/view/anime-black-butler-sebastian-bow-gif-11174852380199951048",
      provider: { name: "Tenor", url: "https://tenor.co" },
      thumbnail: { url: "https://media.tenor.com/mxUNCGs_GsgAAAAe/anime-black-butler.png", proxy_url: "https://images-ext-1.discordapp.net/external/x/anime-black-butler.png", width: 498, height: 257 },
      video: { url: "https://media.tenor.com/mxUNCGs_GsgAAAPo/anime-black-butler.mp4", proxy_url: "https://images-ext-1.discordapp.net/external/y/anime-black-butler.mp4", width: 498, height: 257 },
    })!;
    expect(embedGif(e)).toEqual({ src: "https://media.tenor.com/mxUNCGs_GsgAAAAd/anime-black-butler.gif", width: 498, height: 257 });
    expect(embedFile(e)).toEqual({ name: "anime-black-butler.gif", src: "https://media.tenor.com/mxUNCGs_GsgAAAAd/anime-black-butler.gif", video: false, gif: true, width: 498, height: 257, poster: null });
    const giphy = slimEmbed({ type: "gifv", url: "https://giphy.com/gifs/l0MYt5jPR6QX5pnqM", provider: { name: "GIPHY" }, video: { url: "https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.mp4", width: 480, height: 270 } })!;
    expect(embedFile(giphy)).toMatchObject({ src: "https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif", video: false, gif: true, width: 480, height: 270 });
  });
  it("Hub's own preview of a Tenor page (a cached message without Discord's embed) is the GIF too", () => {
    const kept = { type: "link" as const, url: "https://tenor.com/view/anime-black-butler-sebastian-bow-gif-11174852380199951048", title: "Anime Black Butler GIF - Discover & Share GIFs", provider: "Tenor", description: "Click to view the GIF", thumbnail: { url: "https://media1.tenor.com/m/mxUNCGs_GsgAAAAC/anime-black-butler.gif", width: 498, height: 257 } };
    expect(embedFile(kept)).toMatchObject({ src: "https://media.tenor.com/mxUNCGs_GsgAAAAd/anime-black-butler.gif", video: false, gif: true, width: 498, height: 257 });
  });
  it("a .gif picture link is a GIF (through Discord's proxy); other pictures stay pictures, other pages cards", () => {
    const g = slimEmbed({ type: "image", url: "https://a.com/dance.gif", thumbnail: { url: "https://a.com/dance.gif", proxy_url: "https://images-ext-1.discordapp.net/external/z/https/a.com/dance.gif", width: 200, height: 100 } })!;
    expect(embedFile(g)).toMatchObject({ src: "https://images-ext-1.discordapp.net/external/z/https/a.com/dance.gif", gif: true, video: false, width: 200, height: 100 });
    const page = { type: "link" as const, url: "https://a.com/post", title: "T", thumbnail: { url: "https://a.com/anim.gif", width: 1200, height: 630 } };
    expect(embedFile(page)).toBeNull();
  });
});
