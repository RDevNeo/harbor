// A made-up Discord Host on loopback, and Hub's relay started as ssh would start it (its real command, in a shell, with
// a home and temp folder of its own). Nothing here reaches Discord or another PC. Every id is invented.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Registry, registerHosts, DiscordHosts, relayCommand, type HostEntry } from "../src/index.ts";

export const TOKEN = "fake-host-token-0123456789abcdef0123456789";
export const ANA = { id: "100000000000000001", username: "ana.test", name: "Ana" };
export const BOB = { id: "200000000000000002", username: "bob.test", name: "Bob" };

export interface Seen {
  name: string;
  args: Record<string, unknown>;
  /** The files' contents as the host read them. */
  files: { path: string; text: string }[];
}

export class FakeHost {
  user: { id: string; username: string; name: string } | null;
  page = "app";
  captcha = false;
  window: "shown" | "hidden" = "hidden";
  calls: Seen[] = [];
  /** How often the DMs were looked at. */
  looks = 0;
  routes: string[] = [];
  /** Auth headers and Host headers as they came. */
  auth = new Set<string>();
  hostHeaders = new Set<string>();
  answer: (name: string, args: Record<string, unknown>) => unknown = () => ({ ok: true });
  afterCall: (() => void) | null = null;
  /** The DMs there are (a send's recipient is looked up in them); null: `answer` says. */
  dms: { channelId: string; kind: string; recipients: { id: string }[] }[] | null = null;
  private server: ReturnType<typeof Bun.serve>;

  constructor(user: FakeHost["user"]) {
    this.user = user;
    this.server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      idleTimeout: 60,
      fetch: async (req) => {
        this.routes.push(`${req.method} ${new URL(req.url).pathname}`);
        this.auth.add(req.headers.get("authorization") ?? "");
        this.hostHeaders.add(req.headers.get("host") ?? "");
        if (req.headers.get("authorization") !== `Bearer ${TOKEN}`) return Response.json({ error: "Missing or wrong bearer token." }, { status: 401 });
        const path = new URL(req.url).pathname;
        if (path === "/status") return Response.json({ name: "discord-host", ready: !!this.user, user: this.user, page: this.user ? this.page : "login", window: this.window, captcha: this.captcha, problem: null });
        if (path === "/show" || path === "/hide") {
          this.window = path === "/show" ? "shown" : "hidden";
          return Response.json({ ok: true });
        }
        const { name, args } = (await req.json()) as { name: string; args: Record<string, unknown> };
        if (name === "discord_dms" && this.dms) {
          this.looks++;
          return Response.json({ ok: true, result: { dms: this.dms } });
        }
        const paths = Array.isArray(args.files) ? (args.files as string[]) : [];
        this.calls.push({ name, args, files: paths.map((path) => ({ path, text: readFileSync(path, "utf8") })) });
        try {
          const result = await this.answer(name, args);
          this.afterCall?.();
          if (name === "discord_screenshot") return Response.json({ ok: true, ...(result as object) });
          return Response.json({ ok: true, result });
        } catch (e) {
          return Response.json({ ok: false, error: e instanceof Error ? e.message : String(e) });
        }
      },
    });
  }
  get port(): number {
    return this.server.port!;
  }
  stop(): void {
    void this.server.stop(true);
  }
}

export interface Rig {
  dir: string;
  home: string;
  tmp: string;
  registry: Registry;
  hosts: DiscordHosts;
  logs: string[];
  pids: () => number[];
  account(id: string): string;
  /** The relay's temporary folders now. */
  left(): string[];
  /** The "MacBook" goes away and comes back. */
  offline: boolean;
}

export function rig(list: { host: FakeHost; user: typeof ANA; mine: boolean; tokenFile?: string }[]): Rig {
  const dir = mkdtempSync(join(tmpdir(), "hub-host-test-"));
  const home = join(dir, "home");
  const tmp = join(dir, "tmp");
  mkdirSync(tmp, { recursive: true });
  const entries = list.map(({ host, user, mine, tokenFile }, i): HostEntry => {
    const file = tokenFile ?? `.config/host-${i}/token`;
    mkdirSync(join(home, file, ".."), { recursive: true });
    if (!tokenFile) writeFileSync(join(home, file), `${TOKEN}\n`, { mode: 0o600 });
    return { port: host.port, tokenFile: file, user: { id: user.id, username: user.username }, name: user.name, owner: mine ? { who: "me" } : { who: "person", name: user.name } };
  });
  const registry = new Registry(join(dir, "connections"));
  registerHosts(registry, { machine: "Test-Mac", hosts: entries });
  const logs: string[] = [];
  const r: Rig = {
    dir,
    home,
    tmp,
    registry,
    logs,
    offline: false,
    hosts: undefined as unknown as DiscordHosts,
    pids: () => {
      const out: number[] = [];
      for (const d of existsSync(tmp) ? readdirSync(tmp) : []) {
        const m = /^hub-discord-(\d+)-/.exec(d);
        if (m) out.push(Number(m[1]));
      }
      return out;
    },
    account: (id) => registry.byIdentity("discord", id)!.id,
    left: () => readdirSync(tmp),
  };
  r.hosts = new DiscordHosts({
    dir: join(dir, "connections"),
    registry,
    installDir: dir,
    log: (...a) => void logs.push(a.map(String).join(" ")),
    channel: {
      commands: () => (r.offline ? [["false"]] : [["env", `HOME=${home}`, `TMPDIR=${tmp}`, "sh", "-c", relayCommand()]]),
      backoffMs: 60,
      maxBackoffMs: 400,
    },
  });
  return r;
}
