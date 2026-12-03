// Follow main: every installed Harbor runs Harbor's main branch, not only its releases, seconds after a
// push. On by default; `harbor follow-main off` turns it off (kv `follow_main_off`). (0.166's opt-in kv
// `follow_main` is no longer read: everyone starts on.)
//
// - Which main: Harbor's public repository's (`REMOTE`, over HTTPS only, the PC's git config left out),
//   or a local checkout's when that one is ahead of it (commits not pushed yet). The checkout: kv
//   `follow_main_checkout`, else the project whose origin is Harbor's repository; its main is the newer
//   of `main` and `origin/main` (agents push with `git push origin HEAD:main`, which moves only
//   `origin/main`). A PC without a checkout keeps a partial clone (`--filter=blob:none`: commits and
//   trees, blobs only as a build needs them) in the data folder.
// - Only forward from what runs: a commit of the public main is built only when it descends from the
//   running build's commit, so a force-push that rewrote main builds nothing; releases still install.
// - When: every PC holds a long poll on the account worker (`/v1/main/wait`), answered when main moves:
//   the look starts about a second after the push. The worker hears of a push from the PC that made it
//   (its checkout's `origin/main` moved: `POST /v1/main` with its Harbor token, which the worker checks
//   against GitHub before telling anyone), and from GitHub's webhook (the backup: GitHub sometimes
//   delivers it half a minute late). Checkout refs are watched too (3 s after the last write), and
//   `git ls-remote` looks every 3 minutes anyway.
// - What: only a commit that changes what the app bundle is built from (`shipsInApp`: ts/ sources,
//   package.json, bun.lock, assets/; not tests, docs, rigs or scripts) is built. A commit that would need
//   a new runtime (lane.ts says "runtime", counted from the runtime this PC has) is skipped and says why.
// - Built once, on GitHub: a push to the public main is built by `.github/workflows/main.yml` on a runner
//   (tsc, scripts/build.ts app, signed with the release key) and published on the rolling prerelease
//   `main-build` as `harbor-app-<commit>.js` (+ `.minisig`, whose trusted comment names the commit, the
//   version and the runtime it needs: `prebuiltComment`). The bundle is the same file on Linux, macOS
//   and Windows (the runtime brings the native parts). A PC takes it when it's there (a download of a
//   few MB, then its own `smoke-bundle`), and waits for it (`PREBUILT_WAIT_MS` from the push) only when
//   building here would be slow: no `node_modules` for that lockfile yet (`installKey`), or the last
//   build here took over `SLOW_BUILD_MS`. Otherwise, or when it doesn't come, or it's unsigned, for
//   another commit or doesn't load here, the PC builds it itself as below. Unpushed commits of a
//   checkout are always built here.
// - How (here): in Harbor's own clone under the data folder (`follow-main/src`), never the checkout's
//   working tree, at nice 19 and idle disk priority, with Harbor's own runtime as Bun (`BUN_BE_BUN=1`,
//   the pinned Bun whatever the PC has): `bun install --frozen-lockfile` (skipped when the lockfile and
//   package.json files are the ones last installed, `installed.json`), `tsc --noEmit`, scripts/build.ts
//   app, then the bundle must load in this PC's runtime (the installer's own `smoke-bundle` check).
// - Then it's installed as a release is (install.ts: `.previous` keeps what ran, VERSION last), so the
//   app restarts into it the way it does for a release (run.ts watches VERSION) and the start watchdog
//   rolls it back if it doesn't come up. Its version is the source's plus the commit: `0.165.1+abc1234`.
// - A failed build isn't tried again until main moves. A build that was rolled back (its start failed,
//   or it crashed `CRASH_LIMIT` times within its first minutes: health.ts) isn't either.
// - Releases (delivery.ts `keep`): a newer release whose tag is already in the running build of main is
//   ignored; any other newer release installs as usual, and main is followed again from there (a build
//   is made only when main isn't already in what runs, and never older than a running release).
// - Run health per commit (health.ts) is what `ts/scripts/soaked.ts` releases from (`status` shows the
//   last build's push-to-running time).
import { appendFileSync, chmodSync, closeSync, copyFileSync, linkSync, openSync, watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import { publicKey, type UpdateConfig } from "./config.ts";
import { verifyFileSignature } from "./minisign.ts";
import { alive, BUNDLE_FILE, ensureDir, exists, fresh, isFile, read, readJson, remove, replace, RUNTIME_FILE, writeAtomic } from "./files.ts";
import { bootId, begin, beat, BEAT_MS, CRASH_LIMIT, earlyCrashes, end, readHealth, recordChecks, recordCrash } from "./health.ts";
import { current, hasPrevious, onDisk, PREVIOUS, rollback, rolledBack, runtimeOnDisk, smokeBundle, SKIP } from "./install.ts";
import { lane } from "./lane.ts";
import { buildOf, GIT_COMMIT, newer, parse } from "./version.ts";

/** "1": turned off with `harbor follow-main off`. Unset (the default) or anything else: on. */
export const KEY = "follow_main_off";
export const CHECKOUT_KEY = "follow_main_checkout";
export const DIR = "follow-main";
export const SOON_MS = 3_000;
export const POLL_MS = 5 * 60_000;
/** The first look waits until this start has shown it stays up: a build about to be rolled back builds nothing. */
export const FIRST_MS = 40_000;
/** With push news waiting, the first look comes this soon after start (the start watchdog settles in ~2 s). */
export const FIRST_NEWS_MS = 10_000;
const TOGGLE_MS = 10_000;
const WAIT_MS = 30_000;
const GIT_MS = 60_000;
const INSTALL_MS = 5 * 60_000;
const TSC_MS = 5 * 60_000;
const BUILD_MS = 5 * 60_000;
const REPO_RE = /github\.com[:/]+RDevNeo\/harbor(\.git)?\/?$/i;
/** Harbor's public repository: the only main followed without a checkout (rigs pass their own). */
export const REMOTE = "https://github.com/RDevNeo/harbor.git";
/** Without a checkout's refs to watch, `git ls-remote` this often besides the push news. */
export const REMOTE_POLL_MS = 3 * 60_000;
const NEWS_TIMEOUT_MS = 75_000;
const NEWS_BACKOFF_MS = [5_000, 15_000, 60_000, 5 * 60_000];
const LS_MS = 30_000;
/** After a ref write, before reading `origin/main` (a push writes the lock, then renames it). */
const NUDGE_SOON_MS = 100;
/** The rolling prerelease main.yml publishes each main commit's bundle on. */
export const MAIN_BUILD_TAG = "main-build";
/** How long after a push a PC waits for GitHub's build before building it itself (main.yml takes about a minute). */
export const PREBUILT_WAIT_MS = 4 * 60_000;
/** While waiting, GitHub's build is looked for this often (a 404 of a few hundred bytes). */
export const PREBUILT_POLL_MS = 3_000;
/** A PC whose last build of main took longer than this waits for GitHub's even with its packages installed. */
export const SLOW_BUILD_MS = 45_000;
const PREBUILT_MS = 2 * 60_000;

export type FollowState = "off" | "idle" | "building" | "checking" | "fetching" | "waiting" | "swapping" | "failed" | "skipped";

export interface FollowStatus {
  state: FollowState;
  checkout: string;
  /** The commit this is about (main's, or the one built). */
  commit: string;
  subject: string;
  version: string;
  reason: string;
  at: number;
  /** The last build that went live here: commit time → noticed → built → running, in ms. */
  last?: Timeline;
}

export interface Timeline {
  commit: string;
  version: string;
  committedAt: number;
  noticedAt: number;
  builtAt: number;
  liveAt: number;
  /** When the account worker heard of the push (GitHub's webhook), if the build came from that news. */
  pushedAt?: number;
  /** "github": main.yml's build was downloaded (`builtAt` is when it was in hand); absent: built here. */
  via?: "github";
}

interface Memory {
  failed: { commit: string; why: string } | null;
  crashed: { commit: string; version: string; why: string }[];
  /** The build installed and not yet seen running. */
  pending: Omit<Timeline, "liveAt"> | null;
  /** rolled-back.json's `at` already taken in. */
  seenRollback: number;
  /** How long the last build here took (install to smoke), ms: a slow PC waits for GitHub's build. */
  buildMs?: number;
  /** A commit whose build from GitHub was refused here (bad signature, didn't load): built here instead. */
  prebuiltBad?: string;
}

export interface Kv {
  get(k: string): string | null;
  set(k: string, v: string): void;
}

export interface RunResult {
  code: number;
  out: string;
}

export type Runner = (cmd: string[], o: { cwd: string; env?: Record<string, string>; timeoutMs: number; log?: string; nice?: boolean }) => Promise<RunResult>;

export interface FollowDeps {
  cfg: UpdateConfig;
  kv: Kv;
  /** Harbor's data folder: the clone, the builds, health.json and status.json go in `follow-main/`. */
  dataDir: string;
  repos: () => { path: string; remote: string; local: string | null }[];
  /** Following is off (run.ts: HUB_FOLLOW_MAIN=0, for rigs that must never update). */
  off?: boolean;
  /** The branch followed: "main" (Harbor) or Hub's "hub" (run.ts). */
  branch?: string;
  /**
   * Hub: whether `tip` needs another runtime than this PC's is decided by the runtime packaging/hub-install.sh pins
   * there (Hub's only source of runtimes), not by lane.ts against a release tag. A different pin installs
   * the whole build through `runtimeInstall` (the runtime and the bundle, with `.previous` kept).
   */
  hubRuntime?: boolean;
  /** Builds `tip` whole (hub-install.sh --stage in `src`) when its pinned runtime isn't this PC's: the staged folder, or null (said why). */
  runtimeInstall?: (src: string, commit: string, version: string, log: string) => Promise<string | null>;
  /** After a look: the tip followed (the phone's app code is built from it when android/ changed, phoneota.ts). */
  tipSeen?: (src: string, tip: string) => void;
  /** The checkout to follow before any project's (Hub: the one packaging/hub-install.sh built from, its SOURCE file). */
  checkoutGuess?: () => string | null;
  /** How often the remote is asked with `git ls-remote` besides the checkout's refs (REMOTE_POLL_MS). */
  remotePollMs?: number;
  /** The updater is installing a release: nothing is installed beside it. */
  busy: () => boolean;
  /** Extra build environment (the running build's Google clients, so a build of main keeps them). */
  buildEnv?: () => Record<string, string>;
  /** The running build's commit (version.ts `GIT_COMMIT`). */
  commit?: string | null;
  /**
   * The repository whose main is followed besides (or without) a checkout: `REMOTE` in an installed
   * copy; null (the default) for none, checkouts only (tests, offline rigs).
   */
  remote?: string | null;
  /** This PC's Harbor token (account.ts), to tell the worker of its own pushes to main; null when signed out. */
  token?: () => string | null;
  /**
   * Take the public main's builds from GitHub (main.yml's `main-build` prerelease on `cfg.repo`) instead of
   * building them here when they're there or building would be slow. Off (the default) for rigs and tests
   * that follow a repository of their own.
   */
  prebuilt?: boolean;
  run?: Runner;
  watchRefs?: (gitDir: string, onChange: () => void) => () => void;
  changed?: () => void;
  pid?: number;
  boot?: string;
}

/** What the app bundle is built from: a change elsewhere (tests, docs, rigs, the other apps) builds nothing. */
export function shipsInApp(path: string): boolean {
  // build.ts, and the engine checksums the bundle embeds (whatsappsetup.ts).
  if (path === "ts/scripts/build.ts" || path === "whatsapp/SHA256SUMS") return true;
  if (!path.startsWith("ts/") && !path.startsWith("assets/")) return false;
  if (/(^|\/)test\//.test(path) || /\.test\.ts$/.test(path) || /\.md$/i.test(path)) return false;
  return !/^ts\/(rig|scripts|proto)\//.test(path) && !/^ts\/parity/.test(path) && path !== "ts/run.sh";
}

/** The runtime packaging/hub-install.sh pins (`RUNTIME=0.189.0`): Hub's runtimes come from there only. */
export function hubPinnedRuntime(script: string): string | null {
  const m = /^RUNTIME=(\d+\.\d+\.\d+)\s*$/m.exec(script);
  return m === null ? null : (m[1] as string);
}

/** `0.165.1+abc1234`: the release the source says, then the commit. */
export const localVersion = (pkgVersion: string, commit: string): string => `${pkgVersion}+${commit.slice(0, 7)}`;

export const isHarborRemote = (url: string): boolean => REPO_RE.test(url.trim());

export function findCheckout(kv: Kv, repos: FollowDeps["repos"]): string | null {
  const set = kv.get(CHECKOUT_KEY)?.trim();
  // Only a checkout that is one here (a database copied from another PC names its folders).
  if (set && exists(join(set, ".git"))) return set;
  for (const r of repos()) if (isHarborRemote(r.remote) && isFile(join(r.local ?? r.path, ".git", "HEAD"))) return r.local ?? r.path;
  // A worktree's .git is a file. Never another PC's project: its path isn't a folder here (on macOS a /home path is
  // the automounter's, and each look at it took milliseconds, hundreds of times at the start).
  for (const r of repos()) if (isHarborRemote(r.remote) && exists(join(r.local ?? r.path, ".git"))) return r.local ?? r.path;
  return null;
}

export const enabled = (kv: Kv): boolean => kv.get(KEY) !== "1";

export const setEnabled = (kv: Kv, on: boolean): void => kv.set(KEY, on ? "0" : "1");

/** GitHub's build of `commit`: the asset's name on the `main-build` prerelease. */
export const prebuiltName = (commit: string): string => `harbor-app-${commit}.js`;

/** The signature's trusted comment main.yml writes: a release's (`harbor v0.1.2 NAME`) never matches it, nor it a release's. */
export const prebuiltComment = (commit: string, version: string, minRuntime: string): string => `harbor main ${commit} v${version} min ${minRuntime} harbor-app.js`;

export function parsePrebuiltComment(tc: string): { commit: string; version: string; minRuntime: string } | null {
  const m = /^harbor main ([0-9a-f]{40}) v(\S+) min (\S+) harbor-app\.js$/.exec(tc.trim());
  return m === null ? null : { commit: m[1] as string, version: m[2] as string, minRuntime: m[3] as string };
}

/** What `bun install` depends on at a commit: the lockfile's and every package.json's blob ids (`git ls-tree -r`). */
export function installKeyOf(lsTree: string, runtime: string): string {
  const blobs = lsTree
    .split("\n")
    .map((l) => /^\d+ blob ([0-9a-f]+)\t(.+)$/.exec(l))
    .filter((m): m is RegExpExecArray => m !== null && !m[2]?.includes("node_modules/") && (/(^|\/)package\.json$/.test(m[2] ?? "") || m[2] === "ts/bun.lock"))
    .map((m) => `${m[2]} ${m[1]}`)
    .sort();
  if (!blobs.some((b) => b.startsWith("ts/bun.lock "))) return "";
  return new Bun.CryptoHasher("sha256").update(`bun ${runtime}\n${blobs.join("\n")}`).digest("hex");
}

/** nice/ionice where the PC has them (Linux, macOS; Windows only with Git's tools on PATH): the command alone otherwise. */
const nice = (cmd: string[]): string[] => (Bun.which("nice") === null ? cmd : Bun.which("ionice") ? ["nice", "-n", "19", "ionice", "-c3", ...cmd] : ["nice", "-n", "19", ...cmd]);

export const defaultRunner: Runner = async (cmd, o) => {
  const fd = o.log === undefined ? null : openSync(o.log, "a");
  try {
    const p = Bun.spawn(o.nice ? nice(cmd) : cmd, { cwd: o.cwd, env: o.env ?? (process.env as Record<string, string>), stdin: "ignore", stdout: fd ?? "pipe", stderr: fd ?? "pipe" });
    const timer = setTimeout(() => p.kill("SIGKILL"), o.timeoutMs);
    const out = fd === null ? await new Response(p.stdout as ReadableStream).text() : "";
    const code = await p.exited;
    clearTimeout(timer);
    return { code: p.signalCode === "SIGKILL" ? 124 : code, out: out.trim() };
  } finally {
    if (fd !== null) closeSync(fd);
  }
};

/** Watches main's refs (local and origin's, loose and packed) in a repository's common git folder. */
export function watchMainRefs(common: string, onChange: () => void, branch = "main"): () => void {
  const ref = new RegExp(`^${branch.replace(/[^A-Za-z0-9_-]/g, "")}(\\.lock)?$`);
  const ws: FSWatcher[] = [];
  const on = (dir: string, match: RegExp): void => {
    try {
      const w = watch(dir, (_e, f) => {
        if (f === null || match.test(String(f))) onChange();
      });
      w.on("error", () => w.close());
      ws.push(w);
    } catch {
      // not there: the 5-minute look still finds the change
    }
  };
  on(join(common, "refs", "heads"), ref);
  on(join(common, "refs", "remotes", "origin"), ref);
  on(common, /^packed-refs$/);
  return () => {
    for (const w of ws) w.close();
  };
}

/**
 * Installs a bundle built here as install.ts installs a release's: what runs is kept in `.previous` (the
 * start watchdog and `rollback` go back to it), VERSION is written last.
 */
export function installLocal(cfg: UpdateConfig, bundle: string, version: string, runtime?: string, runtimeVersion?: string): void {
  if (cfg.dir === null) throw new Error("not an installed copy");
  const dir = cfg.dir;
  const prev = fresh(join(dir, PREVIOUS));
  writeAtomic(join(prev, "VERSION"), current(cfg));
  writeAtomic(join(prev, "RUNTIME"), runtimeOnDisk(cfg));
  const manifest = read(join(dir, "manifest.json"));
  if (manifest !== "") writeAtomic(join(prev, "manifest.json"), manifest);
  // A single executable runs the bundle it carries (no harbor-app.js here): that is what ran, so a link to it is kept.
  // Without it `.previous` held no bundle and no runtime, and the start watchdog (hasPrevious) had nothing to go back
  // to: a build of main that never showed its window left the PC without Harbor. Rolled back, the same runtime with
  // VERSION back runs its own bundle again (launcher useEmbedded).
  const exe = join(dir, RUNTIME_FILE);
  if (!isFile(join(dir, BUNDLE_FILE)) && isFile(exe)) {
    try {
      linkSync(exe, join(prev, RUNTIME_FILE));
    } catch {
      // another volume or no links: as before, nothing to go back to
    }
  }
  if (runtime !== undefined && runtimeVersion !== undefined) {
    // Hub: a new pinned runtime, beside the bundle (`.previous` gets the one that ran, for the start watchdog).
    const rt = join(dir, `.staging-${RUNTIME_FILE}`);
    copyFileSync(runtime, rt);
    chmodSync(rt, 0o755);
    replace(rt, exe, prev);
    writeAtomic(join(dir, "RUNTIME"), runtimeVersion);
  }
  const staged = join(dir, ".staging-local.js");
  copyFileSync(bundle, staged);
  replace(staged, join(dir, BUNDLE_FILE), prev);
  remove(join(dir, SKIP));
  writeAtomic(join(dir, "VERSION"), version);
}

export class FollowMain {
  private st: FollowStatus;
  private readonly home: string;
  private readonly run: Runner;
  private toggleTimer: Timer | null = null;
  private pollTimer: Timer | null = null;
  private soonTimer: Timer | null = null;
  private beatTimer: Timer | null = null;
  private unwatch: (() => void) | null = null;
  private armed = false;
  private job: Promise<void> | null = null;
  private again = false;
  private exitHooked = false;
  private readonly commit: string | null;
  private readonly pid: number;
  private readonly remote: string | null;
  private news: AbortController | null = null;
  /** The public main the worker last told of, when, and when the worker heard the push. */
  private heard: { sha: string; at: number; pushedAt: number } | null = null;
  /** The first look has run (news before it waits for it: a start about to be rolled back builds nothing). */
  private looked = false;
  private armedAt = 0;
  private warmed = false;
  private nudgeTimer: Timer | null = null;
  /** The last `origin/main` this PC told the worker of. */
  private nudged: string | null = null;

  constructor(private readonly d: FollowDeps) {
    this.home = join(d.dataDir, DIR);
    this.run = d.run ?? defaultRunner;
    this.commit = d.commit === undefined ? GIT_COMMIT : d.commit;
    this.pid = d.pid ?? process.pid;
    this.remote = d.remote ?? null;
    this.st = readJson<FollowStatus>(join(this.home, "status.json")) ?? { state: "off", checkout: "", commit: "", subject: "", version: "", reason: "", at: 0 };
  }

  private get cfg(): UpdateConfig {
    return this.d.cfg;
  }

  /** The branch followed ("main" unless the deps say). */
  get branch(): string {
    return this.d.branch ?? "main";
  }

  status(): FollowStatus {
    return this.st;
  }

  /** Following: not turned off, and there's a main to follow (the public repository's, or a checkout's). */
  on(): boolean {
    return enabled(this.d.kv) && (this.remote !== null || this.checkout() !== null);
  }

  /** What `status` names as followed: the checkout, else the public repository. */
  private source(checkout: string | null): string {
    return checkout ?? (this.remote === null ? "" : this.remote.replace(/^https:\/\//, "").replace(/\.git$/, ""));
  }

  /** Usable here: an installed copy, not running a preview. */
  possible(): boolean {
    return this.cfg.dir !== null && !this.cfg.preview;
  }

  checkout(): string | null {
    // A checkout set by hand (kv) first, then the one this install was built from (Hub), then a project's.
    const set = this.d.kv.get(CHECKOUT_KEY)?.trim();
    if (set && exists(join(set, ".git"))) return set;
    return this.d.checkoutGuess?.() ?? findCheckout(this.d.kv, this.d.repos);
  }

  setOn(on: boolean): void {
    setEnabled(this.d.kv, on);
    this.sync();
  }

  private set(s: Partial<FollowStatus> & Pick<FollowStatus, "state">): void {
    this.st = { checkout: this.st.checkout, commit: "", subject: "", version: "", reason: "", ...(this.st.last ? { last: this.st.last } : {}), ...s, at: this.cfg.now() };
    try {
      ensureDir(this.home);
      writeAtomic(join(this.home, "status.json"), JSON.stringify(this.st));
    } catch {
      // the status file is for the CLI; the window asks this object
    }
    this.d.changed?.();
  }

  private memory(): Memory {
    const m = readJson<Partial<Memory>>(join(this.home, "state.json"));
    return {
      failed: m?.failed ?? null,
      crashed: Array.isArray(m?.crashed) ? m.crashed : [],
      pending: m?.pending ?? null,
      seenRollback: m?.seenRollback ?? 0,
      ...(typeof m?.buildMs === "number" ? { buildMs: m.buildMs } : {}),
      ...(typeof m?.prebuiltBad === "string" ? { prebuiltBad: m.prebuiltBad } : {}),
    };
  }

  private remember(change: (m: Memory) => void): void {
    const m = this.memory();
    change(m);
    m.crashed = m.crashed.slice(-50);
    ensureDir(this.home);
    writeAtomic(join(this.home, "state.json"), JSON.stringify(m));
  }

  start(): void {
    // Hub: off unless asked (run.ts: HUB_FOLLOW_MAIN=1, for a checkout of Hub's own, by hand).
    if (this.d.off === true) return;
    if (!this.possible() || this.toggleTimer !== null) return;
    this.toggleTimer = setInterval(() => this.sync(), TOGGLE_MS);
    this.toggleTimer.unref?.();
    this.sync();
    // Hub: the phone's app code follows what runs even with following turned off (a PC updated by hand, with
    // packaging/hub-install.sh, would otherwise keep serving the code of the last build follow-main made).
    if (!this.on()) void this.phoneOfRunning();
  }

  /**
   * Hub with following off: the running build's commit to `tipSeen` (phoneota.ts builds and serves the phone's code
   * when that commit changed it, else does nothing), taken from the checkout it was installed from into the clone.
   * Once per start; never throws.
   */
  async phoneOfRunning(): Promise<void> {
    if (this.d.tipSeen === undefined || this.commit === null || !this.possible()) return;
    try {
      const checkout = this.checkout();
      if (checkout === null && this.remote === null) return;
      await this.syncClone(checkout);
      let tip = await this.revParse(this.src, this.commit);
      if (tip === null && checkout !== null) {
        // A commit the checkout's `hub` doesn't have (yet): fetched by itself.
        await this.git(this.src, ["fetch", "--quiet", "--no-tags", checkout, this.commit], INSTALL_MS).catch(() => "");
        tip = await this.revParse(this.src, this.commit);
      }
      if (tip !== null) this.d.tipSeen(this.src, tip);
    } catch (e) {
      this.cfg.log(`follow-main: the phone's code of what runs: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** Harbor stops on purpose (a quit, a restart into an update): this run ended well. */
  stop(): void {
    if (this.toggleTimer !== null) clearInterval(this.toggleTimer);
    this.toggleTimer = null;
    if (this.armed && this.commit !== null) end(this.home, this.commit, this.pid, 0, this.cfg.now());
    this.disarm();
  }

  /** The status line: the state, and how long the last build took to go live. */
  line(): string {
    const t = this.on() && this.st.state === "idle" && this.st.last?.commit === this.commit ? ` ${timelineText(this.st.last)}` : "";
    return statusLine(this.st, this.on()) + t;
  }

  /** Follows the setting: turned on, starts watching; turned off, stops. */
  sync(): void {
    if (!this.possible()) return;
    if (this.on() && !this.armed) this.arm();
    else if (!this.on() && this.armed) {
      this.disarm();
      this.set({ state: "off" });
    }
  }

  private arm(): void {
    this.armed = true;
    this.armedAt = this.cfg.now();
    this.startHealth();
    this.afterStart();
    const checkout = this.checkout();
    if (checkout !== null) {
      const arming = ++this.arming;
      void this.commonDir(checkout).then((common) => {
        if (common === null || !this.armed || arming !== this.arming) return;
        this.unwatch = (this.d.watchRefs ?? watchMainRefs)(common, () => {
          this.nudgeSoon(checkout);
          this.soon();
        }, this.branch);
      });
    }
    this.pollTimer = setInterval(() => this.poke(), this.remote !== null ? (this.d.remotePollMs ?? REMOTE_POLL_MS) : POLL_MS);
    this.pollTimer.unref?.();
    this.soonTimer = setTimeout(() => this.poke(), FIRST_MS);
    this.soonTimer.unref?.();
    if (this.remote !== null && this.cfg.worker !== null) {
      const news = new AbortController();
      this.news = news;
      void this.newsLoop(news.signal);
    }
    if (this.st.state === "off") this.set({ state: "idle", checkout: this.source(checkout), commit: this.commit ?? "", version: current(this.cfg), reason: "" });
  }

  /**
   * The push news: a long poll on the account worker, answered with main's commit when it isn't `have`
   * (GitHub's webhook tells the worker of every push). Only a reason to look: what's built is what
   * the repository itself says main is.
   */
  private async newsLoop(signal: AbortSignal): Promise<void> {
    let fails = 0;
    while (!signal.aborted) {
      try {
        const url = `${this.cfg.worker}/v1/main/wait?have=${encodeURIComponent(this.heard?.sha ?? "")}`;
        const res = await this.cfg.fetch(url, { headers: { "user-agent": `harbor/${this.cfg.version}` }, signal: AbortSignal.any([signal, AbortSignal.timeout(NEWS_TIMEOUT_MS)]) });
        if (res.status === 204) {
          fails = 0;
          continue;
        }
        if (!res.ok) throw new Error(`main news: HTTP ${res.status}`);
        const body = (await res.json()) as { sha?: unknown; at?: unknown };
        fails = 0;
        const sha = typeof body.sha === "string" && /^[0-9a-f]{40}$/.test(body.sha) ? body.sha : null;
        if (sha === null || sha === this.heard?.sha) {
          await this.cfg.sleep(NEWS_BACKOFF_MS[0] as number, signal);
          continue;
        }
        const first = this.heard === null;
        this.heard = { sha, at: this.cfg.now(), pushedAt: typeof body.at === "number" ? body.at : 0 };
        // The first answer is only where main is: worth a look when it isn't what runs.
        if (first && sha === this.commit) continue;
        if (this.looked) void this.poke();
        else this.firstLookIn(this.armedAt + FIRST_NEWS_MS - this.cfg.now());
      } catch (e) {
        if (signal.aborted) return;
        if (e instanceof DOMException && e.name === "TimeoutError") continue;
        await this.cfg.sleep(NEWS_BACKOFF_MS[Math.min(fails++, NEWS_BACKOFF_MS.length - 1)] as number, signal);
      }
    }
  }

  private disarm(): void {
    this.armed = false;
    for (const t of [this.pollTimer, this.beatTimer]) if (t !== null) clearInterval(t);
    if (this.soonTimer !== null) clearTimeout(this.soonTimer);
    if (this.nudgeTimer !== null) clearTimeout(this.nudgeTimer);
    this.pollTimer = this.beatTimer = this.soonTimer = this.nudgeTimer = null;
    this.news?.abort();
    this.news = null;
    this.unwatch?.();
    this.unwatch = null;
  }

  /** Bumped by each arm: a watch asked by an earlier one that answers late isn't set up. */
  private arming = 0;

  private async commonDir(checkout: string): Promise<string | null> {
    try {
      const p = Bun.spawn(["git", "-C", checkout, "rev-parse", "--path-format=absolute", "--git-common-dir"], { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
      const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
      return code === 0 ? out.trim() : null;
    } catch {
      return null;
    }
  }

  /** A ref write in the checkout: if `origin/main` moved (a push from here), the worker hears it now. */
  private nudgeSoon(checkout: string): void {
    if (!this.armed || this.remote === null || this.cfg.worker === null || this.d.token === undefined) return;
    if (this.nudgeTimer !== null) clearTimeout(this.nudgeTimer);
    this.nudgeTimer = setTimeout(() => {
      this.nudgeTimer = null;
      void this.nudge(checkout);
    }, NUDGE_SOON_MS);
    this.nudgeTimer.unref?.();
  }

  /** Tells the worker main moved (it reads GitHub itself before anyone hears of it). */
  async nudge(checkout: string): Promise<boolean> {
    const token = this.d.token?.() ?? null;
    if (token === null || this.cfg.worker === null || this.remote === null) return false;
    const sha = await this.revParse(checkout, `refs/remotes/origin/${this.branch}`);
    if (sha === null || sha === this.nudged || sha === this.heard?.sha) return false;
    this.nudged = sha;
    try {
      const res = await this.cfg.fetch(`${this.cfg.worker}/v1/main`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "user-agent": `harbor/${this.cfg.version}` },
        body: JSON.stringify({ sha }),
        signal: AbortSignal.timeout(20_000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** Brings the first look forward (never later than it was). */
  private firstLookIn(ms: number): void {
    if (!this.armed || this.looked) return;
    if (this.soonTimer !== null) clearTimeout(this.soonTimer);
    this.soonTimer = setTimeout(() => this.poke(), Math.max(0, ms));
    this.soonTimer.unref?.();
  }

  /** Ref writes come in bursts (a merge, then a push's packed-refs): one look 3 s after the last. */
  soon(): void {
    if (!this.armed) return;
    if (this.soonTimer !== null) clearTimeout(this.soonTimer);
    this.soonTimer = setTimeout(() => this.poke(), SOON_MS);
    this.soonTimer.unref?.();
  }

  /** Looks now (or right after the look going on). */
  poke(): Promise<void> {
    if (!this.armed) return Promise.resolve();
    if (this.job !== null) {
      this.again = true;
      return this.job;
    }
    this.job = (async () => {
      do {
        this.again = false;
        try {
          await this.check();
          await this.warm();
        } catch (e) {
          this.set({ state: "failed", reason: e instanceof Error ? e.message : String(e) });
        }
      } while (this.again && this.armed);
    })().finally(() => {
      this.job = null;
    });
    return this.job;
  }

  // ---- health ----

  private startHealth(): void {
    const commit = this.commit;
    if (commit === null) return;
    const now = this.cfg.now();
    begin(this.home, commit, current(this.cfg), { pid: this.pid, boot: this.d.boot ?? bootId(), alive }, now);
    this.beatTimer = setInterval(() => beat(this.home, commit, this.pid, this.cfg.now()), BEAT_MS);
    this.beatTimer.unref?.();
    if (!this.exitHooked) {
      this.exitHooked = true;
      process.on("exit", (code) => {
        if (this.armed) end(this.home, commit, this.pid, code, this.cfg.now());
      });
    }
  }

  /** At start: what happened to the last build (live, rolled back, crashing), and what to do about it. */
  private afterStart(): void {
    const mem = this.memory();
    const running = current(this.cfg);
    const now = this.cfg.now();
    const rb = rolledBack(this.cfg);
    if (rb !== null && rb.at > mem.seenRollback && buildOf(rb.version) !== null) {
      const commit = mem.pending?.version === rb.version ? mem.pending.commit : (mem.crashed.find((c) => c.version === rb.version)?.commit ?? "");
      this.remember((m) => {
        m.seenRollback = rb.at;
        m.pending = null;
        if (commit !== "" && !m.crashed.some((c) => c.commit === commit)) m.crashed.push({ commit, version: rb.version, why: rb.why });
      });
      if (commit !== "") recordCrash(this.home, commit, rb.version, `its start failed: ${rb.why}`, now);
      this.set({ state: "failed", commit, version: rb.version, reason: `${rb.version} was rolled back: ${rb.why}` });
      return;
    }
    if (mem.pending !== null && this.commit !== null && mem.pending.commit === this.commit) {
      const last: Timeline = { ...mem.pending, liveAt: now };
      this.remember((m) => {
        m.pending = null;
      });
      this.st = { ...this.st, last };
      const push = last.pushedAt ? `${Math.round((now - last.pushedAt) / 1000)} s after its push, ` : "";
      this.cfg.log(`follow-main: ${last.version} running, ${push}${Math.round((now - last.committedAt) / 1000)} s after its commit (noticed ${Math.round((last.noticedAt - last.committedAt) / 1000)} s, built ${Math.round((last.builtAt - last.noticedAt) / 1000)} s, restarted ${Math.round((now - last.builtAt) / 1000)} s)`);
      this.set({ state: "idle", commit: this.commit, version: running, reason: "" });
    }
    // A build of main that keeps crashing soon after it starts goes back to what ran before it.
    if (this.commit !== null && buildOf(running) !== null) {
      const h = readHealth(this.home).commits[this.commit];
      if (earlyCrashes(h, now) >= CRASH_LIMIT && hasPrevious(this.cfg)) {
        const why = `it crashed ${earlyCrashes(h, now)} times within minutes of starting`;
        const commit = this.commit;
        this.remember((m) => {
          if (!m.crashed.some((c) => c.commit === commit)) m.crashed.push({ commit, version: running, why });
        });
        const r = rollback(this.cfg, why);
        this.remember((m) => {
          m.seenRollback = rolledBack(this.cfg)?.at ?? m.seenRollback;
        });
        this.cfg.log(`follow-main: ${running} ${why}: back to ${r.restored}`);
        this.set({ state: "failed", commit, version: running, reason: `${running} was rolled back: ${why}` });
      }
    }
  }

  // ---- git ----

  /** Git in Harbor's own clone: the PC's git config left out (no `insteadOf` sends it elsewhere), never a prompt. */
  private gitEnv(): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("GIT_")) env[k] = v;
    return { ...env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
  }

  private async git(cwd: string, args: string[], timeoutMs = GIT_MS): Promise<string> {
    const own = cwd === this.src || cwd === this.home;
    const r = await this.run(["git", "-C", cwd, ...args], { cwd, timeoutMs, ...(own ? { env: this.gitEnv() } : {}) });
    if (r.code !== 0) throw new Error(`git ${args[0]} failed${r.out ? `: ${r.out.split("\n").pop()}` : ""}`);
    return r.out;
  }

  private async gitOk(cwd: string, args: string[]): Promise<boolean> {
    return (await this.git(cwd, args).then(() => true, () => false));
  }

  private async revParse(cwd: string, ref: string): Promise<string | null> {
    const out = await this.git(cwd, ["rev-parse", "--verify", "-q", `${ref}^{commit}`]).catch(() => "");
    return /^[0-9a-f]{40}$/.test(out) ? out : null;
  }

  /** The public main's commit, asked of the repository (`git ls-remote`, a few hundred bytes); null when unreachable. */
  private async lsRemote(): Promise<string | null> {
    if (this.remote === null) return null;
    ensureDir(this.home);
    const out = await this.git(this.home, ["ls-remote", "--", this.remote, `refs/heads/${this.branch}`], LS_MS).catch((e: unknown) => {
      this.cfg.log(`follow-main: ${this.remote} not reached: ${e instanceof Error ? e.message : String(e)}`);
      return "";
    });
    const sha = out.split(/\s/)[0] ?? "";
    return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
  }

  /**
   * Which main a look builds: the public one, or the checkout's when that one is ahead of it (commits
   * not pushed yet) or the public one can't be reached.
   */
  private async pickTip(checkout: string | null): Promise<{ tip: string; from: "checkout" | "remote"; public: boolean } | null> {
    const local = checkout === null ? null : await this.tipOf(checkout);
    const remote = local !== null && this.heard?.sha === local ? local : await this.lsRemote();
    if (remote === null) return local === null ? null : { tip: local, from: "checkout", public: false };
    if (local === remote) return { tip: local, from: "checkout", public: true };
    if (local !== null && checkout !== null && (await this.revParse(checkout, remote)) !== null && (await this.ancestor(checkout, remote, local))) return { tip: local, from: "checkout", public: false };
    return { tip: remote, from: "remote", public: true };
  }

  private ancestor(cwd: string, a: string, b: string): Promise<boolean> {
    return this.gitOk(cwd, ["merge-base", "--is-ancestor", a, b]);
  }

  /** The newer of the checkout's main and origin/main; origin/main when they've gone apart. */
  async tipOf(checkout: string): Promise<string | null> {
    const local = await this.revParse(checkout, `refs/heads/${this.branch}`);
    const origin = await this.revParse(checkout, `refs/remotes/origin/${this.branch}`);
    if (local === null || origin === null) return local ?? origin;
    if (local === origin) return local;
    return (await this.ancestor(checkout, origin, local)) ? local : origin;
  }

  private get src(): string {
    return join(this.home, "src");
  }

  /**
   * Harbor's own clone, brought to the checkout's main refs and tags (`checkout`), or to the public main
   * (null: `refs/follow/remote-main`). Made from the checkout when there is one, else a partial clone of
   * the public repository.
   */
  private async syncClone(checkout: string | null): Promise<void> {
    if (!isFile(join(this.src, ".git", "HEAD"))) {
      remove(this.src);
      ensureDir(this.home);
      if (checkout !== null) await this.git(this.home, ["clone", "--quiet", "--no-checkout", checkout, this.src], INSTALL_MS);
      else if (this.remote !== null) await this.git(this.home, ["clone", "--quiet", "--no-checkout", "--filter=blob:none", "--single-branch", "--branch", this.branch, "--no-tags", "--", this.remote, this.src], INSTALL_MS);
      else throw new Error("no Hub checkout found");
    }
    if (checkout === null) return this.fetchRemote([`+refs/heads/${this.branch}:refs/follow/remote-main`]);
    const b = this.branch;
    await this.git(this.src, ["fetch", "--quiet", "--force", "--tags", checkout, `+refs/heads/${b}:refs/follow/main`, `+refs/remotes/origin/${b}:refs/follow/origin-main`], INSTALL_MS).catch(() =>
      // A checkout with only one of them (no local branch, or never fetched).
      this.git(this.src, ["fetch", "--quiet", "--force", "--tags", checkout, `+refs/remotes/origin/${b}:refs/follow/origin-main`], INSTALL_MS).catch(() =>
        this.git(this.src, ["fetch", "--quiet", "--force", "--tags", checkout, `+refs/heads/${b}:refs/follow/main`], INSTALL_MS),
      ),
    );
  }

  /** Fetches from the public repository: through `origin` in the partial clone (its filter goes along), else by address. */
  private async fetchRemote(refspecs: string[]): Promise<void> {
    if (this.remote === null) throw new Error("no repository to fetch from");
    const origin = (await this.git(this.src, ["config", "--get", "remote.origin.url"]).catch(() => "")) === this.remote;
    await this.git(this.src, ["fetch", "--quiet", "--force", "--no-tags", "--", origin ? "origin" : this.remote, ...refspecs], INSTALL_MS);
  }

  /** A release tag's commit: from the clone's tags, else fetched from the public repository (or the checkout's origin). */
  private async tagCommit(version: string): Promise<string | null> {
    const tag = `refs/tags/v${version}`;
    const have = await this.revParse(this.src, tag);
    if (have !== null) return have;
    if (this.remote !== null) {
      await this.fetchRemote([`+${tag}:${tag}`]).catch(() => undefined);
      return this.revParse(this.src, tag);
    }
    const checkout = this.checkout();
    if (checkout === null) return null;
    const url = await this.git(checkout, ["remote", "get-url", "origin"]).catch(() => "");
    if (url === "") return null;
    await this.git(this.src, ["fetch", "--quiet", "--no-tags", url, `+${tag}:${tag}`]).catch(() => "");
    return this.revParse(this.src, tag);
  }

  /** delivery.ts `keep`: a newer release whose commit the running build of main already has. */
  async keeps(version: string): Promise<boolean> {
    if (!this.possible() || !this.on() || this.commit === null || buildOf(current(this.cfg)) === null) return false;
    const checkout = this.checkout();
    if (!isFile(join(this.src, ".git", "HEAD"))) await this.syncClone(checkout);
    if (this.remote !== null && (await this.revParse(this.src, this.commit)) === null) await this.fetchRemote([`+refs/heads/${this.branch}:refs/follow/remote-main`]).catch(() => undefined);
    const tag = await this.tagCommit(version);
    if (tag === null) return false;
    const keep = await this.ancestor(this.src, tag, this.commit);
    if (keep) this.cfg.log(`follow-main: release ${version} is already in ${current(this.cfg)}: keeping it`);
    return keep;
  }

  // ---- the look ----

  async check(): Promise<void> {
    if (this.d.off === true) return;
    if (!this.on() || !this.possible()) return;
    this.looked = true;
    const checkout = this.checkout();
    const startedAt = this.cfg.now();
    const pick = await this.pickTip(checkout);
    if (pick === null) return this.set({ state: "failed", checkout: this.source(checkout), reason: checkout === null ? `${this.source(null)} can't be reached` : `no main branch in ${checkout}` });
    const from = pick.from === "checkout" ? checkout : null;
    this.st.checkout = this.source(from);
    const tip = pick.tip;
    const news = this.heard !== null && this.heard.sha === tip && startedAt - this.heard.at < 60_000 ? this.heard : null;
    const noticedAt = news?.at ?? startedAt;
    const short = tip.slice(0, 7);
    const running = current(this.cfg);
    if (tip === this.commit) {
      // Hub: the phone's app is built from what runs too (its first build, or one that failed before).
      if (this.d.tipSeen !== undefined) {
        await this.syncClone(from);
        this.d.tipSeen(this.src, tip);
      }
      return this.set({ state: "idle", commit: tip, version: running, reason: "" });
    }
    const mem = this.memory();
    if (mem.failed?.commit === tip) return this.set({ state: "failed", commit: tip, reason: mem.failed.why });
    const crashed = mem.crashed.find((c) => c.commit === tip);
    if (crashed) return this.set({ state: "failed", commit: tip, version: crashed.version, reason: `${crashed.version} was rolled back: ${crashed.why}; waiting for main to move` });
    if (this.d.busy() || onDisk(this.cfg) !== null) return this.waitThen(tip, "a release is being installed");

    await this.syncClone(from);
    if (from === null) {
      // What the repository says main is now (it may have moved since ls-remote).
      const fetched = await this.revParse(this.src, "refs/follow/remote-main");
      if (fetched === null) return this.set({ state: "failed", commit: tip, reason: `main didn't come from ${this.source(null)}` });
      if (fetched !== tip) {
        // It moved since ls-remote: look again from the top with the newer one.
        this.again = true;
        return;
      }
    }
    // Hub: the phone's app follows the same tip (phoneota.ts builds it only when a commit changed it).
    this.d.tipSeen?.(this.src, tip);
    const subject = await this.git(this.src, ["log", "-1", "--format=%s", tip]).catch(() => "");
    const committedAt = Number(await this.git(this.src, ["log", "-1", "--format=%ct", tip]).catch(() => "0")) * 1000;
    const pkgText = await this.git(this.src, ["show", `${tip}:ts/package.json`]).catch(() => "");
    const pkgVersion = (JSON.parse(pkgText || "{}") as { version?: string }).version ?? "";
    if (parse(pkgVersion) === null) return this.set({ state: "failed", commit: tip, subject, reason: "main's ts/package.json has no version" });
    const version = localVersion(pkgVersion, tip);

    if (buildOf(running) === null && newer(running, pkgVersion)) return this.set({ state: "idle", commit: tip, subject, version: running, reason: `release ${running} is newer than main (${pkgVersion})` });
    const mine = this.commit !== null && (await this.revParse(this.src, this.commit)) !== null ? this.commit : null;
    if (mine !== null && (await this.ancestor(this.src, tip, mine))) return this.set({ state: "idle", commit: tip, subject, version: running, reason: `${running} already has main (${short})` });
    // The public main only forward from what runs: never a rewritten history (a force-push), never older.
    if (from === null && (mine === null || !(await this.ancestor(this.src, mine, tip)))) {
      return this.set({ state: "skipped", commit: tip, subject, version, reason: `${short} doesn't descend from what runs (${(this.commit ?? "no commit").slice(0, 7)}): releases only until main does` });
    }
    if (mine !== null) {
      const changed = (await this.git(this.src, ["diff", "--name-only", mine, tip])).split("\n").filter(Boolean);
      if (!changed.some(shipsInApp)) return this.set({ state: "idle", commit: tip, subject, version: running, reason: `main (${short}) changed nothing the app is built from` });
    }

    // Bundle only: the runtime this PC has must run it.
    const rt = runtimeOnDisk(this.cfg);
    if (this.d.hubRuntime === true) {
      const script = await this.git(this.src, ["show", `${tip}:packaging/hub-install.sh`]).catch(() => "");
      const pinned = hubPinnedRuntime(script);
      if (pinned === null) return this.set({ state: "failed", commit: tip, subject, version, reason: `${short} pins no runtime in packaging/hub-install.sh` });
      if (pinned !== rt) return this.installWhole({ tip, version, subject, committedAt, noticedAt, news, pinned });
      const got = await this.obtain({ commit: tip, version, minRuntime: rt, subject, isPublic: false, pushedAt: news?.pushedAt ?? 0 });
      return this.finish(got, { tip, version, subject, committedAt, noticedAt, news });
    }
    const base = await this.tagCommit(rt);
    if (base === null) return this.set({ state: "skipped", commit: tip, subject, version, reason: `can't tell whether ${short} needs a new runtime: no tag v${rt} to compare with` });
    const sinceRuntime = (await this.git(this.src, ["diff", "--name-only", base, tip])).split("\n").filter(Boolean);
    const before = await this.git(this.src, ["show", `${base}:ts/package.json`]).catch(() => null);
    const l = lane({ changed: sinceRuntime, packageJson: { before, after: pkgText } });
    if (l.lane === "runtime") return this.set({ state: "skipped", commit: tip, subject, version, reason: `${short} needs a new runtime (${l.reasons.slice(0, 3).join("; ")}${l.reasons.length > 3 ? "; …" : ""}): it comes with the next release` });

    // The bundle asks for no more than the runtime that will run it: the older of RUNTIME and this one.
    const minRuntime = newer(rt, this.cfg.runtime) && parse(this.cfg.runtime) !== null ? this.cfg.runtime : rt;
    const got = await this.obtain({ commit: tip, version, minRuntime, subject, isPublic: pick.public, pushedAt: news?.pushedAt ?? 0 });
    return this.finish(got, { tip, version, subject, committedAt, noticedAt, news });
  }

  /** Installs what a look got (a bundle), unless something else is installing or following stopped. */
  private finish(got: { bundle: string; via: "github" | "here" } | null, o: { tip: string; version: string; subject: string; committedAt: number; noticedAt: number; news: { pushedAt: number } | null }): void {
    const { tip, version, subject, committedAt, noticedAt, news } = o;
    if (got === null) return;
    if (this.d.busy() || onDisk(this.cfg) !== null) return this.waitThen(tip, "a release is being installed");
    if (!this.on() || !this.armed) return;
    installLocal(this.cfg, got.bundle, version);
    this.remember((m) => {
      m.pending = { commit: tip, version, committedAt, noticedAt, builtAt: this.cfg.now(), ...(news?.pushedAt ? { pushedAt: news.pushedAt } : {}), ...(got.via === "github" ? { via: "github" as const } : {}) };
    });
    this.cfg.log(`follow-main: ${version} installed (${got.via === "github" ? "built by GitHub" : "built here"}), restarting into it`);
    this.set({ state: "swapping", commit: tip, subject, version, reason: "" });
  }

  /**
   * Hub, a commit that pins another runtime: the whole build (hub-install.sh --stage: the pinned runtime, checked
   * by its sha256, and the bundle) goes in, the runtime and the bundle that ran kept in `.previous`.
   */
  private async installWhole(o: { tip: string; version: string; subject: string; committedAt: number; noticedAt: number; news: { pushedAt: number } | null; pinned: string }): Promise<void> {
    const { tip, version, subject, committedAt, noticedAt, news } = o;
    if (this.d.runtimeInstall === undefined) return this.set({ state: "skipped", commit: tip, subject, version, reason: `${tip.slice(0, 7)} needs runtime ${o.pinned}` });
    const log = join(this.home, "build.log");
    writeAtomic(log, `follow-main: building ${version} whole, for runtime ${o.pinned} (${subject})\n`);
    this.set({ state: "building", commit: tip, subject, version, reason: `runtime ${o.pinned}` });
    await this.git(this.src, ["checkout", "--quiet", "--force", "--detach", tip]);
    await this.git(this.src, ["clean", "-fdq", "-e", "ts/node_modules"]);
    const staged = await this.d.runtimeInstall(this.src, tip, version, log).catch((e: unknown) => {
      appendFileSync(log, `${e instanceof Error ? e.message : String(e)}\n`);
      return null;
    });
    if (staged === null) {
      this.remember((m) => {
        m.failed = { commit: tip, why: `the build for runtime ${o.pinned} failed` };
      });
      return this.set({ state: "failed", commit: tip, subject, version, reason: `the build for runtime ${o.pinned} failed (${log})` });
    }
    if (this.d.busy() || onDisk(this.cfg) !== null) return this.waitThen(tip, "a release is being installed");
    if (!this.on() || !this.armed) return;
    installLocal(this.cfg, join(staged, BUNDLE_FILE), version, join(staged, RUNTIME_FILE), o.pinned);
    this.remember((m) => {
      m.pending = { commit: tip, version, committedAt, noticedAt, builtAt: this.cfg.now(), ...(news?.pushedAt ? { pushedAt: news.pushedAt } : {}) };
    });
    this.cfg.log(`follow-main: ${version} installed with runtime ${o.pinned}, restarting into it`);
    this.set({ state: "swapping", commit: tip, subject, version, reason: "" });
  }

  /**
   * Once per start, when the clone has no node_modules for what runs (a PC that never built main, or a
   * lockfile that came with GitHub's build): the clone and `bun install` now, at idle priority, so the next
   * push builds in seconds rather than downloading (or waiting for GitHub's build).
   */
  private async warm(): Promise<void> {
    if (this.warmed || !this.armed || !this.on() || this.d.busy()) return;
    // Installed already, for what runs: nothing to do. Installed for an older lockfile (a build of main taken
    // from GitHub brought a new one), or before installed.json: installed again, so the next build here is quick.
    if (exists(join(this.src, "ts", "node_modules"))) {
      const at = this.commit !== null && isFile(join(this.src, ".git", "HEAD")) ? await this.revParse(this.src, this.commit) : null;
      if (at === null || (await this.installed(at))) {
        this.warmed = true;
        return;
      }
    }
    if (this.st.state !== "idle" && this.st.state !== "skipped") return;
    this.warmed = true;
    const checkout = this.checkout();
    try {
      await this.syncClone(checkout);
      const at = (this.commit !== null ? await this.revParse(this.src, this.commit) : null) ?? (await this.revParse(this.src, checkout === null ? "refs/follow/remote-main" : "refs/follow/main"));
      if (at === null) return;
      await this.git(this.src, ["checkout", "--quiet", "--force", "--detach", at]);
      const { exe, env } = this.bunCmd();
      const log = join(this.home, "build.log");
      writeAtomic(log, `follow-main: getting ready (bun install at ${at.slice(0, 7)})\n`);
      const key = await this.installKey(at);
      remove(this.stampFile);
      const r = await this.run([exe, "install", "--frozen-lockfile"], { cwd: join(this.src, "ts"), env, timeoutMs: INSTALL_MS, log, nice: true });
      if (r.code === 0 && key !== "") writeAtomic(this.stampFile, JSON.stringify({ key }));
    } catch (e) {
      this.cfg.log(`follow-main: getting ready failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // ---- the lockfile shortcut ----

  /** What the clone's node_modules was last installed for (`installKeyOf`). */
  private get stampFile(): string {
    return join(this.home, "installed.json");
  }

  /** `installKeyOf` at `commit` (from the clone's trees: no blob is fetched); "" when it can't be told. */
  private async installKey(commit: string): Promise<string> {
    const out = await this.git(this.src, ["ls-tree", "-r", commit, "--", "ts/bun.lock", "ts/package.json", "ts/packages"]).catch(() => "");
    return installKeyOf(out, runtimeOnDisk(this.cfg));
  }

  /** The clone's node_modules is installed for `commit`'s lockfile and package.json files: `bun install` would change nothing. */
  private async installed(commit: string): Promise<boolean> {
    if (!exists(join(this.src, "ts", "node_modules"))) return false;
    const key = await this.installKey(commit);
    return key !== "" && readJson<{ key?: string }>(this.stampFile)?.key === key;
  }

  // ---- GitHub's build (main.yml) ----

  /** The first time this run wanted each commit: the wait for GitHub's build counts from the push, else from then. */
  private wanted: { commit: string; at: number } | null = null;

  /**
   * The bundle for `commit`: GitHub's build when it's there (or worth waiting for), else built here.
   * Null: nothing to install now (the failure is said and remembered, or main moved while waiting).
   */
  private async obtain(o: { commit: string; version: string; minRuntime: string; subject: string; isPublic: boolean; pushedAt: number }): Promise<{ bundle: string; via: "github" | "here" } | null> {
    const { commit, version, subject } = o;
    if (this.d.prebuilt === true && this.remote !== null && o.isPublic && this.memory().prebuiltBad !== commit) {
      const now = this.cfg.now();
      if (this.wanted?.commit !== commit) this.wanted = { commit, at: now };
      const since = o.pushedAt > 0 && o.pushedAt > now - 3_600_000 && o.pushedAt <= now ? Math.min(o.pushedAt, this.wanted.at) : this.wanted.at;
      let decided = false;
      for (;;) {
        const got = await this.fetchPrebuilt(commit, version, o.minRuntime, subject);
        if (got !== "absent" && got !== "bad") return { bundle: got, via: "github" };
        if (got === "bad") break;
        if (!decided) {
          decided = true;
          // Packages installed for this lockfile on a quick PC: building here (seconds) beats waiting for GitHub (a minute).
          if (!(await this.slowHere(commit))) break;
        }
        const left = since + PREBUILT_WAIT_MS - this.cfg.now();
        if (left <= 0) {
          this.cfg.log(`follow-main: GitHub's build of ${version} isn't there ${Math.round((this.cfg.now() - since) / 1000)} s after the push: building it here`);
          break;
        }
        if (this.st.state !== "fetching" || this.st.commit !== commit) this.set({ state: "fetching", commit, subject, version, reason: "waiting for GitHub's build" });
        await this.cfg.sleep(Math.min(PREBUILT_POLL_MS, left), this.news?.signal);
        // Main moved (or the look was asked again): the next look starts from the top, the wait's start kept.
        if (this.again || !this.armed || !this.on()) return null;
      }
    }
    const bundle = await this.build(commit, version, o.minRuntime, subject);
    return bundle === null ? null : { bundle, via: "here" };
  }

  /** Building `commit` here would be slow: its packages aren't installed, or the last build here was slow. */
  private async slowHere(commit: string): Promise<boolean> {
    if (!(await this.installed(commit))) return true;
    return (this.memory().buildMs ?? 0) > SLOW_BUILD_MS;
  }

  /**
   * main.yml's build of `commit`, downloaded, its signature (the release key) and trusted comment checked,
   * then loaded in this PC's runtime: the bundle's path; "absent" while GitHub has none (or can't be
   * reached); "bad" when it's there but not taken (remembered: this commit is built here).
   */
  private async fetchPrebuilt(commit: string, version: string, minRuntime: string, subject: string): Promise<string | "absent" | "bad"> {
    const url = `${this.cfg.github}/${this.cfg.repo}/releases/download/${MAIN_BUILD_TAG}/${prebuiltName(commit)}`;
    const get = (u: string): Promise<Response> => this.cfg.fetch(u, { headers: { "user-agent": `harbor/${this.cfg.version}` }, signal: AbortSignal.timeout(PREBUILT_MS) });
    let sig: string;
    try {
      const res = await get(`${url}.minisig`);
      if (!res.ok) return "absent";
      sig = await res.text();
    } catch {
      return "absent";
    }
    const bad = (why: string): "bad" => {
      this.remember((m) => {
        m.prebuiltBad = commit;
      });
      this.cfg.log(`follow-main: GitHub's build of ${version} not taken: ${why}; building it here`);
      return "bad";
    };
    this.set({ state: "fetching", commit, subject, version, reason: "" });
    const file = join(fresh(join(this.home, "prebuilt")), BUNDLE_FILE);
    try {
      const res = await get(url);
      if (!res.ok) return "absent";
      await Bun.write(file, res);
    } catch {
      return "absent";
    }
    let tc: string;
    try {
      tc = (await verifyFileSignature(await publicKey(this.cfg), file, `${sig.trimEnd()}\n`)).trustedComment;
    } catch (e) {
      return bad(`its signature: ${e instanceof Error ? e.message : String(e)}`);
    }
    const said = parsePrebuiltComment(tc);
    if (said === null || said.commit !== commit) return bad(`signed for something else (${tc})`);
    if (said.version !== version) return bad(`it says ${said.version}, not ${version}`);
    if (parse(said.minRuntime) === null || newer(said.minRuntime, minRuntime)) return bad(`it needs runtime ${said.minRuntime}, this PC has ${minRuntime}`);
    this.set({ state: "checking", commit, subject, version, reason: "smoke-bundle" });
    try {
      await smokeBundle(join(this.cfg.dir ?? "", RUNTIME_FILE), file, version);
    } catch (e) {
      return bad(e instanceof Error ? e.message : String(e));
    }
    // main.yml ran tsc before it built.
    recordChecks(this.home, commit, version, { tsc: true, smoke: true }, this.cfg.now());
    return file;
  }

  private waitThen(commit: string, why: string): void {
    this.set({ state: "waiting", commit, reason: why });
    const t = setTimeout(() => this.poke(), WAIT_MS);
    t.unref?.();
  }

  private bunCmd(): { exe: string; env: Record<string, string> } {
    const dir = this.cfg.dir;
    const rt = dir === null ? "" : join(dir, RUNTIME_FILE);
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("HARBOR_")) env[k] = v;
    Object.assign(env, this.d.buildEnv?.() ?? {});
    if (rt !== "" && isFile(rt)) return { exe: rt, env: { ...env, BUN_BE_BUN: "1" } };
    return { exe: process.execPath, env };
  }

  /** Builds and checks `commit` in the clone: the bundle's path, or null (the failure is remembered). */
  private async build(commit: string, version: string, minRuntime: string, subject: string): Promise<string | null> {
    const log = join(this.home, "build.log");
    const out = join(this.home, "out");
    fresh(out);
    writeAtomic(log, `follow-main: building ${version} (${subject})\n`);
    const ts = join(this.src, "ts");
    const { exe, env } = this.bunCmd();
    const fail = (why: string, checks?: { tsc: boolean; smoke: boolean }): null => {
      this.remember((m) => {
        m.failed = { commit, why };
      });
      if (checks) recordChecks(this.home, commit, version, checks, this.cfg.now());
      this.cfg.log(`follow-main: ${version} not taken: ${why} (${log})`);
      this.set({ state: "failed", commit, subject, version, reason: why });
      return null;
    };
    this.set({ state: "building", commit, subject, version, reason: "" });
    const t0 = this.cfg.now();
    const mark = (what: string): void => {
      try {
        appendFileSync(log, `follow-main: [${((this.cfg.now() - t0) / 1000).toFixed(1)} s] ${what}\n`);
      } catch {
        // the log is for people
      }
    };
    await this.git(this.src, ["checkout", "--quiet", "--force", "--detach", commit]);
    await this.git(this.src, ["clean", "-fdq"]);
    mark("checked out");
    const step = async (cmd: string[], timeoutMs: number) => {
      mark(cmd[0] === "install" ? "bun install" : cmd[0]?.includes("tsc") ? "tsc" : (cmd[0] ?? ""));
      return this.run([exe, ...cmd], { cwd: ts, env, timeoutMs, log, nice: true });
    };
    // The lockfile shortcut: node_modules already installed for this lockfile and these package.json files.
    const key = await this.installKey(commit);
    let skipped = key !== "" && (await this.installed(commit));
    const install = async (): Promise<boolean> => {
      remove(this.stampFile);
      if ((await step(["install", "--frozen-lockfile"], INSTALL_MS)).code !== 0) return false;
      if (key !== "") writeAtomic(this.stampFile, JSON.stringify({ key }));
      return true;
    };
    if (skipped) mark("bun install skipped: node_modules is installed for this lockfile");
    else if (!(await install())) return fail("bun install failed");
    // How long tsc, the build and the smoke take here (a first install is slow anywhere): a slow PC waits for GitHub.
    const t1 = this.cfg.now();
    // A step that fails after the install was skipped runs once more after one (node_modules may have been touched).
    const twice = async (cmd: string[], timeoutMs: number, ok: () => boolean = () => true): Promise<boolean> => {
      if ((await step(cmd, timeoutMs)).code === 0 && ok()) return true;
      if (!skipped) return false;
      skipped = false;
      mark("again, after a bun install");
      return (await install()) && (await step(cmd, timeoutMs)).code === 0 && ok();
    };
    this.set({ state: "checking", commit, subject, version, reason: "tsc" });
    // tsc's own entry, run by this Bun: `bun run check` reaches it through `node`, which may be anything (a mise shim).
    if (!(await twice(["node_modules/typescript/bin/tsc", "--noEmit"], TSC_MS))) return fail("tsc found errors", { tsc: false, smoke: false });
    this.set({ state: "building", commit, subject, version, reason: "" });
    const bundle = join(out, BUNDLE_FILE);
    if (!(await twice(["scripts/build.ts", "app", bundle, "--version", version, "--min-runtime", minRuntime, "--sha", commit], BUILD_MS, () => isFile(bundle)))) return fail("the build failed");
    mark("smoke-bundle");
    this.set({ state: "checking", commit, subject, version, reason: "smoke-bundle" });
    try {
      await smokeBundle(join(this.cfg.dir ?? "", RUNTIME_FILE), bundle, version);
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e), { tsc: true, smoke: false });
    }
    recordChecks(this.home, commit, version, { tsc: true, smoke: true }, this.cfg.now());
    mark("built");
    const took = this.cfg.now() - t1;
    this.remember((m) => {
      if (m.failed?.commit === commit) m.failed = null;
      m.buildMs = took;
    });
    return bundle;
  }
}

/** One line for `harbor follow-main status`. */
export function statusLine(s: FollowStatus, on: boolean): string {
  if (!on) return "Off: this PC takes Hub's releases only.";
  const short = s.commit.slice(0, 7);
  const v = s.version !== "" ? s.version : short;
  switch (s.state) {
    case "off":
    case "idle":
      return s.reason !== "" ? `Following: ${s.reason}.` : `Following: running ${v}.`;
    case "building":
      return `Building ${v}…`;
    case "checking":
      return `Checking ${v}${s.reason ? ` (${s.reason})` : ""}…`;
    case "fetching":
      return s.reason !== "" ? `Getting ${v} from GitHub: ${s.reason}…` : `Getting ${v} from GitHub…`;
    case "waiting":
      return `Built ${short}, waiting: ${s.reason}.`;
    case "swapping":
      return `Restarting into ${v}…`;
    case "skipped":
      return `Skipped ${short}: ${s.reason}.`;
    case "failed":
      return `Failed${short ? ` at ${short}` : ""}: ${s.reason}.`;
  }
}

export function timelineText(t: Timeline | undefined): string {
  if (t === undefined) return "";
  const s = (ms: number) => `${Math.max(0, Math.round(ms / 1000))} s`;
  const built = t.via === "github" ? "got GitHub's build" : "built";
  if (t.pushedAt) return `${t.version} ran ${s(t.liveAt - t.pushedAt)} after its push (heard ${s(t.noticedAt - t.pushedAt)}, ${built} ${s(t.builtAt - t.noticedAt)}, restarted ${s(t.liveAt - t.builtAt)}).`;
  return `${t.version} ran ${s(t.liveAt - t.committedAt)} after its commit (noticed ${s(t.noticedAt - t.committedAt)}, ${built} ${s(t.builtAt - t.noticedAt)}, restarted ${s(t.liveAt - t.builtAt)}).`;
}
