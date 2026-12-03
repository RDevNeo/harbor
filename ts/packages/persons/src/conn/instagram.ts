// Instagram direct messages for Persons: one account, its sign-in imported from the user's own browser (Helium first:
// the cookies of instagram.com, decrypted with the browser's key, never a password typed anywhere; a pasted
// `sessionid=…; ds_user_id=…` still works), talking to Instagram's app API the way the Android app does (as Collector's
// Instagram source does). Who someone is on Instagram is their @username (lowercase; an older contact's user id works
// too); the account itself is pinned by its user id.
//
// Gentle by design:
// - One call at a time, GAP_MS after the last one ended. A 429 pauses every call (2 min, doubling up to 30); a
//   checkpoint / challenge stops everything until the user opens Instagram in Helium and imports again (never retried).
// - Only the inbox list is read, every POLL_MS (plus a little), while the account is signed in and a section follows
//   someone on it. A thread is read when the person is opened (and for its older pages).
// - Sends only from the composer (or Collector's Send message through it), and only into a thread that exists where the
//   account itself has written before: Hub never starts a conversation on Instagram ("You haven't messaged @x on
//   Instagram yet"). Paced at 10 s apart, 20 an hour, 100 a day, kept in <persons>/instagram-pace.json.
// The session stays in <persons>/instagram-<id>.json (0600) and is never logged.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { browserCookies } from "@harbor/os";
import { writePrivate } from "@harbor/store";
import { mergeMessages } from "../model/conversation.ts";
import { INSTAGRAM_USER, normInstagram } from "../model/data.ts";
import type { ChannelUser, ConnState, ConnStatus, Conversation, LookupResult, Message, SendResult } from "../model/types.ts";
import * as core from "./instagram-core.ts";
import type { ConnContext, Connection } from "./types.ts";

export interface InstagramOptions {
  fetch?: typeof fetch;
  /** Least ms between two calls (tests: 0). */
  gapMs?: number;
  pollMs?: number;
  /** The first look after start (ms). */
  firstMs?: number;
  /** A browser's cookies for a site (tests: made up; else @harbor/os's import). */
  browserCookies?: (browser: string, host: RegExp) => Promise<{ name: string; value: string; domain?: string }[]>;
  now?: () => number;
}

const GAP_MS = 2500;
const POLL_MS = 90_000;
const FIRST_MS = 15_000;
const BACKOFF_MS = 120_000;
const BACKOFF_MAX_MS = 30 * 60_000;
const FEEDBACK_PAUSE_MS = 60 * 60_000;
/** Pages of a thread read at most to find a message the account wrote (20 each). */
const WROTE_PAGES = 3;
const KEEP = 500;
export const BROWSERS = ["Helium", "Google Chrome", "Chromium", "Brave"];
export const IMPORT_HINT = "Sign in to Instagram in your browser (Helium), then Import again";
export const CHALLENGE_NOTE = "Instagram wants a check (checkpoint/challenge): open Instagram in Helium and do it there, then Import again";
const SIGNED_OUT_NOTE = "Import your Instagram sign-in from your browser to connect";
const IG_HOST = /(^|\.)instagram\.com$/;

type Session = { cookie: string; account: string | null; userId: string; device: string; source: string; savedAt: number };
type Api = { status: number; body: unknown };
/** Who a handle is: their user id and the thread with them, when known. */
type Who = { pk: string; thread: string | null };

const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const isPk = (s: string): boolean => /^\d{1,25}$/.test(s);

/** The words for a send refused because the account never wrote to them. */
export const notMessaged = (who: string): string => `You haven't messaged ${who} on Instagram yet: Hub only answers conversations you started or replied to on Instagram`;

export function createInstagram(ctx: ConnContext, opts: InstagramOptions = {}): Connection {
  const { id } = ctx;
  const http = opts.fetch ?? fetch;
  const gap = opts.gapMs ?? GAP_MS;
  const pollEvery = opts.pollMs ?? POLL_MS;
  const now = opts.now ?? Date.now;
  const readCookies = opts.browserCookies ?? ((b: string, h: RegExp) => browserCookies.read(b, h));
  const log = (...a: unknown[]): void => ctx.log(`instagram[${id}]:`, ...a);
  const SESSION_FILE = join(ctx.dir, `instagram-${id}.json`);
  const CACHE_FILE = join(ctx.dir, `instagram-cache-${id}.json`);
  const PACE_FILE = join(ctx.dir, "instagram-pace.json");
  const FILES = join(ctx.dir, "files", `instagram-${id}`);

  let session: Session | null = null;
  let status: ConnStatus = "starting";
  let error: string | null = null;
  let me: ChannelUser | null = null;
  let stopped = false;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let lane: Promise<unknown> = Promise.resolve();
  let lastEnd = 0;
  let pausedUntil = 0;
  let backoff = BACKOFF_MS;
  /** Instagram asked for a check: nothing is asked of it until the sign-in is imported again. */
  let challenged = false;
  const tracked = new Set<string>();
  /** handle → their user id and thread; user id → handle. */
  const who = new Map<string, Who>();
  const handleOf = new Map<string, string>();
  /** A tracked peer (handle or user id) → its thread; thread → the cursor of its older page. */
  const threadOf = new Map<string, string>();
  const cursors = new Map<string, { cursor: string | null; hasOlder: boolean }>();
  /** Threads the account wrote in itself (the only ones Hub sends in). */
  const wrote = new Set<string>();
  const convos = new Map<string, Conversation>();
  /** The newest item seen per peer (looks emit only what changed). */
  const newest = new Map<string, string>();

  try {
    const c = obj(JSON.parse(readFileSync(CACHE_FILE, "utf8")));
    for (const [k, v] of Object.entries(obj(c.conversations))) {
      const conv = obj(v);
      if (Array.isArray(conv.messages)) convos.set(k, { channelId: str(conv.channelId) || null, messages: (conv.messages as Message[]).slice(-KEEP) });
      if (str(conv.channelId)) threadOf.set(k, str(conv.channelId));
    }
    for (const t of Array.isArray(c.wrote) ? c.wrote : []) if (typeof t === "string") wrote.add(t);
    for (const [h, w] of Object.entries(obj(c.who))) {
      const x = obj(w);
      if (isPk(str(x.pk))) {
        who.set(h, { pk: str(x.pk), thread: str(x.thread) || null });
        handleOf.set(str(x.pk), h);
      }
    }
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
      writePrivate(CACHE_FILE, JSON.stringify({ version: 2, conversations, wrote: [...wrote], who: Object.fromEntries(who) }));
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
      const cookie = str(s.cookie);
      const auth = core.igAuth(cookie);
      if (!auth) return null;
      return { cookie, account: str(s.account) || null, userId: auth.userId, device: str(s.device) || randomUUID(), source: str(s.source), savedAt: typeof s.savedAt === "number" ? s.savedAt : now() };
    } catch {
      return null;
    }
  }
  const saveSession = (s: Session): void => writePrivate(SESSION_FILE, JSON.stringify({ cookie: s.cookie, account: s.account, device: s.device, source: s.source, savedAt: s.savedAt }));

  // ---------- pacing (kept across restarts, per account) ----------

  function paceOf(): number[] {
    try {
      const all = obj(obj(JSON.parse(readFileSync(PACE_FILE, "utf8"))).sends);
      const list = all[session?.userId ?? ""];
      return Array.isArray(list) ? list.filter((t): t is number => typeof t === "number") : [];
    } catch {
      return [];
    }
  }
  function writePace(fn: (sends: number[]) => number[]): void {
    let all: Record<string, unknown> = {};
    try {
      all = obj(obj(JSON.parse(readFileSync(PACE_FILE, "utf8"))).sends);
    } catch {
      // none yet
    }
    const t = now();
    const key = session?.userId ?? "";
    all[key] = fn(paceOf()).filter((x) => t - x < 24 * 3_600_000);
    writePrivate(PACE_FILE, JSON.stringify({ version: 1, sends: all }));
  }

  // ---------- the app API, one call at a time ----------

  /** One app-API call after the one before it ended (and a gap); a 429 pauses them all, a challenge stops them all. */
  function api(path: string, form?: Record<string, string>, s: Session | null = session): Promise<Api> {
    const run = async (): Promise<Api> => {
      if (!s) throw new Error("Instagram isn't signed in");
      if (challenged && s === session) throw new Error(CHALLENGE_NOTE);
      if (now() < pausedUntil) throw new Error(`Instagram asked to slow down: Hub waits ${Math.ceil((pausedUntil - now()) / 60_000)} min before asking again`);
      const wait = lastEnd + gap - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      try {
        const r = await http(core.IG_API + path, {
          method: form ? "POST" : "GET",
          headers: core.igHeaders(s.cookie, s.device, form ? { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" } : {}),
          ...(form ? { body: new URLSearchParams(form).toString() } : {}),
          redirect: "manual",
          signal: AbortSignal.timeout(20_000),
        });
        const text = await r.text();
        let body: unknown = null;
        try {
          body = JSON.parse(text);
        } catch {
          body = null;
        }
        if (r.status === 429) {
          pausedUntil = now() + backoff;
          log("429: waiting", Math.round(backoff / 60_000), "min");
          backoff = Math.min(BACKOFF_MAX_MS, backoff * 2);
        } else if (r.status < 400) backoff = BACKOFF_MS;
        const ch = core.challengeOf(r.status, body);
        if (ch === "challenge" && s === session) {
          log("Instagram asked for a check: stopped until Import again");
          challenged = true;
          stopPoll();
          setStatus("signed-out", CHALLENGE_NOTE);
        } else if (ch === "feedback") {
          pausedUntil = now() + FEEDBACK_PAUSE_MS;
          log("Instagram blocked an action (feedback): waiting an hour");
          if (s === session) setStatus(status, "Instagram blocked an action for now: Hub waits an hour. Open Instagram in Helium to see why");
        } else if (s === session && core.signedOut(r.status, body)) {
          log("signed out by Instagram", r.status);
          stopPoll();
          setStatus("signed-out", `Instagram signed this session out. ${IMPORT_HINT}`);
        }
        return { status: r.status, body };
      } finally {
        lastEnd = Date.now();
      }
    };
    const p = lane.then(run, run);
    lane = p.catch(() => {});
    return p;
  }

  const okBody = (r: Api): Record<string, unknown> | null => (r.status === 200 && obj(r.body).status !== "fail" ? obj(r.body) : null);

  /** The tracked peer a thread is (their handle, else their user id), or null when Persons follows nobody there. */
  const peerOfThread = (t: core.IgThread): string | null => (tracked.has(t.username) ? t.username : tracked.has(t.peer) ? t.peer : null);

  function learn(t: core.IgThread): void {
    if (t.username) {
      who.set(t.username, { pk: t.peer, thread: t.id });
      handleOf.set(t.peer, t.username);
    }
    if (t.wrote) wrote.add(t.id);
    if (!cursors.has(t.id)) cursors.set(t.id, { cursor: t.oldestCursor, hasOlder: t.hasOlder });
  }

  function absorb(t: core.IgThread, emit: boolean): void {
    learn(t);
    const peer = peerOfThread(t);
    if (!peer) return;
    threadOf.set(peer, t.id);
    const msgs = core.withTicks(t.messages, t.peerSeenAt);
    convos.set(peer, mergeMessages(convos.get(peer), msgs, t.id, KEEP));
    const top = convos.get(peer)?.messages.at(-1);
    const mark = top ? `${top.id}:${top.status ?? ""}` : "";
    const changed = !!top && newest.get(peer) !== mark;
    if (top) newest.set(peer, mark);
    if (emit && changed && msgs.length) ctx.emit({ type: "messages", peerId: peer, messages: msgs });
    saveCache();
  }

  /** One look at the inbox list (its newest items per thread come with it). Nobody followed: nothing is asked. */
  async function look(): Promise<void> {
    if (stopped || status !== "connected" || !session || !tracked.size) return;
    try {
      const r = await api("/direct_v2/inbox/?visual_message_return_type=unseen&thread_message_limit=10&persistentBadging=true&limit=20");
      const b = okBody(r);
      if (b) {
        for (const t of core.igInbox(b, session.userId).threads) absorb(t, true);
        if (error && status === "connected") setStatus("connected");
      } else if (status === "connected") log("inbox read refused", r.status);
    } catch (e) {
      log("inbox read failed", msg(e));
    }
  }
  function stopPoll(): void {
    clearTimeout(pollTimer);
    pollTimer = undefined;
  }
  function schedule(ms = pollEvery + Math.random() * Math.min(30_000, pollEvery / 3)): void {
    stopPoll();
    if (stopped || status !== "connected") return;
    pollTimer = setTimeout(() => void look().finally(() => schedule()), ms);
  }

  /** Who a peer is: a user id as given; a handle from the inbox, else asked (usernameinfo). Null: no such account. */
  async function pkOf(peer: string): Promise<string | null> {
    if (isPk(peer)) return peer;
    const known = who.get(peer);
    if (known) return known.pk;
    const r = await api(`/users/${encodeURIComponent(peer)}/usernameinfo/`);
    const u = core.igUser(obj(okBody(r)).user);
    if (!u) return null;
    who.set(peer, { pk: u.id, thread: null });
    handleOf.set(u.id, peer);
    return u.id;
  }

  /** The thread with a peer that exists already: from the inbox, else looked up (read only: nothing is created). */
  async function threadWith(peer: string): Promise<string | null> {
    const known = threadOf.get(peer) ?? who.get(peer)?.thread ?? (isPk(peer) ? who.get(handleOf.get(peer) ?? "")?.thread : null);
    if (known) return known;
    const pk = await pkOf(peer);
    if (!pk) return null;
    const r = await api(`/direct_v2/threads/get_by_participants/?recipient_users=${encodeURIComponent(JSON.stringify([Number(pk)]))}&limit=20`);
    const t = core.igThread(obj(okBody(r)).thread, session?.userId ?? "");
    if (!t) return null;
    absorb(t, false);
    threadOf.set(peer, t.id);
    return t.id;
  }

  /** Whether the account wrote in that thread itself: known, else read back a few pages to find it. */
  async function wroteInThread(thread: string): Promise<boolean> {
    if (wrote.has(thread)) return true;
    let cursor: string | null = null;
    for (let page = 0; page < WROTE_PAGES; page++) {
      const q = cursor ? `&cursor=${encodeURIComponent(cursor)}&direction=older` : "";
      const r = await api(`/direct_v2/threads/${encodeURIComponent(thread)}/?visual_message_return_type=unseen&limit=20${q}`);
      const raw = obj(obj(okBody(r)).thread);
      if (!Object.keys(raw).length) return false;
      if (core.wroteIn(raw.items, session?.userId ?? "")) {
        wrote.add(thread);
        saveCache();
        return true;
      }
      cursor = str(raw.oldest_cursor) || null;
      if (raw.has_older !== true || !cursor) return false;
    }
    return false;
  }

  /** Who the session is, asked of Instagram; connected only when it says. `keep`: the session file is written before the
   *  state says connected (whoever hears it may move the file: an added sign-in that brings an account back). */
  async function signIn(s: Session, keep = false): Promise<ConnState> {
    setStatus("connecting");
    let r: Api;
    try {
      r = await api("/accounts/current_user/?edit=true", undefined, s);
    } catch (e) {
      setStatus(session ? "connected" : "signed-out", `Couldn't reach Instagram: ${msg(e)}`);
      return state();
    }
    const u = core.igUser(obj(okBody(r)).user);
    if (!u) {
      const ch = core.challengeOf(r.status, r.body);
      setStatus("signed-out", ch === "challenge" ? CHALLENGE_NOTE : core.signedOut(r.status, r.body) ? `Instagram didn't accept that sign-in (signed out or expired). ${IMPORT_HINT}` : `Instagram refused the sign-in (HTTP ${r.status})`);
      return state();
    }
    session = { ...s, account: u.username, userId: u.id };
    if (keep) saveSession(session);
    challenged = false;
    pausedUntil = 0;
    me = { ...u, globalName: u.globalName || u.username };
    setStatus("connected");
    schedule(Math.min(opts.firstMs ?? FIRST_MS, 1000));
    return state();
  }

  /** The browser's Instagram sign-in as a session (Helium by default). Throws why not. */
  async function fromBrowser(name: string): Promise<string> {
    let cookies: { name: string; value: string; domain?: string }[];
    try {
      cookies = await readCookies(name, IG_HOST);
    } catch (e) {
      throw new Error(msg(e));
    }
    const cookie = core.cookieFrom(cookies);
    if (!cookie) throw new Error(`${name} has no Instagram sign-in: sign in to instagram.com there first`);
    return cookie;
  }

  const conn: Connection = {
    id: ctx.id,
    kind: ctx.kind,
    section: ctx.section,
    ...(ctx.also ? { also: ctx.also } : {}),
    state,

    async start() {
      const s = loadSession();
      if (!s) {
        setStatus("signed-out", SIGNED_OUT_NOTE);
        return;
      }
      session = s;
      me = s.account ? { id: s.userId, username: s.account, globalName: s.account, avatar: null, avatarUrl: "" } : null;
      await signIn(s);
    },

    async connect() {
      if (!session) {
        setStatus("signed-out", SIGNED_OUT_NOTE);
        return state();
      }
      return signIn(session);
    },

    /** The sign-in of a browser on this PC ("" or a browser's name: "Helium", "Google Chrome", "Chromium", "Brave"), or a
     *  pasted `sessionid=…; ds_user_id=…`; checked with Instagram (who it is), kept only when it works. */
    async setSession(raw) {
      const typed = raw.trim();
      const browser = !typed ? "Helium" : BROWSERS.find((b) => b.toLowerCase() === typed.toLowerCase()) ?? null;
      let cookie: string;
      if (browser) cookie = await fromBrowser(browser);
      else {
        const pasted = core.normCookie(typed);
        if (!pasted || !core.igAuth(pasted)) throw new Error("That has no session: paste sessionid=…; ds_user_id=… from instagram.com's cookies, or import it from your browser");
        cookie = pasted;
      }
      const auth = core.igAuth(cookie)!;
      const before = session;
      const next: Session = { cookie, account: null, userId: auth.userId, device: before?.device ?? randomUUID(), source: browser ?? "pasted", savedAt: now() };
      // the account Hub pinned stays the one: another account in the browser is refused (it's its own card)
      if (before?.userId && auth.userId !== before.userId) throw new Error(`${browser ?? "That session"} is signed in to another Instagram account: sign in to ${before.account ? `@${before.account}` : "the same one"} there, or add the other one as its own account`);
      challenged = false;
      const st = await signIn(next, true);
      if (st.status !== "connected") {
        if (before) session = before;
        throw new Error(st.error ?? "Instagram didn't accept that sign-in");
      }
      log("signed in from", next.source);
      return st;
    },

    // Hub only forgets it: the session is the browser's own (signing out at Instagram would sign Helium out as well)
    signOut() {
      return this.disconnect();
    },
    async disconnect() {
      stopPoll();
      session = null;
      me = null;
      challenged = false;
      try {
        rmSync(SESSION_FILE, { force: true });
      } catch {
        // gone already
      }
      setStatus("signed-out", SIGNED_OUT_NOTE);
      return state();
    },

    session() {
      return status === "connected" && session ? { cookie: session.cookie, account: session.account ?? "" } : null;
    },

    async track(peers) {
      const had = tracked.size;
      tracked.clear();
      for (const p of peers) tracked.add(p);
      const out: Record<string, Conversation> = {};
      for (const p of peers) {
        const c = convos.get(p);
        if (c) out[p] = c;
      }
      if (status === "connected" && !had && tracked.size) schedule(opts.firstMs ?? FIRST_MS);
      return out;
    },

    async lookup(query) {
      if (status !== "connected") return { matches: [], notes: ["Instagram isn’t connected"] } satisfies LookupResult;
      const name = normInstagram(query) || query.trim().replace(/^@+/, "");
      if (!name) return { matches: [] };
      const r = await api(`/users/${encodeURIComponent(name)}/usernameinfo/`);
      const u = core.igUser(obj(okBody(r)).user);
      return u ? { matches: [u] } : { matches: [], notFound: true };
    },

    async user(uid) {
      if (status !== "connected") return null;
      const r = await api(INSTAGRAM_USER.test(uid) ? `/users/${encodeURIComponent(uid)}/usernameinfo/` : `/users/${encodeURIComponent(uid)}/info/`);
      return core.igUser(obj(okBody(r)).user);
    },

    async history(peer, before) {
      if (status !== "connected") return convos.get(peer) ?? { channelId: null, messages: [] };
      let tid: string | null;
      try {
        tid = await threadWith(peer);
      } catch (e) {
        log("history failed", msg(e));
        return before ? { channelId: threadOf.get(peer) ?? null, messages: [] } : convos.get(peer) ?? { channelId: null, messages: [] };
      }
      if (!tid) return { channelId: null, messages: [] };
      const cur = cursors.get(tid);
      if (before && cur && !cur.hasOlder) return { channelId: tid, messages: [] };
      const q = before && cur?.cursor ? `&cursor=${encodeURIComponent(cur.cursor)}&direction=older` : "";
      let r: Api;
      try {
        r = await api(`/direct_v2/threads/${encodeURIComponent(tid)}/?visual_message_return_type=unseen&limit=20${q}`);
      } catch (e) {
        log("history failed", msg(e));
        return before ? { channelId: tid, messages: [] } : convos.get(peer) ?? { channelId: tid, messages: [] };
      }
      const t = core.igThread(obj(okBody(r)).thread, session?.userId ?? "");
      if (!t) return { channelId: tid, messages: [] };
      learn(t);
      cursors.set(tid, { cursor: t.oldestCursor, hasOlder: t.hasOlder });
      const msgs = core.withTicks(t.messages, t.peerSeenAt);
      if (tracked.has(peer)) {
        convos.set(peer, mergeMessages(convos.get(peer), msgs, tid, KEEP));
        saveCache();
      }
      return { channelId: tid, messages: msgs };
    },

    // Only into a thread that exists where the account itself has written: the thread is found by reading (the inbox,
    // usernameinfo, get_by_participants), never made, and the send names the thread alone (no recipient list, which
    // would start one).
    async send(peer, text, files): Promise<SendResult> {
      if (status !== "connected" || !session) return { ok: false, error: error && challenged ? error : "Instagram isn’t connected" };
      if (files?.length) return { ok: false, error: "Pictures and files can't be sent to Instagram from here yet: send the text alone" };
      if (!text.trim()) return { ok: false, error: "Nothing to send" };
      const pace = core.paceInfo(paceOf(), now());
      if (pace.waitMs > 0) return { ok: false, error: `Not sent: ${pace.why}. It can go in ${Math.ceil(pace.waitMs / 1000)} s.` };
      const name = isPk(peer) ? (handleOf.get(peer) ? `@${handleOf.get(peer)}` : "them") : `@${peer}`;
      let tid: string | null;
      try {
        tid = await threadWith(peer);
        if (tid && !(await wroteInThread(tid))) tid = null;
      } catch (e) {
        return { ok: false, error: msg(e) };
      }
      if (!tid) return { ok: false, error: notMessaged(name) };
      const slot = now();
      writePace((s) => [...s, slot]);
      const token = randomUUID();
      const form: Record<string, string> = { action: "send_item", thread_ids: `[${tid}]`, client_context: token, mutation_token: token, offline_threading_id: token, _uuid: session.device, text };
      let r: Api;
      try {
        r = await api("/direct_v2/threads/broadcast/text/", form);
      } catch (e) {
        // it may have gone out before the answer was lost: never resent by itself
        return { ok: false, unsure: true, error: `Instagram didn't answer (${msg(e)}): it may have gone. Look at the chat before sending it again` };
      }
      const b = okBody(r);
      const p = obj(b?.payload);
      if (!b || !p.item_id) {
        if (r.status >= 400 || obj(r.body).status === "fail") writePace((s) => s.filter((t) => t !== slot));
        const why = core.challengeOf(r.status, r.body) === "challenge" ? CHALLENGE_NOTE : str(obj(r.body).message) || `Instagram didn't send it (HTTP ${r.status})`;
        return { ok: false, error: why };
      }
      const thread = str(p.thread_id) || tid;
      threadOf.set(peer, thread);
      wrote.add(thread);
      const m: Message = { id: String(p.item_id), channelId: thread, authorId: session.userId, fromMe: true, content: text, timestamp: core.itemTime(p.timestamp ?? now() * 1000), status: "sent" };
      if (tracked.has(peer)) convos.set(peer, mergeMessages(convos.get(peer), [m], thread, KEEP));
      saveCache();
      return { ok: true, message: m };
    },

    async markRead(peer) {
      const tid = threadOf.get(peer);
      const last = convos.get(peer)?.messages.filter((m) => !m.fromMe).at(-1);
      if (!tid || !last || !session || status !== "connected") return;
      await api(`/direct_v2/threads/${encodeURIComponent(tid)}/items/${encodeURIComponent(last.id)}/seen/`, { action: "mark_seen", thread_id: tid, _uuid: session.device });
    },

    async fetchAttachment(url, name) {
      const u = new URL(url);
      if (u.protocol !== "https:" || !/(^|\.)(cdninstagram\.com|fbcdn\.net|instagram\.com)$/.test(u.hostname)) throw new Error("Not an Instagram file");
      await mkdir(FILES, { recursive: true, mode: 0o700 });
      const safe = name.replace(/[^\w.-]+/g, "_").slice(-60) || "file";
      const file = join(FILES, `${createHash("sha256").update(u.pathname).digest("hex").slice(0, 16)}-${safe}`);
      if (!existsSync(file)) {
        const res = await http(url, { headers: { "User-Agent": core.IG_UA }, signal: AbortSignal.timeout(120_000) });
        if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
        const tmp = `${file}.${process.pid}.tmp`;
        await writeFile(tmp, new Uint8Array(await res.arrayBuffer()), { mode: 0o600 });
        await rename(tmp, file);
      }
      return file;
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
