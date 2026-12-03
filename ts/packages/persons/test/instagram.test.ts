// Instagram direct messages: the app API's JSON as Persons' messages (instagram-core.ts), and the connection over a
// stand-in fetch and made-up browser cookies (no network, no browser): the sign-in imported from the browser (or pasted)
// and checked before it's kept, the inbox read for the people tracked (by @username), history, a username looked up,
// what a send would post (nothing is sent anywhere), and the rule that matters most: a send goes only into a thread
// that exists where the account itself wrote before, never one it would start. Pacing, 429s and Instagram's checks too.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInstagram } from "../src/conn/instagram.ts";
import { challengeOf, cookieFrom, igAuth, igThread, itemMessage, itemTime, LIMITS, normCookie, paceInfo, withTicks, wroteIn } from "../src/conn/instagram-core.ts";
import type { ConnContext } from "../src/conn/types.ts";
import type { ConnEvent } from "../src/model/types.ts";

const ME = "1001";
const ANA = "4242";
const COOKIE = `sessionid=${ME}%3Aabcdefghijkl%3A1; ds_user_id=${ME}; mid=Zmid`;
const us = (ms: number) => String(ms * 1000);
const T0 = Date.parse("2026-11-26T12:00:00.000Z");

const thread = (items: unknown[], extra: Record<string, unknown> = {}) => ({
  thread_id: "t1",
  users: [{ pk: Number(ANA), pk_id: ANA, username: "ana.s", full_name: "Ana S", profile_pic_url: "https://scontent.cdninstagram.com/a.jpg" }],
  items,
  oldest_cursor: "c-old",
  has_older: true,
  last_seen_at: { [ANA]: { timestamp: us(T0 + 1000), item_id: "i2" } },
  ...extra,
});

describe("instagram-core", () => {
  test("the session: a bare sessionid or a cookie line; the account id from ds_user_id or the sessionid", () => {
    expect(normCookie("Cookie: sessionid=1001%3Aabcdefghijkl%3A1")).toBe("sessionid=1001%3Aabcdefghijkl%3A1");
    expect(normCookie("1001%3Aabcdefghijkl%3A1")).toBe("sessionid=1001%3Aabcdefghijkl%3A1");
    expect(normCookie("csrftoken=x")).toBeNull();
    const a = igAuth("sessionid=1001%3Aabcdefghijkl%3A1")!;
    expect(a.userId).toBe("1001");
    expect(JSON.parse(atob(a.bearer.replace("Bearer IGT:2:", "")))).toEqual({ ds_user_id: "1001", sessionid: "1001:abcdefghijkl:1" });
  });
  test("items by type: text, like, link, a photo, a voice message, a shared post, a reply", () => {
    const m = (x: Record<string, unknown>) => itemMessage({ item_id: "i", user_id: ANA, timestamp: us(T0), ...x }, "t1", ME)!;
    expect(m({ item_type: "text", text: "oi" })).toMatchObject({ content: "oi", fromMe: false, channelId: "t1", authorId: ANA, timestamp: "2026-11-26T12:00:00.000Z" });
    expect(m({ item_type: "like", like: "❤️" }).content).toBe("❤️");
    expect(m({ item_type: "link", link: { text: "olha https://x.com" } })).toMatchObject({ content: "olha https://x.com", embed: true });
    expect(m({ item_type: "media", media: { image_versions2: { candidates: [{ url: "https://s.cdninstagram.com/s.jpg", width: 320, height: 240 }, { url: "https://s.cdninstagram.com/b.jpg", width: 1080, height: 810 }] } } }).attachments).toEqual([{ name: "photo.jpg", url: "https://s.cdninstagram.com/b.jpg", type: "image/jpeg", width: 1080, height: 810 }]);
    const v = m({ item_type: "voice_media", voice_media: { media: { audio: { audio_src: "https://s.cdninstagram.com/v.m4a", duration: 7300 } } } });
    expect(v.voice).toBe(true);
    expect(v.attachments![0]).toMatchObject({ type: "audio/mp4", duration: 7.3 });
    expect(m({ item_type: "media_share", media_share: { code: "ABC", user: { username: "nasa" }, caption: { text: "Mars" } } }).content).toBe("[post by @nasa]\nMars\nhttps://www.instagram.com/p/ABC/");
    const r = m({ item_type: "text", text: "sim", user_id: ME, replied_to_message: { item_id: "i0", user_id: ANA, item_type: "text", text: "vem?" } });
    expect(r.fromMe).toBe(true);
    expect(r.reply).toEqual({ id: "i0", authorId: ANA, fromMe: false, content: "vem?" });
    expect(m({ item_type: "some_new_thing" }).content).toBe("[some new thing]");
    expect(itemMessage({ item_type: "text", text: "" , item_id: "x", user_id: ANA, timestamp: us(T0) }, "t1", ME)).toBeNull();
  });
  test("a thread: one-to-one only, messages oldest first, the other's read mark; own messages get ticks", () => {
    const t = igThread(thread([{ item_id: "i2", user_id: ME, item_type: "text", text: "b", timestamp: us(T0 + 500) }, { item_id: "i1", user_id: ANA, item_type: "text", text: "a", timestamp: us(T0) }]), ME)!;
    expect(t.peer).toBe(ANA);
    expect(t.messages.map((x) => x.id)).toEqual(["i1", "i2"]);
    expect(t.peerSeenAt).toBe(itemTime(us(T0 + 1000)));
    expect(withTicks(t.messages, t.peerSeenAt).map((x) => x.status ?? "")).toEqual(["", "read"]);
    expect(igThread(thread([], { users: [{ pk: 1, username: "a" }, { pk: 2, username: "b" }] }), ME)).toBeNull();
    expect(t).toMatchObject({ username: "ana.s", wrote: true, pending: false });
  });
  test("whether the account wrote in a thread: its own message counts, its log lines (a like) don't", () => {
    expect(wroteIn([{ user_id: ANA, item_type: "text" }, { user_id: ME, item_type: "action_log" }, { user_id: ME, item_type: "placeholder" }], ME)).toBe(false);
    expect(wroteIn([{ user_id: ANA, item_type: "text" }, { user_id: ME, item_type: "like" }], ME)).toBe(true);
    expect(wroteIn([{ is_sent_by_viewer: true, item_type: "text" }], ME)).toBe(true);
    expect(wroteIn([{ user_id: ME, item_type: "text" }], "")).toBe(false);
    expect(igThread(thread([{ item_id: "i1", user_id: ANA, item_type: "text", text: "a", timestamp: us(T0) }]), ME)!.wrote).toBe(false);
    // the newest item the inbox names says so too
    expect(igThread(thread([], { last_permanent_item: { user_id: ME, item_type: "text" } }), ME)!.wrote).toBe(true);
  });
  test("the browser's cookies as a session: instagram.com's only, the ones kept, none without a sessionid", () => {
    const c = cookieFrom([
      { name: "sessionid", value: `${ME}%3Aabcdefghijkl%3A1`, domain: ".instagram.com" },
      { name: "ds_user_id", value: ME, domain: ".instagram.com" },
      { name: "csrftoken", value: "tok", domain: ".instagram.com" },
      { name: "datr", value: "zzz", domain: ".instagram.com" },
      { name: "sessionid", value: "other", domain: ".example.com" },
    ])!;
    expect(c).toBe(`sessionid=${ME}%3Aabcdefghijkl%3A1; ds_user_id=${ME}; csrftoken=tok`);
    expect(igAuth(c)!.userId).toBe(ME);
    expect(cookieFrom([{ name: "csrftoken", value: "tok", domain: ".instagram.com" }])).toBeNull();
  });
  test("Instagram's checks: a challenge or checkpoint, a feedback block, else nothing", () => {
    expect(challengeOf(400, { message: "challenge_required", challenge: { url: "x" } })).toBe("challenge");
    expect(challengeOf(400, { message: "checkpoint_required", checkpoint_url: "x" })).toBe("challenge");
    expect(challengeOf(400, { message: "feedback_required", spam: true })).toBe("feedback");
    expect(challengeOf(429, { message: "Please wait a few minutes" })).toBeNull();
    expect(challengeOf(200, { status: "ok" })).toBeNull();
  });
  test("the pace: 10 s apart, 20 an hour, 100 a day", () => {
    const now = T0;
    expect(paceInfo([], now).waitMs).toBe(0);
    expect(paceInfo([now - 4000], now)).toMatchObject({ waitMs: 6000, why: "at least 10 s between Instagram messages" });
    const hour = Array.from({ length: LIMITS.perHour }, (_, i) => now - 3_000_000 + i * 60_000);
    expect(paceInfo(hour, now)).toMatchObject({ lastHour: 20, why: "the limit of 20 Instagram messages an hour", waitMs: 600_000 });
    const day = Array.from({ length: LIMITS.perDay }, (_, i) => now - 80_000_000 + i * 60_000);
    expect(paceInfo(day, now)).toMatchObject({ lastDay: 100, why: "the limit of 100 Instagram messages a day" });
    expect(paceInfo([now - 25 * 3_600_000], now).lastDay).toBe(0);
  });
});


describe("the Instagram connection", () => {
  let dir = "";
  let calls: { method: string; url: string; body: string; auth: string }[] = [];
  let events: ConnEvent[] = [];
  let routes: Record<string, (body: string, url: string) => { status?: number; json: unknown }> = {};
  /** The browser's cookies (made up): Helium signed in as ME unless a test changes it. */
  let jar: Record<string, { name: string; value: string; domain: string }[]> = {};
  let clock = T0 + 3_600_000;
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const h = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ method: init?.method ?? "GET", url, body: String(init?.body ?? ""), auth: h.Authorization ?? "" });
    const path = url.replace("https://i.instagram.com/api/v1", "").replace(/\?.*$/, "");
    const r = routes[path];
    if (!r) return new Response(JSON.stringify({ status: "fail", message: "not found" }), { status: 404 });
    const out = r(String(init?.body ?? ""), url);
    return new Response(JSON.stringify(out.json), { status: out.status ?? 200 });
  }) as typeof fetch;
  const ctx = (): ConnContext => ({ id: "creators-instagram-x", kind: "instagram", section: "creators", dir, emit: (e) => events.push(e), log: () => {}, openExternal: () => {} });
  const browserCookies = async (browser: string, host: RegExp) => {
    expect(host.test("www.instagram.com")).toBe(true);
    if (!(browser in jar)) throw new Error(`${browser} isn't on this PC (no cookies found)`);
    return jar[browser]!;
  };
  const make = () => createInstagram(ctx(), { fetch: fakeFetch, gapMs: 0, pollMs: 60_000, firstMs: 5, browserCookies, now: () => clock });
  const posts = () => calls.filter((x) => x.url.includes("/broadcast/"));
  const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));
  const mine = (id: string, text: string, at = T0) => ({ item_id: id, user_id: ME, item_type: "text", text, timestamp: us(at) });
  const theirs = (id: string, text: string, at = T0) => ({ item_id: id, user_id: ANA, item_type: "text", text, timestamp: us(at) });
  const BIA = "5151";
  const biaThread = (items: unknown[], extra: Record<string, unknown> = {}) => thread(items, { thread_id: "t2", users: [{ pk: Number(BIA), pk_id: BIA, username: "bia.r", full_name: "Bia R" }], has_older: false, ...extra });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "persons-ig-"));
    calls = [];
    events = [];
    clock = T0 + 3_600_000;
    jar = {
      Helium: [
        { name: "sessionid", value: `${ME}%3Aabcdefghijkl%3A1`, domain: ".instagram.com" },
        { name: "ds_user_id", value: ME, domain: ".instagram.com" },
        { name: "csrftoken", value: "tok", domain: ".instagram.com" },
      ],
    };
    routes = {
      "/accounts/current_user/": () => ({ json: { status: "ok", user: { pk: Number(ME), pk_id: ME, username: "igor", full_name: "Igor" } } }),
      // Ana: a thread the account wrote in (its reply is among the newest); Bia: one where only she wrote
      "/direct_v2/inbox/": () => ({ json: { status: "ok", viewer: { pk: Number(ME) }, inbox: { threads: [thread([theirs("i1", "oi", T0), mine("i2", "oi Ana", T0 + 100)]), biaThread([theirs("b1", "vi seu perfil", T0)])] } } }),
      "/users/ana.s/usernameinfo/": () => ({ json: { status: "ok", user: { pk: Number(ANA), pk_id: ANA, username: "ana.s", full_name: "Ana S", profile_pic_url: "https://scontent.cdninstagram.com/a.jpg" } } }),
      "/users/caio.m/usernameinfo/": () => ({ json: { status: "ok", user: { pk: 6161, pk_id: "6161", username: "caio.m", full_name: "Caio M" } } }),
      "/direct_v2/threads/t1/": () => ({ json: { status: "ok", thread: thread([theirs("i0", "antes", T0 - 60_000)], { has_older: false }) } }),
      "/direct_v2/threads/t2/": () => ({ json: { status: "ok", thread: biaThread([theirs("b0", "oi?", T0 - 60_000)]) } }),
      "/direct_v2/threads/get_by_participants/": () => ({ json: { status: "ok" } }),
      "/direct_v2/threads/broadcast/text/": (body) => ({ json: { status: "ok", payload: { item_id: "i9", thread_id: new URLSearchParams(body).get("thread_ids")!.replace(/[[\]]/g, ""), timestamp: us(T0 + 5000) } } }),
    };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("without a sign-in it says to import one; Helium's is imported (no password, no paste) and kept 0600; a browser signed out or a refused session keeps nothing", async () => {
    const c = make();
    await c.start();
    expect(c.state()).toMatchObject({ status: "signed-out", error: "Import your Instagram sign-in from your browser to connect" });
    expect(calls).toEqual([]);
    const file = join(dir, "instagram-creators-instagram-x.json");
    // the browser has no session (signed out there)
    const helium = jar.Helium!;
    jar.Helium = helium.filter((x) => x.name !== "sessionid");
    await expect(c.setSession!("")).rejects.toThrow("Helium has no Instagram sign-in: sign in to instagram.com there first");
    await expect(c.setSession!("Brave")).rejects.toThrow("Brave isn't on this PC");
    // Instagram refuses it
    jar.Helium = helium;
    routes["/accounts/current_user/"] = () => ({ status: 403, json: { status: "fail", message: "login_required" } });
    await expect(c.setSession!("")).rejects.toThrow("didn't accept");
    expect(existsSync(file)).toBe(false);
    await expect(c.setSession!("nonsense")).rejects.toThrow("That has no session");
    // it works
    routes["/accounts/current_user/"] = () => ({ json: { status: "ok", user: { pk: Number(ME), pk_id: ME, username: "igor", full_name: "Igor" } } });
    expect(await c.setSession!("")).toMatchObject({ status: "connected", me: { id: ME, username: "igor" } });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ account: "igor", source: "Helium", cookie: `sessionid=${ME}%3Aabcdefghijkl%3A1; ds_user_id=${ME}; csrftoken=tok` });
    expect(calls.at(-1)!.auth.startsWith("Bearer IGT:2:")).toBe(true);
    expect(c.session!()).toMatchObject({ account: "igor" });
    // the browser signed in to another account: Import again refuses it (it's its own card)
    jar.Helium = [{ name: "sessionid", value: "7777%3Azzzzzzzzzzzz%3A1", domain: ".instagram.com" }, { name: "ds_user_id", value: "7777", domain: ".instagram.com" }];
    await expect(c.setSession!("")).rejects.toThrow("signed in to another Instagram account: sign in to @igor there");
    expect(c.state()).toMatchObject({ status: "connected", me: { username: "igor" } });
    // a session pasted still works
    jar.Helium = helium;
    expect((await c.setSession!(`sessionid=${ME}%3Aabcdefghijkl%3A1; ds_user_id=${ME}`)).status).toBe("connected");
    await c.stop();
  });

  test("people are their @username: the inbox list is read (nothing else) while someone is followed, new messages come in; history; lookup", async () => {
    const c = make();
    await c.setSession!("");
    await wait();
    // nobody followed: nothing is asked of Instagram
    expect(calls.filter((x) => x.url.includes("/inbox/"))).toEqual([]);
    await c.track(["ana.s"]);
    await wait();
    expect(calls.map((x) => x.url.replace(/\?.*$/, "").replace("https://i.instagram.com/api/v1", ""))).toEqual(["/accounts/current_user/", "/direct_v2/inbox/"]);
    const got = events.filter((e): e is Extract<ConnEvent, { type: "messages" }> => e.type === "messages");
    expect(got.map((e) => [e.peerId, e.messages.map((m) => [m.content, m.fromMe])])).toEqual([["ana.s", [["oi", false], ["oi Ana", true]]]]);
    const h = await c.history("ana.s");
    expect(h).toMatchObject({ channelId: "t1" });
    expect(h.messages.map((m) => m.content)).toEqual(["antes"]);
    expect(await c.history("ana.s", "i0")).toEqual({ channelId: "t1", messages: [] });
    expect((await c.lookup("@ana.s")).matches.map((u) => [u.id, u.username, u.globalName])).toEqual([[ANA, "ana.s", "Ana S"]]);
    expect((await c.lookup("nobody")).notFound).toBe(true);
    await c.stop();
  });

  test("THE RULE: a send goes only into a thread where the account wrote before; never to someone it never wrote to, never a new thread", async () => {
    const c = make();
    await c.setSession!("");
    await c.track(["ana.s", "bia.r", "caio.m"]);
    await wait();
    // Bia wrote to the account; it never answered (her thread, read back to its start, has none of its messages)
    expect(await c.send("bia.r", "oi Bia")).toEqual({ ok: false, error: "You haven't messaged @bia.r on Instagram yet: Hub only answers conversations you started or replied to on Instagram" });
    // Caio: no thread at all (Instagram finds none with him): nothing is created
    expect(await c.send("caio.m", "oi Caio")).toMatchObject({ ok: false, error: expect.stringContaining("You haven't messaged @caio.m on Instagram yet") });
    // a thread whose only own items are log lines (a like) doesn't count either
    routes["/direct_v2/threads/get_by_participants/"] = () => ({ json: { status: "ok", thread: { thread_id: "t3", users: [{ pk: 6161, pk_id: "6161", username: "caio.m" }], items: [{ item_id: "c1", user_id: ME, item_type: "action_log", action_log: { description: "Liked a message" }, timestamp: us(T0) }, theirs("c0", "oi")], has_older: false } } });
    routes["/direct_v2/threads/t3/"] = () => ({ json: { status: "ok", thread: { thread_id: "t3", users: [{ pk: 6161, pk_id: "6161", username: "caio.m" }], items: [{ item_id: "c1", user_id: ME, item_type: "action_log", action_log: { description: "Liked a message" }, timestamp: us(T0) }], has_older: false } } });
    expect((await c.send("caio.m", "oi Caio")).error).toContain("You haven't messaged @caio.m on Instagram yet");
    // nothing was posted for any of them
    expect(posts()).toEqual([]);
    // Ana: the account wrote in her thread; the send names that thread alone (no recipients: that would start one)
    const sent = await c.send("ana.s", "tudo bem?");
    expect(sent).toMatchObject({ ok: true, message: { id: "i9", channelId: "t1", fromMe: true, content: "tudo bem?", status: "sent" } });
    expect(posts().length).toBe(1);
    const form = new URLSearchParams(posts()[0]!.body);
    expect([posts()[0]!.method, form.get("thread_ids"), form.get("text"), form.get("action"), form.has("recipient_users")]).toEqual(["POST", "[t1]", "tudo bem?", "send_item", false]);
    // no call ever named recipients (the way a new thread is made)
    expect(calls.some((x) => /recipient_users=|recipient_users%3D/.test(x.body))).toBe(false);
    expect((await c.send("ana.s", "x", [{ name: "a.png", type: "image/png", data: new Uint8Array(1) }])).ok).toBe(false);
    await c.stop();
  });

  test("an own message further back counts: the thread is read back a few pages to find it", async () => {
    let page = 0;
    routes["/direct_v2/inbox/"] = () => ({ json: { status: "ok", viewer: { pk: Number(ME) }, inbox: { threads: [biaThread([theirs("b3", "e aí?", T0)])] } } });
    routes["/direct_v2/threads/t2/"] = (_b, url) => {
      page++;
      const older = url.includes("direction=older");
      return { json: { status: "ok", thread: biaThread(older ? [mine("b1", "oi Bia", T0 - 600_000)] : [theirs("b2", "?", T0 - 60_000)], { has_older: !older, oldest_cursor: "c1" }) } };
    };
    const c = make();
    await c.setSession!("");
    await c.track(["bia.r"]);
    await wait();
    expect(await c.send("bia.r", "oi de novo")).toMatchObject({ ok: true });
    expect(page).toBe(2);
    expect(new URLSearchParams(posts()[0]!.body).get("thread_ids")).toBe("[t2]");
    await c.stop();
  });

  test("the pace: 10 s apart, 20 an hour, kept across restarts", async () => {
    const c = make();
    await c.setSession!("");
    await c.track(["ana.s"]);
    await wait();
    expect((await c.send("ana.s", "um")).ok).toBe(true);
    clock += 4000;
    expect(await c.send("ana.s", "dois")).toEqual({ ok: false, error: "Not sent: at least 10 s between Instagram messages. It can go in 6 s." });
    await c.stop();
    // a new run (Hub restarted) knows it too
    const again = make();
    await again.setSession!("");
    await again.track(["ana.s"]);
    await wait();
    expect((await again.send("ana.s", "dois")).error).toContain("at least 10 s");
    clock += 10_000;
    expect((await again.send("ana.s", "dois")).ok).toBe(true);
    const pace = JSON.parse(readFileSync(join(dir, "instagram-pace.json"), "utf8"));
    expect(pace.sends[ME].length).toBe(2);
    expect(statSync(join(dir, "instagram-pace.json")).mode & 0o777).toBe(0o600);
    // 20 in the last hour: the next waits
    const t = clock;
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(dir, "instagram-pace.json"), JSON.stringify({ version: 1, sends: { [ME]: Array.from({ length: 20 }, (_, i) => t - 3_000_000 + i * 60_000) } }));
    expect((await again.send("ana.s", "três")).error).toContain("the limit of 20 Instagram messages an hour");
    expect(posts().length).toBe(2);
    await again.stop();
  });

  test("Instagram's check (challenge): everything stops and says to open Instagram in Helium; nothing is retried until Import again", async () => {
    const c = make();
    await c.setSession!("");
    routes["/direct_v2/inbox/"] = () => ({ status: 400, json: { status: "fail", message: "challenge_required", challenge: { url: "https://i.instagram.com/challenge/x" } } });
    await c.track(["ana.s"]);
    await wait();
    expect(c.state()).toMatchObject({ status: "signed-out", error: "Instagram wants a check (checkpoint/challenge): open Instagram in Helium and do it there, then Import again" });
    const n = calls.length;
    expect((await c.send("ana.s", "oi")).ok).toBe(false);
    await expect(c.lookup("ana.s")).resolves.toMatchObject({ matches: [] });
    expect(calls.length).toBe(n);
    // done in Helium, imported again: it goes on
    routes["/direct_v2/inbox/"] = () => ({ json: { status: "ok", viewer: { pk: Number(ME) }, inbox: { threads: [] } } });
    expect((await c.setSession!("")).status).toBe("connected");
    await c.stop();
  });

  test("a 429 pauses every call (nothing asked meanwhile); signed out by Instagram shows as signed out", async () => {
    const c = make();
    await c.setSession!("");
    routes["/users/ana.s/usernameinfo/"] = () => ({ status: 429, json: { status: "fail", message: "Please wait a few minutes before you try again." } });
    await c.lookup("ana.s");
    const n = calls.length;
    await expect(c.lookup("ana.s")).rejects.toThrow("Instagram asked to slow down");
    expect(calls.length).toBe(n);
    clock += 3 * 60_000;
    routes["/users/ana.s/usernameinfo/"] = () => ({ status: 401, json: { status: "fail", message: "login_required" } });
    await c.lookup("ana.s");
    expect(c.state()).toMatchObject({ status: "signed-out", error: "Instagram signed this session out. Sign in to Instagram in your browser (Helium), then Import again" });
    await c.stop();
  });
});
