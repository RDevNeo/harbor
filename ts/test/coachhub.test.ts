// The Coach's link against a whole Hub's own routes (tabs/routine/test/coachlink.test.ts has the rules): a temp folder,
// its own port, no network, and no agent's turn is started.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blankChat, dataDir, Store } from "../packages/store/src/index.ts";
import { type RunningHub, startHub } from "../hub.ts";
import { withContext } from "../tabs/routine/engine.ts";

let root: string;
let h: RunningHub;
let coach = { id: 0, gid: "" };
let creators = 0;
let store = "";
const saved = { ...process.env };

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "hts-coach-"));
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
  for (const d of ["home", "run", "state", "a/creators", "b/creators"]) mkdirSync(join(root, d), { recursive: true });
  const port = await freePort();
  const seed = Store.open(dataDir());
  seed.set("hub_api_port", String(port));
  creators = seed.addRepo(join(root, "a/creators"));
  const other = seed.addRepo(join(root, "b/creators"));
  const make = (repoId: number, text: string, reply: string) => {
    const c = seed.createChat({ ...blankChat(), repoId, role: "lead", name: "lead", title: "Coach" });
    seed.saveItems(c.id, [
      { kind: "user", text, files: [], at: 1, mentions: [], sender: "", intent: "" },
      { kind: "text", text: reply, at: 2 },
    ]);
    return c;
  };
  coach = make(creators, withContext("How am I doing?", "Plan: Igor\nWater: 2 L · every day"), "Well.");
  // Newer, with the same title: the one a search by title would find, in both projects.
  make(creators, withContext("x", "stats"), "Not the Coach.");
  make(other, withContext("x", "stats"), "Not the Coach either.");
  seed.close();
  store = join(dataDir(), "routine", "store.json");
  mkdirSync(join(dataDir(), "routine"), { recursive: true });
  // As the Hub before this left it.
  writeFileSync(store, JSON.stringify({ "schedule-fixer:coach-hub": JSON.stringify({ chat: coach.id, sent: { day: "2026-11-28", hash: "abc" } }) }));
  h = await startHub({ version: "9.9.9", hookPort: await freePort() });
  expect(h.hub.port).toBe(port);
});

afterAll(async () => {
  await h.stop();
  h.store.close();
  process.env = { ...saved };
  rmSync(root, { recursive: true, force: true });
});

test("the user's Coach is kept, and linked by its permanent id, through Hub's own routes", async () => {
  const before = h.store.chats().length;
  for (let i = 0; i < 2; i++) {
    const r = (await h.call("GET", "v1/routine/coach")).body as { messages: { role: string; text: string }[]; ready: boolean };
    expect(r.messages.map((m) => [m.role, m.text])).toEqual([["user", "How am I doing?"], ["agent", "Well."]]);
  }
  const link = JSON.parse((JSON.parse(readFileSync(store, "utf8")) as Record<string, string>)["schedule-fixer:coach-hub"] ?? "{}") as object;
  // What was sent today stays known, so the stats don't go twice.
  expect(link).toEqual({ gid: coach.gid, chat: coach.id, sent: { day: "2026-11-28", hash: "abc" } });
  expect(h.store.chats().length).toBe(before);
});

test("a chat made with nothing said gives its permanent id, shows in the state and starts no turn", async () => {
  const r = await h.call("POST", "v1/chats", {}, { project_id: creators, text: "", title: "Coach" });
  expect(r.status).toBe(200);
  const made = r.body as { id: number; gid: string };
  const st = (await h.call("GET", "v1/state")).body as { chats: { id: number; gid: string; title: string; role: string; retired: boolean }[] };
  expect(st.chats.find((c) => c.gid === made.gid)).toMatchObject({ id: made.id, title: "Coach", role: "lead", retired: false });
  expect(h.engine.runningSince(made.id)).toBeNull();
  expect(((await h.call("GET", `v1/chats/${made.id}/items`)).body as { items: unknown[] }).items).toEqual([]);
});
