// Link previews and embeds, pure: Discord's raw embeds and WhatsApp's link data into the one shape a message keeps
// (types.ts Embed), and that shape into what the PC and the phone draw (cards, and direct pictures / videos as file
// tiles). Everything in them was written by strangers: plain text, cut to a length, http(s) links only.
import type { Embed, EmbedMedia } from "./types.ts";

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Untrusted text: no control or direction characters, at most two line breaks in a row, at most `max` characters. */
export function cleanText(v: unknown, max: number, oneLine = false): string {
  if (typeof v !== "string") return "";
  let s = v
    .slice(0, max * 8)
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩﻿]/g, " ");
  s = (oneLine ? s.replace(/\s+/g, " ") : s.replace(/[^\S\n]+/g, " ").replace(/\n{3,}/g, "\n\n")).trim();
  const chars = [...s];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : s;
}

/** An http(s) address without a login in it, else undefined. */
export function webUrl(v: unknown): string | undefined {
  if (typeof v !== "string" || v.length > 2048) return undefined;
  try {
    const u = new URL(v);
    return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password ? u.href : undefined;
  } catch {
    return undefined;
  }
}

const size = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 100_000 ? Math.round(v) : undefined);

function media(v: unknown): EmbedMedia | undefined {
  const m = obj(v);
  const proxy = webUrl(m.proxy_url);
  const url = webUrl(m.url) ?? proxy;
  if (!url) return undefined;
  const out: EmbedMedia = { url };
  if (proxy) out.proxy = proxy;
  const w = size(m.width);
  const h = size(m.height);
  if (w && h) {
    out.width = w;
    out.height = h;
  }
  return out;
}

/** Markdown marks off an embed's text (drawn plain): bold, underline, strike, a masked link's address. */
const unmarked = (s: string): string => s.replace(/\[([^\]\n]+)\]\(<?https?:\/\/[^)\s>]+>?\)/g, "$1").replace(/(\*\*|__|~~)(?=\S)([^\n]+?)\1/g, "$2");

/** One of Discord's embeds; null when it has nothing to show. */
export function slimEmbed(v: unknown): Embed | null {
  const e = obj(v);
  const t = e.type;
  const type: Embed["type"] = t === "image" || t === "gifv" || t === "video" || t === "article" || t === "link" ? t : "rich";
  const out: Embed = { type };
  const url = webUrl(e.url);
  if (url) out.url = url;
  const title = cleanText(unmarked(cleanText(e.title, 256)), 256, true);
  if (title) out.title = title;
  const description = unmarked(cleanText(e.description, type === "rich" ? 2000 : 350));
  if (description) out.description = description;
  if (typeof e.color === "number" && e.color > 0 && e.color <= 0xffffff) out.color = Math.floor(e.color);
  const provider = cleanText(obj(e.provider).name, 100, true);
  if (provider) out.provider = provider;
  const author = cleanText(obj(e.author).name, 256, true);
  if (author) out.author = author;
  const authorUrl = webUrl(obj(e.author).url);
  if (author && authorUrl) out.authorUrl = authorUrl;
  const footer = cleanText(obj(e.footer).text, 300, true);
  if (footer) out.footer = footer;
  const fields = arr(e.fields)
    .slice(0, 25)
    .map((x) => ({ name: cleanText(unmarked(cleanText(obj(x).name, 256)), 256, true), value: unmarked(cleanText(obj(x).value, 1024)), ...(obj(x).inline === true ? { inline: true as const } : {}) }))
    .filter((x) => x.name || x.value);
  if (fields.length) out.fields = fields;
  for (const k of ["thumbnail", "image", "video"] as const) {
    const m = media(e[k]);
    if (m) out[k] = m;
  }
  return out.title || out.description || out.author || out.footer || out.fields || out.thumbnail || out.image || out.video || out.provider ? out : null;
}

export const slimEmbeds = (v: unknown): Embed[] =>
  arr(v)
    .slice(0, 10)
    .map(slimEmbed)
    .filter((e): e is Embed => !!e);

/** An embed's texts, where a mention may be. */
export const embedTexts = (list: readonly Embed[] | undefined): string => (list ?? []).flatMap((e) => [e.title, e.description, ...(e.fields ?? []).flatMap((f) => [f.name, f.value])]).filter(Boolean).join("\n");

// ---------- what's drawn ----------

export interface CardPic {
  /** A picture route (`img/embed`, `img/msg`). */
  src: string;
  w: number | null;
  h: number | null;
}

/** A card under a message's text. */
export interface Card {
  /** Where the title (and a video's picture) goes: the browser. */
  url: string | null;
  site: string;
  author: string;
  authorUrl: string | null;
  title: string;
  text: string;
  /** "#rrggbb", or null. */
  color: string | null;
  fields: { name: string; value: string; inline: boolean }[];
  footer: string;
  thumb: CardPic | null;
  /** The large picture; `play`: it stands for a video that opens at `url`. */
  media: (CardPic & { play: boolean }) | null;
}

/** A direct picture, GIF or video link, drawn (and opened) as an attachment is. */
export interface EmbedFile {
  name: string;
  /** What's downloaded for it. */
  src: string;
  video: boolean;
  gif: boolean;
  width: number | null;
  height: number | null;
  /** A video's still. */
  poster: string | null;
}

const VIDEO_EXT = /\.(mp4|webm|mov|m4v)$/i;
const pathOf = (u: string): string => {
  try {
    return new URL(u).pathname;
  } catch {
    return "";
  }
};
/** A video file itself, not a player's page (YouTube's embed). */
export const isVideoFile = (m: EmbedMedia | undefined): boolean => !!m && VIDEO_EXT.test(pathOf(m.url));
const isDiscordProxy = (u: string): boolean => /^https:\/\/(images-ext-\d+\.discordapp\.net|media\.discordapp\.net)\//.test(u);

function still(e: Embed): string | null {
  const t = e.thumbnail ?? e.image;
  // Discord's proxy makes a video's still itself
  const from = t && !isVideoFile(t) ? (t.proxy ?? t.url) : (t?.proxy ?? e.video?.proxy);
  if (!from) return null;
  if (!VIDEO_EXT.test(pathOf(from))) return from;
  if (!isDiscordProxy(from)) return null;
  const u = new URL(from);
  u.searchParams.set("format", "jpeg");
  return u.href;
}

const TENOR_MEDIA = /^https:\/\/(?:media\d*|c)\.tenor\.com\/(?:m\/)?([\w-]+)AAA[\w-]{2}\/([\w%.-]+?)\.(?:gif|mp4|png|webp|webm)$/i;
const GIPHY_MEDIA = /^https:\/\/(?:media\d*|i)\.giphy\.com\/(?:media\/(?:v1\.[\w.=-]+\/)?)?(\w+)(?:\/[\w.-]+|\.(?:gif|mp4|webp))$/i;
const GIPHY_PAGE = /^https:\/\/(?:www\.)?giphy\.com\/(?:gifs|embed)\/(?:[\w-]*-)?(\w+)\/?$/i;
const IMGUR_MEDIA = /^https:\/\/i\.imgur\.com\/(\w+)\.(?:gifv|mp4|gif|webm)$/i;
const TENOR_PAGE = /^https:\/\/(?:www\.)?tenor\.com\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?view\/[\w%-]+$/;

/**
 * The GIF file of a link to a GIF's media (Tenor's, Giphy's, Imgur's mp4/png/webp, or a .gif itself), else null.
 * Tenor's comes as its "mediumgif" (at most 498px, a third lighter than the full one), Giphy's as giphy.gif.
 */
export function gifUrl(link: string | undefined): string | null {
  if (!link) return null;
  const u = webUrl(link);
  if (!u) return null;
  const bare = u.split(/[?#]/)[0]!;
  const tenor = TENOR_MEDIA.exec(bare);
  if (tenor) return `https://media.tenor.com/${tenor[1]}AAAAd/${tenor[2]}.gif`;
  const giphy = GIPHY_MEDIA.exec(bare) ?? GIPHY_PAGE.exec(bare);
  if (giphy) return `https://media.giphy.com/media/${giphy[1]}/giphy.gif`;
  const imgur = IMGUR_MEDIA.exec(bare);
  if (imgur) return `https://i.imgur.com/${imgur[1]}.gif`;
  return /\.gif$/i.test(pathOf(u)) ? u : null;
}

/** A GIF site's page (Tenor's /view/…, Giphy's /gifs/…): its message is the GIF, as Discord draws it. */
export const isGifPage = (link: string | undefined): boolean => !!link && (TENOR_PAGE.test(link.split(/[?#]/)[0]!) || GIPHY_PAGE.test(link.split(/[?#]/)[0]!));

/** A link that is a GIF (a GIF site's page, or the media of one). */
export const gifLink = (link: string): boolean => isGifPage(link) || gifUrl(link) !== null;

/**
 * An embed that is a GIF, as the GIF file to draw (animated): Discord's "gifv" (Tenor, Giphy, Imgur: their mp4 has a
 * .gif beside it), Hub's own preview of a GIF site's page (its picture is the GIF), or a direct .gif picture.
 */
export function embedGif(e: Embed): { src: string; width: number | null; height: number | null } | null {
  const dims = (...ms: (EmbedMedia | undefined)[]): { width: number | null; height: number | null } => {
    const m = ms.find((x) => x?.width && x.height);
    return { width: m?.width ?? null, height: m?.height ?? null };
  };
  let src: string | null = null;
  if (e.type === "gifv") src = gifUrl(e.video?.url) ?? gifUrl(e.thumbnail?.url) ?? gifUrl(e.image?.url) ?? gifUrl(e.url);
  else if (isGifPage(e.url)) src = gifUrl((e.thumbnail ?? e.image)?.url) ?? gifUrl(e.url);
  else if (e.type === "image") {
    // a .gif link itself (through Discord's proxy when it made one); Tenor's and Giphy's as their own GIF
    const m = e.thumbnail ?? e.image;
    const own = gifUrl(m?.url);
    src = own && own !== m?.url ? own : own ? (m?.proxy ?? own) : null;
  }
  return src ? { src, ...dims(e.video, e.thumbnail, e.image) } : null;
}

/** A direct picture, GIF or video; null for an embed drawn as a card. */
export function embedFile(e: Embed): EmbedFile | null {
  const gif = embedGif(e);
  if (gif) return { name: decodeName(gif.src) || "gif.gif", src: gif.src, video: false, gif: true, width: gif.width, height: gif.height, poster: null };
  if (e.type === "image") {
    const m = e.thumbnail ?? e.image;
    if (!m) return null;
    return { name: decodeName(m.url) || "image", src: m.proxy ?? m.url, video: false, gif: false, width: m.width ?? null, height: m.height ?? null, poster: null };
  }
  if (e.video && isVideoFile(e.video) && (e.type === "gifv" || (e.type === "video" && !e.title && !e.description))) {
    const gif = e.type === "gifv";
    return { name: decodeName(e.video.url) || (gif ? "gif.mp4" : "video.mp4"), src: e.video.proxy ?? e.video.url, video: true, gif, width: e.video.width ?? null, height: e.video.height ?? null, poster: still(e) };
  }
  return null;
}

function decodeName(url: string): string {
  const last = pathOf(url).split("/").pop() ?? "";
  try {
    return cleanText(decodeURIComponent(last), 80, true);
  } catch {
    return cleanText(last, 80, true);
  }
}

/** An embed as its card (`src` makes a picture's route, `say` reads its text: mentions by name). */
export function embedCard(e: Embed, src: (m: EmbedMedia) => string, say: (s: string) => string = (s) => s): Card {
  const pic = (m: EmbedMedia): CardPic => ({ src: src(m), w: m.width ?? null, h: m.height ?? null });
  const t = e.thumbnail && !isVideoFile(e.thumbnail) ? e.thumbnail : undefined;
  const play = e.type === "video" || e.type === "gifv";
  // a site's wide picture goes large under the text (as Discord's); a bot's thumbnail, a logo or a square one, small beside it
  const large = !!t && (play || (e.type !== "rich" && (t.width ?? 0) >= 400 && (t.width ?? 0) >= (t.height ?? 0) * 1.2));
  const big = e.image ?? (large ? t : undefined);
  return {
    url: e.url ?? null,
    site: e.provider ?? "",
    author: e.author ?? "",
    authorUrl: e.authorUrl ?? null,
    title: say(e.title ?? ""),
    // a video shows its picture, not its description (Discord's)
    text: play && big ? "" : say(e.description ?? ""),
    color: e.color !== undefined ? `#${e.color.toString(16).padStart(6, "0")}` : null,
    fields: (e.fields ?? []).map((f) => ({ name: say(f.name), value: say(f.value), inline: !!f.inline })),
    footer: e.footer ?? "",
    thumb: t && t !== big ? pic(t) : null,
    media: big ? { ...pic(big), play } : null,
  };
}
