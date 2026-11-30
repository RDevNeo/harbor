// Persons' accounts (`v1/persons/accounts…`: which ones a section uses, and a Discord sign-in's picture) are this PC's
// owner's. A whole Hub on a temp folder and its own port, phones that connect to it over TLS with their own keys, and a
// made-up Discord Host: where Hub would start `ssh`, its relay runs here instead, and the real `ssh` never does. Made-up
// phones, PCs and accounts; nothing here reaches Discord or another PC.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ANA, BOB, FakeHost, TOKEN } from "../packages/connections/test/fakehost.ts";
import { type Call, generateIdentity, newPeer, type Reply } from "../packages/net/src/index.ts";
import { dataDir, Store } from "../packages/store/src/index.ts";
import { type RunningHub, startHub } from "../hub.ts";
import { personsService } from "../tabs/persons/engine.ts";

let root: string;
let h: RunningHub;
let port = 0;
let ana: FakeHost;
let bob: FakeHost;
/** Each time Hub would have started `ssh` (without the relay's code). */
const ssh: string[][] = [];
const spies: { mockRestore(): void }[] = [];
const saved = { ...process.env };
/** Each phone's own key. */
const KEYS = { owner: generateIdentity(), paired: generateIdentity(), old: generateIdentity(), mate: generateIdentity(), unpaired: generateIdentity(), posing: generateIdentity(), nobody: generateIdentity() };
type Phone = keyof typeof KEYS;
const PICTURE = "bWFkZS11cC1waWN0dXJl";

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "hts-accounts-"));
  port = await freePort();
  Object.assign(process.env, {
    HOME: join(root, "home"),
    XDG_DATA_HOME: join(root, "data"),
    XDG_STATE_HOME: join(root, "state"),
    XDG_CACHE_HOME: join(root, "cache"),
    XDG_RUNTIME_DIR: join(root, "run"),
    HARBOR_SOCK: join(root, "run", "hub.sock"),
    HARBOR_LISTEN: "127.0.0.1",
    HARBOR_NO_DISCOVERY: "1",
    HARBOR_TEST_NO_SIGNIN: "1",
    HUB_PERSONS_TOKENS: "file",
    HUB_CONNECTIONS_DIR: join(root, "connections"),
    HUB_MACHINES_CONFIG: join(root, "machines.json"),
  });
  // Persons' own connections run here (there are none but these), not offline.
  for (const k of ["HUB_PERSONS_OFFLINE", "HARBOR_PERSONS_OFFLINE", "HARBOR_OFFLINE", "HUB_PERSONS_DIR", "HARBOR_PERSONS_DIR"]) delete process.env[k];
  // No desktop: nothing here may reach a real screen.
  for (const k of ["DISPLAY", "WAYLAND_DISPLAY", "HYPRLAND_INSTANCE_SIGNATURE", "SWAYSOCK", "XDG_CURRENT_DESKTOP", "XDG_SESSION_TYPE"]) delete process.env[k];
  for (const d of ["home", "run", "state", "connections", "mac/.config/a", "mac/.config/b", "mactmp"]) mkdirSync(join(root, d), { recursive: true });
  // Hub's `ssh`: noted, and its relay (the last argument) runs here with a home of its own. No `ssh` is ever started.
  const spawn = Bun.spawn;
  spies.push(
    spyOn(Bun, "spawn").mockImplementation(((cmd: unknown, opts: unknown) => {
      const argv = Array.isArray(cmd) ? (cmd as string[]) : [];
      if (argv[0] !== "ssh") return spawn(cmd as never, opts as never);
      ssh.push(argv.slice(0, -1));
      return spawn(["env", `HOME=${join(root, "mac")}`, `TMPDIR=${join(root, "mactmp")}`, "sh", "-c", argv.at(-1) ?? "false"], opts as never);
    }) as never),
  );
  // (an address for documentation: nothing has it)
  writeFileSync(join(root, "machines.json"), JSON.stringify({ "Test-Mac": { user: "nobody", hosts: ["192.0.2.1"] } }));
  // Ana's is at its sign-in page; Bob's is another person's.
  ana = new FakeHost(null);
  bob = new FakeHost(BOB);
  ana.answer = () => ({ result: "Captured.", images: [{ data: PICTURE, mimeType: "image/png" }] });
  for (const x of ["a", "b"]) writeFileSync(join(root, `mac/.config/${x}/token`), `${TOKEN}\n`, { mode: 0o600 });
  writeFileSync(
    join(root, "connections", "discord-hosts.json"),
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
  // Its own port, never a running Hub's.
  const seed = Store.open(dataDir());
  seed.set("hub_api_port", String(port));
  seed.set("api_enabled", "1");
  seed.close();
  h = await startHub({ version: "9.9.9", hookPort: await freePort() });
  expect(h.hub.port).toBe(port);
  h.store.set("hub_devices", JSON.stringify([{ fp: KEYS.paired.fp, name: "Pixel", token_sha256: "0".repeat(64), created: 1 }]));
  h.account.account = () => ({ id: "u_owner", email: "", name: "Owner", image: "", workspaces: [] }) as never;
  // The account service's sign-ins, made up: "signin:<who>", each for its own key. Paired phones are checked as they are.
  const real = h.api.d.account;
  h.api.d.account = {
    ...real,
    isToken: (t: string) => t.startsWith("signin:") || real?.isToken(t) === true,
    admit: (t: string, fp: string) => {
      const who = t.slice("signin:".length);
      if (!t.startsWith("signin:")) return real!.admit(t, fp);
      if (KEYS[who as Phone]?.fp !== fp) throw new Error("this sign-in belongs to another device");
      return { sub: `u_${who}`, email: "", name: who };
    },
  } as typeof real;
  // From before accounts; and phones this PC knew that aren't paired with it any more, one saying it's another's.
  const add = (token: Phone, account: string) => h.hub.tokens.push({ token, name: "", created: 1, group: KEYS[token].fp, fp: KEYS[token].fp, account, account_name: token });
  add("old", "");
  add("unpaired", `hub:${KEYS.unpaired.fp}`);
  add("posing", `hub:${KEYS.paired.fp}`);
  h.hub.mesh.peers.set("pc:mate", newPeer({ id: "pc:mate", name: "mate-pc", online: true }));
});

afterAll(async () => {
  await h?.stop();
  h?.store.close();
  ana?.stop();
  bob?.stop();
  for (const s of spies) s.mockRestore();
  process.env = { ...saved };
  rmSync(root, { recursive: true, force: true });
});

type Caller = (method: string, path: string, body?: unknown) => Promise<Reply>;
const split = (path: string): Pick<Call, "path" | "query"> => {
  const [p = "", q = ""] = path.split("?");
  return { path: p.split("/"), query: [...new URLSearchParams(q)] };
};
/** As the phone API hands a call over once it knows the phone. */
const handed = (token: string): Caller => (method, path, body = null) =>
  h.api.d.route({ method, ...split(path), body, token, device: "", global: false } as Call);
/** A phone connected directly to this PC: over TLS on its real port, with its own key and, if it has one, its sign-in.
 *  (`http`: one from before accounts, which works over loopback alone.) */
const phone = (who: Phone, bearer = "", scheme = "https"): Caller => async (method, path, body = null) => {
  // More calls are refused here than an address may make in a minute.
  (h.api.fails as unknown as { hits: Map<string, unknown> }).hits.clear();
  const r = await fetch(`${scheme}://127.0.0.1:${port}/${path}`, {
    method,
    keepalive: false,
    headers: { "content-type": "application/json", connection: "close", ...(bearer === "" ? {} : { authorization: `Bearer ${bearer}` }) },
    ...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }),
    ...(scheme === "https" ? { tls: { key: KEYS[who].key, cert: KEYS[who].cert, rejectUnauthorized: false } } : {}),
  } as RequestInit);
  return { status: r.status, body: (await r.json()) as Reply["body"] };
};
/** A call another PC forwards, saying in every way it can that it is the owner's (`via`: from a phone or that PC). */
const forwarded = (via: string, acct: string): Caller => (method, path, body = null) =>
  h.mesh.d.app.route({
    method: "POST", path: ["mesh", "v1", "call"], query: [], token: "", device: "pc:mate", global: false, fp: "f-mate",
    body: { method, ...split(path), body, via, acct, local: true, token: "owner", sender: "x", device: "x", who: "Owner", dev: "", ctx: { v: 1, owner: "Owner", github: "ana" } },
  } as never);
/** A PC of the mesh asking for the route itself, not forwarding anyone's call. */
const meshPc: Caller = (method, path, body = null) =>
  h.mesh.d.app.route({ method, ...split(path), body, token: "", device: "pc:mate", global: false, fp: "f-mate" } as never);
const window: Caller = (method, path, body = null) => {
  const { path: p, query } = split(path);
  return h.call(method, p.join("/"), Object.fromEntries(query), body as never);
};

const OWNERS: [string, Caller][] = [["window", window], ["owner", phone("owner", "signin:owner")], ["paired", phone("paired")], ["old", phone("old", "old", "http")]];
/** Anyone else whose call gets as far as the routes: 403. */
const OTHERS: [string, Caller][] = [
  ["mate", phone("mate", "signin:mate")], ["unpaired, handed", handed("unpaired")], ["posing, handed", handed("posing")],
  ["unknown, handed", handed("nobody")], ["no origin, handed", handed("")],
  ["forwarded, a phone's", forwarded("phone", "u_owner")], ["forwarded, a mate's", forwarded("phone", "u_mate")],
  ["forwarded, a PC's", forwarded("pc", "u_owner")], ["forwarded, no account", forwarded("pc", "")],
];
/** Turned away before any route. */
const OUTSIDE: [string, Caller][] = [
  ["mesh PC", meshPc], ["unpaired", phone("unpaired")], ["unknown", phone("nobody")],
  ["unknown, the owner's sign-in", phone("nobody", "signin:owner")], ["unknown, made-up token", phone("nobody", "nobody")],
];

const A = "v1/persons/accounts";
const id = (who: typeof ANA): string => personsService()!.registry.byIdentity("discord", who.id)!.id;
const section = "creators";
/** Every call there is (routes.ts `accounts`), each one with something to do: [what, method, path, body]. */
const calls = (): [string, string, string, unknown][] => [
  ["read", "GET", `${A}?section=${section}&kind=discord`, null],
  ["status", "GET", `${A}/${id(ANA)}/status`, null],
  ["another's status", "GET", `${A}/${id(BOB)}/status`, null],
  ["attach", "POST", `${A}/use`, { section: "stores", account: id(ANA) }],
  ["attach another person's", "POST", `${A}/use`, { section: "stores", account: id(BOB) }],
  ["change", "POST", `${A}/use`, { section, account: id(BOB), instead: id(ANA) }],
  ["default", "POST", `${A}/default`, { section, account: id(BOB) }],
  ["detach", "POST", `${A}/unuse`, { section, account: id(ANA) }],
  ["picture", "POST", `${A}/${id(ANA)}/picture`, {}],
  ["another's picture", "POST", `${A}/${id(BOB)}/picture`, {}],
];

const registry = (): string => JSON.stringify(personsService()!.registry.data);
const file = (): string => (existsSync(join(root, "connections", "registry.json")) ? readFileSync(join(root, "connections", "registry.json"), "utf8") : "");
const sshRuns = (): number => ssh.length;
const pictures = (): number => ana.calls.filter((c) => c.name === "discord_screenshot").length;
const METHODS = ["accountsFor", "discordStatus", "signInPicture", "addUse", "removeUse", "setDefault"] as const;

/** Runs `fn` and gives which of the service's account calls it reached. */
async function reached(fn: () => Promise<void>): Promise<string[]> {
  const s = personsService()! as unknown as Record<string, unknown>;
  const got: string[] = [];
  for (const m of METHODS) {
    const real = s[m] as (...a: unknown[]) => unknown;
    s[m] = function (this: unknown, ...a: unknown[]) {
      got.push(m);
      return real.apply(this, a);
    };
  }
  try {
    await fn();
  } finally {
    for (const m of METHODS) delete s[m];
  }
  return got;
}

async function refuseAll(): Promise<void> {
  const list = calls();
  for (const [who, call] of OTHERS) {
    for (const [what, method, path, body] of list) {
      const r = await call(method, path, body);
      expect([who, what, r.status]).toEqual([who, what, 403]);
      expect(Object.keys(r.body as object)).toEqual(["error"]);
    }
  }
  for (const [who, call] of OUTSIDE) {
    for (const [what, method, path, body] of list) {
      const r = await call(method, path, body);
      expect([who, what, r.status >= 400 && r.status < 500]).toEqual([who, what, true]);
      expect(JSON.stringify(r.body)).not.toMatch(new RegExp(`${ANA.username}|${BOB.username}|${PICTURE}`));
    }
  }
}

test("before anyone asked: refused calls change nothing and start no session to the hosts", async () => {
  const before = [registry(), file()];
  expect(before[0]).toContain(ANA.username);
  expect(sshRuns()).toBe(0);
  expect(await reached(refuseAll)).toEqual([]);
  expect([registry(), file()]).toEqual(before);
  expect([sshRuns(), ana.routes, bob.routes]).toEqual([0, [], []]);
});

test("the window and the owner's directly connected phones: read, attach, default, change, detach", async () => {
  const uses = (): string[] => personsService()!.registry.usesIn({ type: "persons", id: section }, "discord").map((u) => `${u.account === id(ANA) ? "ana" : "bob"}${u.default ? "*" : ""}`).sort();
  for (const [who, call] of OWNERS) {
    const did = async (name: string, body: unknown, after: string[]): Promise<void> => {
      const r = await call("POST", `${A}/${name}`, body);
      expect([who, name, r.status, r.body, uses()]).toEqual([who, name, 200, { ok: true }, after]);
    };
    expect([who, uses()]).toEqual([who, []]);
    await did("use", { section, account: id(ANA) }, ["ana*"]);
    await did("use", { section, account: id(BOB) }, ["ana*", "bob"]);
    await did("default", { section, account: id(BOB) }, ["ana", "bob*"]);
    const r = await call("GET", `${A}?section=${section}&kind=discord`);
    const list = (r.body as unknown as { accounts: { id: string; used: boolean; default: boolean }[] }).accounts;
    expect([who, r.status, list.map((a) => [a.id === id(ANA), a.used, a.default])]).toEqual([who, 200, [[true, true, false], [false, true, true]]]);
    await did("unuse", { section, account: id(ANA) }, ["bob*"]);
    await did("use", { section, account: id(ANA), instead: id(BOB) }, ["ana*"]);
    await did("unuse", { section, account: id(ANA) }, []);
    expect([who, ((await call("GET", `${A}/${id(BOB)}/status`)).body as unknown as { state: string }).state]).toEqual([who, "ready"]);
  }
  // It was the made-up hosts that answered, through the relay: one session, kept.
  expect(ssh.map((a) => a.at(-1))).toEqual(["nobody@192.0.2.1"]);
  expect([...new Set([...ana.routes, ...bob.routes])].includes("GET /status")).toBe(true);
  expect(pictures()).toBe(0);
});

test("the sign-in picture: the owner's own account at its sign-in page, asked by the window and the owner's phones alone", async () => {
  const now = Date.now;
  let ahead = 0;
  // (pictures are some seconds apart)
  Date.now = () => now() + ahead;
  try {
    for (const [i, [who, call]] of OWNERS.entries()) {
      ahead += 60_000;
      const r = await call("POST", `${A}/${id(ANA)}/picture`, {});
      expect([who, r.status, r.body, pictures()]).toEqual([who, 200, { ok: true, data: PICTURE, mime: "image/png" }, i + 1]);
    }
    const theirs = await window("POST", `${A}/${id(BOB)}/picture`, {});
    expect(theirs.body).toEqual({ ok: false, error: "Only your own account can be signed in from Hub" });
    // Another one could be taken now, so it's who asks that stops it.
    ahead += 60_000;
    expect(await reached(refuseAll)).toEqual([]);
    expect([pictures(), bob.calls.filter((c) => c.name === "discord_screenshot").length]).toEqual([OWNERS.length, 0]);
  } finally {
    Date.now = now;
  }
});

test("with accounts in use and the hosts connected: refused calls change nothing and ask the hosts nothing", async () => {
  for (const who of [ANA, BOB]) expect((await window("POST", `${A}/use`, { section, account: id(who) })).body).toEqual({ ok: true });
  // Everything Hub asks by itself is stopped, so whatever comes next is a refused call's.
  for (const c of (personsService() as unknown as { conns: Map<string, { stop(): Promise<void> }> }).conns.values()) await c.stop();
  // (a read already in line, one every 400 ms, still goes: both are quiet for 2 s first)
  for (let quiet = 0, seen = "", i = 0; quiet < 8; i++) {
    if (i > 60) throw new Error("the hosts are still being asked");
    await Bun.sleep(250);
    const now = JSON.stringify([ana.routes, bob.routes]);
    quiet = now === seen ? quiet + 1 : 0;
    seen = now;
  }
  const before = [registry(), file(), sshRuns(), [...ana.routes], [...bob.routes]];
  expect(file()).toContain(`"account": "${id(ANA)}"`);
  expect(await reached(refuseAll)).toEqual([]);
  await Bun.sleep(100);
  expect([registry(), file(), sshRuns(), ana.routes, bob.routes]).toEqual(before);
  // The hosts still answer, and those calls still work, for the owner.
  expect(await reached(async () => void (await phone("owner", "signin:owner")("GET", `${A}/${id(BOB)}/status`)))).toEqual(["discordStatus"]);
  expect(bob.routes.length).toBeGreaterThan((before[4] as string[]).length);
});

test("the paths in other pieces reach none of it for anyone else", async () => {
  const before = registry();
  // Known here since the mate's phone connected.
  const mate = h.hub.tokens.find((t) => t.account === "u_mate")!.token;
  const got = await reached(async () => {
    for (const path of [["v1/persons", "accounts", "use"], ["v1", "persons/accounts/use"], ["v1", "persons", "accounts/use"], ["v1", "persons", "accounts", "use", ""]]) {
      const r = await h.api.d.route({ method: "POST", path, query: [], body: { section: "stores", account: id(ANA) }, token: mate, device: "", global: false } as Call);
      expect([path, r.status >= 400 && r.status < 500]).toEqual([path, true]);
    }
  });
  expect([got, registry()]).toEqual([[], before]);
});
