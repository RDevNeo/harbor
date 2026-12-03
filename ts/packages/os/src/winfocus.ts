// Whether one of this process's windows has the keyboard (the OS window focus), as the compositor says: Slint tells
// only its focused element when the window is (de)activated, and nothing at all when no element has focus, so it
// can't be read from the window. Today Hyprland's event socket (activewindowv2: the focused window's address, empty
// for none), checked against this process's windows (`hyprctl -j clients`, read again only for a window it hasn't
// seen). Everywhere else (macOS, Windows, other Linux desktops) it never calls: the caller goes by the window being
// shown and not minimized.

import { platform } from "./platform.ts";

type Env = Record<string, string | undefined>;

type Client = { address: string; pid: number };

/** An address as Hyprland's events write it (hex, no 0x) and as hyprctl does (0x…): one form. */
export const addr = (a: string): string => a.trim().toLowerCase().replace(/^0x/, "");

/** The focused window's address from an event line, "" for none; null when the line isn't a focus change. */
export function focusEvent(line: string): string | null {
  const at = line.indexOf(">>");
  if (at < 0 || line.slice(0, at) !== "activewindowv2") return null;
  const a = addr(line.slice(at + 2));
  return a === "," ? "" : a;
}

/** Which of Hyprland's windows are this process's (`pid`), by address. */
export function ownership(clients: readonly Client[], pid: number): Map<string, boolean> {
  const m = new Map<string, boolean>();
  for (const c of clients) if (typeof c.address === "string") m.set(addr(c.address), c.pid === pid);
  return m;
}

async function hyprctlJson<T>(what: string): Promise<T> {
  const p = Bun.spawn(["hyprctl", "-j", what], { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 1000 });
  const text = await new Response(p.stdout).text();
  if ((await p.exited) !== 0) throw new Error("hyprctl failed");
  return JSON.parse(text) as T;
}

/** The socket this session's events come on, null when this isn't Hyprland. */
export function eventSocket(env: Env = process.env): string | null {
  if (platform() !== "linux" || !env.HYPRLAND_INSTANCE_SIGNATURE || !env.XDG_RUNTIME_DIR) return null;
  if (!/^[\w.-]+$/.test(env.HYPRLAND_INSTANCE_SIGNATURE)) return null;
  return `${env.XDG_RUNTIME_DIR}/hypr/${env.HYPRLAND_INSTANCE_SIGNATURE}/.socket2.sock`;
}

/**
 * Calls `changed` with whether one of this process's windows is focused, now and on every change (asynchronously;
 * hyprctl runs async, once at the start and for a window not seen yet). Off Hyprland it never calls and costs nothing.
 */
export function watch(changed: (focused: boolean) => void, env: Env = process.env, pid: number = process.pid): { stop(): void } {
  const sock = eventSocket(env);
  if (!sock) return { stop() {} };
  let stopped = false;
  let last: boolean | null = null;
  let socket: { end(): void } | null = null;
  let mine = new Map<string, boolean>();
  // the latest focus change wins over an answer still on its way
  let seq = 0;

  const emit = (f: boolean): void => {
    if (stopped || f === last) return;
    last = f;
    changed(f);
  };
  const focusOn = async (a: string): Promise<void> => {
    const n = ++seq;
    if (a === "") return emit(false);
    let own = mine.get(a);
    if (own === undefined) {
      try {
        mine = ownership(await hyprctlJson<Client[]>("clients"), pid);
      } catch {
        return; // hyprctl went away (Hyprland stopping): keep what's known
      }
      own = mine.get(a) ?? false;
    }
    if (n === seq) emit(own);
  };
  const now = async (): Promise<void> => {
    try {
      const w = await hyprctlJson<Partial<Client>>("activewindow");
      await focusOn(typeof w.address === "string" ? addr(w.address) : "");
    } catch {
      // no answer: the next event says
    }
  };
  const connect = (): void => {
    if (stopped) return;
    let rest = "";
    Bun.connect({
      unix: sock,
      socket: {
        data(_s, buf) {
          rest += buf.toString();
          const lines = rest.split("\n");
          rest = lines.pop() ?? "";
          let a: string | null = null;
          for (const l of lines) a = focusEvent(l) ?? a;
          if (a !== null) void focusOn(a);
        },
        close() {
          socket = null;
          if (!stopped) setTimeout(connect, 5000);
        },
        error() {},
      },
    }).then(
      (s) => {
        if (stopped) return s.end();
        socket = s;
        void now(); // (re)connected: the focus may have moved while it wasn't listening
      },
      () => {
        if (!stopped) setTimeout(connect, 5000);
      },
    );
  };
  connect();
  return {
    stop() {
      stopped = true;
      socket?.end();
    },
  };
}
