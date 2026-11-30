// What only this PC and its owner's own phones may do: who this PC's owner is and what each PC may do here, its apps'
// accounts, and agents' requests for keys. A whole Hub on a temp folder and its own port; made-up phones, PCs, accounts
// and keys.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { patches } from "../packages/agents/src/index.ts";
import { apps, machines } from "../packages/mcp/src/index.ts";
import { type Call, emptyDirectory, newPeer, type Reply } from "../packages/net/src/index.ts";
import { blankChat, dataDir, secrets, settingsync, Store, wssettings } from "../packages/store/src/index.ts";
import { type RunningHub, startHub } from "../hub.ts";

let root: string;
let h: RunningHub;
let chat = { id: 0, gid: "" };
const saved = { ...process.env };
const PAIRED = "a".repeat(64);
const GONE = "b".repeat(64);
const MAIL = "private.account@example.com";
const KEY_NAME = "MADE_UP_PRIVATE_KEY";
const REASON = "a made-up private reason";

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "hts-owner-"));
  const port = await freePort();
  Object.assign(process.env, {
    HOME: join(root, "home"),
    XDG_DATA_HOME: join(root, "data"),
    XDG_STATE_HOME: join(root, "state"),
    XDG_CACHE_HOME: join(root, "cache"),
    XDG_RUNTIME_DIR: join(root, "run"),
    HARBOR_SOCK: join(root, "run", "hub.sock"),
    HARBOR_LISTEN: "127.0.0.1",
    HARBOR_NO_DISCOVERY: "1",
    HARBOR_TEST_NO_SIGNIN: "1",
    HUB_PERSONS_OFFLINE: "1",
    HUB_PERSONS_TOKENS: "file",
    HARBOR_FAKE_WHATSAPP: "linked",
  });
  // No desktop: nothing here may reach a real screen.
  for (const k of ["DISPLAY", "WAYLAND_DISPLAY", "HYPRLAND_INSTANCE_SIGNATURE", "SWAYSOCK", "XDG_CURRENT_DESKTOP", "XDG_SESSION_TYPE"]) delete process.env[k];
  for (const d of ["home", "run", "state"]) mkdirSync(join(root, d), { recursive: true });
  // Its own port, never a running Hub's.
  const seed = Store.open(dataDir());
  seed.set("hub_api_port", String(port));
  seed.set("api_enabled", "1");
  chat = seed.createChat({ ...blankChat(), role: "lead", name: "lead", title: "Asks" });
  seed.close();
  // A made-up Google client and account: nothing here calls Google.
  apps.saveGoogleClient("gmail", "1-made-up.apps.googleusercontent.com", "made-up");
  apps.writePrivate(apps.accountPath("gmail", MAIL), JSON.stringify(apps.blankCred({ access_token: "made-up", account: MAIL })));
  h = await startHub({ version: "9.9.9", hookPort: await freePort() });
  expect(h.hub.port).toBe(port);
  h.store.set("hub_devices", JSON.stringify([{ fp: PAIRED, name: "Pixel", token_sha256: "0".repeat(64), created: 1 }]));
  h.account.account = () => ({ id: "u_owner", email: "", name: "Owner", image: "", workspaces: [] }) as never;
  const phone = (token: string, account: string, fp = `fp-${token}`) => h.hub.tokens.push({ token, name: "", created: 1, group: fp, fp, account, account_name: token });
  phone("owner", "u_owner");
  phone("paired", `hub:${PAIRED}`, PAIRED);
  phone("mate", "u_mate");
  phone("unpaired", `hub:${GONE}`, GONE);
  phone("posing", `hub:${PAIRED}`, GONE);
  h.hub.mesh.peers.set("pc:mate", newPeer({ id: "pc:mate", name: "mate-pc", online: true }));
  // Nothing an answer says starts a turn here.
  h.engine.startTurn = () => {};
});

const ask = (id: string, kind: secrets.Ask["kind"] = "value"): secrets.Ask => ({ id, chat: chat.id, kind, names: [KEY_NAME], reason: REASON, agent: "lead", minutes: 5, how_to_get: "", env_file: "", env_var: "", at: 1, passed: false });
beforeEach(() => secrets.saveAsks(h.store, [ask("ask1")]));

afterAll(async () => {
  await h.stop();
  h.store.close();
  process.env = { ...saved };
  rmSync(root, { recursive: true, force: true });
});

type Caller = (method: string, path: string, body?: unknown) => Promise<Reply>;
const route = (method: string, path: string, body: unknown, over: Partial<Call>): Promise<Reply> => h.api.d.route({ method, path: path.split("/"), query: [], body, token: "", device: "", global: false, ...over });
const phone = (token: string): Caller => (method, path, body = null) => route(method, path, body, { token });
/** A call another PC forwards, saying it is the owner in every way it can. */
const forwarded: Caller = (method, path, body = null) =>
  h.mesh.d.app.route({
    method: "POST", path: ["mesh", "v1", "call"], query: [], token: "", device: "pc:mate", global: false, fp: "f-mate",
    body: { method, path: path.split("/"), body, via: "phone", acct: "u_owner", local: true, token: "owner", sender: "x", device: "x", who: "Owner", ctx: { v: 1, owner: "Owner", github: "ana" } },
  });
const window: Caller = (method, path, body = null) => h.call(method, path, undefined, body);
const OWNERS: [string, Caller][] = [["window", window], ["owner", phone("owner")], ["paired", phone("paired")]];
const OTHERS: [string, Caller][] = [["mate", phone("mate")], ["unpaired", phone("unpaired")], ["posing", phone("posing")], ["unknown", phone("nobody")], ["no origin", phone("")], ["forwarded", forwarded]];

const refused = async (what: string, method: string, path: string, body: unknown = null): Promise<void> => {
  for (const [who, call] of OTHERS) {
    const r = await call(method, path, body);
    expect([who, what, r.status]).toEqual([who, what, 403]);
    expect(Object.keys(r.body as object)).toEqual(["error"]);
    expect(JSON.stringify(r.body)).not.toMatch(new RegExp(`${MAIL}|${KEY_NAME}|${REASON}`));
  }
};

const POLICY = ["owner_name", "owner_github", "owner_suggested", "share_github", "share_files", "ctx_send", "profile"];
const policy = (): string => JSON.stringify([POLICY.map((k) => h.store.get(k)), [...machines.levels(h.store)]]);

test("who the owner is and what each PC may do here: changed by this PC and the owner's phones alone", async () => {
  const before = policy();
  for (const body of [{ github: "mate" }, { owner: "Mate" }, { share: { pc: "pc:mate", level: "full" } }, { share_github: true }, { send_context: true }, { op: "confirm" }, { op: "detect" }, {}])
    await refused(JSON.stringify(body), "PATCH", "v1/people", body);
  expect(policy()).toBe(before);
  const share = async (): Promise<string> => ((await window("GET", "v1/people")).body as { pcs: { id: string; share?: string }[] }).pcs.find((p) => p.id === "pc:mate")?.share ?? "none";
  h.hub.mesh.on = true;
  try {
    for (const [i, [who, call]] of OWNERS.entries()) {
      const level = ["read", "off", "edit"][i] ?? "read";
      expect([who, (await call("PATCH", "v1/people", { github: `ana${i}`, share: { pc: "pc:mate", level } })).status]).toEqual([who, 200]);
      expect([who, h.store.get("owner_github"), await share()]).toEqual([who, `ana${i}`, level]);
    }
    await refused("raise its own", "PATCH", "v1/people", { share: { pc: "pc:mate", level: "full" } });
    expect(await share()).toBe("edit");
  } finally {
    h.hub.mesh.on = false;
  }
});

test("what a chat runs with (its access, account, PC, and fast mode) is changed by this PC and the owner's phones alone", async () => {
  const at = `v1/chats/${chat.id}`;
  const repo = h.store.addRepo(join(root, "proj"));
  h.engine.reload();
  const now = (): string => JSON.stringify([((c) => [c?.access, c?.account, c?.model, c?.device])(h.engine.chat(chat.id)), h.engine.fast, h.store.get("fast_mode")]);
  const before = now();
  for (const body of [{ access: "plan" }, { account: "other" }, { device: "auto" }, { fast: true }, { model: "other" }, { effort: "low" }]) await refused(JSON.stringify(body), "PATCH", at, body);
  for (const command of ["plan", "default"]) await refused(`/${command}`, "POST", `${at}/slash`, { command }).catch((x) => {
    // (it has this access already: nothing to change)
    if (command !== "default") throw x;
  });
  await refused("pin", "POST", `${at}/pin`, { account: null });
  await refused("use another", "POST", `${at}/use_other`, {});
  await refused("continue on", "POST", `${at}/continue_on`, { account: "claude" });
  await refused("run on", "POST", `${at}/run_on`, {});
  await refused("project's pin", "POST", "v1/projects/do", { project: repo, act: "pin_account", account: null });
  await refused("fast, by the palette", "POST", "v1/palette/run", { id: "act:fast:on" });
  expect(now()).toBe(before);
  for (const [who, call] of OWNERS) {
    for (const access of ["plan", "full"]) {
      expect([who, (await call("PATCH", at, { access })).status]).toEqual([who, 200]);
      expect<unknown>(h.engine.chat(chat.id)?.access).toBe(access);
    }
    expect([who, (await call("POST", `${at}/slash`, { command: "plan" })).status]).toEqual([who, 200]);
    expect<unknown>(h.engine.chat(chat.id)?.access).toBe("plan");
    expect((await call("POST", `${at}/slash`, { command: "default" })).status).toBe(200);
    for (const what of ["pin", "use_other", "continue_on", "run_on"]) expect([who, what, (await call("POST", `${at}/${what}`, {})).status === 403]).toEqual([who, what, false]);
  }
});

test("a patch is trusted, and its commands run, by this PC and the owner's phones alone; a message and reading it stay", async () => {
  const own = h.store.createChat({ ...blankChat(), role: "lead", name: "lead", title: "Patches" });
  h.engine.reload();
  const at = `v1/chats/${own.id}/patches`;
  const dir = join(root, "home", ".hub", "patches");
  const ran = join(root, "ran");
  mkdirSync(dir, { recursive: true });
  const src = `export default { name: "Made up", actions: [{ title: "Run", run: ${JSON.stringify(`echo x >> ${ran}`)} }, { title: "Say", prompt: "hello" }] };\n`;
  writeFileSync(join(dir, "made-up.ts"), src);
  const id = patches.hashOf(src).slice(0, 16);
  const trusted = (): boolean => patches.isTrusted(h.store, patches.hashOf(src));
  for (const trust of [true, false]) {
    patches.untrust(h.store, patches.hashOf(src));
    if (!trust) patches.trust(h.store, patches.hashOf(src));
    await refused(`trust ${trust}`, "POST", `${at}/${id}/trust`, { trust });
    // (in other pieces, as routes join them)
    for (const path of [["v1", `chats/${own.id}/patches/${id}/trust`], ["v1/chats", String(own.id), "patches", id, "trust"]])
      expect((await route("POST", "", { trust }, { token: "mate", path })).status).toBeGreaterThanOrEqual(400);
    expect(trusted()).toBe(!trust);
  }
  type Shelf = { buttons: { id: string; kind: string }[] };
  for (const [who, call] of OWNERS) {
    expect([who, (await call("POST", `${at}/${id}/trust`, { trust: false })).status, trusted()]).toEqual([who, 200, false]);
    expect([who, (await call("POST", `${at}/${id}/trust`, {})).status, trusted()]).toEqual([who, 200, true]);
  }
  const shelf = async (call: Caller): Promise<Record<string, string>> => Object.fromEntries(((await call("GET", at)).body as unknown as Shelf).buttons.map((b) => [b.kind, b.id]));
  const b = await shelf(window);
  await refused("command", "POST", `${at}/buttons/${b.command}`, {});
  expect(existsSync(ran)).toBe(false);
  for (const [who, call] of OTHERS.filter(([w]) => ["mate", "forwarded"].includes(w))) {
    expect([who, await shelf(call)]).toEqual([who, b]);
    expect([who, (await call("POST", `${at}/buttons/${b.message}`, {})).status]).toEqual([who, 200]);
  }
  let n = 0;
  for (const [who, call] of OWNERS) {
    expect([who, (await call("POST", `${at}/buttons/${b.command}`, {})).status]).toEqual([who, 200]);
    expect(readFileSync(ran, "utf8")).toBe("x\n".repeat(++n));
  }
});

test("another PC gets this screen only when its connection's key is the owner's account's, whatever id it has", async () => {
  const pc = (id: string, fp: string, owner: string) => ({ id, fp, owner, name: id, owner_name: "", addrs: [], seen: 0, version: "" });
  const was = h.account.directory;
  h.account.directory = () => ({ ...emptyDirectory(), peers: [pc("pc:own", "f-own", "u_owner"), pc("pc:mate", "f-mate", "u_mate"), pc("pc:own", "f-copy", "u_mate"), pc("pc:two", "f-two", "u_owner"), pc("pc:two", "f-two", "u_mate")] }) as never;
  const ask = async (device: string, fp: string | undefined): Promise<string> => {
    // (with the screen allowed, it's answered that there's none; the action isn't one either)
    const r = await h.mesh.d.app.route({ method: "POST", path: ["mesh", "v1", "tool"], query: [], body: { tool: "computer", args: { action: "made up" }, fp: "f-own", account: "u_owner" }, token: "", device, global: false, ...(fp === undefined ? {} : { fp }) });
    return JSON.stringify(r.body);
  };
  try {
    for (const [id, fp] of [["pc:own", "f-mate"], ["pc:own", "f-copy"], ["pc:own", ""], ["pc:own", undefined], ["pc:own", "unlisted"], ["pc:mate", "f-mate"], ["pc:two", "f-two"]] as const) expect([id, fp, (await ask(id, fp)).includes("same account")]).toEqual([id, fp, true]);
    expect(await ask("pc:own", "f-own")).not.toContain("same account");
    const me = h.account.account;
    h.account.account = () => null as never;
    expect(await ask("pc:own", "f-own")).toContain("same account");
    h.account.account = me;
  } finally {
    h.account.directory = was;
  }
});

test("chats and projects move, or are handed on, only for the owner and their own PCs; projects come only from those", async () => {
  const me = h.store.get("owner_github");
  h.store.set("owner_github", "ana");
  const peers = h.hub.mesh.peers;
  peers.set("pc:own", newPeer({ id: "pc:own", name: "own", online: true, fp: "f-own", github: "Ana" }));
  peers.set("pc:other", newPeer({ id: "pc:other", name: "other", online: true, fp: "f-other", github: "sam" }));
  const c = h.store.createChat({ ...blankChat(), role: "lead", name: "lead", title: "Moves" });
  h.engine.reload();
  const at = `v1/chats/${c.id}`;
  const via = (device: string, fp: string | undefined) => (path: string, body: unknown): Promise<Reply> =>
    h.mesh.d.app.route({
      method: "POST", path: ["mesh", "v1", "call"], query: [], token: "", device, global: false, ...(fp === undefined ? {} : { fp }),
      body: { method: "POST", path: path.split("/"), body, via: "phone", acct: "u_owner", sender: "x", device: "x", who: "Owner", ctx: { v: 1, owner: "Ana", github: "ana" } },
    });
  const moves: [string, unknown][] = [[`${at}/move_pc`, { pc: "pc:other" }], ["v1/projects/move", { project: 1, pc: "pc:other" }], [`${at}/handoff`, { to: "pc:own" }]];
  const bad = [["pc:other", "f-other"], ["pc:own", "f-other"], ["pc:own", ""], ["pc:own", undefined], ["pc:none", "f-none"]] as const;
  try {
    for (const [path, body] of moves) {
      await refused(path, "POST", path, body);
      for (const [device, fp] of bad) expect([path, device, fp, (await via(device, fp)(path, body)).status]).toEqual([path, device, fp, 403]);
    }
    const project = h.mesh.d.project as unknown as { route(p: string, s: string, b: unknown, fp: string): Promise<Reply>; piece(p: string, m: string, st: number, sq: number, d: Buffer, fp: string): Promise<Reply> };
    for (const [device, fp] of bad) {
      for (const s of ["check", "begin", "status", "apply", "finish", "settle"]) expect([s, device, fp, (await project.route(device, s, {}, fp as string)).status]).toEqual([s, device, fp, 403]);
      expect((await project.piece(device, "m", 0, 0, Buffer.from(""), fp as string)).status).toBe(403);
    }
    // The owner's other PC, as Hub tells it today, still may, but only takes a chat for itself.
    expect((await project.route("pc:own", "status", { move: "made-up" }, "f-own")).status).toBe(404);
    for (const [path, body] of moves.slice(0, 2)) {
      expect([path, (await via("pc:own", "f-own")(path, body)).status === 403]).toEqual([path, false]);
      for (const [who, call] of OWNERS) expect([who, path, (await call("POST", path, body)).status === 403]).toEqual([who, path, false]);
    }
    expect((await via("pc:own", "f-own")(`${at}/handoff`, { to: "pc:other" })).body).toEqual({ error: "a PC takes a chat over only for itself" });
    expect(JSON.stringify((await via("pc:own", "f-own")(`${at}/handoff`, { to: "pc:own" })).body)).not.toContain("only for itself");
  } finally {
    peers.delete("pc:own");
    peers.delete("pc:other");
    if (me === null) h.store.del("owner_github");
    else h.store.set("owner_github", me);
  }
});

test("Hub's accounts and where they're used are read and changed by this PC and the owner's phones alone", async () => {
  await refused("connections", "GET", "v1/connections");
  for (const what of ["rename", "uses", "default", "remove", "restore"]) await refused(what, "POST", `v1/connections/acc_x/${what}`, { label: "x", uses: {}, place: "persons:stores", expect: "" });
  await refused("removal", "GET", "v1/connections/acc_x/removal");
  // the phone's Settings: the section only for the owner's phones, its taps refused to anyone else
  const sections = async (call: Caller): Promise<string[]> => ((await call("POST", "v1/ui/settings", {})).body as { sections: { id: string }[] }).sections.map((x) => x.id);
  for (const [who, call] of OTHERS.filter(([w]) => w !== "forwarded")) {
    expect([who, (await sections(call)).some((id) => id.startsWith("connections"))]).toEqual([who, false]);
    for (const act of ["conn_remove:gmail:x@example.com", "conn_add:whatsapp", "conn_add_cancel", "conn_reconnect:x"]) expect([who, act, (await call("POST", "v1/ui/settings/do", { act, value: "" })).status]).toEqual([who, act, 403]);
  }
  for (const [who, call] of OWNERS.filter(([w]) => w !== "window")) expect([who, (await sections(call)).includes("connections_discord")]).toEqual([who, true]);
  for (const [who, call] of OWNERS) {
    const r = await call("GET", "v1/connections");
    expect([who, r.status]).toEqual([who, 200]);
    expect("ai" in (r.body as object)).toBe(false);
  }
});

test("nothing a PC shares with the others changes them", () => {
  expect(settingsync.KEYS.filter(([, c]) => c === "workspace").map(([k]) => k)).toEqual(["voice_cleanup"]);
  const before = h.store.get("owner_github");
  wssettings.adopt(h.store, { owner_github: { v: "mate", at: Date.now() * 2 }, settings: { owner_github: ["mate", Date.now() * 2] } });
  expect(h.store.get("owner_github")).toBe(before);
});

test("the apps' accounts are read and changed by this PC and the owner's phones alone", async () => {
  for (const app of ["gmail", "discord", "whatsapp", "anything-new"]) await refused(`read ${app}`, "GET", `v1/apps/${app}`);
  for (const [path, body] of [
    ["gmail/start", { redirect_uri: "http://127.0.0.1:9/" }], ["gmail/finish", { state: "x", code: "y" }], ["gmail/code", { code: "y" }], ["gmail/default", { email: MAIL }], ["gmail/signout", { email: MAIL }],
    ["discord/signin", { accept: true }], ["discord/cancel", {}], ["discord/signout", {}], ["whatsapp/link", { accept: true }], ["whatsapp/cancel", {}], ["whatsapp/signout", {}], ["anything/new", {}],
  ] as const) await refused(path, "POST", `v1/apps/${path}`, body);
  await refused("all", "GET", "v1/apps");
  expect(apps.googleAccounts("gmail")).toEqual([MAIL]);
  for (const [who, call] of OWNERS) {
    const r = await call("GET", "v1/apps/gmail");
    expect([who, r.status, JSON.stringify(r.body).includes(MAIL)]).toEqual([who, 200, true]);
    for (const app of ["discord", "whatsapp"]) expect([who, app, (await call("GET", `v1/apps/${app}`)).status]).toEqual([who, app, 200]);
  }
});

test("the owner's phone signs in to Google with its one-time state; a made-up or used one is refused", async () => {
  const call = phone("paired");
  const r = await call("POST", "v1/apps/gmail/start", { redirect_uri: "http://127.0.0.1:9/" });
  const { url, state } = r.body as { url: string; state: string };
  expect([r.status, new URL(url).searchParams.get("state") === state]).toEqual([200, true]);
  for (let i = 0; i < 2; i++) expect((await call("POST", "v1/apps/gmail/finish", { state: "made-up", code: "x" })).body).toEqual({ error: "That sign-in expired: start again." });
  await refused("someone else's finish of it", "POST", "v1/apps/gmail/finish", { state, code: "x" });
});

test("requests for keys are seen and answered by this PC and the owner's phones alone", async () => {
  await refused("list", "GET", "v1/secrets/asks");
  await refused("anything under it", "GET", "v1/secrets");
  for (const body of [{ value: "made-up-value" }, { span: { kind: "minutes", minutes: 5 } }, { deny: true }, { dismiss: true }, {}]) await refused(JSON.stringify(body), "POST", "v1/secrets/asks/ask1", body);
  expect([secrets.loadAsks(h.store).length, secrets.load().length, secrets.loadGrants(h.store).length]).toEqual([1, 0, 0]);
  for (const [who, call] of OWNERS) {
    secrets.saveAsks(h.store, [ask("ask1")]);
    expect([who, JSON.stringify((await call("GET", "v1/secrets/asks")).body).includes(KEY_NAME)]).toEqual([who, true]);
    expect([who, (await call("POST", "v1/secrets/asks/ask1", { value: "made-up-value", span: { kind: "minutes", minutes: 5 } })).status]).toEqual([who, 200]);
    expect([who, secrets.load().map((s) => s.name), secrets.loadGrants(h.store).map((g) => g.name)]).toEqual([who, [KEY_NAME], [KEY_NAME]]);
    secrets.put(KEY_NAME, null);
    secrets.saveGrants(h.store, []);
    secrets.saveAsks(h.store, [ask("ask2", "use")]);
    expect([who, (await call("POST", "v1/secrets/asks/ask2", { deny: true })).status, secrets.loadAsks(h.store)]).toEqual([who, 200, []]);
  }
});

test("a chat's status names the key only to them; another PC sees that one waits, and may only say no", async () => {
  type Status = { status: { asks: { id: string; text: string; reason: string }[] } };
  for (const [who, call] of OWNERS) {
    const s = (await call("GET", `v1/chats/${chat.id}/items`)).body as Status;
    expect([who, s.status.asks[0]?.text.includes(KEY_NAME), s.status.asks[0]?.reason]).toEqual([who, true, REASON]);
  }
  for (const [who, call] of OTHERS) {
    const s = ((await call("GET", `v1/chats/${chat.id}/items`)).body as Status).status;
    expect([who, s.asks.map((a) => [a.id, a.text, a.reason])]).toEqual([who, [["ask1", "A key is asked for", ""]]]);
    // Nothing else in it says more (what's said in the chat itself is the chat's, as always).
    expect([who, JSON.stringify(s).includes(KEY_NAME), JSON.stringify(s).includes(REASON)]).toEqual([who, false, false]);
  }
  // What other PCs copy: a card with nothing of the request in it.
  const { chats } = await h.mesh.d.app.chats(0, true);
  const copied = JSON.stringify([(h.mesh.d.app.items(chat.id, 0) as { status?: unknown } | null)?.status ?? null, chats]);
  expect([copied.includes("ask1"), copied.includes(KEY_NAME), copied.includes(REASON)]).toEqual([true, false, false]);
  // Its Deny, the one thing that goes through another PC: no key, no use, and nothing said but that it's done.
  for (const body of [{ ask: "nope" }, { ask: "nope", value: "made-up-value", span: { kind: "minutes", minutes: 5 } }]) expect((await forwarded("POST", `v1/chats/${chat.id}/dismiss_ask`, body)).status).toBe(404);
  for (const who of ["mate", "unpaired", "nobody"]) expect((await phone(who)("POST", `v1/chats/${chat.id}/dismiss_ask`, { ask: "ask1" })).status).toBe(403);
  expect(secrets.loadAsks(h.store).length).toBe(1);
  expect(await forwarded("POST", `v1/chats/${chat.id}/dismiss_ask`, { ask: "ask1", value: "made-up-value", span: { kind: "minutes", minutes: 5 } })).toEqual({ status: 200, body: { ok: true } });
  expect([secrets.loadAsks(h.store), secrets.load(), secrets.loadGrants(h.store)]).toEqual([[], [], []]);
  for (const who of ["owner", "paired"]) {
    secrets.saveAsks(h.store, [ask("ask3")]);
    expect((await phone(who)("POST", `v1/chats/${chat.id}/dismiss_ask`, { ask: "ask3" })).status).toBe(200);
  }
});

test("while a chat is limited, its agent has no keys, not even one allowed before; once it's the owner's again, it does", async () => {
  secrets.put(KEY_NAME, { name: KEY_NAME, value: "made-up-value", description: "", updated: 1 });
  secrets.saveGrants(h.store, [{ chat: chat.id, name: KEY_NAME, until: Math.floor(Date.now() / 1000) + 600 }]);
  const tool = (name: string, args: object): Promise<string> => h.engine.tool(chat.id, name, args);
  expect(await tool("list_secrets", {})).toContain(KEY_NAME);
  h.engine.host.adopt?.(chat.id, { peer: "pc:mate", name: "mate", ctx: null, fp: "f-mate" });
  try {
    for (const [name, args] of [
      ["list_secrets", {}], ["request_secret", { name: KEY_NAME, reason: "r" }], ["request_secret_access", { names: [KEY_NAME], reason: "r", minutes: 5 }],
      ["run_with_secrets", { command: `printenv ${KEY_NAME}`, secrets: [KEY_NAME] }], ["write_secret_to_env", { name: KEY_NAME, file: ".env", reason: "r" }],
    ] as const) {
      const said = await tool(name, args).catch((e: Error) => `refused: ${e.message}`);
      expect([name, said.startsWith("refused:"), said.includes(KEY_NAME)]).toEqual([name, true, false]);
    }
    expect(secrets.loadAsks(h.store).map((a) => a.id)).toEqual(["ask1"]);
  } finally {
    h.engine.host.limitSettled?.(chat.id);
    h.engine.host.adopt?.(chat.id, null);
  }
  expect(await tool("list_secrets", {})).toContain(KEY_NAME);
});

test("the agents' account tools: this PC's own chats over its own socket alone; a guest's, limited or unknown chat gets none", async () => {
  const GATE = "This chat gets no account tools";
  const own = h.store.createChat({ ...blankChat(), role: "lead", name: "lead", title: "Accounts" });
  h.engine.reload();
  const body = (c: number) => ({ tool: "discord_status", args: {}, chat: c });
  // the window (this PC itself) for its own chat: past the gate (Persons answers, whatever it has)
  for (const path of ["v1/persons/agent/discord", "v1/persons/agent/gmail"]) expect(JSON.stringify((await window("POST", path, body(own.id))).body)).not.toContain(GATE);
  // anyone else, even the owner's own phone, and any forwarded call: refused
  for (const [who, call] of [...OTHERS, ["owner", phone("owner")] as [string, Caller]]) expect([who, (await call("POST", "v1/persons/agent/discord", body(own.id))).status]).toEqual([who, 403]);
  // a chat that isn't here, and one another PC's person wrote in (limited)
  expect(JSON.stringify((await window("POST", "v1/persons/agent/discord", body(987654))).body)).toContain(GATE);
  const guest = h.store.createChat({ ...blankChat(), role: "lead", name: "lead", title: "Guest's" });
  h.engine.reload();
  h.engine.host.adopt?.(guest.id, { peer: "pc:mate", name: "mate-pc", ctx: { v: 1, github: "mate" }, fp: "f-mate" });
  expect(h.engine.host.limitOf?.(h.engine.chat(guest.id)!)).not.toBeNull();
  const r = await window("POST", "v1/persons/agent/gmail", body(guest.id));
  expect([r.status, JSON.stringify(r.body)]).toEqual([403, expect.stringContaining(GATE)]);
});
