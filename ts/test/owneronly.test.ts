// What only this PC and its owner's own phones may do: who this PC's owner is and what each PC may do here, its apps'
// accounts, and agents' requests for keys. A whole Hub on a temp folder and its own port; made-up phones, PCs, accounts
// and keys.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apps, machines } from "../packages/mcp/src/index.ts";
import { type Call, newPeer, type Reply } from "../packages/net/src/index.ts";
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

test("nothing a PC shares with the others changes them", () => {
  expect(settingsync.KEYS.filter(([, c]) => c === "workspace").map(([k]) => k)).toEqual(["voice_cleanup"]);
  const before = h.store.get("owner_github");
  wssettings.adopt(h.store, { owner_github: { v: "mate", at: Date.now() * 2 }, settings: { owner_github: ["mate", Date.now() * 2] } });
  expect(h.store.get("owner_github")).toBe(before);
});
