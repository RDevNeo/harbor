// Hub's TikTok engine: TikTok direct messages through the logged-in tiktok.com website, headless, for one account.
// TikTok has no public DM API, so this drives https://www.tiktok.com/messages with Playwright in the user's own browser
// build (Helium by default), with a browser profile whose cookies were imported from the user's everyday browser
// (TikTok blocks signing in inside an automation browser). Ported from the tiktok-mcp tool (chats/tiktok-mcp), whose
// data folder it shares: the same profile, the same state.json (send pacing, learned @usernames), the same lock files.
//
// Hub runs it as a child process (conn/tiktok-engine.ts), with Hub's runtime as Bun: commands as JSON lines on stdin
// ({id, op, ...}), answers on stdout ({id, ok, result} or {id, ok: false, code, error}), its log on stderr. One command
// at a time. The browser opens when a command needs it and closes after IDLE_MS without one, which frees the profile
// for the tiktok tool. It never starts new chats, never prints a cookie, and sends only on a "send" command.
//
//   bun engine.mjs <data dir>        (default ~/.local/share/tiktok-mcp)
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

const home = os.homedir();
const DATA_DIR = process.argv[2] || process.env.HUB_TIKTOK_DIR || path.join(process.env.XDG_DATA_HOME || path.join(home, ".local", "share"), "tiktok-mcp");
const PROFILE_DIR = path.join(DATA_DIR, "profile");
const STATE_FILE = path.join(DATA_DIR, "state.json");
const STATE_LOCK = STATE_FILE + ".lock";
const DEBUG_DIR = path.join(DATA_DIR, "debug");
const MESSAGES_URL = "https://www.tiktok.com/messages";
const IDLE_MS = Math.max(5_000, Number(process.env.HUB_TIKTOK_IDLE_MS) || 60_000);
/** Reload the messages page after this long, else its own live updates keep it current. */
const REFRESH_AFTER_MS = 10 * 60_000;
/** Sends that only type and clear the box (tests and checks): nothing is sent. */
const DRY_SEND = process.env.HUB_TIKTOK_DRY_SEND === "1";
// The tiktok tool's limits (config.ts): never looser.
const LIMITS = { minIntervalMs: 10_000, perHour: 20, perDay: 100 };
const DAY = 24 * 3600_000;
const HOUR = 3600_000;
const SESSION_COOKIES = ["sessionid", "sessionid_ss", "sid_tt"];
const MAX_TEXT = 2000;

const log = (...a) => process.stderr.write(`${new Date().toISOString()} ${a.join(" ")}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pause = (min = 800, max = 2200) => sleep(min + Math.random() * (max - min));
const normUser = (s) => String(s ?? "").trim().replace(/^@+/, "").toLowerCase();
const normName = (s) => String(s ?? "").normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

class EngineError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// ---------- state.json (shared with the tiktok tool: same format, same lock) ----------

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  fs.mkdirSync(PROFILE_DIR, { recursive: true, mode: 0o700 });
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function loadState() {
  try {
    const s = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    return { ...s, sends: Array.isArray(s.sends) ? s.sends : [], contacts: s.contacts ?? {} };
  } catch {
    return { sends: [], contacts: {} };
  }
}

function updateState(fn) {
  ensureDirs();
  let got = false;
  for (let i = 0; i < 100 && !got; i++) {
    try {
      fs.closeSync(fs.openSync(STATE_LOCK, "wx"));
      got = true;
    } catch {
      try {
        if (Date.now() - fs.statSync(STATE_LOCK).mtimeMs > 10_000) fs.rmSync(STATE_LOCK, { force: true });
      } catch {
        // gone
      }
      sleepSync(30);
    }
  }
  if (!got) throw new EngineError("state_locked", "TikTok's pacing file stayed locked");
  try {
    const s = loadState();
    const out = fn(s);
    s.sends = s.sends.filter((t) => Date.now() - t < DAY);
    const tmp = `${STATE_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(s, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, STATE_FILE);
    return out;
  } finally {
    fs.rmSync(STATE_LOCK, { force: true });
  }
}

function paceInfo(sends, now = Date.now()) {
  const recent = sends.filter((t) => now - t < DAY).sort((a, b) => a - b);
  const hour = recent.filter((t) => now - t < HOUR);
  let next = 0;
  const last = recent.at(-1);
  if (last !== undefined) next = Math.max(next, last + LIMITS.minIntervalMs - now);
  if (hour.length >= LIMITS.perHour) next = Math.max(next, hour[hour.length - LIMITS.perHour] + HOUR - now);
  if (recent.length >= LIMITS.perDay) next = Math.max(next, recent[recent.length - LIMITS.perDay] + DAY - now);
  return { lastHour: hour.length, lastDay: recent.length, limits: LIMITS, nextAllowedInSeconds: Math.ceil(Math.max(0, next) / 1000) };
}

function reserveSend() {
  return updateState((s) => {
    const info = paceInfo(s.sends);
    if (info.nextAllowedInSeconds > 0) {
      const why = info.lastDay >= LIMITS.perDay ? `the limit of ${LIMITS.perDay} TikTok messages a day` : info.lastHour >= LIMITS.perHour ? `the limit of ${LIMITS.perHour} TikTok messages an hour` : `at least ${LIMITS.minIntervalMs / 1000} s between TikTok messages`;
      return { ok: false, message: `Not sent: ${why}. It can go in ${info.nextAllowedInSeconds} s.`, info };
    }
    const slot = Date.now();
    s.sends.push(slot);
    return { ok: true, slot };
  });
}

function releaseSend(slot) {
  updateState((s) => {
    const i = s.sends.indexOf(slot);
    if (i >= 0) s.sends.splice(i, 1);
  });
}

function rememberContact(username, nickname, convId) {
  const u = normUser(username);
  if (!u) return;
  updateState((s) => {
    s.contacts[u] = { nickname: String(nickname ?? "").trim(), seenAt: Date.now(), convId: convId ?? s.contacts[u]?.convId };
  });
}

const usernameForConv = (convId) => Object.entries(loadState().contacts).find(([, c]) => c.convId === convId)?.[0];

// ---------- the profile and the browser ----------

/** The profile's Chromium lock: who holds it ({pid}), or null when nobody does. */
function profileHolder() {
  try {
    const target = fs.readlinkSync(path.join(PROFILE_DIR, "SingletonLock"));
    const m = /^(.*)-(\d+)$/.exec(target);
    if (!m) return null;
    const pid = Number(m[2]);
    if (m[1] !== os.hostname()) return { pid, other: true };
    try {
      process.kill(pid, 0);
      return { pid };
    } catch {
      return null;
    }
  } catch {
    return null;
  }
}

function browserExecutable() {
  return [process.env.HUB_TIKTOK_BROWSER, process.env.TIKTOK_MCP_BROWSER, "/opt/helium-browser-bin/helium", "/usr/bin/helium", "/usr/bin/google-chrome-stable", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/brave"].find((c) => c && fs.existsSync(c));
}

function userAgentFor(exe) {
  try {
    const out = execFileSync(exe, ["--version"], { encoding: "utf8", timeout: 5000 });
    const major = /(?:Chromium|Chrome)\D*(\d+)\.\d+\.\d+\.\d+/.exec(out)?.[1] ?? /(\d+)\.\d+\.\d+\.\d+/.exec(out)?.[1];
    if (major) return `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
  } catch {
    // unknown
  }
  return undefined;
}

function systemTimezone() {
  if (process.env.TZ) return process.env.TZ;
  try {
    return /zoneinfo\/(.+)$/.exec(fs.readlinkSync("/etc/localtime"))?.[1];
  } catch {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  }
}

const BUSY = "TikTok's browser profile is in use by another program (the agents' tiktok tool frees it after 5 idle minutes). Hub tries again in a minute or two.";

let pw = null;
async function launchContext() {
  ensureDirs();
  const holder = profileHolder();
  if (holder && holder.pid !== ctxPid) throw new EngineError("profile_in_use", BUSY);
  const exe = browserExecutable();
  if (!exe) throw new EngineError("browser_missing", "No Chromium-family browser found (Helium, Chrome or Chromium) to open TikTok with.");
  pw ??= await import("playwright-core");
  try {
    return await pw.chromium.launchPersistentContext(PROFILE_DIR, {
      headless: true,
      executablePath: exe,
      viewport: { width: 1366, height: 900 },
      userAgent: userAgentFor(exe),
      locale: process.env.HUB_TIKTOK_LOCALE || "en-US",
      timezoneId: systemTimezone(),
      ignoreDefaultArgs: ["--enable-automation"],
      args: ["--disable-blink-features=AutomationControlled"],
    });
  } catch (e) {
    const msg = String(e?.message ?? e);
    if (/ProcessSingleton|SingletonLock|profile.*in use|already in use|user data directory is already/i.test(msg)) throw new EngineError("profile_in_use", BUSY);
    throw e;
  }
}

let ctx = null;
let ctxPid = 0;
let page = null;
let lastNavigation = 0;
let idleTimer = null;
let accountFromNetwork = null;

async function ensurePage() {
  if (ctx && page && !page.isClosed()) return page;
  if (!ctx) {
    ctx = await launchContext();
    ctxPid = ctx.browser()?.process?.()?.pid ?? 0;
    ctx.on("close", () => {
      ctx = null;
      page = null;
      ctxPid = 0;
    });
  }
  page = ctx.pages()[0] ?? (await ctx.newPage());
  page.on("response", async (res) => {
    if (!/\/passport\/web\/account\/info\//.test(res.url())) return;
    try {
      const d = (await res.json())?.data ?? {};
      if (d.username) accountFromNetwork = { username: d.username, nickname: d.screen_name };
    } catch {
      // not json
    }
  });
  lastNavigation = 0;
  return page;
}

async function closeBrowser() {
  const c = ctx;
  ctx = null;
  page = null;
  ctxPid = 0;
  if (c) await c.close().catch(() => {});
}

async function hasSessionCookie() {
  const cookies = await ctx.cookies("https://www.tiktok.com");
  return cookies.some((c) => SESSION_COOKIES.includes(c.name) && c.value && (c.expires === -1 || c.expires * 1000 > Date.now()));
}

async function dumpDebug(label) {
  try {
    fs.mkdirSync(DEBUG_DIR, { recursive: true, mode: 0o700 });
    const base = path.join(DEBUG_DIR, `${new Date().toISOString().replace(/[:.]/g, "-")}-hub-${label.replace(/[^a-z0-9_-]/gi, "_")}`);
    await page.screenshot({ path: `${base}.png`, timeout: 10_000 }).catch(() => {});
    fs.writeFileSync(`${base}.html`, await page.content().catch(() => ""), { mode: 0o600 });
    try {
      fs.chmodSync(`${base}.png`, 0o600);
    } catch {
      // no screenshot
    }
    const stems = [...new Set(fs.readdirSync(DEBUG_DIR).sort().map((f) => f.replace(/\.(png|html)$/, "")))];
    for (const stem of stems.slice(0, Math.max(0, stems.length - 20))) for (const ext of [".png", ".html"]) fs.rmSync(path.join(DEBUG_DIR, stem + ext), { force: true });
    return base;
  } catch {
    return undefined;
  }
}

// ---------- selectors (the tiktok tool's src/selectors.ts, verified on the live page 2026-12-03) ----------

const SEL = {
  chatListItem: ['[data-e2e="dm-new-conversation-item"]', '[data-e2e="chat-list-item"]', '[class*="DivItemWrapper"]'],
  chatItemNickname: ['[data-e2e="dm-new-conversation-nickname"]', '[data-e2e="chat-list-item-nickname"]', '[class*="PInfoNickname"]', '[class*="Nickname"]'],
  chatItemPreview: ['[data-e2e="chat-list-item-content"]', '[class*="SpanInfoExtract"]', '[class*="InfoExtract"]'],
  chatItemTime: ['[data-e2e="chat-list-item-time"]', '[class*="SpanInfoTime"]', '[class*="InfoTime"]', "time"],
  chatItemUnread: ['[data-e2e="chat-list-item-unread"]', '[class*="UnreadCount"]', '[class*="Unread"]', '[class*="RedDot"]', '[class*="RedPoint"]', '[class*="Badge"]'],
  headerUniqueId: ['[data-e2e="dm-new-chatbox"] [data-e2e="chat-uniqueid"]', '[data-e2e="chat-uniqueid"]', '[class*="DivChatHeader"] [class*="PUniqueId"]', '[class*="DivChatHeader"] a[href*="/@"]'],
  headerNickname: ['[data-e2e="dm-new-chat-nickname"]', '[class*="DivChatHeader"] [class*="PNickname"]', '[data-e2e="chat-nickname"]'],
  messageItem: ['[data-e2e="dm-new-chat-item"]', '[class*="DivChatItemWrapper"]', '[data-e2e="chat-item"]'],
  messageText: ['[data-e2e="dm-new-message-text"]', '[class*="PText"]', '[class*="DivTextContainer"]'],
  timeDivider: ['[data-e2e="dm-new-time-separator"]', '[class*="DivTimeContainer"]'],
  messageScroller: ['[data-e2e="dm-new-message-list"]', '[data-e2e="dm-new-chatbox"]', '[class*="DivChatMain"]'],
  input: ['[data-e2e="dm-new-input-editor"] [contenteditable="true"]', '[data-e2e="message-input-area"] [contenteditable="true"]', '[data-e2e="dm-new-chatbox"] [role="textbox"][contenteditable="true"]', '.public-DraftEditor-content[contenteditable="true"]'],
  captcha: ["#captcha-verify-container", "#captcha_container", '[class*="captcha_verify"]', "#tiktok-verify-ele", '[class*="captcha-verify"]'],
  loginGate: ['[data-e2e="login-modal"]', '[data-e2e="login-title"]', "#login-modal"],
};

// ---------- functions that run in the page (self-contained) ----------

function pageState(sel) {
  const visible = (list) => list.some((s) => Array.from(document.querySelectorAll(s)).some((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }));
  return { url: location.href, captcha: visible(sel.captcha), loginGate: visible(sel.loginGate), chatItems: sel.chatListItem.reduce((n, s) => n || document.querySelectorAll(s).length, 0) };
}

function pageListChats(sel) {
  const pickIn = (root, list) => { for (const s of list) { const el = root.querySelector(s); if (el) return el; } return null; };
  const clean = (s) => (s ?? "").replace(/\s+/g, " ").trim();
  let els = [];
  for (const s of sel.chatListItem) { const f = Array.from(document.querySelectorAll(s)); if (f.length) { els = f; break; } }
  els = els.filter((e) => !els.some((o) => o !== e && o.contains(e)));
  return els.map((el, i) => {
    el.setAttribute("data-hub-idx", String(i));
    const lines = (el.innerText || "").split("\n").map((s) => s.trim()).filter(Boolean);
    const nameEl = pickIn(el, sel.chatItemNickname);
    const prevEl = pickIn(el, sel.chatItemPreview);
    const timeEl = pickIn(el, sel.chatItemTime);
    const unreadEl = pickIn(el, sel.chatItemUnread);
    const link = el.querySelector('a[href*="/@"]');
    const username = link ? (/\/@([^/?#]+)/.exec(link.getAttribute("href") || "")?.[1] ?? null) : null;
    let unread = false;
    let unreadCount = null;
    if (unreadEl) {
      const r = unreadEl.getBoundingClientRect();
      unread = r.width > 0 && r.height > 0;
      const n = parseInt(clean(unreadEl.innerText), 10);
      if (unread && Number.isFinite(n)) unreadCount = n;
    }
    const avatar = el.querySelector("img")?.getAttribute("src") || "";
    return {
      index: i,
      name: clean(nameEl?.innerText) || lines[0] || "",
      username,
      preview: prevEl ? clean(prevEl.innerText) : lines.length > 2 ? lines[1] : "",
      time: timeEl ? clean(timeEl.innerText) : lines.length > 1 ? lines[lines.length - 1] : "",
      unread,
      unreadCount,
      convId: el.getAttribute("data-conv-id") || null,
      avatar: /^https:\/\//.test(avatar) ? avatar : "",
    };
  });
}

function pageHeader(sel) {
  const pick = (list) => { for (const s of list) { const el = document.querySelector(s); if (el) return el; } return null; };
  const u = pick(sel.headerUniqueId);
  let username = null;
  if (u) {
    const href = u.getAttribute("href") || u.querySelector("a")?.getAttribute("href") || u.closest("a")?.getAttribute("href") || "";
    username = /\/@([^/?#]+)/.exec(href)?.[1] ?? /@?([A-Za-z0-9._]+)/.exec((u.innerText || "").trim())?.[1] ?? null;
  }
  const n = pick(sel.headerNickname);
  const img = document.querySelector('[data-e2e="top-chat-avatar"] img')?.getAttribute("src") || "";
  return { username, nickname: (n?.innerText || "").replace(/\s+/g, " ").trim(), avatar: /^https:\/\//.test(img) ? img : "" };
}

function pageMessages(args) {
  const { sel, me, peer } = args;
  const pickIn = (root, list) => { for (const s of list) { const el = root.querySelector(s); if (el) return el; } return null; };
  const firstAll = (list) => { for (const s of list) { const f = Array.from(document.querySelectorAll(s)); if (f.length) return f; } return []; };
  const cls = (e) => (e && typeof e.className === "string" ? e.className : (e?.getAttribute?.("class") ?? ""));
  const isAvatar = (e) => !!e.closest('a[href*="/@"]') || /avatar/i.test(cls(e) + " " + cls(e.parentElement));
  const all0 = firstAll(sel.messageItem);
  const items = all0.filter((e) => !all0.some((o) => o !== e && o.contains(e)));
  const dividers = firstAll(sel.timeDivider).filter((d) => !items.some((it) => it.contains(d)));
  const all = [...items.map((e) => ({ e, d: false })), ...dividers.map((e) => ({ e, d: true }))].sort((a, b) => (a.e.compareDocumentPosition(b.e) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  const scroller = pickIn(document, sel.messageScroller) || items[0]?.parentElement || document.body;
  const cr = scroller.getBoundingClientRect();
  const mid = cr.left + cr.width / 2;
  let divider = null;
  const out = [];
  for (const { e, d } of all) {
    if (d) {
      divider = (e.innerText || "").replace(/\s+/g, " ").trim() || divider;
      continue;
    }
    const link = e.querySelector('a[href*="/@"]');
    const uname = link ? (/\/@([^/?#]+)/.exec(link.getAttribute("href") || "")?.[1]?.toLowerCase() ?? null) : null;
    let sender = "unknown";
    if (uname && me && uname === me) sender = "me";
    else if (uname && peer && uname === peer) sender = "them";
    else if (uname && me) sender = "them";
    else {
      let l = Infinity;
      let r = -Infinity;
      for (const el of Array.from(e.querySelectorAll("*"))) {
        if (isAvatar(el)) continue;
        const hasText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && (n.textContent || "").trim());
        if (!hasText && !/^(IMG|VIDEO|CANVAS|PICTURE)$/.test(el.tagName)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        l = Math.min(l, rect.left);
        r = Math.max(r, rect.right);
      }
      if (Number.isFinite(l)) sender = (l + r) / 2 > mid ? "me" : "them";
    }
    const idEl = e.querySelector('[id^="more-action-icon-msg-"]');
    // (a message just sent from this page shows as "more-action-icon-msg-undefined" until TikTok takes it: no id yet)
    const rawId = idEl ? idEl.id.slice("more-action-icon-msg-".length) : "";
    const id = /^\d+$/.test(rawId) ? rawId : null;
    const textEl = pickIn(e, sel.messageText);
    // A picture sent in the chat (from the phone's gallery too) is an image card, "DivImageVideoMessageContainer" (so
    // "Video" in its class says nothing), with the picture decrypted into a blob: URL (seen on the live page 2026-12-06).
    const imgCard = e.querySelector('[data-e2e="dm-new-image-card"], [data-e2e*="image-card"]');
    const cardImg = imgCard?.querySelector("img") || e.querySelector('img[alt="image message"]');
    const vlink = e.querySelector('a[href*="/video/"], a[href*="/photo/"]');
    const hasVideo = !!e.querySelector('video, [data-e2e*="video-card"]') || !!e.querySelector('a[href*="/video/"]') || (!cardImg && !!e.querySelector('[class*="Video"]'));
    const hasSticker = !!e.querySelector('[class*="Sticker"], [class*="sticker"]');
    const images = cardImg ? [cardImg] : Array.from(e.querySelectorAll("img")).filter((img) => !isAvatar(img) && img.getBoundingClientRect().width > 48);
    let text = textEl ? (textEl.innerText || "").trim() : "";
    if (!textEl && !hasVideo && !hasSticker && !images.length) text = (e.innerText || "").trim();
    const kind = hasVideo ? "video" : hasSticker ? "sticker" : images.length ? "image" : text ? "text" : "other";
    const img = images[0]?.getAttribute("src") || "";
    out.push({ id, sender, kind, text, divider, url: vlink ? new URL(vlink.getAttribute("href") || "", location.href).href : null, image: /^(https|blob):/.test(img) ? img : null });
  }
  return out;
}

// ---------- page logic ----------

async function gotoMessages() {
  const p = await ensurePage();
  if (!(await hasSessionCookie())) throw new EngineError("not_logged_in", "TikTok isn't signed in here: sign in to TikTok in your browser, then Import again");
  if (!p.url().startsWith(MESSAGES_URL) || Date.now() - lastNavigation > REFRESH_AFTER_MS) {
    await p.goto(MESSAGES_URL, { waitUntil: "domcontentloaded", timeout: 45_000 });
    lastNavigation = Date.now();
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const st = await p.evaluate(pageState, SEL).catch(() => null);
      if (st && (st.chatItems > 0 || st.captcha || /\/login/.test(st.url))) break;
      await sleep(700);
    }
    await pause(1200, 2500);
  }
  const st = await p.evaluate(pageState, SEL);
  if (/\/login/.test(st.url) || st.loginGate) throw new EngineError("not_logged_in", "TikTok signed this session out: sign in to TikTok in your browser, then Import again");
  if (st.captcha) {
    await dumpDebug("captcha");
    throw new EngineError("captcha", "TikTok is asking for a captcha: open tiktok.com/messages in your browser, solve it there, then Import again");
  }
  return p;
}

async function readAccount(p) {
  const fromPage = await p
    .evaluate(() => {
      const parse = (id) => { try { return JSON.parse(document.getElementById(id)?.textContent || "null"); } catch { return null; } };
      const u = parse("__UNIVERSAL_DATA_FOR_REHYDRATION__")?.__DEFAULT_SCOPE__?.["webapp.app-context"]?.user;
      if (u?.uniqueId) return { username: String(u.uniqueId), nickname: u.nickName ? String(u.nickName) : "", id: u.uid ? String(u.uid) : "" };
      const u2 = parse("SIGI_STATE")?.AppContext?.appContext?.user;
      if (u2?.uniqueId) return { username: String(u2.uniqueId), nickname: u2.nickName ? String(u2.nickName) : "", id: u2.uid ? String(u2.uid) : "" };
      return null;
    })
    .catch(() => null);
  const acct = fromPage ?? (accountFromNetwork?.username ? { username: accountFromNetwork.username, nickname: accountFromNetwork.nickname ?? "", id: "" } : null);
  if (acct) {
    updateState((s) => {
      s.account = { username: acct.username, nickname: acct.nickname || s.account?.nickname, checkedAt: Date.now() };
    });
    return acct;
  }
  const cached = loadState().account;
  return cached ? { username: cached.username, nickname: cached.nickname ?? "", id: "" } : null;
}

async function listChats(p, limit) {
  let items = await p.evaluate(pageListChats, SEL);
  for (let i = 0; i < 3 && items.length > 0 && items.length < limit; i++) {
    const before = items.length;
    const scrolled = await p.evaluate(() => {
      const all = document.querySelectorAll("[data-hub-idx]");
      let sc = all[all.length - 1]?.parentElement ?? null;
      while (sc && !(sc.scrollHeight > sc.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
      if (!sc) return false;
      sc.scrollBy({ top: sc.clientHeight * 0.8, behavior: "smooth" });
      return true;
    });
    if (!scrolled) break;
    await pause(1200, 2200);
    items = await p.evaluate(pageListChats, SEL);
    if (items.length <= before) break;
  }
  return items.slice(0, limit).map((c) => ({ ...c, username: c.username ? normUser(c.username) : (c.convId && usernameForConv(c.convId)) || null }));
}

async function header(p) {
  const h = await p.evaluate(pageHeader, SEL);
  return { username: h.username ? normUser(h.username) : null, nickname: h.nickname, avatar: h.avatar };
}

/** Opens an existing chat: by its conversation id, else by @username among the recent chats. Never starts one. */
async function openChat(p, want) {
  const user = normUser(want.user);
  const h0 = await header(p);
  if (user && h0.username === user) return { header: h0, convId: want.convId ?? null };
  const items = await listChats(p, 50);
  const byConv = want.convId ? items.find((c) => c.convId === want.convId) : undefined;
  const known = byConv ?? items.find((c) => c.username === user) ?? (want.name ? items.find((c) => normName(c.name) === normName(want.name)) : undefined);
  const tries = known ? [known] : items.filter((c) => !c.username).slice(0, 5);
  for (const c of tries) {
    await p.locator(`[data-hub-idx="${c.index}"]`).first().click({ timeout: 10_000 });
    const deadline = Date.now() + 10_000;
    let h = h0;
    while (Date.now() < deadline) {
      await sleep(500);
      h = await header(p);
      if (h.username && h.username !== h0.username) break;
    }
    await pause(1000, 2000);
    h = await header(p);
    if (h.username) rememberContact(h.username, h.nickname || c.name, c.convId);
    if (h.username === user || (!user && c === known)) return { header: h, convId: c.convId };
  }
  throw new EngineError("chat_not_found", `There's no TikTok chat with @${user} among the ${items.length} most recent: Hub only answers chats that exist (they write first, or you start it in TikTok)`);
}

async function readMessages(p, me, peer, limit) {
  const args = { sel: SEL, me: normUser(me) || null, peer: normUser(peer) || null };
  let msgs = await p.evaluate(pageMessages, args);
  for (let i = 0; i < 4 && msgs.length > 0 && msgs.length < limit; i++) {
    const before = msgs.length;
    await p.evaluate((sel) => {
      let first = null;
      for (const s of sel.messageItem) if ((first = document.querySelector(s))) break;
      let sc = first?.parentElement ?? null;
      while (sc && !(sc.scrollHeight > sc.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
      sc?.scrollBy({ top: -(sc.clientHeight * 0.8), behavior: "smooth" });
    }, SEL);
    await pause(1200, 2200);
    msgs = await p.evaluate(pageMessages, args);
    if (msgs.length <= before) break;
  }
  return msgs.slice(-limit);
}

/** The picture of an image message, read from the open chat: its blob: (TikTok decrypts it in the page), else what the
 *  page draws of it. Null when it isn't there (not loaded yet: a later read gets it). */
async function imageOf(p, id) {
  const got = await p
    .evaluate(
      async ({ sel, id, max }) => {
        const item = document.getElementById(`more-action-icon-msg-${id}`)?.closest(sel.messageItem.join(","));
        const find = () => item?.querySelector('[data-e2e="dm-new-image-card"] img, [data-e2e*="image-card"] img, img[alt="image message"]') ?? null;
        let img = find();
        if (!img) return null;
        img.scrollIntoView({ block: "center" });
        for (let i = 0; i < 20 && !(/^(blob|https):/.test(img.getAttribute("src") || "") && img.complete && img.naturalWidth > 0); i++) {
          await new Promise((r) => setTimeout(r, 200));
          img = find() ?? img;
        }
        const src = img.getAttribute("src") || "";
        if (!/^(blob|https):/.test(src)) return null;
        try {
          const r = await fetch(src);
          if (!r.ok) return { shot: true };
          const b = await r.blob();
          if (!b.size || b.size > max) return { shot: true };
          const data = await new Promise((ok, no) => {
            const fr = new FileReader();
            fr.onload = () => ok(String(fr.result));
            fr.onerror = () => no(fr.error);
            fr.readAsDataURL(b);
          });
          const m = /^data:([^;,]*);base64,(.*)$/.exec(data);
          return m ? { type: m[1] || "image/jpeg", base64: m[2] } : { shot: true };
        } catch {
          return { shot: true };
        }
      },
      { sel: SEL, id, max: 15 << 20 },
    )
    .catch(() => null);
  if (!got) return null;
  if (!got.shot) return { type: /^image\//.test(got.type) ? got.type : "image/jpeg", base64: got.base64 };
  try {
    const loc = p.locator(`[id="more-action-icon-msg-${id}"]`).locator(`xpath=ancestor::*[@data-e2e="dm-new-chat-item"][1]`).locator('[data-e2e="dm-new-image-card"] img, img[alt="image message"]').first();
    const buf = await loc.screenshot({ type: "jpeg", quality: 92, timeout: 10_000 });
    return { type: "image/jpeg", base64: buf.toString("base64") };
  } catch {
    return null;
  }
}

/** The pictures of a chat's image messages (at most `max`, not those in `have`): on each message as `imageData`. */
async function addImages(p, msgs, have, max = 12) {
  let n = 0;
  for (const m of msgs) {
    if (m.kind !== "image" || !m.id || have.has(m.id) || n >= max) continue;
    n++;
    const d = await imageOf(p, m.id);
    if (d) m.imageData = d;
    else log(`read: no picture for image message ${m.id}`);
  }
  return msgs;
}

async function findInput(p) {
  for (const s of SEL.input) {
    const loc = p.locator(s).first();
    if (await loc.isVisible().catch(() => false)) return loc;
  }
  return null;
}

async function clearBox(p) {
  await p.keyboard.press("ControlOrMeta+A");
  await p.keyboard.press("Backspace");
}

// ---------- browser cookies (import) ----------

const COOKIE_SOURCES = [
  { name: "Helium", dir: ".config/net.imput.helium/Default", apps: ["helium", "chromium", "Helium"] },
  { name: "Google Chrome", dir: ".config/google-chrome/Default", apps: ["chrome", "chromium"] },
  { name: "Chromium", dir: ".config/chromium/Default", apps: ["chromium"] },
  { name: "Brave", dir: ".config/BraveSoftware/Brave-Browser/Default", apps: ["brave", "chromium"] },
];

function keyringPassword(app) {
  try {
    const out = execFileSync("secret-tool", ["lookup", "application", app], { encoding: "buffer", timeout: 10_000, stdio: ["ignore", "pipe", "ignore"] });
    return out.length ? out : null;
  } catch {
    return null;
  }
}

const deriveKey = (password) => crypto.pbkdf2Sync(password, "saltysalt", 1, 16, "sha1");

function decrypt(enc, key, hostKey, dbVersion) {
  const buf = Buffer.from(enc);
  const prefix = buf.subarray(0, 3).toString();
  if (prefix !== "v10" && prefix !== "v11") return null;
  try {
    const d = crypto.createDecipheriv("aes-128-cbc", key, Buffer.alloc(16, " "));
    let plain = Buffer.concat([d.update(buf.subarray(3)), d.final()]);
    if (dbVersion >= 24) {
      const h = crypto.createHash("sha256").update(hostKey).digest();
      if (plain.length < 32 || !plain.subarray(0, 32).equals(h)) return null;
      plain = plain.subarray(32);
    }
    const s = plain.toString("utf8");
    return /^[\x20-\x7e]*$/.test(s) ? s : null;
  } catch {
    return null;
  }
}

/** The TikTok cookie rows of a browser profile, read from a private copy of its cookie database. */
async function tiktokRows(dir) {
  const { Database } = await import("bun:sqlite");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hub-tiktok-import-"));
  fs.chmodSync(tmp, 0o700);
  try {
    for (const f of ["Cookies", "Cookies-journal", "Cookies-wal"]) if (fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(dir, f), path.join(tmp, f));
    const db = new Database(path.join(tmp, "Cookies"), { readonly: true, safeIntegers: true });
    try {
      const dbVersion = Number(db.query("SELECT value FROM meta WHERE key='version'").get()?.value ?? 0);
      const rows = db.query("SELECT * FROM cookies WHERE host_key LIKE '%tiktok%'").all().filter((r) => /(^|\.)(tiktok\.com|tiktokv\.com)$/.test(String(r.host_key).replace(/^\./, "")));
      return { rows, dbVersion };
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Browsers on this PC that have a TikTok sign-in: name and whether it has a session (no values). */
async function sources() {
  const out = [];
  for (const s of COOKIE_SOURCES) {
    const dir = path.join(home, s.dir);
    if (!fs.existsSync(path.join(dir, "Cookies"))) continue;
    try {
      const { rows } = await tiktokRows(dir);
      out.push({ name: s.name, signedIn: rows.some((r) => SESSION_COOKIES.includes(r.name)) });
    } catch {
      out.push({ name: s.name, signedIn: false });
    }
  }
  return out;
}

async function importFrom(name) {
  const s = COOKIE_SOURCES.find((x) => x.name.toLowerCase() === String(name || "Helium").toLowerCase());
  if (!s) throw new EngineError("bad_input", `Unknown browser: ${name}`);
  const dir = path.join(home, s.dir);
  if (!fs.existsSync(path.join(dir, "Cookies"))) throw new EngineError("no_browser", `${s.name} isn't on this PC (no cookies found)`);
  const { rows, dbVersion } = await tiktokRows(dir);
  if (!rows.length) throw new EngineError("not_logged_in", `${s.name} has no TikTok sign-in: sign in to tiktok.com there first`);
  const enc = rows.filter((r) => r.encrypted_value?.length);
  const keys = [];
  for (const app of s.apps) {
    const pw = keyringPassword(app);
    if (pw) keys.push(deriveKey(pw));
  }
  keys.push(deriveKey("peanuts"));
  const key = keys.find((k) => enc.every((r) => decrypt(r.encrypted_value, k, r.host_key, dbVersion) !== null));
  if (enc.length && !key) throw new EngineError("keyring", `${s.name}'s cookies couldn't be read: unlock the desktop keyring and try again`);
  const now = Date.now() / 1000;
  const cookies = [];
  for (const r of rows) {
    const value = r.encrypted_value?.length ? decrypt(r.encrypted_value, key, r.host_key, dbVersion) : String(r.value);
    const exp = Number(r.expires_utc);
    const expires = Number(r.has_expires) && exp ? exp / 1e6 - 11644473600 : -1;
    if (value === null || (expires !== -1 && expires < now) || r.top_frame_site_key) continue;
    const ss = Number(r.samesite) === 0 ? "None" : Number(r.samesite) === 2 ? "Strict" : "Lax";
    cookies.push({ name: String(r.name), value, domain: String(r.host_key), path: String(r.path || "/"), expires, httpOnly: !!Number(r.is_httponly), secure: !!Number(r.is_secure) || ss === "None", sameSite: ss });
  }
  if (!cookies.some((c) => SESSION_COOKIES.includes(c.name))) throw new EngineError("not_logged_in", `${s.name} has no TikTok sign-in: sign in to tiktok.com there first`);
  await closeBrowser();
  await ensurePage();
  await ctx.clearCookies({ domain: /tiktok/ });
  await ctx.addCookies(cookies);
  updateState((st) => {
    delete st.userAgent;
  });
  log(`imported ${cookies.length} TikTok cookies from ${s.name}`);
  return { source: s.name, cookies: cookies.length };
}

// ---------- commands ----------

const OPS = {
  async inbox({ limit = 30 }) {
    const p = await gotoMessages();
    const account = await readAccount(p);
    const chats = await listChats(p, Math.min(50, Math.max(1, Number(limit) || 30)));
    return { account, chats };
  },
  async read({ user, convId, name, limit = 60, haveImages = [] }) {
    const p = await gotoMessages();
    const account = await readAccount(p);
    const { header: h, convId: conv } = await openChat(p, { user, convId, name });
    const messages = await readMessages(p, account?.username ?? null, h.username, Math.min(200, Math.max(1, Number(limit) || 60)));
    // the pictures Hub doesn't have yet (blob: URLs live only in this page, so they're read now)
    await addImages(p, messages, new Set(Array.isArray(haveImages) ? haveImages.map(String) : []));
    return { account, header: h, convId: conv, messages };
  },
  async send({ user, convId, name, text }) {
    const body = String(text ?? "");
    if (!squash(body)) throw new EngineError("bad_input", "Nothing to send");
    if (body.length > MAX_TEXT) throw new EngineError("bad_input", `A TikTok message here has at most ${MAX_TEXT} characters`);
    const p = await gotoMessages();
    const account = await readAccount(p);
    const { header: h } = await openChat(p, { user, convId, name });
    if (h.username !== normUser(user)) throw new EngineError("chat_not_found", `The chat open isn't @${normUser(user)}'s, so nothing was sent`);
    const r = reserveSend();
    if (!r.ok) throw new EngineError("paced", r.message);
    let committed = false;
    try {
      const input = await findInput(p);
      if (!input) {
        await dumpDebug("no-input");
        throw new EngineError("input_not_found", "This TikTok chat has no message box (it may not take messages)");
      }
      await input.click();
      await pause(400, 1000);
      if (squash(await input.innerText())) {
        await clearBox(p);
        await pause(300, 700);
      }
      const lines = body.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (i > 0) {
          await p.keyboard.press("Shift+Enter");
          await sleep(80 + Math.random() * 150);
        }
        if (body.length <= 200) for (const ch of lines[i]) {
          await p.keyboard.type(ch);
          await sleep(30 + Math.random() * 90);
        }
        else if (lines[i]) {
          await p.keyboard.insertText(lines[i]);
          await pause(300, 700);
        }
      }
      await pause(600, 1400);
      if (squash(await input.innerText()) !== squash(body)) {
        await clearBox(p);
        throw new EngineError("compose_mismatch", "TikTok's message box didn't hold the text as typed, so nothing was sent");
      }
      if (DRY_SEND) {
        await clearBox(p);
        releaseSend(r.slot);
        return { dry: true, verified: false, message: null };
      }
      committed = true;
      await p.keyboard.press("Enter");
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        await sleep(700);
        const msgs = await p.evaluate(pageMessages, { sel: SEL, me: normUser(account?.username) || null, peer: h.username }).catch(() => []);
        const last = msgs.filter((m) => m.sender === "me").at(-1);
        if (last && squash(last.text) === squash(body)) return { verified: true, message: last };
      }
      return { verified: false, message: null };
    } catch (e) {
      if (!committed) releaseSend(r.slot);
      throw e;
    }
  },
  async sources() {
    return { sources: await sources() };
  },
  async import({ from }) {
    const r = await importFrom(from);
    try {
      const p = await gotoMessages();
      return { ...r, account: await readAccount(p) };
    } catch (e) {
      return { ...r, account: null, error: e.message, code: e.code ?? "" };
    }
  },
  async pace() {
    return paceInfo(loadState().sends);
  },
  async close() {
    await closeBrowser();
    return {};
  },
};

let chain = Promise.resolve();
const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  let cmd;
  try {
    cmd = JSON.parse(line);
  } catch {
    return;
  }
  const { id, op } = cmd;
  if (op === "stop") {
    chain.finally(async () => {
      await closeBrowser();
      process.stdout.write(`${JSON.stringify({ id, ok: true, result: {} })}\n`);
      process.exit(0);
    });
    return;
  }
  chain = chain.then(async () => {
    clearTimeout(idleTimer);
    try {
      const f = OPS[op];
      if (!f) throw new EngineError("bad_input", `no such op: ${op}`);
      const result = await f(cmd);
      process.stdout.write(`${JSON.stringify({ id, ok: true, result })}\n`);
    } catch (e) {
      const code = e instanceof EngineError ? e.code : "error";
      if (!(e instanceof EngineError)) log(`${op} failed:`, String(e?.stack ?? e).split("\n").slice(0, 3).join(" | "));
      process.stdout.write(`${JSON.stringify({ id, ok: false, code, error: String(e?.message ?? e).split("\n")[0] })}\n`);
    } finally {
      idleTimer = setTimeout(() => void closeBrowser(), IDLE_MS);
    }
  });
});
lines.on("close", () => void closeBrowser().then(() => process.exit(0)));
process.on("SIGTERM", () => void closeBrowser().then(() => process.exit(0)));
