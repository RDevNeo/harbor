// Settings › Connections on the Hub's side (connections.ts): the places there are, the routes, and a removed project's
// uses. A made-up registry and made-up accounts; nothing signs in.
import { expect, test } from "bun:test";
import { type Account, Registry, registerHosts } from "../packages/connections/src/index.ts";
import { type Call } from "../packages/net/src/index.ts";
import { Connections, projectPlace } from "../connections.ts";

const host = (port: number, id: string, username: string) => ({ port, tokenFile: `.config/h${port}/token`, user: { id, username }, name: username, owner: { who: "me" as const } });

function rig(o: { started?: boolean } = {}) {
  const reg = new Registry(null);
  registerHosts(reg, { machine: "Mac", hosts: [host(9001, "100000000000000001", "ana")] });
  const ana = reg.byIdentity("discord", "100000000000000001")!.id;
  const changes: string[] = [];
  let projects = [{ id: 3, name: "proj" }];
  const c = new Connections({
    persons: () =>
      o.started === false
        ? null
        : {
            registry: reg,
            sections: () => [{ id: "stores", name: "Stores" }, { id: "creators", name: "Creators" }],
            stores: () => [{ id: "s_1", name: "Made-up store" }, { id: "bad id!", name: "Not a place" }],
            status: async (a: Account) => ({ ready: a.id === ana, note: a.id === ana ? "" : "Signed out" }),
            change: async (fn) => {
              changes.push("change");
              fn(reg);
            },
          },
    projects: () => projects,
    collector: true,
    coach: true,
    pcName: (id) => (id === "pc:mac" ? "Fagner's MacBook" : id),
  });
  const call = (method: string, path: string, body: unknown = null): Promise<{ status: number; body: unknown }> =>
    c.route({ method, path: path.split("/"), query: [], body, token: "", device: "", global: false } as Call).then((r) => r ?? { status: 0, body: null });
  return { reg, ana, c, call, changes, setProjects: (p: typeof projects) => (projects = p) };
}

test("the places: the sections, the stores with an id that can be one, Collector, the projects and the Coach", () => {
  const { c } = rig();
  expect(c.places().map((p) => `${p.group}/${p.name}/${p.kinds.length}`)).toEqual(["Persons/Stores/4", "Persons/Creators/4", "Stores/Made-up store/4", "Collector/Collector/4", "Projects/proj/3", "Coach/Coach/3"]);
});

test("the routes: list, Use in…, default, rename, remove with the list shown, restore; AI stays off", async () => {
  const { reg, ana, call } = rig();
  const list = await call("GET", "v1/connections");
  expect(list.status).toBe(200);
  const v = list.body as { kinds: { accounts: { id: string; status: string; can: unknown[] }[] }[]; ai: { on: boolean } };
  expect(v.kinds[0]!.accounts[0]).toMatchObject({ id: ana, status: "Ready" });
  expect(v.ai.on).toBe(false);
  expect((await call("POST", `v1/connections/${ana}/uses`, { uses: { "persons:stores": true, "store:s_1": true, "project:3": true, "coach:main": true, "store:nope": true } })).body).toEqual({ ok: true, refused: [] });
  expect(reg.usesOf(ana).map((u) => `${u.place.type}:${u.place.id}`)).toEqual(["persons:stores", "store:s_1", "project:3", "coach:main"]);
  expect(reg.data.ai).toEqual([]);
  expect((await call("POST", `v1/connections/${ana}/default`, { place: "persons:creators" })).status).toBe(409);
  expect((await call("POST", `v1/connections/${ana}/rename`, { label: "Mine" })).body).toEqual({ ok: true });
  expect(reg.account(ana)?.label).toBe("Mine");
  const plan = (await call("GET", `v1/connections/${ana}/removal`)).body as { expect: string; text: string };
  expect(plan.text).toContain("Discord Host on the MacBook stays signed in");
  expect((await call("POST", `v1/connections/${ana}/remove`, { expect: "not it" })).status).toBe(409);
  expect(reg.account(ana)?.removed).toBeUndefined();
  expect((await call("POST", `v1/connections/${ana}/remove`, { expect: plan.expect })).body).toEqual({ ok: true });
  expect(reg.account(ana)?.removed).toBe(true);
  expect((await call("POST", `v1/connections/${ana}/restore`)).body).toEqual({ ok: true });
  expect((await call("POST", `v1/connections/${ana}/uses`, { uses: "x" })).status).toBe(400);
  expect((await call("PUT", `v1/connections/${ana}/uses`)).status).toBe(405);
  expect(await rig().c.route({ method: "GET", path: ["v1", "persons"], query: [], body: null, token: "", device: "", global: false } as Call)).toBeNull();
});

test("before Persons has started: said, nothing changed", async () => {
  const { call } = rig({ started: false });
  expect((await call("GET", "v1/connections")).status).toBe(503);
  expect((await call("POST", "v1/connections/acc_1/rename", { label: "x" })).status).toBe(409);
});

test("a project that's removed takes its uses along; another one with its row id later starts with none", async () => {
  const { reg, ana, c, changes } = rig();
  await c.setUses(ana, { "project:3": true });
  expect(reg.usesIn(projectPlace(3)).length).toBe(1);
  await c.projectGone(3);
  expect(reg.usesIn(projectPlace(3))).toEqual([]);
  const n = changes.length;
  await c.projectGone(3);
  expect(changes.length).toBe(n);
});

test("the phone's Connections: each account's checklist, Remove with every use said, a default where there are two, AI off", async () => {
  const { reg, ana, c } = rig();
  const mail = reg.addRuntime({ id: "creators-gmail-aa", kind: "gmail", type: "local", host: "", instance: null, secret: "persons/x" }).id;
  await c.setUses(ana, { "persons:stores": true });
  await c.refresh(true);
  const s = c.phoneSection()!;
  expect(s.rows.map((r) => r.id)).toEqual([`conn:${ana}`, `conn_remove:${ana}`, `conn:${mail}`, `conn_remove:${mail}`, "conn_add", "conn_ai"]);
  const a = s.rows[0]!;
  expect(a.sub).toBe("Ready · Yours · Discord Host on Mac\nUsed in: Stores (default)");
  expect(a.tap).toMatchObject({ kind: "multi", act: `conn_uses:${ana}` });
  // only the places it can be used in: Collector waits for a section's use, and a store for the Stores section's
  const items = (a.tap as { items: { key: string; on: boolean }[] }).items;
  expect(items.map((i) => `${i.key}=${i.on}`)).toEqual(["persons:stores=true", "persons:creators=false", "store:s_1=false", "collector:main=false", "project:3=false", "coach:main=false"]);
  const rm = s.rows[1]!.tap as { value: string; confirm: { text: string } };
  expect(rm.confirm.text).toContain("It's used in Stores (its default)");
  expect(s.rows.at(-1)).toMatchObject({ title: "AI access: Off" });
  // a second Gmail in Creators: its default can be picked there
  await c.setUses(mail, { "persons:creators": true });
  const two = reg.addRuntime({ id: "creators-gmail-bb", kind: "gmail", type: "local", host: "", instance: null, secret: "persons/y" }).id;
  await c.setUses(two, { "persons:creators": true });
  const pick = c.phoneSection()!.rows.find((r) => r.id === "conn_default:persons:creators:gmail")!;
  expect(pick.tap).toMatchObject({ kind: "pick", act: "conn_default:persons:creators", selected: mail });
  expect(await c.phoneDo("conn_default:persons:creators", { value: two })).toContain("Default changed");
  expect(reg.resolve({ type: "persons", id: "creators" }, "gmail").account.id).toBe(two);
  // Use in… and Remove from the phone, the list checked again
  expect(await c.phoneDo(`conn_uses:${ana}`, { values: { "persons:stores": true, "store:s_1": true } })).toBe("Saved. AI gets nothing from it.");
  expect(await c.phoneDo(`conn_remove:${ana}`, { value: rm.value })).toContain("changed since it was shown");
  expect(reg.account(ana)?.removed).toBeUndefined();
  const again = (c.phoneSection()!.rows.find((r) => r.id === `conn_remove:${ana}`)!.tap as { value: string }).value;
  expect(await c.phoneDo(`conn_remove:${ana}`, { value: again })).toBe("Off Hub's list. Nothing was signed out.");
  expect(reg.account(ana)?.removed).toBe(true);
  expect(await c.phoneDo("conn_nope:x", {})).toBeNull();
  expect(await c.phoneDo(`conn_uses:${ana}`, { values: [] })).toBeNull();
});
