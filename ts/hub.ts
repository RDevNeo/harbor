import { SecretTools } from "./secrettools.ts";
import * as teamui from "./packages/ui/src/logic/teamui.ts";
import { provupdate } from "./packages/agents/src/index.ts";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { phoneRoutes } from "./phoneroutes.ts";
import { RunOn } from "./runon.ts";
import { Failover } from "./failover.ts";
import { type ProjectPlace, ProjectClones } from "./projectclones.ts";
import { ProjectsApi } from "./projectsapi.ts";
import { Connections } from "./connections.ts";
import { onEnviosChange, personsService, spokEnvios } from "./tabs/persons/engine.ts";
import type { EnviosHost } from "./packages/ui/src/logic/settings-spokenvios.ts";
import { SECTIONS, SECTION_LABEL } from "./packages/persons/src/model/accounts.ts";
import { ProjectIcons } from "./projecticons.ts";
import { placeOlderStarts, STARTS_PLACED, WorkspaceMoves } from "./workspacemoves.ts";
import { resolveUpload } from "./packages/net/src/hub.ts";
import { Worktrees } from "./worktrees.ts";
import { CheckoutTools } from "./checkouttools.ts";
import { WorktreeCleaner } from "./worktreeclean.ts";
import { FolderTracker } from "./foldertrack.ts";
import { statusBars, waitJson } from "./statusbars.ts";
import { type Account, agent, chatpr, commits, memory, noderuntime, openchat, Engine, type EngineHost, oauth, providers, recap, worktree } from "./packages/agents/src/index.ts";
import { clipboard, devicespeech, dictate, dictwords, favicon, files, images, media, parakeet, voice } from "./packages/media/src/index.ts";
import { apps, computer, Funnel, hookcert, machines, mcp, whatsapp } from "./packages/mcp/src/index.ts";
import { appAct, appCards, realApi as realAppsApi, realView as realAppsView, signedView } from "./packages/ui/src/logic/apps-cards.ts";
import {
  AccountService,
  type ChatCloud,
  Vault,
  fakePeers,
  RamMeter,
  deviceSshArgs,
  type DeviceSendEnv,
  gatherVersions,
  isPhoneDevice,
  newHost,
  type PairedDevice,
  pairedDevices,
  aboutOwner,
  acceptMemory,
  receiveDelivery,
  Api,
  catalogOf,
  dest,
  discoverStart,
  err,
  hostPort,
  hostname,
  addFolder,
  directoryMates,
  foldProjects,
  takesMainFrom,
  directoryPcOwner,
  directoryPcWorkspaces,
  guestLevel,
  hideAsks,
  guestSignedIn,
  localCall,
  movesOut,
  ownersCall,
  ownersOnly,
  personWorkspace,
  relayTab,
  TabRelay,
  tabRelayed,
  senderLevel,
  scopeHas,
  scopeHasDevice,
  isFound,
  hostLabel,
  osLabel,
  remoteDir,
  shellFamily,
  deviceNote,
  deviceProfile,
  profileSetup,
  http,
  Hub,
  placeOf,
  relocateBlocker,
  relocateWhy,
  deviceWhy,
  githubOf,
  ownerConfirmed,
  ownerOf,
  type OwnerSources,
  profileCheck,
  ProfileScheduler,
  detectProfiles,
  GITHUB_KEY,
  meshPcs,
  OWNER_KEY,
  type Pc,
  type Peer,
  profileInputs,
  versionsInput,
  profileCheckJson,
  profileFullName,
  profileNodeEnv,
  type PeerDevice,
  type RemoteHost,
  Remotes,
  systemRunner,
  lanAddrs,
  lanPortmapNet,
  loadOrCreate,
  loadTokens,
  overlays,
  Mesh,
  MovePc,
  ProjectMove,
  ProjectReceiver,
  iconFile,
  manifestOf,
  movedProject,
  scanFolder,
  noteJson,
  Notes,
  Notifier,
  loadRemote,
  ok,
  parseIp,
  PhoneRoutes,
  Portmap,
  readMe,
  relayServe,
  saveTokens,
  setHello,
  socketAddr,
  StoreReplica,
  tailnetIp,
  type CatalogAccount,
  type Call,
  type Dest,
  type Json,
  type MeshApp,
  type MovePcAccount,
  accountsByPc,
  helloAccounts,
  photoBook,
  type PhotoBook,
  type LocalAccount,
  meshAccountJson,
  type Person,
  type SharedAccount,
  sharedAccounts,
  sharedWith,
  kindLabel,
  type Reply,
  preview,
  outgoingCtx,
  knowDevices,
  chatLink as chatLinkOf,
  fakeAccount,
  fakePeerDevices,
  newPeer,
  Syncing,
  HUB_NO_ACCOUNT,
  hubPhoneAuth,
  HubPairing,
  pairAddrs,
  pairLink,
  type FileFacts,
} from "./packages/net/src/index.ts";
import { WindowMesh } from "./windowmesh.ts";
import { TAB_ENGINES } from "./tabs/index.ts";
import type { TabChats } from "./tabs/api.ts";
import { DeviceMemory, sshOutput } from "./devicemem.ts";
import { GUEST_NOTICE, MeshTurns } from "./meshturns.ts";
import { type Chat, dataDir, home, pins, repoDir, secrets, settingsync, stateDir, Store, wssettings } from "./packages/store/src/index.ts";
import { apk as updateApk, defaultConfig as updateConfig, notices, phoneOta, type Updater } from "./packages/update/src/index.ts";
import { type Services, startServices } from "./services.ts";
import { fileSource, secretSource, SingleHost } from "./accountvault.ts";
import { chatCloud, cloudLog } from "./cloudsync.ts";
import { carrySource, ContinueHere } from "./continuehere.ts";
import { desktop } from "./packages/os/src/index.ts";

export type HubHost = Pick<EngineHost, "changed" | "isForeign" | "copyTurn" | "hostname" | "chatLink" | "offline" | "turnEnded" | "quietUnread" | "moving" | "hold" | "prepare" | "hookBase" | "missingFolder" | "holdForClone" | "remoteSpec" | "turnContext" | "adopt" | "limitOf" | "limit" | "limitFrom" | "limitSettled" | "limitFree" | "limitAccess" | "accounts" | "rediscover" | "computer" | "syncing" | "afterSync" | "tool" | "makeWorktree">;

export interface HubOptions {
  /** What peers and phones compare (advertised: older ones read only the first three numbers). */
  version: string;
  /** The version actually running (e.g. "0.167.1+abc1234"); peers show it as the `build` of its update info. */
  build?: string;
  env?: Record<string, string | undefined>;
  updater?: Updater;
  store?: Store;
  /** The window's Engine, made with the hub's host and notes (the phones' notifications). */
  engine?: (host: HubHost, notes: Notes, voice: dictate.Mesh) => Engine;
  /** The first port the webhook listener tries (false: none); a test hub keeps off the real one's. */
  hookPort?: number | false;
  /** Live previews between PCs (update's preview.ts, run by the process that can restart into one). */
  preview?: HubPreview;
  /** Keeps a linked WhatsApp's host running and posts its notices: the real app only, a test hub would take the user's. */
  whatsappKeep?: boolean;
}

export interface HubPreview {
  /** Why this PC won't take `offer` from a PC with or without full access here; null: it will. */
  refuses(fullAccess: boolean, offer: preview.PreviewOffer): string | null;
  /** Fetches the offer from `from`, then restarts into it. */
  take(from: Dest, name: string, offer: preview.PreviewOffer): void;
  /** A file of this PC's own offer. */
  file(kind: string, id: string): string | null;
}

/** HARBOR_OFFLINE=1 (ts/run.sh, on a copy of someone's data): no mesh, relay, account, discovery or listening, and
 *  the Engine acts only on what the person sends. */
/** The sizes of chats' files and pictures, for the phone's cards (a picture's is read from its head once). */
function fileFacts(): FileFacts {
  const dims = new Map<string, [number, number]>();
  return {
    size: (path) => {
      try {
        const s = statSync(path);
        return s.isFile() ? s.size : null;
      } catch {
        return null;
      }
    },
    dims: (path) => {
      const hit = dims.get(path);
      if (hit) return hit;
      const got = images.sizeAhead(path);
      if (got) {
        if (dims.size >= 4096) dims.clear();
        dims.set(path, got);
      }
      return got;
    },
  };
}

export function isOffline(env: Record<string, string | undefined> = process.env): boolean {
  return env.HARBOR_OFFLINE === "1";
}

/**
 * Hub is its own world, never a Harbor PC: its account service is Hub's own (account.ts HUB_ACCOUNTS_URL, hub-accounts:
 * same Google sign-ins and workspaces as Harbor, but its own directory, tokens, cloud and vault), so its mesh, cloud and
 * phones are Hub's only. STANDALONE (no service configured): no sign-in, cloud, mesh, relay or discovery. Phones may
 * also pair with the PC directly (packages/net/src/hubpair.ts, `hub pair`). No router port mapping either way
 * (HUB_PORTMAP=1 turns it on); agents reach other PCs through hub-machines.
 */
export const STANDALONE = HUB_NO_ACCOUNT;

/** Keys of Harbor's world a copied database carries, dropped once at Hub's first start (kv `hub_forked`). */
export const HARBOR_WORLD_KEYS = ["api_tokens", "api_revoked", "phones_seen", "mesh_peers", "mesh_remembered", "account_settings_rev",
  // Harbor's account as this PC knew it: its directory lists Harbor's PCs, which Hub's mesh must never try.
  "account", "account_dir", "account_sync", "account_sync_backup", "account_ws"];

/** Once: what made this database part of Harbor's world (its phones' handles, remembered peers) goes. */
export function forkFromHarbor(store: { get(k: string): string | null; set(k: string, v: string): void }, del: (k: string) => void): string[] {
  if (store.get("hub_forked") === "1") return [];
  // Only a database that was a Harbor PC's (signed in to Harbor's account): a new Hub's own has nothing to drop.
  if (store.get("account") === null && store.get("account_dir") === null) return [];
  const gone = HARBOR_WORLD_KEYS.filter((k) => store.get(k) !== null);
  for (const k of gone) del(k);
  store.set("hub_forked", "1");
  return gone;
}

/**
 * HARBOR_EMBEDDED=1: this Harbor is the engine inside another app (Person Hub's desktop shell), which starts and
 * stops it and ships its copy. No window (a bare `harbor` runs as `--background`), no tray, no start at login, no
 * update, follow-main or preview taken, and asking it to show itself does nothing. Mesh, phones, agents and
 * everything else run as in any Harbor.
 */
export function isEmbedded(env: Record<string, string | undefined> = process.env): boolean {
  return env.HARBOR_EMBEDDED === "1";
}

/** How soon after a change the shared drafts are written (kv `shared_drafts`). */
const DRAFTS_SAVE_MS = 300;
const asJson = (v: unknown): Json => JSON.parse(JSON.stringify(v)) as Json;

export interface RunningHub {
  /** Settings › Connections (connections.ts). */
  connections: Connections;
  /** Settings › SpokEnvios (Persons' spokenvios.ts, through whatever Persons runs now). */
  spokenvios: EnviosHost & { onChange(f: () => void): () => void };
  store: Store;
  hub: Hub;
  api: Api;
  mesh: Mesh;
  phone: PhoneRoutes;
  engine: Engine;
  move: MovePc;
  projectMove: ProjectMove;
  runOn: RunOn;
  failover: Failover;
  /** The workspace cloud (chatcloud.ts): the account loop runs its rounds; rigs drive it themselves. */
  cloud: ChatCloud;
  /** Which chats are syncing (syncing.ts): while one is, nothing that changes what syncs of it is done. */
  syncing: Syncing;
  /** This PC's and the mesh's agent accounts, each sign-in once (meshaccounts.ts); another PC's run there. */
  sharedAccounts: () => SharedAccount[];
  windowMesh: WindowMesh;
  /** A key request's card answered in the window: what went wrong, "" for nothing. */
  answerAsk(id: string, body: Record<string, unknown>): string;
  funnel: Funnel;
  prs: chatpr.ChatPrs;
  account: AccountService;
  /** Move to workspace… for chats and projects. */
  moves: WorkspaceMoves;
  /** What else holds a worktree folder's rename back: the window's terminals open in it. */
  setBusyIn(f: (dir: string) => string | null): void;
  /** What the window does when a phone changes a project's icon or removes it. */
  setWindowProjects(p: { icon: (repo: number, refresh: boolean) => void; removed: (repo: number) => void; settled: (repo: number, on: boolean) => void }): void;
  /** How the window shows "Claude Code updated to … on <PC>": a toast while it's in front, a desktop notification otherwise. */
  setProviderPopup(t: (text: string) => void): void;
  /** Devices: what is paired, and the versionCode of the phone app this PC serves. */
  devices(): { list: PairedDevice[]; served: number };
  deviceEnv: DeviceSendEnv;
  /** A paired PC's terminal (ssh into it) and its ssh options for the file browser; null for phones. */
  deviceHost(d: PairedDevice): { shell: string[]; ssh: string[] } | null;
  services: Services;
  /** Where a project's folder is when it isn't on this PC (null: it's here). */
  projectPlace(repo: number): ProjectPlace | null;
  /** A call to this PC's own API routes, as a phone's would be answered (the window's worktree bar uses the phone's). */
  call(method: string, path: string, query?: Record<string, string>, body?: unknown): Promise<Reply>;
  /** A recording (WAV) to text as this PC dictates, through its voice host (`/v1/transcribe`'s, for `harbor api`). */
  transcribe(wav: Uint8Array, query?: Record<string, string>): Promise<Reply>;
  /** A new chat's own worktree (as `POST /v1/chats` with `worktree`): made for project `repo`, then given to the chat. */
  newWorktree: { make(repo: number, base: string, about: string): Promise<unknown>; attach(chat: number, made: unknown): void; discard(repo: number, made: unknown): void };
  stop(): Promise<void>;
}

function catalogAccount(a: providers.Account): CatalogAccount {
  return { id: a.id, kind: a.kind, name: a.name, badge: a.badge, bin: a.bin, loggedIn: a.loggedIn, off: a.off === true, usage: a.usage.map((u) => ({ label: u.label, percent: u.percent })) };
}

/** Where phones should try this PC: the network's IPv4 first, the router's public address, then IPv6 and Tailscale's (api.rs `phone_addrs`). */
export function phoneAddrs(port: number, all: string[], pub: string | null): string[] {
  const v = all.filter((a) => !a.includes(":") && !tailnetIp(a));
  const p = pub === null ? null : socketAddr(pub);
  if (p) v.push(p.port === port ? p.ip : p.text);
  v.push(...all.filter((a) => a.includes(":") || tailnetIp(a)));
  return v;
}

/** The phone's and another PC's Update, Check and Automatically (api.rs `/v1/hub/*`); null: not an update route. */
async function updateRoute(u: Updater | null, call: Call, store: Store): Promise<Reply | null> {
  const [v, hubSeg, what] = call.path;
  if (call.method !== "POST" || v !== "v1" || hubSeg !== "hub" || call.path.length !== 3) return null;
  if (what === "auto") {
    const on = typeof call.body === "object" && call.body !== null ? (call.body as { on?: unknown }).on : undefined;
    if (typeof on !== "boolean") return err(400, 'send {"on": true} or false');
    return ok({ ok: true, auto: true });
  }
  if (what !== "update" && what !== "check") return null;
  if (u === null || !u.managed()) return err(409, "this Hub was built from source, so it doesn't update itself");
  if (what === "check") {
    void u.check();
    return { status: 202, body: { ok: true, checking: true } };
  }
  const s = u.state();
  if (s.t === "available") void u.installNow();
  else void u.checkAndInstall();
  return s.t === "available" ? ok({ ok: true }) : { status: 202, body: { ok: true, checking: true } };
}

const downloadsDir = (): string => desktop.downloadsDir();

/** Harbor without its window (Rust's `--background`): the phone API, the mesh, discovery, port mapping and the account loop. */
export async function startHub(o: HubOptions): Promise<RunningHub> {
  const env = o.env ?? process.env;
  const offline = isOffline(env);
  const store = o.store ?? Store.open(dataDir(env));
  // A project listed twice (another PC's, and this PC's folder of it): one row, before anything reads them.
  for (const [theirs, mine] of foldProjects(store, env.HOME ?? homedir())) console.error(`harbor: project ${theirs} (another PC's) is project ${mine} here: folded into it`);
  const state = stateDir(env);
  const id = loadOrCreate(state);
  const me = readMe(store, env);
  if (STANDALONE) {
    const gone = forkFromHarbor(store, (k) => store.del(k));
    if (gone.length > 0) console.error(`hub: first start on a copy of Harbor's data: dropped ${gone.join(", ")}`);
  }
  const pairing = new HubPairing(store);
  const portText = store.get("hub_api_port") ?? "";
  const port = /^\d+$/.test(portText) ? Number(portText) : 47950;
  // Screenshots only: a signed-in look (account.ts fakeAccount), written before the phones' tokens are read.
  const fakeOnline = env.HARBOR_FAKE_ACCOUNT ? fakeAccount(store, env.HARBOR_FAKE_ACCOUNT, id.fp) : [];
  const hub = new Hub(loadTokens(store), port);
  hub.mesh.me = me;
  hub.enabled = true;
  hub.loadRemembered(store);
  hub.prunePhones(store);
  // Whoever settles or unsettles a chat or a project (the window, a phone, the project menu's
  // API, new activity waking a settled project), other PCs and phones hear of each chat at once.
  const stopSettled = store.onSettled((chat) => hub.touch(chat, true));
  hub.loadDrafts(store);
  // The drafts are written a moment after they change (not only on the 10 s tick): a crash or a kill keeps what was typed.
  let draftsTimer: ReturnType<typeof setTimeout> | null = null;
  hub.onDrafts = () => {
    if (draftsTimer !== null) return;
    draftsTimer = setTimeout(() => {
      draftsTimer = null;
      hub.saveDrafts(store);
    }, DRAFTS_SAVE_MS);
  };
  setHello(me.id, me.name, id);
  const notes = new Notes();
  const notifier = new Notifier({ notes });
  hub.notes = {
    last: () => notes.last(),
    wait: async (since, ms) => {
      const [n, l] = await notes.wait(since, ms);
      return [n.map(noteJson), l];
    },
  };
  let accounts = providers.discover();
  parakeet.useOwnBinaryForWorker();
  // Cleanup and where to transcribe, for phones' dictations even before (or without) a window.
  dictate.loadFrom(store);
  let engine: Engine | null = null;
  const mirrorDictation = (): void => {
    // As voice.rs: not while the account is blocked by a usage limit.
    const a = accounts.find((x) => x.id === "claude" && providers.signedIn(x) && engine?.limits.blocked(x.id) === undefined);
    dictate.setAccount(a ? (system, prompt, ms) => recap.askWithin(providers.binStr(a), providers.accountEnv(a), system, prompt, ms) : null);
  };
  mirrorDictation();
  const rediscover = (): void => {
    accounts = providers.discover();
    mirrorDictation();
  };
  const catalog = catalogOf(providers, () => accounts.map(catalogAccount), store);
  const portmap = new Portmap({ kv: store, net: lanPortmapNet() });
  const addrs = () => phoneAddrs(port, lanAddrs(env), portmap.publicAddr());
  // Pairing links and answers: the network's addresses, then the router's public one (a phone away from home).
  const pairAddrsHere = (): string[] => {
    const pub = portmap.publicAddr();
    return [...pairAddrs(lanAddrs(env), port), ...(pub === null ? [] : [pub])];
  };
  const meshAddrs = () => addrs().map((a) => (parseIp(a) ? hostPort(a, port) : a));
  // The account vault: the integrations' sign-ins, the saved keys and the single-host sessions follow the account (accountvault.ts).
  let single: SingleHost | null = null;
  const vaultLog = env.HARBOR_ACCOUNT_LOG === "1" ? (line: string) => process.stderr.write(`vault: ${line}\n`) : undefined;
  const vault = new Vault({
    stateDir: state,
    identity: () => id,
    sources: () => [fileSource(), secretSource(), ...(single?.sources() ?? [])],
    log: vaultLog,
    onChange: () => account.notifyChanged(),
  });
  single = new SingleHost({
    vault,
    me: () => ({ id: hub.mesh.me.id, name: hub.mesh.me.name === "" ? hostname() : hub.mesh.me.name }),
    dest: (pid, fp) => {
      const p = hub.mesh.peers.get(pid);
      return p && p.fp === fp ? dest(p) : null;
    },
    log: vaultLog,
  });
  single.attach();
  // A chat syncing (its newest version on its way, handed on or taken over) takes no change that would race the sync
  // (syncing.ts): the window, phones, other PCs' calls and agents' turns all ask it. Its own redraws don't poke the cloud.
  let syncTouch = false;
  const syncing = new Syncing({
    inCloud: (id) => {
      const c = engine?.chat(id) ?? store.chat(id);
      return c !== undefined && (c.home !== "" || cloud.published(id));
    },
    cloudOn: () => signedIn(),
    changed: (chat) => {
      syncTouch = true;
      try {
        if (engine) engine.changed(chat);
        else hub.touch(chat, true);
      } finally {
        syncTouch = false;
      }
    },
    late: (chat, why) => process.stderr.write(`harbor: sync: ${chat === null ? "the cloud's chats" : `chat ${chat}`} waited too long for ${why} (the cloud or the other PC didn't answer): open again\n`),
    woke: () => cloud.pullSoon(),
  });
  // The account loop's state, read lazily (it's made below).
  let signedIn = (): boolean => false;
  // The workspace cloud: this PC's chats and projects follow the account and its workspaces to PCs that are on while this one is off (cloudsync.ts).
  const cloud = chatCloud({
    syncing,
    stateDir: state,
    fp: () => id.fp,
    store,
    hub,
    replica: () => replica,
    directory: () => account.directory(),
    running: (chat) => engine?.runningSince(chat) != null,
    copied: (chat) => engine?.storeChanged(chat),
    log: cloudLog(env.HARBOR_ACCOUNT_LOG === "1"),
    // Continue anywhere: the recent chats' sessions and the work in their folders go up too (continuehere.ts).
    carry: carrySource({ store, engine: () => engine, accounts: () => accounts, scratch: join(dataDir(env), "carry-scratch") }),
  });
  // A chat made, renamed, settled or deleted here, or a message: it goes up within seconds (a PC may be switched off,
  // or booted into its other OS, right after).
  hub.touched.add((chat) => {
    if (syncTouch) return;
    if (chat === null || !hub.mesh.foreign.has(chat)) cloud.poke();
  });
  // A chat taken over from a PC that is off goes on with its session and work from the cloud (continuehere.ts).
  const continueHere = new ContinueHere({
    store,
    engine: () => engine,
    accounts: () => accounts,
    scratch: join(dataDir(env), "carry-scratch"),
    cloud: () => cloud,
    here: () => hub.mesh.me.name,
    touch: (chat) => hub.touch(chat, true),
    log: (line) => process.stderr.write(`harbor: ${line}\n`),
    hold: (chat, why) => syncing.hold(chat, why),
  });
  const account = new AccountService({
    kv: store,
    stateDir: state,
    identity: () => id,
    me: () => hub.mesh.me,
    addrs: meshAddrs,
    version: o.version,
    env,
    vault,
    cloud,
    // The account's settings (settingsync KEYS of class account): pulled each minute, sent shortly after a change here.
    settings: {
      load: () => settingsync.load(store),
      signedIn: () => settingsync.signedIn(store),
      sync: async (token, pull) => {
        await settingsync.sync(store, token, pull, async (t, body) => (await account.settingsCall(t, body as never)) as settingsync.SettingsReply);
        // Values another PC of the account set: the window takes them now (the theme, the team view).
        if (settingsync.sync_state.reload) {
          settingsync.sync_state.reload = false;
          account.notifyChanged();
        }
      },
    },
  });
  settingsync.onChanged(() => account.pokeSync());
  // Every chat of every workspace shows everywhere (run anywhere): a workspace filter picked before 0.183.1 hid the
  // other workspaces' chats on that PC; it goes back to All once.
  if (store.get("sidebar_all_183") !== "1") {
    if ((store.get("sidebar_workspace") ?? "") !== "") store.set("sidebar_workspace", "");
    store.set("sidebar_all_183", "1");
  }
  hub.mesh.dirName = (pc) => {
    const d = account.directory();
    for (const p of [...d.workspaces.flatMap((w) => w.pcs), ...d.peers]) if (p.id === pc && p.name !== "") return p.name;
    return null;
  };
  hub.mesh.dirOwner = (pc) => {
    const d = account.directory();
    for (const p of [...d.workspaces.flatMap((w) => w.pcs), ...d.peers]) if (p.id === pc && p.owner_name !== "") return p.owner_name;
    return null;
  };
  account.load();
  // Copies of this owner's other PCs' chats follow their project's move and shares; other people's don't.
  let matesAt: [unknown, string, string, ReadonlySet<string>] | null = null;
  store.mates = () => {
    const d = account.directory();
    const me = account.account()?.id ?? "";
    const self = hub.mesh.me.id;
    if (matesAt === null || matesAt[0] !== d || matesAt[1] !== me || matesAt[2] !== self) matesAt = [d, me, self, directoryMates(d, me, self)];
    return matesAt[3];
  };
  // A chat with no project someone else starts here (their phone, their PC) goes in their workspace, not this PC's.
  const startedIn = (person: string, pc: string): string => {
    const d = account.directory();
    const who = person !== "" ? person : directoryPcOwner(d, pc);
    if (who === "" || who === (account.account()?.id ?? "")) return "";
    return personWorkspace(d, who, account.workspace());
  };
  // Chats started that way before this rule: placed once, when the directory is known.
  if (store.get(STARTS_PLACED) !== "1" && account.directory().workspaces.length > 0) {
    placeOlderStarts(store, (dev) => {
      if (dev.startsWith("phone:")) return startedIn(hub.tokens.find((t) => t.group !== "" && t.group === dev.slice(6))?.account ?? "", "");
      // A PC's desktop says "pc:<mesh id>", or "pc:<host name>" (mesh ids are "ts:<host name>").
      if (dev.startsWith("pc:")) return startedIn("", dev.slice(3)) || startedIn("", `ts:${dev.slice(3)}`);
      return "";
    });
    store.set(STARTS_PLACED, "1");
  }
  // Messages saved before 0.115 have only their sender's label: the bubbles match it with these.
  knowDevices({
    pcs: () => {
      const d = account.directory();
      return [[hub.mesh.me.name, account.ownerName() ?? ""], ...[...hub.mesh.peers.values()].map((p) => [p.name, p.owner] as const), ...[...d.workspaces.flatMap((w) => w.pcs), ...d.peers].map((p) => [p.name, p.owner_name] as const)];
    },
    phones: () => hub.localPhones().map((p) => [p.name, p.owner] as const),
  });
  let services: Services | null = null;
  let phoneRoute: (call: Call) => Promise<Reply> = async () => err(503, "Hub is starting");
  const prs = new chatpr.ChatPrs({
    store,
    chats: () => store.chats(),
    chat: (chatId) => store.chat(chatId),
    folders: (c) => {
      const r = engine?.repo(c.repoId);
      return engine && r ? { repo: repoDir(r), dir: engine.worktreeOf(c) ?? repoDir(r) } : null;
    },
    changed: (chatId) => (engine ? engine.changed(chatId) : hub.touch(chatId, true)),
    merged: (lead, pr) => cleaner?.merged(lead, pr),
  });
  let cleaner: WorktreeCleaner | null = null;
  const prOf = (c: Chat): Json => {
    const p = c.home !== "" ? chatpr.prFrom(replica.remote.get(c.id)?.pr) : prs.of(c);
    return p ? asJson(chatpr.prJson(p)) : null;
  };
  const projectClones = new ProjectClones({ store, engine: () => eng(), hub, mesh: () => mesh, phone: () => phone, touch: () => hub.touch(null, true) });
  const clones = projectClones.state;
  const moves = new WorkspaceMoves({
    store,
    workspaces: () => ({ all: account.workspaces(), mine: account.workspace(), pcs: directoryPcWorkspaces(account.directory()) }),
    pcName: (id) => hub.mesh.nameOf(id),
    forward: (id, method, path, body) => {
      const p = hub.mesh.on ? hub.mesh.peer(id) : null;
      if (!p) return Promise.resolve(err(404, "that PC isn't one of this mesh's"));
      if (!p.online) return Promise.resolve(err(409, `${p.name} is off: try again when it's back`));
      return mesh.forward(dest(p), p.name, method, path, body, [], [hub.mesh.me.name, ""], null);
    },
    adoptOff: (c) => (hub.mesh.on && hub.mesh.peer(c.home)?.online === true ? null : failover.adopt(c)),
    touch: (chat) => {
      if (chat === null) {
        hub.touch(null, true);
        engine?.storeChanged(null);
      } else {
        // The mesh list re-reads where chats are (StoreReplica.chats reloads): a bump is enough.
        hub.touch(chat, true);
        engine?.changed(chat);
      }
    },
  });
  // Projects' icons for phones, at the size a phone draws them: the desktop's own lookup (its own, its website's).
  const projectIcons = new ProjectIcons({
    read: async (repo) => {
      const r = store.repos().find((x) => x.id === repo);
      const img = r ? await favicon.resolve(repo, repoDir(r), r.name, false, !offline, 64) : null;
      return img === null ? null : favicon.png(img);
    },
    changed: () => hub.touch(null, true),
  });
  // Read at the start, so a phone's first look has them.
  for (const r of store.repos()) void projectIcons.get(r.id);
  // An account's name for pins (pins.ts), by its id here.
  const pinName = (id: string): string | undefined => {
    const a = accounts.find((x) => x.id === id);
    return a ? providers.short(a) : undefined;
  };
  // Settings › Connections: the accounts and where they're used, over Persons' registry (connections.ts). Screenshots:
  // HARBOR_FAKE_CONNECTIONS=rig shows made-up accounts instead (ts/rig/connections-fixture.ts; nothing signs in).
  const fixture = "./rig/connections-fixture.ts";
  const fakeConnections = env.HARBOR_FAKE_CONNECTIONS === "rig" ? await ((await import(fixture)) as { fakeConnections(): Promise<Connections> }).fakeConnections() : null;
  const connections = fakeConnections ?? new Connections({
    persons: () => {
      const s = personsService();
      if (!s?.data) return null;
      const data = s.data;
      return {
        registry: s.registry,
        sections: () => SECTIONS.map((id) => ({ id, name: SECTION_LABEL[id] })),
        stores: () => data.stores.map((x) => ({ id: x.id, name: x.name || "A store" })),
        status: (a) => s.statusOf(a),
        change: (fn) => s.changeRegistry(fn),
        signInPicture: (account) => s.signInPicture(account),
        connect: (connection) => s.connect(connection),
        setSession: (connection, cookie) => s.setSession(connection, cookie),
        signOut: (connection) => s.signOutKeepChats(connection),
        addAccount: (kind) => s.addAccount(kind),
        tiktokBrowsers: () => s.tiktokBrowsers(),
        instagramBrowsers: () => s.instagramBrowsers(),
        addState: (id) => s.addState(id),
        cancelAdd: (id) => s.cancelAdd(id),
        addDiscord: (name) => s.addDiscord(name),
        discordSignIn: (account) => s.discordSignIn(account),
        discordShow: (account) => s.discordShow(account),
        discordHide: (account) => s.discordHide(account),
        removeNewDiscord: (account) => s.removeNewDiscord(account),
      };
    },
    projects: () => store.repos().map((r) => ({ id: r.id, name: r.name })),
    collector: TAB_ENGINES.some((t) => t.id === "collector"),
    coach: TAB_ENGINES.some((t) => t.id === "routine"),
    pcName: (id) => (id === "" ? "this PC" : hub.mesh.peer(id)?.name || id),
    // the AI's Gmail of that address on the same Google client as Persons': one revoke at Google ends both
    aiGmail: (address) => (personsService()?.usesHubGoogleClient() ?? false) && apps.googleAccounts("gmail").some((e) => e.toLowerCase() === address.toLowerCase()),
    aiGmailSignOut: (address) => apps.signOutAccount("gmail", address),
    // the AI's own sign-ins (what Settings › Integrations had), logins on Connections' page like Persons' ones
    ai: {
      gmail: () => apps.googleAccounts("gmail"),
      gmailSignOut: (address) => apps.signOutAccount("gmail", address),
      whatsapp: () => {
        if (!apps.signedIn("whatsapp")) return null;
        const number = whatsapp.linkedNumber() ?? "";
        const line = whatsapp.card("", () => connections.changed());
        return { number, login: number ? `+${number}` : (whatsapp.accountName() ?? "WhatsApp"), ready: line.tone !== 2, note: line.tone === 2 ? line.text : "" };
      },
      whatsappSignOut: async () => {
        mcp.cancel("whatsapp");
        await whatsapp.unlink();
      },
      whatsappLink: () => mcp.signIn("whatsapp", () => connections.changed()),
      whatsappLinking: () => {
        const p = mcp.pending("whatsapp");
        return p ? { qr: p.qr ?? "", note: p.note ?? "" } : undefined;
      },
      whatsappError: () => mcp.error("whatsapp"),
      whatsappCancel: () => mcp.cancel("whatsapp"),
    },
    apps: {
      cards: () => appCards(env.HARBOR_FAKE_APPS === "signed" ? signedView(realAppsView()) : realAppsView()),
      act: (what, id, value) => appAct(realAppsApi(), what, id, value, () => connections.changed()),
    },
  });
  // the AI's Gmail app reaches Persons' Gmail logins through this Hub (Persons' agent/gmail): turns get it for those too
  apps.integrate({ gmailHub: () => (personsService()?.gmailAgentAccounts().length ?? 0) > 0 });
  const projects = new ProjectsApi({
    moves,
    store,
    syncing: (chat) => syncing.why(chat),
    reload: () => engine?.reload(),
    touch: () => hub.touch(null, true),
    me: () => ({ id: hub.mesh.me.id, name: hub.mesh.me.name === "" ? hostname() : hub.mesh.me.name }),
    peer: (id) => (hub.mesh.on ? hub.mesh.peer(id) : null),
    forward: (id, path, body, sender) => {
      const p = hub.mesh.peer(id);
      return p ? mesh.forward(dest(p), p.name, "POST", path, body, [], [sender, ""], null) : Promise.resolve(err(404, "that PC isn't one of this mesh's"));
    },
    sender: (call) => (call.from ? call.from.sender || call.from.name : hub.callerLabel(call.token, call.device)),
    mainChat: (repo, global) => {
      const id = engine?.mainChat(repo) ?? null;
      const c = id === null ? undefined : store.chat(id);
      return c ? { id: global ? c.gid : c.id, title: c.title } : null;
    },
    customIcon: (repo) => existsSync(favicon.customPath(repo)),
    icon: (repo) => projectIcons.get(repo),
    setIcon: async (repo, how) => {
      if (how === "website") favicon.clearCustom(repo);
      else if (how !== "refresh") {
        if ((await favicon.decode(how.file).catch(() => null)) === null) return "Hub can't read that image: pick a PNG, JPEG, WebP or GIF";
        if (!favicon.setCustom(repo, how.file)) return "Couldn't save the icon on this PC";
      }
      if (windowProjects) windowProjects.icon(repo, how === "refresh");
      else if (how === "refresh") {
        const r = store.repos().find((x) => x.id === repo);
        if (r) await favicon.resolve(repo, repoDir(r), r.name, true).catch(() => null);
      }
      // Phones see the new one too.
      projectIcons.forget(repo);
      void projectIcons.get(repo);
      return null;
    },
    remove: (repo) => {
      void connections.projectGone(repo).catch((e: unknown) => console.error(`hub: a removed project's accounts: ${e instanceof Error ? e.message : String(e)}`));
      store.removeRepo(repo);
      engine?.reload();
      windowProjects?.removed(repo);
    },
    uploadPath: (id) => resolveUpload(uploadsDir, id),
    pin: (repo) => ({
      pin: pins.pinJson(pins.projectPinned(new pins.Pins(store).project(store.repos().find((r) => r.id === repo)), accounts), pinName),
      choices: accounts.filter(providers.usable).map((a) => ({ id: a.id, label: providers.short(a) })),
    }),
    pinProject: (repo, to) => {
      if (!engine) throw new Error("agents aren't available in this build");
      return engine.pinProject(repo, to);
    },
    settled: (repo, on) => windowProjects?.settled(repo, on),
    move: (repo, body, sender) => (projectMove ? projectMove.api(repo, body, sender) : Promise.resolve(err(409, "projects can't move from here"))),
    cleanWorktrees: (repo) => (cleaner ? cleaner.project(repo) : Promise.resolve(null)),
    moving: (repo) => {
      const st = projectMove?.statusOf(repo);
      return st?.state === "running" ? `Moving to ${st.toName}: ${st.stage}` : null;
    },
  });
  let windowProjects: { icon: (repo: number, refresh: boolean) => void; removed: (repo: number) => void; settled: (repo: number, on: boolean) => void } | null = null;
  let busyIn: (dir: string) => string | null = () => null;
  const worktrees = new Worktrees({ store, engine: () => eng(), touch: () => hub.touch(null, true), wantPr: (chat) => prs.want(chat, chatpr.SHOWN_TTL_MS), busyIn: (dir) => busyIn(dir) });
  // The lead's checkout tools (create_branch, switch_branch…): the picker's code, driven by the agent.
  const checkoutTools = new CheckoutTools({ store, engine: () => eng(), worktrees });
  // Keys for agents (secrettools.ts): the secret team tools and their cards' phone API.
  // The cards waiting, read at most once a second (a chat list asks for each chat's `wait`) and again once one changed.
  let asks: { at: number; list: secrets.Ask[] } = { at: 0, list: [] };
  const asksNow = (): secrets.Ask[] => {
    if (Date.now() - asks.at > 1000) asks = { at: Date.now(), list: secrets.loadAsks(store) };
    return asks.list;
  };
  const secretTools = new SecretTools({
    store,
    engine: () => eng(),
    touch: (chat) => {
      asks.at = 0;
      // The window too: a phone can dismiss a card.
      if (engine) engine.changed(chat);
      else hub.touch(chat, true);
    },
  });
  // Delete merged worktrees: on this PC's own chats only, never on a copy of someone's data.
  // Moved or renamed folders followed (foldertrack.ts): this PC's own Harbor only, never a rig on a copy of its data.
  const folders = offline
    ? null
    : new FolderTracker({
        store,
        engine: () => eng(),
        touch: () => hub.touch(null, true),
        home: env.HOME ?? homedir(),
        configs: () => [null, ...accounts.filter((a) => a.kind === "Claude").map((a) => a.configDir)],
      });
  if (!offline) cleaner = new WorktreeCleaner({ store, engine: () => eng(), prs, worktrees, busyIn: (dir) => busyIn(dir), touch: () => hub.touch(null, true) });
  // Node.js for agents and MCP servers (npx: the built-in Playwright) when the PC has none: fetched in the
  // background a little after the window is up (noderuntime.ts). Not for a rig on a copy of someone's data.
  if (!offline) noderuntime.startBackground(providers.basePath);
  const profileEnv = profileNodeEnv(() => mcp.githubUser() ?? null);
  const owners: OwnerSources = { accountOwnerName: () => account.ownerName(), signedIn: () => account.signedIn(), fullName: () => profileFullName(profileEnv), githubUser: () => mcp.githubUser() ?? null };
  const apkInfo = () => o.updater?.apk() ?? updateApk(dataDir(env));
  const otaDir = o.updater ? updateConfig().dir : null;
  const profile = new ProfileScheduler();
  const profileCheckNow = (): Json => profileCheckJson(profileCheck(store, { confirmed: ownerConfirmed(store, owners), owner: ownerOf(store, owners), github: githubOf(store, owners) }));
  const peersNow = (): Peer[] => [...hub.mesh.peers.values()].sort((a, b) => Number(b.online) - Number(a.online) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  // meshaccounts.ts: this PC's accounts and every other PC's, each sign-in once; another PC's run there.
  const localAccounts = (): LocalAccount[] =>
    accounts
      .filter((a) => a.off !== true && a.bin !== null)
      .map((a) => ({ id: a.id, kind: a.kind, email: a.email, badge: a.badge, short: providers.short(a), usable: providers.usable(a), models: a.kind === "Claude" ? [] : providers.staticModels(a.kind).map((m): [string, string] => [m.id, m.label]) }));
  const meshPeople = (): Person[] => {
    const me = aboutOwner(store, owners);
    return [{ name: me.owner, github: me.github }, ...[...hub.mesh.peers.values()].map((p) => ({ name: p.owner, github: p.github }))];
  };
  // People's photos (Settings › Workspace's): who is signed in here, then every member of this account's workspaces,
  // found by the email an account signs in with first (meshaccounts.ts `photoBook`).
  const meshPhotos = (): PhotoBook => {
    const me = account.account();
    return photoBook([...(me ? [{ name: me.name, email: me.email, image: me.image }] : []), ...account.directory().workspaces.flatMap((w) => w.members)]);
  };
  // Read for every chat of `/v1/state` (its allowed accounts): worked out at most every 2 s.
  let sharedCache: [number, SharedAccount[]] = [0, []];
  const sharedNow = (): SharedAccount[] => {
    const t = Date.now();
    if (t - sharedCache[0] < 2000) return sharedCache[1];
    sharedCache = [t, sharedFresh()];
    return sharedCache[1];
  };
  const sharedFresh = (): SharedAccount[] => {
    const me = aboutOwner(store, owners);
    // Only the PCs this account uses (account.ts `pcScope`), as the window's chats.
    const peers = hub.mesh.on ? peersNow().filter((p) => scopeHas(account.scope(), p.id)) : [];
    return sharedAccounts({
      me: { id: hub.mesh.me.id, name: hub.mesh.me.name === "" ? hostname() : hub.mesh.me.name, owner: me.owner, github: me.github },
      local: localAccounts(),
      peers,
      provs: new Map(peers.filter((p) => p.provs.length > 0).map((p) => [p.id, p.provs])),
      photos: meshPhotos(),
    });
  };
  /** hello's `accounts` to `peer`: those this PC doesn't let its chats use (Settings › Workspace, as its files) say `shared: false`. */
  const helloAccountsFor = (peer?: string): Json[] => {
    const level = peer === undefined ? "full" : machines.levelFor(store, peer);
    const kindOk = (k: string) => {
      const kind = providers.kindOf(kindLabel(k));
      return kind !== undefined && sharedWith(level, providers.access(kind).map((c) => c[0]));
    };
    // Every account, as before (Runs on and Move to PC read them); one this PC doesn't let `peer`'s chats use says so.
    return helloAccounts(localAccounts(), meshPeople(), { book: meshPhotos() }).map((a) => meshAccountJson(kindOk(a.kind) ? a : { ...a, shared: false }));
  };
  const pcsNow = (): Pc[] => {
    const [versions] = gatherVersions(versionsInput(hub, versionsOwn()));
    return meshPcs({
      kv: store,
      owners,
      me: hub.mesh.me,
      hostname: hostname(),
      meshOn: hub.mesh.on,
      localPhones: hub.localPhones().map((p) => ({ name: p.name, app: p.app })),
      versions,
      accounts: accounts.filter(providers.usable).map((a) => providers.short(a)),
      byPc: accountsByPc(sharedNow()),
      hosts: peersNow(),
      elsewhere: hub.elsewhere,
    });
  };
  /** The account of the PC with this TLS key, as the account service lists it: a key it lists for two is nobody's. */
  const accountOfKey = (fp: string): string => {
    const d = account.directory();
    const of = new Set([...d.workspaces.flatMap((w) => w.pcs), ...d.peers].filter((p) => p.fp === fp).map((p) => p.owner));
    return fp !== "" && of.size === 1 ? ([...of][0] ?? "") : "";
  };
  /** Whether PC `peer`, whose connection has key `fp`, is the owner's own, where no message says: by the GitHub name it
   *  gave this PC when asked at that key (the same rule as a message's, `guestSignedIn`). */
  const ownPc = (peer: string, fp: string): boolean => {
    const p = hub.mesh.peer(peer);
    return p !== null && fp !== "" && p.fp === fp && guestSignedIn(p, githubOf(store, owners));
  };
  const meshTurns = new MeshTurns({
    store,
    env: { dataDir: dataDir(env) },
    pcs: pcsNow,
    hostGithub: () => githubOf(store, owners),
    chat: (id) => engine?.chat(id),
    projectName: (c) => (c.repoId === null ? "" : (store.repos().find((r) => r.id === c.repoId)?.name ?? "")),
    cwd: (c) => engine?.chatCwd(c) ?? null,
    peer: (id) => {
      const p = hub.mesh.peer(id);
      return p ? { online: p.online, dest: dest(p) } : null;
    },
    notice: (id, text) => engine?.notice(id, "users", text, GUEST_NOTICE),
    // As the account service lists the PC with this key: a key it lists for two accounts is nobody's.
    accountOf: (fp) => accountOfKey(fp),
    levelOf: (by) => {
      const d = account.directory();
      return senderLevel(by, { me: account.account()?.id ?? "", pcs: [...d.workspaces.flatMap((w) => w.pcs), ...d.peers], levelOf: (pc) => machines.levelFor(store, pc), set: [...machines.levels(store).values()] });
    },
    owner: () => account.account()?.name ?? "",
  });
  const detectNow = (): void => {
    if (!engine || profile.running || !(profileFull || profile.want)) return;
    const live = engine;
    const pcs = pcsNow();
    const main = accounts.find((a) => a.id === "claude" && providers.signedIn(a));
    const askable = main !== undefined && live.limits.blocked(main.id) === undefined && !(live.limits.quota.get(main.id) ?? []).some(([, used]) => used >= 0.9) && env.HARBOR_PROFILE_RULES === undefined;
    const inputs = () =>
      profileInputs({
        pcs,
        typedOwner: store.get(OWNER_KEY) ?? "",
        typedGithub: store.get(GITHUB_KEY) ?? "",
        accounts: accounts.filter((a) => a.off !== true).map((a) => ({ id: a.id, installed: a.bin !== null, loggedIn: a.loggedIn, short: providers.short(a), name: a.name, email: a.email })),
        ask: askable ? { model: recap.MODEL, run: (system, prompt) => recap.askWithin(providers.binStr(main), providers.accountEnv(main), system, prompt, 120_000) } : null,
      });
    const job = profile.tick({ nowMs: Date.now(), full: profileFull, kv: store, confirmed: ownerConfirmed(store, owners), inputs });
    if (!job) return;
    void detectProfiles(job.inputs, job.sig, profileEnv).then(
      (d) => {
        profile.finish(d, store);
        services?.publish();
        hub.touch(null, true);
      },
      () => {
        profile.running = false;
      },
    );
  };
  let profileFull = false;
  // The updater's info plus the version really running (`build`): it's in the hello, so peers can show it.
  const updateInfo = () => (o.updater ? asJson({ ...o.updater.info(), build: o.build ?? o.version }) : null);
  const versionsOwn = () => ({ hostname: hostname(), version: o.version, update: updateInfo(), served: apkInfo()?.code ?? 0 });
  const homeName = (c: Chat): string => (c.home !== "" ? hub.mesh.nameOf(c.home) : hub.mesh.me.name);
  const replica = new StoreReplica({
    about: () => aboutOwner(store, owners),
    forks: (chat) => engine?.forksOf(chat) ?? [],
    queued: (chat) => engine?.queuedCount(chat) ?? 0,
    pr: prOf,
    // (other PCs' copies, and whoever looks at them there, aren't told which keys are asked for)
    status: (chat) => hideAsks(phone.status(chat)),
    worktree: (c) => {
      const w = engine?.worktreeOf(c) ?? null;
      return w === null ? null : basename(w);
    },
    items: (chat) => (engine ? engine.itemsOf(chat) : store.items(chat)),
    liveItems: (chat) => engine?.liveItems(chat) ?? null,
    live: (chat) => {
      if (!engine) return null;
      const since = engine.runningSince(chat);
      return since === null ? null : { running: true, sinceMs: since, queued: engine.queued(chat).length, status: hideAsks(phone.status(chat)) };
    },
    store,
    hub,
    route: (call) => phoneRoute(call),
    version: o.version,
    update: updateInfo,
    accounts: (peer) => helloAccountsFor(peer),
    copied: (chat) => engine?.storeChanged(chat),
    took: (gid) => failover.took(gid),
    release: (own, peer, hid, count) => failover.release(own, peer, hid, count),
    dropOwn: (own, by, count) => failover.dropOwn(own, by, count),
    cwd: (c) => engine?.chatCwd(c) ?? null,
    // A project's main chat is its owner's: another PC's project, or one shared or moved here by that PC (projectfold.ts).
    mainFrom: (repo, peer) => {
      const place = store.placement();
      return takesMainFrom({
        away: projectClones.place(repo)?.pc ?? null,
        peer,
        mine: account.workspace(),
        peerWs: directoryPcWorkspaces(account.directory()).get(peer) ?? "",
        moved: place.repos.get(repo) ?? "",
        shares: place.shared?.repos.get(repo) ?? [],
      });
    },
  });
  // A chat made since the replica's last re-index (every 10 s), such as a sub-agent just spawned, opens by its gid too.
  hub.mesh.findGid = (gid) => store.chatIdByGid(gid);
  const uploadsDir = join(dataDir(env), "uploads");
  let api: Api | null = null;
  let move: MovePc | null = null;
  let projectMove: ProjectMove | null = null;
  const meshApp: MeshApp = {
    helloExtra: () => replica.helloExtra(),
    chats: (since, full) => replica.chats(since, full),
    items: (chat, since) => replica.items(chat, since),
    applyChats: (peer, epoch, body) => {
      // A chat handed to this peer whose answer was lost: its list settles it first.
      move?.reconcile(peer, body);
      return replica.applyChats(peer, epoch, body);
    },
    applyItems: (peer, epoch, hid, body) => replica.applyItems(peer, epoch, hid, body),
    route: async (call) => (await move?.route(call)) ?? (await services?.routeMesh(call)) ?? (await meshMore(call)) ?? replica.route(call),
  };
  // Dictation on this PC's SSH devices (made once the devices are read, below).
  let speech: devicespeech.DeviceSpeech | null = null;
  const meshMore = async (call: Call): Promise<Reply | null> => {
    if (call.path[0] !== "mesh" || call.path[1] !== "v1" || call.path.length !== 3) return null;
    const b = typeof call.body === "object" && call.body !== null && !Array.isArray(call.body) ? call.body : {};
    switch (`${call.method} ${call.path[2]}`) {
      case "GET voice": {
        // `warm=1`: a peer's person started dictating to this PC (or to its SSH device `device`), so the model loads while they speak.
        const device = call.query.find(([k]) => k === "device")?.[1] ?? "";
        if (call.query.some(([k, v]) => k === "warm" && v === "1")) {
          if (device !== "") speech?.warm(device);
          else if (parakeet.preload()) console.error(`harbor: loading the speech model for ${hub.mesh.peers.get(call.device)?.name ?? "a peer"}'s dictation`);
        }
        return ok(JSON.parse(JSON.stringify(dictate.status(hub.mesh.me.name, speech ?? undefined))));
      }
      case "POST app": {
        // A tool call of WhatsApp or Discord from another of this account's PCs: this PC runs it for the account (accountvault.ts).
        const r = single ? await single.serveMesh(hub.mesh.peers.get(call.device)?.fp, b) : { status: 404, body: { error: "no such app" } };
        return { status: r.status, body: r.body as Json };
      }
      case "POST memory": {
        const r = acceptMemory(store, b);
        return r.ok ? ok({ ok: true, changed: r.value }) : err(404, r.error);
      }
      case "POST preview": {
        const offer = preview.previewOffer(b);
        if (offer === null) return err(400, "no offer");
        const why = o.preview ? o.preview.refuses(machines.fullAccess(call.device), offer) : "previews are off on this PC";
        if (why !== null) return err(403, why);
        const p = hub.mesh.peers.get(call.device);
        if (!p) return err(404, "unknown PC");
        o.preview?.take(dest(p), p.name, offer);
        return ok({ taking: true });
      }
      case "POST phones":
        store.set("api_enabled", "1");
        hub.enabled = true;
        return ok({ ok: true });
      default:
        return null;
    }
  };
  // Free memory, sampled here and told to peers (the composer's Auto pick of where a chat runs).
  const ramMeter = new RamMeter();
  // A chat or project whose PC is off goes on on another PC of the mesh (failover.ts).
  const failover = new Failover({
    store,
    engine: () => engine,
    hub,
    mesh: () => mesh,
    accounts: () => accounts,
    ram: () => ramMeter.mb(),
    forgetCopy: (id) => replica.remote.delete(id),
    place: (repo) => projectClones.place(repo),
    touch: (chat) => hub.touch(chat, true),
    scope: (pc) => scopeHas(account.scope(), pc),
    carry: { of: (pc, hid) => continueHere.of(pc, hid), begin: (chat, from, hid, off, quiet) => continueHere.begin(chat, from, hid, off, quiet) },
    // Run anywhere: the chats of every PC of the account's workspaces come to the PC they're typed on, unless they run
    // where they are now (the PCs this account uses: account.ts `pcScope`).
    mine: (pc) => account.account() !== null && scopeHas(account.scope(), pc),
    busy: (chat) => {
      const r = replica.remote.get(chat);
      const st = r?.status;
      const waiting = typeof st === "object" && st !== null && !Array.isArray(st) && (st as { waiting?: unknown }).waiting != null;
      return r !== undefined && (r.running || r.queued > 0 || waiting);
    },
    refresh: () => cloud.refresh(),
    carryNow: (hid, limitMs) => cloud.carryNow(hid, limitMs),
    syncing,
    arrived: (c, from) => meshTurns.arrived(c, { peer: from, fp: hub.mesh.peer(from)?.fp ?? "", name: hub.mesh.nameOf(from) }),
    regid: (c, gid) => meshTurns.regid(c, () => store.setGid(c.id, gid)),
  });
  ramMeter.start();
  const mesh = new Mesh({
    hub,
    ram: () => ramMeter.mb(),
    // The machines this PC added by hand over SSH: peers and phones list them under it (Settings › Workspace, the phone's PCs).
    devices: () =>
      loadRemote(store)
        .devices.filter((h) => !isFound(h) && !h.hidden && h.host.trim() !== "" && scopeHasDevice(account.scope(), h.id))
        .map((h) => ({ id: h.id, name: hostLabel(h), os: h.os })),
    transcribe: async (wav, lang, from, device) => {
      const [status, body] = await dictate.servePeer(voicePeers, wav, lang, from, device === "" ? null : device);
      return { status, body: body as Json };
    },
    deliver: (from, kind, name, len, read) =>
      receiveDelivery(from, kind, name, len, {
        downloads: () => downloadsDir(),
        home: home(),
        copyText: (text) => void clipboard.copyText(text),
        copyImage: (bytes) => void clipboard.copyImage(bytes),
        open: (path) => desktop.open(path),
        notify: (title, body) => notifier.post("pc", `deliver:${title}`, title, body, "", false),
        read,
      }),
    kv: store,
    id: () => id,
    app: meshApp,
    workspacePeers: () => account.meshPeers(),
    // A PC that isn't trusted yet knocked: it may have just joined this PC's workspace (an accepted invitation).
    stranger: () => account.refreshSoon(),
    myAddrs: meshAddrs,
    uploadsDir,
    apkCode: () => apkInfo()?.code ?? 0,
    upload: async (r, q) => (api ? api.upload(r, q) : err(503, "Hub is starting")),
    notes: { last: () => notes.last(), ownSince: (s) => { const [n, l] = notes.ownSince(s); return [n.map(noteJson), l]; } },
    memory: (chat) => memory.snapshot(engine ? memory.engineSource(engine, (c, running) => deviceMemory.chat(c.device, memory.turnMark(hub.mesh.me.id, c.id), running)) : { chats: [], runner: () => null, procs: [] }, chat) as Json,
    // Settings that are one value for the whole workspace ("Clean up dictation"): the newest change on any PC wins.
    shared: {
      snapshot: () => wssettings.snapshot(store),
      adopt: (peer, v) => {
        const took = wssettings.adopt(store, v);
        if (took.length === 0) return;
        if (took.includes(dictate.CLEANUP_KEY)) dictate.set({ cleanup: store.get(dictate.CLEANUP_KEY) === "1" });
        console.error(`harbor: workspace settings from ${hub.mesh.peers.get(peer)?.name ?? peer}: ${took.join(", ")}`);
      },
    },
    env,
  });
  wssettings.onChanged(store, () => void mesh.pushShared().catch(() => {}));
  mesh.reread();
  // Screenshots only (ram.ts fakePeers, a rig's own data): PCs that are on, with their free memory, in every PC list.
  const fakeDevices = env.HARBOR_FAKE_ACCOUNT ? fakePeerDevices(env.HARBOR_FAKE_ACCOUNT, id.fp) : new Map<string, PeerDevice[]>();
  for (const fp of new Set([...fakeOnline, ...fakeDevices.keys()])) {
    const pc = account.directory().peers.find((p) => p.fp === fp);
    if (pc) hub.mesh.peers.set(pc.id || fp, newPeer({ id: pc.id || fp, name: pc.name, fp, online: fakeOnline.includes(fp), version: pc.version, devices: fakeDevices.get(fp) ?? [] }));
  }
  const shotPeers = fakePeers(env.HARBOR_FAKE_PEERS);
  if (shotPeers.length > 0) {
    store.set("mesh_enabled", "1");
    mesh.reread();
    // As the mesh would: a PC this account doesn't use isn't followed, so it isn't a peer.
    // One standing in for a PC the data knows keeps what that one said (its devices).
    for (const p of shotPeers) if (scopeHas(account.scope(), p.id)) hub.mesh.peers.set(p.id, { ...p, devices: hub.mesh.peers.get(p.id)?.devices ?? p.devices });
  }
  hub.mesh.about = () => aboutOwner(store, owners);
  const remotes = new Remotes({
    home: home(),
    dataDir: dataDir(env),
    runner: systemRunner,
    selfExe: () => process.execPath,
    which: (bin) => providers.which(bin),
    mesh: () => ({ allowed: hub.mesh.workspacePeers(), peers: hub.mesh.peers }),
    lanAddrs: () => lanAddrs(env),
  });
  await remotes.refresh();
  const deviceList = (): [RemoteHost, boolean | null][] => remotes.devices(loadRemote(store), remotes.tailnetCached());
  // Settings › Devices' hand-added POSIX machines can transcribe dictation (PCs Harbor found run their own Harbor).
  speech = new devicespeech.DeviceSpeech({
    devices: () => {
      const cfg = loadRemote(store);
      return cfg.devices
        .filter((h) => !isFound(h) && !h.hidden && h.host.trim() !== "" && shellFamily(h.os) === "posix" && scopeHasDevice(account.scope(), h.id))
        .map((h) => ({ id: h.id, name: hostLabel(h), ssh: deviceSshArgs(remotes, cfg, h) }));
    },
    keepSecs: () => dictate.KEEP_MIN * 60,
  });
  // remoteui.rs `remote_spec`: how a chat's turn reaches its device; null for this PC.
  const remoteSpec = (chat: Chat, account: Account): agent.RemoteSpec | null => {
    if (chat.device === "") return null;
    const cfg = loadRemote(store);
    const h = remotes.find(cfg, remotes.tailnetCached(), chat.device);
    if (h === null) throw new Error("This chat's device isn't in Settings › This PC anymore. Add it again, or start a new chat on this PC.");
    if (account.kind !== "Claude") throw new Error(`Only Claude Code runs on other devices so far; this chat uses ${account.kind}.`);
    const repo = chat.repoId === null ? undefined : store.repos().find((r) => r.id === chat.repoId);
    const project = repo ? repoDir(repo) : null;
    const dir = remoteDir(home(), h, project);
    if (h.os === "") void remotes.testOnce(cfg, h);
    const os = h.os === "" ? "" : `It runs ${osLabel(h.os)}. `;
    const commands = h.commands && chat.access !== "plan";
    const bridgeText = !h.bridge ? "" : commands && h.device_files ? "Your MCP servers are the Hub PC's, through a bridge; the `origin` server's run_command runs shell commands on the Hub PC." : "Your MCP servers are the Hub PC's, through a bridge.";
    const base = `You run on the device '${hostLabel(h)}', started over SSH by Hub on '${hostname()}', in ${dir}. ${os}The user talks to you through Hub, usually at that PC; a message written on a phone or another PC says where it came from. ${h.device_files ? "Files, shell, git and builds are that device's. " : ""}Hub's own tools (processes, agents, webhooks) act on the Hub PC. ${bridgeText}`;
    const token = oauth.token(account.configDir);
    // With this PC's login the device's own profile is swapped for an empty one, and this PC's person's go in the note (meshctx.rs).
    const guest = token !== null;
    const note = guest ? `${base.trimEnd()}\n\n${deviceNote({ home: home(), hostname: hostname() }, project, !h.device_files)}` : base;
    return {
      ssh: remotes.sshOpts(cfg, h),
      host: h.host,
      name: hostLabel(h),
      family: shellFamily(h.os),
      dir,
      // The mark lets the chat's memory pill find this turn's processes there (devicemem.ts).
      setup: [{ kind: "sh", line: `: ${memory.TURN_MARK}${memory.turnMark(hub.mesh.me.id, chat.id)}` }, ...(guest ? [{ kind: "guest" as const, rel: deviceProfile(hub.mesh.me.id) }] : profileSetup(home(), account.configDir))],
      bridge: h.bridge,
      commands,
      workspace: !h.device_files,
      token,
      note: note.trim(),
    };
  };
  const blockerOf = (c: Chat): string | null => {
    const subs = store.subs(c.id);
    const chats = [c, ...subs].map((x) => ({ id: x.id, name: x.name, device: x.device, claude: accounts.find((y) => y.id === x.account)?.kind === "Claude", running: engine?.running(x.id) ?? false }));
    const lead = deviceList().find(([h]) => h.id === c.device)?.[0];
    return relocateBlocker({ foreignHome: c.home !== "" ? hub.mesh.nameOf(c.home) : null, isSub: c.role === "sub", movingTo: move?.movingTo(c.id) ?? null, chats, leadDevice: lead ? { os: lead.os } : null });
  };
  catalog.relocateBlocker = blockerOf;
  catalog.shared = sharedNow;
  catalog.movingTo = (c) => move?.movingTo(c.id) ?? null;
  catalog.deviceWhy = (c) => {
    const devs = deviceList();
    const hosts = [...hub.mesh.peers.values()];
    const ids = ["", ...devs.filter(([h]) => !h.hidden).map(([h]) => h.id), ...hosts.map((p) => p.id)];
    // The blocker is the same for every place: worked out once, and only when a place asks for it.
    let blocker: string | null | undefined;
    const once = () => (blocker === undefined ? (blocker = blockerOf(c)) : blocker);
    return deviceWhy(c.started, c.home !== "", ids, (id) => relocateWhy({ started: c.started, device: c.device, to: id, blocker: once, place: placeOf(id, hosts, devs), meshOn: hub.mesh.on }));
  };
  const ctxFor = (repo: number | null): Json => {
    const r = repo === null ? undefined : store.repos().find((x) => x.id === repo);
    const ctx = outgoingCtx(store, { home: home(), dataDir: dataDir(env), hostname: hostname() }, owners, r ? repoDir(r) : null);
    // Its memory id may be new: the share listener knows it at once.
    services?.publish();
    return ctx;
  };
  const newWorktree = {
    make: async (repo: number | null, base: string, about: string) => {
      const info = worktrees.info({ t: "draft", repo });
      return info ? worktrees.make(info.repo, base, about) : null;
    },
    attach: (chat: number, made: unknown) => worktrees.attach(chat, made as worktree.Made),
    discard: (repo: number | null, made: unknown) => {
      const info = worktrees.info({ t: "draft", repo });
      if (info) void worktrees.discard(info.repo, (made as worktree.Made).dir);
    },
  };
  // Settings › SpokEnvios, on the PC and the phone: Persons' alerts while Persons is up (persons engine's spokEnvios()).
  const enviosHost: RunningHub["spokenvios"] = {
    view: () => spokEnvios()?.view() ?? null,
    setKey: async (raw) => {
      const e = spokEnvios();
      if (!e) throw new Error("Persons isn't running on this PC");
      return e.setKey(raw);
    },
    clearKey: () => spokEnvios()?.clearKey(),
    setSettings: (patch) => spokEnvios()?.setSettings(patch),
    tick: async () => spokEnvios()?.tick(),
    onChange: (f) => onEnviosChange(f),
  };
  const phone = new PhoneRoutes({
    ctx: ctxFor,
    settleAgent: (chat, on) => {
      const marks = teamui.mark(teamui.loadMarks(store.get("agent_settle")), chat, on, Math.floor(Date.now() / 1000), (x) => store.chat(x) !== undefined);
      store.set("agent_settle", teamui.saveMarks(marks));
    },
    shareLevel: (peer) => machines.levelFor(store, peer),
    // Someone else's phone (its own PC may be off): what this PC's owner lets that person's PCs' chats do here.
    guest: {
      level: (caller) => {
        const me = account.account()?.id ?? "";
        if (me === "") return null;
        const d = account.directory();
        return guestLevel(caller, me, [...d.workspaces.flatMap((w) => w.pcs), ...d.peers], (pc) => machines.levelFor(store, pc));
      },
      owner: () => account.account()?.name ?? "",
    },
    selfAccount: () => account.account()?.id ?? "",
    owners: (call) => ownersOwn(call),
    limits: (from) => meshTurns.limitsSender(from),
    made: (id, from) => meshTurns.made(id, from),
    tunes: (c, from) => meshTurns.tunes(c, from),
    projectPlace: (repo) => projectClones.place(repo),
    projectIcon: (repo) => projectIcons.hash(repo),
    store,
    hub,
    replica,
    mesh,
    version: o.version,
    myFp: () => id.fp,
    devices: () => remotes.devices(loadRemote(store), remotes.tailnet()).filter(([h]) => scopeHasDevice(account.scope(), h.id)),
    scope: (home) => scopeHas(account.scope(), home),
    placeNew: (who) => startedIn(who.account, who.pc),
    pr: prOf,
    dropChat: (c) => worktrees.drop(c),
    worktrees: newWorktree,
    openedFrom: (chat, gid, title) => eng().notice(chat, "chat", openchat.openedBy(title), `${openchat.LINK}${gid}`),
    more: phoneRoutes({ store, hub, engine: () => eng(), phone: () => phone, uploadId: (path) => phone.uploadId(path), versionsOwn, owners, profile, profileCheck: profileCheckNow, republish: () => services?.publish(), worktrees, projectClones, projects, moves, wantPr: (chat) => prs.want(chat, chatpr.SHOWN_TTL_MS), secrets: secretTools, connections, envios: enviosHost }),
    app: () => ({ version_code: apkInfo()?.code ?? 0, url: "/app.apk" }),
    profileCheck: profileCheckNow,
    bars: (chat, nowMs) => statusBars({ engine: eng(), clones, homeName, online: (pc) => hub.mesh.online(pc) }, chat, nowMs),
    engine: null,
    uploadsDir,
    updates: () => ({ hub_update: o.updater ? asJson(notices.hubUpdate(o.updater.info(), o.updater.state(), o.updater.asked())) : null }),
    catalog,
    voice: () => ({ transcribe: true, why: null, lang: voice.config()[0] }),
    // Relative paths start where the chat works; another PC's chat has its files there.
    find: (text, c) => media.find(text, c.home === "" && engine ? engine.chatCwd(c) : null),
    refs: { strip: (md) => media.stripRefs(md), parts: (md) => media.parts(md) },
    facts: fileFacts(),
    // Account pins (pins.ts): chat JSON `pin` and a project's `pin`.
    pins: {
      chat: (c) => pins.pinJson(new pins.Pins(store).of(c, store.repos().find((r) => r.id === c.repoId), accounts), pinName),
      project: (repo) => pins.pinJson(pins.projectPinned(new pins.Pins(store).project(store.repos().find((r) => r.id === repo)), accounts), pinName),
    },
    runSettings: {
      accounts: () => accounts,
      modelsFor: (k) => providers.staticModels(k),
      // The devices of Settings › Workspace; Tailscale's PCs and paired ones aren't offered from the phone yet.
      devices: () => loadRemote(store).devices.map((h) => h.id).filter((d) => scopeHasDevice(account.scope(), d)),
      setFast: (on) => {
        if (engine) engine.fast = on;
      },
    },
    commits: (c) => {
      const r = c.device !== "" || c.repoId === null ? null : store.repos().find((x) => x.id === c.repoId);
      const wt = r && c.home === "" ? (engine?.worktreeOf(c) ?? null) : null;
      const dir = wt !== null && existsSync(wt) ? wt : r ? repoDir(r) : null;
      if (dir === null || !existsSync(dir)) return null;
      return { ofText: (md) => commits.ofText(dir, md, () => hub.touch(c.id, false)), tokens: (t) => commits.tokens(t) };
    },
  });
  const deviceMemory = new DeviceMemory({
    devices: () => {
      const ids = new Set(loadRemote(store).devices.map((h) => h.id));
      return deviceList().filter(([h]) => ids.has(h.id));
    },
    harbors: () => ({ ids: [hub.mesh.me.id, ...hub.mesh.peers.keys()], names: [hub.mesh.me.name, hostname(), ...[...hub.mesh.peers.values()].map((p) => p.name)] }),
    read: (h, command) => sshOutput([...remotes.sshOpts(loadRemote(store), h), h.host, command]),
    turns: (device) =>
      engine
        ? [...engine.turns.keys()].flatMap((id) => {
            const c = engine?.chat(id);
            return c?.device === device ? [{ mark: memory.turnMark(hub.mesh.me.id, id), title: c.title }] : [];
          })
        : [],
  });
  const windowMesh = new WindowMesh({
    hub,
    mesh,
    devices: deviceMemory,
    replica,
    phone,
    env,
    chat: (id) => (engine ? engine.chat(id) : store.chat(id)),
    ownerName: () => account.ownerName(),
    ctx: ctxFor,
    uploadsDir,
    failover: { line: (c) => failover.line(c), send: (c, msg) => failover.send(c, msg), claim: (c, msg) => failover.claim(c, msg), picked: (c) => failover.picked(c), adopt: (c) => failover.adopt(c) },
  });
  // The hooks below run once the engine exists.
  const eng = (): Engine => {
    if (!engine) throw new Error("the engine isn't started");
    return engine;
  };
  // Computer use: always on here, but in a guest's chat; another PC's chats only from PCs signed in to this PC's account
  // (the directory's owner of their connection's key). A notification when an agent starts using the screen, and calls for another PC's screen
  // through the mesh.
  computer.setHost({
    sameAccount: (fp) => {
      const me = account.account()?.id ?? "";
      return me !== "" && accountOfKey(fp) === me;
    },
    started: (who, here) =>
      eng().host.notify?.(
        "computer",
        "computer-use",
        here ? `${who} is using your screen` : `${who} is using this PC's screen`,
        "An agent moves the mouse and types here (computer use). Move the pointer into the screen's top-left corner to stop it for a minute.",
      ),
    remote: (m, args, ctx) => machines.remoteComputer(m, args, ctx),
  });
  // Tabs that show some chats their own way (TabEngineCtx.chats): told of those chats' ended turns.
  const tabChats: TabChats[] = [];
  const host: HubHost = {
    tool: (chat, name, args) => secretTools.tool(chat, name, args) ?? checkoutTools.tool(chat, name, args),
    makeWorktree: (lead, branch, base) => checkoutTools.makeWorktree(lead, branch, base),
    computer: (chat, args) =>
      computer.call(args, {
        chatId: chat.id,
        title: chat.role === "sub" && chat.name !== "" ? chat.name : chat.title,
        access: chat.access,
        chatGid: chat.gid,
        project: chat.repoId === null ? "" : (eng().repo(chat.repoId)?.name ?? ""),
        notice: (t) => eng().notice(chat.id, "monitor", t),
      }),
    // A window's Engine shares the hub's accounts: one list, read again every minute and when usage is asked for.
    accounts: () => accounts,
    rediscover,
    changed: (chat) => {
      hub.touch(chat, true);
    },
    isForeign: (chat) => hub.mesh.foreign.has(chat),
    copyTurn: (chat) => replica.remote.get(chat) ?? null,
    hostname: () => hub.mesh.me.name,
    // Names the chat's own PC (a copy's home), as chatlink.rs `App::chat_link` did.
    chatLink: (c) => chatLinkOf(c.gid, homeName(c)),
    remoteSpec,
    hookBase: () => hookcert.publicBase() ?? funnel.base,
    offline,
    turnEnded: (id, stopped) => {
      prs.want(id, null);
      // Its session and work go up soon (continue anywhere): this PC may be switched off right after.
      cloud.soon();
      void meshTurns.afterTurn(id).catch(() => undefined);
      // Hub's tabs that show chats their own way (Persons' Person AI) hear of it too.
      for (const w of tabChats) {
        try {
          w.turnEnded(String(id), stopped);
        } catch (e) {
          console.error(`hub: a tab's turn hook failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    },
    quietUnread: (id) => tabChats.some((w) => w.quiet(String(id))),
    turnContext: (chat, remote) => meshTurns.context(chat, remote),
    adopt: (id, from) => meshTurns.adopt(id, from),
    ...meshTurns.hooks(),
    moving: (chat) => (move?.movingTo(chat) ?? null) !== null,
    hold: (chat, text, files, mentions) => move?.hold(chat, text, files, mentions) ?? false,
    prepare: (chat, prompt, files) => continueHere.prepare(chat, prompt, files),
    // A chat syncing: its turns (an agent's message, a wake-up) wait for the sync; people's changes are refused.
    syncing: (chat) => syncing.why(chat),
    afterSync: (chat, f) => syncing.after(chat, f),
    // A chat of a project that moved to another PC doesn't run in the folder it left here.
    missingFolder: (c) => projectMove?.movedLine(c) ?? folders?.goneLine(c) ?? projectClones.missingFolder(c),
    // A folder Harbor knew that's gone from its path is looked for first (moved or renamed), then cloned.
    holdForClone: (c, prompt, files) => (projectMove?.movedLine(c) ?? null) === null && ((folders?.hold(c, prompt, files) ?? false) || projectClones.holdForClone(c, prompt, files)),
  };
  // A window's Engine adds its own notifications; one the hub makes notifies through the hub.
  const own: Partial<EngineHost> = {
    keepMedia: (text, cwd) => media.keep(text, cwd),
    adoptMedia: (text, cwd, chat) => files.adoptFiles(media.adopt(text, cwd, chat), cwd, chat),
    noteTurn: (id, sub, failed, said) => {
      const c = eng().chat(id);
      if (!c) return;
      const project = c.repoId === null ? null : (eng().repo(c.repoId)?.name ?? null);
      notifier.noteTurn({ gid: c.gid, title: c.title, name: c.name, home: c.home, project }, sub, failed, said);
    },
    noteLimit: (id, account, waits, note) => notifier.noteLimit(eng().chat(id) ?? null, account, eng().accountLabel(account), waits, note),
    noteResumed: (id, account, text) => notifier.noteResumed(eng().chat(id) ?? null, account, eng().accountLabel(account), text, eng().limits.limitSettings().notify),
    notify: (kind, key, title, body, chat, url) => notifier.post(kind, key, title, body, chat ?? "", false, url ?? ""),
    seen: (id) => {
      const gid = eng().chat(id)?.gid ?? "";
      if (gid !== "") notifier.seenChat(gid);
    },
  };
  const voicePeers: dictate.Mesh<dictate.MeshPeer & { dest: Dest }> = {
    on: () => hub.mesh.on,
    me: () => ({ name: hub.mesh.me.name, id: hub.mesh.me.id }),
    peers: () => [...hub.mesh.peers.values()].filter((p) => p.online && p.fp !== "").map((p) => ({ id: p.id, name: p.name, online: p.online, dest: dest(p) })),
    known: () => [...hub.mesh.peers.values()].map((p) => ({ id: p.id, name: p.name, online: p.online })),
    http: (p, method, path, body, waitMs) => http(p.dest, method, path, body, waitMs),
    ...(speech ? { speech } : {}),
  };
  engine = o.engine ? o.engine(host, notes, voicePeers) : new Engine({ store, ...host, ...own });
  const live = engine;
  failover.start();
  const stopWhatsapp = o.whatsappKeep === true && !offline ? whatsapp.keep((n) => live.host.notify?.("whatsapp", n.key, n.title, n.body)) : () => {};
  const funnel = new Funnel(() => providers.which("tailscale") !== null, () => live.hookPort);
  const moveAccounts = (): MovePcAccount[] =>
    accounts.map((a) => ({
      id: a.id,
      claude: a.kind === "Claude",
      email: a.email,
      short: providers.short(a),
      configDir: a.configDir,
      usable: a.kind === "Claude" && providers.usable(a) && live.limits.blocked(a.id) === undefined && live.limits.ctl.overCap(a.id) === undefined,
      usage: live.limits.usageOf(a.id),
      kind: a.kind.toLowerCase(),
      // A switch to it by name (meshaccounts.ts): any provider that can run turns now.
      ready: providers.usable(a) && live.limits.blocked(a.id) === undefined && live.limits.ctl.overCap(a.id) === undefined,
    }));
  const mover = new MovePc({
    store,
    engine: live,
    mesh: hub.mesh,
    forward: (...a) => mesh.forward(...a),
    accounts: moveAccounts,
    home: home(),
    uploadsDir,
    get worktreeRoot() {
      return worktree.root(store);
    },
    overlays: () => overlays({ dataDir: dataDir(env) }),
    removeWorktree: (repo, dir) => worktree.remove(repo, dir),
    reindex: () => replica.reload(),
    adoptOff: (c) => (hub.mesh.on && hub.mesh.peer(c.home)?.online === true ? null : failover.adopt(c)),
    forget: (chat) => live.host.forgetWorkspace?.(chat),
    ownPc,
    limited: (c) => live.limitOf(c) !== null,
    arrived: (c, from) => meshTurns.arrived(c, { ...from, name: hub.mesh.nameOf(from.peer) }),
    shareLevel: (peer) => machines.levelFor(store, peer),
    accessOf: (kind) => {
      const k = providers.kindOf(kindLabel(kind));
      return k === undefined ? [] : providers.access(k).map((c) => c[0]);
    },
  });
  mover.load();
  move = mover;
  const moveScratch = join(dataDir(env), "move-scratch");
  const projectsChanged = () => {
    live.reload();
    hub.touch(null, true);
  };
  const pm = new ProjectMove({
    store,
    movepc: mover,
    mesh: hub.mesh,
    forward: (...a) => mesh.forward(...a),
    home: home(),
    scratch: moveScratch,
    running: (id) => live.running(id),
    icon: (repo) => (existsSync(favicon.customPath(repo)) ? ProjectMove.iconBytes(favicon.customPath(repo)) : null),
    touch: projectsChanged,
  });
  pm.load();
  projectMove = pm;
  const receiver = new ProjectReceiver({
    meName: () => hub.mesh.me.name,
    home: home(),
    kv: store,
    scratch: moveScratch,
    repos: () => store.repos().map((r) => ({ id: r.id, name: r.name, dir: repoDir(r), remote: r.remote, left: movedProject(store, r.id, repoDir(r)) !== null })),
    manifest: (dir) => manifestOf(scanFolder(dir)),
    // What stood for the project here before: its copies' entry, or (it came back) the one it left.
    dropStale: (path, keep, peer) => {
      const chats = store.chats();
      for (const r of store.repos()) {
        if (repoDir(r) === keep || chats.some((c) => c.repoId === r.id)) continue;
        const left = movedProject(store, r.id, repoDir(r));
        const back = left !== null && left.pc === peer && left.dir === path;
        if (!back && (r.path !== path || existsSync(repoDir(r)))) continue;
        store.removeRepo(r.id);
        store.set(`project_moved:${r.id}`, "");
        windowProjects?.removed(r.id);
      }
      projectsChanged();
    },
    addProject: (dir, name, remote) => {
      const known = store.repos().find((r) => repoDir(r) === dir);
      const id = known ? known.id : addFolder(store, dir, remote, env.HOME ?? homedir());
      if (remote !== "" && (known || store.repos().find((r) => r.id === id)?.remote === "")) store.setRepoRemote(id, remote);
      if (name !== "") store.setRepoName(id, name);
      store.set(`project_moved:${id}`, "");
      projectsChanged();
      windowProjects?.icon(id, true);
      return id;
    },
    settle: (repo, st) => {
      if (st.name !== "") store.setRepoName(repo, st.name);
      const byGid = (g: string) => store.chats().find((c) => c.gid === g && c.home === "");
      const main = st.main === "" ? undefined : byGid(st.main);
      if (main && main.repoId === repo) store.setMainChat(repo, main.id);
      if (st.settled > 0) {
        store.settleProject(repo, true, st.settled);
        store.set(`project_settled:${repo}`, JSON.stringify(st.settledChats.flatMap((g) => byGid(g)?.id ?? [])));
        windowProjects?.settled(repo, true);
      }
      if (st.snooze * 1000 > Date.now()) {
        let all: Record<string, unknown> = {};
        try {
          all = JSON.parse(store.get("snoozed") ?? "{}") as Record<string, unknown>;
        } catch {
          // none
        }
        all[`r${repo}`] = st.snooze;
        store.set("snoozed", JSON.stringify(all));
      }
      const icon = iconFile(moveScratch, st.icon);
      if (icon !== null) {
        if (favicon.setCustom(repo, icon)) windowProjects?.icon(repo, false);
        rmSync(icon, { force: true });
      }
      projectsChanged();
      return null;
    },
  });
  receiver.load();
  // A project can't be limited as a chat can (its own chats here use its files and settings): only from the owner's own PCs.
  const notOwn = err(403, "This PC takes projects only from its owner's own PCs. A chat can still be moved here: it runs with a guest's limits");
  mesh.d.project = {
    route: async (peer, sub, body, fp) => (ownPc(peer, fp) ? receiver.route(peer, sub, body) : notOwn),
    piece: async (peer, m, st, seq, data, fp) => (ownPc(peer, fp) ? receiver.piece(peer, m, st, seq, data) : notOwn),
  };
  const runOn = new RunOn({
    store,
    engine: live,
    mover,
    remotes,
    meshOn: () => hub.mesh.on,
    hosts: () => [...hub.mesh.peers.values()],
    me: () => ({ name: hub.mesh.me.name, hostname: hostname() }),
    accounts: () => accounts,
    remoteSpec,
    dataDir: dataDir(env),
    home: home(),
    overlays: () => overlays({ dataDir: dataDir(env) }),
    ram: () => ramMeter.mb(),
    scope: () => account.scope(),
  });
  mover.relocate = (chat, pc, auto) => runOn.relocate(chat, pc, auto);
  phone.d.relocate = { why: (chat, to) => runOn.why(chat, to), relocate: (chat, to) => runOn.relocate(chat, to) };
  phone.d.auto = { pick: (kind) => runOn.autoPick(kind), resolve: (device, kind) => runOn.resolve(device, kind), mark: (gid, place) => runOn.markAuto(gid, place), label: (c, here) => runOn.autoLabel(c, here), relocate: (chatId, kind) => runOn.relocateAuto(chatId, kind), why: (chatId, kind) => runOn.autoWhy(chatId, kind) };
  phone.d.failover = {
    line: (c) => failover.line(c),
    send: (c, msg, to, sendHere) => failover.send(c, msg, to, sendHere),
    claim: (c, msg, sendHere) => failover.claim(c, msg, sendHere),
    draft: (repo) => failover.draft(repo),
    startedNotice: (chat, off) => failover.startedNotice(chat, off),
    adopt: (c) => failover.adopt(c),
  };
  // Run anywhere: another of this account's PCs takes one of this PC's chats. Not while it runs, waits or has messages
  // queued here (those go on here, and the other PC sends its message here); else its session and work go up first.
  phone.d.handoff = (c, to) => failover.handoff(c, to);
  phone.d.syncing = (id) => syncing.why(id);
  phone.d.move = { targetsJson: (chat) => mover.targetsJson(chat), movePc: (chat, pc, want) => mover.movePc(chat, pc, false, want ?? null) };
  phone.d.engine = {
    linkContext: (id, text, src, by) => live.linkContext(id, text, src, by),
    running: (id) => live.running(id),
    runningSince: (id) => live.runningSince(id),
    transcript: (id) => live.transcript(id),
    send: (id, text, opts) => live.send(id, text, opts),
    stop: (id) => live.stop(id),
    queued: (id) => live.queued(id),
    takeQueue: (id) => live.takeQueue(id),
    queueJson: (id) => live.queueJson(id),
    steering: (id) => live.steering(id),
    followDefault: () => live.followDefault(),
    held: (id) => live.queue.held.has(id),
    newThread: (repo, first, sel) => live.newThread(repo, first, sel),
    reload: () => live.reload(),
    worktreeOf: (id) => {
      const c = store.chat(id);
      return c ? live.worktreeOf(c) : null;
    },
    queuePromote: (id, q) => live.queuePromote(id, q),
    queueMove: (id, q, to) => live.queueMove(id, q, to),
    queueUpdate: (id, q, text, mentions, editing, from) => live.queueUpdate(id, q, text, mentions, editing, from),
    queueRemove: (id, q) => live.queueRemove(id, q),
    queueResume: (id) => live.queueResume(id),
    recap: (id) => live.recaps.shownFor(id),
    unread: (id) => live.unread.has(id),
    failed: (id) => live.failed.has(id),
    limited: (id) => live.limits.paused.has(id),
    opened: (id) => live.opened(id),
    subsQueued: (lead) => live.subsQueued(lead),
    queuedCount: (id) => live.queuedCount(id),
    mainChat: (repo) => live.mainChat(repo),
    forksOf: (id) => live.forksOf(id),
    wait: (id) => waitJson(live, id, Date.now(), asksNow()),
    switchAccount: (id, to, opts) => live.switchAccount(id, to, opts),
    pickedByHand: (id, to) => live.pickedByHand(id, to),
    pinChanged: (id) => live.pinChanged(id),
    chat: (id) => live.chat(id),
  };
  live.reattachTurns();
  // Processes the agents started before a restart: their exits still wake them (and they wait on them
  // meanwhile). A copy of someone's data (offline) leaves them to that data's own Harbor.
  if (!offline) live.adoptProcs();
  live.limits.load();
  let engineTimer: ReturnType<typeof setTimeout> | null = null;
  let profileAt = 0;
  const engineTick = () => {
    const next = live.tick();
    if (!offline) {
      prs.sweep((c) => live.worktreeOf(c) !== null);
      worktrees.tickMoves();
      cleaner?.tick();
      profileFull = Date.now() - profileAt >= 10_000;
      if (profileFull) profileAt = Date.now();
      detectNow();
    }
    engineTimer = setTimeout(engineTick, Math.min(Math.max(next ?? 1000, 50), 1000));
  };
  engineTick();
  let providerPopup: (text: string) => void = () => {};
  // Provider CLIs (Claude Code, Codex) stay on their latest version by themselves, between turns; what changed is told once.
  const providerUpdater = provupdate.configureUpdates(() => { rediscover(); hub.touch(null, true); }, (tool) => live.idleFor(tool), (done) => {
    const text = provupdate.updatedText(done, hub.mesh.me.name === "" ? hostname() : hub.mesh.me.name);
    // Kept for phones; the window (when there is one) pops it up here.
    notifier.post("pc", `providers:${hub.mesh.me.id}`, text, "", "", false);
    providerPopup(text);
  });
  /** Persons, Collector and Routine calls of the owner's phones, passed to the owner's PC with that tab's data when
   *  this one has none (tabrelay.ts). */
  const tabRelay = new TabRelay({
    peers: () => (hub.mesh.on ? [...hub.mesh.peers.values()].filter((p) => ownPc(p.id, p.fp)) : []),
    here: (method, path) => callHere(method, path),
    forward: (peer, method, path, body, query, acct) => {
      const p = hub.mesh.peer(peer.id);
      if (!p?.online) return Promise.resolve(err(503, `${peer.name} is off or out of reach: try again in a moment`));
      const b = typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
      return mesh.forward(dest(p), p.name, method, path, b, [], [hub.mesh.me.name, "", "", "phone", "", acct], null, query);
    },
    upload: async (peer, id) => {
      const p = hub.mesh.peer(peer.id);
      const f = resolveUpload(uploadsDir, id);
      if (!p?.online || f === null) return null;
      try {
        const [st, v] = await http(dest(p), "POST", `/mesh/v1/upload?name=${encodeURIComponent(basename(f))}`, { ctype: "application/octet-stream", data: new Uint8Array(readFileSync(f)) }, 60_000);
        const got = typeof v === "object" && v !== null ? (v as Record<string, unknown>).id : null;
        return st === 201 && typeof got === "string" ? got : null;
      } catch {
        return null;
      }
    },
  });
  /** This PC's owner's calls: the tabs' routes, and their phones' notifications of people's messages. */
  const ownersOwn = (call: Pick<Call, "token" | "local" | "from">): boolean => ownersCall(call, { tokens: hub.tokens, me: account.account()?.id ?? "", paired: (fp) => pairing.byKey(fp) !== null });
  const route = async (call: Call): Promise<Reply> => {
    const updated = await updateRoute(o.updater ?? null, call, store);
    if (updated !== null) return updated;
    if (ownersOnly(call) && !ownersOwn(call))
      return err(403, call.from !== undefined ? `Not through another PC: only ${hub.mesh.me.name || hostname()} itself and its owner's own phones can do this` : `Only ${hub.mesh.me.name || hostname()} and its owner's own phones can do this`);
    if (movesOut(call) && !ownersOwn(call) && !(call.from !== undefined && ownPc(call.from.peer, call.from.fp ?? "")))
      return err(403, `Only ${hub.mesh.me.name || hostname()}'s owner can move its chats and projects to another PC, on it, their own phones or their own PCs`);
    const at = `${call.method} ${call.path.join("/")}`;
    if (at === "GET v1/voice") return ok(JSON.parse(JSON.stringify(dictate.status(hub.mesh.me.name))));
    if (at === "PUT v1/voice/settings") {
      const b = typeof call.body === "object" && call.body !== null && !Array.isArray(call.body) ? (call.body as Record<string, unknown>) : {};
      // Stored here too: the kv is read again every 15 s, with or without a window to save it.
      if (typeof b.cleanup === "boolean") store.set(dictate.CLEANUP_KEY, b.cleanup ? "1" : "0");
      dictate.set({ ...(typeof b.cleanup === "boolean" ? { cleanup: b.cleanup } : {}), ...(typeof b.keep_loaded_min === "number" && Number.isInteger(b.keep_loaded_min) && b.keep_loaded_min >= 0 ? { keepMin: b.keep_loaded_min } : {}) }, true);
      dictate.setWords({ ...(typeof b.commands === "boolean" ? { commands: b.commands } : {}), ...(Array.isArray(b.dictionary) ? { dict: dictwords.parse(b.dictionary) } : {}) }, true);
      return ok(JSON.parse(JSON.stringify(dictate.status(hub.mesh.me.name))));
    }
    // Hub's pairing: a code for `hub pair`, the paired phones and removing one, all for this PC alone (its window and
    // control socket), and whatever is added here. A phone uses its code at POST /v1/pair (api.ts).
    if (/^v1\/pair(\/|$)/.test(call.path.join("/")) && !localCall(call)) return err(403, "only on this PC");
    if (at === "POST v1/pair/start" || at === "GET v1/pair/devices" || at === "POST v1/pair/revoke") {
      if (at === "GET v1/pair/devices") return ok(asJson({ devices: pairing.devices().map((d) => ({ fp: d.fp, name: d.name, created: d.created })) }));
      if (at === "POST v1/pair/revoke") {
        const b = typeof call.body === "object" && call.body !== null ? (call.body as Record<string, unknown>) : {};
        return ok({ removed: pairing.revoke(typeof b.fp === "string" ? b.fp : "") });
      }
      const c = pairing.start();
      const info = { name: hub.mesh.me.name === "" ? hostname() : hub.mesh.me.name, id: hub.mesh.me.id, fp: id.fp, addrs: pairAddrsHere(), code: c.code };
      return ok(asJson({ ...info, port, expires_ms: c.expires_ms, link: pairLink(info) }));
    }
    if (at === "POST v1/voice/cleanup") {
      const b = typeof call.body === "object" && call.body !== null && !Array.isArray(call.body) ? (call.body as Record<string, unknown>) : {};
      return ok({ text: await dictate.cleanupText(typeof b.text === "string" ? b.text : "") });
    }
    // Hub's tabs (Persons, Routine…): `v1/<tab>/…`, before the phone routes. They are this PC's owner's alone (guest.ts):
    // a new tab's routes are too, with nothing for it to do.
    const conn = await connections.route(call);
    if (conn !== null) return conn;
    // The agents' account tools (Persons' `agent/…` routes, `hub app discord` and `hub app gmail`): this PC's own chats'
    // alone, over its control socket. A guest's chat, a limited one or another PC's gets none (guest.ts).
    if (call.path[0] === "v1" && call.path[1] === "persons" && call.path[2] === "agent") {
      if (call.local !== true) return err(403, "Only this PC's own chats use its accounts' tools");
      const chat = typeof call.body === "object" && call.body !== null ? (call.body as { chat?: unknown }).chat : undefined;
      if (typeof chat === "number") {
        const c = store.chat(chat);
        if (c === undefined || hub.mesh.foreign.has(chat) || live.limitOf(c) !== null) return err(403, "This chat gets no account tools: it's a guest's, limited, or not this PC's own. Tell the user.");
      }
    }
    // The owner's phone, here when this PC's Persons, Collector or Routine has no data: the owner's PC that has it
    // answers (tabrelay.ts).
    if (relayTab(call.path) !== null && call.from === undefined && !localCall(call) && ownersOwn(call)) {
      const r = await tabRelay.route(call, account.account()?.id ?? "");
      if (r !== null) return r;
    }
    if (call.path[0] === "v1" && TAB_ENGINES.some((t) => t.id === call.path[1])) {
      if (!ownersOwn(call) && !tabRelayed(call, { me: account.account()?.id ?? "", ownPc })) return err(403, `Only ${hub.mesh.me.name || hostname()}'s owner can use this here. If this phone is theirs, sign in on it with the same account as the PC, or pair it (run \`hub pair\` there)`);
    }
    for (const t of TAB_ENGINES) {
      const r = await t.route(call);
      if (r !== null) return r;
    }
    return (await services?.routePhone(call)) ?? phone.route(call);
  };
  phoneRoute = route;
  // Hub's tabs start once the routes they may call exist (a tab's failure is logged, never the hub's).
  const callHere = (method: string, path: string, query: Record<string, string> = {}, body: unknown = null): Promise<Reply> =>
    route({ method, path: path.split("/").filter((x) => x !== ""), query: Object.entries(query), body, token: "", device: "", global: false, local: true });
  for (const t of TAB_ENGINES) {
    const dir = join(dataDir(env), t.id);
    try {
      mkdirSync(dir, { recursive: true });
      // A tab's notification goes the way the engine's own do: the window's (popup and phones) when there's one.
      const notify = (key: string, title: string, body: string): void => {
        const post = engine?.host.notify ?? own.notify;
        post?.(t.id, `${t.id}:${key}`, title, body);
      };
      // One of Hub's own kinds (Settings › Notifications), opening a web page: SpokEnvios' alerts.
      const alert = (kind: string, key: string, title: string, body: string, url: string): void => {
        const post = engine?.host.notify ?? own.notify;
        post?.(kind, key, title, body, "", url);
      };
      await t.start?.({ store, dir, env, changed: () => hub.touch(null, true), log: (line) => console.error(`hub: ${t.id}: ${line}`), call: callHere, chats: (w) => void tabChats.push(w), notify, alert, notePerson: (p) => notifier.notePerson(p), seenPerson: (id) => notifier.seenPerson(id) });
    } catch (e) {
      console.error(`hub: the ${t.id} tab didn't start: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const apk = () => apkInfo()?.path ?? null;
  // A recording to text the way this PC dictates (its voice host, cleanup and commands): a phone's, or `harbor api`'s.
  const transcribeHere = async (wav: Uint8Array, q: [string, string][], from: string): Promise<Reply> => {
    const get = (k: string) => q.find(([x]) => x === k)?.[1] ?? null;
    const langQ = get("lang");
    const lang = langQ === null || langQ === "" || langQ === "default" ? voice.config()[0] : langQ;
    try {
      const d = await dictate.transcribe(voicePeers, voice.wavSamples(wav), lang, { cleanup: get("cleanup") === "1" || (get("cleanup") !== "0" && dictate.cleanupOn()), commands: get("commands") === "1", localOnly: get("local") === "1", from });
      const v: Record<string, string | boolean> = { text: d.text, host: d.host };
      if (d.send) v.send = true;
      if (d.raw !== null) v.raw = d.raw;
      if (d.warn !== undefined) v.warn = d.warn;
      return ok(v);
    } catch (e) {
      return err(409, e instanceof Error ? e.message : String(e));
    }
  };
  api = new Api({
    hub,
    id: () => id,
    uploadsDir,
    route,
    owners: ownersOwn,
    account: hubPhoneAuth(pairing.auth(), STANDALONE ? null : account.phoneAuth()),
    pair: (code, fp, name) => {
      const r = pairing.pair(code, fp, name);
      if (!r.ok) return r;
      hub.touch(null, true);
      return { ok: true, token: r.token, pc: asJson({ id: hub.mesh.me.id, name: hub.mesh.me.name === "" ? hostname() : hub.mesh.me.name, fp: id.fp, port, addrs: pairAddrsHere() }) };
    },
    pairedKey: (fp) => pairing.byKey(fp),
    unpair: (fp) => {
      const gone = pairing.revoke(fp);
      if (gone) hub.touch(null, true);
      return gone;
    },
    appInfo: () => ({ version_code: apkInfo()?.code ?? 0, url: "/app.apk", hub: o.updater ? asJson(o.updater.info()) : null }),
    apk,
    // Hub's phone app over the air: what this installed Hub built from `hub` and serves (phoneota.ts).
    ...(otaDir !== null ? { phoneOta: { file: (n: string) => phoneOta.servedFile(otaDir, n), wait: async (have: number, ms: number) => asJson(await phoneOta.waitOffer(otaDir, have, ms)) } } : {}),
    ...(o.preview ? { previewFile: (kind: string, id: string) => o.preview?.file(kind, id) ?? null } : {}),
    mesh: (p, q, r) => mesh.serve(p, q, r),
    meshAdmitted: (p, q) => mesh.admitted(p, q),
    relay: (p, q, r, w) => relayServe({ hub, myFp: () => id.fp, isPhone: (pp, rq) => { try { return api?.caller(pp, rq).level === null; } catch { return false; } } }, p, q, r, w),
    hubs: () => mesh.hubs(),
    forwardLease: (...a) => mesh.forwardLease(...a),
    // Another PC's chat: its images and videos are that PC's files, fetched from it.
    homeImage: (chat, path, max) => mesh.homeImage(chat, path, max),
    homeMedia: (chat, path, range) => mesh.homeMedia(chat, path, range),
    homeFile: (chat, path, range) => mesh.homeFile(chat, path, range),
    // A file a reply attached (`[name](path)`, media's files.ts): only its kept copy in the chat's uploads.
    // Or a file a user's message was sent with: only one a message of that chat, which runs here, really names.
    fileCheck: async (path, chat, owner) => {
      if (files.servable(path)) return (await files.fileWait(path)) ? null : "it's gone from this PC";
      const own = chat !== null && store.chat(chat)?.home === "";
      return files.sentWhy(path, own && (engine ? engine.itemsOf(chat) : store.items(chat)).some((it) => it.kind === "user" && it.files.includes(path)), owner);
    },
    image: (path, max) => media.imageAnswer(path, max),
    mediaCheck: (path) => {
      const c = media.check(path);
      return c.ok ? null : c.error;
    },
    mime: (path) => media.mime(path),
    located: (path) => media.located(path),
    mediaWait: (path) => media.waitFor(path, 20_000),
    transcribe: (wav, q) => transcribeHere(wav, q, "a phone"),
    reached: (ip) => portmap.reached(ip),
    env,
  });
  services = await startServices({ store, hub, mesh, guestOf: (call) => phone.guestOf(call), engine: live, version: o.version, env, versionsOwn: () => ({ update: versionsOwn().update, served: versionsOwn().served }), account, composer: () => catalog.defaults(), accounts: () => accounts, ...(offline ? { hookPort: false as const } : o.hookPort === undefined ? {} : { hookPort: o.hookPort }) });
  if (!offline) void funnel.check();
  // HARBOR_OFFLINE_LISTEN=1 (a check of an offline copy, e.g. Person Hub's engine check): the phone API listens
  // anyway (on HARBOR_LISTEN), with no mesh.
  if (!offline || env.HARBOR_OFFLINE_LISTEN === "1") {
    const bound = await api.listen();
    hub.net = { addrs: addrs(), bound, error: hub.net.error };
    if (!offline && !STANDALONE) mesh.start();
    // Hub without its account service shares chats with no PC: nothing may read "on" as a mesh to go to.
    if (STANDALONE) hub.mesh.on = false;
  }
  // HARBOR_NO_DISCOVERY: a test hub neither hears nor answers the PCs on the network.
  const disc = offline || STANDALONE || env.HARBOR_NO_DISCOVERY !== undefined ? null : await discoverStart({ shared: hub.mesh, me: () => ({ id: hub.mesh.me.id, name: hub.mesh.me.name, fp: id.fp, port, version: o.version, on: hub.mesh.on }) });
  // Phones away from home come through a port forward set by hand on the router (kv `net_forward`, `hub net forward`):
  // its public address is looked up and given to phones (the directory, pairing links), and Hub also listens on the
  // forward's port when it isn't its own (this PC's router forwards Harbor's 47930). Hub asks the router for a mapping
  // (UPnP, NAT-PMP, PCP) only with HUB_PORTMAP=1.
  const reachable = env.HARBOR_LISTEN === undefined && !offline;
  const stopMap = reachable ? portmap.start(port, () => env.HUB_PORTMAP === "1") : () => {};
  let alsoPort: number | null = null;
  let alsoFailed = "";
  const listenForward = (): void => {
    if (!reachable) return;
    const n = Number(store.get("net_forward")?.trim() ?? "");
    const want = Number.isInteger(n) && n > 0 && n < 65536 && n !== port ? n : null;
    if (want === alsoPort) return;
    alsoPort = want;
    void (api?.listenAlso(want) ?? Promise.resolve(null)).then((e) => {
      if (e === null) return;
      // Taken (Harbor runs here): tried again on the next tick, said once.
      if (alsoPort === want) alsoPort = null;
      if (e !== alsoFailed) process.stderr.write(`hub: the port forward's port: ${e}\n`);
      alsoFailed = e;
    });
  };
  listenForward();
  // The speech model comes by itself, so the first dictation (here, or from a phone or PC that picks this one) needn't wait.
  const stopSpeech = env.HARBOR_LISTEN === undefined && !offline ? voice.keepParakeet() : () => {};
  // The voice keys this PC's own (cleanup, Transcribe on) are read again now and then: a change written
  // to the database from outside (another tool, a fix by hand) applies without a restart.
  const voiceKv = setInterval(() => dictate.loadFrom(store), 15_000);
  voiceKv.unref();
  // Uses of keys whose time is up end (not on a copy of someone's data: nothing acts on its own there).
  if (!offline) secretTools.start();
  const signIn = env.HARBOR_TEST_NO_SIGNIN === undefined && !offline && !STANDALONE && existsSync(join(state, "account.json"));
  signedIn = () => signIn && account.account() !== null;
  // Until the first read of the workspace cloud, its chats here may be older than theirs elsewhere: they sync.
  if (signIn) syncing.boot();
  if (signIn) account.start();
  // Shots and previews: chats shown syncing ("all": every one) for an hour.
  const fakeSync = env.HARBOR_FAKE_SYNCING ?? "";
  if (fakeSync !== "") {
    const ids = fakeSync === "all" ? store.chats().map((c) => c.id) : fakeSync.split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0);
    for (const id of ids) syncing.hold(id, "bringing its session and work from another PC", 3_600_000);
  }
  folders?.start();
  const tick = setInterval(() => {
    hub.enabled = true;
    if (!offline) providerUpdater.tick();
    listenForward();
    const a = addrs();
    if (JSON.stringify(a) !== JSON.stringify(hub.net.addrs)) {
      hub.net = { ...hub.net, addrs: a };
      hub.touch(null, true);
      disc?.announceNow();
    }
    hub.prunePhones(store);
    if (hub.tokensDirty) {
      hub.tokensDirty = false;
      saveTokens(store, hub.tokens);
    }
    hub.rememberPhones(store);
    hub.saveDrafts(store);
    replica.reload();
    if (o.updater) for (const p of hub.mesh.peers.values()) o.updater.peerNews(p.update);
  }, 10_000);
  const refresh = setInterval(rediscover, 60_000);
  const checkProviders = () => { if (!offline) for (const tool of ["claude", "codex"] as const) void providerUpdater.check(tool); };
  checkProviders();
  const providerCheck = setInterval(checkProviders, 6 * 3600_000);
  providerCheck.unref();
  return {
    store,
    hub,
    api,
    mesh,
    phone,
    engine: live,
    connections,
    spokenvios: enviosHost,
    move: mover,
    projectMove: pm,
    runOn,
    failover,
    cloud,
    syncing,
    sharedAccounts: sharedNow,
    windowMesh,
    answerAsk: (id, body) => {
      try {
        secretTools.answer(id, body);
        return "";
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    },
    setBusyIn: (f) => {
      busyIn = f;
    },
    setWindowProjects: (p) => {
      windowProjects = p;
    },
    setProviderPopup: (t) => {
      providerPopup = t;
    },
    funnel,
    prs,
    account,
    moves,
    devices: () => {
      const me = hub.mesh.me;
      const peers = [...hub.mesh.peers.values()];
      const served = apkInfo()?.code ?? 0;
      const [pcs] = gatherVersions({ me, hostname: me.name, meshOn: hub.mesh.on, peers, version: o.version, update: versionsOwn().update, paired: [], local: [], elsewhere: [], served });
      return { list: pairedDevices(hub, pcs), served };
    },
    deviceEnv: { hub, peer: (key) => hub.mesh.peers.get(key) ?? null },
    deviceHost: (d) => {
      if (isPhoneDevice(d)) return null;
      // This PC: its own shell and files, no ssh.
      if (d.here) return { shell: [], ssh: [] };
      // surface.rs device_host: as Settings › Workspace knows it, else the PC with the defaults.
      const cfg = loadRemote(store);
      const h = remotes.find(cfg, remotes.tailnetCached(), d.key) ?? newHost({ id: d.key, name: d.name, host: d.ip, bridge: true });
      return { shell: remotes.shellArgv(cfg, h, null), ssh: deviceSshArgs(remotes, cfg, h) };
    },
    services,
    projectPlace: (repo) => projectClones.place(repo),
    call: (method, path, query = {}, body = null) => route({ method, path: path.split("/").filter((x) => x !== ""), query: Object.entries(query), body, token: "", device: "", global: false, local: true }),
    transcribe: (wav, query = {}) => transcribeHere(wav, Object.entries(query), "hub api"),
    newWorktree: {
      make: (repo, base, about) => newWorktree.make(repo, base, about),
      attach: (chat, made) => newWorktree.attach(chat, made),
      discard: (repo, made) => newWorktree.discard(repo, made),
    },
    stop: async () => {
      // What the last turns left goes up first (another PC goes on with it while this one is off).
      await cloud.flush(3000);
      syncing.stop();
      clearInterval(tick);
      folders?.stop();
      // Pull request lookups still out (git, gh) would land on a closed store.
      prs.stop();
      secretTools.stop();
      // Turns still starting would land on a closed store: they're left to their runners, as the running ones below.
      live.close();
      hub.onDrafts = null;
      if (draftsTimer !== null) clearTimeout(draftsTimer);
      hub.saveDrafts(store);
      if (engineTimer) clearTimeout(engineTimer);
      for (const [id, r] of live.turns) {
        live.persist(id);
        r.turn?.release();
      }
      clearInterval(refresh);
      clearInterval(providerCheck);
      services?.stop();
      stopWhatsapp();
      stopSettled();
      mesh.stop();
      disc?.stop();
      stopMap();
      stopSpeech();
      clearInterval(voiceKv);
      for (const t of TAB_ENGINES) await Promise.resolve(t.stop?.()).catch(() => {});
      speech?.stop();
      if (signIn) await account.stop();
      api?.close();
    },
  };
}

