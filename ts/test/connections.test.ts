// Settings › Connections on the Hub's side (connections.ts): the places there are, the routes, and a removed project's
// uses. A made-up registry and made-up accounts; nothing signs in.
import { expect, test } from "bun:test";
import { type Account, Registry, registerHosts } from "../packages/connections/src/index.ts";
import { type Call } from "../packages/net/src/index.ts";
import { Connections, projectPlace } from "../connections.ts";
import type { AddState } from "../packages/persons/src/service.ts";

const host = (port: number, id: string, username: string) => ({ port, tokenFile: `.config/h${port}/token`, user: { id, username }, name: username, owner: { who: "me" as const } });

function rig(o: { started?: boolean } = {}) {
  const reg = new Registry(null);
  registerHosts(reg, { machine: "Mac", hosts: [host(9001, "100000000000000001", "ana")] });
  const ana = reg.byIdentity("discord", "100000000000000001")!.id;
  const changes: string[] = [];
  const asked: string[] = [];
  const added: AddState = { status: "connected", qr: null, error: "", login: "ig.made.up" };
  let projects = [{ id: 3, name: "proj" }];
  const c = new Connections({
    persons: () =>
      o.started === false
        ? null
        : {
            registry: reg,
            sections: () => [{ id: "stores", name: "Stores" }, { id: "creators", name: "Creators" }],
            stores: () => [{ id: "s_1", name: "Made-up store" }, { id: "bad id!", name: "Not a place" }],
            status: async (a: Account) => (a.id === ana ? { ready: true, note: "" } : a.kind === "discord" ? { ready: false, note: "Sign in on the MacBook", host: "login" } : { ready: false, note: "Signed out", live: true }),
            change: async (fn) => {
              changes.push("change");
              fn(reg);
            },
            signInPicture: async (account: string) => {
              asked.push(`picture ${account}`);
              return { data: "AAAA", mime: "image/png" };
            },
            connect: (connection: string) => void asked.push(`connect ${connection}`),
            setSession: async (connection: string, cookie: string) => void asked.push(`session ${connection} ${cookie}`),
            signOut: async (connection: string) => void asked.push(`sign out ${connection}`),
            addAccount: async (kind: string) => (asked.push(`add ${kind}`), `added-${kind}-1`),
            addState: (id: string) => (asked.push(`state ${id}`), added),
            cancelAdd: async (id: string) => void asked.push(`cancel ${id}`),
            addDiscord: async (name: string) => (asked.push(`add discord ${name}`), "acc_new"),
            discordSignIn: async (account: string) => (asked.push(`look ${account}`), { state: "login" as const, note: "", captcha: false, user: null, done: false, refused: "", removable: false }),
            discordShow: async (account: string) => void asked.push(`show ${account}`),
            discordHide: async (account: string) => void asked.push(`hide ${account}`),
            removeNewDiscord: async (account: string) => void asked.push(`remove new ${account}`),
          },
    projects: () => projects,
    collector: true,
    coach: true,
    pcName: (id) => (id === "pc:mac" ? "Fagner's MacBook" : id),
    aiGmail: (x) => x === "made.up@example.com",
    aiGmailSignOut: (x) => void asked.push(`ai gmail out ${x}`),
  });
  const call = (method: string, path: string, body: unknown = null): Promise<{ status: number; body: unknown }> =>
    c.route({ method, path: path.split("/"), query: [], body, token: "", device: "", global: false } as Call).then((r) => r ?? { status: 0, body: null });
  return { reg, ana, c, call, changes, asked, added, setProjects: (p: typeof projects) => (projects = p) };
}

test("the places: the sections, the stores with an id that can be one, Collector, the projects and the Coach", () => {
  const { c } = rig();
  expect(c.places().map((p) => `${p.group}/${p.name}/${p.kinds.length}`)).toEqual(["Persons/Stores/4", "Persons/Creators/4", "Stores/Made-up store/4", "Collector/Collector/4", "Projects/proj/3", "Coach/Coach/3"]);
});

test("the routes: list, Use in…, default, rename, remove with the list shown, restore; no AI setting", async () => {
  const { reg, ana, call } = rig();
  const list = await call("GET", "v1/connections");
  expect(list.status).toBe(200);
  const v = list.body as { kinds: { accounts: { id: string; status: string; can: unknown[] }[] }[] };
  expect(v.kinds[0]!.accounts[0]).toMatchObject({ id: ana, status: "Ready" });
  expect("ai" in v).toBe(false);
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

test("the phone's Connections: each account's checklist, Remove with every use said, a default where there are two", async () => {
  const { reg, ana, c } = rig();
  const mail = reg.addRuntime({ id: "creators-gmail-aa", kind: "gmail", type: "local", host: "", instance: null, secret: "persons/x" }).id;
  await c.setUses(ana, { "persons:stores": true });
  await c.refresh(true);
  const s = c.phoneSection()!;
  expect(s.rows.map((r) => r.id)).toEqual([`conn:${ana}`, `conn_remove:${ana}`, `conn:${mail}`, `conn_remove:${mail}`, "conn_add"]);
  const a = s.rows[0]!;
  expect(a.sub).toBe("Ready · Yours · Discord Host on Mac\nUsed in: Stores (default)");
  expect(a.tap).toMatchObject({ kind: "multi", act: `conn_uses:${ana}` });
  // only the places it can be used in: Collector waits for a section's use, and a store for the Stores section's
  const items = (a.tap as { items: { key: string; on: boolean }[] }).items;
  expect(items.map((i) => `${i.key}=${i.on}`)).toEqual(["persons:stores=true", "persons:creators=false", "store:s_1=false", "collector:main=false", "project:3=false", "coach:main=false"]);
  const rm = s.rows[1]!.tap as { value: string; confirm: { text: string } };
  expect(rm.confirm.text).toContain("It's used in Stores (its default)");
  // a second Gmail in Creators: its default can be picked there
  await c.setUses(mail, { "persons:creators": true });
  const two = reg.addRuntime({ id: "creators-gmail-bb", kind: "gmail", type: "local", host: "", instance: null, secret: "persons/y" }).id;
  await c.setUses(two, { "persons:creators": true });
  const pick = c.phoneSection()!.rows.find((r) => r.id === "conn_default:persons:creators:gmail")!;
  expect(pick.tap).toMatchObject({ kind: "pick", act: "conn_default:persons:creators", selected: mail });
  expect(await c.phoneDo("conn_default:persons:creators", { value: two })).toContain("Default changed");
  expect(reg.resolve({ type: "persons", id: "creators" }, "gmail").account.id).toBe(two);
  // Use in… and Remove from the phone, the list checked again
  expect(await c.phoneDo(`conn_uses:${ana}`, { values: { "persons:stores": true, "store:s_1": true } })).toBe("Saved.");
  expect(await c.phoneDo(`conn_remove:${ana}`, { value: rm.value })).toContain("changed since it was shown");
  expect(reg.account(ana)?.removed).toBeUndefined();
  const again = (c.phoneSection()!.rows.find((r) => r.id === `conn_remove:${ana}`)!.tap as { value: string }).value;
  expect(await c.phoneDo(`conn_remove:${ana}`, { value: again })).toBe("Off Hub's list. Nothing was signed out.");
  expect(reg.account(ana)?.removed).toBe(true);
  expect(await c.phoneDo("conn_nope:x", {})).toBeNull();
  expect(await c.phoneDo(`conn_uses:${ana}`, { values: [] })).toBeNull();
});

test("the PC's cards: the action each one offers, done through Persons, and Remove by card checked again", async () => {
  const { reg, ana, c, asked } = rig();
  registerHosts(reg, { machine: "Mac", hosts: [host(9001, "100000000000000001", "ana"), { ...host(9002, "200000000000000002", "fagner"), owner: { who: "person" as const, name: "Fagner" } }, { ...host(9003, "300000000000000003", "bia"), owner: { who: "me" as const } }] });
  const mail = reg.addRuntime({ id: "creators-gmail-aa", kind: "gmail", type: "local", host: "", instance: null, secret: "persons/x" }).id;
  reg.sawIdentity("creators-gmail-aa", { value: "made.up@example.com" });
  reg.addRuntime({ id: "personal-gmail-bb", kind: "gmail", type: "local", host: "", instance: null, secret: "persons/y" });
  reg.sawIdentity("personal-gmail-bb", { value: "made.up@example.com" });
  const ig = reg.addRuntime({ id: "personal-instagram-cc", kind: "instagram", type: "local", host: "", instance: null, secret: "persons/z" }).id;
  await c.refresh(true);
  const v = c.view()!;
  const cards = v.kinds.flatMap((k) => k.cards.map((x) => `${x.login}:${x.action}`));
  // someone else's Discord at its sign-in page isn't signed in from here; your own is
  expect(cards).toEqual(["@ana:", "@fagner:", "@bia:signin", "made.up@example.com:reconnect", "Instagram account:session"]);
  const key = (login: string): string => v.kinds.flatMap((k) => k.cards).find((x) => x.login === login)!.key;
  expect(await c.signInPicture(reg.byIdentity("discord", "300000000000000003")!.id)).toEqual({ data: "AAAA", mime: "image/png" });
  await expect(c.signInPicture(reg.byIdentity("discord", "200000000000000002")!.id)).rejects.toThrow("your own");
  c.reconnect(key("made.up@example.com"));
  await c.session(key("Instagram account"), "sessionid=x");
  expect(() => c.reconnect(key("@ana"))).toThrow("another way");
  expect(asked).toEqual([`picture ${reg.byIdentity("discord", "300000000000000003")!.id}`, "connect creators-gmail-aa", "connect personal-gmail-bb", "session personal-instagram-cc sessionid=x"]);
  // Remove: one question saying the AI's Gmail ends too; both sign-ins of the address signed out, then off Hub
  asked.length = 0;
  const plan = c.cardRemoval(key("made.up@example.com"));
  expect(plan.text).toBe("Remove made.up@example.com? This signs made.up@example.com out of Hub, for you and the AI. Its chats stay in Hub.");
  expect((await c.removeCard(key("made.up@example.com"), "not it")).ok).toBe(false);
  expect(asked).toEqual([]);
  expect(await c.removeCard(key("made.up@example.com"), plan.expect)).toMatchObject({ ok: true });
  expect(asked).toEqual(["sign out creators-gmail-aa", "sign out personal-gmail-bb", "ai gmail out made.up@example.com"]);
  // someone else's Discord: off Hub only
  asked.length = 0;
  const f = c.cardRemoval(key("@fagner"));
  expect(f.text).toContain("It stays signed in on the MacBook");
  expect(await c.removeCard(key("@fagner"), f.expect)).toMatchObject({ ok: true });
  expect(asked).toEqual([]);
  expect(reg.accounts("gmail")).toEqual([]);
  expect(reg.account(mail)?.removed).toBe(true);
  expect(reg.account(ig)?.removed).toBeUndefined();
  expect(reg.account(ana)?.removed).toBeUndefined();
});

test("Add: Gmail and WhatsApp through Persons' own sign-in, Instagram's session checked (nothing stays when it fails), a new Discord", async () => {
  const { c, asked, added } = rig();
  expect(await c.add("gmail")).toBe("added-gmail-1");
  expect(await c.add("whatsapp")).toBe("added-whatsapp-1");
  expect(c.addState("added-whatsapp-1").status).toBe("connected");
  await c.cancelAdd("added-gmail-1");
  expect(await c.addInstagram("sessionid=x; ds_user_id=1")).toBe("ig.made.up");
  expect(asked).toEqual(["add gmail", "add whatsapp", "state added-whatsapp-1", "cancel added-gmail-1", "add instagram", "session added-instagram-1 sessionid=x; ds_user_id=1", "state added-instagram-1"]);
  // one Hub has already: refused, said
  asked.length = 0;
  Object.assign(added, { status: "refused", error: "@ig.made.up is in Hub already, so it wasn't added again." });
  await expect(c.addInstagram("sessionid=y; ds_user_id=1")).rejects.toThrow("in Hub already");
  // a session Instagram doesn't take: the new account goes again
  Object.assign(added, { status: "signed-out", error: "Instagram didn't take that session" });
  asked.length = 0;
  await expect(c.addInstagram("sessionid=z")).rejects.toThrow("didn't take");
  expect(asked).toContain("cancel added-instagram-1");
  expect(await c.addDiscord("cat")).toBe("acc_new");
  // (Discord isn't added through add)
  await expect(c.add("discord" as "gmail")).rejects.toThrow();
});

test("a Discord's sign-in, its captcha's window and Remove it: only your own account (owner me), never anyone else's", async () => {
  const { reg, c, asked } = rig();
  registerHosts(reg, { machine: "Mac", hosts: [host(9001, "100000000000000001", "ana"), { ...host(9002, "200000000000000002", "fagner"), owner: { who: "person" as const, name: "Fagner" } }, { ...host(9004, "400000000000000004", "unknown"), owner: { who: "person" as const, name: "Someone" } }] });
  const mine = reg.byIdentity("discord", "100000000000000001")!.id;
  for (const other of ["200000000000000002", "400000000000000004"]) {
    const id = reg.byIdentity("discord", other)!.id;
    await expect(c.discordShow(id)).rejects.toThrow("your own");
    await expect(c.discordSignIn(id)).rejects.toThrow("your own");
    await expect(c.removeNewDiscord(id)).rejects.toThrow("your own");
  }
  await expect(c.discordShow("acc_nobody")).rejects.toThrow("your own");
  expect(asked).toEqual([]);
  await c.discordShow(mine);
  await c.discordHide(mine);
  await c.discordSignIn(mine);
  expect(asked).toEqual([`show ${mine}`, `hide ${mine}`, `look ${mine}`]);
});
