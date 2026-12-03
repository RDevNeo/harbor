import { expect, test } from "bun:test";
import { Center, type CenterFacts, cardRemoval, centerView, type Kind, type Place, Registry, registerHosts, removalPlan } from "../src/index.ts";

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

test("the accounts by kind: who each is, whose, how, where it's signed in and where it's used", async () => {
  const { reg, ana, fagner, mail, facts, center } = rig();
  await center.use(ana, stores, true);
  await center.use(mail, creators, true);
  const v = centerView(reg, facts);
  expect(v.kinds.map((k) => [k.title, k.accounts.map((a) => a.name)])).toEqual([["Discord", ["ana · @ana", "fagner · @fagner"]], ["Gmail", ["made.up@example.com"]], ["WhatsApp", []], ["Instagram", []], ["TikTok", []]]);
  const [a, f] = v.kinds[0]!.accounts;
  expect(a).toMatchObject({ owner: "Yours", mine: true, ready: true, status: "Ready", identity: "100000000000000001", where: "Discord Host on Fagner's MacBook" });
  expect(a!.uses).toEqual([{ place: stores, name: "Stores", group: "Persons", default: true }]);
  expect(f).toMatchObject({ owner: "Fagner's", mine: false, ready: false, status: "Waiting for sign-in", uses: [] });
  expect(v.kinds[1]!.accounts[0]).toMatchObject({ where: "This PC", owner: "Someone else's (not known)" });
  expect("ai" in v).toBe(false);
  expect(reg.data.ai).toEqual([]);
});

test("the page's cards: one per login, the login as the provider says it, why not and what to do only when not ready", () => {
  const { reg, ana, fagner, mail, facts } = rig();
  // the same address signed in to twice: two accounts, one card; a WhatsApp and an Instagram not verified yet
  reg.addRuntime({ id: "personal-gmail-bb", kind: "gmail", type: "local", host: "", instance: null, secret: "persons/y" });
  reg.sawIdentity("personal-gmail-bb", { value: "made.up@example.com" });
  const second = reg.accountOf("personal-gmail-bb")!.id;
  reg.addRuntime({ id: "stores-whatsapp-cc", kind: "whatsapp", type: "local", host: "", instance: null, secret: "persons/z" });
  reg.sawIdentity("stores-whatsapp-cc", { value: "5511900000001", username: "+5511900000001" });
  const ig = reg.addRuntime({ id: "personal-instagram-dd", kind: "instagram", type: "local", host: "", instance: null, secret: "persons/w" }).id;
  reg.addRuntime({ id: "creators-tiktok-ee", kind: "tiktok", type: "local", host: "", instance: null, secret: "persons/tiktok-creators-tiktok-ee.json" });
  reg.sawIdentity("creators-tiktok-ee", { value: "7000000000000000001", username: "mara.studio" });
  const tt = reg.accountOf("creators-tiktok-ee")!.id;
  const f: CenterFacts = {
    ...facts,
    status: (a) => (a.id === tt ? { ready: false, note: "TikTok signed this session out. Sign in to TikTok in your browser (Helium), then Import again", action: "import" } : a.id === fagner ? { ready: false, note: "Sign in on the MacBook", action: "" } : a.id === second ? { ready: false, note: "Signed out", action: "reconnect" } : a.id === ig ? { ready: false, note: "Paste your Instagram session to connect", action: "session" } : { ready: true, note: "" }),
  };
  const v = centerView(reg, f);
  const cards = Object.fromEntries(v.kinds.map((k) => [k.kind, k.cards.map((c) => [c.login, c.ids.length, c.ready, c.status, c.action])]));
  expect(cards).toEqual({
    discord: [["@ana", 1, true, "", ""], ["@fagner", 1, false, "Sign in on the MacBook", ""]],
    gmail: [["made.up@example.com", 2, false, "Signed out", "reconnect"]],
    whatsapp: [["+5511900000001", 1, true, "", ""]],
    instagram: [["Instagram account", 1, false, "Paste your Instagram session to connect", "session"]],
    tiktok: [["@mara.studio", 1, false, "TikTok signed this session out. Sign in to TikTok in your browser (Helium), then Import again", "import"]],
  });
  expect(cardRemoval(reg, "tiktok:7000000000000000001", f).text).toContain("Your browser and the agents' TikTok tool stay signed in");
  expect(v.kinds[1]!.cards[0]!.ids).toEqual([mail, second]);
  expect(v.kinds[0]!.cards[0]!.ids).toEqual([ana]);
});

test("a card's Remove: says what will happen, signs out its sign-ins here (never Discord's), then every account and use goes", async () => {
  const { reg, ana, fagner, mail, facts, center } = rig();
  reg.addRuntime({ id: "personal-gmail-bb", kind: "gmail", type: "local", host: "", instance: null, secret: "persons/y" });
  reg.sawIdentity("personal-gmail-bb", { value: "Made.Up@example.com" });
  const second = reg.accountOf("personal-gmail-bb")!.id;
  await center.use(mail, creators, true);
  await center.use(second, stores, true);
  const plan = cardRemoval(reg, "gmail:made.up@example.com", facts);
  expect(plan.text).toBe("Remove made.up@example.com? This signs made.up@example.com out of Hub. Its chats stay in Hub.");
  expect(plan.signOut).toEqual(["creators-gmail-aa", "personal-gmail-bb"]);
  expect(cardRemoval(reg, "gmail:made.up@example.com", { ...facts, aiGmail: (x) => x === "made.up@example.com" }).text).toContain("out of Hub, for you and the AI.");
  // a use added after it was shown: asked again, nothing signed out or removed
  const out: string[] = [];
  const signOut = async (r: string): Promise<void> => void out.push(r);
  await center.use(second, collector, true);
  const again = await center.removeCard(plan.card.key, plan.expect, signOut);
  expect(again.ok).toBe(false);
  expect(out).toEqual([]);
  expect([reg.account(mail)?.removed, reg.account(second)?.removed]).toEqual([undefined, undefined]);
  if (again.ok) return;
  // no way to sign out: nothing changed
  await expect(center.removeCard(plan.card.key, again.plan.expect)).rejects.toThrow("can't sign it out");
  expect(reg.account(mail)?.removed).toBeUndefined();
  // a sign-out that fails: nothing taken off the list
  await expect(center.removeCard(plan.card.key, again.plan.expect, async () => Promise.reject(new Error("disk full")))).rejects.toThrow("disk full");
  expect(reg.account(mail)?.removed).toBeUndefined();
  const done = await center.removeCard(plan.card.key, again.plan.expect, signOut);
  expect(done).toEqual({ ok: true, said: "made.up@example.com is signed out and off Hub. Its chats stay." });
  expect(out).toEqual(["creators-gmail-aa", "personal-gmail-bb"]);
  expect([reg.account(mail)?.removed, reg.account(second)?.removed]).toEqual([true, true]);
  expect([...reg.usesOf(mail), ...reg.usesOf(second)]).toEqual([]);
  expect(centerView(reg, facts).kinds[1]!.cards).toEqual([]);
  await expect(center.removeCard(plan.card.key, again.plan.expect, signOut)).rejects.toThrow("isn't on Hub's list");
  // Discord: nothing is signed out, yours or someone else's, and the question says where it stays signed in
  out.length = 0;
  const mine = cardRemoval(reg, "discord:100000000000000001", facts);
  expect(mine.signOut).toEqual([]);
  expect(mine.text).toBe("Remove @ana? Hub stops using it. Discord Host on the MacBook stays signed in: it has no sign-out Hub can use. Its chats stay in Hub.");
  const theirs = cardRemoval(reg, "discord:200000000000000002", facts);
  expect(theirs.text).toBe("Remove @fagner? Hub stops using it. It stays signed in on the MacBook. Its chats stay in Hub.");
  expect(await center.removeCard(theirs.card.key, theirs.expect, signOut)).toEqual({ ok: true, said: "@fagner is off Hub. It stays signed in on the MacBook." });
  expect(await center.removeCard(mine.card.key, mine.expect)).toMatchObject({ ok: true });
  expect(out).toEqual([]);
  expect([reg.account(ana)?.removed, reg.account(fagner)?.removed]).toEqual([true, true]);
  expect(reg.runtimes(ana).length + reg.runtimes(fagner).length).toBe(2);
});
