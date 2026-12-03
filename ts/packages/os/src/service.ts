// Hub run as a service: Linux's systemd user unit `hub.service` (packaging/hub.service), which starts Hub at boot
// (lingering: no login needed) and starts it again whenever it ends without being asked to.
//
// The unit sets HUB_SERVICE to its own name, and NotifyAccess=all. Hub's restarts (updates, follow-main, `hub restart`,
// the window opening) start the new process first and then leave (packages/update/src/reload.ts): under the unit the
// new process tells systemd it is now the unit's main process (MAINPID=), and the old one waits for that before it
// leaves, so systemd never takes a restart for a crash, and the new process isn't one systemd doesn't watch.
// A deliberate quit (the tray's Quit, `hub quit`) ends with QUIT_EXIT, which the unit doesn't restart on.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { platform } from "./platform.ts";

type Env = Record<string, string | undefined>;

/** The variable the unit sets: its own name. */
export const UNIT_ENV = "HUB_SERVICE";
/** The unit Hub installs. */
export const UNIT = "hub.service";
/** A quit the person (or an agent) asked for: the unit's RestartPreventExitStatus, so it stays stopped. */
export const QUIT_EXIT = 75;
/** How long a restart's old process waits for the new one to become the unit's main process. */
export const HANDOFF_MS = 30_000;

/** What `hub restart` and `hub quit` say under the unit. */
export const NOTES = {
  restarted: "No Hub answered: systemctl --user restart hub started it again.",
  quit: "Hub quit. Its service stays stopped until systemctl --user start hub (or opening Hub, or the next boot).",
};

/** The desktop session's variables a restart takes from the user's systemd (imported there at login, e.g. by uwsm). */
const SESSION_VARS = [
  "WAYLAND_DISPLAY",
  "DISPLAY",
  "XAUTHORITY",
  "HYPRLAND_INSTANCE_SIGNATURE",
  "SWAYSOCK",
  "XDG_CURRENT_DESKTOP",
  "XDG_SESSION_TYPE",
  "XDG_SESSION_DESKTOP",
  "XDG_SESSION_ID",
  "XDG_SESSION_CLASS",
  "XCURSOR_THEME",
  "XCURSOR_SIZE",
  "HYPRCURSOR_THEME",
  "HYPRCURSOR_SIZE",
];

let unit: string | null = null;
let notifySocket: string | undefined;

function runtimeDir(env: Env): string {
  return env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 0}`;
}

function run(argv: string[], env: Env = process.env, timeoutMs = 5000): { ok: boolean; out: string } {
  try {
    const r = spawnSync(argv[0] as string, argv.slice(1), { env: { ...env, XDG_RUNTIME_DIR: runtimeDir(env) }, stdio: ["ignore", "pipe", "ignore"], timeout: timeoutMs });
    return { ok: r.status === 0, out: r.stdout?.toString() ?? "" };
  } catch {
    return { ok: false, out: "" };
  }
}

/** The cgroup v2 path of a process. */
function cgroupOf(pid: number | "self"): string | null {
  try {
    const line = readFileSync(`/proc/${pid}/cgroup`, "utf8")
      .split("\n")
      .find((l) => l.startsWith("0::"));
    return line === undefined ? null : line.slice(3);
  } catch {
    return null;
  }
}

/** Linux, and the unit's variable names a plain service unit. */
function asked(env: Env): string | null {
  const u = env[UNIT_ENV];
  return platform(env) === "linux" && u !== undefined && /^[A-Za-z0-9@:_.-]+\.service$/.test(u) ? u : null;
}

/**
 * Once this process holds the instance lock: when it was started for the unit (by systemd, or by a restart of the
 * unit's main process, whose cgroup it shares), it becomes the unit's main process (MAINPID=, READY=1). The unit's
 * variables leave process.env, so what Hub starts (turns, apps, a `hub` an agent runs) doesn't take them for its own.
 * True: Hub runs under the unit.
 */
export function claim(env: Env = process.env): boolean {
  const u = asked(env);
  const sock = env.NOTIFY_SOCKET;
  if (env === process.env) {
    delete process.env[UNIT_ENV];
    delete process.env.NOTIFY_SOCKET;
  }
  if (u === null) return false;
  const cg = cgroupOf("self");
  if (cg === null || !cg.endsWith(`/${u}`)) return false;
  unit = u;
  notifySocket = sock;
  if (sock !== undefined) {
    const r = run(["systemd-notify", `MAINPID=${process.pid}`, "READY=1"], { ...env, NOTIFY_SOCKET: sock });
    if (!r.ok) console.error(`hub: ${u}: systemd-notify MAINPID=${process.pid} failed: a restart may look like a crash to systemd`);
  }
  return true;
}

/** Hub runs under its unit (claim said so). */
export const managed = (): boolean => unit !== null;

/** The user's systemd's environment (`systemctl --user show-environment`); null when it can't be read. */
function managerEnv(env: Env): Map<string, string> | null {
  const r = run(["systemctl", "--user", "show-environment"], env);
  if (!r.ok) return null;
  const out = new Map<string, string>();
  for (const line of r.out.split("\n")) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    // $'…' values (quoted by systemctl) aren't session variables Hub needs
    if (m?.[1] !== undefined && m[2] !== undefined && !m[2].startsWith("$'")) out.set(m[1], m[2]);
  }
  return out;
}

/**
 * The environment a restart's new process starts with, under the unit: the unit's variables back, and the desktop
 * session's from the user's systemd (a Hub started at boot, before anyone logged in, gets the display when it opens its
 * window; one from an earlier session drops that session's). Not under the unit: `env` as it is.
 */
export function successorEnv(env: Env): Env {
  if (unit === null) return env;
  const out: Env = { ...env, [UNIT_ENV]: unit };
  if (notifySocket !== undefined) out.NOTIFY_SOCKET = notifySocket;
  const m = managerEnv(env);
  if (m !== null) {
    for (const k of SESSION_VARS) {
      const v = m.get(k);
      if (v === undefined) delete out[k];
      else out[k] = v;
    }
  }
  return out;
}

/** The unit's main process as systemd has it; null when it can't say. */
export function mainPid(env: Env = process.env, u: string | null = unit): number | null {
  if (u === null) return null;
  const r = run(["systemctl", "--user", "show", "-p", "MainPID", "--value", u], env);
  const n = Number(r.out.trim());
  return r.ok && Number.isInteger(n) ? n : null;
}

/**
 * A restart's old process, before it leaves: waits until systemd names another process the unit's main one (the new
 * Hub claimed it), or `ms` pass. True at once when Hub isn't under the unit.
 */
export async function handedOff(ms: number = HANDOFF_MS, env: Env = process.env): Promise<boolean> {
  if (unit === null) return true;
  const end = Date.now() + ms;
  for (;;) {
    const p = mainPid(env);
    if (p !== null && p !== process.pid) return true;
    if (Date.now() >= end) return false;
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** The unit is installed and enabled for this user (it starts at boot). */
export function enabled(env: Env = process.env): boolean {
  if (platform(env) !== "linux") return false;
  const home = env.HOME ?? "";
  const config = env.XDG_CONFIG_HOME ?? join(home, ".config");
  if (!existsSync(join(config, "systemd", "user", UNIT))) return false;
  return run(["systemctl", "--user", "is-enabled", "--quiet", UNIT], env).ok;
}

/**
 * A Hub started by hand (the menu's Hub, autostart, a script) while no Hub runs, on a PC whose Hub is the unit: the unit
 * is started instead, so the Hub that runs is always the one systemd watches. True when it started (or already ran).
 */
export function startUnit(env: Env = process.env): boolean {
  if (asked(env) !== null || !enabled(env)) return false;
  return run(["systemctl", "--user", "start", UNIT], env, 30_000).ok;
}

/** `hub restart` with no Hub answering, on a PC whose Hub is the unit: systemd restarts it. True when it did. */
export function restartUnit(env: Env = process.env): boolean {
  if (!enabled(env)) return false;
  return run(["systemctl", "--user", "restart", UNIT], env, 60_000).ok;
}
