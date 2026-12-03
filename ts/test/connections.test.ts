// Settings › Connections on the Hub's side (connections.ts): the places there are, the routes, and a removed project's
// uses. A made-up registry and made-up accounts; nothing signs in.
import { expect, test } from "bun:test";
import { type Account, Registry, registerHosts } from "../packages/connections/src/index.ts";
import { type Call } from "../packages/net/src/index.ts";
import { type AiSignIns, Connections, type ConnectionsDeps, projectPlace } from "../connections.ts";
import type { AddState } from "../packages/persons/src/service.ts";

const host = (port: number, id: string, username: string) => ({ port, tokenFile: `.config/h${port}/token`, user: { id, username }, name: username, owner: { who: "me" as const } });

function rig(o: { started?: boolean; ai?: AiSignIns; apps?: ConnectionsDeps["apps"] } = {}) {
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
    ...(o.ai ? { ai: o.ai } : {}),
    ...(o.apps ? { apps: o.apps } : {}),
  });
  const call = (method: string, path: string, body: unknown = null): Promise<{ status: number; body: unknown }> =>
    c.route({ method, path: path.split("/"), query: [], body, token: "", device: "", global: false } as Call).then((r) => r ?? { status: 0, body: null });
  return { reg, ana, c, call, changes, asked, added, setProjects: (p: typeof projects) => (projects = p) };
}

test("the places: the sections, the stores with an id that can be one, Collector, the projects and the Coach", () => {
  const { c } = rig();
  expect(c.places().map((p) => `${p.group}/${p.name}/${p.kinds.length}`)).toEqual(["Persons/Stores/5", "Persons/Creators/5", "Stores/Made-up store/5", "Collector/Collector/5", "Projects/proj/3", "Coach/Coach/3"]);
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

test("the phone's Connections: the PC's cards by kind, an action only when not ready, Remove checked again", async () => {
  const { reg, ana, c, asked } = rig();
  registerHosts(reg, { machine: "Mac", hosts: [host(9001, "100000000000000001", "ana"), { ...host(9002, "200000000000000002", "fagner"), owner: { who: "person" as const, name: "Fagner" } }, { ...host(9003, "300000000000000003", "bia"), owner: { who: "me" as const } }] });
  reg.addRuntime({ id: "creators-gmail-aa", kind: "gmail", type: "local", host: "", instance: null, secret: "persons/x" });
  reg.sawIdentity("creators-gmail-aa", { value: "made.up@example.com" });
  reg.addRuntime({ id: "personal-instagram-cc", kind: "instagram", type: "local", host: "", instance: null, secret: "persons/z" });
  await c.setUses(ana, { "persons:stores": true });
  await c.refresh(true);
  const s = (await c.phoneScreen())!;
  expect(s.poll).toBeUndefined();
  expect(s.sections.map((x) => `${x.id}/${x.title}`)).toEqual(["connections_discord/Connections", "connections_gmail/", "connections_whatsapp/", "connections_instagram/", "connections_tiktok/"]);
  const rows = s.sections.flatMap((x) => x.rows);
  expect(rows.map((r) => `${r.kind}:${r.title}:${r.sub}`)).toEqual([
    "head:Discord:",
    "login:@ana:",
    "login:@fagner:Sign in on the MacBook",
    "login:@bia:Sign in on the MacBook",
    "head:Gmail:",
    "login:made.up@example.com:Signed out",
    "head:WhatsApp:",
    "head:Instagram:",
    "login:Instagram account:Signed out",
    "head:TikTok:",
  ]);
  // nothing of the old screen: owners, ids, where it's used, defaults
  const shown = (t: unknown): string[] => (t && typeof t === "object" ? Object.entries(t).flatMap(([k, v]) => (["title", "sub", "text", "label"].includes(k) && typeof v === "string" ? [v] : shown(v))) : []);
  const words = shown(s).join("\n");
  for (const gone of ["Yours", "Used in", "default", "acc_", "This PC", "Use "]) expect(words).not.toContain(gone);
  expect(JSON.stringify(s)).not.toContain("conn_uses");
  const by = (t: string) => rows.find((r) => r.title === t)!;
  expect(by("@ana")).toMatchObject({ brand: "discord", tone: "", buttons: [{ label: "Remove", tone: "red", at: "end" }] });
  // someone else's Discord at its sign-in page: no action; your own: where to sign in (the PC shows the code)
  expect(by("@fagner").buttons!.map((b) => b.label)).toEqual(["Remove"]);
  expect(by("@bia")).toMatchObject({ tone: "amber", buttons: [{ label: "Sign in", at: "below", tap: { kind: "info", title: "Sign in from your PC" } }, { label: "Remove" }] });
  expect(by("made.up@example.com").buttons![0]).toMatchObject({ label: "Reconnect", tap: { kind: "do", act: "conn_reconnect:gmail:made.up@example.com" } });
  expect(by("Instagram account").buttons![0]).toMatchObject({ label: "Import again", tap: { kind: "do", act: "conn_import:id:" + reg.accountOf("personal-instagram-cc")!.id } });
  // Add per kind: Discord and Gmail say where (the PC), WhatsApp links here, Instagram and TikTok import the PC
  // browser's sign-in (on the PC)
  expect(rows.filter((r) => r.kind === "head").map((r) => r.buttons![0]!.tap.kind)).toEqual(["info", "info", "do", "do", "do"]);
  expect(JSON.stringify(rows[0]!.buttons)).toContain("Add Discord from your PC");
  // Remove: the PC's question (its title, the rest under it), checked again; Fagner's Discord only leaves Hub
  const rm = by("@fagner").buttons![0]!.tap as { act: string; value: string; confirm: { title: string; text: string; ok: string } };
  expect(rm.confirm).toEqual({ title: "Remove @fagner?", text: c.cardRemoval("discord:200000000000000002").text.replace("Remove @fagner? ", ""), ok: "Remove" });
  expect(rm.confirm.text).toContain("It stays signed in on the MacBook");
  const mail = by("made.up@example.com").buttons!.at(-1)!.tap as { act: string; value: string; confirm: { text: string } };
  expect(mail.confirm.text).toBe("This signs made.up@example.com out of Hub, for you and the AI. Its chats stay in Hub.");
  expect(await c.phoneDo(rm.act, { value: "not it" })).toBe("It changed since it was shown: confirm again.");
  expect(reg.byIdentity("discord", "200000000000000002")).toBeDefined();
  expect(await c.phoneDo(rm.act, { value: rm.value })).toBe("@fagner is off Hub. It stays signed in on the MacBook.");
  expect(asked).toEqual([]);
  expect(await c.phoneDo(mail.act, { value: mail.value })).toBe("made.up@example.com is signed out and off Hub. Its chats stay.");
  expect(asked).toEqual(["sign out creators-gmail-aa", "ai gmail out made.up@example.com"]);
  // Instagram's sign-in imported again from the PC's browser (a session pasted still works); an act that isn't one is refused
  asked.length = 0;
  expect(await c.phoneDo("conn_import:id:" + reg.accountOf("personal-instagram-cc")!.id, {})).toBe("Instagram connected again.");
  expect(await c.phoneDo("conn_session:id:" + reg.accountOf("personal-instagram-cc")!.id, { value: "  " })).toBe("Paste sessionid=…; ds_user_id=…");
  expect(await c.phoneDo("conn_session:id:" + reg.accountOf("personal-instagram-cc")!.id, { value: "sessionid=x" })).toBe("Instagram connected.");
  expect(asked).toEqual(["session personal-instagram-cc ", "session personal-instagram-cc sessionid=x"]);
  expect(await c.phoneDo("conn_nope:x", {})).toBeNull();
  expect(await c.phoneDo("conn_add:discord", {})).toBeNull();
  expect(await c.phoneDo("conn_uses:" + ana, { values: { "persons:creators": true } })).toBeNull();
});

test("the phone's WhatsApp Add: its code to scan, asked again while it links, said once it's in; given up when the phone left", async () => {
  const { reg, c, asked, added } = rig();
  Object.assign(added, { status: "signing-in", qr: "2@made-up-code", login: "" });
  expect(await c.phoneDo("conn_add:whatsapp", {})).toBe("");
  expect(asked).toEqual(["add whatsapp"]);
  let s = (await c.phoneScreen())!;
  expect(s.poll).toBe(3000);
  const wa = s.sections.find((x) => x.id === "connections_whatsapp")!.rows;
  expect(wa.map((r) => r.kind)).toEqual(["head", "qr"]);
  expect(wa[1]!.qr!.rows.length).toBe(wa[1]!.qr!.size);
  expect(wa[1]!.sub).toContain("If that WhatsApp is on this phone, add it from your PC instead");
  expect(wa[1]!.buttons![0]).toMatchObject({ label: "Cancel", tap: { kind: "do", act: "conn_add_cancel" } });
  // an older phone: a row saying it can't show the code, its tap stops it
  expect(wa[1]!.alt).toMatchObject({ kind: "row", title: "Linking a WhatsApp", tap: { act: "conn_add_cancel" } });
  // in: said once, nothing asked again
  Object.assign(added, { status: "connected", qr: null, login: "+5521900000000" });
  s = (await c.phoneScreen())!;
  expect(s.say).toBe("+5521900000000 is in Hub now. Add it to a Persons section from that section's + menu.");
  expect(s.poll).toBeUndefined();
  expect((await c.phoneScreen())!.say).toBeUndefined();
  // a second one, cancelled
  Object.assign(added, { status: "signing-in", qr: null });
  asked.length = 0;
  await c.phoneDo("conn_add:whatsapp", {});
  expect((await c.phoneScreen())!.sections.find((x) => x.id === "connections_whatsapp")!.rows[1]).toMatchObject({ kind: "login", title: "Linking a WhatsApp…", sub: "Getting a code…" });
  expect(await c.phoneDo("conn_add_cancel", {})).toBe("");
  expect(asked.filter((x) => !x.startsWith("state"))).toEqual(["add whatsapp", "cancel added-whatsapp-1"]);
  expect((await c.phoneScreen())!.poll).toBeUndefined();
  void reg;
});

test("the phone's Instagram Add: the PC's browser's sign-in imported, who it is said", async () => {
  const { c, asked } = rig();
  expect(await c.phoneDo("conn_add:instagram", { value: "" })).toBe("ig.made.up is in Hub now. Add it to a Persons section from that section's + menu.");
  expect(asked).toEqual(["add instagram", "session added-instagram-1 Helium", "state added-instagram-1"]);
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
  expect(cards).toEqual(["@ana:", "@fagner:", "@bia:signin", "made.up@example.com:reconnect", "Instagram account:import"]);
  const key = (login: string): string => v.kinds.flatMap((k) => k.cards).find((x) => x.login === login)!.key;
  expect(await c.signInPicture(reg.byIdentity("discord", "300000000000000003")!.id)).toEqual({ data: "AAAA", mime: "image/png" });
  await expect(c.signInPicture(reg.byIdentity("discord", "200000000000000002")!.id)).rejects.toThrow("your own");
  c.reconnect(key("made.up@example.com"));
  await c.importAgain(key("Instagram account"));
  expect(() => c.reconnect(key("@ana"))).toThrow("another way");
  expect(asked).toEqual([`picture ${reg.byIdentity("discord", "300000000000000003")!.id}`, "connect creators-gmail-aa", "connect personal-gmail-bb", "session personal-instagram-cc "]);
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

test("signed out: a Discord, Gmail or WhatsApp has no card on the PC or the phone (Instagram keeps its); Discord's Add signs yours in again", async () => {
  const reg = new Registry(null);
  registerHosts(reg, { machine: "Mac", hosts: [host(9001, "100000000000000001", "ana"), host(9003, "300000000000000003", "bia"), { ...host(9002, "200000000000000002", "fagner"), owner: { who: "person" as const, name: "Fagner" } }] });
  reg.addRuntime({ id: "creators-gmail-aa", kind: "gmail", type: "local", host: "", instance: null, secret: "persons/x" });
  reg.sawIdentity("creators-gmail-aa", { value: "out@example.com" });
  reg.addRuntime({ id: "personal-whatsapp-bb", kind: "whatsapp", type: "local", host: "", instance: null, secret: "persons/y" });
  reg.sawIdentity("personal-whatsapp-bb", { value: "5521900000000", username: "+5521900000000" });
  reg.addRuntime({ id: "personal-instagram-cc", kind: "instagram", type: "local", host: "", instance: null, secret: "persons/z" });
  const bia = reg.byIdentity("discord", "300000000000000003")!.id;
  const fagner = reg.byIdentity("discord", "200000000000000002")!.id;
  const ana = reg.byIdentity("discord", "100000000000000001")!.id;
  const made: string[] = [];
  const c = new Connections({
    persons: () => ({
      registry: reg,
      sections: () => [{ id: "stores", name: "Stores" }],
      stores: () => [],
      // ana ready; bia (yours) and fagner at the sign-in page; the Gmail and WhatsApp signed out; Instagram's session ended
      status: async (a: Account) => (a.id === ana ? { ready: true, note: "" } : a.kind === "discord" ? { ready: false, note: "Sign in on the MacBook", host: "login", signedOut: true } : { ready: false, note: "Signed out", live: true, signedOut: true }),
      change: async (fn) => fn(reg),
      signInPicture: async () => ({ data: "", mime: "" }),
      connect: () => {},
      setSession: async () => {},
      signOut: async () => {},
      addAccount: async () => "x",
      addState: () => ({ status: "gone", qr: null, error: "", login: "" }),
      cancelAdd: async () => {},
      addDiscord: async () => (made.push("new instance"), "acc_new"),
      discordSignIn: async () => ({ state: "login" as const, note: "", captcha: false, user: null, done: false, refused: "", removable: false }),
      discordShow: async () => {},
      discordHide: async () => {},
      removeNewDiscord: async () => {},
    }),
    projects: () => [],
    collector: false,
    coach: false,
    pcName: (id) => id,
  });
  await c.refresh(true);
  expect(c.view()!.kinds.map((k) => `${k.kind}:${k.cards.map((x) => x.login).join(",")}`)).toEqual(["discord:@ana", "gmail:", "whatsapp:", "instagram:Instagram account", "tiktok:"]);
  // still in Hub, and still where they're used
  expect(reg.account(bia)?.removed).toBeUndefined();
  expect(c.view()!.kinds[1]!.accounts.map((a) => a.name)).toContain("out@example.com");
  const phone = (await c.phoneScreen())!.sections.flatMap((x) => x.rows).filter((r) => r.kind === "login").map((r) => r.title);
  expect(phone).toEqual(["@ana", "Instagram account"]);
  // Discord's Add: your own signed-out one signs in again (no new instance); Fagner's is never signed in from here
  expect(await c.addDiscord()).toBe(bia);
  expect(made).toEqual([]);
  void fagner;
});

/** The AI's own sign-ins, made up: Gmail addresses, a WhatsApp link (or none), a link that may be waiting. */
function fakeAi(asked: string[], o: { gmail?: string[]; whatsapp?: { number: string; ready?: boolean } | null } = {}) {
  const st = { gmail: [...(o.gmail ?? [])], whatsapp: o.whatsapp ?? null, linking: undefined as { qr: string; note: string } | undefined };
  const ai: AiSignIns = {
    gmail: () => st.gmail,
    gmailSignOut: (x) => {
      asked.push(`ai gmail out ${x}`);
      st.gmail = st.gmail.filter((y) => y !== x);
    },
    whatsapp: () => (st.whatsapp ? { number: st.whatsapp.number, login: `+${st.whatsapp.number}`, ready: st.whatsapp.ready !== false, note: st.whatsapp.ready === false ? "Offline, retrying" : "" } : null),
    whatsappSignOut: async () => {
      asked.push("ai whatsapp out");
      st.whatsapp = null;
    },
    whatsappLink: () => {
      asked.push("ai whatsapp link");
      st.linking = { qr: "https://wa.me/settings/linked_devices#made-up", note: "Scan with WhatsApp" };
    },
    whatsappLinking: () => st.linking,
    whatsappError: () => undefined,
    whatsappCancel: () => {
      asked.push("ai whatsapp cancel");
      st.linking = undefined;
    },
  };
  return { ai, st };
}

test("the AI's own Gmail and WhatsApp are logins: one card per real login, Remove signs out Persons' and the AI's", async () => {
  const asked: string[] = [];
  const { ai, st } = fakeAi(asked, { gmail: ["Made.Up@example.com", "only.ai@example.com"], whatsapp: { number: "5521900000001" } });
  const r = rig({ ai });
  const { reg, c } = r;
  // Persons: the same Gmail address (ready), the AI's WhatsApp number signed out (so it had no card of its own)
  reg.addRuntime({ id: "creators-gmail-aa", kind: "gmail", type: "local", host: "", instance: null, secret: "persons/x" });
  reg.sawIdentity("creators-gmail-aa", { value: "made.up@example.com" });
  reg.addRuntime({ id: "personal-whatsapp-bb", kind: "whatsapp", type: "local", host: "", instance: null, secret: "persons/y" });
  reg.sawIdentity("personal-whatsapp-bb", { value: "5521900000001", username: "+5521900000001" });
  const wa = reg.accountOf("personal-whatsapp-bb")!.id;
  // (the rig says every Gmail and WhatsApp of Persons is signed out; this one isn't, the WhatsApp is)
  const mail = reg.accountOf("creators-gmail-aa")!.id;
  (c as unknown as { statuses: Map<string, unknown> }).statuses.set(mail, { ready: true, note: "", action: "", signedOut: false });
  (c as unknown as { statuses: Map<string, unknown> }).statuses.set(wa, { ready: false, note: "Signed out", action: "reconnect", signedOut: true });
  const v = c.view()!;
  const cards = (k: string) => v.kinds.find((x) => x.kind === k)!.cards.map((x) => `${x.login}|${x.ids.length}|${x.ready}|${x.ai}`);
  expect(cards("gmail")).toEqual(["made.up@example.com|1|true|true", "only.ai@example.com|0|true|true"]);
  // one card for the number: the AI's link is up, Persons' signed-out account goes with it
  expect(cards("whatsapp")).toEqual(["+5521900000001|1|true|true"]);
  // Remove on a shared Gmail: Persons' sign-in out, off Hub, then the AI's
  const g = c.cardRemoval("gmail:made.up@example.com");
  expect(g.text).toBe("Remove made.up@example.com? This signs made.up@example.com out of Hub, for you and the AI. Its chats stay in Hub.");
  expect(await c.removeCard("gmail:made.up@example.com", g.expect)).toMatchObject({ ok: true });
  expect([r.asked, asked]).toEqual([["sign out creators-gmail-aa"], ["ai gmail out Made.Up@example.com"]]);
  expect(reg.account(mail)?.removed).toBe(true);
  // the AI's alone: its sign-out only, the registry untouched
  asked.length = 0;
  const rev = reg.rev;
  const o = c.cardRemoval("gmail:only.ai@example.com");
  expect(await c.removeCard("gmail:only.ai@example.com", o.expect)).toMatchObject({ ok: true, said: "only.ai@example.com is signed out and off Hub. Its chats stay." });
  expect([asked, reg.rev]).toEqual([["ai gmail out only.ai@example.com"], rev]);
  // the WhatsApp: Persons' one was signed out already (not signed out again), off Hub; the AI's unlinked
  asked.length = 0;
  r.asked.length = 0;
  const w = c.cardRemoval("whatsapp:5521900000001");
  expect(w.text).toBe("Remove +5521900000001? This unlinks Hub from that WhatsApp, for you and the AI. Its chats stay in Hub.");
  expect(await c.removeCard("whatsapp:5521900000001", w.expect)).toMatchObject({ ok: true });
  expect([r.asked, asked]).toEqual([[], ["ai whatsapp out"]]);
  expect(reg.account(wa)?.removed).toBe(true);
  expect([st.gmail, st.whatsapp]).toEqual([[], null]);
  expect(c.view()!.kinds.flatMap((k) => k.cards).filter((x) => x.kind === "gmail" || x.kind === "whatsapp")).toEqual([]);
});

test("a WhatsApp the AI isn't linked to offers Link for the AI on the phone; its code shows there; Apps are cards", async () => {
  const asked: string[] = [];
  const { ai } = fakeAi(asked);
  const acts: string[] = [];
  const apps: ConnectionsDeps["apps"] = {
    cards: () => [
      { id: "github", label: "GitHub", kind: "app", status: "Signed in as sam-made-up", tone: "", signedIn: true, pending: null, key: false, getKey: "", found: true, off: false },
      { id: "context7", label: "Context7", kind: "app", status: "Not signed in", tone: "", signedIn: false, pending: null, key: true, getKey: "https://context7.com/dashboard", found: true, off: false },
      { id: "vercel", label: "Vercel", kind: "app", status: "Not signed in", tone: "", signedIn: false, pending: null, key: false, getKey: "", found: true, off: false },
      { id: "playwright", label: "Playwright", kind: "local", status: "On for the AI", tone: "", signedIn: false, pending: null, key: false, getKey: "", found: true, off: false },
    ],
    act: (what, id, value) => (acts.push(`${what} ${id} ${value}`), what === "signout" ? `${id} is signed out.` : ""),
  };
  const { reg, c } = rig({ ai, apps });
  reg.addRuntime({ id: "creators-whatsapp-aa", kind: "whatsapp", type: "local", host: "", instance: null, secret: "persons/x" });
  reg.sawIdentity("creators-whatsapp-aa", { value: "5521900000002", username: "+5521900000002" });
  (c as unknown as { statuses: Map<string, unknown> }).statuses.set(reg.accountOf("creators-whatsapp-aa")!.id, { ready: true, note: "", action: "", signedOut: false });
  type R = { id: string; kind?: string; title: string; sub?: string; buttons?: { label: string; tap: { kind: string; act?: string } }[] };
  const screen = async () => (await c.phoneScreen())!;
  const rows = (s: Awaited<ReturnType<typeof screen>>) => s.sections.flatMap((x) => x.rows as unknown as R[]);
  let s = await screen();
  const card = rows(s).find((x) => x.id === "conn:whatsapp:5521900000002")!;
  expect(card.buttons!.map((b) => `${b.label}:${b.tap.kind}:${b.tap.act ?? ""}`)).toEqual(["Link for the AI:do:conn_ailink", "Remove:do:conn_remove:whatsapp:5521900000002"]);
  const appRows = s.sections.at(-1)!.rows as unknown as R[];
  expect(appRows.map((x) => `${x.title}|${x.sub ?? ""}|${x.buttons?.map((b) => `${b.label}:${b.tap.kind}`).join(",") ?? ""}`)).toEqual([
    "Apps||",
    "GitHub|Signed in as sam-made-up|Sign out:do",
    "Context7|Not signed in|Sign in:form",
    "Vercel|Not signed in|Sign in:info",
    "Playwright|On for the AI|Turn off:do",
  ]);
  expect(await c.phoneDo("conn_ailink", {})).toBe("");
  s = await screen();
  expect(s.poll).toBe(3000);
  expect(rows(s).find((x) => x.id === "conn_ailinking")?.kind).toBe("qr");
  // (one link at a time: no more Link for the AI while it waits)
  expect(rows(s).find((x) => x.id === "conn:whatsapp:5521900000002")!.buttons!.map((b) => b.label)).toEqual(["Remove"]);
  expect(await c.phoneDo("conn_ailink_cancel", {})).toBe("");
  expect(await c.phoneDo("app_signout:github", {})).toBe("github is signed out.");
  expect(await c.phoneDo("app_key:context7", { value: "made-up-key" })).toBe("");
  expect(await c.phoneDo("app_toggle:playwright", {})).toBe("");
  expect(asked).toEqual(["ai whatsapp link", "ai whatsapp cancel"]);
  expect(acts).toEqual(["signout github ", "save-key context7 made-up-key", "toggle playwright "]);
});

test("TikTok: Add imports the browser's sign-in (Helium first, else a browser that has one), one per PC; Import again; the card's action", async () => {
  const { c, asked, added, reg } = rig();
  Object.assign(added, { status: "connected", error: "", login: "@mara.studio" });
  expect(await c.addTiktok()).toBe("@mara.studio");
  expect(asked).toEqual(["add tiktok", "session added-tiktok-1 Helium", "state added-tiktok-1"]);
  // the browser said who it is: a second Add is refused (one profile holds TikTok's sign-in)
  reg.addRuntime({ id: "added-tiktok-1", kind: "tiktok", type: "local", host: "", instance: null, secret: "persons/tiktok-added-tiktok-1.json" });
  reg.sawIdentity("added-tiktok-1", { value: "7000000000000000001", username: "mara.studio" });
  await expect(c.addTiktok()).rejects.toThrow("Hub has a TikTok already (@mara.studio)");
  asked.length = 0;
  await c.importAgain("tiktok:7000000000000000001");
  expect(asked).toEqual(["session added-tiktok-1 "]);
  const a = reg.accounts("tiktok")[0]!;
  const { actionFor } = await import("../connections.ts");
  expect(actionFor(a, { ready: false, live: true })).toBe("import");
  expect(actionFor(a, { ready: true, live: true })).toBe("");
  // the phone: Add runs it, a card not ready offers Import again
  expect(await c.phoneDo("conn_import:tiktok:7000000000000000001", {})).toBe("TikTok connected again.");
});

test("TikTok's Add that finds no sign-in: the new account goes again, and it says so", async () => {
  const { c, asked, added } = rig();
  Object.assign(added, { status: "signed-out", error: "Helium has no TikTok sign-in: sign in to tiktok.com there first", login: "" });
  await expect(c.addTiktok("Helium")).rejects.toThrow("no TikTok sign-in");
  expect(asked).toContain("cancel added-tiktok-1");
});

test("Instagram: Add imports the browser's sign-in (Helium first, else a browser that has one; none: said, nothing added); Import again; the card's action", async () => {
  const { c, asked, added, reg } = rig();
  // the browsers this PC has, as Persons finds them (nothing decrypted: only whether a session is there)
  let browsers = [{ name: "Helium", signedIn: false }, { name: "Google Chrome", signedIn: true }];
  const d = (c as unknown as { d: { persons: () => Record<string, unknown> | null } }).d;
  const before = d.persons;
  d.persons = () => ({ ...before()!, instagramBrowsers: async () => browsers });
  // only Chrome has an Instagram sign-in: it's the one imported
  Object.assign(added, { status: "connected", error: "", login: "@ig.made.up" });
  expect(await c.addInstagram()).toBe("@ig.made.up");
  expect(asked).toEqual(["add instagram", "session added-instagram-1 Google Chrome", "state added-instagram-1"]);
  // no browser signed in: nothing is added, and it says where to sign in
  asked.length = 0;
  browsers = [{ name: "Helium", signedIn: false }];
  await expect(c.addInstagram()).rejects.toThrow("sign in to instagram.com in Helium, then Add");
  expect(asked).toEqual([]);
  // the card: Import again when it isn't ready, done through Persons with no cookie typed
  reg.addRuntime({ id: "added-instagram-1", kind: "instagram", type: "local", host: "", instance: null, secret: "persons/instagram-added-instagram-1.json" });
  reg.sawIdentity("added-instagram-1", { value: "5550001", username: "ig.made.up" });
  const a = reg.accounts("instagram")[0]!;
  const { actionFor } = await import("../connections.ts");
  expect(actionFor(a, { ready: false, live: true })).toBe("import");
  await c.refresh(true);
  expect(c.view()!.kinds.find((k) => k.kind === "instagram")!.cards.map((x) => x.login)).toEqual(["@ig.made.up"]);
  await c.importAgain("instagram:5550001");
  expect(asked).toEqual(["session added-instagram-1 "]);
});
