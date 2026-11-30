import { expect, test } from "bun:test";
import { type CenterAccount, type CenterView, connectionsBlocks, connectionsTab, type ConnectionsHost } from "../src/logic/settings-connections.ts";

const acct = (over: Partial<CenterAccount>): CenterAccount => ({
  id: "acc_a", kind: "discord", name: "Ana · @ana", label: null, identity: "100000000000000001", username: "ana", owner: "Yours", mine: true, ready: true, status: "Ready",
  where: "Discord Host on MacBook", uses: [], can: [], ...over,
});

function fake(v: CenterView | null) {
  const log: string[] = [];
  let plan = { expect: "e1", text: "It's used in Stores (its default), and won't be any more. Discord Host on the MacBook stays signed in and nothing there is deleted." };
  const host: ConnectionsHost = {
    view: () => v,
    refresh: () => log.push("refresh"),
    rename: async (id, l) => void log.push(`rename ${id} ${l}`),
    setUses: async (id, w) => (log.push(`uses ${id} ${JSON.stringify(w)}`), w["store:s1"] ? ["Made-up store: Use it in the Stores section first"] : []),
    setDefault: async (id, p) => void log.push(`default ${id} ${p.type}:${p.id}`),
    removal: () => plan,
    remove: async (id, e) => {
      log.push(`remove ${id} ${e}`);
      if (e === "e1") {
        plan = { expect: "e2", text: "It's used in Stores, Creators, and won't be any more." };
        return { ok: false, plan };
      }
      return { ok: true };
    },
    restore: async (id) => void log.push(`restore ${id}`),
    agents: () => ({ gmail: ["made.up@example.com"], whatsapp: "" }),
    open: (t) => log.push(`open ${t}`),
    changed: () => log.push("changed"),
  };
  return { host, log };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const VIEW = (): CenterView => ({
  kinds: [
    { kind: "discord", title: "Discord", accounts: [
      acct({ uses: [{ place: { type: "persons", id: "stores" }, name: "Stores", group: "Persons", default: true }], can: [{ place: { type: "store", id: "s1" }, name: "Made-up store", group: "Stores", why: null }, { place: { type: "project", id: "3" }, name: "proj", group: "Projects", why: null }] }),
      acct({ id: "acc_f", name: "Fagner · @fagner", owner: "Fagner's", mine: false, ready: false, status: "Waiting for sign-in" }),
    ] },
    { kind: "gmail", title: "Gmail", accounts: [] },
  ],
  removed: [acct({ id: "acc_old", name: "Old" })],
  ai: { on: false, why: "Off for every account for now." },
});

test("by kind: each account's name, whose, how, where it's signed in and used; how to add one; AI off, the agents' as before", () => {
  const { host } = fake(VIEW());
  const b = connectionsBlocks(host, { renaming: null, using: null, removing: null, error: "", said: "" });
  expect(b.filter((x) => x.kind === "title").map((x) => x.title)).toEqual(["Discord", "Gmail", "Removed from Hub", "Projects and Coach", "AI access"]);
  const [ana, fagner] = b.find((x) => x.kind === "list")!.rows;
  expect(ana).toMatchObject({ title: "Ana · @ana", line: "Used in Stores (default)", badges: [{ text: "Ready", tone: "green" }], side: [] });
  expect(ana!.desc).toBe("Yours · ana (100000000000000001)  ·  Discord Host on MacBook");
  expect(ana!.buttons.map((x) => x.label)).toEqual(["Rename", "Use in…", "Remove…"]);
  expect(fagner).toMatchObject({ badges: [{ text: "Waiting for sign-in", tone: "amber" }], side: [{ text: "Fagner's", tone: "gray" }], line: "Not used anywhere" });
  const texts = b.filter((x) => x.kind === "copy").map((x) => x.text);
  expect(texts.some((t) => t.includes("ask the lead"))).toBe(true);
  expect(texts.some((t) => t.includes("Add Gmail in the + menu"))).toBe(true);
  expect(b.flatMap((x) => x.rows).find((r) => r.title === "Accounts chosen here")).toMatchObject({ badges: [{ text: "Off", tone: "gray" }] });
  expect(b.flatMap((x) => x.rows).find((r) => r.title === "Agents' Gmail")?.desc).toBe("As before: made.up@example.com");
});

test("Projects and Coach: the accounts chosen for each, AI off with why", () => {
  const v = VIEW();
  v.kinds[0]!.accounts[0]!.uses.push({ place: { type: "project", id: "3" }, name: "proj", group: "Projects", default: true }, { place: { type: "coach", id: "main" }, name: "Coach", group: "Coach", default: false });
  const b = connectionsBlocks(fake(v).host, { renaming: null, using: null, removing: null, error: "", said: "" });
  const i = b.findIndex((x) => x.title === "Projects and Coach");
  expect(b[i + 1]!.rows.map((r) => [r.title, r.desc, r.badges[0]?.text])).toEqual([["proj", "Discord · Ana · @ana (default)", "AI off"], ["Coach", "Discord · Ana · @ana", "AI off"]]);
  expect(b[i + 1]!.rows[0]!.line).toContain("get none of these accounts' tools");
  const none = connectionsBlocks(fake(VIEW()).host, { renaming: null, using: null, removing: null, error: "", said: "" });
  expect(none[none.findIndex((x) => x.title === "Projects and Coach") + 1]!.empty).toContain("None chosen yet");
});

test("before Persons has started, it says so", () => {
  const { host } = fake(null);
  expect(connectionsBlocks(host, { renaming: null, using: null, removing: null, error: "", said: "" }).map((x) => x.text).join(" ")).toContain("Persons hasn't started yet");
});

test("Use in…: a switch per place, each change on the hub, a refused one said; Make default", async () => {
  const { host, log } = fake(VIEW());
  const tab = connectionsTab(host);
  tab.pressed("use:acc_a");
  const uses = tab.blocks().find((x) => x.title === "Where Ana · @ana is used")!;
  expect(uses.rows.map((r) => [r.title, r.on, r.desc])).toEqual([["Stores", true, "Its default here"], ["Stores · Made-up store", false, ""], ["Projects · proj", false, "AI access stays off"]]);
  tab.toggled("use:acc_a:project:3", true);
  await tick();
  tab.toggled("use:acc_a:store:s1", true);
  await tick();
  expect(log.filter((l) => l.startsWith("uses"))).toEqual(['uses acc_a {"project:3":true}', 'uses acc_a {"store:s1":true}']);
  expect(tab.blocks().find((x) => x.kind === "status")).toMatchObject({ badge: { text: "Not done" }, text: "Made-up store: Use it in the Stores section first" });
  tab.pressed("default:acc_a:persons:stores");
  await tick();
  expect(log).toContain("default acc_a persons:stores");
});

test("Remove: what it changes and keeps is shown first; a list that changed is shown again; Put back; Rename; Integrations", async () => {
  const { host, log } = fake(VIEW());
  const tab = connectionsTab(host);
  tab.pressed("remove:acc_a");
  const row = () => tab.blocks().find((x) => x.kind === "list")!.rows[0]!;
  expect(row().edit[0]!.text).toContain("Discord Host on the MacBook stays signed in");
  expect(row().buttons).toEqual([]);
  tab.pressed("confirm:acc_a");
  await tick();
  expect(row().edit[0]!.text).toContain("Creators");
  expect(tab.blocks().find((x) => x.kind === "status")?.text).toContain("changed since it was shown");
  tab.pressed("confirm:acc_a");
  await tick();
  expect(log.filter((l) => l.startsWith("remove"))).toEqual(["remove acc_a e1", "remove acc_a e2"]);
  expect(tab.blocks().find((x) => x.kind === "status")?.text).toContain("is off Hub's list");
  tab.pressed("restore:acc_old");
  tab.pressed("rename:acc_a");
  expect(row().edit[0]!.kind).toBe("replace");
  expect(tab.submitted("save:acc_a", ["Mine"])).toBe("");
  tab.pressed("integrations");
  await tick();
  expect(log).toContain("restore acc_old");
  expect(log).toContain("rename acc_a Mine");
  expect(log).toContain("open integrations");
});
