// TikTok direct messages, the pure parts: who a person is on TikTok (their @username, also read from a TikTok profile
// link among their socials), the engine's chat list and messages turned into Persons' messages, and what changed in the
// list since the last look. No I/O here (tiktok.ts does it, through the engine in ../../tiktok/engine.mjs).
import type { Attachment, ChannelUser, Message } from "../model/types.ts";

export { normTiktok, TIKTOK_USER, tiktokFromSocials } from "../model/accounts.ts";

/** A chat in TikTok's list, as the engine reads it. */
export interface TtChat {
  name: string;
  username: string | null;
  preview: string;
  time: string;
  unread: boolean;
  unreadCount: number | null;
  convId: string | null;
  avatar: string;
}

/** A message, as the engine reads it from an open chat. */
export interface TtMessage {
  id: string | null;
  sender: "me" | "them" | "unknown";
  kind: "text" | "video" | "image" | "sticker" | "other";
  text: string;
  /** The nearest time divider above it ("16:52", "Yesterday 10:20"…). */
  divider: string | null;
  url: string | null;
  /** The picture's src in the page (an image message's is a blob: URL, alive only in that page). */
  image: string | null;
  /** An image message's picture, read from the page by the engine (only those Hub didn't have yet). */
  imageData?: { type: string; base64: string } | null;
}

/** When a TikTok message was sent: its id carries it (the top 32 bits are the time in seconds). Null when not an id. */
export function idTime(id: string | null | undefined): number | null {
  if (!id || !/^\d{15,20}$/.test(id)) return null;
  try {
    const s = Number(BigInt(id) >> 32n);
    // between 2016 and 2100: anything else isn't a time
    return s > 1_450_000_000 && s < 4_100_000_000 ? s * 1000 : null;
  } catch {
    return null;
  }
}

const KIND_TEXT: Record<TtMessage["kind"], string> = { text: "", video: "🎥 Video", image: "🖼 Image", sticker: "Sticker", other: "[a message TikTok's website doesn't show]" };

/**
 * The engine's messages as Persons' messages, oldest first. Ids are TikTok's (a message without one gets a stable id from
 * where it sits and what it says); times come from the ids, else from the message after it, else `now`.
 */
export function toMessages(msgs: TtMessage[], o: { convId: string | null; me: string; peer: string; now?: number }): Message[] {
  const now = o.now ?? Date.now();
  const times: (number | null)[] = msgs.map((m) => idTime(m.id));
  // a message without a time takes the next one's (or now), less a millisecond per step, so the order holds
  let next = now;
  for (let i = times.length - 1; i >= 0; i--) {
    if (times[i] === null) times[i] = (next -= 1);
    else next = times[i]!;
  }
  const seen = new Map<string, number>();
  return msgs.map((m, i) => {
    const content = [m.text, !m.text ? KIND_TEXT[m.kind] : "", m.url && !m.text.includes(m.url) ? m.url : ""].filter(Boolean).join("\n");
    let id = m.id;
    if (!id) {
      const base = `tt-${hash(`${m.sender}|${m.kind}|${m.text}|${m.url ?? ""}`)}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      id = n > 1 ? `${base}-${n}` : base;
    }
    const fromMe = m.sender === "me";
    return {
      id,
      channelId: o.convId ?? "",
      authorId: fromMe ? o.me : o.peer,
      fromMe,
      content,
      timestamp: new Date(times[i]!).toISOString(),
    } satisfies Message;
  });
}

/** An image message with its picture attached (the "🖼 Image" placeholder goes: the picture shows instead). */
export const withImage = (m: Message, a: Attachment[]): Message => ({ ...m, content: m.content === KIND_TEXT.image ? "" : m.content, attachments: a });

const IMAGE_EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/heic": "heic", "image/avif": "avif" };
/** The file name a picture of type `type` is kept under, and shown as. */
export const imageName = (type: string): string => `image.${IMAGE_EXT[type] ?? "jpg"}`;

/** The chtt://<connection>/<message id>/<name> URL of a message's picture (kept in files/tiktok-<connection>/), what
 *  fetchAttachment takes back. */
export const imageUrl = (connId: string, msgId: string, name: string): string => `chtt://${encodeURIComponent(connId)}/${encodeURIComponent(msgId)}/${encodeURIComponent(name)}`;

/** A chtt:// URL → the connection, message id and file name (checked: a TikTok message id and a plain name). */
export function parseImageUrl(url: string): { connId: string; msgId: string; name: string } | null {
  const m = /^chtt:\/\/([^/]+)\/([^/]+)\/([^/?#]+)$/.exec(url);
  if (!m) return null;
  const [connId, msgId, name] = [m[1]!, m[2]!, m[3]!].map(decodeURIComponent) as [string, string, string];
  return /^\d{1,25}$/.test(msgId) && /^image\.[a-z]{2,5}$/.test(name) ? { connId, msgId, name } : null;
}

/** A message Hub sent itself without TikTok's id yet (its own copy), now that a read brought TikTok's: the same text,
 *  from me, with a real id. */
export const isOwnCopy = (m: Message, read: readonly Message[]): boolean => m.fromMe && idTime(m.id) === null && read.some((r) => r.fromMe && idTime(r.id) !== null && squash(r.content) === squash(m.content));

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** What a chat looks like in the list, to tell when it changed. */
export const chatMark = (c: Pick<TtChat, "preview" | "time" | "unread">): string => `${c.preview}\u0000${c.time}\u0000${c.unread ? 1 : 0}`;

/**
 * The chats of the people Persons follows whose line in TikTok's list changed since the last look (`marks`: username →
 * chatMark), and so need opening. The first look (no mark yet) opens nothing: what's cached is shown until the person is
 * opened. A change that's only our own last message coming back (`ownLast`: the text Hub sent last per username) isn't
 * news either.
 */
export function changedChats(chats: TtChat[], tracked: ReadonlySet<string>, marks: ReadonlyMap<string, string>, ownLast: ReadonlyMap<string, string> = new Map()): TtChat[] {
  const out: TtChat[] = [];
  for (const c of chats) {
    if (!c.username || !tracked.has(c.username)) continue;
    const before = marks.get(c.username);
    if (before === undefined || before === chatMark(c)) continue;
    const own = ownLast.get(c.username);
    if (!c.unread && own !== undefined && squash(own) === squash(c.preview)) continue;
    out.push(c);
  }
  return out;
}

const squash = (s: string): string => s.replace(/\s+/g, " ").trim();

/** The account as Persons shows it. */
export const ttUser = (u: { username: string; nickname?: string; id?: string; avatar?: string }): ChannelUser => ({
  id: u.username,
  username: u.username,
  globalName: u.nickname || u.username,
  avatar: null,
  avatarUrl: u.avatar ?? "",
});

/** An engine error code as the connection's state: signed out (TikTok signed it out, or shows a captcha: both are fixed
 *  in the user's own browser, then Import again), else still connected (a busy profile, a page that didn't load, a
 *  chat not found: the account itself is fine). */
export function stateOfError(code: string): "signed-out" | "connected" {
  return code === "not_logged_in" || code === "captcha" ? "signed-out" : "connected";
}
