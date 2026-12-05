// The program that talks to Discord Host, run on the PC Discord Host is on (Node's own modules only, started over SSH by
// channel.ts). It reads one JSON request a line on stdin and answers one a line on stdout; the source below is constant,
// and everything that varies comes on stdin. Each request reads the token from its file there, uses it for that one
// call to 127.0.0.1 and never says it. It refuses here too, whatever asks: a tool that isn't listed, a local path, an
// instance it wasn't given, or a page signed in to anyone but the expected user. Files to send are written in a private
// temporary folder and removed after their one call, on any error, and when the connection ends.

/** Tools that only read. */
export const READS = ["discord_dms", "discord_unread", "discord_history", "discord_search", "discord_user_messages", "discord_stats", "discord_pins", "discord_threads", "discord_find_user", "discord_member", "discord_resolveMessage", "discord_attachment", "discord_emoji", "discord_guilds", "discord_waitForMessage", "discord_waitForTyping", "discord_waitForPresence"] as const;
/** Tools that change something. */
export const WRITES = ["discord_send", "discord_edit", "discord_delete", "discord_react", "discord_ack", "discord_dm_open", "discord_organize", "discord_join", "discord_leave", "discord_mute_guild"] as const;
/** All another person's instance is used for: its own program shares the page, so nothing here opens a channel in it
 *  for good (dm_open) or marks anything read (ack). Each send there must say who it goes to, and so must each delete
 *  (Persons' Delete message: the account's own message, in the DM with that person). */
export const SHARED = ["discord_dms", "discord_unread", "discord_history", "discord_find_user", "discord_member", "discord_waitForMessage", "discord_waitForTyping", "discord_waitForPresence", "discord_send", "discord_delete"] as const;
/** Without a channelId these take whichever channel the page has open: never. */
export const NEED_CHANNEL = ["discord_history", "discord_search", "discord_stats", "discord_pins", "discord_threads", "discord_resolveMessage", "discord_attachment", "discord_send", "discord_edit", "discord_delete", "discord_react", "discord_ack"] as const;

const SOURCE = String.raw`
"use strict";
const http = require("http"), fs = require("fs"), os = require("os"), path = require("path");
const READS = __READS__, WRITES = __WRITES__, SHARED = __SHARED__, NEED_CHANNEL = __NEED_CHANNEL__, REFUSED = __REFUSED__;
const PREFIX = "hub-discord-";
const MAX_FILES = 10, MAX_BYTES = 10 * 1024 * 1024 + 1024;
let hosts = null;
const running = new Map();
const uploads = new Map();
const say = (o) => process.stdout.write(JSON.stringify(o) + "\n");
class Refused extends Error { constructor(m, code, sent) { super(m); this.code = code; this.sent = !!sent; } }

function hostOf(name) {
  const h = hosts && Object.prototype.hasOwnProperty.call(hosts, String(name)) ? hosts[name] : null;
  if (!h) throw new Refused("No such Discord instance.", "host");
  return h;
}
function tokenOf(h) {
  let t = "";
  try { t = fs.readFileSync(path.join(os.homedir(), h.tokenFile), "utf8").trim(); } catch (e) { /* said below */ }
  if (!t) throw new Refused("Discord Host has no token on that PC.", "down");
  return t;
}
/** One request to the instance. Errors never carry the token, a header or the body. */
function request(h, method, route, body, ms, job) {
  const token = tokenOf(h);
  return new Promise((resolve, reject) => {
    let done = false;
    const end = (f, v) => { if (!done) { done = true; clearTimeout(timer); if (job) job.abort = null; f(v); } };
    const text = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = { authorization: "Bearer " + token };
    if (text) { headers["content-type"] = "application/json"; headers["content-length"] = text.length; }
    const req = http.request({ host: "127.0.0.1", port: h.port, method: method, path: route, headers: headers, agent: false }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("error", () => end(reject, new Refused("Discord Host stopped answering.", "lost", true)));
      res.on("aborted", () => end(reject, new Refused("Discord Host stopped answering.", "lost", true)));
      res.on("end", () => {
        if (res.statusCode === 401) return end(reject, new Refused("Discord Host refused that PC's token.", "down"));
        let v = null;
        try { v = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch (e) { /* checked by who asked */ }
        if (!v || typeof v !== "object") return end(reject, new Refused("Discord Host gave no answer that can be read.", "lost", true));
        // whatever it says, the token stays here
        end(resolve, JSON.parse(JSON.stringify(v).split(token).join("[removed]")));
      });
    });
    req.on("error", (e) => end(reject, e && e.code === "ECONNREFUSED" ? new Refused("Discord Host isn't running on that PC.", "down") : new Refused("Discord Host stopped answering.", "lost", true)));
    const timer = setTimeout(() => { end(reject, new Refused("Discord Host didn't answer in time.", "timeout", true)); req.destroy(); }, ms);
    if (job) job.abort = () => { end(reject, new Refused("Stopped.", "stopped", true)); req.destroy(); };
    req.end(text || undefined);
  });
}
async function status(h) {
  let s;
  try { s = await request(h, "GET", "/status", undefined, 5000); } catch (e) { throw new Refused(e.message, e.code === "timeout" || e.code === "lost" ? "down" : e.code); }
  const u = s.user && typeof s.user === "object" ? { id: String(s.user.id || ""), username: String(s.user.username || ""), name: String(s.user.name || "") } : null;
  return { ready: s.ready === true, page: String(s.page || ""), captcha: s.captcha === true, user: u };
}
/** Who must be signed in is, and nothing there waits for a person; else why not, with nothing called. */
function check(h, s) {
  if (!h.user) throw new Refused("That Discord isn't signed in yet.", "login");
  if (s.user && (s.user.id !== h.user.id || s.user.username !== h.user.username)) throw new Refused("Discord on that PC is signed in to another account.", "wrong");
  if (s.captcha) throw new Refused("Discord wants a captcha.", "captcha");
  if (!s.ready || !s.user) throw new Refused(s.page === "login" ? "Discord is signed out on that PC." : "Discord is still loading on that PC.", s.page === "login" ? "login" : "loading");
}

function dropUpload(id) {
  const u = uploads.get(id);
  if (!u) return;
  uploads.delete(id);
  clearTimeout(u.timer);
  try { fs.rmSync(u.dir, { recursive: true, force: true }); } catch (e) { /* swept next time */ }
}
function put(m) {
  const id = String(m.upload || ""), index = m.index, name = String(m.name || "");
  if (!/^[a-z0-9]{8,40}$/.test(id) || !Number.isInteger(index) || index < 0 || index >= MAX_FILES) throw new Refused("That file can't be sent.", "file");
  if (!name || name.length > 150 || name[0] === "." || name !== path.basename(name) || /[\x00-\x1f\\]/.test(name)) throw new Refused("That file name can't be sent.", "file");
  try {
    let u = uploads.get(id);
    if (!u) {
      u = { dir: fs.mkdtempSync(path.join(os.tmpdir(), PREFIX + process.pid + "-")), files: [], bytes: 0, timer: setTimeout(() => dropUpload(id), 15 * 60000) };
      uploads.set(id, u);
    }
    const bytes = Buffer.from(String(m.data || ""), "base64");
    u.bytes += bytes.length;
    if (u.bytes > MAX_BYTES) throw new Refused("The files are too big.", "file");
    let f = u.files[index];
    if (!f) {
      if (index !== u.files.length) throw new Refused("That file can't be sent.", "file");
      const folder = path.join(u.dir, String(index));
      fs.mkdirSync(folder, { mode: 0o700 });
      f = { path: path.join(folder, name), name: name };
      fs.writeFileSync(f.path, bytes, { mode: 0o600, flag: "wx" });
      u.files.push(f);
    } else {
      if (f.name !== name || index !== u.files.length - 1) throw new Refused("That file can't be sent.", "file");
      fs.appendFileSync(f.path, bytes);
    }
  } catch (e) {
    dropUpload(id);
    throw e instanceof Refused ? e : new Refused("The file couldn't be written on that PC.", "file");
  }
  return {};
}

/** The channel is the one-to-one DM with that person, by Discord's own list (nothing is asked of Discord, opened or read). */
async function checkRecipient(h, channelId, to, job, done) {
  let r;
  try { r = await request(h, "POST", "/call", { name: "discord_dms", args: { limit: 100 } }, 30000, job); } catch (e) { throw new Refused(e.message, e.code); }
  const list = r.ok === true && r.result && Array.isArray(r.result.dms) ? r.result.dms : [];
  const dm = list.find((d) => d && d.channelId === channelId);
  const who = dm && dm.kind === "dm" && Array.isArray(dm.recipients) && dm.recipients.length === 1 && dm.recipients[0] ? String(dm.recipients[0].id) : "";
  if (who !== to) throw new Refused("That chat isn't a direct one with them, so nothing was " + (done || "sent") + ".", "recipient");
}

async function call(m, job) {
  const h = hostOf(m.host), tool = String(m.tool || "");
  if (!READS.includes(tool) && !WRITES.includes(tool)) throw new Refused("Hub doesn't use that tool.", "tool");
  if (h.shared && !SHARED.includes(tool)) throw new Refused("Hub doesn't use that tool on this account.", "tool");
  const a = m.args && typeof m.args === "object" && !Array.isArray(m.args) ? Object.assign({}, m.args) : {};
  for (const k of Object.keys(a)) if (k === "files" || k === "savePath" || k === "typing" || k === "typingMs" || k[0] === "_") throw new Refused("Hub doesn't send that.", "args");
  if (NEED_CHANNEL.includes(tool) && !/^\d{15,21}$/.test(String(a.channelId || ""))) throw new Refused("A channel id is needed.", "args");
  if (m.upload !== undefined) {
    const u = uploads.get(String(m.upload));
    if (tool !== "discord_send" || !u || !u.files.length) throw new Refused("Those files aren't there.", "file");
    a.files = u.files.map((f) => f.path);
  }
  const ms = Math.max(1000, Math.min(20 * 60000, Number(m.ms) || 90000));
  if ((tool === "discord_send" || tool === "discord_delete") && (m.to !== undefined || h.shared)) {
    const to = String(m.to || "");
    if (!/^\d{15,21}$/.test(to)) throw new Refused("Who it goes to must be said.", "args");
    check(h, await status(h));
    await checkRecipient(h, a.channelId, to, job, tool === "discord_delete" ? "deleted" : "sent");
    if (job.stopped) throw new Refused("Stopped.", "stopped");
  }
  // who's signed in, with nothing else between this and the call
  check(h, await status(h));
  if (job.stopped) throw new Refused("Stopped.", "stopped");
  let r;
  try { r = await request(h, "POST", "/call", { name: tool, args: a }, ms, job); } catch (e) { throw new Refused(e.message, e.code, e.sent); }
  if (r.ok !== true) throw new Refused(typeof r.error === "string" && r.error ? r.error.slice(0, 600) : "Discord Host refused it.", "refused", true);
  const out = { result: r.result === undefined ? null : r.result };
  if (Array.isArray(r.images) && tool === "discord_attachment") out.images = r.images;
  return out;
}

/** The sign-in page's picture: only while the page is the sign-in page, before and after it's taken. */
async function picture(m) {
  const h = hostOf(m.host);
  if (h.shared) throw new Refused("Only your own account can be signed in from Hub.", "tool");
  const login = (s) => s.page === "login" && !s.ready && !s.user;
  if (!login(await status(h))) throw new Refused("Discord isn't at its sign-in page.", "not-login");
  const r = await request(h, "POST", "/call", { name: "discord_screenshot", args: {} }, 20000);
  if (!login(await status(h))) throw new Refused("Discord isn't at its sign-in page.", "not-login");
  const i = r.ok === true && Array.isArray(r.images) ? r.images[0] : null;
  if (!i || typeof i.data !== "string" || !/^image\/(png|jpeg)$/.test(String(i.mimeType))) throw new Refused("Discord Host gave no picture.", "refused");
  return { image: { data: i.data, mime: i.mimeType } };
}

/** Discord's window on that PC, shown or hidden (a captcha, then after the sign-in): the user's own instance only. */
async function showWindow(m, route) {
  const h = hostOf(m.host);
  if (h.shared) throw new Refused("Only your own Discord's window is shown from Hub.", "tool");
  const r = await request(h, "POST", route, {}, 10000);
  if (r.ok !== true) throw new Refused("Discord Host refused it.", "refused");
  return {};
}

function hello(m) {
  if (hosts) throw new Refused("Already started.", "host");
  const given = {};
  for (const name of Object.keys(m.hosts || {})) {
    const h = m.hosts[name];
    // (one not signed in yet has no user: it's the user's own, and only its status, picture and window are used)
    const pending = h.user === null && h.shared === false;
    if (!Number.isInteger(h.port) || h.port < 1024 || h.port > 65535 || REFUSED.includes(h.port) || !/^\.config\/[\w-]+\/token$/.test(h.tokenFile) || (!pending && (!h.user || !h.user.id || !h.user.username))) throw new Refused("A Discord instance isn't set up right.", "host");
    given[name] = { port: h.port, tokenFile: h.tokenFile, user: pending ? null : { id: String(h.user.id), username: String(h.user.username) }, shared: h.shared !== false };
  }
  hosts = given;
  // what a relay that was killed left behind
  try {
    for (const d of fs.readdirSync(os.tmpdir())) {
      const pid = new RegExp("^" + PREFIX + "(\\d+)-").exec(d);
      if (!pid) continue;
      let alive = true;
      try { process.kill(Number(pid[1]), 0); } catch (e) { alive = e.code === "EPERM"; }
      if (!alive) fs.rmSync(path.join(os.tmpdir(), d), { recursive: true, force: true });
    }
  } catch (e) { /* next time */ }
  return { relay: 1 };
}

async function handle(m) {
  const job = { abort: null, stopped: false };
  running.set(m.id, job);
  try {
    let out;
    if (m.op === "hello") out = hello(m);
    else if (m.op === "status") out = { status: await status(hostOf(m.host)) };
    else if (m.op === "put") out = put(m);
    else if (m.op === "drop") { dropUpload(String(m.upload)); out = {}; }
    else if (m.op === "call") { try { out = await call(m, job); } finally { if (m.upload !== undefined) dropUpload(String(m.upload)); } }
    else if (m.op === "picture") out = await picture(m);
    else if (m.op === "show") out = await showWindow(m, "/show");
    else if (m.op === "hide") out = await showWindow(m, "/hide");
    else if (m.op === "cancel") { const j = running.get(m.call); if (j) { j.stopped = true; if (j.abort) j.abort(); } out = {}; }
    else throw new Refused("No such request.", "op");
    say(Object.assign({ id: m.id, ok: true }, out));
  } catch (e) {
    say({ id: m.id, ok: false, error: e instanceof Refused ? e.message : "The relay failed.", code: e instanceof Refused ? e.code : "relay", sent: !(e instanceof Refused) || e.sent });
  } finally {
    running.delete(m.id);
  }
}
function quit() {
  for (const id of Array.from(uploads.keys())) dropUpload(id);
  process.exit(0);
}
process.on("exit", () => { for (const id of Array.from(uploads.keys())) dropUpload(id); });
for (const s of ["SIGHUP", "SIGINT", "SIGTERM"]) process.on(s, quit);
process.stdout.on("error", quit);
let rest = [];
process.stdin.on("data", (chunk) => {
  let from = 0;
  for (let i = chunk.indexOf(10); i >= 0; i = chunk.indexOf(10, from)) {
    rest.push(chunk.subarray(from, i));
    from = i + 1;
    const line = Buffer.concat(rest).toString("utf8");
    rest = [];
    let m = null;
    try { m = JSON.parse(line); } catch (e) { continue; }
    if (m && typeof m === "object" && Number.isInteger(m.id)) void handle(m);
  }
  if (from < chunk.length) rest.push(chunk.subarray(from));
});
process.stdin.on("end", quit);
process.stdin.on("error", quit);
`;

/** The relay's source, complete. Constant: nothing of a request, an account or a config is ever put in it. */
export function relaySource(refused: readonly number[]): string {
  return SOURCE.replace("__READS__", JSON.stringify(READS)).replace("__WRITES__", JSON.stringify(WRITES)).replace("__SHARED__", JSON.stringify(SHARED)).replace("__NEED_CHANNEL__", JSON.stringify(NEED_CHANNEL)).replace("__REFUSED__", JSON.stringify(refused));
}
