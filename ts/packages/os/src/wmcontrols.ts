// Window controls the window manager draws inside the window's own top-left corner, over the app: today Hyprland's
// hyprbars plugin in its "overlay" mode (macOS-style dots, no title strip; the user's ~/.config/hypr/macos-bars.lua).
// Its config publishes where they go in $XDG_RUNTIME_DIR/hypr/$HYPRLAND_INSTANCE_SIGNATURE/hyprbars-overlay.json on
// every config load; Hyprland's event socket says when that, or this window's full screen, changes. Everywhere else
// (macOS, Windows, other Linux desktops, Hyprland without the file) there are none and nothing runs.
import { platform } from "./platform.ts";

type Env = Record<string, string | undefined>;

/** hyprbars-overlay.json (version 1). Lengths in the compositor's logical px. */
export type OverlayState = {
  version: number;
  /** This session's plugin draws overlay dots (false with an older build, bars turned off, no plugin). */
  active: boolean;
  /** Every window's look unless an app's entry says otherwise: "overlay", "inset" or "bar". */
  mode: string;
  /** The first dot's left edge, from the window's left. */
  padding: number;
  /** The dots' vertical center, from the window's top. */
  center: number;
  size: number;
  spacing: number;
  count: number;
  /** Per-app exceptions; the first whose class matches (exactly, or as a prefix) applies. */
  apps: { class: string; prefix?: boolean; mode?: string; offset?: [number, number] }[];
};

/** Where the controls end, from the window's left (compositor px; 0: none), and the monitor's pixels per compositor px. */
export type Controls = { end: number; scale: number };

export const NONE: Controls = { end: 0, scale: 1 };

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The state file's text, or null when it isn't one this understands. */
export function parseState(text: string): OverlayState | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const s = v as Partial<OverlayState>;
  if (s.version !== 1 || typeof s.active !== "boolean" || typeof s.mode !== "string") return null;
  if (![s.padding, s.center, s.size, s.spacing, s.count].every(num) || !Array.isArray(s.apps)) return null;
  const apps = s.apps.filter((a) => !!a && typeof a === "object" && typeof a.class === "string" && a.class !== "");
  return { ...(s as OverlayState), apps };
}

/**
 * Where the dots end on a window of class `cls` (compositor px from its left), 0 when it has none: not active, the app
 * isn't in overlay mode (a strip above it instead, or the classic bar), or the window is in real full screen (the
 * bars config hides them there; maximized, fullscreen state 1, keeps them).
 */
export function controlsEnd(state: OverlayState | null, cls: string, fullscreen: number): number {
  if (!state || !state.active || fullscreen === 2 || state.count <= 0) return 0;
  const app = state.apps.find((a) => (a.prefix ? cls.startsWith(a.class) : cls === a.class));
  if ((app?.mode ?? state.mode) !== "overlay") return 0;
  const padding = app?.offset && num(app.offset[0]) ? app.offset[0] : state.padding;
  return padding + state.count * state.size + (state.count - 1) * state.spacing;
}

/**
 * The controls' end in the window's own logical px (Slint's, which include the app's zoom: `scaleFactor` = physical px
 * per Slint px), rounded up; 0 for none.
 */
export function slintPx(c: Controls, scaleFactor: number): number {
  if (c.end <= 0 || !(scaleFactor > 0)) return 0;
  return Math.ceil((c.end * c.scale) / scaleFactor);
}

/** The state file for this session, null when this isn't Hyprland. */
export function statePath(env: Env = process.env): string | null {
  if (platform() !== "linux" || !env.HYPRLAND_INSTANCE_SIGNATURE || !env.XDG_RUNTIME_DIR) return null;
  if (!/^[\w.-]+$/.test(env.HYPRLAND_INSTANCE_SIGNATURE)) return null;
  return `${env.XDG_RUNTIME_DIR}/hypr/${env.HYPRLAND_INSTANCE_SIGNATURE}/hyprbars-overlay.json`;
}

type Client = { pid: number; class: string; fullscreen: number; monitor: number; size: [number, number]; mapped?: boolean };
type Monitor = { id: number; scale: number };

/** This process's main window among Hyprland's clients (the biggest mapped one), with its monitor's scale. */
export function ownWindow(clients: Client[], monitors: Monitor[], pid: number): { cls: string; fullscreen: number; scale: number } | null {
  let best: Client | null = null;
  for (const c of clients) {
    if (c.pid !== pid || c.mapped === false) continue;
    if (!best || c.size[0] * c.size[1] > best.size[0] * best.size[1]) best = c;
  }
  if (!best) return null;
  const scale = monitors.find((m) => m.id === best.monitor)?.scale;
  return { cls: best.class, fullscreen: num(best.fullscreen) ? best.fullscreen : 0, scale: num(scale) && scale > 0 ? scale : 1 };
}

async function hyprctlJson<T>(what: string): Promise<T> {
  const p = Bun.spawn(["hyprctl", "-j", what], { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 1000 });
  const text = await new Response(p.stdout).text();
  if ((await p.exited) !== 0) throw new Error("hyprctl failed");
  return JSON.parse(text) as T;
}

// Hyprland events after which the answer may differ: the bars config reloaded (file rewritten), a window opened (ours,
// at start), full screen toggled, a window moved to another monitor (another scale), monitors came or went.
const EVENTS = new Set(["configreloaded", "openwindow", "fullscreen", "movewindowv2", "moveworkspacev2", "monitoraddedv2", "monitorremovedv2"]);

/**
 * Calls `changed` with this window's controls now and whenever they change (asynchronously; never on the main thread's
 * critical path: file reads and hyprctl are async). Off Hyprland it never calls and costs nothing. `stop` ends it.
 */
export function watch(changed: (c: Controls) => void, env: Env = process.env, pid: number = process.pid): { stop(): void } {
  const path = statePath(env);
  if (!path) return { stop() {} };
  const sock = `${env.XDG_RUNTIME_DIR}/hypr/${env.HYPRLAND_INSTANCE_SIGNATURE}/.socket2.sock`;
  let stopped = false;
  let last: Controls | null = null;
  let running = false;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let socket: { end(): void } | null = null;

  const emit = (c: Controls): void => {
    if (stopped || (last && last.end === c.end && last.scale === c.scale)) return;
    last = c;
    changed(c);
  };
  const refresh = async (): Promise<void> => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        let state: OverlayState | null = null;
        try {
          state = parseState(await Bun.file(path).text());
        } catch {
          state = null;
        }
        if (!state?.active) {
          emit(NONE);
          continue;
        }
        try {
          const [clients, monitors] = await Promise.all([hyprctlJson<Client[]>("clients"), hyprctlJson<Monitor[]>("monitors")]);
          const own = ownWindow(clients, monitors, pid);
          // no window yet (still starting): its openwindow event comes
          if (own) emit({ end: controlsEnd(state, own.cls, own.fullscreen), scale: own.scale });
        } catch {
          // hyprctl went away (Hyprland stopping): keep what's shown
        }
      } while (again && !stopped);
    } finally {
      running = false;
    }
  };
  const soon = (): void => {
    if (stopped || timer) return;
    timer = setTimeout(() => {
      timer = null;
      void refresh();
    }, 60);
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
          if (lines.some((l) => EVENTS.has(l.slice(0, l.indexOf(">>"))))) soon();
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
        soon(); // (re)connected: anything may have changed while it wasn't listening
      },
      () => {
        if (!stopped) setTimeout(connect, 5000);
      },
    );
  };
  connect();
  void refresh();
  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      socket?.end();
    },
  };
}
