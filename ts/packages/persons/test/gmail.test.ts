// The Gmail connection against a fake Google (no network): the migrated account file, threads,
// read state, attachments and sending. Tokens never reach the log or the state.
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConnEvent } from "../src/model/types.ts";
import { createGmail } from "../src/conn/gmail.ts";
import { PersonsRoutes } from "../src/routes.ts";
import { PersonsService } from "../src/service.ts";
import type { ConnContext, Connection } from "../src/conn/types.ts";

const REFRESH = "1//refresh-token-secret";
const ACCESS = "ya29.access-token-secret";
const b64 = (s: string): string => Buffer.from(s).toString("base64url");

interface Call {
  method: string;
  url: string;
  body: unknown;
}

function fakeGoogle() {
  const calls: Call[] = [];
  const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const message = (id: string, from: string, text: string, labels: string[] = ["INBOX"]) => ({
    id,
    threadId: "t1",
    internalDate: String(Date.UTC(2026, 10, 24, 10, Number(id.slice(-1)))),
    labelIds: labels,
    payload: {
      mimeType: "multipart/mixed",
      headers: [
        { name: "From", value: from },
        { name: "To", value: from.includes("me@") ? "ana@x.com" : "me@x.com" },
        { name: "Subject", value: "Parceria" },
        { name: "Message-ID", value: `<${id}@x.com>` },
      ],
      parts: [{ mimeType: "text/plain", body: { data: b64(text) } }, ...(id === "m00001" ? [{ mimeType: "application/pdf", filename: "kit.pdf", body: { attachmentId: "ATT_abcdefgh", size: 4 } }] : [])],
    },
  });
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ method, url, body: init?.body });
    if (url === "https://oauth2.googleapis.com/token") {
      const p = new URLSearchParams(String(init?.body));
      if (p.get("refresh_token") !== REFRESH || p.get("client_id") !== "cid") return json(400, { error: "invalid_grant" });
      return json(200, { access_token: ACCESS, expires_in: 3600 });
    }
    const auth = new Headers(init?.headers).get("authorization");
    if (auth !== `Bearer ${ACCESS}`) return json(401, { error: { message: "no" } });
    const u = new URL(url);
    const p = u.pathname.replace("/gmail/v1/users/me", "").replace("/upload", "");
    if (p.startsWith("/threads") && p !== "/threads") return json(200, { messages: [message("m00001", "Ana <ana@x.com>", "Oi!", ["INBOX", "UNREAD"]), message("m00002", "Me <me@x.com>", "Olá"), message("m00003", "Spam <ana@x.com>", "x", ["SPAM"])] });
    if (p === "/threads") return json(200, { threads: [{ id: "t1", historyId: "9" }] });
    if (p === "/messages/batchModify") return json(200, {});
    if (p === "/messages/m00001/attachments/ATT_abcdefgh") return json(200, { data: b64("%PDF") });
    if (p === "/messages/send") return json(200, { id: "m00004" });
    if (p === "/messages/m00004") return json(200, message("m00004", "Me <me@x.com>", "Resposta", ["SENT"]));
    if (p === "/profile") return json(200, { emailAddress: "me@x.com", historyId: "10" });
    if (p === "/history") return json(200, { historyId: "11" });
    return json(404, { error: { message: `no route ${p}` } });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe("Gmail connection", () => {
  let dir = "";
  const logs: string[] = [];
  const events: ConnEvent[] = [];
  let conn: Connection | undefined;
  const ctx = (): ConnContext => ({
    id: "gmail",
    kind: "gmail",
    section: "creators",
    dir,
    emit: (e) => events.push(e),
    log: (...a) => logs.push(a.join(" ")),
    openExternal: () => {},
  });
  const account = (enc: "none" | "safeStorage"): void =>
    writeFileSync(join(dir, "gmail-account.json"), JSON.stringify({ version: 1, account: "me@x.com", refresh_token: { enc, data: enc === "none" ? REFRESH : "c2VhbGVk" }, history_id: "10", scopes: "https://www.googleapis.com/auth/gmail.modify" }));
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "persons-gmail-"));
    logs.length = 0;
    events.length = 0;
    writeFileSync(join(dir, "google-client.json"), JSON.stringify({ client_id: "cid", client_secret: "csecret" }));
  });
  afterEach(async () => {
    await conn?.stop();
    conn = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  it("an Electron-sealed session is signed out (nothing is asked of Google)", async () => {
    account("safeStorage");
    const g = fakeGoogle();
    conn = createGmail(ctx(), { fetch: g.fetchImpl, hubClient: async () => undefined });
    await conn.start();
    expect(conn.state()).toMatchObject({ status: "signed-out", me: null });
    expect(conn.state().error).toContain("me@x.com");
    expect(g.calls).toEqual([]);
  });

  it("no session: signed out", async () => {
    conn = createGmail(ctx(), { fetch: fakeGoogle().fetchImpl });
    await conn.start();
    expect(conn.state().status).toBe("signed-out");
  });

  it("a plain session connects, loads threads, marks read, downloads attachments and sends threaded replies", async () => {
    account("none");
    const g = fakeGoogle();
    conn = createGmail(ctx(), { fetch: g.fetchImpl });
    await conn.start();
    for (let i = 0; i < 50 && conn.state().status !== "connected"; i++) await Bun.sleep(5);
    expect(conn.state()).toMatchObject({ status: "connected", gateway: "up", me: { id: "me@x.com" } });

    await conn.track(["Ana@X.com", "not an email"]);
    const h = await conn.history("ana@x.com");
    expect(h.messages.map((m) => [m.id, m.fromMe, m.content, m.unread])).toEqual([
      ["m00001", false, "Oi!", true],
      ["m00002", true, "Olá", false],
    ]);
    expect(events.some((e) => e.type === "messages" && e.peerId === "ana@x.com")).toBe(true);

    await conn.markRead?.("ana@x.com");
    const mod = g.calls.find((c) => c.url.endsWith("/messages/batchModify"));
    expect(JSON.parse(String(mod?.body))).toEqual({ ids: ["m00001"], removeLabelIds: ["UNREAD"] });

    const url = h.messages[0]?.attachments?.[0]?.url ?? "";
    const file = await conn.fetchAttachment?.(url, "kit.pdf");
    expect(file?.startsWith(join(dir, "files", "gmail"))).toBe(true);
    expect(readFileSync(file ?? "", "utf8")).toBe("%PDF");
    expect(statSync(file ?? "").mode & 0o777).toBe(0o600);

    const sent = await conn.send("ana@x.com", "Resposta", [], "m00001");
    expect(sent).toMatchObject({ ok: true, message: { id: "m00004", fromMe: true } });
    const raw = String(g.calls.find((c) => c.url.includes("/messages/send"))?.body);
    expect(raw).toContain('{"threadId":"t1"}');
    expect(raw).toContain("In-Reply-To: <m00001@x.com>");
    expect(raw).toContain("Subject: Re: Parceria");
    expect(await conn.send("ana@x.com", "x", [])).toMatchObject({ ok: true }); // the latest thread
    expect(await conn.send("ana@x.com", "x", [], undefined, " ")).toEqual({ ok: false, error: "Add a subject" });
    expect(await conn.send("bob@y.com", "new", [])).toEqual({ ok: false, error: "Add a subject" });

    await conn.stop();
    const cache = JSON.parse(readFileSync(join(dir, "gmail-cache.json"), "utf8"));
    expect(Object.keys(cache.conversations)).toEqual(["ana@x.com"]);
    const all = logs.join("\n") + JSON.stringify(events) + JSON.stringify(conn.state());
    expect(all).not.toContain(REFRESH);
    expect(all).not.toContain(ACCESS);
    expect(all).not.toContain("csecret");
  });

  it("a session Google refuses is forgotten", async () => {
    writeFileSync(join(dir, "google-client.json"), JSON.stringify({ client_id: "other", client_secret: "s" }));
    account("none");
    conn = createGmail(ctx(), { fetch: fakeGoogle().fetchImpl });
    await conn.start();
    for (let i = 0; i < 50 && conn.state().status !== "signed-out"; i++) await Bun.sleep(5);
    expect(conn.state().status).toBe("signed-out");
    expect(existsSync(join(dir, "gmail-account.json"))).toBe(false);
  });
});

describe("Delete message on a sent email: Gmail's Trash", () => {
  let dir = "";
  let conn: Connection | undefined;
  const events: ConnEvent[] = [];
  /** fakeGoogle's mail, with m00002 to both Ana and Bob; `trash` answers a trash call, `full` a message read. */
  const g = (o: { trash?: () => Response | Promise<Response>; labels?: () => string[]; history?: () => unknown; onThread?: () => Promise<void> } = {}) => {
    const base = fakeGoogle();
    const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });
    const mail = (id: string, fromMe: boolean, labelIds: string[]) => ({ id, threadId: "t1", internalDate: String(Date.UTC(2026, 10, 24, 10, Number(id.slice(-1)))), labelIds, payload: { mimeType: "text/plain", headers: [{ name: "From", value: fromMe ? "me@x.com" : "ana@x.com" }, { name: "To", value: fromMe ? "ana@x.com, bob@y.com" : "me@x.com" }, { name: "Subject", value: "Parceria" }], body: { data: b64(id) } } });
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(input));
      const p = u.pathname.replace("/gmail/v1/users/me", "");
      const mine = p.endsWith("/trash") || p.startsWith("/threads/") || p === "/messages/m00002" || (p === "/history" && o.history);
      if (!mine) return base.fetchImpl(input, init);
      base.calls.push({ method: init?.method ?? "GET", url: String(input), body: init?.body });
      if (p.endsWith("/trash")) return o.trash ? o.trash() : json({ id: "m00002", labelIds: ["TRASH", "SENT"] });
      if (p === "/history") return json(o.history?.());
      if (p === "/messages/m00002") return json(mail("m00002", true, o.labels?.() ?? ["SENT"]));
      const body = { messages: [mail("m00001", false, ["INBOX"]), mail("m00002", true, o.labels?.() ?? ["SENT"]), mail("m00003", false, ["INBOX"])] };
      await o.onThread?.();
      return json(body);
    }) as typeof fetch;
    return { calls: base.calls, fetchImpl, trashes: () => base.calls.filter((c) => c.url.includes("/trash")).map((c) => [c.method, c.url, c.body]) };
  };
  const open = async (f: typeof fetch): Promise<Connection> => {
    conn = createGmail({ id: "gmail", kind: "gmail", section: "creators", dir, emit: (e) => events.push(e), log: () => {}, openExternal: () => {} }, { fetch: f });
    await conn.start();
    for (let i = 0; i < 50 && conn.state().status !== "connected"; i++) await Bun.sleep(5);
    return conn;
  };
  const ids = async (c: Connection, who = "ana@x.com"): Promise<string[]> => ((await c.track(["ana@x.com", "bob@y.com"]))[who]?.messages ?? []).map((m) => m.id);
  const TRASH = ["POST", "https://gmail.googleapis.com/gmail/v1/users/me/messages/m00002/trash", undefined];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "persons-gmail-trash-"));
    events.length = 0;
    writeFileSync(join(dir, "google-client.json"), JSON.stringify({ client_id: "cid", client_secret: "csecret" }));
    writeFileSync(join(dir, "gmail-account.json"), JSON.stringify({ version: 1, account: "me@x.com", refresh_token: { enc: "none", data: REFRESH }, history_id: "10", scopes: "" }));
  });
  afterEach(async () => {
    await conn?.stop();
    conn = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  it("trashes that one message, takes it out of every chat it's in, keeps the replies, and stays gone after a restart", async () => {
    let labels = ["SENT"];
    const w = g({ labels: () => labels });
    let c = await open(w.fetchImpl);
    await c.track(["ana@x.com", "bob@y.com"]);
    await c.history("ana@x.com");
    expect(await ids(c)).toEqual(["m00001", "m00002", "m00003"]);
    expect(await c.deleteMessage!("ana@x.com", "m00002", "trash")).toEqual({ ok: true });
    labels = ["SENT", "TRASH"];
    expect(w.trashes()).toEqual([TRASH]);
    expect(events.filter((e) => e.type === "delete")).toEqual([{ type: "delete", peerId: "ana@x.com", messageId: "m00002" }]);
    expect(await ids(c)).toEqual(["m00001", "m00003"]);
    // on disk already, not only once Hub quits
    const cache = JSON.parse(readFileSync(join(dir, "gmail-cache.json"), "utf8"));
    expect(cache.conversations["ana@x.com"].messages.map((m: { id: string }) => m.id)).toEqual(["m00001", "m00003"]);
    // it was sent: that stays known
    const sent = [{ id: "m00002", peers: ["ana@x.com"], at: "2026-11-24T10:02:00.000Z", subject: "Parceria" }];
    expect(c.trashed!()).toEqual(sent);
    await c.stop();
    c = await open(w.fetchImpl);
    expect(await ids(c)).toEqual(["m00001", "m00003"]);
    await c.history("ana@x.com"); // the thread again: Gmail says TRASH
    expect(await ids(c)).toEqual(["m00001", "m00003"]);
    expect(c.trashed!()).toEqual(sent);
    expect(w.trashes()).toHaveLength(1);
  });

  it("an email to two people leaves both their chats with one call", async () => {
    const w = g();
    const c = await open(w.fetchImpl);
    await c.track(["ana@x.com", "bob@y.com"]);
    await c.history("ana@x.com");
    await c.stop();
    // it's in Bob's chat too
    const cache = JSON.parse(readFileSync(join(dir, "gmail-cache.json"), "utf8"));
    cache.conversations["bob@y.com"] = { channelId: null, messages: cache.conversations["ana@x.com"].messages.filter((m: { id: string }) => m.id === "m00002") };
    writeFileSync(join(dir, "gmail-cache.json"), JSON.stringify(cache));
    const d = await open(w.fetchImpl);
    expect(await ids(d, "bob@y.com")).toEqual(["m00002"]);
    expect(await d.deleteMessage!("bob@y.com", "m00002", "trash")).toEqual({ ok: true });
    expect([await ids(d), await ids(d, "bob@y.com")]).toEqual([["m00001", "m00003"], []]);
    expect(d.trashed!()[0]!.peers.toSorted()).toEqual(["ana@x.com", "bob@y.com"]);
    expect(w.trashes()).toEqual([TRASH]);
  });

  it("a refusal keeps it and says why; already gone in Gmail (404) counts as deleted", async () => {
    let status = 403;
    const w = g({ trash: () => new Response(JSON.stringify({ error: { message: status === 403 ? "Insufficient Permission" : "Requested entity was not found." } }), { status }) });
    const c = await open(w.fetchImpl);
    await c.track(["ana@x.com"]);
    await c.history("ana@x.com");
    expect(await c.deleteMessage!("ana@x.com", "m00002", "trash")).toEqual({ ok: false, error: "Insufficient Permission" });
    expect(await ids(c)).toEqual(["m00001", "m00002", "m00003"]);
    expect([events.filter((e) => e.type === "delete"), c.trashed!()]).toEqual([[], []]);
    status = 404;
    expect(await c.deleteMessage!("ana@x.com", "m00002", "trash")).toEqual({ ok: true });
    expect(await ids(c)).toEqual(["m00001", "m00003"]);
    expect(w.trashes()).toEqual([TRASH, TRASH]);
  });

  it("only emails you sent, that are in the chat, and only to the Trash: anything else asks Gmail nothing", async () => {
    const w = g();
    const c = await open(w.fetchImpl);
    await c.track(["ana@x.com"]);
    await c.history("ana@x.com");
    for (const [id, mode] of [["m00001", "trash"], ["m00002", "everyone"], ["m00002", "me"], ["pending-1", "trash"], ["", "trash"], ["t1", "trash"]] as const) expect(await c.deleteMessage!("ana@x.com", id, mode)).toMatchObject({ ok: false });
    expect(w.trashes()).toEqual([]);
    expect(await ids(c)).toEqual(["m00001", "m00002", "m00003"]);
  });

  it("a page being read while it's trashed doesn't bring it back", async () => {
    let release = (): void => {};
    let reading = (): void => {};
    let hold = false;
    const began = new Promise<void>((r) => (reading = r));
    const w = g({ onThread: () => (hold ? (reading(), new Promise<void>((r) => (release = r))) : Promise.resolve()) });
    const first = await open(w.fetchImpl);
    await first.track(["ana@x.com"]);
    await first.history("ana@x.com");
    await first.stop();
    const c = await open(w.fetchImpl); // (a new run reads the thread again)
    await c.track(["ana@x.com"]);
    hold = true;
    const page = c.history("ana@x.com");
    await began;
    expect(await c.deleteMessage!("ana@x.com", "m00002", "trash")).toEqual({ ok: true });
    release();
    expect((await page).messages.map((m) => m.id)).toEqual(["m00001", "m00003"]);
  });

  it("over the API: only the sent email has `del`; a refusal keeps it, then it goes and the replies stay", async () => {
    const T0 = "2026-11-01T00:00:00.000Z";
    writeFileSync(join(dir, "data.json"), JSON.stringify({ version: 7, updatedAt: T0, readSince: T0, stores: [], lists: [{ id: "creators", name: "Creators", accountId: "gmail" }], people: [{ id: "pa", name: "Ana", discordId: "", email: "ana@x.com", storeIds: [], listIds: ["creators"], createdAt: T0, updatedAt: T0 }] }));
    writeFileSync(join(dir, "connections.json"), JSON.stringify({ version: 1, connections: [{ id: "gmail", kind: "gmail", section: "creators" }] }));
    let refuse = true;
    const w = g({ trash: () => new Response(JSON.stringify(refuse ? { error: { message: "Insufficient Permission" } } : { id: "m00002" }), { status: refuse ? 403 : 200 }) });
    const s = new PersonsService({ dir, factories: { gmail: (x) => createGmail(x, { fetch: w.fetchImpl }) } });
    try {
      await s.start();
      const r = new PersonsRoutes(s);
      const call = async (method: string, path: string[], body: unknown = null) => (await r.route({ method, path: ["v1", "persons", "chat", "pa", ...path], query: [["section", "creators"]], body }))!.body as Record<string, unknown>;
      const dels = async () => ((await call("GET", [])).messages as { id: string; del: string | null }[]).map((m) => [m.id, m.del]);
      for (let i = 0; i < 80 && (await dels()).length < 3; i++) await Bun.sleep(10);
      const all = [["m00001", null], ["m00002", "trash"], ["m00003", null]];
      expect(await dels()).toEqual(all);
      const del = (messageId: string) => call("POST", ["delete"], { section: "creators", messageId });
      expect(await del("m00001")).toEqual({ ok: false, error: "This message can't be deleted here" });
      expect(w.trashes()).toEqual([]);
      expect(await del("m00002")).toEqual({ ok: false, error: "Insufficient Permission" });
      expect(await dels()).toEqual(all);
      refuse = false;
      expect(await del("m00002")).toEqual({ ok: true });
      expect(await dels()).toEqual([all[0]!, all[2]!]);
      expect(s.trashedSent("gmail").map((m) => m.id)).toEqual(["m00002"]);
    } finally {
      await s.stop();
    }
  });

  it("the poll leaves out an email that is in the Trash by the time it's read", async () => {
    const w = g({ labels: () => ["SENT", "TRASH"], history: () => ({ historyId: "11", history: [{ messagesAdded: [{ message: { id: "m00002", labelIds: ["SENT"] } }] }] }) });
    const c = await open(w.fetchImpl);
    await c.track(["ana@x.com"]);
    for (let i = 0; i < 80 && !w.calls.some((x) => x.url.includes("/messages/m00002?")); i++) await Bun.sleep(50);
    await Bun.sleep(20);
    expect(w.calls.some((x) => x.url.includes("/messages/m00002?"))).toBe(true);
    expect(await ids(c)).toEqual([]);
  });
});

describe("Gmail sign-out from Settings › Connections", () => {
  it("revokes at Google and forgets the session, even unstarted, and keeps the chats' cache and files", async () => {
    const dir = mkdtempSync(join(tmpdir(), "persons-gmail-out-"));
    try {
      writeFileSync(join(dir, "google-client.json"), JSON.stringify({ client_id: "cid", client_secret: "csecret" }));
      writeFileSync(join(dir, "gmail-account.json"), JSON.stringify({ version: 1, account: "me@x.com", refresh_token: { enc: "none", data: REFRESH }, history_id: "10", scopes: "" }));
      writeFileSync(join(dir, "gmail-cache.json"), JSON.stringify({ version: 1, conversations: {} }));
      const g = fakeGoogle();
      const conn = createGmail({ id: "gmail", kind: "gmail", section: "creators", dir, emit: () => {}, log: () => {}, openExternal: () => {} }, { fetch: g.fetchImpl });
      const st = await conn.signOut!();
      expect(st.status).toBe("signed-out");
      expect(g.calls.map((c) => [c.method, c.url])).toEqual([["POST", `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(REFRESH)}`]]);
      expect([existsSync(join(dir, "gmail-account.json")), existsSync(join(dir, "gmail-cache.json"))]).toEqual([false, true]);
      await conn.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Gmail for Hub's AI", () => {
  it("a fresh access token from this connection's own client while connected; none otherwise", async () => {
    const dir = mkdtempSync(join(tmpdir(), "persons-gmail-ai-"));
    try {
      writeFileSync(join(dir, "google-client.json"), JSON.stringify({ client_id: "cid", client_secret: "csecret" }));
      writeFileSync(join(dir, "gmail-account.json"), JSON.stringify({ version: 1, account: "me@x.com", refresh_token: { enc: "none", data: REFRESH }, history_id: "10", scopes: "" }));
      const g = fakeGoogle();
      const conn = createGmail({ id: "gmail", kind: "gmail", section: "creators", dir, emit: () => {}, log: () => {}, openExternal: () => {} }, { fetch: g.fetchImpl });
      await expect(conn.agentToken!()).rejects.toThrow("isn't connected");
      await conn.start();
      for (let i = 0; i < 50 && conn.state().status !== "connected"; i++) await Bun.sleep(5);
      expect(await conn.agentToken!()).toBe(ACCESS);
      const tokenCalls = g.calls.filter((c) => c.url.endsWith("/token"));
      expect(tokenCalls.every((c) => new URLSearchParams(String(c.body)).get("client_id") === "cid")).toBe(true);
      await conn.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
