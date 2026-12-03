// Settings › Connections on the PC (settings-connections.ts): one simple card per login, by kind, and what its buttons do.
// A made-up hub; nothing signs in or out.
import { expect, test } from "bun:test";
import { type AddState, type CenterCard, type CenterView, connectionsBlocks, connectionsTab, type ConnectionsHost, PICTURE_EVERY_MS, type SignInState, SIGN_IN_MS, TICK_MS } from "../src/logic/settings-connections.ts";

const card = (over: Partial<CenterCard>): CenterCard => ({ key: "discord:100000000000000001", kind: "discord", login: "@ana", ids: ["acc_a"], ready: true, status: "", action: "", ...over });
const PX = { width: 1, height: 1, data: new Uint8ClampedArray(4) };

function fake(v: CenterView | null) {
  const log: string[] = [];
  let plan = { expect: "e1", text: "Remove made.up@example.com? This signs made.up@example.com out of Hub. Its chats stay in Hub." };
  const look: SignInState = { state: "login", note: "", captcha: false, done: false, refused: "", removable: false, user: null };
  const added: AddState = { status: "signing-in", qr: null, error: "", login: "" };
  let tab: { blocks(): unknown } | null = null;
  /** Whether the page is on screen: `changed` draws it again only then. */
  const screen = { on: true };
  /** addDiscord fails as a MacBook short of memory does. */
  const ctl = { failAdd: false, igSignedOut: false };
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
    picture: async (account) => (log.push(`picture ${account}`), PX),
    reconnect: (key) => void log.push(`reconnect ${key}`),
    session: async (key, cookie) => void log.push(`session ${key} ${cookie}`),
    add: async (kind) => (log.push(`add ${kind}`), `added-${kind}-1`),
    addInstagram: async (from) => {
      log.push(`add instagram ${from ?? "(browser)"}`);
      if (ctl.igSignedOut) throw new Error("Helium has no Instagram sign-in: sign in to instagram.com there first");
      return "@ig.made.up";
    },
    addState: (id) => (log.push(`state ${id}`), { ...added }),
    cancelAdd: async (id) => void log.push(`cancel ${id}`),
    addDiscord: async (name) => {
      log.push(`add discord ${name ?? "(auto)"}`);
      if (ctl.failAdd) throw new Error("The MacBook has 1.2 GB free; a new Discord needs 1.5 GB (it uses about 0.7 GB).");
      return "acc_new";
    },
    discordSignIn: async (account) => (log.push(`look ${account}`), { ...look }),
    discordShow: async (account) => void log.push(`show ${account}`),
    discordHide: async (account) => void log.push(`hide ${account}`),
    removeNewDiscord: async (account) => void log.push(`remove new ${account}`),
    qrImage: (text) => (log.push(`qr ${text}`), PX),
    changed: () => {
      log.push("changed");
      if (screen.on) tab?.blocks();
    },
  };
  return Object.assign(ctl, { host, log, look, added, screen, bind: (t: { blocks(): unknown }) => (tab = t) });
}

/** A clock moved by hand: its interval runs when `run` is called. */
function clock(start = 1000) {
  const c = { at: start, fns: new Map<number, () => void>(), n: 0 };
  return {
    c,
    opts: {
      now: () => c.at,
      every: (f: () => void) => {
        c.fns.set(++c.n, f);
        return c.n;
      },
      stop: (t: unknown) => void c.fns.delete(t as number),
    },
    /** Time goes on by `ms`, one tick each TICK_MS. */
    async pass(ms: number) {
      for (let t = 0; t < ms; t += TICK_MS) {
        c.at += TICK_MS;
        for (const f of [...c.fns.values()]) f();
        await new Promise((r) => setTimeout(r, 0));
        await new Promise((r) => setTimeout(r, 0));
      }
    },
    running: () => c.fns.size > 0,
  };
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
const state = () => ({ removing: null, pasting: null, adding: null, signin: null, error: "", said: "" });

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
  expect(b.filter((x) => x.kind === "copy").map((x) => x.text).slice(1)).toEqual(["None signed in."]);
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

test("each kind's heading has Add", () => {
  const { host } = fake(VIEW());
  const b = connectionsBlocks(host, state());
  expect(b.filter((x) => x.kind === "title").map((x) => x.buttons.map((y) => `${y.key}/${y.label}`).join())).toEqual(["add:discord/Add", "add:gmail/Add", "add:whatsapp/Add", "add:instagram/Add"]);
});

test("Reconnect and Instagram's session pasted, as before", async () => {
  const { host, log } = fake(VIEW());
  const tab = connectionsTab(host);
  tab.pressed("reconnect:gmail:made.up@example.com");
  expect(log).toContain("reconnect gmail:made.up@example.com");
  tab.pressed("session:id:acc_i");
  const ig = tab.blocks().flatMap((x) => x.rows).find((r) => r.key === "id:acc_i")!;
  expect(ig.edit[0]!.fields[0]).toMatchObject({ password: true });
  expect(tab.submitted("save:id:acc_i", [" "])).toContain("Paste");
  expect(tab.submitted("save:id:acc_i", ["sessionid=x; ds_user_id=1"])).toBe("");
  await tick();
  expect(log).toContain("session id:acc_i sessionid=x; ds_user_id=1");
});

test("Discord's sign-in: the code alone, big, renewed every 30 s only while at the sign-in page; it stops when closed", async () => {
  const f = fake(VIEW());
  const k = clock();
  const tab = connectionsTab(f.host, k.opts);
  f.bind(tab);
  tab.pressed("signin:discord:2");
  await tick();
  await tick();
  const pictures = () => f.log.filter((l) => l.startsWith("picture")).length;
  expect(pictures()).toBe(1);
  const pic = tab.blocks().find((x) => x.kind === "picture")!;
  expect(pic.height).toBeGreaterThanOrEqual(300);
  await k.pass(PICTURE_EVERY_MS - TICK_MS);
  expect(pictures()).toBe(1);
  await k.pass(TICK_MS);
  expect(pictures()).toBe(2);
  await k.pass(PICTURE_EVERY_MS);
  expect(pictures()).toBe(3);
  // not at its sign-in page (loading): no new picture, and none shown
  f.look.state = "loading";
  await k.pass(PICTURE_EVERY_MS * 2);
  expect(pictures()).toBe(3);
  expect(tab.blocks().filter((x) => x.kind === "picture")).toHaveLength(0);
  f.look.state = "login";
  await k.pass(TICK_MS);
  expect(pictures()).toBe(4);
  // Done: nothing more is asked
  tab.pressed("signin-close");
  expect(k.running()).toBe(false);
  const looks = f.log.filter((l) => l.startsWith("look")).length;
  await k.pass(PICTURE_EVERY_MS * 3);
  expect(f.log.filter((l) => l.startsWith("look")).length).toBe(looks);
  expect(pictures()).toBe(4);
});

test("Discord's sign-in stops once signed in (and hides its window), after 10 minutes, or when the page isn't shown", async () => {
  {
    const f = fake(VIEW());
    const k = clock();
    const tab = connectionsTab(f.host, k.opts);
    f.bind(tab);
    tab.pressed("signin:discord:2");
    await k.pass(TICK_MS);
    f.look.done = true;
    f.look.state = "ready";
    f.look.user = { id: "200000000000000002", username: "bia" };
    await k.pass(TICK_MS);
    expect(k.running()).toBe(false);
    expect(f.log).toContain("hide acc_a");
    expect(tab.blocks().find((x) => x.kind === "status")?.text).toBe("Signed in as @bia.");
  }
  {
    const f = fake(VIEW());
    const k = clock();
    const tab = connectionsTab(f.host, k.opts);
    f.bind(tab);
    tab.pressed("signin:discord:2");
    await k.pass(SIGN_IN_MS + TICK_MS);
    expect(k.running()).toBe(false);
    expect(tab.blocks().filter((x) => x.kind === "picture")).toHaveLength(0);
    expect(f.log.filter((l) => l.startsWith("picture")).length).toBe(SIGN_IN_MS / PICTURE_EVERY_MS);
  }
  {
    const f = fake(VIEW());
    const k = clock();
    const tab = connectionsTab(f.host, k.opts);
    f.bind(tab);
    tab.pressed("signin:discord:2");
    await k.pass(TICK_MS);
    f.screen.on = false;
    await k.pass(TICK_MS);
    expect(k.running()).toBe(false);
    const n = f.log.length;
    await k.pass(PICTURE_EVERY_MS * 2);
    expect(f.log.length).toBe(n);
  }
});

test("a captcha: said, and shown on the MacBook only when tapped, on that account's own instance", async () => {
  const f = fake(VIEW());
  const k = clock();
  const tab = connectionsTab(f.host, k.opts);
  f.bind(tab);
  f.look.captcha = true;
  f.look.state = "captcha";
  tab.pressed("signin:discord:2");
  await k.pass(TICK_MS);
  const b = tab.blocks();
  expect(b.find((x) => x.kind === "status")?.text).toBe("Discord wants a captcha. Solve it in Discord's window on the MacBook.");
  expect(b.filter((x) => x.kind === "picture")).toHaveLength(0);
  expect(f.log.filter((l) => l.startsWith("show"))).toEqual([]);
  tab.pressed("signin-show");
  await tick();
  expect(f.log.filter((l) => l.startsWith("show"))).toEqual(["show acc_a"]);
  expect(b.flatMap((x) => x.buttons).map((x) => x.label)).toContain("Show it on the MacBook");
});

test("Add Gmail and WhatsApp: Persons' own sign-in; WhatsApp's code shown; signed in, it's said; Cancel gives up a new one", async () => {
  const f = fake(VIEW());
  const k = clock();
  const tab = connectionsTab(f.host, k.opts);
  f.bind(tab);
  tab.pressed("add:gmail");
  await tick();
  expect(f.log).toContain("add gmail");
  expect(tab.blocks().find((x) => x.kind === "status")?.text).toContain("Finish in your browser");
  f.added.status = "connected";
  f.added.login = "made.up@example.com";
  await k.pass(TICK_MS);
  expect(tab.blocks().find((x) => x.kind === "status")?.text).toBe("made.up@example.com is in Hub now. Add it to a Persons section from that section's + menu.");
  expect(k.running()).toBe(false);
  // WhatsApp: its code, then given up
  f.added.status = "signing-in";
  f.added.qr = "2@made-up-pairing-code";
  tab.pressed("add:whatsapp");
  await tick();
  await k.pass(TICK_MS);
  expect(tab.blocks().find((x) => x.kind === "qr")?.text).toContain("Linked devices");
  expect(f.log).toContain("qr 2@made-up-pairing-code");
  tab.pressed("add-cancel");
  await tick();
  expect(f.log).toContain("cancel added-whatsapp-1");
  expect(k.running()).toBe(false);
  // a number Hub has already: said
  tab.pressed("add:whatsapp");
  await tick();
  f.added.status = "refused";
  f.added.error = "+5511987650001 is in Hub already, so the new link was undone.";
  await k.pass(TICK_MS);
  expect(tab.blocks().find((x) => x.kind === "status")?.text).toBe("+5511987650001 is in Hub already, so the new link was undone.");
});

test("Add Instagram: nothing to type, the browser's sign-in is imported straight away, then who it is; a browser signed out says so", async () => {
  const f = fake(VIEW());
  const tab = connectionsTab(f.host, clock().opts);
  f.bind(tab);
  f.igSignedOut = true;
  tab.pressed("add:instagram");
  expect(tab.blocks().some((x) => x.kind === "form")).toBe(false);
  expect(tab.blocks().find((x) => x.kind === "status")?.text).toContain("Taking your Instagram sign-in from your browser");
  await tick();
  expect(tab.blocks().find((x) => x.kind === "status")?.text).toContain("Helium has no Instagram sign-in");
  f.igSignedOut = false;
  tab.pressed("add:instagram");
  await tick();
  expect(f.log).toContain("add instagram (browser)");
  expect(tab.blocks().find((x) => x.kind === "status")?.text).toContain("@ig.made.up is in Hub now");
});

test("Add Discord: no name asked, made straight away (the memory it needs said), its code follows; a failure said; one Hub has already is refused, with Remove it", async () => {
  const f = fake(VIEW());
  const k = clock();
  const tab = connectionsTab(f.host, k.opts);
  f.bind(tab);
  f.failAdd = true;
  tab.pressed("add:discord");
  const b = tab.blocks();
  expect(b.some((x) => x.kind === "form")).toBe(false);
  expect(b.find((x) => x.kind === "status")?.text).toBe("Setting up a Discord on the MacBook…");
  expect(b.find((x) => x.kind === "copy" && x.text.includes("0.7 GB"))?.text).toContain("1.5 GB is free");
  expect(f.log).toContain("add discord (auto)");
  await tick();
  expect(tab.blocks().find((x) => x.kind === "status")?.text).toContain("1.2 GB free");
  f.failAdd = false;
  tab.pressed("add:discord");
  await tick();
  await tick();
  expect(f.log.filter((x) => x === "add discord (auto)")).toHaveLength(2);
  expect(f.log).toContain("look acc_new");
  // its code, big, with Remove it from the MacBook while nobody signed in
  f.look.removable = true;
  await k.pass(TICK_MS);
  await tick();
  expect(tab.blocks().some((x) => x.kind === "picture")).toBe(true);
  f.look.refused = "@ana is in Hub already, so this new Discord isn't added. Sign it out in its window on the MacBook, or remove it.";
  await k.pass(TICK_MS);
  const now = tab.blocks();
  expect(now.find((x) => x.kind === "status")?.text).toContain("is in Hub already");
  expect(now.flatMap((x) => x.buttons).map((x) => x.label)).toContain("Remove it from the MacBook");
  tab.pressed("signin-remove");
  await tick();
  expect(f.log).toContain("remove new acc_new");
  expect(k.running()).toBe(false);
});

test("before Persons has started: said, no cards", () => {
  const { host } = fake(null);
  const b = connectionsBlocks(host, state());
  expect(b.map((x) => x.kind)).toEqual(["copy", "copy"]);
  expect(b[1]!.text).toContain("Persons hasn't started yet");
});

test("the AI's other apps are cards under the kinds: logo, who's signed in, Sign in / Sign out; a key app's form; Link for the AI", () => {
  const f = fake({ kinds: [{ kind: "whatsapp", title: "WhatsApp", cards: [card({ key: "whatsapp:5521900000002", kind: "whatsapp", login: "+5521900000002" })] }] });
  const log = f.log;
  const apps = [
    { id: "github", label: "GitHub", kind: "app" as const, status: "Signed in as sam-made-up", tone: "" as const, signedIn: true, pending: null, key: false, getKey: "", found: true, off: false },
    { id: "context7", label: "Context7", kind: "app" as const, status: "Not signed in", tone: "" as const, signedIn: false, pending: null, key: true, getKey: "https://context7.com/dashboard", found: true, off: false },
    { id: "vercel", label: "Vercel", kind: "app" as const, status: "Enter the code below in your browser", tone: "busy" as const, signedIn: false, pending: { code: "ABCD-1234", url: true, note: "" }, key: false, getKey: "", found: true, off: false },
  ];
  let linking: { qr: string; note: string } | undefined;
  const host: ConnectionsHost = {
    ...f.host,
    apps: () => apps,
    appAct: (what, id, value) => (log.push(`app ${what} ${id} ${value}`), what === "save-key" ? "Context7 is signed in." : ""),
    logo: (name) => (name === "GitHub" ? { image: PX, icon: "" } : { image: null, icon: "" }),
    pendingUrl: () => "https://example.com/device",
    openUrl: (u) => void log.push(`open ${u}`),
    copyText: (t) => void log.push(`copy ${t}`),
    aiWhatsappFree: () => linking === undefined,
    aiWhatsappLinking: () => linking,
    aiWhatsappLink: () => void (linking = { qr: "made-up-code", note: "" }),
    aiWhatsappCancel: () => void (linking = undefined),
  };
  const tab = connectionsTab(host);
  const rowsOf = () => tab.blocks().flatMap((b) => b.rows);
  const titles = () => tab.blocks().filter((b) => b.kind === "title").map((b) => b.title);
  expect(titles()).toEqual(["WhatsApp", "Apps"]);
  const appRows = () => rowsOf().filter((r) => r.key.startsWith("app:"));
  expect(appRows().map((r) => `${r.title}|${r.line || r.note}|${r.has_photo ? "logo" : r.icon}|${r.buttons.map((b) => b.label).join(",")}`)).toEqual([
    "GitHub|Signed in as sam-made-up|logo|Sign out",
    "Context7|Not signed in||Sign in",
    "Vercel|Enter the code below in your browser||Cancel",
  ]);
  // the code to type, with Copy and Open
  expect(tab.blocks().some((b) => b.kind === "copy" && b.text === "Code: ABCD-1234")).toBe(true);
  tab.pressed("app-copy:vercel");
  tab.pressed("app-open:vercel");
  // a key app's Sign in opens its form; Save saves it
  tab.pressed("app-signin:context7");
  expect(tab.blocks().some((b) => b.kind === "form" && b.key === "app-key:context7")).toBe(true);
  expect(tab.submitted("app-key:context7", [""])).toBe("Paste its API key");
  expect(tab.submitted("app-key:context7", ["made-up-key"])).toBe("");
  expect(tab.blocks().some((b) => b.kind === "status" && b.text === "Context7 is signed in.")).toBe(true);
  tab.pressed("app-signout:github");
  // the AI has no WhatsApp: the card offers it; its code shows under the heading
  const wa = () => rowsOf().find((r) => r.key === "whatsapp:5521900000002")!;
  expect(wa().buttons.map((b) => b.label)).toEqual(["Link for the AI", "Remove"]);
  tab.pressed("ailink:whatsapp:5521900000002");
  expect(tab.blocks().some((b) => b.kind === "qr")).toBe(true);
  expect(wa().buttons.map((b) => b.label)).toEqual(["Remove"]);
  tab.pressed("ailink-cancel");
  expect(tab.blocks().some((b) => b.kind === "qr")).toBe(false);
  expect(log.filter((l) => !["refresh", "changed"].includes(l) && !l.startsWith("qr "))).toEqual(["copy ABCD-1234", "open https://example.com/device", "app save-key context7 made-up-key", "app signout github "]);
});
