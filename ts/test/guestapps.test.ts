// A chat commanded from another PC gets none of this PC's app sign-ins, whatever CLI runs it and wherever it runs
// (meshctx.ts `guestTurn` → agent.build → mcp's servers and the bridge). The sign-ins here are made up, in a temp folder.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agent, setAgentEnv, signedOutEnv } from "../packages/agents/src/index.ts";
import { apps, bridge, mcp } from "../packages/mcp/src/index.ts";
import { type Guest, guestTurn } from "../packages/net/src/index.ts";
import { blankChat } from "../packages/store/src/index.ts";
import { MeshTurns } from "../meshturns.ts";
import { wire } from "../wire.ts";

const integrations = { ...agent.integrations };
const discord = apps.integrations.discord;
const saved = { ...process.env };
let root: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "hts-guest-"));
  Object.assign(process.env, { HOME: join(root, "home"), XDG_DATA_HOME: join(root, "data"), XDG_STATE_HOME: join(root, "state"), XDG_RUNTIME_DIR: join(root, "run") });
  delete process.env.CODEX_HOME;
  for (const d of ["home/.codex", "run"]) mkdirSync(join(root, d), { recursive: true });
  // The user's own Discord server, in both CLIs' configs.
  writeFileSync(join(root, "home/.claude.json"), JSON.stringify({ mcpServers: { "discord-mine": { type: "stdio", command: "/bin/my-discord", args: [] }, blender: { type: "stdio", command: "/bin/blend", args: [] } } }));
  writeFileSync(join(root, "home/.codex/config.toml"), '[mcp_servers.discord-mine]\ncommand = "/bin/my-discord"\n[mcp_servers.blender]\ncommand = "/bin/blend"\n');
  wire();
  mcp.resetLocalsCache();
  apps.saveKey("context7", "made-up-key");
  apps.writePrivate(apps.accountPath("gmail", "me@example.com"), JSON.stringify(apps.blankCred({ access_token: "made-up-token", account: "me@example.com" })));
});

beforeEach(() => {
  apps.integrations.discord = { signedIn: () => true, available: () => true, accountName: () => "Ana", signOut: () => {}, login: async () => {} };
});

afterAll(async () => {
  await bridge.close();
  agent.integrate(integrations);
  setAgentEnv(signedOutEnv);
  if (discord === undefined) delete apps.integrations.discord;
  else apps.integrations.discord = discord;
  process.env = { ...saved };
  mcp.resetLocalsCache();
  rmSync(root, { recursive: true, force: true });
});

type Kind = "Claude" | "Codex" | "OpenCode";

/** This PC's own chat, or one commanded from another PC (`github`: what that PC says its person's login is). */
function context(who: "owner" | Partial<Guest>, remote: boolean): agent.Context {
  if (who === "owner") return agent.ownContext();
  const guest: Guest = { peer: "pc:b", name: "laptop", owner: "Sam", github: "sam", memory_id: "", off: false, ...who };
  return { ...agent.ownContext(), ...guestTurn({ env: { dataDir: join(root, "data/hub") }, guest, me: "desk", hostGithub: "ana", remote, note: "" }) };
}

const SSH: agent.RemoteSpec = { ssh: [], host: "box", name: "box", family: "posix", dir: "~", setup: [], bridge: true, commands: true, workspace: false, token: null, note: "" };

/** The names of the servers the turn's agent can reach, everything it was given as text, and the built turn. */
async function turn(kind: Kind, who: "owner" | Partial<Guest>, remote = false, over: { role?: "lead" | "sub"; machines?: unknown } = {}) {
  const built = await agent.build({
    chatId: 999_994,
    cwd: root,
    prompt: "hi",
    files: [],
    sessionId: "abc",
    resume: false,
    account: { id: kind.toLowerCase(), kind, name: kind, email: "", badge: "", plan: "", configDir: null, bin: null, loggedIn: true, usage: [] },
    model: "",
    effort: "",
    access: "full",
    team: { role: over.role ?? "lead", system: "sys" },
    fast: false,
    base: 0,
    remote: remote ? SSH : null,
    trusted: true,
    context: { ...context(who, remote), machines: over.machines ?? null },
  });
  if (built.grant) bridge.revoke(built.grant.token);
  const names = new Set(Object.keys(built.grant?.servers ?? {}));
  let given = JSON.stringify(built.grant?.servers ?? {});
  if (kind === "Claude" && !remote) {
    const file = readFileSync(built.cmd.args[built.cmd.args.indexOf("--mcp-config") + 1] ?? "", "utf8");
    given += file;
    for (const n of Object.keys((JSON.parse(file) as { mcpServers: object }).mcpServers)) names.add(n);
  }
  if (kind === "Codex") {
    const arg = built.cmd.args.find((a) => a.startsWith("mcp_servers=")) ?? "mcp_servers={}";
    given += arg;
    const m = (Bun.TOML.parse(arg) as { mcp_servers: Record<string, { enabled?: boolean }> }).mcp_servers;
    for (const [n, v] of Object.entries(m)) {
      if (v.enabled === false) names.delete(n);
      else names.add(n);
    }
    // The user's own entries that nothing turned off.
    for (const n of ["discord-mine", "blender"]) if (!(n in m)) names.add(n);
  }
  return { names: [...names].sort(), given, off: built.cmd.env.get("HARBOR_GUEST_APPS") ?? null, grant: built.grant, args: built.cmd.args };
}

const APPS = ["context7", "discord", "gmail"];
const has = (names: string[]): string[] => names.filter((n) => APPS.includes(n) || n.startsWith("discord"));

for (const [kind, remote] of [["Claude", false], ["Codex", false], ["Claude", true]] as const) {
  const where = `${kind} ${remote ? "over SSH" : "here"}`;

  test(`${where}: the owner's chat has the apps; one commanded from another PC has none`, async () => {
    const own = await turn(kind, "owner", remote);
    expect(has(own.names)).toEqual(APPS);
    const guest = await turn(kind, {}, remote);
    expect(has(guest.names)).toEqual([]);
    expect(guest.given).not.toContain("made-up");
    // Its team server stays, and what it starts gets no sign-ins either.
    expect(guest.names).toContain("hub");
    expect(guest.off).toBe("0");
    expect(own.off).toBeNull();
  });

  test(`${where}: a guest gets neither a Discord that isn't connected nor the user's own Discord server`, async () => {
    apps.integrations.discord = { signedIn: () => false, available: () => true, accountName: () => undefined, signOut: () => {}, login: async () => {} };
    const guest = await turn(kind, {}, remote);
    expect(has(guest.names)).toEqual([]);
    expect(guest.given).not.toContain("my-discord");
  });
}

test("after Hub restarts, a guest's running turn still has no sign-ins; the owner's has them", async () => {
  const dir = join(root, "turn");
  mkdirSync(dir, { recursive: true });
  const hosts = join(apps.ghDir(), "hosts.yml");
  apps.writePrivate(hosts, "github.com:\n    oauth_token: made-up\n    user: ana\n");
  // The command's environment, from the grant as a turn saves it (agent.ts `start`) and Hub serves it again (`reattach`).
  const restarted = async (who: "owner" | Partial<Guest>): Promise<string> => {
    const { grant } = await turn("Claude", who, true);
    if (!grant) throw new Error("no grant");
    expect(bridge.serving(grant.token)).toBe(false);
    writeFileSync(join(dir, "bridge.json"), agent.grantJson(grant));
    expect(agent.savedGrant(dir)).toEqual(JSON.parse(JSON.stringify(grant)) as typeof grant);
    await agent.integrations.bridge?.resume(dir);
    const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_command", arguments: { command: "printenv GH_CONFIG_DIR", cwd: root } } };
    const r = await fetch(`http://127.0.0.1:${await bridge.port()}/${grant.token}/origin`, { method: "POST", headers: { accept: "application/json" }, body: JSON.stringify(call) });
    bridge.revoke(grant.token);
    return JSON.stringify(await r.json());
  };
  try {
    expect(await restarted({})).toContain("github-signed-out");
    expect(await restarted({ off: true, github: "" })).toContain("github-signed-out");
    const own = await restarted("owner");
    expect(own).toContain("apps/github");
    expect(own).not.toContain("github-signed-out");
  } finally {
    rmSync(hosts, { force: true });
  }
});

describe("hub-machines (the other PCs' shell and files)", () => {
  // As installed beside Hub, and in the user's own CLI configs: a made-up server that nothing starts.
  const configs = ["home/.claude.json", "home/.codex/config.toml"];
  const before: string[] = [];
  beforeAll(() => {
    for (const f of configs) before.push(readFileSync(join(root, f), "utf8"));
    const server = join(root, "hub-machines-server.ts");
    writeFileSync(server, "");
    Object.assign(process.env, { HUB_MACHINES_SERVER: server, HUB_MACHINES_NODE: "/bin/made-up-node" });
    writeFileSync(join(root, "home/.claude.json"), JSON.stringify({ mcpServers: { machines: { type: "stdio", command: "/bin/made-up-node", args: [server] }, blender: { type: "stdio", command: "/bin/blend", args: [] } } }));
    writeFileSync(join(root, "home/.codex/config.toml"), `[mcp_servers.machines]\ncommand = "/bin/made-up-node"\nargs = ["${server}"]\n[mcp_servers.blender]\ncommand = "/bin/blend"\n`);
    mcp.resetLocalsCache();
  });
  afterAll(() => {
    delete process.env.HUB_MACHINES_SERVER;
    delete process.env.HUB_MACHINES_NODE;
    configs.forEach((f, i) => writeFileSync(join(root, f), before[i] ?? ""));
    mcp.resetLocalsCache();
  });
  // The mesh's own machines server is there too, as with other PCs in the mesh.
  const mesh = { chat: "g", project: "", tools: ["bash"], commander: "", memory_id: "" };

  for (const [kind, remote] of [["Claude", false], ["Codex", false], ["OpenCode", false], ["Claude", true]] as const)
    test(`${kind} ${remote ? "over SSH" : "here"}: none for a guest's chat or its sub-agents, nor the mesh's in its place; the owner's are as they were`, async () => {
      for (const role of ["lead", "sub"] as const) {
        const guest = await turn(kind, {}, remote, { role, machines: mesh });
        expect([role, guest.names.includes("machines"), guest.given.includes("made-up-node")]).toEqual([role, false, false]);
        // (over SSH the mesh's own server goes by each PC's levels, and hub-machines was never there)
        if (!remote) expect([role, guest.grant?.machines ?? null]).toEqual([role, null]);
        const own = await turn(kind, "owner", remote, { role, machines: mesh });
        expect([role, own.names.includes("machines")]).toEqual([role, kind !== "OpenCode" && !remote]);
      }
    });

  test("Codex: the same server in the user's own config is turned off for a guest", async () => {
    const arg = (await turn("Codex", {})).args.find((a) => a.startsWith("mcp_servers=")) ?? "";
    expect((Bun.TOML.parse(arg) as { mcp_servers: Record<string, unknown> }).mcp_servers.machines).toEqual({ enabled: false });
  });

  test("a guest's agent is told they're off", async () => {
    const prompt = (t: Awaited<ReturnType<typeof turn>>): string => t.args[t.args.indexOf("--append-system-prompt") + 1] ?? "";
    expect(prompt(await turn("Claude", {}))).toContain("machines tools are off in this chat");
    expect(prompt(await turn("Claude", "owner"))).not.toContain("machines tools are off");
  });
});

test("a guest's sub-agents, and theirs alone, are guests too", () => {
  const kv = new Map<string, string>();
  const chats = [{ id: 4, parent: null }, { id: 5, parent: 4 }, { id: 6, parent: null }, { id: 7, parent: 6 }].map((c) => ({ ...blankChat(), ...c }));
  const turns = new MeshTurns({
    store: { get: (k: string) => kv.get(k) ?? null, set: (k: string, v: string) => void kv.set(k, v) } as never,
    env: { dataDir: join(root, "data/hub") },
    pcs: () => [],
    hostGithub: () => "ana",
    chat: (id) => chats.find((c) => c.id === id),
    projectName: () => "",
    cwd: () => root,
    peer: () => null,
    notice: () => {},
    levelOf: () => "full",
  });
  turns.adopt(4, { peer: "pc:b", name: "laptop", ctx: { v: 1, owner: "Sam", github: "sam" } });
  for (const remote of [false, true]) expect(chats.map((c) => turns.context(c, remote)).map((c) => [c.guest, c.signedIn])).toEqual([[true, false], [true, false], [false, false], [false, false]]);
});

test("Codex: a guest's local servers are Codex's own to start, not the bridge's", async () => {
  expect(Object.keys((await turn("Codex", {})).grant?.servers ?? {})).toEqual(["hub"]);
  expect((await turn("Codex", {})).names).toContain("blender");
});

test("OpenCode: a guest's turn runs without this PC's sign-ins", async () => {
  expect((await turn("OpenCode", {})).off).toBe("0");
  expect((await turn("OpenCode", "owner")).off).toBeNull();
});

test("a guest with no instructions of its own is still a guest", async () => {
  for (const [kind, remote] of [["Claude", false], ["Codex", false], ["Claude", true]] as const) expect(has((await turn(kind, { off: true, github: "" }, remote)).names)).toEqual([]);
});

test("over SSH, a guest's agent is told the apps are off", () => {
  expect(context({}, true).note).toContain("app sign-ins belong to its owner");
  expect(context({}, false).note).toContain("app sign-ins belong to its owner");
});
