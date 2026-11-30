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
