// What a Discord connection reads and when: Headquarters' rules (its daemon's discord-inbox.ts, discord-messages.ts,
// discord-avatars.ts and convex/inbox/editRules.ts) with its numbers. Pure, so the unit tests load it.
import type { Attachment, Message, ReplyRef } from "../model/types.ts";
import * as core from "./discord-core.ts";

export const POLL_MS = 45_000;
export const DMS_READ = 30;
export const FIRST_MESSAGES = 50;
export const NEW_MESSAGES = 100;
/** The top of the list is read each poll, for edits: a DM further down is read when something is new in it. */
export const ALWAYS_READ = 2;
export const RECENT_MESSAGES = 30;
export const SELECT = ["id", "content", "author", "timestamp", "attachments", "stickers", "forwarded", "replyTo", "edited", "mentions"];
/** Messages answered by a reply read for one read of a DM. */
export const QUOTE_READS = 3;
/** One wait of the listener, and the pause after it fails. */
export const LISTEN_MS = 2 * 60_000;
export const LISTEN_RETRY_MS = 5000;
export const AVATARS_PER_POLL = 4;
/** A picture is read again after this long (Headquarters: a day; both may read the same account, so Hub reads less). */
export const AVATAR_FRESH_MS = 7 * 24 * 3600_000;
/** Links read again (an attachment's expired), between two polls and apart. */
export const LINK_READS = 2;
export const LINK_GAP_MS = 2000;
/** Finding the message a send made: how many are looked at, and how far the two clocks may be apart. */
export const SENT_LOOKUP = 10;
export const CLOCK_SLACK_MS = 30_000;

type Obj = Record<string, unknown>;
export const field = (v: unknown, k: string): unknown => (typeof v === "object" && v !== null ? (v as Obj)[k] : undefined);
export const text = (v: unknown): string => (typeof v === "string" ? v : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export interface ListedDm {
  channelId: string;
  user: core.SlimUser;
  /** The newest message Discord knows there, whoever wrote it. */
  last?: string;
}

/** One-to-one DMs with a person, as `discord_dms` lists them (groups and bots left out). */
export function readDms(result: unknown): ListedDm[] {
  const dms = field(result, "dms");
  if (!Array.isArray(dms)) throw new Error("Discord Host's DM list can't be read");
  return dms.flatMap((dm): ListedDm[] => {
    const people = list(field(dm, "recipients"));
    const id = text(field(people[0], "id"));
    const channelId = text(field(dm, "channelId"));
    if (field(dm, "kind") !== "dm" || people.length !== 1 || !core.isSnowflake(id) || !core.isSnowflake(channelId) || field(people[0], "bot") === true) return [];
    const last = text(field(dm, "lastMessageId"));
    return [{ channelId, user: { id, username: text(field(people[0], "username")), globalName: text(field(people[0], "name")) || null, avatar: null }, ...(core.isSnowflake(last) ? { last } : {}) }];
  });
}

export interface UnreadDm {
  last: string;
  /** The last message read there, "" when none is known. */
  read: string;
}

/** The DMs with unread messages (`discord_unread`, from Discord's own stores: nothing is asked of it). */
export function readUnread(result: unknown): Map<string, UnreadDm> {
  return new Map(
    list(field(result, "channels")).flatMap((c): [string, UnreadDm][] => {
      const id = text(field(c, "channelId"));
      const last = text(field(c, "lastMessageId"));
      return id && core.isSnowflake(last) ? [[id, { last, read: text(field(c, "lastReadMessageId")) }]] : [];
    }),
  );
}

/** `first`: never stored; `since`: what came after the newest stored; `recent`: the newest again, for their edits. */
export type HistoryRead = { kind: "first"; dm: ListedDm } | { kind: "since"; dm: ListedDm; after: string } | { kind: "recent"; dm: ListedDm; stored: string };

const newer = (a: string, b: string): boolean => core.cmpId(a, b) > 0;

export function pickDmsToRead(dms: readonly ListedDm[], known: ReadonlyMap<string, string>, unread: ReadonlyMap<string, { last: string }>): HistoryRead[] {
  const storedIds = dms.map((dm) => known.get(dm.channelId));
  return dms.flatMap((dm, index): HistoryRead[] => {
    const stored = storedIds[index];
    if (stored === undefined) return [{ kind: "first", dm }];
    const behind = [dm.last, unread.get(dm.channelId)?.last].some((id) => id !== undefined && newer(id, stored));
    const moved = storedIds.slice(index + 1).some((below) => below !== undefined && newer(below, stored));
    if (behind || moved) return [{ kind: "since", dm, after: stored }];
    return index < ALWAYS_READ ? [{ kind: "recent", dm, stored }] : [];
  });
}

/** A DM the listener heard a message in. */
export const heardRead = (dm: ListedDm, known: ReadonlyMap<string, string>): HistoryRead => {
  const stored = known.get(dm.channelId);
  return stored === undefined ? { kind: "first", dm } : { kind: "since", dm, after: stored };
};

export function historyArgs(r: HistoryRead): Record<string, unknown> {
  const base = { channelId: r.dm.channelId, select: SELECT };
  if (r.kind === "first") return { ...base, limit: FIRST_MESSAGES };
  return r.kind === "since" ? { ...base, after: r.after, limit: NEW_MESSAGES } : { ...base, limit: RECENT_MESSAGES };
}

/** The newest messages may not reach back to the newest stored one: what lies between is read apart. */
export const leavesGap = (read: readonly string[], newestStored: string, limit: number): boolean => read.length >= limit && read.every((id) => newer(id, newestStored));

/** What tells one read of a DM's newest messages from the next (links are signed anew each time, so not they). */
export const readMark = (messages: readonly unknown[]): string => messages.map((m) => `${text(field(m, "id"))}:${text(field(m, "edited"))}`).join(",");

/** Never read first, in order, then the ones read longest ago. */
export function pickAvatars(ids: readonly string[], readAt: ReadonlyMap<string, number>, now: number): string[] {
  const stale = ids.filter((id) => now - (readAt.get(id) ?? now) > AVATAR_FRESH_MS).sort((a, b) => readAt.get(a)! - readAt.get(b)!);
  return [...new Set([...ids.filter((id) => !readAt.has(id)), ...stale])].slice(0, AVATARS_PER_POLL);
}

/** Who `discord_member` says someone is. */
export function memberUser(result: unknown): core.SlimUser | null {
  const id = text(field(result, "id"));
  if (!core.isSnowflake(id)) return null;
  const avatar = /\/avatars\/\d+\/([A-Za-z0-9_]+)\./.exec(text(field(result, "avatarUrl")))?.[1] ?? null;
  const tag = text(field(result, "discriminator"));
  return { id, username: text(field(result, "username")), globalName: text(field(result, "globalName")) || null, avatar, ...(tag ? { discriminator: tag } : {}), ...(field(result, "bot") === true ? { bot: true } : {}) };
}

const STICKER: Record<string, number> = { png: 1, apng: 2, lottie: 3, gif: 4 };
const rawFiles = (v: unknown): { attachments: core.RawAttachment[]; sticker_items: core.RawSticker[] } => ({
  attachments: list(field(v, "attachments")).map((a): core.RawAttachment => {
    const out: core.RawAttachment = { filename: text(field(a, "name")) || "file", url: text(field(a, "url")) };
    const n = (k: string): number | undefined => (Number.isFinite(field(a, k)) ? (field(a, k) as number) : undefined);
    if (text(field(a, "contentType"))) out.content_type = text(field(a, "contentType"));
    for (const [from, to] of [["size", "size"], ["width", "width"], ["height", "height"], ["duration", "duration_secs"]] as const) {
      const v1 = n(from);
      if (v1 !== undefined) out[to] = v1;
    }
    return out;
  }),
  sticker_items: list(field(v, "stickers")).map((s): core.RawSticker => ({ id: text(field(s, "id")), name: text(field(s, "name")), format_type: STICKER[text(field(s, "format"))] ?? 1 })),
});

/** The id of the message `m` replies to, "" when it's no reply (a forward's reference is to another channel). */
export function repliesTo(m: unknown, channelId: string): string {
  const ref = field(m, "replyTo");
  const where = text(field(ref, "channelId"));
  return where && where !== channelId ? "" : text(field(ref, "id"));
}

/** The answered messages neither read nor kept, each once, the newest replies' first. */
export function answeredOutside(messages: readonly unknown[], channelId: string, have: (id: string) => boolean): string[] {
  const read = new Set(messages.map((m) => text(field(m, "id"))));
  return [...new Set(messages.map((m) => repliesTo(m, channelId)).filter((id) => id && !read.has(id) && !have(id)).reverse())];
}

export interface Convert {
  channelId: string;
  meId: string;
  nameOf: core.NameOf;
}

/** A message of `discord_history`, as the chats keep it. */
export function toMessage(m: unknown, o: Convert): Message {
  const author = field(m, "author");
  const forwarded = field(m, "forwarded");
  const files = rawFiles(m);
  const raw: core.RawMessage = {
    id: text(field(m, "id")),
    channel_id: o.channelId,
    author: { id: text(field(author, "id")), username: text(field(author, "username")), global_name: text(field(author, "name")) || null },
    content: text(field(m, "content")),
    ...files,
    mentions: list(field(m, "mentions")).map((u) => ({ id: text(field(u, "id")), global_name: text(field(u, "name")) })),
  };
  if (text(field(m, "timestamp"))) raw.timestamp = text(field(m, "timestamp"));
  if (text(field(m, "edited"))) raw.edited_timestamp = text(field(m, "edited"));
  // only a voice message's file has a length
  if (files.attachments.length === 1 && files.attachments[0]!.duration_secs !== undefined) raw.flags = 8192;
  if (forwarded) raw.message_snapshots = [{ message: { content: text(field(forwarded, "content")), ...rawFiles(forwarded) } }];
  return core.slimMessage(raw, o.meId, o.nameOf);
}

/** The quote of a message a reply answers. */
export function quoteOf(m: Message): ReplyRef {
  const first = m.attachments?.[0];
  return {
    id: m.id,
    authorId: m.authorId,
    fromMe: m.fromMe,
    content: core.cutText(m.content, 300),
    ...(m.mentions ? { mentions: m.mentions } : {}),
    ...(first ? { attachments: m.attachments!.length, attachment: first } : {}),
    ...(m.voice ? { voice: true } : {}),
    ...(m.stickers?.[0] ? { sticker: m.stickers[0].name } : {}),
  };
}

const pathOf = (url: string): string => url.split("?")[0]!;

/** A message read again keeps what this read can't say: its embeds, a voice message's wave, a file's other link, its quote. */
export function carryOver(prev: Message | undefined, next: Message): Message {
  if (!prev) return next;
  const out: Message = core.keepEmbeds(prev, next);
  if (prev.embedsOff) out.embedsOff = true;
  if (prev.voice) out.voice = true;
  if (prev.unread) out.unread = true;
  if (!out.reply && prev.reply) out.reply = prev.reply;
  if (out.attachments && prev.attachments)
    out.attachments = out.attachments.map((a): Attachment => {
      const was = prev.attachments!.find((x) => pathOf(x.url) === pathOf(a.url));
      return was ? { ...was, ...a } : a;
    });
  return out;
}

/** The message a send made, as Discord Host says it (`message` of its `discord_send`, in `discord_history`'s shape): one
 *  before 2026-12-12 says none, and none when Discord didn't confirm it in time. */
export function sentByHost(result: unknown, channelId: string): unknown {
  const m = field(result, "message");
  return core.isSnowflake(field(m, "id")) && field(m, "channelId") === channelId && field(m, "content") !== undefined ? m : undefined;
}

/** The message a send made: the newest one by the account, made since, with the same text and as many files, that
 *  wasn't there before. */
export function findSent(messages: readonly Message[], sent: { text: string; files: number; after: number; had: (id: string) => boolean }): Message | undefined {
  return messages.findLast((m) => m.fromMe && !sent.had(m.id) && m.content === sent.text && (m.attachments?.length ?? 0) === sent.files && Date.parse(m.timestamp) >= sent.after - CLOCK_SLACK_MS);
}
