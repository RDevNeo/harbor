// A chat commanded from another PC gets none of this PC's app sign-ins, whatever CLI runs it and wherever it runs
// (meshctx.ts `guestTurn` → agent.build → mcp's servers and the bridge). The sign-ins here are made up, in a temp folder.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agent, setAgentEnv, signedOutEnv } from "../packages/agents/src/index.ts";
import { apps, bridge, mcp } from "../packages/mcp/src/index.ts";
import { type Guest, guestTurn } from "../packages/net/src/index.ts";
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
async function turn(kind: Kind, who: "owner" | Partial<Guest>, remote = false) {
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
    team: { role: "lead", system: "sys" },
    fast: false,
    base: 0,
    remote: remote ? SSH : null,
    trusted: true,
    context: context(who, remote),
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
  return { names: [...names].sort(), given, off: built.cmd.env.get("HARBOR_GUEST_APPS") ?? null, grant: built.grant };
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
