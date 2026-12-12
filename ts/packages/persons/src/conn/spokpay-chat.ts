// SpokPay chats for Persons: each SpokPay store's chat with SpokPay (spokpay.com/admin/store-chats, "Store chats"), as
// one more connection of the SpokPay section. Who someone is on it is their store's slug; the account is SpokPay's admin
// key (spokpay.ts, never seen here), so it's connected while that key is and may read store chats. Sending on it writes
// to the store as SpokPay, exactly as a reply on the admin page.
//
// Gentle by design (240 calls a minute per key, spokpay-core.ts):
// - The chat list is read every POLL_MS (plus a little) while the key is there; nothing else runs while nobody in
//   Persons has a store.
// - A chat is read only when its line in the list moved for a store Persons follows (a few per look), or when the user
//   opens that person (once per HISTORY_FRESH_MS). Reading never marks a chat read on SpokPay; opening it in Hub does
//   (markRead), as on the admin page.
// - A SpokPay without the full list (only the chats waiting on it) is asked each followed store's chat, a few per look,
//   each again after STORE_RECHECK_MS.
import { existsSync, readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { writePrivate } from "@harbor/store";
import { mergeMessages } from "../model/conversation.ts";
import type { Attachment, ChannelUser, ConnState, ConnStatus, Conversation, LookupResult, Message, SendResult } from "../model/types.ts";
import { SpokpayError, type StoreChatMessage, type StoreChatRow } from "../spokpay-core.ts";
import type { Spokpay } from "../spokpay.ts";
import { safeFileName } from "./discord-core.ts";
import type { ConnContext, Connection } from "./types.ts";

/** The one SpokPay chat connection: its id, in the SpokPay section (service.ts adds it while an engine gives the kind). */
export const STORE_CHAT_ID = "spokpay-chat";
export const SPOKPAY_ME: ChannelUser = { id: "spokpay", username: "spokpay", globalName: "SpokPay", avatar: null, avatarUrl: "" };
/** A store's address on SpokPay ("clara-bou-store"). */
export const STORE_SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;

export type StoreChatApi = Pick<Spokpay, "status" | "storeChats" | "chatOfStore" | "chatMessages" | "chatReply" | "chatRead">;

export interface StoreChatOptions {
  api: StoreChatApi;
  pollMs?: number;
  /** The first look after start (ms). */
  firstMs?: number;
  /** Every list read (the engine finds whose store each chat is). */
  onChats?: (rows: StoreChatRow[]) => void;
  /** Downloads attachments (tests). */
  fetch?: typeof fetch;
}

const POLL_MS = 30_000;
const FIRST_MS = 3_000;
/** While there's no key (or it can't read store chats): how often that is looked at again, here only. */
const IDLE_MS = 10_000;
const HISTORY_FRESH_MS = 60_000;
const STORE_RECHECK_MS = 10 * 60_000;
/** Chats read in one look at most (the rest wait for the next). */
const READS_PER_LOOK = 5;
const STORES_PER_LOOK = 3;
const PAGE = 50;
const KEEP = 500;
/** An attachment larger than this isn't downloaded. */
const MAX_ATTACHMENT = 100 << 20;

/** Where a store chat attachment is kept in <persons dir>/files: its storage id (the URL's last part: SpokPay's files
 *  are all at …/api/storage/<id>) and its name. */
export function attachmentFile(url: string, name: string): string {
  let last = "";
  try {
    last = new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? "";
  } catch {
    // not a URL: the name alone
  }
  const id = last.replace(/[^\w-]/g, "").slice(0, 40) || "x";
  return `spokpay-${id}-${safeFileName(name)}`;
}

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** A store chat's message as Persons keeps messages: SpokPay's side is "me" (the admin page's me="spokpay"). */
export function toMessage(m: StoreChatMessage, chatId: string, slug: string): Message {
  const attachments: Attachment[] = m.attachments.filter((a) => a.url).map((a) => ({ name: a.name || "file", url: a.url!, ...(a.contentType ? { type: a.contentType } : {}) }));
  return {
    id: m.messageId,
    channelId: chatId,
    authorId: m.side === "spokpay" ? SPOKPAY_ME.id : `store:${slug}`,
    fromMe: m.side === "spokpay",
    content: m.text,
    timestamp: new Date(m.createdAt || Date.now()).toISOString(),
    ...(attachments.length ? { attachments } : {}),
    ...(m.side === "spokpay" ? { status: "sent" as const } : {}),
  };
}

/** Which followed stores' chats moved since they were last read: their line's time differs from the one kept. */
export function movedChats(rows: readonly StoreChatRow[], tracked: ReadonlySet<string>, marks: ReadonlyMap<string, number>): StoreChatRow[] {
  return rows.filter((r) => r.storeSlug && tracked.has(r.storeSlug) && marks.get(r.storeSlug) !== r.lastMessageAt).sort((a, b) => b.lastMessageAt - a.lastMessageAt);
}

export function createSpokpayStoreChats(ctx: ConnContext, opts: StoreChatOptions): Connection {
  const { id, kind, section } = ctx;
  const api = opts.api;
  const pollEvery = opts.pollMs ?? POLL_MS;
  const log = (...a: unknown[]): void => ctx.log(`spokpay-chat:`, ...a);
  const CACHE_FILE = join(ctx.dir, `spokpay-cache-${id}.json`);

  let status: ConnStatus = "starting";
  let error: string | null = null;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let backoffUntil = 0;
  const tracked = new Set<string>();
  const convos = new Map<string, Conversation>();
  /** slug → its chat id, and the store's name and picture as the list says. */
  const chatOf = new Map<string, string>();
  const names = new Map<string, { name: string; icon: string }>();
  /** slug → the chat's lastMessageAt when last read. */
  const marks = new Map<string, number>();
  /** slug → when its own chat was last asked (no full list), and when it was last read. */
  const askedAt = new Map<string, number>();
  const readAt = new Map<string, number>();
  const reading = new Map<string, Promise<void>>();

  try {
    const c = obj(JSON.parse(readFileSync(CACHE_FILE, "utf8")));
    for (const [k, v] of Object.entries(obj(c.conversations))) {
      const conv = obj(v);
      if (!STORE_SLUG.test(k) || !Array.isArray(conv.messages)) continue;
      convos.set(k, { channelId: typeof conv.channelId === "string" ? conv.channelId : null, messages: (conv.messages as Message[]).slice(-KEEP) });
      if (typeof conv.channelId === "string") chatOf.set(k, conv.channelId);
    }
    for (const [k, v] of Object.entries(obj(c.marks))) if (typeof v === "number") marks.set(k, v);
    for (const [k, v] of Object.entries(obj(c.names))) {
      const n = obj(v);
      if (typeof n.name === "string") names.set(k, { name: n.name, icon: typeof n.icon === "string" ? n.icon : "" });
    }
  } catch {
    // none yet
  }

  const state = (): ConnState => ({ status, me: status === "connected" ? SPOKPAY_ME : null, gateway: status === "connected" ? "up" : "down", error });
  let lastState = "";
  const setStatus = (s: ConnStatus, err: string | null = null): void => {
    status = s;
    error = err;
    const k = JSON.stringify(state());
    if (k === lastState) return;
    lastState = k;
    ctx.emit({ type: "state", state: state() });
  };

  /** The key decides: there, and not known to lack store-chats:read. */
  function keyState(): { ok: boolean; why: string } {
    const st = api.status();
    if (!st.connected) return { ok: false, why: "Connect the SpokPay API (SpokPay › + › SpokPay API) to read the stores' chats" };
    if (st.permissions["store-chats:read"] === false) return { ok: false, why: "The SpokPay key lacks store-chats:read. Add it in Connect Claude on spokpay.com/admin." };
    return { ok: true, why: "" };
  }

  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const writeCache = (): void => {
    const conversations: Record<string, Conversation> = {};
    for (const [k, v] of convos) if (tracked.has(k)) conversations[k] = { channelId: v.channelId, messages: v.messages.slice(-KEEP) };
    try {
      writePrivate(CACHE_FILE, JSON.stringify({ version: 1, conversations, marks: Object.fromEntries(marks), names: Object.fromEntries(names) }));
    } catch (e) {
      log("cache write failed", msg(e));
    }
  };
  const saveCache = (): void => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      writeCache();
    }, 1500);
  };

  /** A refusal: the key gone bad or short of a permission says so in the state (the next look tries again); a rate
   *  limit waits as SpokPay says. */
  function failed(e: unknown, what: string): void {
    if (e instanceof SpokpayError) {
      if (e.status === 429) backoffUntil = Date.now() + (Number(e.retryAfter) || 60) * 1000;
      if (e.status === 401 || e.status === 403) setStatus("signed-out", e.message);
      log(what, "failed:", e.status, e.code);
    } else log(what, "failed:", msg(e));
  }

  /** The chat id of a store: from the list, else asked (null: the store has no chat yet). */
  async function chatIdOf(slug: string): Promise<string | null> {
    const known = chatOf.get(slug);
    if (known) return known;
    const c = await api.chatOfStore(slug);
    askedAt.set(slug, Date.now());
    if (c) chatOf.set(slug, c.chatId);
    return c?.chatId ?? null;
  }

  /** Reads a store's newest page and keeps what's new (never marks it read on SpokPay). */
  function readChat(slug: string): Promise<void> {
    const running = reading.get(slug);
    if (running) return running;
    const p = (async () => {
      const chatId = await chatIdOf(slug);
      if (!chatId) return;
      const page = await api.chatMessages(chatId, { limit: PAGE });
      if (page.chat.store.name) names.set(slug, { name: page.chat.store.name, icon: names.get(slug)?.icon ?? "" });
      const msgs = page.messages.map((m) => toMessage(m, chatId, slug));
      readAt.set(slug, Date.now());
      marks.set(slug, page.chat.lastMessageAt);
      // A store's chat replaced on SpokPay (a new id): the old one's messages aren't in it.
      const had = convos.get(slug);
      const prev = had && had.channelId && had.channelId !== chatId ? undefined : had;
      const before = new Set((prev?.messages ?? []).map((m) => m.id));
      convos.set(slug, mergeMessages(prev, msgs, chatId, KEEP));
      const fresh = msgs.filter((m) => !before.has(m.id));
      if (fresh.length && tracked.has(slug)) ctx.emit({ type: "messages", peerId: slug, messages: fresh });
      saveCache();
    })().finally(() => reading.delete(slug));
    reading.set(slug, p);
    return p;
  }

  /** One look at the chat list; the followed stores' chats that moved are read (a few per look). */
  async function look(): Promise<void> {
    const k = keyState();
    if (!k.ok) return setStatus("signed-out", k.why);
    if (status !== "connected") setStatus("connected");
    // (nobody followed yet: the list is still read when someone wants it, to find whose store a chat is)
    if ((!tracked.size && !opts.onChats) || Date.now() < backoffUntil) return;
    let list: { rows: StoreChatRow[]; full: boolean };
    try {
      list = await api.storeChats();
    } catch (e) {
      return failed(e, "list");
    }
    if (status !== "connected") setStatus("connected");
    for (const r of list.rows) {
      if (!r.storeSlug) continue;
      chatOf.set(r.storeSlug, r.chatId);
      names.set(r.storeSlug, { name: r.storeName, icon: r.storeIconUrl ?? names.get(r.storeSlug)?.icon ?? "" });
    }
    try {
      opts.onChats?.(list.rows);
    } catch (e) {
      log("chats listener failed", msg(e));
    }
    const moved = movedChats(list.rows, tracked, marks);
    // (no full list) a followed store not waiting on SpokPay: its own chat, now and then
    if (!list.full) {
      const listed = new Set(list.rows.map((r) => r.storeSlug));
      const due = [...tracked].filter((s) => !listed.has(s) && Date.now() - (askedAt.get(s) ?? 0) >= STORE_RECHECK_MS).slice(0, STORES_PER_LOOK);
      for (const slug of due) {
        try {
          const c = await api.chatOfStore(slug);
          askedAt.set(slug, Date.now());
          if (!c) continue;
          chatOf.set(slug, c.chatId);
          if (marks.get(slug) !== c.lastMessageAt) moved.push({ chatId: c.chatId, storeName: names.get(slug)?.name ?? "", storeSlug: slug, storeIconUrl: null, lastMessagePreview: "", lastMessageSide: null, lastMessageAt: c.lastMessageAt, waitingOn: c.waitingOn, unread: false });
        } catch (e) {
          failed(e, "store chat");
          if (status !== "connected") return;
        }
      }
    }
    for (const r of moved.slice(0, READS_PER_LOOK)) {
      try {
        await readChat(r.storeSlug!);
      } catch (e) {
        failed(e, "read");
        if (status !== "connected") return;
      }
    }
    saveCache();
  }

  /** The message holding an attachment URL, and its store; null: not one of this connection's. */
  function holder(url: string): { slug: string; m: Message; i: number } | null {
    for (const [slug, c] of convos)
      for (const m of c.messages) {
        const i = m.attachments?.findIndex((a) => a.url === url) ?? -1;
        if (i >= 0) return { slug, m, i };
      }
    return null;
  }

  const get = opts.fetch ?? fetch;
  const downloads = new Map<string, Promise<string>>();
  /** Downloads an attachment of one of its messages into <persons dir>/files (once); returns the path. A link SpokPay
   *  no longer serves is looked for again in the chat's newest page (one read), in case the file moved. */
  async function download(url: string, name: string): Promise<string> {
    const at = holder(url);
    if (!at || !/^https:\/\//.test(url)) throw new Error("Not a SpokPay chat attachment");
    const dir = join(ctx.dir, "files");
    // named as the message names it: the same file whoever asks
    const file = join(dir, attachmentFile(url, at.m.attachments![at.i]!.name || name));
    if (existsSync(file)) return file;
    const load = (u: string): Promise<Response> => get(u, { signal: AbortSignal.timeout(120_000) });
    let res = await load(url);
    if ([403, 404, 410].includes(res.status) && keyState().ok) {
      await res.body?.cancel();
      await readChat(at.slug).catch((e) => failed(e, "attachment link"));
      const now = convos.get(at.slug)?.messages.find((m) => m.id === at.m.id)?.attachments?.[at.i]?.url;
      if (now && now !== url && /^https:\/\//.test(now)) res = await load(now);
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`Download failed (HTTP ${res.status})`);
    }
    if (Number(res.headers.get("content-length") ?? 0) > MAX_ATTACHMENT) {
      await res.body?.cancel();
      throw new Error("Too large to download");
    }
    const data = new Uint8Array(await res.arrayBuffer());
    if (data.byteLength > MAX_ATTACHMENT) throw new Error("Too large to download");
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, data, { mode: 0o600 });
    await rename(tmp, file);
    return file;
  }

  function stopPoll(): void {
    clearTimeout(timer);
    timer = undefined;
  }
  function schedule(ms?: number): void {
    stopPoll();
    if (stopped) return;
    const wait = ms ?? (status === "connected" ? pollEvery + Math.random() * Math.min(10_000, pollEvery / 3) : IDLE_MS);
    timer = setTimeout(() => {
      void look()
        .catch((e) => log("look failed", msg(e)))
        .finally(() => schedule());
    }, wait);
    (timer as { unref?: () => void }).unref?.();
  }

  const conn: Connection = {
    id,
    kind,
    section,
    ...(ctx.also ? { also: ctx.also } : {}),
    state,

    async start() {
      const k = keyState();
      setStatus(k.ok ? "connected" : "signed-out", k.ok ? null : k.why);
      schedule(opts.firstMs ?? FIRST_MS);
    },

    // the key is SpokPay's API's (SpokPay › + › SpokPay API): looking again is all there is to do here
    async connect() {
      schedule(Math.min(500, opts.firstMs ?? 500));
      const k = keyState();
      setStatus(k.ok ? "connected" : "signed-out", k.ok ? null : k.why);
      return state();
    },
    async disconnect() {
      return state();
    },

    async track(peers) {
      tracked.clear();
      for (const p of peers) if (STORE_SLUG.test(p)) tracked.add(p);
      const out: Record<string, Conversation> = {};
      for (const p of tracked) {
        const c = convos.get(p);
        if (c) out[p] = c;
      }
      if (tracked.size && status === "connected" && !timer) schedule(500);
      return out;
    },

    async lookup(query) {
      const slug = String(query ?? "")
        .trim()
        .toLowerCase();
      const n = names.get(slug);
      return n || chatOf.has(slug) ? ({ matches: [{ id: slug, username: slug, globalName: n?.name || slug, avatar: null, avatarUrl: n?.icon ?? "" }] } satisfies LookupResult) : { matches: [], notFound: true, notes: ["No chat with that store yet (its SpokPay address, e.g. clara-bou-store)"] };
    },

    async user(slug) {
      const n = names.get(slug);
      return n ? { id: slug, username: slug, globalName: n.name || slug, avatar: null, avatarUrl: n.icon } : null;
    },

    // The cached chat at once, read from SpokPay behind when it wasn't lately; older pages by `before` (a message id).
    async history(peer, before) {
      const cached = convos.get(peer) ?? { channelId: chatOf.get(peer) ?? null, messages: [] };
      if (status !== "connected" || !STORE_SLUG.test(peer)) return before ? { channelId: cached.channelId, messages: [] } : cached;
      if (before) {
        const chatId = chatOf.get(peer);
        if (!chatId) return { channelId: null, messages: [] };
        try {
          const page = await api.chatMessages(chatId, { limit: PAGE, before });
          const msgs = page.messages.map((m) => toMessage(m, chatId, peer));
          if (tracked.has(peer)) {
            convos.set(peer, mergeMessages(convos.get(peer), msgs, chatId, KEEP * 2));
            saveCache();
          }
          return { channelId: chatId, messages: msgs };
        } catch (e) {
          failed(e, "older page");
          return { channelId: chatId, messages: [] };
        }
      }
      if (Date.now() - (readAt.get(peer) ?? 0) > HISTORY_FRESH_MS) void readChat(peer).catch((e) => failed(e, "history"));
      return cached;
    },

    async send(peer, text, files): Promise<SendResult> {
      const k = keyState();
      if (!k.ok) return { ok: false, error: k.why };
      if (files?.length) return { ok: false, error: "SpokPay's API takes text only for store chats: send the text alone (pictures from spokpay.com/admin/store-chats)" };
      if (!text.trim()) return { ok: false, error: "Nothing to send" };
      let chatId: string | null;
      try {
        chatId = await chatIdOf(peer);
      } catch (e) {
        return { ok: false, error: msg(e) };
      }
      if (!chatId) return { ok: false, error: "This store has no chat with SpokPay yet: it starts when the store writes (or from spokpay.com/admin/store-chats)." };
      let r: Awaited<ReturnType<StoreChatApi["chatReply"]>>;
      try {
        r = await api.chatReply(chatId, text);
      } catch (e) {
        if (e instanceof SpokpayError && (e.status === 0 || e.status >= 500)) return { ok: false, unsure: true, error: "SpokPay didn't answer: it may have gone. Look at the chat before sending it again" };
        return { ok: false, error: msg(e) };
      }
      const sent = r.message ? toMessage(r.message, chatId, peer) : undefined;
      if (!sent) return { ok: true };
      marks.set(peer, r.chat.lastMessageAt);
      readAt.set(peer, Date.now());
      if (tracked.has(peer)) {
        convos.set(peer, mergeMessages(convos.get(peer), [sent], chatId, KEEP));
        saveCache();
      }
      return { ok: true, message: sent };
    },

    // SpokPay's files are plain links (no key): the same file asked twice at once downloads once
    fetchAttachment(url, name) {
      const had = downloads.get(url);
      if (had) return had;
      const p = download(url, name).finally(() => downloads.delete(url));
      downloads.set(url, p);
      return p;
    },

    // opening the store's chat in Hub reads it on SpokPay too, as opening it on the admin page does
    async markRead(peer) {
      const chatId = chatOf.get(peer);
      if (!chatId || status !== "connected") return false;
      return api.chatRead(chatId).catch((e) => {
        failed(e, "read mark");
        return false;
      });
    },

    async stop() {
      stopped = true;
      stopPoll();
      if (saveTimer) {
        clearTimeout(saveTimer);
        writeCache();
      }
    },
  };
  return conn;
}
