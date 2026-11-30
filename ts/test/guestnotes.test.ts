// A person's messages (Persons) notify only this PC's owner's phones, by the tabs' rule (guest.ts `ownersCall`). A whole
// Hub on a temp folder and its own port, with made-up phones and messages.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateIdentity, http, jsonBody, setHello } from "../packages/net/src/index.ts";
import { dataDir, Store } from "../packages/store/src/index.ts";
import { type RunningHub, startHub } from "../hub.ts";
import type { TabEngineCtx } from "../tabs/api.ts";
import { TAB_ENGINES } from "../tabs/index.ts";

let root: string;
let h: RunningHub;
let port = 0;
let tab: TabEngineCtx | undefined;
const saved = { ...process.env };
const pixel = generateIdentity();
const routine = TAB_ENGINES.find((t) => t.id === "routine");
const start = routine?.start;

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "hts-notes-"));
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
  // What Persons calls when someone writes, as the hub gives it to every tab.
  if (routine) routine.start = (c) => ((tab = c), start?.(c));
  h = await startHub({ version: "9.9.9", hookPort: await freePort() });
  expect(h.hub.port).toBe(port);
  h.store.set("hub_devices", JSON.stringify([{ fp: pixel.fp, name: "Pixel", token_sha256: "0".repeat(64), created: 1 }]));
  h.account.account = () => ({ id: "u_owner", email: "", name: "Owner", image: "", workspaces: [] }) as never;
  const phone = (token: string, account: string, fp = `fp-${token}`) => h.hub.tokens.push({ token, name: "", created: 1, group: fp, fp, account, account_name: "x" });
  phone("owner", "u_owner");
  phone("mate", "u_mate");
  phone("unpaired", `hub:${"b".repeat(64)}`, "b".repeat(64));
  phone("old", "");
});

afterAll(async () => {
  if (routine && start) routine.start = start;
  await h.stop();
  h.store.close();
  process.env = { ...saved };
  rmSync(root, { recursive: true, force: true });
});

const SECRET = "the made-up private message";
interface Got { notes: { kind: string; key: string; body: string }[]; last: number }
const alive = async (token: string, since: number, wait = 0): Promise<Got> => (await h.api.alive(token, { since, wait_ms: wait })) as unknown as Got;
let n = 0;
const wrote = (): void => {
  n++;
  tab?.notePerson?.({ id: `p${n}`, name: "Private Name", section: "stores", account: "stores:1", channel: "discord", pic: "", color: "#000000", lines: [{ id: `m${n}`, text: SECRET, at: 1 }] });
};
const private_ = (g: unknown): boolean => /private message|Private Name|"person|person:p/.test(JSON.stringify(g));

test("only the owner's phones hear of a person's messages, and that they were read", async () => {
  const from = (await alive("owner", 0)).last;
  wrote();
  tab?.seenPerson?.(`p${n}`);
  tab?.notify?.("run", "Routine", "something of everyone's");
  for (const t of ["owner", "old"]) {
    const g = await alive(t, from);
    expect([t, g.notes.map((x) => x.key)]).toEqual([t, [`person:p${n}:m${n}`, `seen:person:p${n}`, "routine:run"]]);
    expect(g.notes[0]?.body).toBe(SECRET);
  }
  for (const t of ["mate", "unpaired", "unknown", ""]) {
    const g = await alive(t, from);
    expect([t, private_(g), g.notes.map((x) => x.key)]).toEqual([t, false, ["routine:run"]]);
    // It doesn't ask for the same ones again, and one from before a restart gets no more.
    expect(g.last).toBe((await alive("owner", from)).last);
    expect(private_(await alive(t, g.last + 1_000_000))).toBe(false);
  }
});

test("a phone already waiting for news: the owner's gets it at once, someone else's none of it", async () => {
  const from = (await alive("owner", 0)).last;
  const waiting = { owner: alive("owner", from, 3000), mate: alive("mate", from, 3000) };
  wrote();
  expect((await waiting.owner).notes.map((x) => x.kind)).toEqual(["person"]);
  expect(private_(await waiting.mate)).toBe(false);
});

test("who it's for is looked at when it's answered: a phone removed while waiting gets none", async () => {
  const from = (await alive("owner", 0)).last;
  const fp = "c".repeat(64);
  const devices = h.store.get("hub_devices") ?? "[]";
  h.store.set("hub_devices", JSON.stringify([...(JSON.parse(devices) as object[]), { fp, name: "x", token_sha256: "1".repeat(64), created: 1 }]));
  h.hub.tokens.push({ token: "leaving", name: "", created: 1, group: fp, fp, account: `hub:${fp}`, account_name: "x" });
  const waiting = alive("leaving", from, 3000);
  h.store.set("hub_devices", devices);
  wrote();
  expect(private_(await waiting)).toBe(false);
});

test("a paired phone gets it over TLS, as phones ask for it", async () => {
  setHello("phone", "Pixel", pixel);
  const ask = async (since: number): Promise<Got> => (await http({ addr: `127.0.0.1:${port}`, fp: h.api.d.id()?.fp ?? "" }, "POST", "/v1/alive", jsonBody({ since }), 5000))[1] as Got;
  const from = (await ask(0)).last;
  wrote();
  expect((await ask(from)).notes.map((x) => x.body)).toEqual([SECRET]);
});

test("other PCs still get none of it", () => {
  wrote();
  const [list] = h.mesh.d.notes?.ownSince(1) ?? [[], 0];
  expect(list.length).toBeGreaterThan(0);
  expect(private_(list)).toBe(false);
});
