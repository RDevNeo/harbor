// Hub's tabs (Persons, Routine, Collector) are this PC's owner's: someone else's phone, or another PC's forwarded call,
// gets none of their routes. A whole Hub on a temp folder, with made-up phones; no account, no network.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Call, Reply } from "../packages/net/src/index.ts";
import { blankChat, dataDir, Store } from "../packages/store/src/index.ts";
import { type RunningHub, startHub } from "../hub.ts";
import { TAB_ENGINES } from "../tabs/index.ts";

let root: string;
let h: RunningHub;
let port = 0;
const saved = { ...process.env };
const PAIRED = "a".repeat(64);
const GONE = "b".repeat(64);

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "hts-tabs-"));
  port = await freePort();
  Object.assign(process.env, {
    HOME: join(root, "home"),
    XDG_DATA_HOME: join(root, "data"),
    XDG_STATE_HOME: join(root, "state"),
    XDG_CACHE_HOME: join(root, "cache"),
    XDG_RUNTIME_DIR: join(root, "run"),
    HARBOR_SOCK: join(root, "run", "harbor.sock"),
    HARBOR_LISTEN: "127.0.0.1",
    HARBOR_NO_DISCOVERY: "1",
    HARBOR_TEST_NO_SIGNIN: "1",
    HUB_PERSONS_OFFLINE: "1",
    HUB_PERSONS_TOKENS: "file",
  });
  for (const d of ["home", "run", "state"]) mkdirSync(join(root, d), { recursive: true });
  // Its own port, never a running Hub's.
  const seed = Store.open(dataDir());
  seed.set("hub_api_port", String(port));
  seed.set("api_enabled", "1");
  seed.close();
  h = await startHub({ version: "9.9.9", hookPort: await freePort() });
  h.store.set("hub_devices", JSON.stringify([{ fp: PAIRED, name: "Pixel", token_sha256: "0".repeat(64), created: 1 }]));
  // This PC is signed in as u_owner.
  h.account.account = () => ({ id: "u_owner", email: "", name: "Owner", image: "", workspaces: [] }) as never;
  const phone = (token: string, account: string, fp = `fp-${token}`) => h.hub.tokens.push({ token, name: "", created: 1, group: fp, fp, account, account_name: "x" });
  phone("owner", "u_owner");
  phone("mate", "u_mate");
  phone("paired", `hub:${PAIRED}`, PAIRED);
  phone("unpaired", `hub:${GONE}`, GONE);
  // Says it is a paired phone, with another key.
  phone("posing", `hub:${PAIRED}`, GONE);
  phone("old", "");
});

afterAll(async () => {
  await h.stop();
  h.store.close();
  process.env = { ...saved };
  rmSync(root, { recursive: true, force: true });
});

const ROUTES = ["v1/persons/unread", "v1/routine/pending", "v1/collector/unread"];
const ask = (token: string, path: string, over: Partial<Call> = {}): Promise<Reply> =>
  h.api.d.route({ method: "GET", path: path.split("/"), query: [], body: null, token, device: "", global: false, ...over });

test("every tab has a route here", () => {
  expect(ROUTES.map((r) => r.split("/")[1]).sort()).toEqual(TAB_ENGINES.map((t) => t.id).sort());
});

test("this Hub is on its own port", () => {
  expect(h.hub.port).toBe(port);
});

test("the window and the owner's phones (signed in, paired here, or from before accounts) reach every tab", async () => {
  for (const r of ROUTES) {
    expect((await h.call("GET", r)).status).toBe(200);
    for (const t of ["owner", "paired", "old"]) expect([t, r, (await ask(t, r)).status]).toEqual([t, r, 200]);
  }
});

test("someone else's phone, an unpaired one and an unknown one reach none, whatever the call", async () => {
  for (const t of ["mate", "unpaired", "posing", "nobody"]) {
    for (const r of [...ROUTES, "v1/persons/state", "v1/routine/coach", "v1/collector", "v1/persons/no-such"]) {
      for (const method of ["GET", "POST", "PUT", "DELETE"]) {
        const a = await ask(t, r, { method });
        expect([t, method, r, a.status]).toEqual([t, method, r, 403]);
      }
    }
  }
  expect(JSON.stringify((await ask("mate", ROUTES[0] ?? "")).body)).toContain("owner");
});

test("while this PC is signed out, a phone's account proves nothing; a paired phone still works", async () => {
  const was = h.account.account;
  h.account.account = () => null;
  try {
    for (const r of ROUTES) {
      expect((await ask("owner", r)).status).toBe(403);
      expect((await ask("paired", r)).status).toBe(200);
    }
  } finally {
    h.account.account = was;
  }
});

test("a call another PC forwards reaches no tab, whoever it says wrote it; its chat calls still work", async () => {
  const forward = (path: string[], via: string, acct: string): Promise<Reply> =>
    h.mesh.d.app.route({ method: "POST", path: ["mesh", "v1", "call"], query: [], body: { method: "GET", path, body: null, via, acct, sender: "x", device: "", who: "", dev: "" }, token: "", device: "pc:mate", global: false });
  for (const [via, acct] of [["pc", ""], ["pc", "u_owner"], ["phone", "u_owner"], ["phone", "u_mate"]] as const) {
    for (const r of ROUTES) expect([via, acct, r, (await forward(r.split("/"), via, acct)).status]).toEqual([via, acct, r, 403]);
  }
  expect((await forward(["v1", "state"], "pc", "")).status).toBe(200);
});

test("someone else's phone keeps what isn't a tab's", async () => {
  expect((await ask("mate", "v1/state")).status).toBe(200);
  expect((await ask("mate", "v1/projects/unread")).status).toBe(200);
});

test("over the phone API: a phone from before accounts still reads a tab", async () => {
  const out = await new Promise<string>((resolve, reject) => {
    const c = connect(port, "127.0.0.1", () => c.write("GET /v1/routine/pending HTTP/1.1\r\nAuthorization: Bearer old\r\nConnection: close\r\n\r\n"));
    let t = "";
    c.on("data", (d: Buffer) => (t += d.toString()));
    c.on("error", reject);
    c.on("close", () => resolve(t));
  });
  expect(out).toContain("\"pending\"");
});

test("the engine has the guests' rules, with people told apart by their PC's key as the account service lists it", () => {
  const host = h.engine.host;
  for (const k of ["adopt", "limitOf", "limit", "limitFrom", "limitSettled", "limitFree"] as const) expect([k, typeof host[k]]).toEqual([k, "function"]);
  const was = h.account.directory;
  const pc = (fp: string, owner: string) => ({ fp, id: "pc:same", name: "", addrs: [], owner, owner_name: "", seen: 0, version: "" });
  h.account.directory = () => ({ at: 0, workspaces: [], peers: [pc("k1", "u_sam"), pc("k2", "u_kim"), pc("k3", "u_sam"), pc("k3", "u_kim")] }) as never;
  try {
    const key = (fp: string): string | undefined => {
      const c = h.store.createChat({ ...blankChat(), role: "lead", name: "lead", title: fp });
      h.engine.reload();
      host.adopt?.(c.id, { peer: "pc:same", name: "x", ctx: { v: 1, github: "x" }, fp });
      const now = h.engine.chat(c.id);
      return now ? host.limitOf?.(now)?.key : undefined;
    };
    expect(["k1", "k2", "k3", "k4", ""].map(key)).toEqual(["a:u_sam", "a:u_kim", "k:k3", "k:k4", ""]);
  } finally {
    h.account.directory = was;
  }
});
