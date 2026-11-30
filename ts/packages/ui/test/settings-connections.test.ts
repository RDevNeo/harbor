// Settings › Connections on the PC (settings-connections.ts): one simple card per login, by kind, and what its buttons do.
// A made-up hub; nothing signs in or out.
import { expect, test } from "bun:test";
import { type CenterCard, type CenterView, connectionsBlocks, connectionsTab, type ConnectionsHost, PICTURE_MS } from "../src/logic/settings-connections.ts";

const card = (over: Partial<CenterCard>): CenterCard => ({ key: "discord:100000000000000001", kind: "discord", login: "@ana", ids: ["acc_a"], ready: true, status: "", action: "", ...over });
const PX = { width: 1, height: 1, data: new Uint8ClampedArray(4) };

function fake(v: CenterView | null) {
  const log: string[] = [];
  let plan = { expect: "e1", text: "Remove made.up@example.com? This signs made.up@example.com out of Hub. Its chats stay in Hub." };
  const host: ConnectionsHost = {
    view: () => v,
    refresh: () => log.push("refresh"),
    removal: () => plan,
    remove: async (key, e) => {
      log.push(`remove ${key} ${e}`);
      if (e === "e1") {
        plan = { expect: "e2", text: "Remove made.up@example.com? This signs made.up@example.com out of Hub, for you and the AI. Its chats stay in Hub." };
        return { ok: false, plan };
      }
      return { ok: true, said: "made.up@example.com is signed out and off Hub. Its chats stay." };
    },
    picture: async (key) => (log.push(`picture ${key}`), PX),
    reconnect: (key) => void log.push(`reconnect ${key}`),
    session: async (key, cookie) => void log.push(`session ${key} ${cookie}`),
    changed: () => log.push("changed"),
  };
  return { host, log };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const VIEW = (): CenterView => ({
  kinds: [
    { kind: "discord", title: "Discord", cards: [card({}), card({ key: "discord:2", login: "@bia", ready: false, status: "Sign in on the MacBook", action: "signin" }), card({ key: "discord:3", login: "@fagner", ready: false, status: "Sign in on the MacBook" })] },
    { kind: "gmail", title: "Gmail", cards: [card({ key: "gmail:made.up@example.com", kind: "gmail", login: "made.up@example.com", ids: ["acc_g1", "acc_g2"], ready: false, status: "Signed out", action: "reconnect" })] },
    { kind: "whatsapp", title: "WhatsApp", cards: [] },
    { kind: "instagram", title: "Instagram", cards: [card({ key: "id:acc_i", kind: "instagram", login: "Instagram account", ready: false, status: "Paste your Instagram session to connect", action: "session" })] },
  ],
});
const state = () => ({ removing: null, pasting: null, picture: null, error: "", said: "" });

test("one card per login: the brand, the login whole, a status and its action only when not ready, and Remove; nothing else", () => {
  const { host } = fake(VIEW());
  const b = connectionsBlocks(host, state());
  expect(b.filter((x) => x.kind === "title").map((x) => x.title)).toEqual(["Discord", "Gmail", "WhatsApp", "Instagram"]);
  const rows = b.filter((x) => x.kind === "list").map((x) => x.rows);
  expect(rows.every((r) => r.length === 1)).toBe(true);
  const shown = rows.map(([r]) => [r!.brand, r!.title, r!.note, r!.buttons.map((x) => x.label).join("+")]);
  expect(shown).toEqual([
    ["discord", "@ana", "", "Remove"],
    ["discord", "@bia", "Sign in on the MacBook", "Sign in+Remove"],
    ["discord", "@fagner", "Sign in on the MacBook", "Remove"],
    ["gmail", "made.up@example.com", "Signed out", "Reconnect+Remove"],
    ["instagram", "Instagram account", "Paste your Instagram session to connect", "Paste session…+Remove"],
  ]);
  // no owner, ids, where, uses, badges, rename, Use in… or AI section
  for (const [r] of rows) expect([r!.desc, r!.line, r!.badges, r!.side]).toEqual(["", "", [], []]);
  const text = JSON.stringify(b);
  for (const gone of ["Someone else", "This PC", "Used in", "Rename", "Use in", "AI access", "Projects and Coach", "acc_g1"]) expect(text).not.toContain(gone);
  // how to add: only for a kind with none
  expect(b.filter((x) => x.kind === "copy").map((x) => x.text).slice(1)).toEqual(["None yet. Add one from a Persons section's + menu."]);
});

test("Remove: one question saying what happens, then the hub signs out and removes; a list that changed is asked again", async () => {
  const { host, log } = fake(VIEW());
  const tab = connectionsTab(host);
  const key = "gmail:made.up@example.com";
  tab.pressed(`remove:${key}`);
  const row = () => tab.blocks().flatMap((x) => x.rows).find((r) => r.key === key)!;
  expect(row().buttons).toEqual([]);
  expect(row().edit.map((e) => e.text || e.buttons.map((x) => x.label).join("+"))).toEqual(["Remove made.up@example.com? This signs made.up@example.com out of Hub. Its chats stay in Hub.", "Remove+Cancel"]);
  tab.pressed(`confirm:${key}`);
  await tick();
  expect(tab.blocks().find((x) => x.kind === "status")?.text).toBe("It changed since it was shown: confirm again.");
  expect(row().edit[0]!.text).toContain("for you and the AI");
  tab.pressed(`confirm:${key}`);
  await tick();
  expect(log.filter((l) => l.startsWith("remove"))).toEqual([`remove ${key} e1`, `remove ${key} e2`]);
  expect(tab.blocks().find((x) => x.kind === "status")?.text).toBe("made.up@example.com is signed out and off Hub. Its chats stay.");
  expect(row().edit).toEqual([]);
});

test("the actions: Reconnect, Instagram's session pasted, Discord's sign-in picture shown until signed in or a while", async () => {
  const v = VIEW();
  const { host, log } = fake(v);
  let at = 1000;
  const tab = connectionsTab(host, () => at);
  tab.pressed("reconnect:gmail:made.up@example.com");
  expect(log).toContain("reconnect gmail:made.up@example.com");
  tab.pressed("session:id:acc_i");
  const ig = tab.blocks().flatMap((x) => x.rows).find((r) => r.key === "id:acc_i")!;
  expect(ig.edit[0]!.fields[0]).toMatchObject({ password: true });
  expect(tab.submitted("save:id:acc_i", [" "])).toContain("Paste");
  expect(tab.submitted("save:id:acc_i", ["sessionid=x; ds_user_id=1"])).toBe("");
  await tick();
  expect(log).toContain("session id:acc_i sessionid=x; ds_user_id=1");
  tab.pressed("signin:discord:2");
  await tick();
  expect(log).toContain("picture discord:2");
  expect(tab.blocks().filter((x) => x.kind === "picture")).toHaveLength(1);
  at += PICTURE_MS + 1;
  expect(tab.blocks().filter((x) => x.kind === "picture")).toHaveLength(0);
  // signed in meanwhile: gone too
  at = 1000;
  tab.pressed("signin:discord:2");
  await tick();
  v.kinds[0]!.cards[1] = card({ key: "discord:2", login: "@bia" });
  expect(tab.blocks().filter((x) => x.kind === "picture")).toHaveLength(0);
});

test("before Persons has started: said, no cards", () => {
  const { host } = fake(null);
  const b = connectionsBlocks(host, state());
  expect(b.map((x) => x.kind)).toEqual(["copy", "copy"]);
  expect(b[1]!.text).toContain("Persons hasn't started yet");
});
