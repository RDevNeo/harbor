// Settings › Connections' Add through the real Persons service: Gmail, WhatsApp and Instagram signed in with no section
// (spares: they run, nothing of theirs is shown), an account Hub has already refused, and a new Discord Host instance on
// a made-up MacBook (the setup script faked, the relay real, the instances made-up FakeHosts). Every id is invented;
// nothing signs in anywhere.
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { DiscordHosts, readHosts, relayCommand, type SetupResult } from "@harbor/connections";
import { ANA, BOB, FakeHost, TOKEN } from "../../connections/test/fakehost.ts";
import type { Connection, ConnContext } from "../src/conn/types.ts";
import type { ConnState } from "../src/model/types.ts";
import { PersonsService } from "../src/service.ts";

const CAT = { id: "700000000000000007", username: "cat.test", name: "Cat" };

/** A sign-in that does what the test says: its state, and every call it got. */
class FakeConn {
  static all: FakeConn[] = [];
  st: ConnState = { status: "signed-out", me: null, gateway: "down" };
  calls: string[] = [];
  running = false;
  constructor(readonly ctx: ConnContext) {
    FakeConn.all.push(this);
  }
  set(st: Partial<ConnState>): void {
    this.st = { ...this.st, ...st };
    this.ctx.emit({ type: "state", state: this.st });
  }
  conn(): Connection {
    const self = this;
    return {
      id: this.ctx.id,
      kind: this.ctx.kind,
      section: this.ctx.section,
      state: () => self.st,
      async start() {
        self.calls.push("start");
        self.running = true;
      },
      async connect() {
        self.calls.push("connect");
        self.set({ status: "signing-in", ...(self.ctx.kind === "whatsapp" ? { qr: "2@made-up-pairing-code" } : {}) });
        return self.st;
      },
      async disconnect() {
        self.calls.push("disconnect");
        return self.st;
      },
      async signOut() {
        self.calls.push("signOut");
        self.st = { status: "signed-out", me: null, gateway: "down" };
        return self.st;
      },
      async setSession(cookie: string) {
        self.calls.push(`session ${cookie.length}`);
        const id = /ds_user_id=(\d+)/.exec(cookie)?.[1];
        if (!id) throw new Error("Instagram didn't take that session");
        self.st = { status: "connected", me: { id, username: `ig${id}`, globalName: null, avatar: null, avatarUrl: "" }, gateway: "up" };
        return self.st;
      },
      async agentToken() {
        return "made-up-access-token";
      },
      track: async () => ({}),
      lookup: async () => ({ matches: [] }),
      user: async () => null,
      history: async () => ({ channelId: "", messages: [] }),
      send: async () => ({ ok: false, error: "no" }),
      async stop() {
        self.calls.push("stop");
        self.running = false;
      },
    } as unknown as Connection;
  }
}

let stops: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const s of stops.reverse()) await s();
  stops = [];
  FakeConn.all = [];
});

interface Rig {
  s: PersonsService;
  conns: string;
  ana: FakeHost;
  bob: FakeHost;
  /** The made-up MacBook's new instance (its port is what the fake setup script says). */
  cat: FakeHost;
  setups: string[];
  setupResult: SetupResult | null;
  /** Names the made-up MacBook has a label or folder of already (the script answers "taken"). */
  takenOnMac: string[];
  of(id: string): FakeConn[];
}

async function rig(): Promise<Rig> {
  const root = mkdtempSync(join(tmpdir(), "hub-conn-add-"));
  const dir = join(root, "persons");
  const conns = join(root, "connections");
  const home = join(root, "home");
  const tmp = join(root, "tmp");
  for (const d of [dir, conns, tmp, join(home, ".config/a"), join(home, ".config/b"), join(home, ".config/discord-host-cat")]) mkdirSync(d, { recursive: true });
  for (const x of ["a", "b", "discord-host-cat"]) writeFileSync(join(home, `.config/${x}/token`), TOKEN);
  const ana = new FakeHost(ANA);
  const bob = new FakeHost(BOB);
  const cat = new FakeHost(null);
  writeFileSync(
    join(conns, "discord-hosts.json"),
    JSON.stringify({
      version: 1,
      machine: "Test-Mac",
      hosts: [
        { port: ana.port, tokenFile: ".config/a/token", user: { id: ANA.id, username: ANA.username }, name: "Ana", owner: { who: "me" } },
        { port: bob.port, tokenFile: ".config/b/token", user: { id: BOB.id, username: BOB.username }, name: "Bob", owner: { who: "person", name: "Bob" } },
      ],
    }),
    { mode: 0o600 },
  );
  const at = new Date().toISOString();
  writeFileSync(join(dir, "data.json"), JSON.stringify({ version: 8, people: [], stores: [], lists: [{ id: "creators", name: "Creators", accountId: "gmail" }], readSince: at, updatedAt: at }));
  const r = { conns, ana, bob, cat, setups: [] as string[], setupResult: null, takenOnMac: [] as string[] } as unknown as Rig;
  const fake = (ctx: ConnContext): Connection => new FakeConn(ctx).conn();
  const s = new PersonsService({
    dir,
    connections: conns,
    factories: { gmail: fake, whatsapp: fake, instagram: fake },
    discord: (registry) => new DiscordHosts({ dir: conns, registry, installDir: "", channel: { commands: () => [["env", `HOME=${home}`, `TMPDIR=${tmp}`, "sh", "-c", relayCommand()]], backoffMs: 50, maxBackoffMs: 100 } }),
    discordSetup: async (verb, name, machine) => {
      r.setups.push(`${verb} ${name} on ${machine}`);
      if (verb === "create" && r.takenOnMac.includes(name)) return { ok: false, step: "taken", error: `Discord Host ${name} is there already.` };
      return r.setupResult ?? (verb === "create" ? { ok: true, label: `ink.fagner.discord-host-${name}`, port: cat.port, tokenFile: `.config/discord-host-${name}/token` } : { ok: true, removed: `ink.fagner.discord-host-${name}` });
    },
  });
  await s.start();
  stops.push(() => ana.stop(), () => bob.stop(), () => cat.stop(), () => s.stop());
  Object.assign(r, { s, of: (id: string) => FakeConn.all.filter((c) => c.ctx.id === id) });
  return r;
}
const until = async (ok: () => boolean | undefined, what = "it"): Promise<void> => {
  for (let i = 0; i < 160 && !ok(); i++) await Bun.sleep(25);
  if (!ok()) throw new Error(`${what} didn't happen`);
};

test("Add Gmail: Persons' own sign-in with no section; it runs as a spare, is pinned, and the AI can use it at once", async () => {
  const r = await rig();
  const id = await r.s.addAccount("gmail");
  await until(() => r.of(id)[0]?.calls.includes("connect"), "connect");
  expect(r.s.addState(id).status).toBe("signing-in");
  r.of(id)[0]!.set({ status: "connected", me: { id: "Made.Up@Example.com", username: "Made.Up@Example.com", globalName: null, avatar: null, avatarUrl: "" }, gateway: "up" });
  expect(r.s.addState(id)).toMatchObject({ status: "connected", login: "made.up@example.com" });
  expect(r.s.registry.accountOf(id)!.identity!.value).toBe("made.up@example.com");
  // in no section: nothing of it in Persons' connections
  expect(r.s.views().map((v) => v.id)).not.toContain(id);
  expect(await r.s.statusOf(r.s.registry.accountOf(id)!)).toEqual({ ready: true, note: "", live: true, signedOut: false });
  expect(r.s.gmailAgentAccounts()).toEqual(["made.up@example.com"]);
  expect(await r.s.gmailAgentToken("made.up@example.com")).toBe("made-up-access-token");
  // a section uses it now: the spare stopped before the section's own one started, never two at once
  await r.s.addUse("creators", r.s.registry.accountOf(id)!.id);
  await until(() => r.of(id).length === 2 && r.of(id)[1]!.running, "the section's");
  const [spare, section] = r.of(id);
  expect(spare!.running).toBe(false);
  expect(spare!.calls.at(-1)).toBe("stop");
  expect(r.s.views().map((v) => v.id)).toContain(id);
  expect(section!.calls[0]).toBe("start");
});

test("Add WhatsApp: its code while it links; a number already linked is said, the new link alone undone, nothing added", async () => {
  const r = await rig();
  const first = await r.s.addAccount("whatsapp");
  await until(() => r.of(first)[0]?.calls.includes("connect"));
  expect(r.s.addState(first).qr).toBe("2@made-up-pairing-code");
  r.of(first)[0]!.set({ status: "connected", qr: null, me: { id: "5511987650001@s.whatsapp.net", username: "+55 11 98765-0001", globalName: null, avatar: null, avatarUrl: "" }, gateway: "up" });
  expect(r.s.addState(first)).toMatchObject({ status: "connected", login: "+5511987650001" });
  const second = await r.s.addAccount("whatsapp");
  await until(() => r.of(second)[0]?.calls.includes("connect"));
  r.of(second)[0]!.set({ status: "connected", qr: null, me: { id: "5511987650001@s.whatsapp.net", username: "+55 11 98765-0001", globalName: null, avatar: null, avatarUrl: "" }, gateway: "up" });
  await until(() => r.s.addState(second).status === "refused", "refused");
  expect(r.s.addState(second).error).toBe("+5511987650001 is in Hub already, so the new link was undone.");
  expect(r.of(second)[0]!.calls).toContain("signOut");
  expect(r.of(first)[0]!.calls).not.toContain("signOut");
  await until(() => !r.s.registry.runtime(second), "dropped");
  expect(r.s.registry.accounts("whatsapp")).toHaveLength(1);
  // the same number in its other Brazilian form is the same number
  const third = await r.s.addAccount("whatsapp");
  await until(() => r.of(third)[0]?.calls.includes("connect"));
  r.of(third)[0]!.set({ status: "connected", me: { id: "551187650001@s.whatsapp.net", username: "+55 11 8765-0001", globalName: null, avatar: null, avatarUrl: "" }, gateway: "up" });
  await until(() => r.s.addState(third).status === "refused", "refused again");
});

test("Add Instagram: the session pasted; one Hub has already is refused without signing anyone out; Cancel takes a new one off", async () => {
  const r = await rig();
  const a = await r.s.addAccount("instagram");
  await until(() => r.of(a)[0]?.running);
  expect(r.of(a)[0]!.calls).not.toContain("connect");
  await r.s.setSession(a, "sessionid=x; ds_user_id=4242");
  expect(r.s.addState(a)).toMatchObject({ status: "connected", login: "ig4242" });
  const b = await r.s.addAccount("instagram");
  await until(() => r.of(b)[0]?.running);
  await r.s.setSession(b, "sessionid=y; ds_user_id=4242");
  await until(() => r.s.addState(b).status === "refused");
  expect(r.of(b)[0]!.calls).not.toContain("signOut");
  expect(r.of(a)[0]!.calls).not.toContain("signOut");
  // given up before it was done
  const c = await r.s.addAccount("gmail");
  await until(() => r.of(c)[0]?.calls.includes("connect"));
  await r.s.cancelAdd(c);
  expect(r.s.registry.runtime(c)).toBeUndefined();
  await until(() => r.of(c)[0]!.calls.includes("stop"));
});

/** A login page with a QR code drawn on it, as Discord Host's screenshot. */
async function loginShot(): Promise<string> {
  const { loadQr } = await import("../../ui/src/qr.ts");
  const code = (await loadQr())("https://discord.com/ra/made-up");
  const qrPng = await sharp(Buffer.from(code.data.buffer), { raw: { width: code.width, height: code.height, channels: 4 } }).resize(Math.round(code.width * 0.6), Math.round(code.height * 0.6), { kernel: "nearest" }).png().toBuffer();
  const page = await sharp({ create: { width: 1280, height: 768, channels: 4, background: "#313338" } }).composite([{ input: qrPng, left: 800, top: 200 }]).png().toBuffer();
  return page.toString("base64");
}

test("Add Discord: the setup script, a pending entry (0600), its code cropped, a captcha shown only on the user's own, then pinned", async () => {
  const r = await rig();
  const shot = await loginShot();
  r.cat.answer = (name) => (name === "discord_screenshot" ? { images: [{ data: shot, mimeType: "image/png" }] } : { ok: true });
  const account = await r.s.addDiscord("cat");
  expect(r.setups).toEqual(["create cat on Test-Mac"]);
  const f = readHosts(r.conns)!;
  expect(f.pending).toEqual([{ port: r.cat.port, tokenFile: ".config/discord-host-cat/token", made: "cat", owner: { who: "me" } }]);
  expect(statSync(join(r.conns, "discord-hosts.json")).mode & 0o777).toBe(0o600);
  expect(r.s.registry.account(account)).toMatchObject({ kind: "discord", label: "Cat", identity: null, owner: { who: "me" } });
  // at its sign-in page
  expect(await r.s.discordSignIn(account)).toMatchObject({ state: "login", done: false, refused: "", removable: true, user: null });
  const pic = await r.s.signInPicture(account);
  const meta = await sharp(Buffer.from(pic.data, "base64")).metadata();
  expect([meta.width, meta.height]).toEqual([440, 440]);
  // a captcha: shown on the MacBook only when asked, on its own instance
  r.cat.captcha = true;
  expect(await r.s.discordSignIn(account)).toMatchObject({ state: "captcha", captcha: true, done: false });
  expect(r.cat.routes).not.toContain("POST /show");
  await r.s.discordShow(account);
  expect(r.cat.routes).toContain("POST /show");
  // someone else's: never
  await expect(r.s.discordShow(r.s.registry.byIdentity("discord", BOB.id)!.id)).rejects.toThrow("your own");
  expect(r.bob.routes.filter((x) => x !== "GET /status")).toEqual([]);
  // signed in: pinned from its /status, in the registry and the file; it's a host like the others
  r.cat.captcha = false;
  r.cat.user = CAT;
  expect(await r.s.discordSignIn(account)).toMatchObject({ state: "ready", done: true, user: { id: CAT.id, username: CAT.username } });
  expect(r.s.registry.account(account)!.identity).toEqual({ value: CAT.id, username: CAT.username });
  const g = readHosts(r.conns)!;
  expect(g.pending).toEqual([]);
  expect(g.hosts.at(-1)).toMatchObject({ port: r.cat.port, user: { id: CAT.id, username: CAT.username }, name: "Cat", owner: { who: "me" }, made: "cat" });
  await r.s.discordHide(account);
  expect(r.cat.routes).toContain("POST /hide");
  expect((await r.s.discordStatus(account)).state).toBe("ready");
  // the other instances were asked their status at most
  for (const h of [r.ana, r.bob]) expect(h.routes.filter((x) => x !== "GET /status")).toEqual([]);
  expect(r.cat.calls.map((c) => c.name)).toEqual(["discord_screenshot"]);
});

test("Add Discord with no name: the next free discord2, discord3…; one the MacBook has already is skipped, a few times at most", async () => {
  const r = await rig();
  r.takenOnMac = ["discord2"];
  const account = await r.s.addDiscord();
  expect(r.setups).toEqual(["create discord2 on Test-Mac", "create discord3 on Test-Mac"]);
  expect(readHosts(r.conns)!.pending).toEqual([{ port: r.cat.port, tokenFile: ".config/discord-host-discord3/token", made: "discord3", owner: { who: "me" } }]);
  expect(r.s.registry.account(account)).toMatchObject({ kind: "discord", label: "Discord3", identity: null });
  // the next one skips discord3 (in the file) without asking; every name taken on the MacBook: given up after 5
  r.setups.length = 0;
  r.takenOnMac = ["discord2", "discord4", "discord5", "discord6", "discord7", "discord8"];
  await expect(r.s.addDiscord()).rejects.toThrow("there already");
  expect(r.setups).toEqual(["create discord2 on Test-Mac", "create discord4 on Test-Mac", "create discord5 on Test-Mac", "create discord6 on Test-Mac", "create discord7 on Test-Mac"]);
  expect(readHosts(r.conns)!.pending).toHaveLength(1);
  // a named one never retries
  r.setups.length = 0;
  await expect(r.s.addDiscord("discord2")).rejects.toThrow("there already");
  expect(r.setups).toEqual(["create discord2 on Test-Mac"]);
  // the unsigned one is taken off the MacBook as before
  await r.s.removeNewDiscord(account);
  expect(r.setups.at(-1)).toBe("remove discord3 on Test-Mac");
});

test("Add Discord signed in to an account Hub has already: refused, nothing pinned; Remove it takes it off the MacBook and Hub", async () => {
  const r = await rig();
  const account = await r.s.addDiscord("cat");
  const before = readFileSync(join(r.conns, "discord-hosts.json"), "utf8");
  r.cat.user = ANA;
  const look = await r.s.discordSignIn(account);
  expect(look).toMatchObject({ done: false, removable: true });
  expect(look.refused).toContain(`@${ANA.username} is in Hub already`);
  expect(r.s.registry.account(account)!.identity).toBeNull();
  expect(r.s.registry.accounts("discord").filter((a) => a.identity?.value === ANA.id)).toHaveLength(1);
  expect(readFileSync(join(r.conns, "discord-hosts.json"), "utf8")).toBe(before);
  await r.s.removeNewDiscord(account);
  expect(r.setups).toEqual(["create cat on Test-Mac", "remove cat on Test-Mac"]);
  expect(readHosts(r.conns)!.pending).toEqual([]);
  expect(r.s.registry.account(account)).toBeUndefined();
  // one that has someone pinned isn't removed from the MacBook by Hub
  await expect(r.s.removeNewDiscord(r.s.registry.byIdentity("discord", ANA.id)!.id)).rejects.toThrow("Only a Discord Hub made");
});

test("Add Discord that can't be made: the script's reason said, nothing in the file or Hub; a taken name never reaches the MacBook", async () => {
  const r = await rig();
  const before = readFileSync(join(r.conns, "discord-hosts.json"), "utf8");
  const accounts = r.s.registry.data.accounts.length;
  r.setupResult = { ok: false, step: "memory", error: "The MacBook has 1.2 GB free; a new Discord needs 1.5 GB (it uses about 0.7 GB)." };
  await expect(r.s.addDiscord("cat")).rejects.toThrow("1.5 GB");
  expect(readFileSync(join(r.conns, "discord-hosts.json"), "utf8")).toBe(before);
  expect(r.s.registry.data.accounts.length).toBe(accounts);
  // made, but its port turns out to be one the file has: what the script made is removed again
  r.setupResult = { ok: true, label: "ink.fagner.discord-host-dan", port: r.ana.port, tokenFile: ".config/discord-host-dan/token" };
  await expect(r.s.addDiscord("dan")).rejects.toThrow("taken");
  r.setupResult = null;
  expect(r.setups).toEqual(["create cat on Test-Mac", "create dan on Test-Mac", "remove dan on Test-Mac"]);
  expect(readFileSync(join(r.conns, "discord-hosts.json"), "utf8")).toBe(before);
  r.setups.length = 0;
  for (const bad of ["Cat", "a", "ca t", "../x"]) await expect(r.s.addDiscord(bad)).rejects.toThrow("lowercase");
  await r.s.addDiscord("cat");
  await expect(r.s.addDiscord("cat")).rejects.toThrow("called cat already");
  expect(r.setups).toEqual(["create cat on Test-Mac"]);
});

test("Add of a Gmail that's signed out brings that same account back: its session moves into the old sign-in, its place stays", async () => {
  const r = await rig();
  const dir = (r.s as unknown as { dir: string }).dir;
  const me = (id: string) => ({ id, username: id, globalName: null, avatar: null, avatarUrl: "" });
  const first = await r.s.addAccount("gmail");
  await until(() => r.of(first)[0]?.calls.includes("connect"), "connect");
  r.of(first)[0]!.set({ status: "connected", me: me("out@example.com"), gateway: "up" });
  const account = r.s.registry.accountOf(first)!.id;
  await r.s.addUse("creators", account);
  await until(() => r.of(first).length === 2 && r.of(first)[1]!.running, "the section's");
  // Google signed it out: its session file says so
  writeFileSync(join(dir, `gmail-account-${first}.json`), "old session");
  r.of(first)[1]!.set({ status: "signed-out", me: null, gateway: "down" });
  expect((await r.s.statusOf(r.s.registry.account(account)!)).signedOut).toBe(true);
  // Add again, the same address (another case): the new sign-in's session goes into the old one's place
  const again = await r.s.addAccount("gmail");
  await until(() => r.of(again)[0]?.calls.includes("connect"), "connect");
  writeFileSync(join(dir, `gmail-account-${again}.json`), "new session");
  r.of(again)[0]!.set({ status: "connected", me: me("Out@Example.com"), gateway: "up" });
  await until(() => r.s.addState(again).status === "connected", "handed over");
  expect(r.s.addState(again).login).toBe("out@example.com");
  expect(r.s.registry.runtime(again)).toBeUndefined();
  expect(r.s.registry.accounts("gmail").map((a) => a.id)).toEqual([account]);
  expect(r.s.registry.usesIn({ type: "persons", id: "creators" }).map((u) => u.runtime)).toEqual([first]);
  expect(readFileSync(join(dir, `gmail-account-${first}.json`), "utf8")).toBe("new session");
  const { readdirSync } = await import("node:fs");
  expect(readdirSync(dir).filter((f) => f.startsWith(`gmail-account-${first}.json.signed-out-`)).map((f) => readFileSync(join(dir, f), "utf8"))).toEqual(["old session"]);
  // the added one stopped first, then the section's own sign-in started again (never two at once)
  await until(() => r.of(first).length === 3 && r.of(first)[2]!.running, "started again");
  expect(r.of(again)[0]!.running).toBe(false);
  expect(r.of(first)[1]!.running).toBe(false);
});

test("Add of a WhatsApp taken off Hub brings the same account back (its old sign-in, on Hub's list again); one that's connected is still refused", async () => {
  const r = await rig();
  const dir = (r.s as unknown as { dir: string }).dir;
  const me = { id: "x", username: "+5521900000000", globalName: null, avatar: null, avatarUrl: "" };
  const first = await r.s.addAccount("whatsapp");
  await until(() => r.of(first)[0]?.calls.includes("connect"), "connect");
  r.of(first)[0]!.set({ status: "connected", me, gateway: "up" });
  const account = r.s.registry.accountOf(first)!.id;
  // a second link while it's connected: refused, as before
  const dup = await r.s.addAccount("whatsapp");
  await until(() => r.of(dup)[0]?.calls.includes("connect"), "connect");
  r.of(dup)[0]!.set({ status: "connected", me, gateway: "up" });
  await until(() => r.s.addState(dup).status === "refused", "refused");
  // Remove signed it out and took it off Hub
  await r.s.signOutKeepChats(first);
  await r.s.changeRegistry((g) => g.removeAccount(account));
  const again = await r.s.addAccount("whatsapp");
  await until(() => r.of(again)[0]?.calls.includes("connect"), "connect");
  mkdirSync(join(dir, `whatsapp-${again}`, "auth"), { recursive: true });
  writeFileSync(join(dir, `whatsapp-${again}`, "auth", "creds.json"), "{}");
  r.of(again)[0]!.set({ status: "connected", me, gateway: "up" });
  await until(() => r.s.addState(again).status === "connected", "handed over");
  expect(r.s.addState(again).login).toBe("+5521900000000");
  expect(r.s.registry.account(account)?.removed).toBeUndefined();
  expect(r.s.registry.runtime(again)).toBeUndefined();
  expect(statSync(join(dir, `whatsapp-${first}`, "auth", "creds.json")).isFile()).toBe(true);
  // used nowhere: its old sign-in runs again as a spare
  await until(() => r.of(first).some((c, i) => i > 0 && c.running), "started again");
});
