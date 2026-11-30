// Pairing a phone starts, is listed and is undone only from this PC itself (its window, and `hub pair` over the control
// socket), by where a call came from. A whole Hub on a temp folder and its own port, with made-up phones and PCs.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { control } from "../packages/mcp/src/index.ts";
import { type Call, generateIdentity, http, jsonBody, type Reply, setHello } from "../packages/net/src/index.ts";
import { dataDir, single, Store } from "../packages/store/src/index.ts";
import { type RunningHub, startHub } from "../hub.ts";

let root: string;
let h: RunningHub;
let port = 0;
let socket: { stop(): void } | undefined;
const saved = { ...process.env };
const KEPT = "a".repeat(64);
const DEVICES = JSON.stringify([{ fp: KEPT, name: "Pixel", token_sha256: "0".repeat(64), created: 1 }]);

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "hts-pair-"));
  port = await freePort();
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
  });
  for (const d of ["home", "run", "state"]) mkdirSync(join(root, d), { recursive: true });
  // Its own port, never a running Hub's.
  const seed = Store.open(dataDir());
  seed.set("hub_api_port", String(port));
  seed.set("api_enabled", "1");
  seed.close();
  h = await startHub({ version: "9.9.9", hookPort: await freePort() });
  expect(h.hub.port).toBe(port);
  // The control socket as the app serves it (run.ts).
  const call = h.call;
  socket = control.startSocket({ path: join(root, "run", "pair.sock"), send: () => {}, api: (method, path, body) => call(method, path.replace(/^\/+/, ""), undefined, body) });
  h.hub.tokens.push({ token: "phone", name: "", created: 1, group: KEPT, fp: KEPT, account: `hub:${KEPT}`, account_name: "Pixel" });
});

beforeEach(() => h.store.set("hub_devices", DEVICES));

afterAll(async () => {
  socket?.stop();
  await h.stop();
  h.store.close();
  process.env = { ...saved };
  rmSync(root, { recursive: true, force: true });
});

const ROUTES: [string, string[], unknown][] = [
  ["POST", ["v1", "pair", "start"], {}],
  ["GET", ["v1", "pair", "devices"], null],
  ["POST", ["v1", "pair", "revoke"], { fp: KEPT }],
  ["POST", ["v1", "pair", "anything-new"], {}],
  // The same routes, their path in other pieces.
  ["POST", ["v1", "pair/start"], {}],
  ["GET", ["v1", "pair/devices"], null],
  ["POST", ["v1", "pair/revoke"], { fp: KEPT }],
];

const refused = async (who: string, call: (method: string, path: string[], body: unknown) => Promise<Reply>): Promise<void> => {
  for (const [method, path, body] of ROUTES) {
    const r = await call(method, path, body);
    expect([who, method, path, r.status]).toEqual([who, method, path, 403]);
    expect(Object.keys(r.body as object)).toEqual(["error"]);
  }
  expect(h.store.get("hub_devices")).toBe(DEVICES);
};

test("a call another PC forwards is refused, whoever it says it's from", async () => {
  for (const [via, acct] of [["pc", ""], ["phone", "u_owner"]] as const)
    await refused(`forwarded ${via}`, (method, path, body) =>
      h.mesh.d.app.route({ method: "POST", path: ["mesh", "v1", "call"], query: [], body: { method, path, body, via, acct, local: true, from: null, token: "" }, token: "", device: "pc:other", global: false }),
    );
});

test("a phone is refused, also a paired one; so is a call that doesn't say where it came from", async () => {
  const route = (over: Partial<Call>) => (method: string, path: string[], body: unknown) => h.api.d.route({ method, path, query: [], body, token: "", device: "", global: false, ...over });
  await refused("phone", route({ token: "phone" }));
  await refused("unknown", route({}));
});

const identity = () => generateIdentity();
const pcFp = (): string => h.api.d.id()?.fp ?? "";
const pair = async (code: string, id: ReturnType<typeof identity>): Promise<[number, { token?: string }]> => {
  setHello("phone", "New phone", id);
  return (await http({ addr: `127.0.0.1:${port}`, fp: pcFp() }, "POST", "/v1/pair", jsonBody({ code, name: "New phone" }), 5000)) as [number, { token?: string }];
};

test("this PC starts pairing, a phone uses the code once over TLS, then this PC lists and removes it", async () => {
  const ways: [string, (m: string, p: string, b?: unknown) => Promise<{ status: number; body: unknown }>][] = [
    ["window", (m, p, b) => h.call(m, p, undefined, b)],
    [
      "hub pair",
      async (method, path, body) => {
        const r = await single.apiCall({ method, path, body }, { HARBOR_SOCK: join(root, "run", "pair.sock") }, 5000);
        if (r === null) throw new Error("no answer");
        return r;
      },
    ],
  ];
  for (const [who, ask] of ways) {
    h.store.set("hub_devices", DEVICES);
    const started = await ask("POST", "v1/pair/start");
    expect([who, started.status]).toEqual([who, 200]);
    const { code } = started.body as { code: string };
    const id = identity();
    expect((await pair("WRONGCODE2", id))[0]).toBe(401);
    const [status, body] = await pair(code, id);
    expect([who, status, body.token?.startsWith("hubd_")]).toEqual([who, 200, true]);
    // Paired by its key: it reads what's its owner's. The code is used up.
    const dest = { addr: `127.0.0.1:${port}`, fp: pcFp() };
    expect((await http(dest, "GET", "/v1/routine/pending", null, 5000))[0]).toBe(200);
    expect((await pair(code, identity()))[0]).toBe(401);
    const list = ((await ask("GET", "v1/pair/devices")).body as { devices: { fp: string; name: string }[] }).devices;
    expect(list.map((d) => [d.fp, d.name])).toEqual([[KEPT, "Pixel"], [id.fp, "New phone"]]);
    expect((await ask("POST", "v1/pair/revoke", { fp: id.fp })).body).toEqual({ removed: true });
    expect(h.store.get("hub_devices")).toBe(DEVICES);
    setHello("phone", "New phone", id);
    expect((await http(dest, "GET", "/v1/routine/pending", null, 5000))[0]).toBe(401);
  }
});
