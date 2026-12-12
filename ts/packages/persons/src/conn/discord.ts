// One Discord account, through Discord Host on the MacBook (packages/connections: host.ts, channel.ts, relay.ts). Hub
// itself never talks to Discord's API or gateway and holds no Discord login: there's no other way in, so when the
// MacBook is away, what's cached stays readable and a send says why it can't go. One connection per account, whatever
// number of sections use it: one listener and one poll, with Headquarters' reads and times (discord-inbox.ts). Files'
// bytes come from Discord's CDN (their links need no login).
import { existsSync, readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hostFailure, Paced, type HostClient, type HostState, type HostStatus } from "@harbor/connections";
import { matchDiscordUser } from "../model/data.ts";
import type { ChannelUser, ConnState, ConnStatus, Conversation, LookupResult, Message, OutgoingFile, PresenceStatus, SendResult } from "../model/types.ts";
import { DISCORD_TYPING_MS } from "../model/typing.ts";
import * as core from "./discord-core.ts";
import * as inbox from "./discord-inbox.ts";
import type { Connection, ConnContext } from "./types.ts";

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const STATUS: Record<HostState, ConnStatus> = { ready: "connected", offline: "connecting", loading: "connecting", login: "signed-out", captcha: "signed-out", wrong: "signed-out", down: "signed-out", setup: "signed-out" };

export interface DiscordOptions {
  /** Tests shorten these. */
  pollMs?: number;
  retryMs?: number;
}

/** What's said when nobody knows whether a message went. */
export const UNSURE = "This may have been sent: check Discord before sending it again.";

/** Why a delete didn't happen, in the user's words (Discord Host's page deletes only what it has loaded). */
export function deleteFailure(e: unknown): string {
  const f = hostFailure(e);
  if (/local message store/i.test(f.error)) return "Discord on the MacBook hasn't loaded that message: open this chat in Discord there, then delete it again.";
  return f.unsure ? `${f.error}. It may have been deleted: check the chat in Discord.`.replace(/\.\. /, ". ") : f.error;
}

export function createDiscord(ctx: ConnContext, opts: DiscordOptions = {}): Connection {
  const client: HostClient | null = ctx.discord?.client ?? null;
  const me: core.SlimUser | null = ctx.discord ? { id: ctx.discord.me.id, username: ctx.discord.me.username, globalName: ctx.discord.me.name, avatar: null } : null;
  const log = (...a: unknown[]): void => ctx.log(...a);
  const CACHE_FILE = join(ctx.dir, core.discordCacheFile(ctx.id));
  const pollMs = opts.pollMs ?? inbox.POLL_MS;
  const retryMs = opts.retryMs ?? inbox.LISTEN_RETRY_MS;

  let host: HostState | "starting" = client ? "starting" : "setup";
  let note = client ? "" : "This account's Discord isn't set up here";
  let started = false;
  let stopped = false;
  const stopping = new AbortController();
  let held: { release(): void } | null = null;
  const tracked = new Set<string>(); // discord ids of the people in Persons
  let trackedOnce = false;
  const awaited = new Set<string>(); // usernames (lowercase) of people whose id isn't known yet (waitFor)
  const users = new Map<string, core.SlimUser>(); // everyone this account's DMs and messages showed
  const acks = new Map<string, string>(); // dm channel id -> last message read
  const open = new Map<string, string>(); // the DMs in Discord's list, as last read: channel id -> person
  const avatarAt = new Map<string, number>();
  const marks = new Map<string, string>(); // each DM's last `recent` read
  const firstRead = new Set<string>(); // DMs read from the start this run (an empty one isn't read each poll)
  const convos = core.createConversations(1000);
  try {
    const j = JSON.parse(readFileSync(CACHE_FILE, "utf8")) as { conversations?: unknown; avatars?: Record<string, number> };
    convos.load(j.conversations);
    for (const [id, at] of Object.entries(j.avatars ?? {})) if (core.isSnowflake(id) && Number.isFinite(at)) avatarAt.set(id, at);
  } catch {
    // none yet
  }

  const timers = new Set<ReturnType<typeof setTimeout>>();
  const later = (ms: number, fn: () => void): ReturnType<typeof setTimeout> => {
    const t = setTimeout(() => {
      timers.delete(t);
      if (!stopped) fn();
    }, ms);
    timers.add(t);
    return t;
  };
  const cancel = (t: ReturnType<typeof setTimeout> | null): void => {
    if (t === null) return;
    clearTimeout(t);
    timers.delete(t);
  };

  // ---------- state ----------
  const ready = (): boolean => host === "ready";
  const state = (): ConnState => ({
    status: host === "starting" ? "starting" : STATUS[host],
    me: me && core.withAvatar(me, 64),
    gateway: ready() ? "up" : "down",
    error: note || null,
    ...(host === "starting" ? {} : { host }),
  });
  let lastSent = "";
  function setHost(s: HostStatus): void {
    host = s.state;
    note = s.note;
    const k = JSON.stringify(state());
    if (k === lastSent || stopped) return;
    lastSent = k;
    log("discord:", s.state);
    ctx.emit({ type: "state", state: state() });
  }
  const unwatch = client?.onStatus((s) => held && setHost(s));

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  async function writeCache(): Promise<void> {
    // (before Persons says who is tracked, nothing may be dropped)
    if (!trackedOnce) return;
    const keep: Record<string, core.StoredConversation> = {};
    for (const [peer, c] of Object.entries(convos.toJSON())) if (tracked.has(peer)) keep[peer] = { channelId: c.channelId, messages: c.messages.slice(-200) };
    try {
      const tmp = `${CACHE_FILE}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify({ version: 1, conversations: keep, avatars: Object.fromEntries(avatarAt) }), { mode: 0o600 });
      await rename(tmp, CACHE_FILE);
    } catch (e) {
      log("cache write failed", errMsg(e));
    }
  }
  function saveCache(): void {
    cancel(saveTimer);
    saveTimer = later(1500, () => {
      saveTimer = null;
      void writeCache();
    });
  }

  // ---------- people ----------
  const nameOf: core.NameOf = (kind, x) => {
    if (kind !== "user") return undefined;
    const u = x === me?.id ? me : users.get(x);
    return u?.globalName || u?.username || ctx.personName?.("discord", x);
  };
  /** A DM list or a message says who someone is, but not their picture: what's known of it stays. */
  function remember(u: core.SlimUser): void {
    if (!core.isSnowflake(u.id) || !u.username || u.id === me?.id) return;
    const prev = users.get(u.id);
    users.set(u.id, { ...u, avatar: u.avatar ?? prev?.avatar ?? null });
    if (awaited.has(u.username.toLowerCase()) && prev?.username !== u.username) ctx.emit({ type: "users", users: [core.withAvatar(u)] });
  }

  // ---------- reading ----------
  const hc = (): HostClient => {
    if (!client) throw new Error(note);
    return client;
  };
  const newestStored = (): Map<string, string> => {
    const out = new Map<string, string>();
    for (const peer of tracked) {
      const cid = convos.channelOf(peer);
      const last = convos.lastId(peer);
      if (cid && last) out.set(cid, last);
    }
    return out;
  };
  const messagesOf = (result: unknown): unknown[] => {
    const list = inbox.field(result, "messages");
    if (!Array.isArray(list)) throw new Error("Discord Host's history can't be read");
    return list.filter((m) => core.isSnowflake(inbox.field(m, "id")));
  };
  const readHistory = async (args: Record<string, unknown>): Promise<unknown[]> => messagesOf((await hc().read("discord_history", args)).result);

  async function listDms(limit = inbox.DMS_READ): Promise<inbox.ListedDm[]> {
    const dms = inbox.readDms((await hc().read("discord_dms", { limit })).result);
    open.clear();
    for (const dm of dms) {
      open.set(dm.channelId, dm.user.id);
      remember(dm.user);
      convos.setChannel(dm.user.id, dm.channelId);
    }
    return dms;
  }

  /** Their message newer than the last one read there is unread (as Discord shows it). */
  function flagUnread(m: Message): Message {
    if (m.fromMe) return m;
    const ack = acks.get(m.channelId);
    return ack && core.cmpId(m.id, ack) > 0 ? { ...m, unread: true } : m;
  }
  /** Read up to `mid` in that DM: the marks go. */
  function clearUnread(cid: string, mid: string): void {
    const peer = convos.peerOf(cid);
    const cleared = (peer === undefined ? [] : (convos.get(peer)?.messages ?? [])).filter((m) => m.unread && core.cmpId(m.id, mid) <= 0).map(({ unread: _u, ...m }): Message => m);
    if (peer !== undefined && cleared.length && convos.merge(peer, cleared)) {
      ctx.emit({ type: "messages", peerId: peer, messages: cleared });
      saveCache();
    }
  }

  /** Messages read from a person's DM, stored; the ones that are new or changed. */
  async function store(peer: string, cid: string, raw: unknown[]): Promise<Message[]> {
    if (!me || !raw.length) return [];
    for (const m of raw) {
      const a = inbox.field(m, "author");
      remember({ id: inbox.text(inbox.field(a, "id")), username: inbox.text(inbox.field(a, "username")), globalName: inbox.text(inbox.field(a, "name")) || null, avatar: null });
    }
    const conv = { channelId: cid, meId: me.id, nameOf };
    const kept = (id: string): Message | undefined => convos.get(peer)?.messages.find((m) => m.id === id);
    const batch = new Map(raw.map((m) => [inbox.text(inbox.field(m, "id")), inbox.toMessage(m, conv)]));
    // a reply to a message neither here nor just read: that message, a few per read
    const quoted = new Map<string, Message>();
    for (const id of inbox.answeredOutside(raw, cid, (x) => !!kept(x) || (convos.get(peer)?.messages ?? []).some((m) => m.reply?.id === x && m.reply.content !== undefined)).slice(0, inbox.QUOTE_READS)) {
      try {
        const answered = (await readHistory({ channelId: cid, around: id, select: inbox.SELECT })).find((m) => inbox.field(m, "id") === id);
        if (answered) quoted.set(id, inbox.toMessage(answered, conv));
      } catch (e) {
        log("a quoted message wasn't read:", errMsg(e));
        break;
      }
    }
    const next = raw.map((m) => {
      const id = inbox.text(inbox.field(m, "id"));
      const msg = batch.get(id)!;
      const to = inbox.repliesTo(m, cid);
      if (to) {
        const answered = batch.get(to) ?? kept(to) ?? quoted.get(to);
        if (answered) msg.reply = inbox.quoteOf(answered);
        else if (!kept(id)?.reply) msg.reply = { id: to };
      }
      return inbox.carryOver(kept(id), kept(id) ? msg : flagUnread(msg));
    });
    const changed = next.filter((m) => JSON.stringify(kept(m.id)) !== JSON.stringify(m));
    if (changed.length && convos.merge(peer, changed)) {
      ctx.emit({ type: "messages", peerId: peer, messages: changed });
      saveCache();
    }
    return next;
  }

  async function readDm(read: inbox.HistoryRead): Promise<void> {
    const { dm } = read;
    if (read.kind === "first") {
      if (firstRead.has(dm.channelId) && !dm.last) return;
      firstRead.add(dm.channelId);
    }
    let raw = await readHistory(inbox.historyArgs(read));
    if (read.kind === "recent") {
      if (inbox.leavesGap(raw.map((m) => inbox.text(inbox.field(m, "id"))), read.stored, inbox.RECENT_MESSAGES)) raw = [...(await readHistory(inbox.historyArgs({ kind: "since", dm, after: read.stored }))), ...raw];
      const mark = inbox.readMark(raw);
      if (marks.get(dm.channelId) === mark) return;
      marks.set(dm.channelId, mark);
    }
    await store(dm.user.id, dm.channelId, raw);
  }

  /** Pictures, a few per poll, only of people in Persons, rarely; Discord's first refusal ends them for a day. */
  async function readAvatars(dms: inbox.ListedDm[]): Promise<void> {
    const now = Date.now();
    for (const id of inbox.pickAvatars(dms.map((d) => d.user.id).filter((x) => tracked.has(x)), avatarAt, now)) {
      if (stopped || !ready()) return;
      try {
        await hc().pace.reserve("avatar");
      } catch {
        return; // enough for today
      }
      avatarAt.set(id, now);
      saveCache();
      const u = await profile(id);
      if (u) ctx.emit({ type: "users", users: [core.withAvatar(u)] });
    }
  }

  /** One profile (its place in the log already taken). Null: Discord knows nobody by that id. */
  async function profile(id: string): Promise<core.SlimUser | null> {
    try {
      const u = inbox.memberUser((await hc().read("discord_member", { userId: id })).result);
      if (!u || u.id !== id) throw new Error("Discord Host's profile can't be read");
      remember(u);
      return u;
    } catch (e) {
      if (errMsg(e) === `User not found: ${id}`) return null;
      // refused, whatever the reason: no profile is read for a day, asked for or not
      if (!hostFailure(e).state) for (const kind of ["profile", "avatar"] as const) hc().pace.refused(kind);
      throw e;
    }
  }

  async function poll(): Promise<void> {
    const dms = await listDms();
    const unread = inbox.readUnread((await hc().read("discord_unread", { countTop: 0 })).result);
    for (const dm of dms) {
      const u = unread.get(dm.channelId);
      const upTo = u ? u.read : dm.last;
      if (!upTo || !core.isSnowflake(upTo)) continue;
      const had = acks.get(dm.channelId);
      if (!had || core.cmpId(upTo, had) > 0) acks.set(dm.channelId, upTo);
      clearUnread(dm.channelId, upTo);
    }
    // the rules look at the whole list; only the DMs of people in Persons are read
    for (const read of inbox.pickDmsToRead(dms, newestStored(), unread)) {
      if (stopped || !ready()) return;
      if (tracked.has(read.dm.user.id)) await readDm(read);
    }
    await readAvatars(dms);
  }

  let ticking = false;
  let tickTimer: ReturnType<typeof setTimeout> | null = null;
  async function tick(now = false): Promise<void> {
    if (ticking || stopped || !client) return;
    ticking = true;
    cancel(tickTimer);
    try {
      held ??= client.hold();
      if (!held) setHost({ state: "loading", note: "Another Hub on this PC is using this account" });
      else if ((await client.status(now)).state === "ready" && trackedOnce) await poll();
    } catch (e) {
      log("poll failed:", errMsg(e));
    } finally {
      ticking = false;
      // (not ready: only its status is asked, a little sooner)
      tickTimer = later(ready() ? pollMs : Math.min(pollMs, 3 * retryMs), () => void tick());
    }
  }

  // The poll is the floor; the listener brings a DM's message as soon as it's there. It answers from the events Discord
  // already sends the MacBook's page: several can wait at once, and none reads, opens or marks anything.
  let heard = new Set<string>();
  let readingHeard = false;
  async function readHeard(): Promise<void> {
    if (readingHeard) return;
    readingHeard = true;
    try {
      while (heard.size && ready() && !stopped) {
        const channels = heard;
        heard = new Set();
        const known = newestStored();
        for (const dm of await listDms()) if (channels.has(dm.channelId) && tracked.has(dm.user.id)) await readDm(inbox.heardRead(dm, known));
      }
    } catch (e) {
      log("a message heard wasn't read (the poll will):", errMsg(e));
    } finally {
      readingHeard = false;
    }
  }
  const pause = (ms: number): Promise<void> => new Promise((r) => void later(ms, r));
  async function listen(): Promise<void> {
    while (!stopped) {
      if (!held || !ready() || !trackedOnce) {
        await pause(retryMs);
        continue;
      }
      try {
        const r = (await hc().read("discord_waitForMessage", { includeSelf: true, dmsOnly: true, maxMatches: 1, timeoutMs: inbox.LISTEN_MS }, { ms: inbox.LISTEN_MS + 90_000, signal: stopping.signal })).result;
        const got = inbox.field(r, "matches");
        for (const m of Array.isArray(got) ? got : []) {
          const cid = inbox.text(inbox.field(m, "channelId"));
          const who = open.get(cid) ?? convos.peerOf(cid);
          // (a DM of someone who isn't in Persons isn't read)
          if (cid && !inbox.text(inbox.field(m, "guildId")) && (who === undefined || tracked.has(who))) heard.add(cid);
        }
        if (heard.size) void readHeard();
      } catch (e) {
        if (stopped) return;
        log("listening failed:", errMsg(e));
        await pause(retryMs);
      }
    }
  }

  // Who's typing to the account in a DM: Discord's own TYPING_START / TYPING_STOP, which the MacBook's page already gets
  // (discord_waitForTyping, a wait beside the listener's; nothing is read, opened or marked). A Discord Host without
  // that tool yet is asked again every 10 minutes, quietly.
  async function listenTyping(): Promise<void> {
    while (!stopped) {
      if (!held || !ready() || !trackedOnce) {
        await pause(retryMs);
        continue;
      }
      try {
        const asked = Date.now();
        const r = (await hc().read("discord_waitForTyping", { dmsOnly: true, timeoutMs: inbox.LISTEN_MS }, { ms: inbox.LISTEN_MS + 90_000, signal: stopping.signal })).result;
        const seen = core.typingSeen(r, me?.id, Date.now(), DISCORD_TYPING_MS);
        for (const t of seen) if (tracked.has(t.peer)) ctx.emit({ type: "typing", peerId: t.peer, kind: "typing", until: t.until });
        // (an answer at once with nothing in it isn't asked again at once)
        if (!seen.length && Date.now() - asked < 1000) await pause(retryMs);
      } catch (e) {
        if (stopped) return;
        const missing = /no such tool|doesn't use that tool/i.test(errMsg(e));
        if (!missing) log("typing wait failed:", errMsg(e));
        await pause(missing ? 10 * 60_000 : retryMs);
      }
    }
  }

  // Who's online, idle, in do not disturb or offline: Discord's own presences, which the MacBook's page already gets
  // (READY for friends and DM recipients, PRESENCE_UPDATE after; discord_waitForPresence reads its store and waits on it,
  // nothing is asked of Discord). The wait is given what Persons has and answers with what differs. Not known (not a
  // friend and no presence the page got): no dot. A Discord Host without that tool yet is asked again every 10 minutes.
  const presence = new Map<string, PresenceStatus>(); // what Persons was told
  function forgetPresence(keep: (id: string) => boolean): void {
    const gone: Record<string, null> = {};
    for (const id of presence.keys()) if (!keep(id)) gone[id] = null;
    for (const id of Object.keys(gone)) presence.delete(id);
    if (Object.keys(gone).length) ctx.emit({ type: "presence", presence: gone });
  }
  async function listenPresence(): Promise<void> {
    while (!stopped) {
      if (!held || !ready() || !trackedOnce || !tracked.size) {
        // (a Discord that's gone says nothing true any more)
        forgetPresence(() => false);
        await pause(retryMs);
        continue;
      }
      forgetPresence((id) => tracked.has(id));
      try {
        const known = core.presenceKnown(tracked, presence, me?.id);
        const asked = Date.now();
        const r = (await hc().read("discord_waitForPresence", { known, timeoutMs: inbox.LISTEN_MS }, { ms: inbox.LISTEN_MS + 90_000, signal: stopping.signal })).result;
        const seen = core.presenceSeen(r, known);
        for (const [id, st] of Object.entries(seen)) {
          if (st) presence.set(id, st);
          else presence.delete(id);
        }
        if (Object.keys(seen).length) ctx.emit({ type: "presence", presence: seen });
        // (an answer at once with nothing in it isn't asked again at once)
        else if (Date.now() - asked < 1000) await pause(retryMs);
      } catch (e) {
        if (stopped) return;
        const missing = /no such tool|doesn't use that tool/i.test(errMsg(e));
        if (!missing) log("presence wait failed:", errMsg(e));
        await pause(missing ? 10 * 60_000 : retryMs);
      }
    }
  }

  // ---------- writing ----------
  /** The DM to write in, open in Discord; else opened (the user's own account only), never just to look. */
  async function channelFor(peer: string): Promise<string> {
    const inList = (): string | undefined => [...open].find(([, p]) => p === peer)?.[0];
    const cid = inList() ?? ((await listDms(100)), inList());
    if (cid) return cid;
    if (!hc().can("discord_dm_open")) throw new Error("There's no open DM with them on this account: open it once in Discord, then send.");
    const r = await hc().write("discord_dm_open", { userId: peer }, { pace: "dm" });
    const people = inbox.field(r, "recipients");
    const to = inbox.text(inbox.field(r, "channelId"));
    if (!core.isSnowflake(to) || !Array.isArray(people) || people.length !== 1 || inbox.field(people[0], "id") !== peer) throw new Error("Discord didn't open the DM, so nothing was sent.");
    convos.setChannel(peer, to);
    open.set(to, peer);
    return to;
  }

  // Links Discord signed run out: the message is read again for a new one, a few at a time (when its file is opened).
  const links: number[] = [];
  const linkReads = new Map<string, Promise<void>>();
  async function freshLink(url: string): Promise<string | null> {
    const path = url.split("?")[0]!;
    const find = (): { peer: string; m: Message; url: string } | null => {
      for (const peer of tracked)
        for (const m of convos.get(peer)?.messages ?? []) {
          const a = m.attachments?.find((x) => x.url.split("?")[0] === path);
          if (a) return { peer, m, url: a.url };
        }
      return null;
    };
    const at = find();
    if (!at || !ready()) return null;
    if (at.url !== url) return at.url;
    // one read brings the new links of the messages around it
    const running = linkReads.get(at.peer);
    if (running) await running;
    else {
      const now = Date.now();
      while (links.length && now - links[0]! > pollMs) links.shift();
      if (links.length >= inbox.LINK_READS) return null;
      links.push(now);
      const read = (async () => {
        if (links.length > 1) await pause(Math.max(0, links.at(-2)! + inbox.LINK_GAP_MS - Date.now()));
        await store(at.peer, at.m.channelId, await readHistory({ channelId: at.m.channelId, around: at.m.id, select: inbox.SELECT }));
      })();
      linkReads.set(at.peer, read);
      await read.catch((e) => log("links weren't read again:", errMsg(e))).finally(() => linkReads.delete(at.peer));
    }
    const now = find();
    return now && now.url !== url ? now.url : null;
  }

  const conn: Connection = {
    id: ctx.id,
    kind: ctx.kind,
    section: ctx.section,
    state,

    async start() {
      if (started || stopped) return;
      started = true;
      if (!client) return;
      void tick();
      void listen();
      void listenTyping();
      void listenPresence();
    },

    /** Looks at the MacBook again now. Signing in is done in Discord itself, there. */
    async connect() {
      await tick(true);
      return state();
    },
    async reconnect() {
      return conn.connect();
    },
    /** Hub signs nobody out of Discord: that's done in Discord itself. */
    async disconnect() {
      return state();
    },

    async track(peers) {
      tracked.clear();
      for (const x of peers) if (core.isSnowflake(x)) tracked.add(x);
      const first = !trackedOnce;
      trackedOnce = true;
      const out: Record<string, Conversation> = {};
      for (const x of tracked) {
        const c = convos.get(x);
        if (c) out[x] = { channelId: c.channelId || null, messages: c.messages.slice(-200) };
      }
      if (first && started) void tick();
      return out;
    },

    /** An id: one profile. A name: whom the account already knows (friends, DM contacts, members and authors of its
     *  servers), by Discord Host's discord_find_user, which sends nothing to Discord. */
    async lookup(query): Promise<LookupResult> {
      const q = query.trim();
      if (!q) return { matches: [] };
      if (core.isSnowflake(q)) {
        const u = await conn.user(q);
        return { matches: u ? [u] : [], notFound: !u };
      }
      const r = (await hc().read("discord_find_user", { query: q, limit: 10 })).result;
      const found = inbox.field(r, "matches");
      const matches = (Array.isArray(found) ? found : []).flatMap((m): ChannelUser[] => {
        const id = inbox.text(inbox.field(m, "id"));
        return core.isSnowflake(id) ? [core.withAvatar({ id, username: inbox.text(inbox.field(m, "username")), globalName: inbox.text(inbox.field(m, "globalName")) || null, avatar: users.get(id)?.avatar ?? null })] : [];
      });
      return { matches };
    },

    known(username) {
      const u = matchDiscordUser([...users.values()], username);
      return u ? core.withAvatar(u) : null;
    },

    waitFor(usernames) {
      awaited.clear();
      for (const u of usernames) awaited.add(u);
    },

    async user(id) {
      if (!core.isSnowflake(id)) throw new Error("Invalid id");
      await hc().pace.reserve("profile");
      const u = await profile(id);
      return u ? core.withAvatar(u) : null;
    },

    /** Older messages when asked; the newest come by the poll, so opening a chat reads only one never read. */
    async history(peer, before) {
      if (!core.isSnowflake(peer)) throw new Error("Invalid id");
      const cid = convos.channelOf(peer);
      const c = convos.get(peer);
      if (cid && before && ready()) await store(peer, cid, await readHistory({ channelId: cid, before, limit: inbox.FIRST_MESSAGES, select: inbox.SELECT }));
      else if (cid && !before && !c?.messages.length && ready() && !firstRead.has(cid)) {
        firstRead.add(cid);
        await store(peer, cid, await readHistory({ channelId: cid, limit: inbox.FIRST_MESSAGES, select: inbox.SELECT }));
      }
      const now = convos.get(peer);
      return { channelId: now?.channelId || null, messages: now?.messages ?? [] };
    },

    async send(peer, content, attachments?: OutgoingFile[], replyTo?: string): Promise<SendResult> {
      if (!core.isSnowflake(peer)) return { ok: false, error: "Invalid Discord id" };
      const text = content;
      let files: core.Upload[];
      try {
        files = core.checkUploads(attachments);
      } catch (e) {
        return { ok: false, error: errMsg(e) };
      }
      if (!text.trim() && !files.length) return { ok: false, error: "Empty message" };
      if (text.length > 2000) return { ok: false, error: "Discord messages are at most 2000 characters" };
      let cid = "";
      let after = 0;
      let made: unknown;
      const had = new Set<string>();
      try {
        cid = await channelFor(peer);
      } catch (e) {
        // (opening a DM sends no message, whatever became of it)
        return { ok: false, error: hostFailure(e).error };
      }
      try {
        for (const m of convos.get(peer)?.messages ?? []) had.add(m.id);
        after = Date.now();
        const r = await hc().write(
          "discord_send",
          { channelId: cid, ...(text ? { content: text } : {}), ...(replyTo && core.isSnowflake(replyTo) ? { replyToMessageId: replyTo } : {}) },
          { pace: files.length ? "upload" : "send", to: peer, ...(files.length ? { files: files.map((f) => ({ name: f.name, data: f.data })) } : {}) },
        );
        if (inbox.field(r, "ok") !== true) return { ok: false, error: UNSURE, unsure: true };
        made = inbox.sentByHost(r, cid);
      } catch (e) {
        const f = hostFailure(e);
        return f.unsure ? { ok: false, error: `${f.error}. ${UNSURE}`.replace(/\.\. /, ". "), unsure: true } : { ok: false, error: f.error };
      }
      // Discord Host says which message it made, as Discord confirmed it: no history to read for it
      if (made) {
        try {
          const [message] = await store(peer, cid, [made]);
          if (message) return { ok: true, message };
        } catch (e) {
          log("the sent message wasn't kept (it's read back):", errMsg(e));
        }
      }
      // one from before that (or that Discord didn't confirm in time) doesn't: the newest few are read for it
      let read: Message[];
      try {
        read = await store(peer, cid, await readHistory({ channelId: cid, limit: inbox.SENT_LOOKUP, select: inbox.SELECT }));
      } catch (e) {
        log("the sent message wasn't read (the poll will):", errMsg(e));
        return { ok: true };
      }
      const message = inbox.findSent(read, { text, files: files.length, after, had: (id) => had.has(id) });
      // taken by Discord's page, but not in the chat: Discord may have refused it there
      return message ? { ok: true, message } : { ok: false, error: `It isn't in the chat. ${UNSURE}`, unsure: true };
    },

    /** Deletes one of the account's own messages in the DM (Discord lets nobody delete another's there), on Discord
     *  Host's page, paced as a change; the MacBook checks first that the channel is the DM with them. */
    async deleteMessage(peer, messageId, mode) {
      if (!core.isSnowflake(peer) || !core.isSnowflake(messageId)) return { ok: false, error: "That isn't a Discord message" };
      const cid = convos.channelOf(peer);
      const m = convos.get(peer)?.messages.find((x) => x.id === messageId);
      if (!cid || !m) return { ok: false, error: "That message isn't in this chat any more" };
      if (mode !== "everyone" || !m.fromMe) return { ok: false, error: "Discord only lets you delete your own messages in a DM" };
      if (!client || !ready()) return { ok: false, error: note || "Discord isn't connected" };
      if (!client.can("discord_delete")) return { ok: false, error: "Hub doesn't delete messages on this account" };
      try {
        const r = await client.write("discord_delete", { channelId: cid, messageId }, { pace: "change", to: peer });
        if (inbox.field(r, "ok") !== true) return { ok: false, error: "Discord didn't say it was deleted: check the chat in Discord." };
      } catch (e) {
        return { ok: false, error: deleteFailure(e) };
      }
      if (convos.remove(cid, messageId)) saveCache();
      ctx.emit({ type: "delete", peerId: peer, messageId });
      return { ok: true };
    },

    /** Read here. Only the user's own account marks it read on Discord too. */
    async markRead(peer) {
      const cid = convos.channelOf(peer);
      const last = convos.lastId(peer);
      if (!cid || !last || acks.get(cid) === last) return { ok: true };
      acks.set(cid, last);
      clearUnread(cid, last);
      if (!client?.can("discord_ack") || !ready()) return { ok: true };
      try {
        await client.write("discord_ack", { channelId: cid, messageId: last }, { pace: "change" });
      } catch (e) {
        if (!(e instanceof Paced)) log("marking read failed:", errMsg(e));
      }
      return { ok: true };
    },

    /** Downloads an attachment from Discord's CDN into <persons dir>/files (once); returns the path. */
    async fetchAttachment(url, name) {
      if (!core.isAttachmentUrl(url)) throw new Error("Not a Discord attachment");
      const dir = join(ctx.dir, "files");
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const file = join(dir, core.attachmentFileName(url, name));
      if (existsSync(file)) return file;
      const get = (u: string): Promise<Response> => fetch(u, { redirect: "error", signal: AbortSignal.timeout(120_000) });
      let res = await get(url);
      if ([403, 404, 410].includes(res.status)) {
        await res.body?.cancel();
        const fresh = await freshLink(url);
        if (fresh && core.isAttachmentUrl(fresh)) res = await get(fresh);
      }
      if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, new Uint8Array(await res.arrayBuffer()), { mode: 0o600 });
      await rename(tmp, file);
      return file;
    },

    async stop() {
      if (stopped) return;
      stopped = true;
      stopping.abort();
      unwatch?.();
      const pendingSave = saveTimer !== null;
      for (const t of timers) clearTimeout(t);
      timers.clear();
      if (pendingSave) await writeCache();
      held?.release();
      held = null;
    },
  };
  return conn;
}
