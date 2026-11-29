// Link previews Hub makes itself, for a link the service sent none for (WhatsApp without one, a Discord link without an
// embed): the page's OpenGraph / Twitter tags (YouTube's and TikTok's oEmbed), fetched under safeget.ts's rules, only
// for messages on screen and never for links that look single-use. What it found (or that there's nothing) is kept in
// <persons>/link-previews.json; the previews' pictures and videos in <persons>/previews and <persons>/files.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { cleanText, webUrl } from "./model/embeds.ts";
import type { Embed, EmbedMedia, Message } from "./model/types.ts";
import { checkUrl, imageInfo, looksPrivate, Refused, safeGet, type GetDeps, type GetOptions, type Got } from "./safeget.ts";

const DAY = 24 * 3600_000;
const KEEP_OK = 14 * DAY;
const KEEP_NONE = 2 * DAY;
const KEEP_ERROR = 30 * 60_000;
const MAX_KEPT = 600;
const PAGE_MAX = 768 << 10;
const IMAGE_MAX = 8 << 20;
export const VIDEO_MAX = 64 << 20;
/** Pictures kept on disk; the oldest go. */
const MAX_PICS = 600;

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };
export function decodeEntities(s: string): string {
  return s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (all, dec?: string, hex?: string, name?: string) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? all;
    const n = dec ? Number(dec) : parseInt(hex ?? "", 16);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
  });
}

/** A page's bytes as text, by its header's charset, else the page's own, else UTF-8. */
export function decodePage(body: Uint8Array, contentType: string): string {
  const head = Buffer.from(body.subarray(0, 2048)).toString("latin1");
  const name = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? /<meta[^>]{0,200}charset=["']?([\w-]+)/i.exec(head)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(name as "utf-8").decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}

/** A page's preview from its tags; null without a title. `link` is the address in the message, `at` where it led. */
export function parsePage(html: string, link: string, at: string): Embed | null {
  const head = html.slice(0, PAGE_MAX).replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|noscript)\b[\s\S]*?<\/\1\s*>/gi, "");
  const tags = new Map<string, string>();
  for (const m of head.matchAll(/<meta\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const attrs = new Map<string, string>();
    for (const a of m[1]!.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) attrs.set(a[1]!.toLowerCase(), a[2] ?? a[3] ?? a[4] ?? "");
    const k = (attrs.get("property") ?? attrs.get("name") ?? attrs.get("itemprop"))?.toLowerCase();
    const v = attrs.get("content");
    if (k && v && !tags.has(k)) tags.set(k, decodeEntities(v));
  }
  const tag = (...names: string[]): string => names.map((n) => tags.get(n)).find((v) => v?.trim()) ?? "";
  const title = cleanText(tag("og:title", "twitter:title") || decodeEntities(/<title\b[^>]*>([\s\S]{0,2000}?)<\/title/i.exec(head)?.[1] ?? ""), 200, true);
  if (!title) return null;
  const out: Embed = { type: "link", url: link, title };
  const site = cleanText(tag("og:site_name", "application-name"), 80, true) || new URL(at).hostname.replace(/^www\./, "");
  if (site) out.provider = site;
  const description = cleanText(tag("og:description", "twitter:description", "description"), 350);
  if (description && description !== title) out.description = description;
  const color = /^#([0-9a-f]{6})$/i.exec(tag("theme-color").trim())?.[1];
  if (color && color !== "000000" && color.toLowerCase() !== "ffffff") out.color = parseInt(color, 16);
  const img = tag("og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src");
  if (img) {
    try {
      const u = webUrl(new URL(img.trim(), at).href);
      if (u) out.thumbnail = { url: u };
    } catch {
      // not an address
    }
  }
  return out;
}

/** A YouTube video's id, from any form of its address. */
export function youtubeId(u: URL): string | null {
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  const id = host === "youtu.be" ? u.pathname.slice(1) : host === "youtube.com" ? (u.pathname === "/watch" ? u.searchParams.get("v") : /^\/(?:shorts|live|embed)\/([^/]+)/.exec(u.pathname)?.[1]) : null;
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

function oembedOf(u: URL): { at: string; provider: string } | null {
  const yt = youtubeId(u);
  if (yt) return { at: `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${yt}`)}`, provider: "YouTube" };
  if (/(^|\.)tiktok\.com$/.test(u.hostname) && /\/video\/\d+/.test(u.pathname)) return { at: `https://www.tiktok.com/oembed?url=${encodeURIComponent(u.origin + u.pathname)}`, provider: "TikTok" };
  return null;
}

/**
 * The link of a message Hub may preview itself: its first one, when the service sent no embed (and nobody removed
 * it), on Discord and WhatsApp only (a mail's links are often tracked or single-use); not in code, not in Discord's
 * <…> (no preview wanted), not one that looks single-use.
 */
export function previewLink(m: Pick<Message, "content" | "embeds" | "embedsOff">, kind: string): string | null {
  if ((kind !== "discord" && kind !== "whatsapp") || m.embeds?.length || m.embedsOff || !/https?:\/\//i.test(m.content)) return null;
  const text = m.content.replace(/```[\s\S]*?```|``[\s\S]+?``|`[^`]+`/g, " ").replace(/<https?:\/\/[^\s>]+>/gi, " ");
  const raw = /https?:\/\/[^\s<>"'`|]+/i.exec(text)?.[0];
  if (!raw) return null;
  let s = raw.replace(/[.,;:!?*_~]+$/, "");
  while (/[)\]}]$/.test(s) && !/[([{]/.test(s)) s = s.slice(0, -1).replace(/[.,;:!?*_~]+$/, "");
  const u = checkUrl(s);
  return u && !looksPrivate(u) ? u.href : null;
}

interface Kept {
  at: number;
  embed: Embed | null;
  /** The network failed: asked again soon. */
  error?: true;
}

export interface LinkPreviewOptions {
  get?: (url: string, o: GetOptions) => Promise<Got>;
  deps?: GetDeps;
  now?: () => number;
}

export class LinkPreviews {
  private kept = new Map<string, Kept>();
  private asking = new Map<string, Promise<Embed | null>>();
  private files = new Map<string, Promise<string | null>>();
  private misses = new Map<string, number>();
  private running = 0;
  private waiting: (() => void)[] = [];
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly get: (url: string, o: GetOptions) => Promise<Got>;
  private readonly now: () => number;

  /** `changed`: a preview came (chats are drawn again). */
  constructor(private readonly dir: string, private readonly changed: () => void, o: LinkPreviewOptions = {}) {
    this.get = o.get ?? ((url, g) => safeGet(url, g, o.deps));
    this.now = o.now ?? Date.now;
    try {
      const j = JSON.parse(readFileSync(this.file, "utf8")) as { links?: Record<string, Kept> };
      for (const [k, v] of Object.entries(j.links ?? {})) if (v && typeof v.at === "number") this.kept.set(k, v);
    } catch {
      // none yet
    }
  }

  private get file(): string {
    return join(this.dir, "link-previews.json");
  }

  /** What's known of a link: its preview, null (there's none), or undefined (not asked, or long ago). */
  known(url: string): Embed | null | undefined {
    const k = this.kept.get(url);
    if (!k || this.now() - k.at > (k.embed ? KEEP_OK : k.error ? KEEP_ERROR : KEEP_NONE)) return undefined;
    return k.embed;
  }

  /** A link's preview, fetched unless it's known (two at a time). */
  ask(url: string): Promise<Embed | null> {
    const had = this.known(url);
    if (had !== undefined) return Promise.resolve(had);
    const cur = this.asking.get(url);
    if (cur) return cur;
    const p = this.slot(async () => {
      let k: Kept;
      try {
        k = { at: this.now(), embed: await this.read(url) };
      } catch (e) {
        k = e instanceof Refused ? { at: this.now(), embed: null } : { at: this.now(), embed: null, error: true };
      }
      this.kept.delete(url);
      this.kept.set(url, k);
      for (const old of this.kept.keys()) {
        if (this.kept.size <= MAX_KEPT) break;
        this.kept.delete(old);
      }
      this.save();
      if (k.embed) this.changed();
      return k.embed;
    }).finally(() => this.asking.delete(url));
    this.asking.set(url, p);
    return p;
  }

  private async slot<T>(f: () => Promise<T>): Promise<T> {
    while (this.running >= 2) await new Promise<void>((r) => this.waiting.push(r));
    this.running++;
    try {
      return await f();
    } finally {
      this.running--;
      this.waiting.shift()?.();
    }
  }

  private save(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void (async () => {
        try {
          mkdirSync(this.dir, { recursive: true });
          const tmp = `${this.file}.${process.pid}.tmp`;
          await writeFile(tmp, JSON.stringify({ version: 1, links: Object.fromEntries(this.kept) }), { mode: 0o600 });
          await rename(tmp, this.file);
        } catch {
          // asked again next run
        }
      })();
    }, 1500);
    this.saveTimer.unref?.();
  }

  private async read(link: string): Promise<Embed | null> {
    const u = checkUrl(link);
    if (!u || looksPrivate(u)) throw new Refused("that link isn't fetched");
    const oe = oembedOf(u);
    const e = oe ? await this.oembed(link, oe.at, oe.provider) : await this.page(link);
    if (e?.thumbnail && e.type !== "image") {
      // the picture now, so its size is known before the card shows (and a broken one isn't there at all)
      const f = await this.picture(e.thumbnail.url);
      const info = f ? imageInfo(readFileSync(f)) : null;
      if (info) e.thumbnail = { url: e.thumbnail.url, width: info.width, height: info.height };
      else delete e.thumbnail;
    }
    return e;
  }

  private async oembed(link: string, at: string, provider: string): Promise<Embed | null> {
    const g = await this.get(at, { types: /^(application|text)\/(json|javascript)$/, accept: "application/json", max: () => 256 << 10 });
    let j: Record<string, unknown>;
    try {
      j = JSON.parse(g.body.toString("utf8")) as Record<string, unknown>;
    } catch {
      return null;
    }
    const title = cleanText(j?.title, 200, true);
    if (!title) return null;
    const e: Embed = { type: "video", url: link, title, provider };
    const author = cleanText(j.author_name, 100, true);
    if (author) e.author = author;
    const authorUrl = webUrl(j.author_url);
    if (author && authorUrl) e.authorUrl = authorUrl;
    const thumb = webUrl(j.thumbnail_url);
    if (thumb) e.thumbnail = { url: thumb };
    return e;
  }

  private async page(link: string): Promise<Embed | null> {
    const g = await this.get(link, {
      types: /^(text\/html|application\/xhtml\+xml|image\/(png|jpeg|gif|webp)|video\/(mp4|webm|quicktime))$/,
      accept: "text/html,application/xhtml+xml,image/*;q=0.8,video/*;q=0.5",
      // a picture's head says its size; a video isn't read
      max: (type) => (type.startsWith("video/") ? 0 : type.startsWith("image/") ? 128 << 10 : PAGE_MAX),
      cut: true,
      refuse: looksPrivate,
    });
    if (g.type.startsWith("image/")) {
      const info = imageInfo(g.body);
      return info ? { type: "image", url: link, thumbnail: { url: link, width: info.width, height: info.height } } : null;
    }
    if (g.type.startsWith("video/")) return { type: "video", url: link, video: { url: link } };
    return parsePage(decodePage(g.body, g.contentType), link, g.url);
  }

  // ---------- pictures and videos ----------

  private cached(f: string, url: string, fetch: () => Promise<Buffer | null>): Promise<string | null> {
    if (existsSync(f)) return Promise.resolve(f);
    const miss = this.misses.get(url);
    if (miss && this.now() - miss < KEEP_ERROR) return Promise.resolve(null);
    const cur = this.files.get(f);
    if (cur) return cur;
    const p = (async () => {
      try {
        const body = await fetch();
        if (!body) throw new Refused("not shown");
        const tmp = `${f}.${process.pid}.tmp`;
        await writeFile(tmp, body, { mode: 0o600 });
        await rename(tmp, f);
        return f;
      } catch {
        if (this.misses.size > 500) this.misses.clear();
        this.misses.set(url, this.now());
        return null;
      }
    })().finally(() => this.files.delete(f));
    this.files.set(f, p);
    return p;
  }

  private path(folder: string, key: string, ext: string): string {
    const d = join(this.dir, folder);
    mkdirSync(d, { recursive: true, mode: 0o700 });
    return join(d, `embed-${createHash("sha1").update(key).digest("hex").slice(0, 24)}${ext}`);
  }

  /** An embed's picture as a file here; null when it can't be had or isn't a picture. */
  picture(url: string): Promise<string | null> {
    const f = this.path("previews", url, ".img");
    return this.cached(f, url, async () => {
      this.prune();
      const g = await this.get(url, { types: /^(image\/(png|jpe?g|gif|webp)|application\/octet-stream|binary\/octet-stream)$/, accept: "image/png,image/jpeg,image/gif,image/webp", max: () => IMAGE_MAX, timeoutMs: 20_000 });
      return imageInfo(g.body) ? g.body : null;
    });
  }

  /** A direct picture or video as a file with its type's extension (the viewer goes by it: ".gif.mp4" loops). */
  async media(url: string, video: boolean, gif = false): Promise<string | null> {
    if (!video) {
      const from = await this.picture(url);
      const body = from ? readFileSync(from) : null;
      const info = body ? imageInfo(body) : null;
      if (!body || !info) return null;
      return this.cached(this.path("files", url, `.${info.type.slice(6).replace("jpeg", "jpg")}`), `${url}#media`, () => Promise.resolve(body));
    }
    const ext = /\.(webm|mov|m4v)$/i.exec(webUrl(url) ? new URL(url).pathname : "")?.[0].toLowerCase() ?? ".mp4";
    return this.cached(this.path("files", url, gif ? `.gif${ext}` : ext), url, async () => (await this.get(url, { types: /^(video\/[\w.+-]+|application\/octet-stream)$/, accept: "video/*", max: () => VIDEO_MAX, timeoutMs: 120_000 })).body);
  }

  /** The small picture that came inside a message, as a file. */
  inline(data: string): Promise<string | null> {
    return this.cached(this.path("previews", data, ".img"), data.slice(0, 64), () => {
      const b = Buffer.from(data, "base64");
      return Promise.resolve(imageInfo(b) ? b : null);
    });
  }

  private prune(): void {
    try {
      const d = join(this.dir, "previews");
      const all = readdirSync(d);
      if (all.length <= MAX_PICS) return;
      const old = all.map((n) => ({ n, at: statSync(join(d, n)).mtimeMs })).sort((a, b) => a.at - b.at);
      for (const x of old.slice(0, all.length - MAX_PICS + 50)) unlinkSync(join(d, x.n));
    } catch {
      // next time
    }
  }
}

/** WhatsApp's own preview of a link, as it came in the message. */
export function waEmbed(m: Record<string, unknown>): Embed | null {
  const title = cleanText(m.title, 200, true);
  const url = webUrl(m.matchedText) ?? webUrl(m.canonicalUrl) ?? webUrl(typeof m.matchedText === "string" && !/^\w+:/.test(m.matchedText) ? `https://${m.matchedText}` : undefined);
  if (!title || !url) return null;
  const e: Embed = { type: "link", url, title, provider: new URL(url).hostname.replace(/^www\./, "") };
  const description = cleanText(m.description, 350);
  if (description && description !== title) e.description = description;
  const t = m.jpegThumbnail;
  const b = t instanceof Uint8Array ? Buffer.from(t) : typeof t === "string" ? Buffer.from(t, "base64") : t && typeof t === "object" && typeof (t as { $b?: unknown }).$b === "string" ? Buffer.from((t as { $b: string }).$b, "base64") : null;
  const info = b && b.length <= 48 << 10 ? imageInfo(b) : null;
  if (b && info) {
    const pic: EmbedMedia = { url, width: info.width, height: info.height, data: b.toString("base64") };
    e.thumbnail = pic;
  }
  return e;
}
