// TikTok direct messages for Persons: one account (a TikTok Business account), through the logged-in
// tiktok.com website, since TikTok has no public API for DMs. The engine (tiktok-engine.ts) drives the website headless
// in the user's own browser build, with the sign-in imported from the user's everyday browser (Add: no password is typed
// in an automation browser, TikTok blocks that).
//
// Gentle by design:
// - Only the chat list is read, every POLL_MS (plus a little), while Hub runs and the account is signed in.
// - A chat is opened only when its line in the list changed for someone Persons follows, or when the user opens that
//   person (once per HISTORY_FRESH_MS): opening a chat marks it read on TikTok, so it's done only when needed.
// - Sends only from the composer, to chats that exist (no new chats), paced by the engine with the agents' tiktok tool
//   (state.json: 10 s apart, 20 an hour, 100 a day).
// Who someone is on TikTok is their @username (lowercase); the account itself is pinned by TikTok's user id.
import { readFileSync, rmSync } from "node:fs";
import { mkdir, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { writePrivate } from "@harbor/store";
import { mergeMessages } from "../model/conversation.ts";
import type { Attachment, ChannelUser, ConnState, ConnStatus, Conversation, LookupResult, Message, SendResult } from "../model/types.ts";
import * as core from "./tiktok-core.ts";
import { sharedEngine, type TtEngine, TtError } from "./tiktok-engine.ts";
import type { ConnContext, Connection } from "./types.ts";

export interface TiktokOptions {
  engine?: TtEngine;
  pollMs?: number;
  /** The first look after start (ms). */
  firstMs?: number;
}

const POLL_MS = 90_000;
const FIRST_MS = 20_000;
const HISTORY_FRESH_MS = 120_000;
/** Chats opened in one look at most (the rest wait for the next). */
const OPENS_PER_LOOK = 3;
const KEEP = 500;
export const IMPORT_HINT = "Sign in to TikTok in your browser (Helium), then Import again";

type Session = { username: string; userId: string; nickname: string; source: string; savedAt: number };

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");

export function createTiktok(ctx: ConnContext, opts: TiktokOptions = {}): Connection {
  const { id } = ctx;
  const engine = opts.engine ?? sharedEngine((s) => ctx.log(s));
  const pollEvery = opts.pollMs ?? POLL_MS;
  const log = (...a: unknown[]): void => ctx.log(`tiktok[${id}]:`, ...a);
  const SESSION_FILE = join(ctx.dir, `tiktok-${id}.json`);
  const CACHE_FILE = join(ctx.dir, `tiktok-cache-${id}.json`);
  const FILES = join(ctx.dir, "files", `tiktok-${id.replace(/[^\w.-]+/g, "_")}`);

  let session: Session | null = null;
  let status: ConnStatus = "starting";
  let error: string | null = null;
  let me: ChannelUser | null = null;
  let stopped = false;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  const tracked = new Set<string>();
  const convos = new Map<string, Conversation>();
  /** username → TikTok's conversation id, display name, how its line in the list looked when last handled. */
  const convOf = new Map<string, string>();
  const names = new Map<string, { name: string; avatar: string }>();
  const marks = new Map<string, string>();
  /** username → the text Hub sent last (its own message coming back in the list isn't news). */
  const ownLast = new Map<string, string>();
  const readAt = new Map<string, number>();
  const reading = new Map<string, Promise<void>>();

  try {
    const c = obj(JSON.parse(readFileSync(CACHE_FILE, "utf8")));
    for (const [k, v] of Object.entries(obj(c.conversations))) {
      const conv = obj(v);
      if (Array.isArray(conv.messages)) convos.set(k, { channelId: str(conv.channelId) || null, messages: (conv.messages as Message[]).slice(-KEEP) });
      if (str(conv.channelId)) convOf.set(k, str(conv.channelId));
    }
    for (const [k, v] of Object.entries(obj(c.marks))) if (typeof v === "string") marks.set(k, v);
  } catch {
    // none yet
  }

  const state = (): ConnState => ({ status, me, gateway: status === "connected" ? "up" : "down", error });
  let lastState = "";
  const pushState = (): void => {
    const k = JSON.stringify(state());
    if (k === lastState) return;
    lastState = k;
    ctx.emit({ type: "state", state: state() });
  };
  const setStatus = (s: ConnStatus, err: string | null = null): void => {
    status = s;
    error = err;
    pushState();
  };

  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const writeCache = (): void => {
    const conversations: Record<string, Conversation> = {};
    for (const [k, v] of convos) if (tracked.has(k)) conversations[k] = { channelId: v.channelId, messages: v.messages.slice(-KEEP) };
    try {
      writePrivate(CACHE_FILE, JSON.stringify({ version: 1, conversations, marks: Object.fromEntries(marks) }));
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

  function loadSession(): Session | null {
    try {
      const s = obj(JSON.parse(readFileSync(SESSION_FILE, "utf8")));
      const username = core.normTiktok(str(s.username));
      return username ? { username, userId: str(s.userId), nickname: str(s.nickname), source: str(s.source) || "Helium", savedAt: typeof s.savedAt === "number" ? s.savedAt : Date.now() } : null;
    } catch {
      return null;
    }
  }

  const meOf = (s: Session): ChannelUser => ({ id: s.userId || s.username, username: s.username, globalName: s.nickname || s.username, avatar: null, avatarUrl: "" });

  /** An engine refusal: signed out (or a captcha) stops the looks until Import again; anything else waits for the next. */
  function failed(e: unknown, what: string): void {
    const code = e instanceof TtError ? e.code : "error";
    if (core.stateOfError(code) === "signed-out") {
      log(what, "signed out:", code);
      stopPoll();
      setStatus("signed-out", code === "captcha" ? msg(e) : `TikTok signed this session out. ${IMPORT_HINT}`);
    } else log(what, "failed:", code, msg(e));
  }

  /** The account the engine sees: the one pinned, else this sign-in isn't used. */
  function sawAccount(a: Record<string, unknown>): boolean {
    const username = core.normTiktok(str(a.username));
    if (!username || !session) return true;
    const uid = str(a.id);
    if ((session.userId && uid && uid !== session.userId) || (!session.userId && username !== session.username)) {
      stopPoll();
      setStatus("signed-out", `The browser is signed in to another TikTok account (@${username}). ${IMPORT_HINT}`);
      return false;
    }
    if (username !== session.username) {
      // the same account, renamed (its id, what Hub pinned, stays)
      session = { ...session, username, nickname: str(a.nickname) || session.nickname };
      writePrivate(SESSION_FILE, JSON.stringify(session));
      me = meOf(session);
    }
    return true;
  }

  /** Reads one chat (opening it on TikTok, which marks it read there) and keeps what's new. */
  function readChat(peer: string): Promise<void> {
    const running = reading.get(peer);
    if (running) return running;
    const p = (async () => {
      const cached = convos.get(peer)?.messages ?? [];
      const prev = new Map(cached.map((m) => [m.id, m]));
      // pictures already kept aren't read again
      const haveImages = cached.filter((m) => m.attachments?.length).map((m) => m.id);
      const r = await engine.request("read", { user: peer, convId: convOf.get(peer) ?? null, name: names.get(peer)?.name ?? null, limit: 60, haveImages });
      const conv = str(r.convId) || convOf.get(peer) || null;
      if (conv) convOf.set(peer, conv);
      const h = obj(r.header);
      if (str(h.nickname)) names.set(peer, { name: str(h.nickname), avatar: str(h.avatar) });
      const raw = (Array.isArray(r.messages) ? r.messages : []) as core.TtMessage[];
      const msgs = core.toMessages(raw, { convId: conv, me: me?.id ?? "me", peer });
      for (let i = 0; i < msgs.length; i++) {
        // a message read before keeps its time: one without TikTok's id has a time guessed from where it sits (or now),
        // and a later guess must not make it new again (unread) on every read
        const was = prev.get(msgs[i]!.id);
        if (was && core.idTime(msgs[i]!.id) === null) msgs[i] = { ...msgs[i]!, timestamp: was.timestamp };
        const m = msgs[i]!;
        const d = raw[i]?.imageData;
        const a = d && str(d.base64) ? await keepImage(m.id, str(d.type), str(d.base64)).catch((e) => void log("picture not kept:", msg(e))) : undefined;
        const kept = a ? [a] : raw[i]?.kind === "image" ? prev.get(m.id)?.attachments : undefined;
        if (kept?.length) msgs[i] = core.withImage(m, kept);
      }
      readAt.set(peer, Date.now());
      // Hub's own copies of what it sent, now that TikTok's (with its id) came back
      const own = cached.filter((m) => core.isOwnCopy(m, msgs)).map((m) => m.id);
      const base = convos.get(peer);
      const kept = base && own.length ? { ...base, messages: base.messages.filter((m) => !own.includes(m.id)) } : base;
      convos.set(peer, mergeMessages(kept, msgs, conv, KEEP));
      // new ones, and those that changed (a picture that came in, a placeholder that became one)
      const fresh = msgs.filter((m) => {
        const o = prev.get(m.id);
        return !o || o.content !== m.content || JSON.stringify(o.attachments ?? []) !== JSON.stringify(m.attachments ?? []);
      });
      if (tracked.has(peer)) {
        for (const mid of own) ctx.emit({ type: "delete", peerId: peer, messageId: mid });
        if (fresh.length) ctx.emit({ type: "messages", peerId: peer, messages: fresh });
      }
      saveCache();
    })().finally(() => reading.delete(peer));
    reading.set(peer, p);
    return p;
  }

  /** An image message's picture, kept once in files/tiktok-<id>/ (TikTok's blob: URLs live only in its page). */
  async function keepImage(msgId: string, type: string, base64: string): Promise<Attachment | undefined> {
    if (core.idTime(msgId) === null) return undefined;
    const name = core.imageName(type);
    const file = join(FILES, `${msgId}-${name}`);
    const data = Buffer.from(base64, "base64");
    if (!data.length) return undefined;
    if (!(await stat(file).catch(() => null))) {
      await mkdir(FILES, { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, data, { mode: 0o600 });
      await rename(tmp, file);
    }
    return { name, url: core.imageUrl(id, msgId, name), type: type || "image/jpeg", size: data.length };
  }

  /** One look at TikTok's chat list; the chats of people Persons follows that changed are opened (a few per look). */
  async function look(): Promise<void> {
    // (a sign-in that follows nobody, a spare's or a section's with no TikTok people, has nothing to look for)
    if (stopped || status !== "connected" || !session || !tracked.size) return;
    let r: Record<string, unknown>;
    try {
      r = await engine.request("inbox", { limit: 30 });
    } catch (e) {
      failed(e, "inbox");
      return;
    }
    if (!sawAccount(obj(r.account))) return;
    if (error) setStatus("connected");
    const chats = ((Array.isArray(r.chats) ? r.chats : []) as core.TtChat[]).map((c) => ({ ...c, username: c.username ? core.normTiktok(c.username) || null : null }));
    for (const c of chats) {
      if (!c.username) continue;
      if (c.convId) convOf.set(c.username, c.convId);
      names.set(c.username, { name: c.name, avatar: c.avatar });
    }
    const changed = core.changedChats(chats, tracked, marks, ownLast);
    // a chat left for the next look (or whose read failed) keeps its old mark, so it's still news then
    const later = new Set(changed.slice(OPENS_PER_LOOK).map((c) => c.username!));
    for (const c of changed.slice(0, OPENS_PER_LOOK)) {
      try {
        await readChat(c.username!);
      } catch (e) {
        later.add(c.username!);
        failed(e, "read");
        if (status !== "connected") return;
      }
    }
    for (const c of chats) if (c.username && !later.has(c.username)) marks.set(c.username, core.chatMark(c));
    saveCache();
  }

  function stopPoll(): void {
    clearTimeout(pollTimer);
    pollTimer = undefined;
  }
  function schedule(ms = pollEvery + Math.random() * Math.min(30_000, pollEvery / 3)): void {
    stopPoll();
    if (stopped || status !== "connected") return;
    pollTimer = setTimeout(() => {
      void look().finally(() => schedule());
    }, ms);
  }

  const conn: Connection = {
    id: ctx.id,
    kind: ctx.kind,
    section: ctx.section,
    ...(ctx.also ? { also: ctx.also } : {}),
    state,

    async start() {
      session = loadSession();
      if (!session) {
        setStatus("signed-out", "Import your TikTok sign-in from your browser to connect");
        return;
      }
      me = meOf(session);
      setStatus("connected");
      schedule(opts.firstMs ?? FIRST_MS);
    },

    async connect() {
      if (!session) {
        setStatus("signed-out", "Import your TikTok sign-in from your browser to connect");
        return state();
      }
      setStatus("connected");
      schedule(Math.min(500, opts.firstMs ?? 500));
      return state();
    },

    /** Imports the TikTok sign-in from a browser on this PC ("Helium", "Google Chrome", "Chromium", "Brave"), then checks
     *  who it is on TikTok. Kept only when it works. */
    async setSession(source) {
      const from = source.trim() || "Helium";
      let r: Record<string, unknown>;
      try {
        r = await engine.request("import", { from }, 240_000);
      } catch (e) {
        throw new Error(msg(e));
      }
      const a = obj(r.account);
      const username = core.normTiktok(str(a.username));
      if (!username) throw new Error(str(r.error) || `TikTok didn't say who's signed in. ${IMPORT_HINT}`);
      const next: Session = { username, userId: str(a.id), nickname: str(a.nickname), source: str(r.source) || from, savedAt: Date.now() };
      if (session && session.userId && next.userId && session.userId !== next.userId) throw new Error(`${from} is signed in to @${username}, not @${session.username}: sign in to @${session.username} there, or add @${username} as its own account`);
      session = next;
      writePrivate(SESSION_FILE, JSON.stringify(session));
      me = meOf(session);
      setStatus("connected");
      log("signed in from", next.source);
      schedule(Math.min(1000, opts.firstMs ?? 1000));
      return state();
    },

    // Hub only forgets it: the browser profile is the agents' tiktok tool's too, and signing out at TikTok would sign
    // the user's own browser out as well (it's the same session)
    signOut() {
      return this.disconnect();
    },
    async disconnect() {
      stopPoll();
      session = null;
      me = null;
      try {
        rmSync(SESSION_FILE, { force: true });
      } catch {
        // gone already
      }
      setStatus("signed-out", "Import your TikTok sign-in from your browser to connect");
      return state();
    },

    async track(peers) {
      tracked.clear();
      for (const p of peers) tracked.add(p);
      const out: Record<string, Conversation> = {};
      for (const p of peers) {
        const c = convos.get(p);
        if (c) out[p] = c;
      }
      return out;
    },

    async lookup(query) {
      const u = core.normTiktok(query);
      if (!u) return { matches: [], notes: ["Type their TikTok @username"] } satisfies LookupResult;
      const n = names.get(u);
      return n || convOf.has(u) ? { matches: [{ id: u, username: u, globalName: n?.name || u, avatar: null, avatarUrl: n?.avatar ?? "" }] } : { matches: [], notFound: true, notes: [`No TikTok chat with @${u} yet: Hub only answers chats that exist`] };
    },

    async user(uid) {
      const n = names.get(uid);
      return n ? { id: uid, username: uid, globalName: n.name || uid, avatar: null, avatarUrl: n.avatar } : null;
    },

    // The cached chat at once; it's read from TikTok behind (opening it there, which marks it read) when it wasn't read
    // lately, and what's new comes in as messages. No older pages: one read brings the last 60.
    async history(peer, before) {
      const cached = convos.get(peer) ?? { channelId: convOf.get(peer) ?? null, messages: [] };
      if (before || status !== "connected" || !core.TIKTOK_USER.test(peer)) return before ? { channelId: cached.channelId, messages: [] } : cached;
      if (Date.now() - (readAt.get(peer) ?? 0) > HISTORY_FRESH_MS) void readChat(peer).catch((e) => failed(e, "history"));
      return cached;
    },

    async send(peer, text, files): Promise<SendResult> {
      if (status !== "connected" || !session) return { ok: false, error: "TikTok isn’t connected" };
      if (files?.length) return { ok: false, error: "Pictures and files can't be sent to TikTok from here: send the text alone" };
      if (!text.trim()) return { ok: false, error: "Nothing to send" };
      let r: Record<string, unknown>;
      try {
        r = await engine.request("send", { user: peer, convId: convOf.get(peer) ?? null, name: names.get(peer)?.name ?? null, text }, 240_000);
      } catch (e) {
        const code = e instanceof TtError ? e.code : "error";
        if (code === "timeout" || code === "engine_stopped") return { ok: false, unsure: true, error: "TikTok didn't answer: it may have gone. Look at the chat before sending it again" };
        if (core.stateOfError(code) === "signed-out") failed(e, "send");
        return { ok: false, error: msg(e) };
      }
      ownLast.set(peer, text);
      readAt.set(peer, Date.now());
      if (r.dry === true) return { ok: false, error: "Not sent (dry run)" };
      const sent = r.message ? core.toMessages([r.message as core.TtMessage], { convId: convOf.get(peer) ?? null, me: me?.id ?? "me", peer })[0] : undefined;
      if (r.verified !== true || !sent) return { ok: false, unsure: true, error: "TikTok took it but didn't show it yet: look at the chat before sending it again" };
      const m: Message = { ...sent, fromMe: true, authorId: me?.id ?? "me", status: "sent" };
      if (tracked.has(peer)) {
        convos.set(peer, mergeMessages(convos.get(peer), [m], convOf.get(peer) ?? null, KEEP));
        saveCache();
      }
      return { ok: true, message: m };
    },

    // opening the chat (history) is what marks it read on TikTok; nothing more is done for it
    async markRead() {},

    /** A picture of a chtt:// URL: kept when its message was read (files/tiktok-<id>/). */
    async fetchAttachment(url) {
      const a = core.parseImageUrl(url);
      if (!a || a.connId !== id) throw new Error("Not this TikTok account's picture");
      const file = join(FILES, `${a.msgId}-${a.name}`);
      if (!(await stat(file).catch(() => null))) throw new Error("This picture wasn't kept: open the chat again to read it from TikTok");
      return file;
    },

    async stop() {
      stopped = true;
      stopPoll();
      if (saveTimer) {
        clearTimeout(saveTimer);
        writeCache();
      }
      await engine.stop().catch(() => {});
    },
  };
  return conn;
}
