// Pure helpers for the Discord connection (port of Person Hub's shell/discord-core.cjs, plus the
// upload/attachment rules of its shell/files.cjs): no network, so the unit tests load it.
import { embedTexts, slimEmbeds } from "../model/embeds.ts";
import { cleanName, mentionTokens } from "../model/richtext.ts";
import type { Attachment, ChannelUser, MentionRef, Message, OutgoingFile, PresenceStatus, ReplyRef, Sticker } from "../model/types.ts";

const CDN = "https://cdn.discordapp.com";

// ---------- Discord's raw shapes (only the fields read here) ----------

export interface RawUser {
  id?: string | number | null;
  username?: string | null;
  global_name?: string | null;
  globalName?: string | null;
  avatar?: string | null;
  discriminator?: string | null;
  bot?: boolean | null;
}

export interface RawAttachment {
  filename?: string;
  url?: string;
  content_type?: string;
  size?: number;
  width?: number | null;
  height?: number | null;
  proxy_url?: string;
  duration_secs?: number;
  waveform?: string;
}

export interface RawMessage {
  id?: string;
  channel_id?: string;
  guild_id?: string;
  channel_type?: number;
  author?: RawUser;
  content?: string;
  timestamp?: string;
  edited_timestamp?: string | null;
  attachments?: RawAttachment[];
  embeds?: unknown[];
  /** The people mentioned (in a server, with their member there). */
  mentions?: (RawUser & { member?: { nick?: string | null } | null })[];
  flags?: number;
  type?: number;
  message_reference?: { message_id?: string; channel_id?: string };
  referenced_message?: RawMessage | null;
  /** A forwarded message: what was forwarded (its own content is empty). */
  message_snapshots?: { message?: RawMessage | null }[];
  sticker_items?: RawSticker[];
}

export interface RawSticker {
  id?: string;
  name?: string;
  /** 1 PNG, 2 APNG, 3 Lottie, 4 GIF */
  format_type?: number;
}

/** A raw sticker as the message keeps it (null without an id). */
export function slimSticker(s: RawSticker): Sticker | null {
  if (!s?.id) return null;
  const format = [1, 2, 3, 4].includes(Number(s.format_type)) ? Number(s.format_type) : 1;
  return { id: String(s.id), name: String(s.name || "sticker"), format };
}

/** A sticker's picture (160px): PNG and APNG as .png, GIF as .gif; Lottie ones have none on Discord (null: stickers.ts draws them). */
export function stickerUrl(s: Pick<Sticker, "id" | "format">): string | null {
  if (!s.id || s.format === 3) return null;
  return `https://media.discordapp.net/stickers/${s.id}.${s.format === 4 ? "gif" : "png"}?size=160`;
}

const OLD_STICKER_URL = /^https:\/\/media\.discordapp\.net\/stickers\/(\d+)\.(png|gif)/;
const OLD_STICKER_TEXT = /^\[Sticker: (.*)\]$/;

/** A copy kept before stickers had their own field whose sticker only has its name ("[Sticker: Wave]"). */
export const hasNameOnlySticker = (m: Pick<Message, "content" | "stickers">): boolean => !m.stickers?.length && OLD_STICKER_TEXT.test(m.content.trim());

/**
 * A message's stickers, also from copies kept before they had their own field (a sticker was then an image attachment
 * of media.discordapp.net/stickers, or the text "[Sticker: name]"): those come out of `attachments` / `content`.
 */
export function stickersOf(m: Pick<Message, "content" | "attachments" | "stickers">): { stickers: Sticker[]; attachments: Attachment[]; content: string } {
  const stickers = [...(m.stickers ?? [])];
  const attachments: Attachment[] = [];
  for (const a of m.attachments ?? []) {
    const old = OLD_STICKER_URL.exec(a.url ?? "");
    if (old) stickers.push({ id: old[1]!, name: (a.name ?? "").replace(/\.(png|gif)$/, "") || "sticker", format: old[2] === "gif" ? 4 : 1 });
    else attachments.push(a);
  }
  let content = m.content;
  const said = OLD_STICKER_TEXT.exec(content.trim());
  if (said && !m.stickers?.length) {
    stickers.push({ id: "", name: said[1] || "sticker", format: 3 });
    content = "";
  }
  return { stickers, attachments, content };
}

/** A user without its picture URL (what the connection keeps; `withAvatar` adds the URL). */
export type SlimUser = Omit<ChannelUser, "avatarUrl">;

/** Discord user object (REST or gateway) -> the small shape the app gets. */
export function slimUser(u: RawUser | null | undefined): SlimUser | null {
  if (!u || typeof u !== "object" || !u.id) return null;
  const out: SlimUser = {
    id: String(u.id),
    username: String(u.username ?? ""),
    globalName: u.global_name ?? u.globalName ?? null,
    avatar: u.avatar ?? null,
  };
  if (u.discriminator && u.discriminator !== "0") out.discriminator = String(u.discriminator);
  if (u.bot) out.bot = true;
  return out;
}

export function avatarUrl(user: { id?: string; avatar?: string | null; discriminator?: string } | null | undefined, size = 128): string {
  if (user?.avatar) return `${CDN}/avatars/${user.id}/${user.avatar}.${String(user.avatar).startsWith("a_") ? "gif" : "png"}?size=${size}`;
  return defaultAvatarUrl(user?.id, user?.discriminator);
}

/** New usernames: (id >> 22) % 6; legacy tags: discriminator % 5. */
export function defaultAvatarUrl(id: string | undefined, discriminator?: string): string {
  let n = 0;
  try {
    n = discriminator && discriminator !== "0" ? Number(discriminator) % 5 : Number((BigInt(id ?? "") >> 22n) % 6n);
  } catch {
    n = 0;
  }
  return `${CDN}/embed/avatars/${n}.png`;
}

/** The user with its picture URL. */
export const withAvatar = (u: SlimUser, size = 128): ChannelUser => ({ ...u, avatarUrl: avatarUrl(u, size) });

/** The name of a user, channel or role as the connection knows it (undefined: it doesn't). */
export type NameOf = (kind: "user" | "channel" | "role", id: string) => string | null | undefined;

/**
 * The names a text's mention tokens stand for: the message's own `mentions`, then what the connection knows, then
 * what was kept before (`prev`: a name stays once it was known). Undefined when there are none.
 */
export function mentionsOf(text: string, o: { raw?: RawMessage["mentions"]; prev?: readonly MentionRef[]; nameOf?: NameOf; meId?: string | null }): MentionRef[] | undefined {
  const out: MentionRef[] = [];
  for (const { kind, id } of mentionTokens(text)) {
    const u = kind === "user" ? o.raw?.find((x) => String(x?.id) === id) : undefined;
    const was = o.prev?.find((x) => x.kind === kind && x.id === id);
    const name = cleanName(u?.member?.nick || u?.global_name || u?.globalName || u?.username || o.nameOf?.(kind, id) || was?.name || "");
    const mine = kind === "user" && (o.meId ? id === o.meId : !!was?.me);
    if (name || mine) out.push({ kind, id, name: name || "you", ...(mine ? { me: true as const } : {}) });
  }
  return out.length ? out : undefined;
}

/** The message with its mentions' names looked up again (and its quote's): itself when nothing changed. */
export function renamed(m: Message, meId: string | null | undefined, nameOf?: NameOf, raw?: RawMessage["mentions"]): Message {
  const of = (text: string, prev: readonly MentionRef[] | undefined): MentionRef[] | undefined => mentionsOf(text, { raw, prev: prev ?? [], meId: meId ?? null, ...(nameOf ? { nameOf } : {}) });
  const put = <T extends { mentions?: MentionRef[] }>(x: T, list: MentionRef[] | undefined): T => {
    if (JSON.stringify(x.mentions) === JSON.stringify(list)) return x;
    const { mentions: _old, ...rest } = x;
    return (list ? { ...rest, mentions: list } : rest) as T;
  };
  let out = put(m, of(`${m.content}\n${embedTexts(m.embeds)}`, m.mentions));
  if (m.reply) {
    const reply = put(m.reply, of(m.reply.content ?? "", m.reply.mentions));
    if (reply !== m.reply) out = { ...out, reply };
  }
  return out;
}

/** Message flags: its embeds were removed (SUPPRESS_EMBEDS). */
const NO_EMBEDS = 4;

/** The message with these embeds (none when they were removed). */
function withEmbeds(m: Message, raw: unknown, off: boolean): Message {
  const { embeds: _e, embedsOff: _o, embed: _b, ...rest } = m;
  if (off) return { ...rest, embedsOff: true };
  const embeds = slimEmbeds(raw);
  // (one with nothing to draw still says there's something: "(embed)")
  return { ...rest, ...(!rest.content && Array.isArray(raw) && raw.length ? { embed: true } : {}), ...(embeds.length ? { embeds } : {}) };
}

/** A copy of a message that came without the embeds Discord made meanwhile (the answer to a send arrives after the
 *  gateway's MESSAGE_UPDATE at times) keeps them. */
export function keepEmbeds(prev: Message | undefined, next: Message): Message {
  if (!prev?.embeds || next.embeds || next.embedsOff || prev.content !== next.content) return next;
  return { ...next, embeds: prev.embeds, ...(prev.embed ? { embed: true } : {}) };
}

/** Discord message -> what the conversation view needs. */
export function slimMessage(m: RawMessage, meId: string | null | undefined, nameOf?: NameOf): Message {
  const out: Message = {
    id: String(m.id),
    channelId: String(m.channel_id),
    authorId: String(m.author?.id ?? ""),
    fromMe: !!meId && m.author?.id === meId,
    content: String(m.content ?? ""),
    timestamp: m.timestamp ?? snowflakeTime(String(m.id)),
  };
  // a forward carries its message in a snapshot; a sticker has no text: both showed as an empty bubble
  const snap = m.message_snapshots?.[0]?.message ?? null;
  if (snap) {
    out.forwarded = true;
    if (!out.content) out.content = String(snap.content ?? "");
  }
  const src = m.attachments?.length ? m.attachments : (snap?.attachments ?? []);
  const files = src.map(slimAttachment);
  const stickers = [...(m.sticker_items ?? []), ...(snap?.sticker_items ?? [])].map(slimSticker).filter((x): x is Sticker => !!x);
  if (m.edited_timestamp) out.edited = true;
  if (files.length) out.attachments = files;
  if (stickers.length) out.stickers = stickers;
  if ((m.flags ?? 0) & 8192) out.voice = true;
  const full = withEmbeds(out, m.embeds?.length ? m.embeds : snap?.embeds, (((m.flags ?? 0) | (snap?.flags ?? 0)) & NO_EMBEDS) !== 0);
  const refId = m.message_reference?.message_id;
  if (refId && (m.type === 19 || m.referenced_message)) full.reply = slimReply(refId, m.referenced_message, meId, nameOf);
  return renamed(full, meId, nameOf, [...(m.mentions ?? []), ...(snap?.mentions ?? [])]);
}

/** The message a reply quotes (Discord sends it as referenced_message; null when it was deleted). */
export function slimReply(id: string, ref: RawMessage | null | undefined, meId: string | null | undefined, nameOf?: NameOf): ReplyRef {
  if (!ref) return { id: String(id), deleted: true };
  const out: ReplyRef = {
    id: String(id),
    authorId: String(ref.author?.id ?? ""),
    fromMe: !!meId && ref.author?.id === meId,
    // (never half a token at the cut)
    content: cutText(String(ref.content ?? ""), 300),
  };
  const mentions = mentionsOf(out.content ?? "", { raw: ref.mentions, meId: meId ?? null, ...(nameOf ? { nameOf } : {}) });
  if (mentions) out.mentions = mentions;
  const first = ref.attachments?.[0];
  if (ref.attachments?.length && first) {
    out.attachments = ref.attachments.length;
    out.attachment = slimAttachment(first);
  }
  if ((ref.flags ?? 0) & 8192) out.voice = true;
  const sticker = ref.sticker_items?.find((x) => x?.id);
  if (sticker) out.sticker = String(sticker.name || "sticker");
  return out;
}

/** The first `max` characters, without a token (`<@id>`, an emoji…) cut in two. */
export const cutText = (s: string, max: number): string => (s.length > max ? s.slice(0, max).replace(/<[^<>\s]{0,60}$/, "") : s);

/** What the conversation needs to show a file: inline image, audio player or a file chip. */
export function slimAttachment(a: RawAttachment): Attachment {
  const out: Attachment = { name: String(a.filename ?? "file"), url: String(a.url ?? "") };
  if (a.content_type) out.type = String(a.content_type);
  if (Number.isFinite(a.size)) out.size = a.size as number;
  if (a.width && a.height) {
    out.width = a.width;
    out.height = a.height;
  }
  if (a.proxy_url) out.proxyUrl = String(a.proxy_url);
  if (Number.isFinite(a.duration_secs)) out.duration = a.duration_secs as number;
  if (typeof a.waveform === "string" && a.waveform.length <= 1000) out.waveform = a.waveform;
  return out;
}

export const DISCORD_EPOCH = 1420070400000n;

export function snowflakeTime(id: string): string {
  try {
    return new Date(Number((BigInt(id) >> 22n) + DISCORD_EPOCH)).toISOString();
  } catch {
    return new Date(0).toISOString();
  }
}

/** Numeric compare of snowflakes (strings of different lengths). */
export function cmpId(a: string | null | undefined, b: string | null | undefined): number {
  const x = BigInt(a || 0);
  const y = BigInt(b || 0);
  return x < y ? -1 : x > y ? 1 : 0;
}

export const isSnowflake = (s: unknown): s is string => typeof s === "string" && /^\d{15,21}$/.test(s);

/** A username query as typed: "@Name", "name#1234", spaces. */
export function normalizeQuery(q: unknown): string {
  let s = String(q ?? "")
    .trim()
    .replace(/^@/, "")
    .toLowerCase();
  const tag = /^(.+)#(\d{4})$/.exec(s);
  if (tag?.[1]) s = tag[1];
  return s;
}

/** Ranks users for a query: exact username, then exact display name, then prefix, then contains. */
export function rankUsers<U extends { id: string; username: string; globalName: string | null }>(users: Iterable<U>, query: string, limit = 10): U[] {
  const q = normalizeQuery(query);
  if (!q) return [];
  const out: { rank: number; u: U }[] = [];
  for (const u of users) {
    if (!u?.id) continue;
    const name = (u.username || "").toLowerCase();
    const g = (u.globalName || "").toLowerCase();
    let rank: number;
    if (name === q) rank = 0;
    else if (g === q) rank = 1;
    else if (name.startsWith(q)) rank = 2;
    else if (g.startsWith(q)) rank = 3;
    else if (name.includes(q) || g.includes(q)) rank = 4;
    else continue;
    out.push({ rank, u });
  }
  out.sort((a, b) => a.rank - b.rank || a.u.username.localeCompare(b.u.username));
  const seen = new Set<string>();
  const res: U[] = [];
  for (const { u } of out) {
    if (seen.has(u.id)) continue;
    seen.add(u.id);
    res.push(u);
    if (res.length >= limit) break;
  }
  return res;
}

export interface StoredConversation {
  channelId: string;
  messages: Message[];
}

export interface Conversations {
  setChannel(peerId: string, channelId: string): void;
  peerOf(channelId: string): string | undefined;
  channelOf(peerId: string): string | undefined;
  get(peerId: string): StoredConversation | undefined;
  /** Adds/replaces messages; returns true when something changed. */
  merge(peerId: string, msgs: Message[]): boolean;
  /** Removes a message; returns the peer whose conversation had it, or null. */
  remove(channelId: string, messageId: string): string | null;
  clear(): void;
  lastId(peerId: string): string | undefined;
  toJSON(): Record<string, StoredConversation>;
  load(json: unknown): void;
}

/**
 * Conversations by peer (the other user's id): channel id + the latest messages, oldest first.
 * Merges history pages, live messages, edits and deletes without duplicates.
 */
export function createConversations(max = 200): Conversations {
  const byPeer = new Map<string, StoredConversation>();
  const peerOfChannel = new Map<string, string>();
  return {
    setChannel(peerId, channelId) {
      if (!peerId || !channelId) return;
      const c = byPeer.get(peerId);
      if (c) c.channelId = channelId;
      else byPeer.set(peerId, { channelId, messages: [] });
      peerOfChannel.set(channelId, peerId);
    },
    peerOf: (channelId) => peerOfChannel.get(channelId),
    channelOf: (peerId) => byPeer.get(peerId)?.channelId,
    get: (peerId) => byPeer.get(peerId),
    merge(peerId, msgs) {
      const first = msgs?.[0];
      if (!peerId || !first) return false;
      let c = byPeer.get(peerId);
      if (!c) {
        c = { channelId: first.channelId, messages: [] };
        byPeer.set(peerId, c);
      }
      if (first.channelId) {
        c.channelId = first.channelId;
        peerOfChannel.set(c.channelId, peerId);
      }
      const map = new Map(c.messages.map((m) => [m.id, m]));
      let changed = false;
      for (const m of msgs) {
        const prev = map.get(m.id);
        if (!prev || JSON.stringify(prev) !== JSON.stringify(m)) {
          map.set(m.id, m);
          changed = true;
        }
      }
      if (!changed) return false;
      c.messages = [...map.values()].sort((a, b) => cmpId(a.id, b.id)).slice(-max);
      return true;
    },
    remove(channelId, messageId) {
      const peer = peerOfChannel.get(channelId);
      const c = peer !== undefined ? byPeer.get(peer) : undefined;
      if (!c || peer === undefined) return null;
      const n = c.messages.length;
      c.messages = c.messages.filter((m) => m.id !== messageId);
      return c.messages.length !== n ? peer : null;
    },
    clear() {
      byPeer.clear();
      peerOfChannel.clear();
    },
    lastId: (peerId) => byPeer.get(peerId)?.messages.at(-1)?.id,
    toJSON() {
      const out: Record<string, StoredConversation> = {};
      for (const [k, v] of byPeer) out[k] = v;
      return out;
    },
    load(json) {
      if (!json || typeof json !== "object") return;
      for (const [peer, c] of Object.entries(json as Record<string, unknown>)) {
        if (!c || typeof c !== "object") continue;
        const raw = c as { channelId?: unknown; messages?: unknown };
        if (!Array.isArray(raw.messages)) continue;
        const channelId = typeof raw.channelId === "string" ? raw.channelId : "";
        const messages = (raw.messages as unknown[]).filter((m): m is Message => !!m && typeof m === "object" && !!(m as { id?: unknown }).id).slice(-max);
        byPeer.set(peer, { channelId, messages });
        if (channelId) peerOfChannel.set(channelId, peer);
      }
    },
  };
}

// ---------- files (Person Hub's shell/files.cjs, the parts Discord uses) ----------

/** Discord's upload limit for accounts without Nitro, and our cap per message. */
export const MAX_UPLOAD = 10 * 1024 * 1024;
export const MAX_FILES = 10;

/** A file name safe to write in a folder and to show. */
export function safeFileName(name: unknown, fallback = "file"): string {
  const s = [...String(name ?? "")]
    .filter((c) => c.charCodeAt(0) >= 32)
    .join("")
    .replace(/[/\\]/g, "_")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 120);
  return s || fallback;
}

export interface Upload {
  name: string;
  type: string;
  data: Uint8Array;
  voice?: { duration: number; waveform: string };
}

/** Files for a message: names, types and sizes checked. Throws a user-facing message. */
export function checkUploads(files: readonly OutgoingFile[] | null | undefined): Upload[] {
  if (!Array.isArray(files) || files.length === 0) return [];
  if (files.length > MAX_FILES) throw new Error(`At most ${MAX_FILES} files per message`);
  let total = 0;
  return files.map((f, i) => {
    const data = f?.data;
    if (!(data instanceof Uint8Array)) throw new Error("Invalid file");
    total += data.byteLength;
    if (data.byteLength === 0) throw new Error(`${safeFileName(f.name)} is empty`);
    if (total > MAX_UPLOAD) throw new Error("Files are over Discord’s 10 MB limit");
    const out: Upload = {
      name: safeFileName(f.name, `file-${i + 1}`),
      type: typeof f.type === "string" && /^[\w.+-]+\/[\w.+-]+$/.test(f.type) ? f.type : "application/octet-stream",
      data,
    };
    if (f.voice) {
      const duration = Number(f.voice.duration);
      const waveform = String(f.voice.waveform ?? "");
      if (!Number.isFinite(duration) || duration <= 0 || duration > 1200 || !/^[A-Za-z0-9+/=]{0,400}$/.test(waveform)) throw new Error("Invalid voice message");
      out.voice = { duration: Math.round(duration * 100) / 100, waveform };
    }
    return out;
  });
}

/** Attachment links that may be downloaded: Discord's CDN only. */
export function isAttachmentUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && ["cdn.discordapp.com", "media.discordapp.net"].includes(u.hostname);
  } catch {
    return false;
  }
}

/** The file an attachment is saved as: its id folder from the URL, then its (safe) name. */
export function attachmentFileName(url: string, name?: string | null): string {
  let p = "";
  try {
    p = new URL(url).pathname;
  } catch {
    // not a URL: the name alone
  }
  const parts = p.split("/");
  const id = (parts.at(-2) || Date.now().toString(36)).replace(/[^\w-]/g, "").slice(0, 30);
  const base = parts.at(-1) ?? "";
  return `${id}-${safeFileName(name || base)}`;
}

/** A connection's cache of conversations (the original two keep Person Hub's names). */
export const discordCacheFile = (id: string): string => (id === "stores" ? "discord-cache.json" : `discord-cache-${id}.json`);

// ---------- typing (Discord Host's discord_waitForTyping) ----------

export interface TypingSeen {
  /** The one typing: in a one-to-one DM, the person the chat is with. */
  peer: string;
  /** Typing until then; 0: they stopped. */
  until: number;
}

/**
 * The typing in one answer of `discord_waitForTyping` ({ events: [{ channelId, guildId, userId, typing }] }), last word
 * per person: a start lasts `ms` from `now`, a stop ends it. A server's channel, the account's own typing and anything
 * that isn't a user id are left out.
 */
export function typingSeen(result: unknown, me: string | null | undefined, now: number, ms: number): TypingSeen[] {
  const events = result && typeof result === "object" ? (result as { events?: unknown }).events : undefined;
  const last = new Map<string, number>();
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || typeof e !== "object") continue;
    const ev = e as { userId?: unknown; channelId?: unknown; guildId?: unknown; typing?: unknown };
    if (!isSnowflake(ev.userId) || !isSnowflake(ev.channelId) || ev.guildId || ev.userId === me) continue;
    last.set(ev.userId, ev.typing === false ? 0 : now + ms);
  }
  return [...last].map(([peer, until]) => ({ peer, until }));
}

// ---------- presence (Discord Host's discord_waitForPresence) ----------

/** The most people one presence wait asks about (Discord Host's own limit). */
export const PRESENCE_MAX = 2000;

/** What a presence wait is given: every tracked person (but the account itself), with the status Persons has (null:
 *  none). The ones it answers about are those whose status differs. */
export function presenceKnown(tracked: Iterable<string>, have: ReadonlyMap<string, PresenceStatus>, me?: string | null): Record<string, PresenceStatus | null> {
  const out: Record<string, PresenceStatus | null> = {};
  let n = 0;
  for (const id of tracked) {
    if (!isSnowflake(id) || id === me) continue;
    if (++n > PRESENCE_MAX) break;
    out[id] = have.get(id) ?? null;
  }
  return out;
}

const STATUS: Record<string, PresenceStatus> = { online: "online", idle: "idle", dnd: "dnd", offline: "offline", invisible: "offline" };

/**
 * The changes in one answer of `discord_waitForPresence` ({ presences: { userId: status | null } }): only people asked
 * about, and only where it differs from what was sent. A status Discord Host doesn't know (or null) is null: not known,
 * so no dot (Discord's store says offline for anyone it has nothing on; Host says offline only for friends).
 */
export function presenceSeen(result: unknown, known: Readonly<Record<string, PresenceStatus | null>>): Record<string, PresenceStatus | null> {
  const got = result && typeof result === "object" ? (result as { presences?: unknown }).presences : undefined;
  const out: Record<string, PresenceStatus | null> = {};
  if (!got || typeof got !== "object" || Array.isArray(got)) return out;
  for (const [id, v] of Object.entries(got as Record<string, unknown>)) {
    if (!Object.hasOwn(known, id)) continue;
    const st = typeof v === "string" ? (STATUS[v] ?? null) : null;
    if (st !== known[id]) out[id] = st;
  }
  return out;
}
