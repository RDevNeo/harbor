// One connection = one account on one platform in one section (Person Hub's DiscordBridge, shell/main.cjs
// "ch:conn" calls). Discord, Gmail and WhatsApp all implement it; the service (../service.ts) owns them.
// Tokens and keys stay inside the implementation: nothing here returns them, and nothing may log them.
// Discord's is one account however many sections use it, on Discord Host on the MacBook (discord.ts).
import type { HostClient, HostMe } from "@harbor/connections";
import type { DeleteMode } from "../model/deleteMsg.ts";
import type { ChannelKind, ChannelUser, ConnEvent, ConnState, Conversation, LookupResult, OutgoingFile, SectionId, SendResult } from "../model/types.ts";

export interface ConnMeta {
  /** "stores", "spokpay", "creators-gmail-8ce5c1"… (Person Hub's ids, kept by the migration). */
  id: string;
  kind: ChannelKind;
  section: SectionId;
  /** More sections it serves with the same login (Personal uses the Stores Discord and WhatsApp). */
  also?: SectionId[];
}

export interface ConnContext extends ConnMeta {
  /** ~/.local/share/hub/persons: caches and account files live here (each implementation names its own). */
  dir: string;
  /** Events for the service (it adds the connection id). */
  emit: (ev: ConnEvent) => void;
  /** One line to persons.log. Never pass tokens, headers or message bodies. */
  log: (...a: unknown[]) => void;
  /** The name Persons has for someone's identifier (a mention of them reads as it). */
  personName?: (kind: ChannelKind, value: string) => string | undefined;
  /** Opens a URL in the user's browser (Google sign-in). */
  openExternal: (url: string) => void;
  /** Discord: whose account it is (pinned), and its client; none when nothing signs it in here. */
  discord?: { me: HostMe; client: HostClient | null };
}

export interface Connection extends ConnMeta {
  state(): ConnState;
  /** Starts (or resumes) the session from what's on disk; never opens a sign-in by itself. */
  start(): Promise<void>;
  /** Sign in (WhatsApp: a QR code in the state; Gmail: Google's page in the user's own browser). Discord: looks again. */
  connect(): Promise<ConnState>;
  /** Stops a sign-in under way; the account stays as it was before it. */
  cancelSignIn?(): void;
  /** Signs out with the provider and forgets the session, its cache with it (not Discord: Hub never signs it out). Only
   *  ever the user's own "Sign out": taking an account off a section never calls it. */
  disconnect(): Promise<ConnState>;
  /** Settings › Connections' Remove: signs out with the provider (Gmail: revoked at Google; WhatsApp: unlinked) and
   *  forgets the session here, keeping its chats' cache and files so they stay readable. Works on a connection that
   *  was never started (it reads the session from disk). Not Discord. */
  signOut?(): Promise<ConnState>;
  /** Gmail: a fresh access token for Hub's AI (the `gmail` app), renewed here with this session's own client: the
   *  refresh token never leaves this connection. Throws when it isn't connected. */
  agentToken?(): Promise<string>;
  /** Gmail: sign in again for more scopes. Others: same as connect. */
  reconnect?(): Promise<ConnState>;
  /** The identifiers of the people in the app (live updates and presence are kept for these). Returns cached conversations. */
  track(peers: string[]): Promise<Record<string, Conversation>>;
  lookup(query: string): Promise<LookupResult>;
  user(id: string): Promise<ChannelUser | null>;
  /** Discord: the account with this username (else this display name, when only one has it) among those this session
   *  has seen. Nothing is asked of Discord. */
  known?(username: string): ChannelUser | null;
  /** Discord: the usernames (lowercase) whose id Persons waits for: an account learned with one comes in a "users" event. */
  waitFor?(usernames: string[]): void;
  /** Newest page, or the page before message `before`. */
  history(peer: string, before?: string): Promise<Conversation>;
  /** `subject`: Gmail, starts a new thread. */
  send(peer: string, text: string, files?: OutgoingFile[], replyTo?: string, subject?: string): Promise<SendResult>;
  /** Downloads an attachment into the cache; returns the local file path. */
  fetchAttachment?(url: string, name: string): Promise<string>;
  markRead?(peer: string): Promise<unknown>;
  markUnread?(peer: string, messageId: string): Promise<unknown>;
  /** Deletes one of the chat's messages on the platform (model/deleteMsg.ts says which way each can go) and from the
   *  connection's own cache, so it doesn't come back with the next page. Never throws: a refusal says why. */
  deleteMessage?(peer: string, messageId: string, mode: DeleteMode): Promise<{ ok: boolean; error?: string }>;
  typing?(peer: string, on: boolean): Promise<unknown>;
  /** Follow their typing / presence closely while their chat is open. */
  watch?(peer: string): Promise<unknown>;
  /** Instagram: the sign-in imported from a browser on this PC ("" Helium, or a browser's name) or a session pasted from
   *  a browser's cookies; TikTok: the browser to import from. Checked with the platform, kept only when it works. */
  setSession?(cookie: string): Promise<ConnState>;
  /** Instagram: the signed-in session, for Hub's other Instagram reader (Collector's search, when it has none of its
   *  own). Null while it isn't connected. Never logged or shown. */
  session?(): { cookie: string; account: string } | null;
  /** WhatsApp: save the number in the address book. */
  saveContact?(peer: string, name: string): Promise<{ ok: boolean; saved?: boolean; already?: boolean; error?: string }>;
  /** WhatsApp profile photo of a number, as a local file path (cached daily), or null. */
  photo?(peer: string): Promise<string | null>;
  /** Stops timers, sockets and child processes (Hub quitting). */
  stop(): Promise<void>;
}

export type ConnFactory = (ctx: ConnContext) => Connection;
