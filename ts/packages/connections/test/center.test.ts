import { expect, test } from "bun:test";
import { AI_OFF, Center, type CenterFacts, centerView, type Kind, type Place, Registry, registerHosts, removalPlan } from "../src/index.ts";

const stores: Place = { type: "persons", id: "stores" };
const creators: Place = { type: "persons", id: "creators" };
const shop: Place = { type: "store", id: "s1" };
const collector: Place = { type: "collector", id: "main" };
const project: Place = { type: "project", id: "7" };
const coach: Place = { type: "coach", id: "main" };
const ALL: Kind[] = ["discord", "gmail", "whatsapp", "instagram"];
const host = (port: number, id: string, username: string, owner: { who: "me" } | { who: "person"; name: string }) => ({ port, tokenFile: `.config/h${port}/token`, user: { id, username }, name: username, owner });

function rig() {
  const reg = new Registry(null);
  registerHosts(reg, { machine: "Mac", hosts: [host(9001, "100000000000000001", "ana", { who: "me" }), host(9002, "200000000000000002", "fagner", { who: "person", name: "Fagner" })] });
  const ana = reg.byIdentity("discord", "100000000000000001")!.id;
  const fagner = reg.byIdentity("discord", "200000000000000002")!.id;
  const mail = reg.addRuntime({ id: "creators-gmail-aa", kind: "gmail", type: "local", host: "", instance: null, secret: "persons/x" }).id;
  reg.sawIdentity("creators-gmail-aa", { value: "made.up@example.com" });
  const places = [
    { place: stores, name: "Stores", group: "Persons", kinds: ALL },
    { place: creators, name: "Creators", group: "Persons", kinds: ALL },
    { place: shop, name: "Made-up store", group: "Stores", kinds: ALL },
    { place: collector, name: "Collector", group: "Collector", kinds: ALL },
    { place: project, name: "proj", group: "Projects", kinds: ["discord", "gmail", "whatsapp"] as Kind[] },
    { place: coach, name: "Coach", group: "Coach", kinds: ["discord", "gmail", "whatsapp"] as Kind[] },
  ];
  const facts: CenterFacts = { places, status: (a) => (a.id === fagner ? { ready: false, note: "Waiting for sign-in" } : { ready: true, note: "" }), pcName: () => "Fagner's MacBook" };
  const changes: string[] = [];
  const center = new Center(() => reg, () => facts, async (fn) => {
    changes.push("change");
    fn(reg);
  });
  return { reg, ana, fagner, mail, facts, center, changes };
}

test("the accounts by kind: who each is, whose, how, where it's signed in and where it's used; AI stays off", async () => {
  const { reg, ana, fagner, mail, facts, center } = rig();
  await center.use(ana, stores, true);
  await center.use(mail, creators, true);
  const v = centerView(reg, facts);
  expect(v.kinds.map((k) => [k.title, k.accounts.map((a) => a.name)])).toEqual([["Discord", ["ana · @ana", "fagner · @fagner"]], ["Gmail", ["made.up@example.com"]], ["WhatsApp", []], ["Instagram", []]]);
  const [a, f] = v.kinds[0]!.accounts;
  expect(a).toMatchObject({ owner: "Yours", mine: true, ready: true, status: "Ready", identity: "100000000000000001", where: "Discord Host on Fagner's MacBook" });
  expect(a!.uses).toEqual([{ place: stores, name: "Stores", group: "Persons", default: true }]);
  expect(f).toMatchObject({ owner: "Fagner's", mine: false, ready: false, status: "Waiting for sign-in", uses: [] });
  expect(v.kinds[1]!.accounts[0]).toMatchObject({ where: "This PC", owner: "Someone else's (not known)" });
  expect(v.ai).toEqual({ on: false, why: AI_OFF });
  expect(reg.data.ai).toEqual([]);
});

test("a store chooses among the Stores section's accounts, Collector among the sections'; both refused otherwise, nothing changed", async () => {
  const { reg, ana, center, changes } = rig();
  for (const p of [shop, collector]) await expect(center.use(ana, p, true)).rejects.toThrow(p === shop ? "Stores section first" : "Persons section first");
  expect(changes).toEqual([]);
  await center.use(ana, creators, true);
  await expect(center.use(ana, shop, true)).rejects.toThrow("Stores section first");
  await center.use(ana, collector, true);
  await center.use(ana, stores, true);
  await center.use(ana, shop, true);
  expect(reg.usesOf(ana).map((u) => u.place.id)).toEqual(["creators", "main", "stores", "s1"]);
  // what depends on it goes first
  await expect(center.use(ana, stores, false)).rejects.toThrow("Made-up store uses it through the Stores section");
  await center.use(ana, shop, false);
  await center.use(ana, stores, false);
  await expect(center.use(ana, creators, false)).rejects.toThrow("Collector uses it");
  // projects and Coach take it as a place; no AI grant comes with it
  await center.use(ana, project, true);
  await center.use(ana, coach, true);
  expect(reg.aiAccess(project, ana)).toBeNull();
  expect(reg.data.ai).toEqual([]);
});

test("the ticks of Use in…: added before taken off, each refused one said, the others done", async () => {
  const { reg, ana, center } = rig();
  await center.use(ana, collector, true).catch(() => {});
  const refused = await center.setUses(ana, { "persons:stores": true, "store:s1": true, "collector:main": true, "coach:main": true, "project:nope": true });
  expect(refused).toEqual([]);
  expect(reg.usesOf(ana).map((u) => `${u.place.type}:${u.place.id}`).sort()).toEqual(["coach:main", "collector:main", "persons:stores", "store:s1"]);
  expect(await center.setUses(ana, { "persons:stores": false, "store:s1": true })).toEqual(["Stores: Made-up store uses it through the Stores section: take it off that store first"]);
  expect(await center.setUses(ana, { "persons:stores": false, "store:s1": false, "collector:main": false })).toEqual([]);
  expect(reg.usesOf(ana).map((u) => u.place.id)).toEqual(["main"]);
});

test("removing an account says every place and what stays, and only the same list removes it", async () => {
  const { reg, ana, mail, facts, center } = rig();
  await center.use(ana, stores, true);
  await center.use(ana, shop, true);
  const plan = removalPlan(reg, ana, facts);
  expect(plan.text).toBe("It's used in Stores (its default), Made-up store (its default), and won't be any more. Discord Host on the MacBook stays signed in and nothing there is deleted. Its chats stay in Hub, and adding it back gives the same account.");
  // the places changed after it was shown: asked again, nothing removed
  await center.use(ana, creators, true);
  const again = await center.remove(ana, plan.expect);
  expect(again.ok).toBe(false);
  expect(reg.account(ana)?.removed).toBeUndefined();
  if (again.ok) return;
  expect(again.plan.text).toContain("Creators");
  expect(await center.remove(ana, again.plan.expect)).toEqual({ ok: true });
  expect(reg.account(ana)?.removed).toBe(true);
  expect(reg.usesOf(ana)).toEqual([]);
  // its runtime (Discord Host) stays: nothing was signed out
  expect(reg.runtimes(ana).length).toBe(1);
  expect(centerView(reg, facts).removed.map((a) => a.id)).toEqual([ana]);
  await center.restore(ana);
  expect(reg.account(ana)?.removed).toBeUndefined();
  expect(removalPlan(reg, mail, facts).text).toContain("Nothing is signed out at Google and Hub's access isn't revoked");
});

test("renaming changes only Hub's name for it, and the identity stays pinned", async () => {
  const { reg, ana, center } = rig();
  await center.rename(ana, "  Mine  ");
  expect(reg.account(ana)).toMatchObject({ label: "Mine", identity: { value: "100000000000000001" } });
  await center.rename(ana, "");
  expect(reg.account(ana)?.label).toBeNull();
  await expect(center.rename(ana, "x".repeat(61))).rejects.toThrow("60 characters");
  await expect(center.rename("acc_none", "x")).rejects.toThrow("isn't on Hub's list");
});

test("a default is chosen only among the place's own accounts", async () => {
  const { reg, ana, fagner, center } = rig();
  await center.use(ana, stores, true);
  await center.use(fagner, stores, true);
  expect(reg.resolve(stores, "discord").account.id).toBe(ana);
  await center.setDefault(fagner, stores);
  expect(reg.resolve(stores, "discord").account.id).toBe(fagner);
  await expect(center.setDefault(fagner, creators)).rejects.toThrow("isn't used here");
});
