// Ported from creators-hub/src/lib/types.ts (Person Hub). Same JSON schema (data.json version 7), so the
// migrated file loads unchanged and Person Hub could still read a copy back.
import type { Partnership } from "../partnership.ts";

/** data.json: version 9 (see data.ts normalizeData for the history). */
export const DATA_VERSION = 9;

export type SectionId = "stores" | "spokpay" | "neobux" | "personal";
/** "spokpay": a store's SpokPay chat (SpokPay's Store chats) (conn/spokpay-chat.ts), the person's store slug as identifier. */
export type ChannelKind = "discord" | "gmail" | "whatsapp" | "instagram" | "tiktok" | "spokpay";
/** SpokPay's two sub-categories (model/spokpay-group.ts): Clients (the people SpokPay works with) and Leads. */
export type SpokpayGroup = "clients" | "leads";

export interface Person {
  id: string;
  /** Name shown in the app (defaults to the Discord display name). */
  name: string;
  /** Discord user id ('' while only a username is known). */
  discordId: string;
  discordUsername?: string;
  email?: string;
  /** WhatsApp number: digits with the country code. */
  whatsapp?: string;
  /** Instagram user id (the app API's pk, digits) and the username it was added by. */
  instagram?: string;
  instagramUsername?: string;
  /** TikTok @username (lowercase, no @). Absent: the one of a TikTok profile among their socials (model/accounts.ts). */
  tiktok?: string;
  /** More identities, each used in one section instead of the defaults above. */
  identities?: Identity[];
  /** Read state: per "<connection id>:<identifier>", the time of the newest message seen. */
  seen?: Record<string, string>;
  /** The chat ("<connection id>:<identifier>") the user last chose to send on (the chat header's SEND ON): their page
   *  opens on it while it is one of their chats (model/readState.ts composerChat). */
  via?: string;
  /** Settled per section: when. A newer message in that section unsettles them. */
  settled?: Record<string, string>;
  displayName?: string;
  /** Discord avatar hash (null = default avatar). */
  avatar?: string | null;
  profileAt?: string;
  /** Google contact photo (or Gravatar). */
  photo?: string;
  photoAt?: string;
  photoFull?: boolean;
  /** YouTube / TikTok profile picture. */
  socialPhoto?: string;
  socialPhotoAt?: string;
  socialPhotoOf?: string;
  storeIds: string[];
  listIds: string[];
  notes?: string;
  /** Social profile URLs (TikTok, Instagram, YouTube), canonical. */
  socials?: string[];
  /** Kept from version 1 (no longer shown). */
  tags?: string[];
  /** Their SpokPay store slugs as set in Edit person: the panel's SpokPay cards are these only ([] = none).
   *  Absent: found on their own (storecards.ts: remembered links, imported note, CRM). */
  spokpayStores?: string[];
  /** Their Blox Survivors partnership link (https): a card in the panel's STORES. */
  bloxSurvivors?: string;
  /** Their store's Discord server as set in Edit person (https://discord.gg/CODE). Absent: the one found on their
   *  first store's site (storecards.ts). */
  discordServer?: string;
  /** What they get from working with the user (the panel's PARTNERSHIP): a reminder of the deal, nothing computed. */
  partnership?: Partnership;
  /** In SpokPay: Clients or Leads (none = Leads: whoever joins SpokPay starts there). Only while in SpokPay. */
  spokpayGroup?: SpokpayGroup;
  /** Sections they were moved out of (Move to…): those sections' chats with them still show, and can be sent on. */
  carried?: SectionId[];
  /** People linked into this one (Link with…): the same human on other channels. Unlink brings each back. */
  links?: PersonLink[];
  createdAt: string;
  updatedAt: string;
}

/** One person linked into another (model/link.ts): who they were, and what the link gave the person they joined. */
export interface PersonLink {
  /** The person as they were just before Link (same id, identities, notes, read state; their own links inside). */
  person: Person;
  /** When they were linked. */
  at: string;
  /** What Link added to the person they joined: Unlink takes back what is still the same. */
  added: LinkAdded;
}

export interface LinkAdded {
  /** Their identifiers and profile fields copied into empty ones (name → value as copied). */
  fields: Record<string, string | boolean | null>;
  identities: Identity[];
  storeIds: string[];
  listIds: string[];
  socials: string[];
  /** The text their notes added (appended under the person's own). */
  notes: string;
  /** Stores they owned, now owned by the person they joined. */
  owned: string[];
  /** Sections where the person was settled and the link made them active (they weren't): settled again by Unlink. */
  unsettled?: Record<string, string>;
}

export interface Identity {
  kind: ChannelKind;
  /** Discord id, email address, WhatsApp number (digits), Instagram user id, TikTok @username (lowercase, no @) or
   *  SpokPay store slug (the store whose SpokPay chat is theirs). */
  value: string;
  section: SectionId;
  username?: string;
  displayName?: string;
  avatar?: string | null;
  profileAt?: string;
}

export interface Store {
  id: string;
  name: string;
  color?: string;
  /** Person id of the store's owner. */
  ownerId?: string;
  /** Picture file in <persons dir>/images. */
  image?: string;
}

export interface PersonList {
  id: string;
  name: string;
  accountId: "stores" | "spokpay" | "gmail" | "personal";
}

export interface AppData {
  version: number;
  people: Person[];
  stores: Store[];
  lists: PersonList[];
  /** When read state started: older messages count as read unless the platform says they're unread. */
  readSince?: string;
  legacy?: Record<string, unknown>;
  updatedAt: string;
}

// ---------- channels (one shape for Discord, Gmail and WhatsApp) ----------

export interface ChannelUser {
  id: string;
  username: string;
  globalName: string | null;
  avatar: string | null;
  discriminator?: string;
  bot?: boolean;
  /** https URL (Discord CDN, Google photo…) or "" */
  avatarUrl: string;
}

export interface Attachment {
  name: string;
  url: string;
  type?: string;
  size?: number;
  width?: number;
  height?: number;
  proxyUrl?: string;
  /** Seconds (voice messages). */
  duration?: number;
  /** Discord's voice waveform (base64). */
  waveform?: string;
}

/** A Discord sticker on a message (format: 1 PNG, 2 APNG, 3 Lottie, 4 GIF). */
export interface Sticker {
  id: string;
  name: string;
  format: number;
}

export interface ReplyRef {
  id: string;
  /** The quoted message was a sticker: its name. */
  sticker?: string;
  authorId?: string;
  fromMe?: boolean;
  content?: string;
  attachments?: number;
  attachment?: Attachment;
  voice?: boolean;
  deleted?: boolean;
  mentions?: MentionRef[];
}

/**
 * Who or what a message's mention token names, kept with the message so it still reads after a restart: Discord's
 * `<@id>`, `<#id>`, `<@&id>`, or WhatsApp's `@number` (kind "phone"; the id is what follows the @).
 */
export interface MentionRef {
  kind: "user" | "channel" | "role" | "phone";
  id: string;
  name: string;
  /** The account itself. */
  me?: true;
}

export interface EmbedMedia {
  url: string;
  /** The service's own copy (Discord's image proxy): what's downloaded, so the site isn't. */
  proxy?: string;
  width?: number;
  height?: number;
  /** A small JPEG that came inside the message (WhatsApp), base64. */
  data?: string;
}

/** A link's preview or a bot's embed (model/embeds.ts): plain, length-limited text and http(s) links only. */
export interface Embed {
  type: "link" | "article" | "image" | "gifv" | "video" | "rich";
  url?: string;
  title?: string;
  description?: string;
  /** 0xRRGGBB */
  color?: number;
  provider?: string;
  author?: string;
  authorUrl?: string;
  footer?: string;
  fields?: { name: string; value: string; inline?: true }[];
  thumbnail?: EmbedMedia;
  image?: EmbedMedia;
  video?: EmbedMedia;
}

export type MessageStatus = "pending" | "sent" | "delivered" | "read" | "error";

export interface Message {
  id: string;
  channelId: string;
  authorId: string;
  fromMe: boolean;
  content: string;
  /** ISO time. */
  timestamp: string;
  edited?: boolean;
  attachments?: Attachment[];
  /** Discord stickers (drawn as pictures, not files; previews say "Sticker: <name>"). */
  stickers?: Sticker[];
  embed?: boolean;
  embeds?: Embed[];
  /** Discord: its embeds were removed by someone (no preview of its links either). */
  embedsOff?: true;
  mentions?: MentionRef[];
  /** Discord: forwarded from another chat (content and files are the forwarded message's). */
  forwarded?: boolean;
  voice?: boolean;
  /** Unread on the platform when last fetched. */
  unread?: boolean;
  /** Email only. */
  threadId?: string;
  subject?: string;
  reply?: ReplyRef;
  /** WhatsApp, own messages: ticks. */
  status?: MessageStatus;
}

export interface OutgoingFile {
  name: string;
  type: string;
  data: Uint8Array;
  voice?: { duration: number; waveform: string };
}

export interface Conversation {
  channelId: string | null;
  messages: Message[];
}

export type ConnStatus = "starting" | "signed-out" | "signing-in" | "connecting" | "connected";

export interface ConnState {
  status: ConnStatus;
  me: ChannelUser | null;
  gateway: "up" | "down";
  error?: string | null;
  /** Discord: how Discord Host is (packages/connections host.ts HostState). */
  host?: "ready" | "login" | "captcha" | "wrong" | "loading" | "down" | "offline" | "setup";
  /** WhatsApp, while linking: the QR payload to draw (the raw string, not an image). */
  qr?: string | null;
  /** Gmail: contacts granted; upgrading = the reconnect sign-in is open. */
  contacts?: boolean;
  upgrading?: boolean;
}

export type PresenceStatus = "online" | "idle" | "dnd" | "offline" | "invisible";

export type ConnEvent =
  | { type: "state"; state: ConnState }
  | { type: "messages"; peerId: string; messages: Message[] }
  | { type: "delete"; peerId: string; messageId: string }
  | { type: "users"; users: ChannelUser[] }
  | { type: "presence"; presence: Record<string, PresenceStatus | null>; lastSeen?: Record<string, number> }
  | { type: "typing"; peerId: string; kind: "typing" | "recording"; until: number };

export interface LookupResult {
  matches: ChannelUser[];
  notFound?: boolean;
  contacts?: boolean;
  searched?: boolean;
  notes?: string[];
  saved?: boolean;
}

export interface SendResult {
  ok: boolean;
  message?: Message;
  error?: string;
  /** Not known whether it went (no answer in time, the MacBook went away): never sent again by itself. */
  unsure?: boolean;
}
