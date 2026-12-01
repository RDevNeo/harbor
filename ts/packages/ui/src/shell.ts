import * as switchTrace from "./switchtrace.ts";
import { deviceWorkspace } from "./logic/devices.ts";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { desktop as osDesktop } from "@harbor/os";
import { basename, isAbsolute, join } from "node:path";
import * as slint from "slint-ui";
import { type Account, chatpr, git, type Kind, memory, patches, providers, recap, waiting, Work } from "@harbor/agents";
import { ByteLru, type Chat, dataDir, githead, hot, type Item, limits, malloc, now, parseAccess, pins, repoDir, secrets, sidebartree } from "@harbor/store";
import { accountOn, attachments, type Card, chatOwner, AUTO_DEVICE, isChatLink, isSharedId, kindLabel, RESUME_TEXT, type SharedAccount, sharedTarget, sharedTip, type ChatLinkWorld, chatLinkTarget, clearDeviceTransfers, openChatLink, deviceCanSend, deviceDownloadsDir, deviceHumanSize, deviceIsImage, type DeviceSendEnv, type DeviceSendKind, deviceSend, type DeviceTransfer, FileBrowser, isPhoneDevice, type PairedDevice, sendMenuNote, spawnLocal, transferStatus } from "@harbor/net";
import * as cardsModule from "./cards.ts";
import { EARLIER, earlier, forget, newOpened, type Opened, PAGE, trim, userText } from "./cards.ts";
import { WarmChats } from "./logic/warmchats.ts";
import { syncRows } from "./modelsync.ts";
import { byteAt, charAt, ComposerMenus, type MenuContext, pressOf, resumeKind, transcriptKey } from "./composer.ts";
import { add as addMention, chipHead, chipSnippet, chipTip, excerptOf, isChat, type Mention, mentionAgent, mentionFromJson, mentionOf, noteHint, SelectionButton } from "./logic/mentions.ts";
import { type HarborCommand, personalDir } from "./logic/slash.ts";
import { forkable } from "./logic/fork.ts";
import { MeshChat, type ShellMesh } from "./logic/meshchat.ts";
import { DraftSync } from "./logic/shareddraft.ts";
import { type ComposerEntry, type Composers, COMPOSERS_KEY, Debounce, fresh, type HubSnap, keptJson, LATE_KEY, type PaneSnap, type PaneTab, parseKept, parseResume, parseSnapshot, RESUME_KEY, RESUME_REFRESH_MS, SAVE_MS, snapshotJson, type UiSnapshot } from "./logic/uistate.ts";
import { updateToast } from "./logic/hubseam.ts";
import { type Invite, inviteCard } from "./logic/invitecard.ts";
import { initials, popRows, popStart, popStep, type PopRow as ProjRow, tint } from "./logic/projectpop.ts";
import { type Bar, type BarChip, branchClick, renameBranchNote, renameFolderNote, workBar, type WsInfo, type WsMarker, type WsPr, wsClick } from "./logic/workbar.ts";
import { type Item as PaletteItem, paletteItems } from "./logic/palette.ts";
import { busOf } from "./pages/bus.ts";
import { type Page, type PageHub, PageHost } from "./pages/host.ts";
import { TAB_UIS, type TabCtx } from "./tabs/index.ts";
import { tabFromSlug } from "./logic/pages.ts";
import { type SettingsView } from "./pages/settings.ts";
import { isImage } from "./logic/images.ts";
import { Keys, retypeEvents, textKey, type FieldKind, label as keyLabel } from "./logic/keys.ts";
import { Zoom } from "./logic/zoom.ts";
import { headerClick, shortElapsed as stripElapsed, stripView } from "./logic/agentstrip.ts";
import { richTip } from "./logic/tips.ts";
import { type MemFigure, MemWatch } from "./memwatch.ts";
import { PatchBar } from "./patchbar.ts";
import { HotDev, hotDir, shareHost, tsRoot } from "./hotdev.ts";
import { type AskCardData, askAnswer, askCard, copyCards } from "./logic/askcards.ts";
import type { PatchChipData } from "./logic/patchchips.ts";
import type { PcCard } from "./logic/mempop.ts";
import { fakeMemory } from "./fakememory.ts";
import { localHm, until } from "./logic/team.ts";
import { agentCard, agentSettled, earlierChats, loadMarks, mark, saveMarks, teamAgents, webhookCard } from "./logic/teamui.ts";
import { control } from "@harbor/mcp";
import { Data, mentionOf as fromStore } from "./data.ts";
import { web } from "./logic/weburl.ts";
import { gridSize } from "./logic/terminal.ts";
import { selectionAt } from "./markdown.ts";
import { type Dock, Surfaces, tabTitle } from "./surface.ts";
import { Terminal } from "./terminal.ts";
import { ICONS, type IconName } from "./icons.ts";
import { ModalOpacity } from "./modalopacity.ts";
import { ago, tilde } from "./logic/app.ts";
import { EscHold, usageRows } from "./logic/usagepop.ts";
import { PIN_LABEL, projectMenu, projectMoveTitle, type ProjectAct, REMOVE_PROJECT, RENAME_PROJECT, SHARE_LABEL, SHARE_NOTE } from "./logic/projectmenu.ts";
import { chipPin, type PinAct, pinNotice, pinRows } from "./logic/pinmenu.ts";
import { agoLabel, carriedProjects, chatIdle, dragChat, FOLDED_KEY, foldedOf, foldedStatus, foldToggled, chatWorkspace, filteredTree, inWorkspaces, projectWorkspace, type MoveItem, shareMark, sharedWith, type ShareItem, parseSnooze, parseSidebarWidth, picked, SIDEBAR_W_KEY, type Status, ownStatus, projectIdle, projectInitial, sidebarList, sidebarOrder, snoozedLabel, snoozePresets, snoozePreview, reordered, stepRow, toggled, tree, type Workspace } from "./logic/sidebar.ts";
import { clashingNames, draftPlaceLine, type Place, placeHint, placeLine } from "./logic/projectplace.ts";
import { chatTitles, defuse, dropFile, erase, eraseSpans, imageCount, imagesFollow, pastedCopy, shiftImages, withPicked, writeImage } from "./logic/usertext.ts";
import { kindOfAccount, type Pixels, providerLogo } from "./logos.ts";
import { MediaRows } from "./mediarows.ts";
import { paneTitle } from "./logic/splitpanes.ts";
import { type PaneInfo, type PaneTarget, SplitPanes } from "./splitrun.ts";
import { addFiles, pastedImage, pickFiles } from "./attach.ts";
import { Attached, sameFile } from "./attachthumbs.ts";
import { FileCards, type CardFile, type FileFrom, type FileHost } from "./filecards.ts";
import { VideoPane } from "./videopane.ts";
import { emptyText, Favorites, type PickerLook, type PickerState, pickerRows, railStep, railTip, type Row, workspaceLine } from "./picker.ts";
import { runLoop } from "./loop.ts";
import { scripted } from "./script.ts";
import { parseMode, pinnedMode, toggledMode, token } from "./theme.ts";
import { type AgentRow, type AskRow, type AppWindow, blankStatus, noPixels, type HookRow, type ProcItem, type ModelRow, type PinRow, type ProjectPopRow, type RailItem, type StripRow, type WakeRow, type CardData, type MdBlockData, type ComposerState, type KeyEvent, loadWindow, type MenuEntry, type SurfaceTab, type PopItem, type SideRow, type StatusData, type DeviceRow, type TransferRow, type FileRow, type ListRow, type FileCardData, type FileItem, type WorkChip, type WorkBarData } from "./window.ts";

/** The transcript's cards, swapped by dev hot reload (hotdev.ts). */
const transcript = hot.unit("cards", "packages/ui/src/cards.ts", cardsModule);

/** How long the reader stays at a chat's end before the earlier pages they scrolled up to are let go. */
const TRIM_MS = 30_000;

/** After cards and images were let go: the engine's collector runs rarely when little else allocates, so their
 * memory would stay until then. The native memory they held goes back to the system too (glibc keeps it). */
function collectSoon(): void {
  setTimeout(() => {
    Bun.gc(true);
    malloc.trim();
  }, 200);
}

/** How many chats left last stay ready to show again, and how many transcript items they may hold in all
 * (~2.5 KB each in memory; the one left last stays whatever its size). */
const WARM_CHATS = 3;
/** A chat's first frame builds the latest cards that fill this many views (by a rough guess of their height, kept
 * generous); the rest of its page comes REST_MS later. */
const FILL_VIEWS = 2.5;
const REST_MS = 150;
const WARM_ITEMS = 5000;
/** The longest a chat opened from the sidebar waits for the images of its first frame (`openChatReady`): past it, it
 * shows with their places held and they come in as they're decoded. */
const AHEAD_WAIT_MS = 150;
/** How long after the last switch the sidebar neighbours' images are decoded ahead. */
const AHEAD_IDLE_MS = 1200;

let collecting: ReturnType<typeof setTimeout> | null = null;
/** collectSoon, once things have been still for a moment: a full collection blocks the window for tens of ms, which
 * mustn't land while chats are being switched through. */
function collectLater(): void {
  if (collecting !== null) clearTimeout(collecting);
  collecting = setTimeout(() => {
    collecting = null;
    collectSoon();
  }, 2000);
}

/** What the send button's Resume sends in a chat with nothing queued. */

/** The draft's key in per-chat maps (app.rs `DRAFT`). */
const DRAFT = 0;

const solo: ShellMesh = {
  me: () => "",
  home: (c) => (c.home === "" ? null : { name: c.home, online: false }),
  peer: () => null,
  remote: () => null,
  typers: () => [],
  viewers: () => [],
  forward: async () => ({ status: 503, body: { error: "this window has no hub" } }),
  create: async () => ({ status: 503, body: { error: "this window has no hub" } }),
  lease: () => {},
};

interface Sel {
  account: string;
  model: string;
  effort: string;
  access: string;
  device: string;
}

const workChip = (x: BarChip | null): WorkChip => (x === null ? { shown: false, icon: "", text: "", tone: "", tip: "" } : { shown: true, ...x });
const barData = (bar: Bar): WorkBarData => ({ shown: bar.shown, live: bar.live, ws: workChip(bar.ws), branch: workChip(bar.branch), pr: workChip(bar.pr) });

const sameStripRow = (a: StripRow, b: StripRow): boolean => a.logo === b.logo && JSON.stringify({ ...a, logo: 0 }) === JSON.stringify({ ...b, logo: 0 });

/** Keeps a model's rows equal to `next`, touching only the rows that changed (modelsync.ts). */
function sync<T>(model: slint.ArrayModel<T>, next: readonly T[], same: (a: T, b: T) => boolean = (a, b) => a === b): void {
  syncRows(model, next, same);
}

const sameJson = <T>(a: T, b: T): boolean => JSON.stringify(a) === JSON.stringify(b);
const sameJsonRow = (a: AgentRow, b: AgentRow): boolean => a.logo === b.logo && JSON.stringify({ ...a, logo: 0 }) === JSON.stringify({ ...b, logo: 0 });
const sameSideRow = (a: SideRow, b: SideRow): boolean => a.avatar === b.avatar && a.owner_photo === b.owner_photo && JSON.stringify({ ...a, avatar: 0, owner_photo: 0 }) === JSON.stringify({ ...b, avatar: 0, owner_photo: 0 });
/** A row's variant A fields when it has none of them: no fold, branch, owner, chat to drag. */
const ROW_PLAIN = { fold: "", ago: "", branch: "", last: false, owner: "", owner_tip: "", owner_photo: noPixels, has_owner_photo: false, pane: false, pane_focus: false, chat: -1 } as const;

function glyph(name: IconName | null): string {
  return name === null ? "" : ICONS[name];
}

/** A popup row: `act` runs when it's picked; `sub`, if set, builds the submenu it opens beside itself instead. */
type PopRow = PopItem & { act?: () => void; sub?: () => SubMenu | null };
/** A cascading submenu's rows and content width. */
interface SubMenu {
  items: PopRow[];
  width: number;
  /** Between rows; 8 unless set. */
  spacing?: number;
}
/** How long the pointer may cross other rows on its way into an open submenu before that submenu switches or closes. */
const SUB_GRACE = 300;
/** kv: the PC whose RAM the sidebar's gauge shows, as the peers list names it; "" or unset: this PC. */
const MEM_SIDEBAR_KEY = "mem_sidebar_pc";
type Marks = Pick<SideRow, "worktree" | "worktree_tip" | "pr" | "pr_tip">;

/** sidebar.rs: a chat in its own worktree gets its folder mark, then its branch's PR state. */
export function marksOf(dir: string | null, gone: boolean, pr: chatpr.ChatPr | null): Marks {
  if (dir === null) return { worktree: "", worktree_tip: "", pr: "", pr_tip: "" };
  const name = basename(dir);
  return {
    worktree: gone ? "gone" : "live",
    worktree_tip: gone ? `Its worktree, ${name}, is gone` : `Runs in its own worktree, ${name}`,
    pr: pr?.state ?? "",
    pr_tip: pr ? `${chatpr.label(pr)}: ${pr.title}` : "",
  };
}

/** How often the icon of a project on another PC is asked for again. */
const REMOTE_ICON_MS = 10 * 60_000;
/** How soon it's asked again when no PC that may hold it was on (the mesh connects a few seconds after the start). */
const REMOTE_ICON_RETRY_MS = 30_000;

/** Hub's tabs besides Projects whose sidebar Ctrl+B shows or hides: the bus holding its `side-hidden`. */
const TAB_SIDEBAR_BUS: Readonly<Record<string, string>> = { persons: "PersonsBus", routine: "RoutineBus", collector: "CollectorBus" };

export class Shell {
  readonly win: AppWindow;
  readonly data: Data;
  private dark = true;
  private readonly modalOpacity = new ModalOpacity();
  private view: "draft" | "chat" = "draft";
  /** The page over the draft or chat: it leaves back to the chat it was opened from, or the draft. */
  private page: Page | null = null;
  private pageBack: number | null = null;
  private workOf: Work | null = null;
  private readonly pages: PageHost;
  /** Quit Harbor completely; without a background controller, closing the window is quitting. */
  onQuit: (() => void) | null = null;
  private chatId = 0;
  private draftRepo: number | null = null;
  /** The draft is the project's page: its first message starts the project's main chat. */
  private draftMain = false;
  /** Projects whose folder is on another PC for which This PC was picked in the draft's Runs on. */
  private draftHere = new Set<number>();
  /** A device picked in a project's draft while its folder is on another PC: it runs there, not on that PC (draftTarget). */
  private draftPicked = new Map<number, string>();
  private sel: Sel;
  private opened = new Map<number, Opened>();
  /** The chats left last, ready to show again (logic/warmchats.ts): what a chat that leaves them held goes. */
  private warm = new WarmChats(WARM_CHATS, WARM_ITEMS, (id) => this.engine.liveItems(id)?.length ?? 0, (id) => {
    if ((this.view === "chat" && id === this.chatId) || this.split.holds(id)) return;
    this.engine.release(id);
    const o = this.opened.get(id);
    if (o) forget(o);
    collectLater();
  });
  private drafts = new Map<number, string>();
  /** Each composer's cursor (UTF-8 bytes) when it was last left: it's where it comes back. */
  private cursors = new Map<number, number>();
  /** Writes the composers (kv `composer_drafts`) a moment after they change: a crash keeps what was typed. */
  private readonly keepComposers = new Debounce(SAVE_MS, () => this.persistComposers());
  private keptJson = "";
  /** The snapshot was taken and the next process is starting: edits from now go to kv `composer_late` at once. */
  private leavingNow = false;
  /** The chat whose Rename dialog is open (a restart opens it again, with what it held). */
  private renaming: number | null = null;
  private query = "";
  private rows = new slint.ArrayModel<SideRow>([]);
  private settledRows = new slint.ArrayModel<SideRow>([]);
  private cards = new slint.ArrayModel<CardData>([]);
  private liveBlocks = new slint.ArrayModel<MdBlockData>([]);
  private bare = new WeakMap<CardData, CardData>();
  /** Per draft: tokens picked from the composer's menus, which Backspace and Delete erase whole (usertext `whole`). */
  private pickedTokens = new Map<number, string[]>();
  private files = new slint.ArrayModel<FileItem>([]);
  /** The files over the composer's text (the shared strip). */
  private readonly attachStrip = new Attached({ ...this.fileHost(), changed: () => this.syncFiles(), media: () => this.media });
  /** The files of the messages on screen (the shared cards), this chat's and the split panes'. */
  private readonly fileCards = new FileCards(this.fileHost());
  private menu = new slint.ArrayModel<MenuEntry>([]);
  private popItems = new slint.ArrayModel<PopItem>([]);
  private readonly popEsc = new EscHold();
  private teamAgentRows = new slint.ArrayModel<AgentRow>([]);
  private teamSettledRows = new slint.ArrayModel<AgentRow>([]);
  private wakeRows = new slint.ArrayModel<WakeRow>([]);
  private hookRows = new slint.ArrayModel<HookRow>([]);
  private procRows = new slint.ArrayModel<ProcItem>([]);
  private procsOpen = new Set<number>();
  private earlierRows = new slint.ArrayModel<{ id: number; title: string; ago: string }>([]);
  private logos = new Map<string, Pixels>();
  private railItems = new slint.ArrayModel<RailItem>([]);
  /** The rail's accounts as last drawn (Tab steps through them). */
  private railIds: string[] = [];
  private modelRows = new slint.ArrayModel<ModelRow>([]);
  /** The new chat's project popover: its rows (logic/projectpop.ts) and what's typed in its search. */
  private projRows = new slint.ArrayModel<ProjectPopRow>([]);
  private projPop: { rows: ProjRow[]; search: string } = { rows: [], search: "" };
  private picker: PickerState = { rail: null, search: "", more: false, hover: 0 };
  private pickerRowsNow: Row[] = [];
  /** What each pin row under the picker does (logic/pinmenu.ts). */
  private pinActs: PinAct[] = [];
  private readonly pinRowsModel = new slint.ArrayModel<PinRow>([]);
  /** The draft's account was picked by hand for this project: a pinned project's pin doesn't override it, and the new chat is pinned to it. */
  private draftAccountPick: { repo: number | null } | null = null;
  private sharedList: SharedAccount[] = [];
  private sharedAt = 0;
  private favorites: Favorites;
  private keys: Keys;
  private stripRows = new slint.ArrayModel<StripRow>([]);
  private avatars = new Map<number, Pixels | null>();
  private mediaRows: MediaRows | null = null;
  /** Split chat panes: the chats beside the open one (splitrun.ts). */
  private split!: SplitPanes;
  private mediaPkg: typeof import("@harbor/media") | null = null;
  private videoPane: VideoPane | null = null;
  private gitStatus = new Map<number, git.Status | null>();
  private gitRunning = new Set<number>();

  /** Images in the transcript, once the media package is loaded. */
  useMedia(pkg: typeof import("@harbor/media")): void {
    this.media = pkg;
    this.images = new pkg.images.Images();
    this.images.onChange(() => this.refreshLightbox());
    this.videoPane = new VideoPane({
      win: this.win,
      pkg,
      images: this.images,
      store: this.data.store,
      toast: (m) => this.toast(m),
      open: (file) => osDesktop.open(file),
      ...(this.hub.player ? { source: this.hub.player } : {}),
    });
    this.voice = new pkg.voiceCtl.VoiceCtl({
      store: this.data.store,
      mesh: this.data.voiceMesh,
      insert: (key, text) => this.insertDictation(key, text),
      toast: (m) => this.toast(m),
      wake: () => this.refreshVoice(),
      account: () => {
        // As voice.rs: not while the account is blocked by a usage limit.
        const a = this.data.accounts.find((x) => x.id === "claude" && providers.signedIn(x) && this.engine.limits.blocked(x.id) === undefined);
        return a ? (system, prompt, ms) => recap.askWithin(providers.binStr(a), providers.accountEnv(a), system, prompt, ms) : null;
      },
    });
    this.voice.load();
    this.refreshVoice();
    this.mediaRows = new MediaRows(pkg, () => this.changed(this.chatId), (p) => this.nativeImage(p));
    this.mediaPkg = pkg;
    this.syncFiles();
  }
  /** The invitation the top-right card shows (null: none), and those closed with its X this run (Settings keeps them). */
  private inviteShown: string | null = null;
  private readonly invitesClosed: string[] = [];

  /** The top-right invitation card: "Sam invited you to Team", Accept or Decline (logic/invitecard.ts). */
  /** Light or dark and the team view as the account has them now (settingsync took another PC's change). */
  private followSynced(): void {
    const dark = parseMode(this.data.store.get("theme") ?? "") === "dark";
    if (dark !== this.dark) this.applyTheme(dark);
    const team = this.data.store.get("show_team") !== "0";
    if (this.win.team_on !== team) this.win.team_on = team;
  }

  private refreshInvite(): void {
    const acc = this.hub.account;
    const card = acc ? inviteCard(acc.invites(), this.invitesClosed) : null;
    this.inviteShown = card?.id ?? null;
    // Settings › Workspace lists them itself.
    this.win.inv_open = card !== null && this.page !== "settings";
    this.win.inv_title = card?.title ?? "";
    this.win.inv_body = card?.body ?? "";
    this.win.inv_busy = acc?.busy() ?? false;
  }

  /** Loads people's photos (sharp only once there is one), then draws them: null until it's here. */
  private photo: ((url: string) => import("@harbor/media").images.Decoded | null) | null = null;
  private photoLoading = false;

  /** A person's photo, round (photos.ts: your own, and the owners' of the model picker's accounts): null without one or
   *  until it's loaded, when what shows photos draws again. */
  private photoPixels(url: string): Pixels | null {
    if (url === "") return null;
    if (this.photo === null) {
      if (!this.photoLoading) {
        this.photoLoading = true;
        void import("@harbor/media").then(({ photos }) => {
          this.photo ??= photos.source(() => this.photosCame());
          this.photosCame();
        });
      }
      return null;
    }
    return this.photo(url);
  }

  /** A photo came: everything that draws one again. */
  private photosCame(): void {
    this.refreshMe();
    if (this.win.pop_id === "model") this.refreshPicker();
    this.refreshComposer();
    if (this.devicesShown()) this.refreshDevices();
  }

  /** You in the sidebar's bottom bar (it opens Settings): your account photo, round, else your initial; signed out, the
   *  gear. The photo is the account's, else your entry in the workspace directory's. */
  private refreshMe(): void {
    const acc = this.hub.account;
    const me = acc?.account() ?? null;
    const letter = me === null ? "" : (me.name.trim() || me.email.trim()).slice(0, 1).toUpperCase();
    if (this.win.me_letter !== letter) this.win.me_letter = letter;
    const url = me === null ? "" : me.image || (acc?.directory().workspaces.flatMap((w) => w.members).find((m) => m.id === me.id)?.image ?? "");
    if (url === "") {
      if (this.win.me_has_photo) this.win.me_has_photo = false;
      return;
    }
    const img = this.photoPixels(url);
    if (img === null) return;
    if (this.mePhotoOf !== url) {
      this.mePhotoOf = url;
      this.win.me_photo = img;
    }
    if (!this.win.me_has_photo) this.win.me_has_photo = true;
  }

  private mePhotoOf = "";
  private badgePhotoOf = "";

  private answerInvite(accept: boolean): void {
    const acc = this.hub.account;
    const id = this.inviteShown;
    if (!acc || id === null || acc.busy()) return;
    const ws = acc.invites().find((i) => i.id === id)?.ws_name ?? "";
    // It leaves at once (the account hides it before the service answers); back only if that fails.
    void acc.answer(id, accept).then(() => {
      const e = acc.error();
      if (e !== "") this.toast(e);
      else if (accept) this.toast(ws === "" ? "You joined the workspace" : `You joined ${ws}`);
      this.refreshInvite();
    });
    this.refreshInvite();
  }
  private readonly memWatch: MemWatch;
  private media: typeof import("@harbor/media") | null = null;
  private voice: import("@harbor/media").voiceCtl.VoiceCtl | null = null;
  private images: import("@harbor/media").images.Images | null = null;
  private voiceTimer: ReturnType<typeof setInterval> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private toastAction: (() => void) | null = null;
  private zoomer!: Zoom;
  private zoomCards: ReturnType<typeof setTimeout> | null = null;
  private readonly surfaces = new Surfaces<Terminal>({
    spawn: (title, cwd, argv) => {
      try {
        return new Terminal(title, cwd, argv, { PATH: providers.childPath() }, () => this.termWake());
      } catch (e) {
        this.dialog("Couldn't open a terminal", e instanceof Error ? e.message : String(e), "OK", false, null, () => {});
        return null;
      }
    },
    changed: () => this.refreshPanes(),
    focus: (d, terminal) => setTimeout(() => this.win.focus_pane(d, terminal), 30),
  });
  /** The open chat's patches: the chips over the composer and their list panels (patchbar.ts). */
  readonly patchBar: PatchBar;
  private readonly asks = new slint.ArrayModel<AskRow>([]);
  /** Why a key request's last answer didn't go, by its id. */
  private readonly askErrors = new Map<string, string>();
  private readonly patchChips = new slint.ArrayModel<PatchChipData>([]);
  private readonly listRows = { right: new slint.ArrayModel<ListRow>([]), bottom: new slint.ArrayModel<ListRow>([]) };
  private readonly prs: chatpr.ChatPrs;
  private readonly workspaces: () => Workspaces;
  private readonly hub: ShellHub;
  private readonly meshChat: MeshChat;
  private viewing: { id: number; focused: boolean } | null = null;
  private selection: { seq: number; text: string } | null = null;
  private selButton: SelectionButton | null = null;
  private selTimer: ReturnType<typeof setTimeout> | null = null;
  private selHover = false;
  private noteFocus: Mention | null = null;
  private readonly deviceRows = new slint.ArrayModel<DeviceRow>([]);
  private readonly transferRows = new slint.ArrayModel<TransferRow>([]);
  private transfers: DeviceTransfer[] = [];
  private paired: PairedDevice[] = [];
  private readonly fileRows: Record<Dock, slint.ArrayModel<FileRow>> = { right: new slint.ArrayModel<FileRow>([]), bottom: new slint.ArrayModel<FileRow>([]) };
  private readonly fileTransfers: Record<Dock, slint.ArrayModel<TransferRow>> = { right: new slint.ArrayModel<TransferRow>([]), bottom: new slint.ArrayModel<TransferRow>([]) };
  /** A device Files pane's image previews by their local copy (null: being decoded; false: it can't be). Least
   * recently drawn go past 24 MiB of pixels (about 40 at THUMB_PX): once a map that kept every picture ever listed. */
  private readonly thumbs = new ByteLru<string, Pixels | null | false>({
    budget: 24 * 2 ** 20,
    size: (p) => 64 + (p ? p.width * p.height * 4 : 0),
    pinned: (_, p) => p === null,
  });
  private readonly paneTabs: Record<Dock, slint.ArrayModel<SurfaceTab>> = { right: new slint.ArrayModel<SurfaceTab>([]), bottom: new slint.ArrayModel<SurfaceTab>([]) };
  /** Each pane's terminal grid, rows and columns, as its view last measured it. */
  private readonly gridOf: Record<Dock, [number, number] | null> = { right: null, bottom: null };
  private termQueued = false;
  private stripFold = new Map<number, boolean>();
  private popActions: (() => void)[] = [];
  /** Per row of the open popup: its cascading submenu, if it has one. */
  private popSubs: ((() => SubMenu | null) | null)[] = [];
  private subActions: (() => void)[] = [];
  /** The gauge's popover rows' PCs (null: not a PC card). */
  private memCards: (PcCard | null)[] = [];
  /** The chips' figures of the chats on screen (MemWatch), for the split panes' headers. */
  private memFigures = new Map<number, MemFigure>();
  private subItems = new slint.ArrayModel<PopItem>([]);
  private subTimer: ReturnType<typeof setTimeout> | null = null;
  /** The popup row under the pointer and its top in the window. */
  private popHover: { i: number; y: number } | null = null;
  private dialogAction: ((ok: boolean, input: string) => void) | null = null;
  /** A dialog's extra button on the left ("Switch branch…"): it closes the dialog, then acts. */
  private dialogExtra: { label: string; act: () => void } | null = null;
  /** The footer's last answer from the PC (`GET /v1/workspace`), for the target `wsKey`. */
  private wsInfo: WsInfo | null = null;
  private wsKey = "";
  /** The last "worktree" notice of the open chat the footer was read again for. */
  private wsNotice: unknown = null;
  private wsAt = 0;
  private wsGen = 0;
  /** What git does now for the footer ("Switching to main…"), until the call answers. */
  /** Split panes' footers: each chat's last answer from the PC, asked again after 10 s. */
  private paneWs = new Map<number, { info: WsInfo | null; at: number }>();
  private wsPending: { branch: boolean; what: string } | null = null;
  private bar: Bar = { shown: false, ws: null, branch: null, pr: null, live: false };
  /** A new chat's picks: in a new worktree (from `base`, "" for the checkout's branch) or in the checkout. */
  private draftWt = { on: false, base: "" };
  private cardsDirty = false;
  private menus = new ComposerMenus();
  private mentions = new Map<number, Mention[]>();
  /** The chat's mesh side (this PC's hub, or another PC's for a copy). */
  private readonly shellMesh: ShellMesh;
  /** The shared draft (PROTOCOL.md "Typing"): one composer per chat on every device. */
  private readonly draftSync: DraftSync;
  private readonly draftTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private attached = new Map<number, string[]>();
  /** queue.rs `Edit`: the queued message in the composer, and the draft set aside meanwhile. */
  private queueEdit: { chat: number; id: number; original: string; aside: Draft } | null = null;
  private unfolded = new Set<number>();
  private mentionChips = new slint.ArrayModel<{ head: string; snippet: string; tip: string; note: string; hint: string; focus: boolean }>([]);

  constructor(win: AppWindow, data: Data, hub: ShellHub) {
    this.win = win;
    this.data = data;
    this.prs = hub.prs;
    this.workspaces = hub.workspaces;
    this.hub = hub;
    // A chat's sync took too long and it opened again anyway: said quietly, only for the chat on screen.
    hub.syncing?.lates?.add((chat) => {
      if (chat !== null && this.view === "chat" && this.chatId === chat) this.toast("This chat didn't finish syncing in time: it's open again");
    });
    this.mountTabs();
    // The @ menu's file list is read in the background (composer.ts): the menu shows it when it arrives.
    this.menus.onFiles = () => this.refreshMenu();
    const shellMesh = hub.mesh ?? solo;
    this.shellMesh = shellMesh;
    this.draftSync = new DraftSync(() => shellMesh.me());
    shellMesh.watch?.((chats) => {
      for (const c of chats) this.syncDraft(c);
    });
    this.patchBar = new PatchBar(data.store, {
      where: () => this.patchWhere(),
      chipsChanged: (chips) => sync(this.patchChips, chips, sameJson),
      runCommand: (title, cwd, command) => this.surfaces.openTerminal(title, cwd, ["bash", "-lc", runScript(title, command)], "bottom"),
      sendPrompt: (text) => this.sendCanned(text),
      openUrl: (url) => this.openExternal(url),
      openPage: (url) => this.openExternal(url),
      openList: (list) => this.surfaces.openList(list, "right"),
      listsChanged: () => this.refreshPanes(),
      popup: (id, x, y, items) => this.popup(id, x, y, items, 320),
      item: (label, act, extra) => this.item(label, act, extra),
      label: (text) => this.label(text),
      separator: () => this.separator(),
      toast: (text) => this.toast(text),
      openFile: (path) => osDesktop.open(path),
    });
    this.meshChat = new MeshChat(hub.mesh ?? solo, {
      restore: (chat, text, mentions, append) => this.restoreSend(chat, text, mentions, append),
      changed: () => this.refreshAll(),
      opened: (id) => {
        this.data.reload();
        this.openChat(id);
      },
    });
    const mesh = hub.mesh ?? solo;
    const fakeMem = fakeMemory();
    this.memWatch = new MemWatch({
      ram: () => memory.ram(),
      local: (asks) => {
        const v = memory.snapshot(memory.engineSource(this.engine, mesh.deviceMemory ? (c, running) => mesh.deviceMemory?.(c, running) ?? null : undefined), null, 5, asks);
        return fakeMem ? fakeMem.local(v, asks.map((a) => a.id)) : v;
      },
      // The usual view's chat, or every split pane's on screen: each has a chip.
      chats: () => {
        if (this.view !== "chat" || this.page !== null) return [];
        const panes = this.split.onScreenChats();
        return (panes.length > 0 ? panes : [this.chatId]).flatMap((id) => this.data.chat(id) ?? []);
      },
      // A project's main chat (the one its sidebar row opens): its chip is the project's, every chat of it on this PC.
      project: (c) => (c.repoId !== null && this.data.mainChat(c.repoId) === c.id ? this.data.chats.filter((x) => x.repoId === c.repoId && x.id !== c.id).map((x) => x.id) : null),
      looking: () => win.window.visible && !win.window.minimized,
      pcName: () => mesh.myName?.() || hostname().split(".")[0] || "",
      homeName: (c) => mesh.home(c)?.name ?? c.home,
      peers: fakeMem ? () => fakeMem.peers((mesh.peers?.() ?? []).map((p) => p.name)) : mesh.memory ? () => mesh.memory?.() ?? Promise.resolve([]) : null,
      chatMemory: mesh.chatMemory ? (c) => mesh.chatMemory?.(c) ?? Promise.resolve(null) : null,
      show: (v) => {
        const shown = this.view === "chat" && this.page === null ? v.chats.get(this.chatId) : undefined;
        if (win.chat_mem !== (shown?.text ?? "")) win.chat_mem = shown?.text ?? "";
        if (win.chat_mem_project !== (shown?.project ?? false)) win.chat_mem_project = shown?.project ?? false;
        const before = this.memFigures;
        this.memFigures = v.chats;
        if (this.split.onScreenChats().some((id) => JSON.stringify(before.get(id)) !== JSON.stringify(v.chats.get(id)))) this.split.refreshHeads();
        if (win.pc_mem !== v.pc) win.pc_mem = v.pc;
        if (Math.abs(win.pc_mem_frac - v.frac) >= 0.005) win.pc_mem_frac = v.frac;
        if (win.pc_mem_low !== v.low) win.pc_mem_low = v.low;
        if (win.pc_mem_tip !== v.tip) win.pc_mem_tip = v.tip;
      },
      popId: () => win.pop_id,
      rows: (rows, cards) => {
        this.memCards = cards;
        this.popActions = rows.map(() => () => {});
        this.popSubs = cards.map((c) => (c ? () => this.memSub(c) : null));
        sync(this.popItems, rows, sameJson);
        // Re-read every few seconds: an open submenu takes its PC's new rows in place, or closes when its row is gone.
        const open = win.sub_row >= 0 ? this.popSubs[win.sub_row]?.() : undefined;
        if (open === undefined) return;
        if (open === null) return this.closeSub();
        this.subActions = open.items.map((it) => it.act ?? (() => {}));
        sync(
          this.subItems,
          open.items.map(({ act: _a, sub: _s, ...rest }) => rest),
          sameJson,
        );
      },
      sidebarPc: () => data.store.get(MEM_SIDEBAR_KEY) ?? "",
    });
    this.memWatch.start();
    // A default saved on a provider Harbor dropped reads as Claude's defaults.
    const dropped = !providers.knownAccount(data.store.get("default_account") ?? "claude");
    const get = (k: string, d: string) => (dropped ? d : (data.store.get(k) ?? d));
    const model = get("default_model", "claude-opus-5-5");
    // "" is OpenCode's own default model; for Claude it was Opus.
    const claudeDefault = get("default_account", "claude") !== "opencode";
    this.sel = {
      account: get("default_account", "claude"),
      model: model === "opus" || (model === "" && claudeDefault) ? "claude-opus-5-5" : model === "sonnet" ? "claude-sonnet-5-5" : model === "haiku" ? "claude-haiku-5-5" : model,
      effort: get("default_effort", providers.defaultEffort("Claude")),
      access: get("default_access", "full"),
      device: get("default_device", ""),
    };
    // Light or dark is the sidebar's button beside your photo; a PC that followed Omarchy keeps what it showed.
    const pin = pinnedMode(data.store.get("theme"), homedir());
    if (pin !== null) data.store.set("theme", pin);
    this.dark = parseMode(get("theme", "")) === "dark";
    win.dark = this.dark;
    win.side_rows = this.rows;
    win.side_settled = this.settledRows;
    win.cards = this.cards;
    win.live_blocks = this.liveBlocks;
    win.files = this.files;
    win.menu = this.menu;
    win.pop_items = this.popItems;
    win.sub_items = this.subItems;
    win.picker_rail = this.railItems;
    win.strip_rows = this.stripRows;
    win.mentions = this.mentionChips;
    win.picker_rows = this.modelRows;
    win.picker_pin_rows = this.pinRowsModel;
    win.proj_rows = this.projRows;
    this.favorites = new Favorites(data.store);
    this.keys = Keys.load(data.store);
    this.split = this.splitPanes();
    this.zoomer = new Zoom(
      {
        scale: () => win.scale_factor,
        setScale: (scale) => {
          // Slint takes the new scale as if the display had changed it, then the same pixels as a new logical size.
          const w = win.window;
          w.dispatchEvent({ type: "scale-factor-changed", scaleFactor: scale });
          const p = w.physicalSize;
          if (p.width > 0 && p.height > 0) w.dispatchEvent({ type: "resized", size: { width: p.width / scale, height: p.height / scale } });
          w.requestRedraw();
        },
        level: (l) => (win.zoom_level = l),
        changed: () => {
          // Images were decoded for the old scale: decode them again once the keys stop.
          if (this.zoomCards !== null) clearTimeout(this.zoomCards);
          this.zoomCards = setTimeout(() => {
            this.zoomCards = null;
            this.refreshCards();
          }, 300);
        },
      },
      data.store,
    );
    this.pages = new PageHost({
      win,
      data,
      keys: this.keys,
      show: (p) => this.openPage(p),
      leave: () => this.leavePage(),
      dark: () => this.dark,
      theme: (dark) => this.applyTheme(dark),
      toast: (m) => this.toast(m),
      hub: () => this.hub,
      openExternal: (url) => this.openExternal(url),
      openChat: (id) => this.openChat(id),
      draftWith: (project, text) => {
        this.newDraft(project);
        this.win.draft = text;
        this.drafts.set(DRAFT, text);
      },
      composer: () => {
        const s = this.newSel();
        return { account: s.account, model: s.model, effort: s.effort };
      },
      ask: (title, text, ok, act) => this.dialog(title, text, ok, false, "", (yes, input) => yes && act(input)),
      remote: (repo) => this.gitStatus.get(repo)?.remote ?? null,
      work: () => (this.workOf ??= new Work(this.engine)),
      dictation: () => this.dictation,
      quit: () => (this.onQuit ? this.onQuit() : this.win.hide()),
      terminal: (title, cwd, argv) => this.surfaces.openTerminal(title, cwd, argv),
      projectDir: (id) => {
        const r = this.data.repos.find((x) => x.id === id);
        return r ? (r.local ?? r.path) : null;
      },
    });
    win.team_agents = this.teamAgentRows;
    win.team_settled = this.teamSettledRows;
    win.team_wakeups = this.wakeRows;
    win.team_hooks = this.hookRows;
    win.team_procs = this.procRows;
    win.team_earlier = this.earlierRows;
    win.team_on = data.store.get("show_team") !== "0";
    win.team_settled_open = data.store.get("agents_settled_open") === "1";
    win.side_w = parseSidebarWidth(data.store.get(SIDEBAR_W_KEY));
    this.wire();
  }


  private wire(): void {
    const w = this.win;
    w.open_chat = (id) => this.openChatReady(id);
    w.open_project = (id) => this.openProject(id);
    w.fold_project = (id) => {
      this.data.store.set(FOLDED_KEY, foldToggled(this.data.store.get(FOLDED_KEY), id));
      this.refreshSidebar();
    };
    w.new_chat = (repo) => this.newDraft(repo);
    w.new_thread = () => this.newDraft(null);
    w.add_project = () => this.addProject();
    w.settle = (id, on) => this.setSettled(id, on);
    w.settle_project = (id, on) => this.settleProject(id, on);
    w.snooze = (key, x, y) => this.snoozeMenu(key, x, y);
    w.chat_menu = (id, x, y) => this.chatMenu(id, x, y);
    w.project_menu = (id, x, y) => this.projectMenu(id, x, y);
    w.searched = (q) => {
      this.query = q;
      this.refreshSidebar();
    };
    w.palette = () => this.openPalette();
    // The sidebar's sun/moon (bottom bar, beside your photo): the other of light and dark, kept as the choice.
    w.toggle_theme = () => {
      this.data.store.set("theme", toggledMode(this.dark));
      this.applyTheme(!this.dark);
    };
    w.filter = (x, y) => this.filterMenu(x, y);
    w.usage = (x, y) => (w.pop_id === "usage" ? this.closePopup() : this.usageMenu(x, y));
    w.mem_pop = (id, x, y) => {
      if (w.pop_id === id) return this.closePopup();
      // The top bar's chip: the usual view's chat.
      if (id === "mem-chat") this.memChat(this.chatId);
      this.popup(id, x, y, [], id === "mem-devices" ? 320 : 300, id === "mem-devices");
      this.memWatch.sample();
    };
    // A split pane's chip: that pane's chat (another pane's chip moves the popover there).
    w.chat_mem_pop = (chat, x, y) => {
      if (w.pop_id === "mem-chat" && w.mem_pop_chat === chat) return this.closePopup();
      this.memChat(chat);
      this.popup("mem-chat", x, y, [], 300, false);
      this.memWatch.sample();
    };
    w.mem_default = (i) => this.memDefault(i);
    w.ws_filter = (x, y) => (w.pop_id === "workspace" ? this.closePopup() : this.wsMenu(x, y));
    w.ws_all = () => this.setWsFilter("");
    w.reorder = (id, target, above) => this.reorder(id, target, above);
    w.toast_act = () => {
      const a = this.toastAction;
      this.toast("");
      a?.();
    };
    w.sel_mention = () => {
      const s = this.selection;
      this.selection = null;
      w.sel_shown = false;
      if (s) this.cardAction(s.seq, "excerpt", s.text);
    };
    w.sel_hover = (on) => {
      this.selHover = on;
      this.stepSelButton();
    };
    w.devices = this.deviceRows;
    w.transfers = this.transferRows;
    w.device_send = (key, x, y) => this.deviceMenu(key, x, y);
    w.device_terminal = (d, key) => this.deviceTerminal(d === "right" ? "right" : "bottom", key);
    w.device_files = (d, key) => this.deviceFiles(d === "right" ? "right" : "bottom", key);
    w.right_file_rows = this.fileRows.right;
    w.bottom_file_rows = this.fileRows.bottom;
    w.right_file_transfers = this.fileTransfers.right;
    w.bottom_file_transfers = this.fileTransfers.bottom;
    w.files_act = (d, a, i) => this.filesAct(d === "right" ? "right" : "bottom", a, i);
    w.asks = this.asks;
    w.ask_answer = (id, pick, value, keep) => this.answerAsk(id, pick, value, keep);
    w.ask_link = (url) => this.openExternal(url);
    w.patch_chips = this.patchChips;
    w.patch_chip = (i, x, y) => this.patchBar.click(i, x, y);
    w.right_list_rows = this.listRows.right;
    w.bottom_list_rows = this.listRows.bottom;
    w.list_act = (d, a, i) => {
      const s = this.surfaces.showing(dock(d));
      if (s?.kind === "list") this.patchBar.listAct(s.list.id, a, i);
    };
    w.files_go = (d, p) => {
      const fb = this.filesOf(d === "right" ? "right" : "bottom");
      if (fb && p.trim() !== "") fb.go(p.trim());
    };
    w.device_settings = () => void this.pages.openSettings("account");
    w.transfers_clear = () => {
      this.transfers = clearDeviceTransfers(this.transfers);
      this.refreshDevices();
    };
    w.settings = () => void this.pages.openSettings();
    w.leave_page = () => this.leavePage();
    w.refresh = () => {
      this.data.reload();
      for (const r of this.data.repos) this.gitOf(r.id, true);
      this.refreshAll();
    };
    // Hub: the team panel is the corner badge's; its shortcut opens and closes it.
    w.team = () => {
      w.team_pop = !w.team_pop;
    };
    w.side_resized = (width) => this.data.store.set(SIDEBAR_W_KEY, String(parseSidebarWidth(String(width))));
    w.open_agent = (id) => this.openChat(id);
    w.settle_agent = (id, on) => {
      const marks = mark(loadMarks(this.data.store.get("agent_settle")), id, on, now(), (x) => this.data.chat(x) !== undefined);
      this.data.store.set("agent_settle", saveMarks(marks));
      this.refreshTeam();
    };
    w.agent_account = (id, x, y) => this.agentAccountMenu(id, x, y);
    w.stop_agent = (id) => {
      if (this.meshChat.stop(this.data.chat(id))) return;
      this.engine.pending.delete(id);
      this.engine.stop(id);
    };
    w.cancel_wakeup = (id) => {
      this.data.store.deleteTimer(id);
      this.engine.timers = this.engine.timers.filter((t) => t.id !== id);
      this.refreshTeam();
    };
    w.wake_now = (id) => {
      const t = this.engine.timers.find((x) => x.id === id);
      if (t) t.at = now();
      this.engine.fireTimers();
      this.refreshTeam();
    };
    w.copy_hook = (url) => w.copy_text(url);
    w.proc_stop = (id) => {
      this.engine.procs.find((p) => p.id === id)?.stop();
      this.refreshTeam();
    };
    w.proc_toggle = (id) => {
      if (this.procsOpen.has(id)) this.procsOpen.delete(id);
      else this.procsOpen.add(id);
      this.refreshTeam();
    };
    w.proc_open = (url) => this.openExternal(url);
    w.delete_hook = (id) => {
      this.data.store.deleteWebhook(id);
      this.engine.webhooks = this.data.store.webhooks();
      this.refreshTeam();
    };
    w.team_settled_toggled = (on) => this.data.store.set("agents_settled_open", on ? "1" : "0");
    w.project_clicked = (x, y) => {
      if (this.view === "draft") this.projectPicker(x, y);
    };
    w.parent_clicked = () => {
      const c = this.data.chat(this.chatId);
      if (c?.parent) this.openChat(c.parent);
    };
    w.close_window = () => w.hide();
    w.read_only_act = () => {
      const c = this.data.chat(this.chatId);
      this.newDraft(c?.repoId ?? null);
    };
    w.toggle = (seq) => {
      if (seq === EARLIER) return this.loadEarlier();
      transcript.now.toggle(this.openedOf(this.chatId), seq);
      this.refreshCards();
    };
    w.transcript_near_top = () => this.loadEarlier();
    w.link = (url) => this.openLink(url);
    w.open_url = (url) => this.openExternal(url);
    w.card_act = (seq, a) => this.cardAction(seq, a);
    w.queue_menu = (qid, x, y) => this.queueMenu(qid, x, y);
    w.right_tabs = this.paneTabs.right;
    w.bottom_tabs = this.paneTabs.bottom;
    const dock = (d: string): Dock => (d === "right" ? "right" : "bottom");
    w.pane_toggle = (d) => this.surfaces.toggleDock(dock(d));
    w.pane_add = (d) => this.surfaces.add(dock(d));
    w.pane_open = (d, i) => this.surfaces.open(dock(d), i);
    w.pane_close = (d, i) => this.surfaces.close(dock(d), i);
    w.pane_max_toggle = (d) => this.surfaces.toggleMax(dock(d));
    w.pane_hide = (d) => this.surfaces.hide(dock(d));
    w.pane_pick = (d, k) => this.pickSurface(dock(d), k);
    w.term_key = (d, k, text, ctrl, alt, shift) => this.termOf(dock(d))?.key(k === "none" ? { text } : k, { ctrl, alt, shift });
    w.term_paste = (d) => {
      // The desktop's clipboard (wl-paste, xclip, Windows' or macOS' own), its text only.
      void this.media?.clipboard.read().then((c) => {
        if (c?.type === "text") this.termOf(dock(d))?.paste(c.text);
      });
    };
    w.term_wheel = (d, n) => {
      this.termOf(dock(d))?.wheel(n);
      this.termWake();
    };
    w.term_resized = (d, width, height, cw, rh) => {
      if (cw <= 0 || rh <= 0) return;
      this.gridOf[dock(d)] = gridSize(width, height, cw, rh);
      this.fitTerm(dock(d));
    };
    w.open_media = (path) => this.openImage(path);
    w.inv_accept = () => this.answerInvite(true);
    w.inv_decline = () => this.answerInvite(false);
    w.inv_close = () => {
      if (this.inviteShown !== null) this.invitesClosed.push(this.inviteShown);
      this.refreshInvite();
    };
    // The account changed (an invitation came or went, the directory said who is in which workspace): the card, and
    // the sidebar, whose chats and projects follow the PCs this account uses.
    this.hub.account?.subscribe(() => {
      this.refreshInvite();
      this.refreshMe();
      this.followSynced();
      this.changed(null);
    });
    this.refreshInvite();
    this.refreshMe();
    w.lb_close = () => this.images?.close();
    w.lb_go = (i) => this.images?.goTo(i);
    w.lb_copy_image = () => void this.copyShownImage();
    w.lb_copy_path = () => {
      const key = this.images?.openKey();
      if (key) void this.media?.clipboard.copyTextNoticed(key);
    };
    w.edited = (t) => {
      const before = this.drafts.get(this.key()) ?? "";
      this.drafts.set(this.key(), t);
      this.composerChanged();
      if (this.followImages(before, t)) return;
      // Typed into or emptied: the send button turns Send, Stop or Resume (keys refresh it too; a paste with the mouse doesn't).
      if ((before.trim() === "") !== (t.trim() === "")) this.refreshComposer();
      this.shareDraft();
      setTimeout(() => this.refreshMenu(), 0);
    };
    w.key = (e) => this.composerKey(e);
    w.send = () => this.send();
    w.stop = () => this.stop(this.chatId);
    w.attach = () => void this.attach();
    w.mic = () => this.mic();
    w.remove_file = (i) => {
      const key = this.key();
      const r = dropFile(this.win.draft, this.attached.get(key) ?? [], i, utf16At(this.win.draft, this.win.cursor));
      this.attached.set(key, r.files);
      if (r.text !== this.win.draft) this.composerText(r.text, r.cursor);
      this.refreshFiles();
    };
    w.open_file = (i) => void this.attachStrip.open([...(this.attached.get(this.key()) ?? [])], i);
    w.play_file = (i) => this.attachStrip.play((this.attached.get(this.key()) ?? [])[i]);
    w.menu_pick = (i) => this.pickMenu(i);
    w.menu_hover = (i) => {
      this.menus.hover(i);
      w.menu_selected = i;
    };
    w.popup = (id, x, y) => this.composerPopup(id, x, y);
    w.pop_pick = (_id, i) => {
      if (this.popSubs[i]) {
        if (this.subTimer !== null) clearTimeout(this.subTimer);
        this.subTimer = null;
        if (w.sub_row !== i) this.openSub(i, this.popHover?.i === i ? this.popHover.y : w.pop_y);
        return;
      }
      const act = this.popActions[i];
      this.closePopup();
      act?.();
    };
    w.pop_close = () => this.closePopup();
    w.pop_hover = (i, y) => this.hoverPop(i, y);
    w.sub_enter = () => {
      if (this.subTimer !== null) clearTimeout(this.subTimer);
      this.subTimer = null;
      this.popHover = null;
    };
    w.sub_pick = (i) => {
      const act = this.subActions[i];
      this.closePopup();
      act?.();
    };
    w.modal_visibility = (open) => void this.modalOpacity.update(open);
    w.dialog_done = (_id, ok) => {
      const act = this.dialogAction;
      const input = w.dialog_input;
      w.dialog_id = "";
      w.dialog_extra = "";
      this.dialogAction = null;
      this.dialogExtra = null;
      act?.(ok, input);
    };
    w.dialog_extra_clicked = () => {
      const extra = this.dialogExtra;
      w.dialog_id = "";
      w.dialog_extra = "";
      this.dialogAction = null;
      this.dialogExtra = null;
      extra?.act();
    };
    w.global_key = (e) => this.globalKey(e);
    w.nav_key = (e) => this.navKey(e, true);
    w.ctrl_alt_text = (e) => this.typeCtrlAlt(e);
    // Every text field's key decision (widgets.slint TextKeys, logic/keys.ts textKey): one path for every tab.
    busOf<{ decide: (e: KeyEvent, kind: string) => string }>(w, "TextKeys").decide = (e, kind) => textKey(e.text, e.modifiers, kind as FieldKind);
    // Ctrl+C on a transcript selection: the selection's own copy happens first, then its message's images join it.
    w.copy_key = () => {
      const s = this.selection;
      if (s && s.text !== "" && !w.lb_open) setTimeout(() => this.selection === s && void this.copyMessage(s.seq, s.text, false), 40);
    };
    w.viewer_key = (e) => this.viewerKey(e);
    w.zoom = (step) => this.zoomer.key(step);
    w.scale_changed = (scale) => this.zoomer.scaleChanged(scale);
    w.picker_rail_pick = (id) => {
      this.picker = { ...this.picker, rail: id === "" ? null : id, more: false, hover: 0 };
      this.refreshPicker();
    };
    w.picker_pick = (i) => this.pickModel(i);
    w.picker_star = (i) => {
      const r = this.pickerRowsNow[i];
      if (r) this.favorites.toggle(r.account, r.model);
      this.refreshPicker();
    };
    w.picker_more = () => {
      this.picker = { ...this.picker, more: true, hover: 0 };
      this.refreshPicker();
    };
    w.picker_back = () => {
      this.picker = { ...this.picker, more: false, hover: 0 };
      this.refreshPicker();
    };
    w.picker_searched = (t) => {
      this.picker = { ...this.picker, search: t, hover: 0 };
      this.refreshPicker();
    };
    w.picker_key = (e) => this.pickerKey(e);
    w.picker_pin_pick = (i) => this.pinPick(i);
    w.proj_pick = (i) => this.projPick(i);
    w.proj_searched = (t) => {
      this.projPop.search = t;
      this.refreshProjPop(true);
    };
    w.proj_key = (e) => this.projKey(e);
    w.strip_open_agent = (id) => this.openChat(id);
    w.note_edited = (i, t) => {
      const m = this.messageMentions()[i];
      if (m) m.note = t;
    };
    w.note_key = (e) => this.noteKey(e);
    w.remove_mention = (i) => {
      const shown = this.messageMentions();
      const m = shown[i];
      const list = this.mentions.get(this.key()) ?? [];
      if (m) list.splice(list.indexOf(m), 1);
      this.refreshMentions();
    };
    w.trust = () => {
      const r = this.currentRepo();
      if (r) this.data.store.set(`untrusted:${r.local ?? r.path}`, "");
      this.refreshComposer();
    };
    w.strip_head = () => {
      const v = stripView(this.stripRows.length, 0, this.stripFold.get(this.chatId) ?? null);
      if (headerClick(v.folded) === "toggle") this.stripFold.set(this.chatId, !v.open);
      else {
        w.team_pop = true;
      }
      this.refreshStrip();
    };
    w.strip_stop_all = () => {
      const lead = this.chatId;
      const n = this.engine.liveSubs(lead).length;
      const subs = n === 1 ? "1 running sub-agent" : `${n} running sub-agents`;
      const title = this.engine.live(lead) ? `Stop the main agent and ${subs}?` : `Stop ${subs}?`;
      this.dialog(title, "Sub-agent queues are cleared; your queued messages wait until you resume. Finished work and transcripts stay.", "Stop all", true, null, (ok) => {
        if (!ok) return;
        // A copy's team runs at its home PC: each of its turns is stopped there.
        const copy = this.data.chat(lead);
        if (this.meshChat.foreign(copy)) {
          for (const [c] of this.engine.liveSubs(lead)) this.meshChat.stop(c);
          if (this.engine.live(lead)) this.meshChat.stop(copy);
        } else this.engine.stopAll(lead);
      });
      this.win.dialog_stop = true;
    };
  }


  /** Chat `id` is on the screen: the open one, or one in a split pane beside it (its turns end read, not unread). Not
   *  while another of Hub's tabs (Persons, Routine, Collector) covers the Projects tab. */
  showing(id: number): boolean {
    return this.view === "chat" && (this.chatId === id || this.split.onScreenChats().includes(id)) && this.win.window.visible && (this.tabsBus?.current ?? "projects") === "projects";
  }

  /** The key of the composer shown: the open chat, or the draft. */
  private key(): number {
    return this.view === "chat" ? this.chatId : DRAFT;
  }

  private openedOf(id: number): Opened {
    let o = this.opened.get(id);
    if (!o) {
      o = newOpened();
      this.opened.set(id, o);
    }
    return o;
  }

  private items(id: number): Item[] {
    return this.data.items(id);
  }

  private get engine() {
    return this.data.engine;
  }

  /** What the composer for `key` holds now (the open one from the window itself). A queued message being edited
   * isn't the chat's draft: the draft set aside is. */
  private composerOf(key: number): ComposerEntry {
    if (this.queueEdit?.chat === key) {
      const a = this.queueEdit.aside;
      return { text: a.text, cursor: Buffer.byteLength(a.text), mentions: [...a.mentions], files: [...a.files], picked: [] };
    }
    const shown = key === this.key();
    const text = shown ? this.win.draft : (this.drafts.get(key) ?? "");
    const cursor = Math.min(Buffer.byteLength(text), shown ? this.win.cursor : (this.cursors.get(key) ?? Buffer.byteLength(text)));
    return { text, cursor, mentions: [...(this.mentions.get(key) ?? [])], files: [...(this.attached.get(key) ?? [])], picked: [...(this.pickedTokens.get(key) ?? [])] };
  }

  private composers(): Composers {
    const keys = new Set<number>([this.key(), ...this.drafts.keys(), ...this.mentions.keys(), ...this.attached.keys(), ...this.pickedTokens.keys()]);
    if (this.queueEdit) keys.add(this.queueEdit.chat);
    const out: Composers = new Map();
    for (const k of keys) out.set(k, this.composerOf(k));
    return out;
  }

  /** This PC's own chat: its composer's text, mentions and files are kept by the hub's shared draft (kv `shared_drafts`). */
  private ownDraft(key: number): boolean {
    if (key === DRAFT) return false;
    const c = this.data.chat(key);
    return c !== undefined && c.home === "";
  }

  /** kv `composer_drafts` as the composers stand, when that changed. */
  private persistComposers(): void {
    if (this.leavingNow) return;
    const json = JSON.stringify(keptJson(this.composers(), (k) => this.ownDraft(k)));
    if (json === this.keptJson) return;
    this.keptJson = json;
    try {
      this.data.store.set(COMPOSERS_KEY, json);
    } catch {
      // The store closed under it (the window outlives the hub by a moment at a restart).
    }
  }

  /** A composer changed: it's written a moment later (several changes write once); after the snapshot, at once. */
  private composerChanged(): void {
    if (this.leavingNow) {
      const k = this.key();
      try {
        this.data.store.set(LATE_KEY, JSON.stringify({ key: k, ...this.composerOf(k) }));
      } catch {
        // as above
      }
      return;
    }
    this.keepComposers.poke();
  }

  /** The composer for `key` holds `e` (the window's own if it's the one shown). */
  private putComposer(key: number, e: ComposerEntry): void {
    if (e.text === "") this.drafts.delete(key);
    else this.drafts.set(key, e.text);
    const mentions = e.mentions.map(mentionFromJson).filter((m): m is Mention => m !== null);
    if (mentions.length > 0) this.mentions.set(key, mentions);
    else this.mentions.delete(key);
    const files = e.files.filter((f) => existsSync(f));
    if (files.length > 0) this.attached.set(key, files);
    else this.attached.delete(key);
    if (e.picked.length > 0) this.pickedTokens.set(key, [...e.picked]);
    else this.pickedTokens.delete(key);
    this.cursors.set(key, e.cursor);
    if (key === this.key()) {
      this.win.draft = e.text;
      this.win.set_cursor(Math.min(e.cursor, Buffer.byteLength(e.text)));
      this.refreshFiles();
    }
  }

  /**
   * The composers as the last run left them, crash or not: this PC's own chats from the hub's shared drafts (the ones
   * this PC wrote: another device's comes in as it always does, when the chat opens), the rest from kv `composer_drafts`.
   */
  resumeComposers(): void {
    const kept = parseKept(this.data.store.get(COMPOSERS_KEY));
    const me = this.shellMesh.me();
    for (const c of this.data.chats) {
      if (c.home !== "" || !this.shellMesh.draft) continue;
      const d = this.shellMesh.draft(c.id);
      if (!d || d.by !== me || (d.text.trim() === "" && d.mentions.length === 0 && (d.files ?? []).length === 0)) continue;
      const files = d.files ?? [];
      const cursor = kept.cursors.get(c.id) ?? Buffer.byteLength(d.text);
      this.putComposer(c.id, { text: d.text, cursor, mentions: d.mentions, files, picked: kept.picked.get(c.id) ?? [] });
      this.draftSync.took(c.id, d, { text: d.text, mentions: this.mentions.get(c.id) ?? [], files: this.attached.get(c.id) ?? [] });
    }
    for (const [k, e] of kept.full) if (k === DRAFT || (this.data.chat(k) && !this.ownDraft(k))) this.putComposer(k, e);
    this.keptJson = this.data.store.get(COMPOSERS_KEY) ?? "";
  }

  /** The window's state for the next process (kv `reload_state`), taken the moment before it takes over. */
  snapshot(): Record<string, unknown> {
    this.drafts.set(this.key(), this.win.draft);
    this.persistComposers();
    const open = this.view === "chat" ? this.openedOf(this.chatId) : null;
    const settings = this.page === "settings" ? this.pages.settingsNow() : null;
    const snap: UiSnapshot = {
      at: Date.now(),
      view: this.view === "chat" ? { t: "chat", id: this.chatId } : { t: "draft" },
      draftRepo: this.draftRepo,
      draftMain: this.draftMain,
      composers: this.composers(),
      sel: { ...this.sel },
      draftWt: { ...this.draftWt },
      draftHere: [...this.draftHere],
      draftPicked: [...this.draftPicked],
      page: this.page === "settings" ? (settings ? { kind: "settings", ...settings } : { kind: "settings", tab: "general", search: "", scroll: 0, fields: {} }) : this.page === null ? null : { kind: this.page },
      pageBack: this.pageBack,
      transcript: open ? { chat: this.chatId, limit: open.limit, follow: this.win.at_end, fromEnd: this.win.transcript_from_end, groups: [...open.groups], cards: [...open.cards] } : null,
      sideQuery: this.query,
      sideScroll: this.win.side_scroll,
      panes: { right: this.paneSnap("right"), bottom: this.paneSnap("bottom"), max: this.surfaces.max },
      dialog: this.renaming !== null && this.win.dialog_id === "dialog" ? { kind: "rename-chat", id: this.renaming, input: this.win.dialog_input } : null,
      revs: this.draftSync.appliedRevs(),
      splits: this.split.snapshot(),
      hub: this.hubSnap(),
    };
    return snapshotJson(snap);
  }

  /** The snapshot is written and the next process starts: what the composer takes until then goes to kv `composer_late`. */
  leaving(): void {
    this.keepComposers.flush();
    this.persistResume(true);
    this.leavingNow = true;
  }

  /** The old window's last edits (kv `composer_late`), once it's gone: into the composer if nothing was typed here since. */
  takeLate(restored: { key: number; text: string } | null): void {
    const raw = this.data.store.get(LATE_KEY);
    if (raw === null || raw === "") return;
    this.data.store.set(LATE_KEY, "");
    let late: (ComposerEntry & { key: number }) | null = null;
    try {
      const v = JSON.parse(raw) as Partial<ComposerEntry & { key: number }>;
      if (typeof v.key === "number" && typeof v.text === "string") late = { key: v.key, text: v.text, cursor: Number(v.cursor) || 0, mentions: Array.isArray(v.mentions) ? v.mentions : [], files: Array.isArray(v.files) ? v.files : [], picked: Array.isArray(v.picked) ? v.picked : [] };
    } catch {
      return;
    }
    if (late === null) return;
    const before = restored?.key === late.key ? restored.text : (this.drafts.get(late.key) ?? "");
    const now = late.key === this.key() ? this.win.draft : (this.drafts.get(late.key) ?? "");
    if (now !== before || late.text === now) return;
    this.putComposer(late.key, late);
    this.composerChanged();
  }

  private paneSnap(d: Dock): PaneSnap {
    const p = this.surfaces.panes[d];
    const tabs: PaneTab[] = [];
    let active = 0;
    p.surfaces.forEach((s, i) => {
      let t: PaneTab | null = null;
      if (s.kind === "chooser" || s.kind === "devices") t = { kind: s.kind };
      else if (s.kind === "terminal") t = s.term.shell && s.term.alive ? { kind: "shell", title: s.term.title, cwd: s.term.cwd } : null;
      else if (s.kind === "files" && s.files instanceof FileBrowser) t = { kind: "files", device: s.files.dev.key, path: s.files.path };
      else if (s.kind === "list") t = { kind: "list", id: s.list.id, title: s.list.title };
      if (t === null) return;
      if (i <= p.active) active = tabs.length;
      tabs.push(t);
    });
    return { open: p.open && tabs.length > 0, active: Math.min(active, Math.max(0, tabs.length - 1)), tabs };
  }

  /** The panes' tabs as a restart left them (a terminal is a new shell in its folder). */
  private restorePanes(panes: NonNullable<UiSnapshot["panes"]>, again = true): void {
    let missing = false;
    for (const d of ["right", "bottom"] as const) {
      const snap = panes[d];
      const pane = this.surfaces.panes[d];
      if (pane.surfaces.length > 0 || snap.tabs.length === 0) continue;
      for (const t of snap.tabs) {
        if (t.kind === "chooser" || t.kind === "devices") pane.surfaces.push({ kind: t.kind });
        else if (t.kind === "list") pane.surfaces.push({ kind: "list", list: { id: t.id, title: t.title } });
        else if (t.kind === "shell") {
          if (!existsSync(t.cwd)) continue;
          try {
            pane.surfaces.push({ kind: "terminal", term: new Terminal(t.title, t.cwd, [], { PATH: providers.childPath() }, () => this.termWake()) });
          } catch {
            // no PTY: the tab stays closed
          }
        } else if (t.kind === "files") {
          const dev = this.paired.find((x) => x.key === t.device);
          const host = dev ? this.hub.deviceHost(dev) : null;
          if (!dev || !host) {
            missing = true;
            continue;
          }
          const home = homedir();
          pane.surfaces.push({ kind: "files", files: new FileBrowser(dev, host.ssh, t.path, { home, downloads: () => deviceDownloadsDir(home), wake: () => this.refreshPanes(), ...(dev.here ? { spawn: spawnLocal } : {}) }) });
        }
      }
      pane.active = Math.min(snap.active, Math.max(0, pane.surfaces.length - 1));
      pane.open = snap.open && pane.surfaces.length > 0;
    }
    if (panes.max !== null && this.surfaces.panes[panes.max].open) this.surfaces.max = panes.max;
    this.refreshPanes();
    // A PC's files need the paired devices, which come in a moment after the start.
    if (missing && again) {
      setTimeout(() => {
        const files = { right: { ...panes.right, tabs: panes.right.tabs.filter((t) => t.kind === "files") }, bottom: { ...panes.bottom, tabs: panes.bottom.tabs.filter((t) => t.kind === "files") }, max: null };
        for (const d of ["right", "bottom"] as const) {
          for (const t of files[d].tabs) {
            if (t.kind !== "files") continue;
            const dev = this.paired.find((x) => x.key === t.device);
            const host = dev ? this.hub.deviceHost(dev) : null;
            if (!dev || !host) continue;
            const home = homedir();
            this.surfaces.panes[d].surfaces.push({ kind: "files", files: new FileBrowser(dev, host.ssh, t.path, { home, downloads: () => deviceDownloadsDir(home), wake: () => this.refreshPanes(), ...(dev.here ? { spawn: spawnLocal } : {}) }) });
          }
        }
        this.refreshPanes();
      }, 2500);
    }
  }

  /**
   * Back where the previous process was (its snapshot, read once): the page and chat, every composer with its cursor,
   * the transcript's place, the sidebar's search and scroll, the panes, an open Rename. A snapshot that's too old
   * (the restart didn't happen when it was taken) gives back only its composers. Returns the shown composer, for
   * `takeLate`.
   */
  restore(raw: Record<string, unknown>): { key: number; text: string } | null {
    const s = parseSnapshot(raw);
    if (s === null) return null;
    for (const [chat, rev] of s.revs) this.draftSync.seed(chat, rev);
    for (const [k, e] of s.composers) if (k === DRAFT || this.data.chat(k)) this.putComposer(k, e);
    if (!fresh(s, Date.now())) return null;
    this.hubResumed = true;
    // The stored splits as the previous process left them (its kv write may not have landed when this one read kv).
    if (s.splits !== null) this.split.restore(s.splits);
    if (s.sel) this.sel = { ...this.sel, ...s.sel };
    if (s.draftWt) this.draftWt = { ...s.draftWt };
    this.draftHere = new Set(s.draftHere);
    this.draftPicked = new Map(s.draftPicked);
    if (s.sideQuery !== "") {
      this.win.search = s.sideQuery;
      this.query = s.sideQuery;
    }
    const t = s.transcript;
    if (s.view.t === "chat" && this.data.chat(s.view.id)) {
      if (t && t.chat === s.view.id) {
        const o = this.openedOf(t.chat);
        o.limit = Math.max(o.limit, t.limit);
        o.groups = new Set(t.groups);
        o.cards = new Set(t.cards);
      }
      this.openChat(s.view.id, t && t.chat === s.view.id && !t.follow ? t.fromEnd : null);
    } else {
      const repo = s.draftRepo !== null && this.data.repo(s.draftRepo) ? s.draftRepo : null;
      this.newDraft(repo, s.draftMain);
    }
    if (s.page?.kind === "settings") {
      const tab = tabFromSlug(s.page.tab) ?? "general";
      void this.pages.restoreSettings({ ...s.page, tab });
    } else if (s.page?.kind === "prs") this.pages.openPrs();
    else if (s.page?.kind === "issues") this.pages.openIssues();
    if (s.page !== null) this.pageBack = s.pageBack !== null && this.data.chat(s.pageBack) ? s.pageBack : null;
    if (s.panes) this.restorePanes(s.panes);
    if (s.dialog?.kind === "rename-chat" && this.data.chat(s.dialog.id)) {
      this.renameDialog(s.dialog.id);
      this.win.dialog_input = s.dialog.input;
    }
    this.refreshAll();
    if (s.hub) this.resumeHub(s.hub);
    // The sidebar lays its rows out first.
    for (const ms of [0, 60, 300]) setTimeout(() => (this.win.side_scroll = s.sideScroll), ms);
    const k = this.key();
    return { key: k, text: this.win.draft };
  }

  /** HARBOR_VIEW, for screenshots: `chat[:id]` (the last chat), `settings[:tab]` or a tab's slug, `prs`, `issues`.
   * "harbor-view shown" on stderr once the page is up: scripts/shot waits for it. */
  devView(v: string, last: number): void {
    const [name = "", arg = ""] = v.split(":");
    const tab = tabFromSlug(name === "settings" ? arg || "general" : name);
    const id = Number(arg || last);
    let shown: Promise<void> = Promise.resolve();
    if (name === "devpane") {
      this.surfaces.openDevices("right");
      this.refreshPanes();
      this.refreshDevices();
    } else if (name === "chat" && this.data.chat(id)) this.openChat(id, null); // a shot of the view as kept, panes too
    else if (tab !== null) shown = this.pages.openSettings(tab);
    else if (name === "prs") this.pages.openPrs();
    else if (name === "issues") this.pages.openIssues();
    else if (name === "tab") this.selectTab(arg); // Hub's tabs: tab:persons, tab:routine
    else if (name === "resume") {
      // the crash state (kv ui_resume) comes back, as after a crash (run() does it)
    }
    else if (name !== "draft") console.error(`HARBOR_VIEW: no view ${v}`);
    // HARBOR_FAKE_ATTACH=a.png,b.txt (scripts/shot --env): files in the composer as if pasted or attached.
    for (const p of process.env.HARBOR_FAKE_ATTACH?.split(",") ?? []) {
      if (isImage(p)) this.attachImage(this.key(), p);
      else if (p !== "") this.attached.set(this.key(), [...(this.attached.get(this.key()) ?? []), p]);
    }
    this.refreshFiles();
    void shown.then(() => console.error("harbor-view shown"));
  }

  /** `fromEnd`: the transcript's place to keep (a restart's), px from the view's top to the end; else it shows the end. */
  /** A chat opened from the sidebar: the images its first frame shows are decoded first (off the main thread), so it
   * comes on screen with them drawn, not behind gray boxes; it waits at most AHEAD_WAIT_MS for them. */
  openChatReady(id: number): void {
    const ready = this.firstImages(id);
    if (ready === null) return this.openChat(id);
    const tok = ++this.openTok;
    const t0 = performance.now();
    let done = false;
    const go = (capped: boolean): void => {
      if (done) return;
      done = true;
      clearTimeout(cap);
      switchTrace.waited(performance.now() - t0, capped);
      // Another chat was opened meanwhile: that one stays.
      if (tok === this.openTok && this.data.chat(id)) this.openChat(id);
    };
    const cap = setTimeout(() => go(true), AHEAD_WAIT_MS);
    void ready.then(() => go(false), () => go(false));
  }

  private openTok = 0;

  /** The decodes the latest view's worth of chat `id`'s transcript still needs (null: none, or it's on screen
   * already). */
  private firstImages(id: number): Promise<void> | null {
    const rows = this.mediaRows;
    const chat = this.data.chat(id);
    if (!rows || !chat || (this.view === "chat" && this.page === null && (this.chatId === id || this.split.holds(id)))) return null;
    const cards = transcript.now.latestCards(this.items(id), chat.role === "lead", this.openedOf(id), Math.max(this.win.transcript_view, 400), this.meshChat.viewer(chat));
    const homeImage = this.hub.homeImage;
    const fetch = homeImage && this.meshChat.foreign(chat) ? (path: string) => homeImage(chat.id, path) : undefined;
    return rows.ahead(cards, this.data.cwd(chat), 760, this.win.scale_factor, fetch);
  }

  /** Once switching stops: the images of the chats next to the open one in the sidebar are decoded ahead (they
   * rest in the store, within its budget), so stepping to them, or clicking them, shows them at once. */
  private aheadSoon(): void {
    if (this.aheadTimer !== null) clearTimeout(this.aheadTimer);
    this.aheadTimer = setTimeout(() => {
      this.aheadTimer = null;
      if (this.view !== "chat") return;
      const rows = [...this.rows, ...(this.win.settled_open ? this.settledRows : [])];
      const ids: number[] = [];
      for (const dir of [1, -1] as const) {
        const to = stepRow(rows, dir);
        const id = to === null ? null : to.kind === "project" || to.kind === "settled-project" ? this.data.mainChat(to.id) : to.id;
        if (id !== null && id !== undefined && !ids.includes(id)) ids.push(id);
      }
      // One after the other: the decoder's threads stay free for what the screen asks for.
      void ids.reduce<Promise<void>>((p, id) => p.then(() => (this.view === "chat" ? (this.firstImages(id) ?? undefined) : undefined)), Promise.resolve());
    }, AHEAD_IDLE_MS);
  }

  private aheadTimer: ReturnType<typeof setTimeout> | null = null;

  /** Chat `id` on screen, from anywhere (the sidebar, a link, a notification, a restart): in a stored split, that
   * split comes with its pane focused; else it shows alone and every split stays as it is (splitrun.ts `opened`). */
  /** Where each chat was left (this run): its distance from the transcript's end, or null at the end. */
  private places = new Map<number, number | null>();
  /** The shown chat's reply cards (seqs) drawn so far (null: not drawn yet): new ones count up `transcript_arrived`. */
  private arrived: { chat: number | null; seqs: Set<number> | null } = { chat: null, seqs: null };

  openChat(id: number, fromEnd: number | null = null): void {
    if (!this.data.chat(id)) return;
    this.openTok++;
    switchTrace.begin(`open ${id}`);
    // A split pane on screen taking the keyboard: its transcript stays as it is, where it was read.
    const inPane = this.view === "chat" && this.page === null && this.split.holds(id);
    // WhatsApp's: the chat left keeps its place (this run); opened again, it's back there (at its end if it was).
    if (this.view === "chat" && this.page === null && this.chatId !== null && this.chatId !== id && !this.split.holds(this.chatId)) {
      this.places.set(this.chatId, this.win.at_end ? null : this.win.transcript_from_end);
    }
    if (fromEnd === null && !inPane && this.chatId !== id) fromEnd = this.places.get(id) ?? null;
    if (inPane) fromEnd = null;
    if (!inPane && this.chatId !== id) {
      this.win.transcript_open_rev = (this.win.transcript_open_rev || 0) + 1;
      this.win.transcript_arrived = 0;
      this.arrived = { chat: id, seqs: null };
    }
    // The transcript sticks to the end before the new cards come in, so the chat's first frame shows its end, not
    // the place the last one was read at.
    if (fromEnd === null && !inPane) this.win.scroll_to_end();
    this.leaveComposer();
    this.page = null;
    this.refreshInvite();
    this.view = "chat";
    this.chatId = id;
    this.split.opened(id);
    this.selection = null;
    this.win.sel_shown = false;
    this.engine.unread.delete(id);
    this.engine.failed.delete(id);
    // Every switch: written once the switching stops (a write can wait on a busy disk).
    this.data.store.setLater("last_chat", String(id));
    this.enterComposer(id);
    this.syncDraft(id);
    this.draftSync.shown(id, { text: this.win.draft, mentions: this.mentions.get(id) ?? [], files: this.attached.get(id) ?? [] });
    this.closePopup();
    switchTrace.mark("composer");
    // The sidebar marks the chat now; the rest of it (statuses, marks) follows once the chat is on the screen.
    if (this.markActive()) this.sidebarSoon();
    else this.refreshSidebar();
    switchTrace.mark("sidebar");
    // A chat that comes on screen draws first only its latest cards that fill the view; the rest of its page
    // comes in above them right after, out of sight (the view stays at the end).
    const o = this.openedOf(id);
    const fresh = fromEnd === null && this.cardsOf !== id && !inPane;
    o.fill = fresh ? this.win.transcript_view * FILL_VIEWS : undefined;
    this.refreshView();
    switchTrace.mark("view");
    if (fresh) this.restSoon(id);
    this.syncFiles();
    // Laid out now, at its end: the first frame shows it there. A long chat's first layout can still take a few
    // frames, so its end is sought until then, unless the reader scrolled up meanwhile.
    if (inPane) {
      // Nothing to seek: the pane shows what it showed.
    } else if (fromEnd === null) {
      this.win.scroll_to_end();
      for (const ms of [30, 120, 400, 900]) setTimeout(() => this.view === "chat" && this.chatId === id && this.win.transcript_follow && this.win.scroll_to_end(), ms);
    }
    else {
      for (const ms of [0, 30, 120, 400, 900, 1600]) setTimeout(() => this.view === "chat" && this.chatId === id && this.win.transcript_keep(fromEnd), ms);
      // Its images have come in by then: the view goes back to its usual anchoring.
      setTimeout(() => this.view === "chat" && this.chatId === id && this.win.transcript_anchor_off(), 4000);
    }
    this.composerChanged();
    this.aheadSoon();
    switchTrace.end();
  }

  /** A chat started (or joined) from the draft screen comes on screen as any chat opened: a new one alone (it's in no
   * split), every stored split kept for when one of its chats is opened again. */
  private showSent(id: number): void {
    this.view = "chat";
    this.chatId = id;
    this.split.opened(id);
  }

  /** The shown composer is left: its text and cursor stay with its key. */
  private leaveComposer(): void {
    const k = this.key();
    this.drafts.set(k, this.win.draft);
    this.cursors.set(k, this.win.cursor);
  }

  /** The composer for `key` comes on screen, its cursor where it was left. */
  private enterComposer(key: number): void {
    const text = this.drafts.get(key) ?? "";
    this.win.draft = text;
    const at = this.cursors.get(key);
    if (at !== undefined) this.win.set_cursor(Math.min(at, Buffer.byteLength(text)));
  }

  /** The open chat's sidebar row (or its project's, for a main chat) becomes the marked one, the one marked before
   * no longer is: without building the sidebar again. False when the open chat has no row as it stands (a folded
   * project draws its open chat's row only while it's open): the sidebar has to be built again. */
  private markActive(): boolean {
    const chat = this.view === "chat" ? this.chatId : null;
    const main = chat === null ? undefined : this.data.chat(chat)?.repoId;
    const want = (r: SideRow): boolean => {
      if (r.kind === "thread" || r.kind === "loose") return r.id === chat;
      if (r.kind === "project") return (chat !== null && main !== null && main !== undefined && r.id === main && this.data.mainChat(main) === chat) || (this.view === "draft" && this.draftMain && this.draftRepo === r.id);
      return false;
    };
    let found = chat === null;
    for (const m of [this.rows, this.settledRows]) {
      for (let i = 0; i < m.length; i++) {
        const r = m.rowData(i);
        if (!r) continue;
        const a = want(r);
        found ||= a && (r.kind === "thread" || r.kind === "loose" || r.kind === "project");
        if (r.active !== a) m.setRowData(i, { ...r, active: a });
      }
    }
    return found;
  }

  /** The whole sidebar, built again a moment from now (after the frame that's coming): switching through chats
   * quickly builds it once. */
  private sidebarSoon(): void {
    if (this.sidebarTimer !== null) clearTimeout(this.sidebarTimer);
    this.sidebarTimer = setTimeout(() => {
      this.sidebarTimer = null;
      this.refreshSidebar();
    }, 60);
  }

  private sidebarTimer: ReturnType<typeof setTimeout> | null = null;

  /** The rest of the open chat's page, built a moment after its first frame (`Opened.fill`): switching through
   * chats quickly builds only what each one shows. */
  private restSoon(id: number): void {
    if (this.restTimer !== null) clearTimeout(this.restTimer);
    // The chat before it, left before its page was whole: whatever shows it next (a split pane) builds it all.
    const before = this.restChat === id ? undefined : this.opened.get(this.restChat);
    if (before) before.fill = undefined;
    this.restChat = id;
    this.restTimer = setTimeout(() => {
      this.restTimer = null;
      const o = this.opened.get(id);
      if (!o || o.fill === undefined) return;
      o.fill = undefined;
      if (this.view !== "chat" || this.chatId !== id) return;
      const end = this.win.at_end;
      const above = this.win.transcript_height;
      this.refreshCards();
      if (end) this.win.scroll_to_end();
      else this.keepAbove(above);
    }, REST_MS);
  }

  private restTimer: ReturnType<typeof setTimeout> | null = null;
  private restChat = -1;

  private openProject(repo: number): void {
    const main = this.data.mainChat(repo);
    if (main !== null) this.openChatReady(main);
    else this.newDraft(repo, true);
  }

  newDraft(repo: number | null, main = false): void {
    this.leaveComposer();
    this.page = null;
    this.refreshInvite();
    this.view = "draft";
    this.draftRepo = repo;
    this.draftMain = main && repo !== null;
    this.enterComposer(DRAFT);
    this.closePopup();
    this.refreshAll();
    this.win.focus_composer();
    this.composerChanged();
  }

  /** The split panes' view of the shell: what a pane's header says, its cards, and opening one. */
  private splitPanes(): SplitPanes {
    return new SplitPanes({
      win: this.win,
      get: (k) => this.data.store.get(k),
      // Written at every switch (the focused pane's chat): once the switching stops.
      set: (k, v) => this.data.store.setLater(k, v),
      shown: () => (this.view === "chat" && this.page === null ? this.chatId : null),
      // Deleted or settled: out of its split.
      alive: (id) => {
        const c = this.data.chat(id);
        return c !== undefined && !c.settled;
      },
      info: (id) => this.paneInfo(id),
      cards: (id, media) => this.paneCards(id, media),
      // Every pane draws from the one store of decoded images: a chat that moves to another pane, or comes back, finds them.
      media: (changed) => (this.mediaPkg && this.mediaRows ? new MediaRows(this.mediaPkg, changed, (p) => this.nativeImage(p), undefined, this.mediaRows.store) : null),
      release: (id) => {
        if (this.view === "chat" && id === this.chatId) return;
        this.warm.leave(id);
      },
      toggle: (id, seq) => transcript.now.toggle(this.openedOf(id), seq),
      openChat: (id, fromEnd) => this.openChat(id, fromEnd),
      focusComposer: () => this.win.focus_composer(),
      cardAct: (seq, a) => this.win.card_act(seq, a),
      sidebar: () => this.refreshSidebar(),
      relaid: () => this.refreshView(),
      schedule: () => {
        this.cardsDirty = true;
        this.schedule(80);
      },
      sameCard,
      sameBlock: (a, b) => transcript.now.sameBlock(a, b),
    });
  }

  private paneInfo(id: number): PaneInfo {
    const c = this.data.chat(id);
    const row = c ? ([...this.rows].find((r) => r.id === id && (r.kind === "thread" || r.kind === "loose")) ?? [...this.settledRows].find((r) => r.id === id && r.kind === "loose")) : undefined;
    // The focused pane's composer is the usual one (its draft is the window's).
    const draft = (id === this.chatId && this.view === "chat" ? this.win.draft : this.drafts.get(id)) ?? "";
    const sel = c ? { account: c.account, model: c.model, effort: c.effort, access: c.access, device: c.device } : this.newSel();
    const { state, mine } = this.composerStateOf(c, sel, draft, false);
    const strip = this.stripOf(c);
    const repoId = c?.repoId ?? null;
    return {
      // A project's main chat (as its sidebar row drags it in) goes by the project's name, as that row does.
      title: paneTitle(c, repoId === null ? null : (this.data.repo(repoId)?.name ?? null), repoId === null ? null : this.data.mainChat(repoId)),
      status: row?.status ?? null,
      running: this.running(id),
      draft,
      composer: state,
      logo: this.logoOf(kindOfAccount(sel.account)),
      photo: this.photoPixels(mine?.photo ?? ""),
      bar: barData(this.chatBar(c, c ? this.paneWsInfo(c) : null, null)),
      strip: strip.rows,
      stripView: strip.view,
      mem: this.memFigures.get(id) ?? null,
    };
  }

  /** A split pane's footer: its chat's last answer from the PC, asked again (once at a time) after 10 s. */
  private paneWsInfo(c: Chat): WsInfo | null {
    if (this.view === "chat" && c.id === this.chatId && this.wsKey === new URLSearchParams({ chat: String(c.id) }).toString()) return this.wsInfo;
    const e = this.paneWs.get(c.id);
    if (e !== undefined && Date.now() - e.at <= 10_000) return e.info;
    const next = { info: e?.info ?? null, at: Date.now() };
    this.paneWs.set(c.id, next);
    if (this.paneWs.size > 32) for (const k of this.paneWs.keys()) if (this.paneWs.size > 32 && !this.split.holds(k)) this.paneWs.delete(k);
    const call = this.hub.call;
    if (call)
      void call("GET", "v1/workspace", { chat: String(c.id) }).then(
        (r) => {
          next.info = r.status < 300 && typeof r.body === "object" && r.body !== null ? (r.body as WsInfo) : null;
          this.split.refreshHeads();
        },
        () => {},
      );
    return next.info;
  }

  /** A split pane's transcript, built as the usual view builds the open chat's (no queued message being edited). */
  private paneCards(id: number, rows: MediaRows | null): { cards: CardData[]; running: boolean } {
    const chat = this.data.chat(id);
    if (!chat) return { cards: [], running: false };
    const since = this.engine.liveSince(chat.id);
    const subs = chat.role === "lead" ? this.engine.liveSubs(chat.id).length : 0;
    const waits = since === null ? this.engine.waiting(chat.id) : null;
    const status = since !== null ? `Working… ${elapsed(Math.floor((Date.now() - since) / 1000))}${transcript.now.subsRunning(subs)}` : waits !== null ? { text: waiting.waitText(waits, now(), utcOffset()), tone: "waiting" as const } : "";
    const cwd = this.data.cwd(chat);
    const homeImage = this.hub.homeImage;
    const fetch = homeImage && this.meshChat.foreign(chat) ? (path: string) => homeImage(chat.id, path) : undefined;
    const next = transcript.now.transcriptCards(this.items(chat.id), chat.role === "lead", [], this.openedOf(chat.id), status, utcOffset(), rows ? (c) => rows.rows(c, cwd, 760, this.win.scale_factor, fetch) : undefined, this.meshChat.viewer(chat), this.linkTitle(), this.messageFiles(chat));
    const running = this.engine.running(chat.id);
    const held = this.engine.queue.held.has(chat.id);
    const queue = transcript.now.queueCards(
      this.engine.queued(chat.id).map((m) => ({ id: m.id, text: m.text, files: m.files.length, written: m.written, steering: m.intent !== "", note: m.note, editing: m.editing, mentions: m.mentions })),
      { running, steerable: running && this.engine.steering(chat.id) !== "no" && !held, held, editing: null, unfolded: this.unfolded.has(chat.id) },
    );
    if (rows) {
      switchTrace.gray(rows.waiting);
      rows.waiting = 0;
    }
    rows?.sweep();
    return { cards: transcript.now.withQueue(next, queue), running };
  }

  refreshAll(): void {
    this.refreshSidebar();
    this.refreshView();
    this.syncFiles();
  }

  private syncFiles(): void {
    const items = this.fileItems();
    sync(this.files, items, sameFile);
    const tiles = items.filter((f) => f.tile).length;
    if (this.win.file_tiles !== tiles) this.win.file_tiles = tiles;
  }

  private fileItems(): FileItem[] {
    return this.attachStrip.items(this.attached.get(this.key()) ?? [], this.attached.values(), true);
  }

  private fileHost(): FileHost {
    return {
      // Any chat on screen may show the file.
      changed: () => this.changed(null),
      toast: (m) => this.toast(m),
      show: (path, group, pictures) => void this.openImageIn(path, group, pictures),
      openFile: (path) => osDesktop.openFile(path),
      media: () => this.media,
      native: (p) => this.nativeImage(p),
    };
  }

  /** The cards of a message's files in chat `c` (filecards.ts): those a user's message was sent with, or those a reply
   * attached (with Download). A file of another PC's chat is fetched from that PC; only a reply's kept copy, whose path
   * says what's in it, may already be here. */
  private messageFiles(c: Chat): (card: Card) => FileCardData[] {
    const foreign = this.meshChat.foreign(c);
    const homeFile = this.hub.homeFile;
    const from: FileFrom = {
      here: (f) => {
        const path = f.path ?? "";
        if (!foreign || (f.download === true && this.media?.files.servable(path) === true && existsSync(path))) return path;
        return this.media?.files.fetchedPath(f.key, f.name) ?? null;
      },
      fetch: async (f) => {
        const files = this.media?.files;
        const path = f.path ?? "";
        if (!files) return { path: null, error: "Hub is still starting: try again in a moment" };
        // Its copy may still be under way.
        if (!foreign) return files.servable(path) && (await files.fileWait(path)) ? { path, error: "" } : { path: null, error: "it's no longer on this PC" };
        if (!homeFile) return { path: null, error: "its PC can't be reached" };
        return { path: await files.fetched(f.key, f.name, (at) => this.homePart([c], path, at)), error: "" };
      },
    };
    const file = (path: string, name: string, size: number | null, download: boolean): FileCardData => {
      // One of unknown size isn't downloaded from another PC by itself.
      const f: CardFile = { key: `${c.gid || c.id}:${path}`, name, size, path, download, auto: !foreign || size !== null };
      return this.fileCards.card(f, from);
    };
    return (card) => {
      if (card.kind === "user") return card.files.map((p) => file(p, p.split(/[\\/]/).at(-1) ?? p, null, false));
      return card.kind === "text" ? attachments(card.text).map((a) => file(a.path, a.name, a.size, true)) : [];
    };
  }

  /** A part of a file, from `at` on, from the PC one of `chats` runs on. */
  private async homePart(chats: readonly Chat[], path: string, at: number): Promise<{ body: Uint8Array; total: number | null } | null> {
    for (const c of chats) {
      const a = (await this.hub.homeFile?.(c.id, path, `bytes=${at}-`)) ?? null;
      if (a === null || (a.status !== 200 && a.status !== 206)) continue;
      const total = /\/(\d+)$/.exec(a.range ?? "")?.[1];
      return { body: a.body, total: total !== undefined ? Number(total) : a.status === 200 ? at + a.body.length : null };
    }
    return null;
  }

  private refreshView(): void {
    const w = this.win;
    const chat = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    w.view = this.page ?? this.view;
    const repo = chat ? (chat.repoId === null ? undefined : this.data.repo(chat.repoId)) : this.draftRepo === null ? undefined : this.data.repo(this.draftRepo);
    const parent = chat?.role === "sub" && chat.parent !== null ? this.data.chat(chat.parent) : undefined;
    const st = repo ? this.gitOf(repo.id) : null;
    w.crumbs = {
      icon: repo ? ICONS.FOLDER : ICONS.SQUARE_DASHED,
      project: repo?.name ?? "No project",
      parent: chat?.role === "sub" ? (parent?.title ?? "Lead") : "",
      title: chat ? (chat.role === "sub" ? chat.name : chat.title) : this.draftMain ? "Main chat" : "New thread",
      branch: this.headBranch(st?.branch ?? ""),
    };
    w.team_enabled = this.teamLead()?.role === "lead";
    this.refreshTeam();
    this.refreshStrip();
    const empty = chat ? this.items(chat.id).length === 0 : true;
    w.hero = this.view === "draft" || (chat?.role === "lead" && empty);
    w.hero_subtitle = chat ? `The lead plans and delegates to subagents in ${repo?.name ?? ""}.` : (repo?.name ?? "No project");
    w.hero_link = !chat;
    w.hero_note = !chat && this.draftMain ? "Starts the project's main chat: its row opens it from now on" : "";
    const away = chat ? this.meshChat.readOnly(chat) : null;
    w.read_only = chat?.role === "chat" || away !== null;
    w.read_only_text = away ?? "This is an earlier chat, kept read-only. Start a new chat in the project to continue.";
    w.read_only_action = away === null && chat?.repoId !== null && chat?.repoId !== undefined ? "New chat" : "";
    w.chat_running = chat ? this.running(chat.id) : false;
    this.split.render();
    this.refreshComposer();
    this.refreshCards();
  }

  /** The running subagents over a lead's composer (agentstrip.rs `agent_strip`). */
  private refreshStrip(): void {
    const lead = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    const { rows, view } = this.stripOf(lead);
    sync(this.stripRows, rows, sameStripRow);
    const w = this.win;
    w.strip_title = view.title;
    w.strip_names = view.names;
    w.strip_header = view.header;
    w.strip_folded = view.folded;
    w.strip_open = view.open;
  }

  /** Chat `lead`'s strip: its running subagents, and how the strip shows them. */
  private stripOf(lead: Chat | undefined): { rows: StripRow[]; view: { title: string; names: string; header: boolean; folded: boolean; open: boolean } } {
    const subs = lead?.role === "lead" ? this.engine.liveSubs(lead.id) : [];
    const queued = lead ? this.engine.subsOf(lead.id).reduce((n, c) => n + (this.engine.pending.get(c.id)?.length ?? 0), 0) : 0;
    const v = stripView(subs.length, queued, lead ? (this.stripFold.get(lead.id) ?? null) : null);
    const rows = subs.map(([c, secs]) => {
      const acc = this.account(c.account);
      const kind = acc?.kind ?? kindOfAccount(c.account);
      return { id: c.id, name: c.name, logo: this.logoOf(kind), badge: this.badgeOf(c.account, acc), tip: richTip({ title: c.name, sub: this.modelLabel(kind, c.model), rows: [["Task", c.title], ["Working", stripElapsed(secs)]] }) };
    });
    return { rows, view: { title: v.title, names: subs.map(([c]) => c.name).join(", "), header: v.header, folded: v.folded, open: v.open } };
  }

  /** The team panel beside a lead chat (teamui.rs `team_panel`). */
  /** The lead the Agents column shows: the open chat; beside split panes, the focused pane's chat when it's a lead,
   * else the first pane's that is one (so the column, and the panes' widths, stay as the keyboard moves between them). */
  private teamLead(): Chat | undefined {
    if (this.view !== "chat") return undefined;
    const open = this.data.chat(this.chatId);
    if (open?.role === "lead") return open;
    for (const id of this.split.onScreenChats()) {
      const c = this.data.chat(id);
      if (c?.role === "lead") return c;
    }
    return open;
  }

  private refreshTeam(): void {
    const lead = this.teamLead();
    if (!lead || lead.role !== "lead") {
      for (const m of [this.teamAgentRows, this.teamSettledRows]) sync(m, []);
      sync(this.wakeRows, []);
      sync(this.hookRows, []);
      sync(this.procRows, []);
      sync(this.earlierRows, []);
      return;
    }
    sync(
      this.earlierRows,
      lead.repoId === null ? [] : earlierChats(this.data.chats, lead.repoId).map((c) => ({ id: c.id, title: c.title, ago: ago(c.updated, now()) })),
      sameJson,
    );
    sync(
      this.procRows,
      this.engine.procs
        .filter((p) => p.lead === lead.id)
        .map((p) => {
          const open = this.procsOpen.has(p.id);
          const tail = open ? p.tail(30) : "";
          return { id: p.id, name: p.name, url: p.url ?? "", cmd: p.cmd, open, output: open && tail === "" ? "(no output yet)" : tail };
        }),
      sameJson,
    );
    const t = now();
    const off = utcOffset();
    const marks = loadMarks(this.data.store.get("agent_settle"));
    const busy = (id: number) => ({ running: this.engine.live(id), pending: this.engine.pending.get(id)?.length ?? 0, queued: this.engine.queued(id).length, paused: this.engine.paused.has(id) });
    const subs = this.engine.subsOf(lead.id);
    const { active, settled } = teamAgents(subs, (id) => this.engine.live(id), (c) => agentSettled(busy(c.id), marks, c, t));
    const row = (c: (typeof subs)[number], isSettled: boolean): AgentRow => {
      const since = this.engine.liveSince(c.id);
      const limit = this.engine.limits.paused.get(c.id);
      const card = agentCard({ running: since === null ? null : Math.floor((Date.now() - since) / 1000), queued: this.engine.pending.get(c.id)?.length ?? 0, paused: limit ? { at: limit.at } : null, updated: c.updated }, isSettled, false, t, off);
      const acc = this.account(c.account);
      const kind = acc?.kind ?? kindOfAccount(c.account);
      return {
        id: c.id,
        name: c.name,
        // Its account, then its model: the account line opens the account menu.
        model: `${acc ? providers.short(acc) : c.account} · ${this.modelLabel(kind, c.model)}`,
        task: c.title,
        status: card.status.text,
        status_icon: card.status.icon === null ? "" : ICONS[card.status.icon],
        status_color: token(card.status.color, this.dark),
        running: since !== null,
        settled: isSettled,
        logo: this.logos.get(`${kind}:${this.dark}`) ?? { width: 1, height: 1, data: new Uint8ClampedArray(4) },
        badge: this.badgeOf(c.account, acc),
      };
    };
    sync(this.teamAgentRows, active.map((c) => row(c, false)), sameJsonRow);
    // The corner badge (app.slint): how many agents, and how many are working now.
    this.win.team_count = active.length;
    this.win.team_running = active.filter((c) => this.engine.live(c.id)).length;
    sync(this.teamSettledRows, settled.map((c) => row(c, true)), sameJsonRow);
    sync(
      this.wakeRows,
      this.engine.timers.filter((x) => x.chatId === lead.id).map((x) => ({ id: x.id, time: localHm(x.at, off), tip: `in ${until(x.at, t)}`, reason: x.reason })),
      sameJson,
    );
    this.win.team_has_project = lead.repoId !== null;
    if (this.win.team_chat_title !== lead.title) this.win.team_chat_title = lead.title;
    sync(
      this.hookRows,
      this.engine.webhooks
        .filter((h) => h.repoId === lead.repoId)
        .map((h) => {
          const [local, pub] = this.engine.hookUrl(h.token);
          const card = webhookCard(h, local, pub, t);
          return { id: h.id, name: h.name, public: card.badge === "Public", calls: card.calls, description: card.description ?? "", url: card.url };
        }),
      sameJson,
    );
    for (const c of subs) {
      const kind = this.account(c.account)?.kind ?? kindOfAccount(c.account);
      const key = `${kind}:${this.dark}`;
      if (!this.logos.has(key)) {
        void providerLogo(kind, token("fg", this.dark)).then((p) => {
          this.logos.set(key, p);
          this.refreshTeam();
        });
      }
    }
  }

  /** Where the open chat's transcript is built: the usual view's models, or (split) its pane's. */
  private target(): PaneTarget {
    const pane = this.view === "chat" ? this.split.target(this.chatId) : null;
    if (pane !== null) return pane;
    return {
      cards: this.cards,
      live: this.liveBlocks,
      media: this.mediaRows,
      setLive: (seq) => {
        if (this.win.live_seq !== seq) this.win.live_seq = seq;
      },
    };
  }

  /** The open chat's cards as built (the usual view's, or its split pane's). */
  private shownCards(): slint.ArrayModel<CardData> {
    return (this.view === "chat" ? this.split.target(this.chatId)?.cards : undefined) ?? this.cards;
  }

  /** While a reply streams, its blocks go to the live model and its card row carries none. */
  private live(cards: CardData[], running: boolean, t: PaneTarget): CardData[] {
    let at = -1;
    if (running) {
      for (let i = cards.length - 1; i >= 0; i--) {
        const k = cards[i]?.kind;
        if (k === "text") at = i;
        if (k !== "status" && k !== "space") break;
      }
    }
    const card = cards[at];
    if (!card) {
      t.setLive(-1, running);
      if (t.live.length > 0) sync(t.live, []);
      return cards;
    }
    sync(t.live, card.blocks, transcript.now.sameBlock);
    t.setLive(card.seq, running);
    let bare = this.bare.get(card);
    if (!bare) this.bare.set(card, (bare = { ...card, blocks: [] }));
    const out = cards.slice();
    out[at] = bare;
    return out;
  }

  /** Scrolled near the top of what's built: one more page of earlier cards above, the view kept where it was. */
  private loadEarlier(): void {
    const shown = this.shownCards();
    if (this.view !== "chat" || shown.rowCount() < 2 || shown.rowData(1)?.kind !== "earlier") return;
    const o = this.openedOf(this.chatId);
    if (Date.now() - o.grew < 250) return;
    const above = this.win.transcript_height;
    // Still its first cards alone: the rest of the page first.
    if (o.fill !== undefined) o.fill = undefined;
    else earlier(o);
    this.atEndSince = null;
    this.refreshCards();
    this.keepAbove(above);
  }

  /** Cards went in above what's shown (the content was `above` px tall before): the view stays on what it showed. */
  private keepAbove(above: number): void {
    this.win.transcript_grew_above(above);
    // The page's images come in over the next moments; then the view goes back to its usual anchoring.
    if (this.anchorOff !== null) clearTimeout(this.anchorOff);
    this.anchorOff = setTimeout(() => {
      this.anchorOff = null;
      this.win.transcript_anchor_off();
    }, 3000);
  }

  /** Once the reader has been at the end of a chat for TRIM_MS, earlier pages they loaded are let go. */
  private trimEarlier(): void {
    if (this.view !== "chat" || !this.win.at_end) {
      this.atEndSince = null;
      return;
    }
    const t = Date.now();
    this.atEndSince ??= t;
    if (t - this.atEndSince < TRIM_MS) return;
    const o = this.opened.get(this.chatId);
    if (o && trim(o)) {
      this.refreshCards();
      collectSoon();
    }
  }

  private atEndSince: number | null = null;
  private anchorOff: ReturnType<typeof setTimeout> | null = null;

  private refreshCards(): void {
    this.split.flush();
    const shown = this.view === "chat" ? this.chatId : null;
    // A chat that went into another split pane keeps its transcript: that pane shows it now. One left stays warm a while.
    if (this.cardsOf !== null && this.cardsOf !== shown && !this.split.holds(this.cardsOf)) {
      this.warm.leave(this.cardsOf);
      // What the switch let go (cards, images past the rest budget) goes back once switching stops.
      collectLater();
    }
    if (shown !== null) this.warm.take(shown);
    this.cardsOf = shown;
    if (this.view !== "chat") {
      sync(this.cards, []);
      sync(this.liveBlocks, []);
      this.win.live_seq = -1;
      this.mediaRows?.sweep();
      return;
    }
    const chat = this.data.chat(this.chatId);
    if (!chat) return;
    const follow = this.win.at_end;
    const since = this.engine.liveSince(chat.id);
    const subs = chat.role === "lead" ? this.engine.liveSubs(chat.id).length : 0;
    const waits = since === null ? this.engine.waiting(chat.id) : null;
    const status = since !== null ? `Working… ${elapsed(Math.floor((Date.now() - since) / 1000))}  ·  Esc to stop${transcript.now.subsRunning(subs)}` : waits !== null ? { text: waiting.waitText(waits, now(), utcOffset()), tone: "waiting" as const } : "";
    const cwd = this.data.cwd(chat);
    // Split, the focused pane's own models (and images): the keyboard going to another pane rebuilds nothing.
    const t = this.target();
    if (t.cards !== this.cards && (this.cards.length > 0 || this.liveBlocks.length > 0)) {
      sync(this.cards, []);
      sync(this.liveBlocks, []);
      this.mediaRows?.sweep();
    }
    const rows = t.media;
    // Another PC's chat: an image that isn't on this PC comes from that PC.
    const homeImage = this.hub.homeImage;
    const fetch = homeImage && this.meshChat.foreign(chat) ? (path: string) => homeImage(chat.id, path) : undefined;
    const next = transcript.now.transcriptCards(this.items(chat.id), chat.role === "lead", [], this.openedOf(chat.id), status, utcOffset(), rows ? (c) => rows.rows(c, cwd, 760, this.win.scale_factor, fetch) : undefined, this.meshChat.viewer(chat), this.linkTitle(), this.messageFiles(chat));
    if (this.queueEdit?.chat === chat.id && !this.engine.queued(chat.id).some((q) => q.id === this.queueEdit?.id && !q.written)) this.queueEditEnd(false);
    const running = this.engine.running(chat.id);
    const held = this.engine.queue.held.has(chat.id);
    const queue = transcript.now.queueCards(
      this.engine.queued(chat.id).map((m) => ({ id: m.id, text: m.text, files: m.files.length, written: m.written, steering: m.intent !== "", note: m.note, editing: m.editing, mentions: m.mentions })),
      { running, steerable: running && this.engine.steering(chat.id) !== "no" && !held, held, editing: this.queueEdit?.chat === chat.id ? this.queueEdit.id : null, unfolded: this.unfolded.has(chat.id) },
    );
    if (rows) {
      switchTrace.gray(rows.waiting);
      rows.waiting = 0;
    }
    rows?.sweep();
    sync(t.cards, transcript.now.withQueue(this.live(next, running, t), queue), sameCard);
    if (t.cards === this.cards) this.countArrived(chat.id, next);
    if (follow) setTimeout(() => this.win.scroll_to_end(), 16);
  }


  /** Replies new at the end of the shown chat since it was drawn: `transcript_arrived` goes up by them (the "↓"'s
   *  badge while scrolled up). */
  private countArrived(chat: number, cards: readonly CardData[]): void {
    if (this.arrived.chat !== chat) this.arrived = { chat, seqs: null };
    const seqs = new Set<number>();
    for (const c of cards) if (c.kind === "text") seqs.add(c.seq);
    const before = this.arrived.seqs;
    this.arrived.seqs = seqs;
    if (!before) return;
    let max = -1;
    for (const q of before) max = Math.max(max, q);
    let n = 0;
    for (const q of seqs) if (q > max && !before.has(q)) n++;
    if (n > 0) this.win.transcript_arrived = (this.win.transcript_arrived || 0) + n;
  }

  private statusData(s: Status): StatusData {
    switch (s.kind) {
      case "working":
        return { kind: "working", text: shortElapsed(s.secs), icon: "", color: token("blue-900", this.dark) };
      case "done":
        return { kind: "done", text: "", icon: "", color: token("green-900", this.dark) };
      case "failed":
        return { kind: "failed", text: "", icon: "", color: token("red-900", this.dark) };
      case "waiting":
        return { kind: "waiting", text: s.text, icon: "", color: token("amber-900", this.dark) };
      case "limited":
        return { kind: "limited", text: s.text, icon: "", color: token("amber-900", this.dark) };
      case "busy":
        return { kind: "busy", text: "", icon: "", color: token("blue-900", this.dark) };
      case "syncing":
        return { kind: "syncing", text: "Syncing", icon: "", color: token("subtle", this.dark) };
      case "text":
        return { kind: "text", text: s.text, icon: glyph(s.icon), color: token(s.color, this.dark) };
    }
  }

  /** Waiting out a usage limit: when it lifts (null: not known); null when it isn't. */
  private limitOf(id: number): { at: number | null } | null {
    const l = this.engine.limits.paused.get(id);
    return l ? { at: l.at ?? null } : null;
  }

  /** A row's status. Working is its own turn; a lead whose subagents still run once its turn is done waits on them. */
  private chatStatus(c: Chat, idle: Status, asks: readonly secrets.Ask[]): Status {
    const since = this.engine.liveSince(c.id);
    const t = now();
    const w = since === null ? this.engine.waiting(c.id, asks) : null;
    return ownStatus(
      { working: since !== null ? Math.floor((Date.now() - since) / 1000) : null, paused: this.limitOf(c.id), typing: false, viewed: false, failed: this.engine.failed.has(c.id), waiting: w === null ? null : "Waiting", unread: this.engine.unread.has(c.id), syncing: this.syncWhy(c.id) !== null },
      idle,
      t,
      utcOffset(),
    );
  }

  refreshSidebar(): void {
    const d = this.data;
    const t = now();
    const snoozed = d.snoozed();
    const ids = sidebarOrder(d.repos, d.store.get("order_by_activity") === "1", d.chats);
    const ws = this.workspaces();
    const shown = picked(d.store.get("sidebar_workspace") ?? "", ws.all);
    const settledRepos = d.store.settledProjects();
    const whole = tree(ids, d.chats, d.mainChats(), (k) => snoozed.has(k) && (snoozed.get(k) ?? 0) > t, new Set(settledRepos.keys()));
    const placed = d.store.placement();
    // A project's PC: null for this one, else the one its folder is on ("" none known).
    const pcOf = (id: number): string | null => this.placeOf(id)?.pc ?? null;
    const tr = filteredTree(whole, shown, ws.mine, (on) => inWorkspaces(whole, on, ws.mine, ws.pcs, d.chats, placed, pcOf));
    const list = sidebarList(tr, d.chats, d.repos, this.query);
    // Share with workspace…'s mark: a chat's own shares (a project's chats show it on the project's row).
    const byId = new Map(d.chats.map((c) => [c.id, c]));
    const chatShared = (c: Chat, kind: "thread" | "loose"): Pick<SideRow, "shared" | "shared_tip"> => {
      const s = sharedWith(c, (id) => byId.get(id), placed);
      if (s.all.length === 0 || (kind === "thread" && s.all.every((x) => s.inherited.includes(x)))) return { shared: "", shared_tip: "" };
      return shareMark(ws.all, chatWorkspace(c, (id) => byId.get(id), placed, ws.mine, ws.pcs), s.all, shown);
    };
    const carried = carriedProjects(d.chats, placed);
    const projectShared = (id: number): Pick<SideRow, "shared" | "shared_tip"> => {
      const s = placed.shared?.repos.get(id) ?? [];
      return s.length === 0 ? { shared: "", shared_tip: "" } : shareMark(ws.all, projectWorkspace(id, placed, pcOf(id), ws.mine, ws.pcs, carried), s, shown);
    };
    const clash = clashingNames(d.repos);
    // A project whose folder isn't here names its PC; one of two with a name, its folder.
    const where = (id: number, name: string): { place: string; place_pc: boolean; tip: string } => {
      const repo = d.repo(id);
      if (!repo) return { place: "", place_pc: false, tip: "" };
      const dir = tilde(repo.local ?? repo.path, homedir());
      const at = this.placeOf(id);
      return { place: placeHint(at, dir, clash.has(name)), place_pc: false, tip: placeLine(at, dir) };
    };
    const rows: SideRow[] = [];
    // Rows whose status a running turn moves (its timer): refreshRunning redraws only them.
    const live: { kind: SideRow["kind"]; id: number; status: () => StatusData }[] = [];
    const asks = secrets.loadAsks(d.store);
    const panes = this.split.marks();
    const shared = this.shared();
    // The branch a chat works on: its own worktree's, else its project's checkout's.
    const branchOf = (c: Chat, dir: string | null): string => {
      if (dir !== null) return githead.branchLabel(githead.branchOf(dir)) || githead.branchLabel(basename(dir));
      // Another PC's copy: the branch that PC says it works on.
      if (c.home !== "") return this.shellMesh.remote(c.id)?.branch ?? "";
      const repo = c.repoId !== null ? d.repo(c.repoId) : undefined;
      return repo ? githead.branchLabel(githead.branchOf(repoDir(repo))) : "";
    };
    const chatRow = (c: Chat, kind: "thread" | "loose", last = false): SideRow => {
      const until = snoozed.get(`c${c.id}`) ?? null;
      const idle = chatIdle(snoozedLabel(until !== null && until > t ? until : null, t, utcOffset()), c.updated, t);
      const active = this.view === "chat" && this.chatId === c.id;
      const marks = this.marks(c);
      const dir = marks.worktree === "" ? null : this.engine.worktreeOf(c);
      const branch = branchOf(c, dir);
      // Someone else's chat: their photo, else their initials.
      const o = chatOwner(shared, c);
      const photo = o === null ? null : this.photoPixels(o.photo);
      const status = (): StatusData => this.statusData(this.chatStatus(c, idle, asks));
      if (this.engine.live(c.id)) live.push({ kind, id: c.id, status });
      return {
        kind,
        id: c.id,
        title: c.title,
        active,
        status: status(),
        letter: "",
        avatar: noPixels,
        has_avatar: false,
        settled: c.settled,
        snoozed: until !== null && until > t,
        ...marks,
        ...chatShared(c, kind),
        tip: "",
        place: "",
        place_pc: false,
        fold: "",
        ago: agoLabel(c.updated, t),
        branch,
        last,
        owner: o === null ? "" : (o.mark ?? o.badge),
        owner_tip: o === null ? "" : `${o.shown === "" ? o.person : o.shown}'s chat`,
        owner_photo: photo ?? noPixels,
        has_owner_photo: photo !== null,
        pane: panes.has(c.id),
        pane_focus: panes.get(c.id) ?? false,
        chat: dragChat(kind, c.id, null),
      };
    };
    // Folded projects show only their row (and the open chat, so you see where you are); a search unfolds them all.
    const folded = this.query.trim() === "" ? foldedOf(d.store.get(FOLDED_KEY)) : new Set<number>();
    const label = (id: number, title: string): SideRow => ({ kind: "label", id, title, active: false, status: blankStatus(), letter: "", avatar: noPixels, has_avatar: false, settled: false, snoozed: false, worktree: "", worktree_tip: "", pr: "", pr_tip: "", tip: "", place: "", place_pc: false, shared: "", shared_tip: "", ...ROW_PLAIN });
    // No "PROJECTS" label: each project is its own section head (sidebar.slint ProjectHead).
    for (const p of list.projects) {
      const main = d.mainChat(p.repo.id);
      const mainChat = main === null ? undefined : d.chat(main);
      const wakeUps = d.timers.some((x) => p.chats.some((c) => c.id === x.chatId) || x.chatId === main);
      // Snoozed, it stays where it is: muted, with when it wakes where its status goes.
      const until = snoozed.get(`r${p.repo.id}`) ?? null;
      const asleep = until !== null && until > t;
      const idle = projectIdle(wakeUps, asleep ? snoozedLabel(until, t, utcOffset()) : null);
      const selected = (main !== null && this.view === "chat" && this.chatId === main) || (this.view === "draft" && this.draftMain && this.draftRepo === p.repo.id);
      const fold = p.chats.length === 0 ? "" : folded.has(p.repo.id) ? "folded" : "open";
      const shownChats = fold === "folded" ? p.chats.filter((c) => (this.view === "chat" && this.chatId === c.id) || panes.has(c.id)) : p.chats;
      const hidden = p.chats.filter((c) => !shownChats.includes(c));
      // Folded and quiet, it says how many chats it holds.
      const status = (): StatusData => {
        const mainStatus = mainChat ? this.chatStatus(mainChat, idle, asks) : idle;
        return this.statusData(fold === "folded" && !asleep ? foldedStatus(mainChat ? mainStatus : null, hidden.map((c) => this.chatStatus(c, idle, asks)), idle.kind === "text" && idle.icon === null ? { kind: "text", icon: null, text: String(hidden.length), color: "gray-800" } : idle) : mainStatus);
      };
      if ((mainChat && this.engine.live(mainChat.id)) || (fold === "folded" && hidden.some((c) => this.engine.live(c.id)))) live.push({ kind: "project", id: p.repo.id, status });
      rows.push({
        kind: "project",
        id: p.repo.id,
        title: p.repo.name,
        active: selected,
        status: status(),
        letter: projectInitial(p.repo.name),
        avatar: this.avatar(p.repo.id) ?? noPixels,
        has_avatar: this.avatar(p.repo.id) !== null,
        settled: false,
        snoozed: asleep,
        worktree: "",
        worktree_tip: "",
        pr: "",
        pr_tip: "",
        ...where(p.repo.id, p.repo.name),
        ...projectShared(p.repo.id),
        ...ROW_PLAIN,
        fold,
        // Dragged by its name, the row is its main chat's (split panes); its grip still reorders.
        chat: dragChat("project", p.repo.id, mainChat ? mainChat.id : null),
      });
      shownChats.forEach((c, i) => rows.push(chatRow(c, "thread", i === shownChats.length - 1)));
    }
    if (list.loose.length > 0) {
      rows.push(label(0, "THREADS"));
      for (const c of list.loose) rows.push(chatRow(c, "loose"));
    }
    sync(this.rows, rows, sameSideRow);
    this.liveRows = live.flatMap((l) => {
      const at = rows.findIndex((r) => r.kind === l.kind && r.id === l.id);
      return at < 0 ? [] : [{ ...l, at }];
    });
    const projectRow = (r: { id: number; name: string }): SideRow => {
      return {
        kind: "settled-project",
        id: r.id,
        title: r.name,
        active: false,
        status: this.statusData(projectIdle(false)),
        letter: projectInitial(r.name),
        avatar: noPixels,
        has_avatar: false,
        settled: true,
        snoozed: false,
        worktree: "",
        worktree_tip: "",
        pr: "",
        pr_tip: "",
        ...where(r.id, r.name),
        ...projectShared(r.id),
        ...ROW_PLAIN,
      };
    };
    const settledRows = [...list.settledProjects.map(projectRow), ...list.settled.map((c) => chatRow(c, "loose"))];
    sync(this.settledRows, settledRows, sameSideRow);
    this.split.refreshHeads();
    const w = this.win;
    w.settled_count = settledRows.length;
    const names = ws.all.filter((x) => shown.includes(x.id)).map((x) => x.name);
    const q = this.query.trim();
    w.side_ws = ws.all.length > 0;
    w.side_ws_on = shown.length > 0;
    // Projects drag to reorder unless a search is typed: under a workspace filter the hidden ones keep their places,
    // and in Last activity order a drag switches to Manual from the order on screen (`reorder`).
    w.side_drag = q === "";
    w.side_ws_tip = names.length === 0 ? "Workspace" : `Workspace: ${names.join(", ")}`;
    w.side_empty = list.projects.length > 0 ? "" : q !== "" ? "search" : shown.length > 0 ? (list.loose.length === 0 && list.settled.length === 0 ? "ws" : "") : d.repos.length === 0 ? "projects" : "";
    this.projectsBadge();
    w.side_empty_desc = w.side_empty === "ws" ? `No chats of ${names.length === 1 ? names[0] : "these workspaces"} reach this PC.` : w.side_empty === "projects" ? "Add a folder or clone a repository to start." : "";
  }

  /** A project's git status (app.rs `refresh_git`): the last one known, read again in the background. */
  private gitOf(repo: number, again = false): git.Status | null {
    const known = this.gitStatus.get(repo);
    if ((known === undefined || again) && !this.gitRunning.has(repo)) {
      const r = this.data.repo(repo);
      if (r) {
        this.gitRunning.add(repo);
        void git
          .status(r.local ?? r.path)
          .catch(() => null)
          .then((st) => {
            this.gitRunning.delete(repo);
            this.gitStatus.set(repo, st);
            if (st?.origin && st.origin !== r.remote) this.data.store.setRepoRemote(repo, st.origin);
            this.refreshView();
          });
      }
    }
    return known ?? null;
  }

  /**
   * A project's icon (sidebar.rs `avatar`): its own or its website's, looked up once; null: the initial. A project
   * whose folder is on another PC shows that PC's icon, asked again every 10 minutes (`remoteIcon`).
   */
  private avatar(repo: number): Pixels | null {
    const pc = this.placeOf(repo)?.pc ?? "";
    const asked = this.remoteAsked.get(repo);
    if (pc !== "" && (asked === undefined || Date.now() - asked >= REMOTE_ICON_MS)) {
      // First seen as another PC's (its place is known later than its row), or due again.
      this.remoteAsked.set(repo, Date.now());
      void this.remoteIcon(repo, pc, false);
    }
    if (this.avatars.has(repo)) return this.avatars.get(repo) ?? null;
    this.loadIcon(repo, false);
    return null;
  }

  private remoteAsked = new Map<number, number>();

  /**
   * The icon of project `repo` from PC `pc`, which holds its folder: as phones get it (`/v1/projects/icon`, its own,
   * its website's or one picked there), kept here so it shows at once and while that PC is off. One picked on this
   * PC wins. Shown when it came or changed.
   */
  private async remoteIcon(repo: number, pc: string, refresh: boolean): Promise<void> {
    const r = this.data.repo(repo);
    if (!r || !this.hub.call) return;
    const { favicon } = await import("@harbor/media");
    if (existsSync(favicon.customPath(repo))) return;
    const kept = favicon.remotePath(repo);
    if (!this.avatars.get(repo) && existsSync(kept)) {
      const img = await favicon.decode(kept).catch(() => null);
      if (img) this.showAvatar(repo, img);
    }
    if (this.data.offline) return;
    // The PC its chats came from first; it may not hold the folder (a project of a third PC): then the others.
    const others = [...this.workspaces().pcs.keys()].filter((id) => id !== "" && id !== pc && id !== this.shellMesh.me());
    let png: unknown;
    const said: string[] = [];
    for (const at of [pc, ...new Set(others)]) {
      const res = await this.hub.call("POST", "v1/projects/icon", undefined, { pc: at, project: r.path, ...(refresh ? { refresh: true } : {}) }).catch((e: unknown) => ({ status: 0, body: { error: e instanceof Error ? e.message : String(e) } }));
      png = res.status < 300 && typeof res.body === "object" && res.body !== null ? (res.body as { png?: unknown }).png : undefined;
      if (typeof png === "string" && png !== "") break;
      said.push(`${at}: ${res.status} ${typeof res.body === "object" && res.body !== null ? String((res.body as { error?: unknown }).error ?? "") : ""}`.trim());
    }
    if (typeof png !== "string" || png === "") {
      // Right after the start the other PCs aren't connected yet ("off"): asked again soon, not in 10 minutes.
      if (said.every((x) => / (409|503) /.test(` ${x} `))) this.remoteAsked.set(repo, Date.now() - REMOTE_ICON_MS + REMOTE_ICON_RETRY_MS);
      else console.error(`harbor: no icon for project ${r.name} from the PCs that may hold it (${said.join("; ")})`);
      return;
    }
    const bytes = new Uint8Array(Buffer.from(png, "base64"));
    if (!favicon.keepRemote(repo, bytes) && this.avatars.get(repo)) return;
    const img = await favicon.decodeIcon(bytes).catch(() => null);
    if (img) this.showAvatar(repo, img);
  }

  private showAvatar(repo: number, img: Pixels): void {
    this.avatars.set(repo, img);
    this.refreshSidebar();
    if (this.win.pop_id === "project") this.refreshProjPop(false);
  }

  /** sidebar.rs `load_icon`: `refresh` looks the website's icon up again. */
  private loadIcon(repo: number, refresh: boolean): void {
    const pc = this.placeOf(repo)?.pc ?? "";
    if (pc !== "") {
      // Its folder is on another PC: that PC's icon (a custom one picked here goes through favicon.resolve).
      void import("@harbor/media").then(({ favicon }) => {
        if (!existsSync(favicon.customPath(repo))) {
          if (!this.avatars.has(repo)) this.avatars.set(repo, null);
          this.remoteAsked.set(repo, Date.now());
          void this.remoteIcon(repo, pc, refresh);
          return;
        }
        this.loadLocalIcon(repo, refresh);
      });
      return;
    }
    this.loadLocalIcon(repo, refresh);
  }

  private loadLocalIcon(repo: number, refresh: boolean): void {
    this.avatars.set(repo, null);
    const r = this.data.repo(repo);
    if (!r) return;
    void import("@harbor/media")
      .then(({ favicon }) => favicon.resolve(repo, r.local ?? r.path, r.name, refresh, !this.data.offline))
      .then((img) => {
        this.avatars.set(repo, img);
        this.refreshSidebar();
        if (this.win.pop_id === "project") this.refreshProjPop(false);
      })
      .catch(() => {});
  }

  /** sidebar.rs `pick_icon`: an image of the user's own as the project's icon. */
  private async pickIcon(repo: number): Promise<void> {
    const r = this.data.repo(repo);
    if (!r) return;
    const { favicon } = await import("@harbor/media");
    const [file] = await pickFiles({ title: "Project icon", multiple: false, pictures: "all", dir: r.local ?? r.path });
    if (file !== undefined && favicon.setCustom(repo, file)) this.loadIcon(repo, false);
  }

  /** Why chat `id` is syncing (net's syncing.ts), or null: while it is, nothing that changes what syncs of it is done. */
  private syncWhy(id: number | null | undefined): string | null {
    if (id === null || id === undefined || id === DRAFT) return null;
    return this.hub.syncing?.why(id) ?? null;
  }

  /** A change to a syncing chat waits: says so and returns true (the caller does nothing). */
  private syncRefused(id: number | null | undefined): boolean {
    const why = this.syncWhy(id);
    if (why === null) return false;
    this.toast(`Syncing… ${why}: try again in a moment`);
    return true;
  }

  private setSettled(id: number, on: boolean): void {
    const c = this.data.chat(id);
    if (!c) return;
    if (this.syncRefused(id)) return;
    if (this.meshChat.patch(c, { settled: on })) {
      this.engine.unread.delete(id);
      return;
    }
    c.settled = on;
    this.data.saveChat(c);
    if (on && this.view === "chat" && this.chatId === id) {
      const repo = c.repoId;
      if (repo !== null && this.data.mainChat(repo) !== null && this.data.mainChat(repo) !== id) this.openChat(this.data.mainChat(repo) ?? 0);
      else this.newDraft(repo);
      return;
    }
    // A pane on screen held it: the split closes that pane now (splitrun.ts `render` drops settled chats).
    if (on && this.split.holds(id)) this.refreshAll();
    else this.refreshSidebar();
  }


  private account(id: string): Account | undefined {
    return this.data.accounts.find((a) => a.id === id);
  }

  private chatSel(): Sel {
    const c = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    return c ? { account: c.account, model: c.model, effort: c.effort, access: c.access, device: c.device } : this.newSel();
  }

  /** The new-chat picks; a default account turned off in Settings › Providers (a default can sync in from another
   *  PC) gives way to the first account that's on, its provider's first model when that's another provider. */
  private newSel(): Sel {
    const base = this.newSelBase();
    // A pinned project's new chat starts on its account, unless the user picked one for this draft (that pick pins the
    // new chat to it when it's made: Engine.pickedByHand).
    const pin = this.pinnedOf(undefined);
    const to = pin?.account === null || pin === null || pin.why !== "" ? undefined : this.account(pin.account);
    if (to === undefined || to.id === base.account || this.draftAccountPick?.repo === this.draftRepo) return base;
    return to.kind === this.kind(base) ? { ...base, account: to.id } : { ...base, account: to.id, model: providers.staticModels(to.kind).find((m) => !m.more)?.id ?? "", effort: providers.defaultEffort(to.kind) };
  }

  private newSelBase(): Sel {
    const a = this.account(this.sel.account);
    if (a === undefined || a.off !== true) return this.sel;
    // Turning the default off in Settings moved the saved default: that one first.
    const saved = this.account(this.data.store.get("default_account") ?? "");
    const alt = saved !== undefined && providers.usable(saved) ? saved : providers.fallback(this.data.accounts, a.kind);
    if (alt === undefined) return this.sel;
    return alt.kind === a.kind ? { ...this.sel, account: alt.id } : { ...this.sel, account: alt.id, model: providers.staticModels(alt.kind).find((m) => !m.more)?.id ?? "", effort: providers.defaultEffort(alt.kind) };
  }

  /** The account pin (pins.ts) of chat `open`, or of the draft's project (undefined: the draft); null: none. */
  private pinnedOf(open: Chat | undefined): pins.Pinned | null {
    if (open) return this.engine.pinOf(open.id);
    const r = this.draftRepo === null ? undefined : this.data.repo(this.draftRepo);
    return pins.projectPinned(this.engine.pins.project(r), this.data.accounts);
  }

  /** A pinned account's name: this PC's for it, else the name it was pinned with. */
  private pinName(p: pins.Pinned | null): string {
    if (p === null) return "";
    const a = p.account === null ? undefined : this.account(p.account);
    return a ? providers.short(a) : p.pin.label;
  }

  /** When a pinned chat waiting at its limit goes on ("at 14:05"), null when it doesn't wait. */
  private pinWaits(id: number): string | null {
    const l = this.engine.limits.paused.get(id);
    if (!l) return null;
    const b = this.engine.limits.blocked(l.account);
    const at = l.at ?? b?.until ?? null;
    return at === null ? "until you continue it" : limits.when(at);
  }

  /** The picker's pin rows (logic/pinmenu.ts) for the open chat or the draft, and the account rail's pinned one. */
  private pinMenu(): { rows: PinRow[]; acts: PinAct[]; account: string | null } {
    const open = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    const p = this.pinnedOf(open);
    const sel = this.chatSel();
    const selAcc = this.account(sel.account);
    const waiting = open !== undefined && p !== null && this.engine.limits.paused.has(open.id) ? this.engine.limits.switchTargets(open.id, false)[0] : undefined;
    const other = waiting === undefined ? null : this.account(waiting);
    const repo = open ? this.data.repo(open.repoId ?? -1) : this.draftRepo === null ? undefined : this.data.repo(this.draftRepo);
    const { rows, acts } = pinRows({
      chat: open !== undefined && !isSharedId(sel.account),
      pinned: p,
      pinName: this.pinName(p),
      sel: { account: sel.account, name: selAcc ? providers.short(selAcc) : sel.account },
      waiting: open !== undefined && this.engine.limits.paused.has(open.id) ? { other: other ? providers.short(other) : null } : null,
      project: repo?.name ?? "",
    });
    return { rows, acts, account: p?.account ?? null };
  }

  /** A pin row of the picker was picked. */
  private pinPick(i: number): void {
    const act = this.pinActs[i];
    const open = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    if (!act || act.kind === "none" || !open) return;
    if (this.syncRefused(open.id)) return;
    this.closePopup();
    // Another PC's chat: its home PC pins it (phoneroutes.ts `pin`), where its turns run.
    if (this.meshChat.foreign(open) && act.kind !== "other") {
      const call = this.hub.call;
      if (!call) return;
      void call("POST", `v1/chats/${open.id}/pin`, {}, { account: act.kind === "pin" ? act.account : null }).then((r) => {
        const b = typeof r.body === "object" && r.body !== null ? (r.body as Record<string, unknown>) : {};
        this.toast(r.status < 300 ? (typeof b.text === "string" ? b.text : "Done") : `Couldn't change the pin: ${typeof b.error === "string" ? b.error : "it didn't work"}`);
      });
      return;
    }
    try {
      if (act.kind === "other") {
        const why = this.engine.limits.useOtherOnce(open.id);
        if (why !== null) this.toast(`Couldn't use another account: ${why}`);
      } else this.toast(this.engine.pinChat(open.id, act.kind === "pin" ? act.account : null));
    } catch (e) {
      this.toast(`Couldn't change the pin: ${e instanceof Error ? e.message : String(e)}`);
    }
    this.refreshAll();
  }

  /** A chat's Keep on one account…: its accounts (the pinned one ticked) and Unpin; picks go through the picker's acts. */
  private chatPinMenu(id: number): SubMenu {
    const c = this.data.chat(id);
    const p = this.engine.pinOf(id);
    const set = (to: string | null) => () => {
      if (!c || this.syncRefused(id)) return;
      if (this.meshChat.foreign(c)) {
        const call = this.hub.call;
        if (call) void call("POST", `v1/chats/${id}/pin`, {}, { account: to }).then((r) => r.status >= 300 && this.toast("Couldn't change the pin there"));
        return;
      }
      try {
        this.toast(this.engine.pinChat(id, to));
      } catch (e) {
        this.toast(`Couldn't change the pin: ${e instanceof Error ? e.message : String(e)}`);
      }
      this.refreshAll();
    };
    const head = p === null ? "Keep this chat on:" : `Pinned to ${this.pinName(p)}${p.scope === "project" ? " by its project" : ""}${p.why === "" ? "" : `, which ${p.why}`}`;
    const items: PopRow[] = [{ ...this.label(head), kind: "caption" }];
    for (const a of this.data.accounts.filter(providers.usable)) items.push(this.item(providers.short(a), set(a.id), { checked: p?.scope === "chat" && p.account === a.id }));
    if (p?.scope === "chat") items.push(this.separator(), this.item("Unpin", set(null), { desc: "Hub may switch its account again" }));
    return { items, width: 260 };
  }

  /** The project menu's Keep on one account…: its accounts, the pinned one ticked, and Unpin. */
  private projectPinMenu(id: number): SubMenu {
    const r = this.data.repo(id);
    const p = pins.projectPinned(this.engine.pins.project(r), this.data.accounts);
    const set = (to: string | null) => () => {
      try {
        this.toast(this.engine.pinProject(id, to));
      } catch (e) {
        this.toast(`Couldn't change the pin: ${e instanceof Error ? e.message : String(e)}`);
      }
      // The folder's PC (where its chats run) hears it now; the account sync brings it to the others.
      const place = this.placeOf(id);
      const call = this.hub.call;
      if (call && r && place !== null && place.pc !== "") void call("POST", "v1/projects/do", {}, { project: r.path, pc: place.pc, act: "pin_account", account: to }).catch(() => {});
      this.refreshAll();
    };
    const items: PopRow[] = [{ ...this.label(p === null ? "Its chats and agents stay on:" : `Pinned to ${this.pinName(p)}${p.why === "" ? "" : `, which ${p.why}`}`), kind: "caption" }];
    for (const a of this.data.accounts.filter(providers.usable)) items.push(this.item(providers.short(a), set(a.id), { checked: p?.account === a.id }));
    if (p !== null) items.push(this.separator(), this.item("Unpin", set(null), { desc: "Hub may switch its chats' accounts again" }));
    return { items, width: 260 };
  }

  private kind(sel: Sel): Kind {
    return this.account(sel.account)?.kind ?? kindOfAccount(sel.account);
  }

  private modelLabel(kind: Kind, id: string): string {
    return providers.staticModels(kind).find((m) => m.id === id)?.label ?? (id === "" ? "Default" : id);
  }

  private currentRepo() {
    const id = this.view === "chat" ? (this.data.chat(this.chatId)?.repoId ?? null) : this.draftRepo;
    return id === null ? undefined : this.data.repo(id);
  }

  /** The composer's mentioned messages (a mentioned chat is its title in the text instead). */
  private messageMentions(): Mention[] {
    return (this.mentions.get(this.key()) ?? []).filter((m) => !isChat(m));
  }

  private refreshMentions(): void {
    sync(
      this.mentionChips,
      this.messageMentions().map((m) => ({ head: chipHead(m), snippet: chipSnippet(m), tip: chipTip(m, true), note: m.note, hint: noteHint(m), focus: m === this.noteFocus })),
      sameJson,
    );
  }

  /** The draft's line about its project's folder being on another PC ("" when it's here). */
  private draftLine(): string {
    const repo = this.draftRepo === null ? undefined : this.data.repo(this.draftRepo);
    const p = this.draftPlace();
    if (!repo || p === null) return "";
    const fo = !p.online ? this.draftFailover() : null;
    if (fo !== null) return fo.line;
    return draftPlaceLine(repo.name, p, this.draftTarget() ?? (this.sel.device === "" ? null : this.sel.device)) ?? "";
  }

  /** The composer's state for chat `open` (undefined: the draft) with `draft` typed: the usual view's, and each
   * split pane's (panes.slint draws the same Composer). */
  private composerStateOf(open: Chat | undefined, sel: Sel, draft: string, editing: boolean): { state: ComposerState; mine: SharedAccount | undefined } {
    const kind = this.kind(sel);
    const acc = this.account(sel.account);
    const id = open?.id ?? DRAFT;
    const copy = this.meshChat.foreign(open);
    const running = open !== undefined && this.running(id);
    const steer = running && (copy || this.engine.steering(id) !== "no") && this.engine.followDefault() === "steer";
    const draftEmpty = draft.trim() === "";
    const resume = open !== undefined ? this.resumeOf(id, draft) : null;
    const device = this.deviceLabel(kind, open);
    // The account as the mesh names it: its owner's badge, and another PC's where it runs (meshaccounts.ts).
    // Another PC's chat runs on that PC's accounts.
    const at = copy && open ? open.home : "";
    const mine = this.shared().find((x) => (x.pc === at && x.account === sel.account) || (at === "" && x.id === sel.account));
    // Its PC is off: where the next message goes, or that it waits (failover.ts).
    const failover = open !== undefined ? this.meshChat.failoverLine(open) : null;
    // Syncing (net's syncing.ts): nothing goes out until it's done; the draft stays.
    const sync = this.syncWhy(open?.id);
    // An account pin (pins.ts): a lock on the chip, a line over the composer when it can't run as it is.
    const pinned = this.pinnedOf(open);
    const chip = chipPin(pinned, this.pinName(pinned));
    const pinLine = open === undefined ? "" : pinNotice(pinned, this.pinName(pinned), this.pinWaits(open.id));
    const tipBase = mine ? `${mine.photo !== "" ? kindLabel(mine.kind) : mine.label} · ${sharedTip(mine)}` : acc ? providers.short(acc) : kind;
    const state: ComposerState = {
      model: this.modelLabel(kind, sel.model),
      // With their photo the label already names them: "Claude · Dana Reyes's, runs on laptop".
      model_tip: chip.tip === "" ? tipBase : `${tipBase} · ${chip.tip}`,
      pin: chip.pin,
      badge: mine?.badge ?? acc?.badge ?? "",
      has_effort: providers.efforts(kind).length > 0,
      effort: providers.effortLabel(kind, sel.effort) + (providers.hasFast(kind) && this.data.store.get("fast_mode") === "1" ? " · Fast" : ""),
      access: providers.accessLabel(kind, sel.access),
      access_icon: sel.access === "full" ? ICONS.LOCK_OPEN : sel.access === "plan" ? ICONS.EYE : ICONS.LOCK,
      device,
      device_icon: device.startsWith("Auto") ? ICONS.SPARKLES : "",
      action: running && draftEmpty ? "stop" : sync !== null ? "syncing" : editing ? "update" : steer ? "steer" : running ? "queue" : resume !== null ? "resume" : "send",
      action_tip: sync !== null && !(running && draftEmpty)
        ? "Syncing… sending waits until this chat is up to date"
        : editing
        ? "Update queued message (Enter)"
        : running && draftEmpty
          ? "Stop (Esc)"
          : steer
            ? "Click to steer, Ctrl-click or Ctrl+Enter to queue"
            : running
              ? "Queue: it runs after the current turn"
              : resume === "queue"
                ? "Resume queue: the next queued message starts"
                : resume === "reply"
                  ? "Resume (Enter): ask the agent to go on"
                  : open !== undefined
                    ? this.meshChat.sendTip(id)
                    : "Send (Enter)",
      hint: "Ask for changes, send follow-ups, or attach images",
      typing: open !== undefined ? this.meshChat.typing(id) : "",
      notice: sync !== null ? `Syncing: ${sync}. Sending and changes wait until it's done.` : (failover?.text ?? pinLine),
      notice_tone: sync !== null ? "sync" : failover ? failover.tone : pinLine !== "" ? "warn" : "",
      place: open !== undefined ? "" : this.draftLine(),
      error: this.meshChat.error(id),
    };
    return { state, mine };
  }

  /** The open chat's key requests over its composer (a lead's: its sub-agents' too), as its status and the phone show them. */
  private refreshAsks(): void {
    const c = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    let cards: AskCardData[] = [];
    if (c !== undefined && c.home !== "") cards = copyCards(this.meshChat.copyStatus(c), this.meshChat.homeName(c));
    else if (c !== undefined) cards = secrets.teamAsks(secrets.loadAsks(this.data.store), this.engine.chats, c.id).map((a) => askCard(a, this.askErrors.get(a.id) ?? ""));
    // Its links (how to get the key) open on a click.
    sync(this.asks, cards.map((a): AskRow => ({ ...a, how: { ...userText([{ kind: "plain", text: a.how === "" ? "" : `How to get it: ${a.how}` }]), weight: 1 } })), (a, b) => JSON.stringify({ ...a, how: a.how.plain }) === JSON.stringify({ ...b, how: b.how.plain }));
  }

  /** A card's button: true when it was answered (the card clears the key typed), else the card says why it wasn't. */
  private answerAsk(id: string, pick: number, value: string, keep: string): boolean {
    if (this.meshChat.dismissAsk(this.data.chat(this.chatId), id)) return false;
    const ask = secrets.loadAsks(this.data.store).find((a) => a.id === id);
    const error = ask === undefined ? "" : (this.hub.answerAsk?.(id, askAnswer(ask, pick, value, keep)) ?? "Hub's engine isn't running.");
    if (error === "") this.askErrors.delete(id);
    else this.askErrors.set(id, error);
    // Once the click is over: its card may go.
    setTimeout(() => this.refreshAll(), 0);
    return error === "";
  }

  private refreshComposer(): void {
    this.composerChanged();
    this.refreshAsks();
    this.shareDraft();
    this.refreshMentions();
    const repo = this.currentRepo();
    this.win.untrusted = repo !== undefined && !this.engine.trusted(repo.id);
    this.patchBar.refresh();
    const sel = this.chatSel();
    const open = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    const { state, mine } = this.composerStateOf(open, sel, this.win.draft, this.queueEdit !== null && this.queueEdit.chat === this.key());
    this.win.composer = state;
    // Its owner's photo in place of the badge's initials, once it's loaded.
    const photo = this.photoPixels(mine?.photo ?? "");
    if (photo === null) {
      if (this.win.model_has_badge_photo) this.win.model_has_badge_photo = false;
    } else {
      if (this.badgePhotoOf !== mine?.photo) {
        this.badgePhotoOf = mine?.photo ?? "";
        this.win.model_badge_photo = photo;
      }
      if (!this.win.model_has_badge_photo) this.win.model_has_badge_photo = true;
    }
    void providerLogo(kindOfAccount(sel.account), token("fg", this.dark)).then((p) => {
      this.win.model_logo = p;
    });
    this.refreshWorkBar();
  }

  // ---- The footer under the composer (logic/workbar.ts): where the agent works, its branch, its PR. ----

  /** `GET /v1/workspace` for the open chat or the draft, as the phone's WorkBar asks it; null outside a project. */
  private wsQuery(): Record<string, string> | null {
    if (this.view === "chat") return { chat: String(this.chatId) };
    if (this.draftRepo === null) return null;
    return { project: String(this.draftRepo), worktree: this.draftWt.on ? "1" : "0", base: this.draftWt.base };
  }

  /** Draws the footer from what the PC last said, and asks again when the target changed or 10 s went by (git moves
   * under it: a branch switched in a terminal). */
  private refreshWorkBar(force = false): void {
    const q = this.wsQuery();
    const key = q === null ? "" : new URLSearchParams(q).toString();
    if (key !== this.wsKey) {
      this.wsKey = key;
      // A chat shown before (or in a split pane): its last answer, so the footer and the title bar's branch don't blink
      // as it comes on screen; else what its folder says until the PC answers.
      this.wsInfo = this.view === "chat" ? (this.paneWs.get(this.chatId)?.info ?? this.wsGuess(this.data.chat(this.chatId))) : null;
      force = true;
    }
    if (q !== null && this.hub.call && (force || Date.now() - this.wsAt > 10_000)) {
      this.wsAt = Date.now();
      const my = ++this.wsGen;
      const chat = this.view === "chat" ? this.chatId : null;
      void this.hub.call("GET", "v1/workspace", q).then(
        (r) => {
          const info = r.status < 300 && typeof r.body === "object" && r.body !== null ? (r.body as WsInfo) : null;
          // Kept for the chat even when it was left meanwhile: opened again, its branch and footer show at once.
          if (chat !== null) {
            this.paneWs.delete(chat);
            this.paneWs.set(chat, { info, at: Date.now() });
            for (const k of this.paneWs.keys()) if (this.paneWs.size > 64 && !this.split.holds(k)) this.paneWs.delete(k);
          }
          if (my !== this.wsGen || key !== this.wsKey) return;
          this.wsInfo = info;
          this.drawWorkBar();
        },
        () => {},
      );
    }
    this.drawWorkBar();
  }

  /** Before the PC's first answer about chat `c`: its workspace as its folder says (a local chat's worktree or its
   * project's checkout, and the branch there), so the footer and the title bar show it at once. Null: not known here. */
  private wsGuess(c: Chat | undefined): WsInfo | null {
    if (!c || c.home !== "" || c.device !== "") return null;
    const wt = this.engine.worktreeOf(c);
    if (wt !== null) {
      if (!existsSync(wt)) return null;
      const branch = githead.branchOf(wt);
      return branch === "" ? null : { git: true, mode: "worktree", name: basename(wt), path: wt, branch };
    }
    const repo = c.repoId !== null ? this.data.repo(c.repoId) : undefined;
    if (!repo) return null;
    const dir = repoDir(repo);
    const branch = githead.branchOf(dir);
    return branch === "" ? null : { git: true, mode: "checkout", path: dir, branch };
  }

  /** The footer for chat `c` (undefined: the draft) from the PC's answer `info` (null: not yet). */
  private chatBar(c: Chat | undefined, info: WsInfo | null, pending: { branch: boolean; what: string } | null): Bar {
    let marker: WsMarker | null = null;
    let pr: WsPr | null = null;
    let home = "";
    if (c) {
      if (c.home !== "") {
        const r = this.shellMesh.remote(c.id);
        if (r?.worktree) marker = { name: r.worktree, gone: false };
        const p = chatpr.prFrom(r?.pr);
        if (p) pr = chatpr.prJson(p) as unknown as WsPr;
        home = this.shellMesh.home(c)?.name ?? "";
      } else {
        const dir = this.engine.worktreeOf(c);
        if (dir !== null) marker = { name: basename(dir), gone: c.device === "" && !existsSync(dir) };
        const p = this.prs.of(c);
        if (p) pr = chatpr.prJson(p) as unknown as WsPr;
        if (c.device !== "") home = this.hub.auto?.name?.(c.device) ?? c.device;
      }
    }
    // Until the PC says (and outside Git): the folder the chat runs in, so the row is always there.
    const folder = c ? this.data.cwd(c) : "";
    return workBar(info, { draft: c === undefined, marker, pr, home, pending, folder });
  }

  private drawWorkBar(): void {
    const c = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    const bar = this.chatBar(c, this.view === "chat" || this.draftRepo !== null ? this.wsInfo : null, this.wsPending);
    this.bar = bar;
    // The title bar names the branch the agent is on: a worktree's own, not the checkout's.
    const crumbs = this.win.crumbs;
    const head = this.headBranch(crumbs.branch);
    if (head !== crumbs.branch) this.win.crumbs = { ...crumbs, branch: head };
    this.win.work_bar = barData(bar);
  }

  /** The open chat's branch when it works in its own worktree (the footer's answer), else `checkout`'s. */
  private headBranch(checkout: string): string {
    const q = this.wsQuery();
    // The answer is another chat's until the footer asked for this one.
    if (q === null || new URLSearchParams(q).toString() !== this.wsKey) return checkout;
    const i = this.wsInfo;
    return this.view === "chat" && i?.git === true && i.mode === "worktree" && (i.branch ?? "") !== "" ? (i.branch as string) : checkout;
  }

  /** A worktree or branch call to this PC; its answer, or its error as a toast. Then the footer again. */
  private async wsAct(method: string, path: string, body: Record<string, unknown>, pending: { branch: boolean; what: string } | null): Promise<Record<string, unknown> | null> {
    const call = this.hub.call;
    if (!call) return null;
    this.wsPending = pending;
    this.drawWorkBar();
    try {
      const r = await call(method, path, {}, body);
      const b = typeof r.body === "object" && r.body !== null ? (r.body as Record<string, unknown>) : {};
      if (r.status >= 300) {
        this.toast(typeof b.error === "string" ? b.error : `It didn't work (${r.status})`);
        return null;
      }
      return b;
    } catch (e) {
      this.toast(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      this.wsPending = null;
      this.refreshWorkBar(true);
      this.refreshSidebar();
    }
  }

  private wsTarget(): Record<string, unknown> {
    return this.view === "chat" ? { chat: this.chatId } : { project: this.draftRepo };
  }

  /** The workspace chip (WorkBar.tapWorkspace): a chat's own worktree goes straight to renaming its folder. */
  private workspaceChip(x: number, y: number): void {
    const info = this.wsInfo;
    const draft = this.view !== "chat";
    if (!this.bar.live) {
      if (this.bar.ws) this.toast(this.bar.ws.tip);
      return;
    }
    if (info === null) return;
    const what = wsClick(info, draft);
    if (what === "rename") {
      const id = this.chatId;
      const cur = info.name ?? "";
      this.dialog("Rename worktree", renameFolderNote(info), "Rename", false, cur, (ok, name) => {
        const n = name.trim();
        if (!ok || n === "" || n === cur) return;
        void this.wsAct("POST", `v1/chats/${id}/worktree/rename`, { folder: n }, { branch: false, what: `Renaming to ${n}…` }).then((r) => {
          if (r) this.toast(typeof r.said === "string" ? r.said : `Renamed to ${String(r.name ?? n)}`);
        });
      });
      return;
    }
    if (what !== "menu") return;
    const rows: (PopItem & { act?: () => void })[] = [{ ...this.label("Workspace"), kind: "caption" }];
    if (draft) {
      rows.push(
        this.item("Current checkout", () => ((this.draftWt = { on: false, base: "" }), this.refreshWorkBar(true)), { icon: ICONS.FOLDER, desc: "Runs in the project's own folder", checked: !this.draftWt.on }),
        this.item("New worktree", () => ((this.draftWt = { on: true, base: this.draftWt.base }), this.refreshWorkBar(true)), { icon: ICONS.FOLDER_GIT, desc: "Its own folder and branch, so parallel agents don't collide", checked: this.draftWt.on }),
      );
    } else if (info.mode === "worktree") {
      const to = info.folder_to ?? "";
      rows.push({ ...this.item(info.name ?? "", () => {}, { icon: ICONS.FOLDER_GIT, desc: `${info.path ?? ""}${to === "" ? "" : ` · becomes ${to} once nothing works in it`}`, checked: true }), enabled: false });
    } else {
      const id = this.chatId;
      const can = info.can_move === true;
      rows.push(
        this.item("Current checkout", () => {}, { icon: ICONS.FOLDER, desc: info.path ?? "", checked: true }),
        this.item(
          "Move to a new worktree",
          () =>
            void this.wsAct("POST", `v1/chats/${id}/worktree`, {}, { branch: false, what: "Creating worktree…" }).then((r) => {
              if (r) this.toast(`Moved to ${String(r.name ?? "a new worktree")}`);
            }),
          { icon: ICONS.FOLDER_GIT, desc: can ? "From the checkout's branch; the thread goes on there" : `Can't now: ${info.move_why ?? ""}`, enabled: can },
        ),
      );
    }
    this.popup("ws-bar", x, y, rows, 340, true);
  }

  /** The branch chip (WorkBar.tapBranch): a worktree's own branch goes straight to renaming it; else the picker. */
  private branchChip(x: number, y: number): void {
    const info = this.wsInfo;
    if (!this.bar.live || info === null) return;
    const what = branchClick(info, this.view !== "chat");
    if (what === "picker") return void this.branchPicker(x, y);
    if (what !== "rename") return;
    const id = this.chatId;
    const cur = info.branch ?? "";
    const up = info.pushed ?? "";
    const note = `${renameBranchNote(info)}${up === "" ? "" : ` It's renamed on ${up} too: on GitHub its pull requests follow; on other remotes the new name is pushed and the old one stays.`}`;
    this.dialog("Rename branch", note, "Rename", false, cur, (ok, name) => {
      const n = name.trim();
      if (!ok || n === "" || n === cur) return;
      void this.wsAct("POST", `v1/chats/${id}/worktree/rename`, { branch: n, remote: up !== "" }, { branch: true, what: `Renaming to ${n}…` }).then((r) => {
        if (r) this.toast(typeof r.said === "string" ? r.said : `On ${String(r.branch ?? n)}`);
      });
    });
    // Switching and creating branches are a click away, as on the phone's form.
    this.dialogExtra = { label: "Switch branch…", act: () => void this.branchPicker(x, y) };
    this.win.dialog_extra = "Switch branch…";
  }

  /** The branches to switch to (or a new chat's new worktree's base), newest first, and a new one. */
  private async branchPicker(x: number, y: number): Promise<void> {
    const call = this.hub.call;
    const q = this.wsQuery();
    if (!call || q === null) return;
    const forBase = this.view !== "chat" && this.draftWt.on;
    const r = await call("GET", "v1/branches", this.view === "chat" ? { chat: q.chat ?? "", q: "" } : { project: q.project ?? "", q: "" });
    const b = (typeof r.body === "object" && r.body !== null ? r.body : {}) as { current?: string; warning?: string | null; checkout_note?: string | null; branch_lock?: string | null; branches?: { name: string; remote: boolean; current: boolean }[]; error?: string };
    if (r.status >= 300) return this.toast(b.error ?? "Couldn't read the branches");
    const lock = forBase ? "" : (b.branch_lock ?? "");
    const rows: (PopItem & { act?: () => void })[] = [{ ...this.label(forBase ? "Start the worktree from" : "Branch"), kind: "caption" }];
    // One line each (a caption doesn't wrap): the lock, else the uncommitted changes and whose checkout it switches.
    const dirty = (this.wsInfo?.dirty ?? 0) > 0 ? `${this.wsInfo?.dirty} uncommitted change${this.wsInfo?.dirty === 1 ? "" : "s"} come along` : "";
    // The checkout's note, short: a menu's caption doesn't wrap and would widen the menu past its edge.
    const notes = forBase ? [] : lock !== "" ? [lock] : [dirty, b.checkout_note ? "Switches the project's checkout, for its other threads too" : ""].filter((x) => x !== "");
    for (const n of notes) rows.push({ ...this.label(n), kind: "caption" });
    const current = forBase ? (this.draftWt.base === "" ? (b.current ?? "") : this.draftWt.base) : (b.current ?? "");
    const all = b.branches ?? [];
    // Where it is now first, then the newest others.
    const list = [...all.filter((x) => !x.remote && x.name === current), ...(all.some((x) => !x.remote && x.name === current) || current === "" ? [] : [{ name: current, remote: false, current: true }]), ...all.filter((x) => x.remote || x.name !== current).slice(0, 10)];
    for (const br of list) {
      const pick = () => {
        if (forBase) {
          this.draftWt = { on: true, base: br.name };
          this.refreshWorkBar(true);
          return;
        }
        void this.wsAct("POST", "v1/branches", { ...this.wsTarget(), switch: br.name, remote: br.remote }, { branch: true, what: `Switching to ${br.name}…` }).then((x) => {
          if (x) this.toast(`On ${String(x.branch ?? br.name)}`);
        });
      };
      rows.push(this.item(br.name, pick, { icon: ICONS.BRANCH, checked: !br.remote && br.name === current, badge: br.remote ? "remote" : "", enabled: lock === "" }));
    }
    if (!forBase && lock === "") {
      rows.push({ ...this.separator(), kind: "rule" });
      rows.push(
        this.item("New branch…", () =>
          this.dialog("New branch", "From where it is now, and switch to it.", "Create", false, "", (ok, name) => {
            const n = name.trim();
            if (!ok || n === "") return;
            void this.wsAct("POST", "v1/branches", { ...this.wsTarget(), create: n }, { branch: true, what: `Creating ${n}…` }).then((x) => {
              if (x) this.toast(`On ${String(x.branch ?? n)}`);
            });
          }),
          { icon: ICONS.PLUS },
        ),
      );
    }
    this.popup("branch-bar", x, y, rows, 360, true);
  }

  private menuContext(): MenuContext {
    const chat = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    const repoId = chat ? chat.repoId : this.draftRepo;
    const repo = repoId === null ? undefined : this.data.repo(repoId);
    const sel = this.chatSel();
    const kind = this.kind(sel);
    const acc = this.account(sel.account);
    const items = chat ? this.items(chat.id) : null;
    return {
      key: this.key(),
      cwd: repo ? (repo.local ?? repo.path) : homedir(),
      repo: repoId,
      home: homedir(),
      modes: { efforts: providers.efforts(kind).map((c) => c[0]), access: providers.access(kind).map((c) => c[0]) },
      access: sel.access,
      personal: personalDir(acc ? { kind: acc.kind.toLowerCase(), configDir: acc.configDir } : null, homedir()),
      chat: chat && items ? { forkable: forkable(items).some((x) => x !== null), settled: chat.settled, queued: this.engine.queued(chat.id).length > 0 } : null,
      chats: this.data.chats.map((c) => ({
        id: c.id,
        gid: c.gid,
        title: c.title,
        repoId: c.repoId,
        sub: c.role === "sub",
        settled: c.settled,
        updated: c.updated,
        running: this.engine.live(c.id),
        project: c.repoId === null ? "" : (this.data.repo(c.repoId)?.name ?? ""),
        pc: c.home === "" ? "This PC" : c.home,
      })),
    };
  }

  private refreshMenu(): void {
    const rows = this.menus.update(this.win.draft, this.win.cursor, this.menuContext());
    sync(this.menu, rows, sameJson);
    this.win.menu_selected = this.menus.selected;
  }

  private pickMenu(i: number): void {
    const r = this.menus.pick(this.win.draft, i);
    sync(this.menu, []);
    if (!r) return;
    this.win.draft = r.text;
    this.drafts.set(this.key(), r.text);
    this.win.set_cursor(r.cursor);
    this.win.focus_composer();
    if (r.token !== "") this.pickedTokens.set(this.key(), withPicked(this.pickedTokens.get(this.key()) ?? [], r.token));
    const p = r.picked;
    if (p.kind === "mention") {
      const list = this.mentions.get(this.key()) ?? [];
      list.push(p.mention);
      this.mentions.set(this.key(), list);
    } else if (p.kind === "command") {
      this.harborCommand(p.command);
    }
    this.shareDraft();
  }

  private harborCommand(c: HarborCommand): void {
    const chat = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    switch (c) {
      case "model":
      case "effort":
        this.composerPopup(c, 470, 640);
        return;
      case "plan":
        this.setSel({ access: "plan" });
        return;
      case "default":
        this.setSel({ access: "full" });
        return;
      case "new":
        this.newDraft(chat?.repoId ?? this.draftRepo);
        return;
      case "settle":
        if (chat) this.setSettled(chat.id, true);
        return;
      case "clear-queue":
        if (chat) for (const q of [...this.engine.queued(chat.id)]) this.engine.queueRemove(chat.id, q.id);
        this.refreshAll();
        return;
      case "fork": {
        if (!chat) return;
        const at = forkable(this.items(chat.id)).findLastIndex((x) => x !== null);
        if (at >= 0) this.fork(chat.id, at);
        return;
      }
    }
  }

  /** A key in a mention's note box: the composer's send shortcuts send the message, its notes with it; anything else types. */
  private noteKey(e: KeyEvent): boolean {
    const p = pressOf(e.text, e.modifiers);
    const follow = this.engine.followDefault();
    const mode = this.keys.matches("send", p) ? follow : this.keys.matches("send_now", p) ? (follow === "steer" ? "queue" : "steer") : null;
    if (mode === null) return false;
    this.send(mode);
    // The note box goes with its sent mention: typing carries on in the composer.
    this.win.focus_composer();
    return true;
  }

  private composerKey(e: KeyEvent): boolean {
    if (this.win.lb_open || this.win.vid_open || this.escOfViewer(e)) return this.globalKey(e);
    const m = e.modifiers;
    const p = pressOf(e.text, m);
    if (this.menu.length > 0) {
      const r = this.menus.key(this.key(), p);
      if (r.taken) {
        if (r.pick !== null) this.pickMenu(r.pick);
        else {
          this.win.menu_selected = this.menus.selected;
          if (p.key === "Escape") sync(this.menu, []);
        }
        return true;
      }
    }
    const chat = this.view === "chat" ? this.chatId : null;
    const scroll = transcriptKey(e.text, m);
    if (scroll === "up" || scroll === "down") return true;
    if ((p.key === "Backspace" || p.key === "Delete") && !p.ctrl && !p.alt && !p.shift && this.win.cursor === this.win.cursor_anchor) {
      // Picked tokens (@file, #ref, /command), mentioned chats' titles and image tokens go whole; an image's goes with its image.
      const d = this.win.draft;
      const spans = eraseSpans(d, this.pickedTokens.get(this.key()) ?? [], chatTitles(this.mentions.get(this.key()) ?? []));
      const gone = erase(d, utf16At(d, this.win.cursor), p.key === "Backspace", spans);
      if (gone) {
        this.drafts.set(this.key(), gone[0]);
        if (!this.followImages(d, gone[0], gone[1])) this.composerText(gone[0], gone[1]);
        return true;
      }
    }
    if ((p.ctrl && !p.alt && !p.shift && p.key.toLowerCase() === "v") || (p.shift && p.key === "Insert")) {
      if (this.pasteCopy()) return true;
      void this.pasteImage();
    }
    if (this.keys.matches("voice", p) && this.win.pop_id === "") {
      this.mic();
      return true;
    }
    if (this.keys.matches("send", p)) {
      this.send(this.engine.followDefault());
      return true;
    }
    if (this.keys.matches("send_now", p)) {
      this.send(this.engine.followDefault() === "steer" ? "queue" : "steer");
      return true;
    }
    if (chat !== null && this.keys.matches("steer_queued", p)) {
      const first = this.engine.queued(chat).find((q) => !q.written && q.intent === "");
      if (first) this.engine.queuePromote(chat, first.id);
      return true;
    }
    if (chat !== null && this.win.cursor === 0 && this.keys.matches("edit_queued", p)) {
      const last = this.engine.queued(chat).findLast((q) => !q.written && q.intent === "");
      if (last) {
        this.queueEditStart(chat, last.id);
        this.refreshCards();
        return true;
      }
    }
    if (this.keys.matches("stop_turn", p)) {
      if (this.win.pop_id !== "") {
        this.closePopup();
        if (p.key === "Escape") this.popEsc.closed();
        return true;
      }
      if (this.queueEdit !== null) {
        this.queueEditEnd(false);
        this.refreshCards();
        return true;
      }
      if (chat !== null && this.running(chat)) {
        if (!this.meshChat.stop(this.data.chat(chat))) this.engine.esc(chat);
        return true;
      }
    }
    setTimeout(() => {
      this.refreshComposer();
      this.refreshMenu();
    }, 0);
    return false;
  }

  /**
   * The viewer's keys before any widget sees them, so a terminal, a field or a menu under it keeps none: Esc closes it
   * (a video too) and its held repeats reach nothing, ← and → browse the images.
   */
  private viewerKey(e: KeyEvent): boolean {
    if (this.escOfViewer(e)) return true;
    const p = pressOf(e.text, e.modifiers);
    if (p.ctrl || p.alt || !(this.win.lb_open || (this.win.vid_open && p.key === "Escape"))) return false;
    return this.globalKey(e);
  }

  private escOfViewer(e: KeyEvent): boolean {
    return e.text === "\u{1b}" && ((this.images?.heldEsc(e.repeat) ?? false) || this.popEsc.swallow(e.repeat));
  }

  /**
   * Alt+Up / Alt+Down: the previous / next chat in the sidebar, as a click on its row opens it. Called before any
   * widget sees the key (`yield` then leaves Alt+Up to the composer while it would edit a queued message), and again
   * by the window's own keys for what nothing else took.
   */
  /** Ctrl+Alt that types (ctrlAltTyped): Slint's text inputs would drop the character as a Ctrl shortcut, so it is sent
   *  again with both Ctrls let go (logic/keys.ts retypeEvents: Alt stays, which text inputs accept; Ctrl is not pressed
   *  again, so it can't stay stuck). On the next turn of the loop: Slint is in the middle of this key's event. */
  private typeCtrlAlt(e: KeyEvent): boolean {
    if (textKey(e.text, e.modifiers) !== "retype") return false;
    const w = this.win.window;
    const events = retypeEvents(e.text);
    setTimeout(() => {
      for (const ev of events) w.dispatchEvent(ev);
    }, 0);
    return true;
  }

  private navKey(e: KeyEvent, yieldQueued: boolean): boolean {
    if (this.keys.capture !== null || this.win.lb_open || this.win.vid_open || this.menu.length > 0) return false;
    const p = pressOf(e.text, e.modifiers);
    // Persons and Routine: Show or hide the sidebar (Ctrl+B) toggles that tab's own sidebar, as Projects' does its own.
    if (this.tabSidebarKey(p)) return true;
    // Split panes: Ctrl+1…4 and Ctrl+W, while no popup is open and nothing with keys of its own (a terminal) has them.
    if (this.view === "chat" && this.page === null && this.win.pop_id === "" && this.win.keys_plain && this.split.key(p.ctrl, p.alt, p.shift, p.key)) return true;
    const dir = this.keys.matches("chat_prev", p) ? -1 : this.keys.matches("chat_next", p) ? 1 : 0;
    if (dir === 0) return false;
    if (yieldQueued && this.keys.matches("edit_queued", p) && this.view === "chat" && this.win.cursor === 0 && this.engine.queued(this.chatId).some((q) => !q.written && q.intent === "")) return false;
    const rows = [...this.rows, ...(this.win.settled_open ? this.settledRows : [])];
    const to = stepRow(rows, dir);
    if (to === null) return true;
    if (to.kind === "project" || to.kind === "settled-project") this.openProject(to.id);
    else this.openChat(to.id);
    this.win.side_reveal = `${to.kind}:${to.id}`;
    return true;
  }

  /** Hub's other tabs keep their own sidebar state on their bus (`side_hidden`, ds-surface.slint SideHead / ShowSideBtn). */
  private tabSidebarKey(p: ReturnType<typeof pressOf>): boolean {
    const tab = this.tabsBus?.current ?? "projects";
    const bus = TAB_SIDEBAR_BUS[tab];
    if (!bus || !this.keys.matches("toggle_sidebar", p)) return false;
    try {
      const b = busOf<{ side_hidden: boolean }>(this.win, bus);
      b.side_hidden = !b.side_hidden;
    } catch {
      return false;
    }
    return true;
  }

  private globalKey(e: KeyEvent): boolean {
    if (this.escOfViewer(e)) return true;
    if (this.navKey(e, false)) return true;
    const p = pressOf(e.text, e.modifiers);
    const w = this.win;
    if (w.vid_open && this.videoPane && this.images && !p.ctrl && !p.alt) {
      const r = this.videoPane.key(p.key);
      if (r.taken) {
        if (r.previous) this.images.pressKey("prev");
        if (r.next) this.images.pressKey("next");
        if (r.close) this.images.pressKey("close");
        this.images.applyKeys();
        return true;
      }
    }
    if (w.lb_open && this.images) {
      const k = p.key === "ArrowLeft" ? "prev" : p.key === "ArrowRight" ? "next" : p.key === "Escape" ? "close" : null;
      if (k) {
        this.images.pressKey(k);
        this.images.applyKeys();
        return true;
      }
      if (p.ctrl && p.key.toLowerCase() === "c") {
        void this.copyShownImage();
        return true;
      }
    }
    if (this.keys.matches("toggle_sidebar", p)) {
      if (this.page === "settings") {
        const nav = busOf<SettingsView>(w, "SettingsBus");
        nav.nav_open = !nav.nav_open;
      } else w.sidebar_open = !w.sidebar_open;
      return true;
    }
    if (this.keys.matches("new_thread", p)) {
      this.newDraft(this.view === "chat" ? (this.data.chat(this.chatId)?.repoId ?? null) : this.draftRepo);
      return true;
    }
    if (this.keys.matches("toggle_team", p) && w.team_enabled) {
      w.team();
      return true;
    }
    if (this.keys.matches("palette", p)) {
      w.palette();
      return true;
    }
    if (this.keys.matches("settings", p)) {
      w.settings();
      return true;
    }
    if (this.keys.matches("toggle_terminal", p)) {
      this.surfaces.toggleTerminal(this.cwdHere());
      return true;
    }
    if (p.key === "Escape" && w.pop_id !== "") {
      this.closePopup();
      this.popEsc.closed();
      return true;
    }
    const scroll = transcriptKey(e.text, e.modifiers);
    if (scroll !== null && this.page === null && this.view === "chat" && !w.lb_open && !w.vid_open && w.pop_id === "") {
      w.transcript_key(scroll);
      return true;
    }
    if (this.page !== null && w.dialog_id === "" && (p.key === "Escape" ? this.pages.esc(this.page) : this.page === "prs" && this.pages.shortcut(p))) return true;
    if (this.keys.matches("stop_turn", p) && this.view === "chat" && this.running(this.chatId)) {
      if (!this.meshChat.stop(this.data.chat(this.chatId))) this.engine.esc(this.chatId);
      return true;
    }
    return false;
  }

  /** The images message `seq` of the open chat shows, as files on this PC (another PC's chat: the copies fetched
   * from it), and which image each `[Image #k]` of a user message's text names. */
  private messageImages(seq: number): { images: string[]; named: [number, string][] } {
    const chat = this.data.chat(this.chatId);
    const item = chat ? this.items(chat.id)[seq] : undefined;
    const located = this.media?.media.located ?? ((p: string) => p);
    const here = (p: string): string | null => {
      const l = located(p);
      return existsSync(l) ? l : null;
    };
    const images: string[] = [];
    const named: [number, string][] = [];
    if (item?.kind === "user") {
      item.files.filter(isImage).forEach((f, i) => {
        const l = here(f);
        if (l === null) return;
        named.push([i + 1, l]);
        if (!images.includes(l)) images.push(l);
      });
    }
    const shown = this.shownCards();
    for (let i = 0; i < shown.length; i++) {
      const c = shown.rowData(i);
      if (c?.seq !== seq || (c.kind !== "user" && c.kind !== "text")) continue;
      for (const m of c.media) {
        const l = m.video ? null : here(m.path);
        if (l !== null && !images.includes(l)) images.push(l);
      }
    }
    return { images, named };
  }

  /** Copy (a message's, or Ctrl+C on a selection in it): its text and its images together, so a paste gives
   * both (clipboard.ts `copyRich`). `own`: the text isn't on the clipboard yet (a selection copied it itself). */
  private async copyMessage(seq: number, text: string, own: boolean): Promise<void> {
    const { images, named } = this.messageImages(seq);
    if (images.length === 0 || !this.media) {
      if (own) this.win.copy_text(text);
      return;
    }
    const ok = await this.media.clipboard.copyRich({ text, images, named });
    if (!ok && own) this.win.copy_text(text);
  }

  /** Ctrl+V of a message this window copied with its images: its text at the cursor, each `[Image #k]` naming
   * that image now attached, and the images its text doesn't name attached after it. False: not such a copy. */
  private pasteCopy(): boolean {
    const own = this.media?.clipboard.owned();
    if (!own || own.images.length === 0) return false;
    const key = this.key();
    const files = [...(this.attached.get(key) ?? [])];
    const d = this.win.draft;
    const [a, z] = [utf16At(d, this.win.cursor_anchor), utf16At(d, this.win.cursor)].sort((x, y) => x - y) as [number, number];
    const before = d.slice(0, a);
    const after = d.slice(z);
    const mid = pastedCopy(own.text, own.named, own.images, files);
    this.attached.set(key, files);
    this.composerText(before + mid + after, before.length + mid.length);
    this.refreshFiles();
    return true;
  }

  /** An image on the clipboard joins the message (app.rs `save_pasted_image`); text pastes as usual. */
  private async pasteImage(): Promise<void> {
    const key = this.key();
    const path = await pastedImage();
    if (path !== null) this.attachImage(key, path);
  }

  /** `path` joins draft `key`'s message, its `[Image #N]` written at the cursor. */
  private attachImage(key: number, path: string): void {
    const list = this.attached.get(key) ?? [];
    list.push(path);
    this.attached.set(key, list);
    const [text, cursor] = writeImage(this.win.draft, charAt(this.win.draft, this.win.cursor), imageCount(list));
    this.win.draft = text;
    this.drafts.set(key, text);
    this.win.set_cursor(byteAt(text, cursor));
    this.refreshFiles();
  }

  /** The composer's text went from `before` to `text` (the cursor at `cursor`, UTF-16, or where it is): images whose tokens
   * were erased leave the message and the later numbers move down. False when nothing changed. */
  private followImages(before: string, text: string, cursor?: number): boolean {
    const key = this.key();
    const r = imagesFollow(before, text, this.attached.get(key) ?? [], cursor ?? utf16At(text, this.win.cursor));
    if (!r) return false;
    this.attached.set(key, r.files);
    this.composerText(r.text, r.cursor);
    this.refreshFiles();
    return true;
  }

  /** The composer shows `text` with the cursor at UTF-16 index `cursor`, and the draft (shared with the chat's other devices) follows. */
  private composerText(text: string, cursor: number): void {
    const key = this.key();
    this.win.draft = text;
    this.drafts.set(key, text);
    this.win.set_cursor(Buffer.byteLength(text.slice(0, cursor)));
    this.refreshComposer();
    setTimeout(() => this.refreshMenu(), 0);
  }

  private async attach(): Promise<void> {
    const key = this.key();
    const picked = await pickFiles({ title: "Attach files" });
    if (picked.length === 0) return;
    this.attached.set(key, addFiles(this.attached.get(key) ?? [], picked).files);
    this.refreshFiles();
  }

  private refreshFiles(): void {
    this.syncFiles();
    this.refreshComposer();
  }

  private send(mode: "steer" | "queue" = this.engine.followDefault()): void {
    const from = this.key();
    // Syncing: nothing goes out (Enter does nothing, the draft stays); the composer says why and its button is off.
    if (this.view === "chat" && this.syncWhy(from) !== null) return;
    if (this.queueEdit?.chat === from) {
      this.queueEditEnd(true);
      this.refreshAll();
      return;
    }
    const resume = this.resumeOf(from);
    if (resume === "queue") {
      this.engine.queueResume(from);
      this.refreshAll();
      return;
    }
    // Resume with nothing queued: an ordinary message asking the agent to go on.
    const text = resume === "reply" ? RESUME_TEXT : this.win.draft.trim();
    const files = this.attached.get(from) ?? [];
    if (text === "" && files.length === 0 && this.messageMentions().length === 0) return;
    const mentions = (this.mentions.get(from) ?? []).filter((m) => !isChat(m) || text.includes(m.title));
    const clear = (): void => {
      this.mentions.delete(from);
      this.pickedTokens.delete(from);
      this.drafts.delete(from);
      this.attached.delete(from);
      this.win.draft = "";
      this.refreshFiles();
    };
    const open = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    if (this.meshChat.foreign(open)) {
      // Its home PC empties the draft everywhere once the message is there; this composer now.
      this.draftSync.sent(open.id, null);
      clear();
      this.meshChat.typed(open.id, false, null);
      this.meshChat.send(open, text, files, mentions, mode);
      this.refreshAll();
      return;
    }
    const joinsMain = this.view !== "chat" && this.draftMain && this.draftRepo !== null ? this.data.mainChat(this.draftRepo) : null;
    // The project's main chat is syncing: the message waits (the draft stays).
    if (joinsMain !== null && this.syncRefused(joinsMain)) return;
    // A project's main chat that is another PC's (a project shared with you opens its owner's): the message goes to its home PC.
    const mainCopy = joinsMain === null ? undefined : this.data.chat(joinsMain);
    if (mainCopy !== undefined && this.meshChat.foreign(mainCopy)) {
      clear();
      this.meshChat.send(mainCopy, text, files, mentions, mode);
      this.showSent(mainCopy.id);
      this.data.store.set("last_chat", String(mainCopy.id));
      this.refreshAll();
      return;
    }
    // A project whose folder is on another PC starts its chat there (draftTarget), unless a device or Auto is picked for it.
    // "Auto": the PC with the most free memory, decided once now; the chat stays there (the draft keeps Auto for the next one).
    let sel = this.newSel();
    let startOn = this.view !== "chat" && joinsMain === null ? (this.draftTarget() ?? sel.device) : "";
    let auto = false;
    let shared = false;
    // Another PC's account (meshaccounts.ts): the chat starts on the PC that has it (another with the same sign-in when
    // that one is off), which runs it with its own login.
    if (this.view !== "chat" && isSharedId(sel.account)) {
      const t = sharedTarget(this.hub.sharedAccounts?.() ?? [], sel.account);
      if (t === null || t.why !== "") {
        this.toast(t === null ? "That account isn't in the workspace anymore: pick another" : t.why);
        return;
      }
      sel = { ...sel, account: t.account, device: t.pc };
      startOn = t.pc;
      shared = t.pc !== "";
    }
    if (startOn === AUTO_DEVICE) {
      const kind = this.account(sel.account)?.kind ?? kindOfAccount(sel.account);
      startOn = this.hub.auto?.resolve(AUTO_DEVICE, kind).device ?? "";
      sel = { ...sel, device: startOn };
      auto = true;
    }
    // This PC's account run on another PC: that PC's id for the same sign-in ("claude" here may be "claude2" there).
    if (startOn !== "") {
      const there = shared ? sel.account : accountOn(this.hub.sharedAccounts?.() ?? [], sel.account, startOn);
      const repo = this.draftRepo === null ? undefined : this.data.repo(this.draftRepo);
      const body: Record<string, unknown> = { project: repo ? { name: repo.name, path: repo.path, remote: repo.remote } : null, account: there, model: sel.model, effort: sel.effort, access: sel.access, text };
      if (auto) body.auto_placed = true;
      // Its project's PC is off: the chat's first notice says so there.
      const fo = this.draftFailover();
      if (fo !== null && fo.to === startOn) body.failover_off = fo.off;
      // That PC holds what it lets this PC's chats do with its accounts (phone.ts `sharedAccess`).
      if (shared) body.shared_account = true;
      // The project's main chat, started on its PC: that PC's main chat for it (this row opens it once its copy is here).
      if (this.draftMain && this.draftRepo !== null) body.main = true;
      const place = startOn;
      const made = auto ? (gid: string) => this.hub.auto?.mark(gid, place) : undefined;
      if (this.meshChat.create(place, body, files, this.draftRepo, DRAFT, { text, mentions }, made)) {
        clear();
        this.refreshAll();
        return;
      }
      // Never on this PC's own account of that name instead.
      if (shared) {
        this.toast("That PC isn't in the workspace anymore: pick another account");
        return;
      }
    }
    // A new chat in its own worktree (the footer's "New worktree"): made first (its name may take a few seconds), then the chat.
    const nw = this.hub.newWorktree;
    if (this.view !== "chat" && joinsMain === null && this.draftWt.on && this.draftRepo !== null && nw) {
      const repo = this.draftRepo;
      const keep = { text, files, mentions };
      clear();
      this.wsPending = { branch: false, what: "Creating worktree…" };
      this.drawWorkBar();
      void nw.make(repo, this.draftWt.base, text).then(
        (made) => {
          this.wsPending = null;
          const t = this.engine.newThread(repo, text, sel);
          if (this.draftAccountPick?.repo === repo) this.engine.pickedByHand(t.id, sel.account);
          if (made !== null) nw.attach(t.id, made);
          if (auto) this.hub.auto?.mark(t.gid, sel.device);
          if (this.view !== "chat" && this.draftRepo === repo) {
            this.showSent(t.id);
            this.data.store.set("last_chat", String(t.id));
          }
          this.engine.send(t.id, text, { files: keep.files, mentions: keep.mentions, mode });
          this.refreshAll();
        },
        (e: unknown) => {
          this.wsPending = null;
          this.toast(`Couldn't make the worktree: ${e instanceof Error ? e.message : String(e)}`);
          // The message comes back to the composer.
          this.drafts.set(DRAFT, keep.text);
          if (this.view !== "chat") this.win.draft = keep.text;
          this.refreshAll();
        },
      );
      this.refreshAll();
      return;
    }
    let id = this.view === "chat" ? this.chatId : DRAFT;
    if (id === DRAFT) {
      const joins = joinsMain;
      if (joins === null) {
        const fo = this.draftFailover();
        const made = this.engine.newThread(this.draftRepo, text, sel);
        if (this.draftAccountPick?.repo === this.draftRepo) this.engine.pickedByHand(made.id, sel.account);
        if (auto) this.hub.auto?.mark(made.gid, sel.device);
        id = made.id;
        // Started here because its project's PC is off: it says so.
        if (fo !== null && fo.to === "") this.hub.failover?.startedNotice(made.id, fo.off);
      } else id = joins;
      if (this.draftMain && this.draftRepo !== null && joins === null) this.data.store.setMainChat(this.draftRepo, id);
      this.showSent(id);
      this.data.store.set("last_chat", String(id));
    }
    if (from !== DRAFT) this.draftSync.sent(from, 0);
    this.mentions.delete(from);
    this.pickedTokens.delete(from);
    this.drafts.delete(from);
    this.attached.delete(from);
    this.win.draft = "";
    // The message went out: the chat's draft empties on every device (and its typers stop, so it isn't queued for them).
    this.shellMesh.sent?.(id, text, files);
    this.draftSync.sent(id, this.shellMesh.draft?.(id)?.rev ?? 0);
    this.refreshFiles();
    this.engine.send(id, text, { files, mentions, mode });
    this.refreshAll();
    setTimeout(() => this.win.scroll_to_end(), 30);
  }

  /** `p` converted once into the window's own image: read back, it's a handle the models share (a plain object of
   * pixels is copied again each time a model row is read). Falls back to `p`. */
  private nativeImage(p: Pixels): Pixels {
    try {
      this.win.image_scratch = p;
      const n = this.win.image_scratch;
      this.win.image_scratch = noPixels;
      return n.width === p.width && n.height === p.height ? n : p;
    } catch {
      return p;
    }
  }

  /** What the send button's Resume does in chat `id`'s composer as it stands (`id` is the open one; DRAFT: nothing).
   * Stopped with messages still queued, they wait for it (or the next message). */
  private resumeOf(id: number, draft = this.win.draft): "queue" | "reply" | null {
    if (id === DRAFT) return null;
    return resumeKind({
      empty: draft.trim() === "" && (this.attached.get(id)?.length ?? 0) === 0 && (this.mentions.get(id) ?? []).filter((m) => !isChat(m)).length === 0,
      running: this.running(id),
      editing: this.queueEdit?.chat === id,
      held: this.engine.queue.held.has(id) && this.engine.queued(id).length > 0,
      transcript: this.data.chat(id) !== undefined && this.items(id).length > 0,
    });
  }

  private takeDraft(chat: number): Draft {
    const d = { text: this.drafts.get(chat) ?? "", files: this.attached.get(chat) ?? [], mentions: this.mentions.get(chat) ?? [] };
    this.drafts.delete(chat);
    this.attached.delete(chat);
    this.mentions.delete(chat);
    return d;
  }

  /** What the open chat's composer holds goes to its other devices, when it changed here (PROTOCOL.md "Typing"). */
  private shareDraft(): void {
    if (this.view !== "chat" || this.queueEdit?.chat === this.chatId) return;
    const chat = this.chatId;
    const held = { text: this.win.draft, mentions: this.mentions.get(chat) ?? [], files: this.attached.get(chat) ?? [] };
    if (!this.draftSync.changed(chat, held)) return;
    const on = held.text.trim() !== "" || held.mentions.length > 0 || held.files.length > 0;
    this.meshChat.typed(chat, on, { text: held.text, mentions: held.mentions, files: [...held.files] });
  }

  /** The chat's shared draft into its composer, when it's newer and written on another device (api.rs `should_apply`). */
  private syncDraft(chat: number): void {
    if (chat === DRAFT || !this.shellMesh.draft) return;
    // Editing a queued message: the draft waits aside, and comes in once the edit ends.
    if (this.queueEdit?.chat === chat) return this.retryDraft(chat, 1000);
    const d = this.shellMesh.draft(chat);
    const r = this.draftSync.decide(chat, d);
    if (r === "skip" || d === null) return;
    if (r !== "now") return this.retryDraft(chat, r);
    const mentions = d.mentions.map(mentionFromJson).filter((m): m is Mention => m !== null);
    const files = d.files ?? this.attached.get(chat) ?? [];
    this.draftSync.took(chat, d, { text: d.text, mentions, files });
    this.drafts.set(chat, d.text);
    if (mentions.length > 0) this.mentions.set(chat, mentions);
    else this.mentions.delete(chat);
    if (files.length > 0) this.attached.set(chat, [...files]);
    else this.attached.delete(chat);
    this.pickedTokens.delete(chat);
    if (this.key() !== chat) return;
    const old = this.win.draft;
    const at = charAt(old, this.win.cursor);
    const end = [...d.text].length;
    this.win.draft = d.text;
    this.win.set_cursor(byteAt(d.text, at >= [...old].length ? end : Math.min(at, end)));
    this.refreshFiles();
  }

  private retryDraft(chat: number, ms: number): void {
    if (this.draftTimers.has(chat)) return;
    this.draftTimers.set(
      chat,
      setTimeout(() => {
        this.draftTimers.delete(chat);
        this.syncDraft(chat);
      }, ms),
    );
  }

  /** undo.rs `restore_draft`: `d` goes in ahead of what the composer holds; the images there move up a number. */
  restoreDraft(chat: number, d: Draft): void {
    const rest = shiftImages(this.drafts.get(chat) ?? "", imageCount(d.files));
    const text = rest.trim() === "" ? d.text : `${d.text}\n${rest}`;
    const files = [...d.files, ...(this.attached.get(chat) ?? [])];
    const mentions = [...d.mentions];
    for (const m of this.mentions.get(chat) ?? []) addMention(mentions, m);
    this.drafts.set(chat, text);
    if (files.length > 0) this.attached.set(chat, files);
    else this.attached.delete(chat);
    if (mentions.length > 0) this.mentions.set(chat, mentions);
    else this.mentions.delete(chat);
    if (this.key() !== chat) return;
    this.win.draft = text;
    this.win.set_cursor(byteAt(text, [...text].length));
    this.refreshFiles();
    this.refreshComposer();
    this.win.focus_composer();
  }

  /** The pencil (or Alt+↑): the message goes into the composer and keeps its place in the queue. */
  private queueEditStart(chat: number, id: number): void {
    if (this.queueEdit !== null) this.queueEditEnd(false);
    const m = this.engine.queued(chat).find((q) => q.id === id && !q.written);
    if (!m) return;
    this.queueEdit = { chat, id, original: m.text, aside: this.takeDraft(chat) };
    this.engine.queueUpdate(chat, id, null, null, "pc");
    this.restoreDraft(chat, { text: m.text, files: m.files, mentions: m.mentions.map(fromStore) });
  }

  /** `save` writes the composer into the message (emptied: it's removed); either way the draft set aside comes back. */
  private queueEditEnd(save: boolean): void {
    const e = this.queueEdit;
    if (e === null) return;
    this.queueEdit = null;
    if (this.key() === e.chat) this.drafts.set(e.chat, this.win.draft);
    const d = this.takeDraft(e.chat);
    const text = d.text.trim();
    const here = this.engine.queued(e.chat).some((q) => q.id === e.id && !q.written);
    if (here && save && text === "" && d.files.length === 0 && d.mentions.length === 0) {
      this.engine.queueRemove(e.chat, e.id);
    } else if (here) {
      const q = this.engine.queue.find(e.chat, e.id);
      if (save && q) q.files = d.files;
      this.engine.queueUpdate(e.chat, e.id, save ? text : null, save ? d.mentions : null, "");
    }
    this.restoreDraft(e.chat, e.aside);
    // It started or was removed meanwhile: what was changed stays in the composer.
    if (!here && text !== "" && text !== e.original.trim()) this.restoreDraft(e.chat, { ...d, text });
  }

  private queueAction(qid: number, a: string): void {
    const id = this.chatId;
    if (this.syncRefused(id)) return;
    if (a === "q-remove") this.engine.queueRemove(id, qid);
    else if (a === "q-steer") this.engine.queuePromote(id, qid);
    else if (a === "q-edit") this.queueEditStart(id, qid);
    else if (a === "q-cancel") this.queueEditEnd(false);
    else if (a === "q-unfold") this.unfolded.add(id);
    this.refreshAll();
  }

  private queueMenu(qid: number, x: number, y: number): void {
    const id = this.chatId;
    const waiting = this.engine.queued(id).filter((q) => !q.written && q.intent === "");
    const n = waiting.findIndex((q) => q.id === qid);
    const move = (to: number) => () => {
      this.engine.queueMove(id, qid, to);
      this.refreshCards();
    };
    const items: (PopItem & { act: () => void })[] = [];
    if (n > 0) items.push(this.item("Move up", move(n - 1)));
    if (n >= 0 && n + 1 < waiting.length) items.push(this.item("Move down", move(n + 1)));
    if (items.length > 0) this.popup("queue", x, y, items, 160);
  }

  private stop(id: number): void {
    if (!this.meshChat.stop(this.data.chat(id))) this.engine.stop(id);
    this.refreshAll();
  }

  private tickMesh(): void {
    const open = this.view === "chat" ? this.chatId : null;
    if (this.viewing !== null && this.viewing.id !== open) {
      this.meshChat.viewed(this.viewing.id, false, false);
      this.viewing = null;
    }
    if (open === null) return;
    const focused = this.data.visible(open);
    this.meshChat.viewed(open, focused, true);
    this.viewing = { id: open, focused };
    if (this.meshChat.foreign(this.data.chat(open))) {
      this.win.chat_running = this.running(open);
      this.refreshComposer();
    }
  }

  /** Here or, for another PC's chat, on its home PC. */
  private running(id: number): boolean {
    return this.engine.running(id) || this.meshChat.running(this.data.chat(id));
  }

  /** mesh.rs `Msg::Done`: a message that didn't go comes back into its composer. */
  private restoreSend(chat: number, text: string, mentions: Mention[], append: boolean): void {
    this.draftSync.unsent(chat);
    const cur = this.key() === chat ? this.win.draft : (this.drafts.get(chat) ?? "");
    const next = append ? cur + text : cur.trim() === "" && text !== "" ? text : cur;
    this.drafts.set(chat, next);
    if ((this.mentions.get(chat) ?? []).length === 0 && mentions.length > 0) this.mentions.set(chat, mentions);
    if (this.key() === chat) this.win.draft = next;
    this.refreshComposer();
  }

  /**
   * The Engine changed chat `id` (null: several). While a reply streams, the open transcript is redrawn at most
   * every 80 ms, the rest of the window and the sidebar at most every 250 ms.
   */
  changed(id: number | null): void {
    if (id === null || (this.view === "chat" && id === this.chatId)) this.cardsDirty = true;
    // The lead's checkout tools moved the open chat or switched its branch (they say so in a "worktree" notice): the footer reads it now, not in 10 s.
    if (id !== null && this.view === "chat" && id === this.chatId) {
      const last = this.engine.transcripts.get(id)?.items.at(-1);
      if (last?.kind === "notice" && last.icon === "worktree" && last !== this.wsNotice) {
        this.wsNotice = last;
        this.refreshWorkBar(true);
      }
    }
    if (this.split.changed(id)) this.cardsDirty = true;
    this.sidebarDirty = true;
    this.schedule(80);
  }

  private schedule(ms: number): void {
    const due = performance.now() + ms;
    if (this.flush !== null) {
      if (this.flushDue <= due) return;
      clearTimeout(this.flush);
    }
    this.flushDue = due;
    this.flush = setTimeout(() => {
      this.flush = null;
      const t = performance.now();
      const slow = t - this.restAt >= 250;
      if (this.cardsDirty) {
        this.cardsDirty = false;
        if (slow) this.refreshView();
        else {
          this.refreshCards();
          this.viewDirty = true;
        }
      } else if (this.viewDirty && slow) this.refreshView();
      if (this.sidebarDirty && slow) this.refreshSidebar();
      if (slow) {
        this.restAt = t;
        this.viewDirty = false;
        this.sidebarDirty = false;
      }
      if (this.viewDirty || this.sidebarDirty) this.schedule(Math.max(80, this.restAt + 250 - t));
    }, ms);
  }

  private sidebarDirty = false;
  private flushDue = 0;
  private viewDirty = false;
  private restAt = 0;
  private flush: ReturnType<typeof setTimeout> | null = null;
  private cardsOf: number | null = null;

  /** Once a second: git after a turn, the Working timers (the hub ticks the Engine). */
  private wasRunning = new Set<number>();

  tick(): void {
    this.tickMesh();
    // A cursor moved without an edit (arrows, a click) is kept too.
    if (!this.keepComposers.pending && !this.leavingNow) this.persistComposers();
    this.persistResume();
    if (this.view === "chat") {
      this.syncDraft(this.chatId);
      this.shareDraft();
    }
    // The footer's branch moves under it (a switch in a terminal): read again every 10 s.
    if (this.page === null) this.refreshWorkBar();
    // devices.rs: phones' "last seen" and PCs' online state change by themselves.
    if (this.devicesShown()) this.refreshDevices();
    this.voice?.poll();
    for (const id of this.wasRunning) {
      const repo = this.data.chat(id)?.repoId;
      if (!this.engine.running(id) && repo !== null && repo !== undefined) this.gitOf(repo, true);
    }
    this.wasRunning = new Set(this.engine.turns.keys());
    if (this.page === null) this.patchBar.refresh();
    this.spin();
    this.trimEarlier();
  }

  private spin(): void {
    const g = busOf<{ driven: boolean; tick: number }>(this.win, "Spin");
    if (this.engine.liveCount() > 0) {
      if (this.spinTimer !== null) return;
      g.driven = true;
      let n = 0;
      this.spinTimer = setInterval(() => {
        g.tick = (g.tick + 1) % 24;
        if (++n % 2 === 0) this.refreshRunning();
      }, 500);
    } else if (this.spinTimer !== null) {
      clearInterval(this.spinTimer);
      this.spinTimer = null;
      g.driven = false;
    }
  }

  private spinTimer: ReturnType<typeof setInterval> | null = null;

  /** The sidebar rows a running turn's timer moves, where refreshSidebar last put them. */
  private liveRows: { kind: SideRow["kind"]; id: number; at: number; status: () => StatusData }[] = [];

  /**
   * Once a second while turns run (here or on other PCs): only the running rows' timers move, so only those
   * rows are read again, not the whole sidebar (hundreds of rows). A turn that starts or ends, and anything
   * else that moves rows, comes through `changed` and redraws it all.
   */
  private refreshLiveRows(): void {
    for (const l of this.liveRows) {
      const row = this.rows.rowData(l.at);
      if (row === undefined || row.kind !== l.kind || row.id !== l.id) return this.refreshSidebar();
      const status = l.status();
      if (JSON.stringify(status) !== JSON.stringify(row.status)) this.rows.setRowData(l.at, { ...row, status });
    }
  }

  private refreshRunning(): void {
    if (this.engine.liveCount() === 0) return;
    if (this.view === "chat" && this.engine.live(this.chatId)) this.refreshCards();
    this.split.running((id) => this.engine.live(id));
    this.refreshLiveRows();
    this.refreshTeam();
    this.refreshStrip();
  }

  // A shown row is what keeps its PR looked up: one scrolled away goes stale after SHOWN_TTL_MS.
  private marks(c: Chat): Marks {
    const dir = this.engine.worktreeOf(c);
    if (dir !== null && !this.data.offline) this.prs.want(c.id, chatpr.SHOWN_TTL_MS);
    return marksOf(dir, dir !== null && !existsSync(dir), dir === null ? null : this.prs.of(c));
  }

  /** images.rs: the clicked image in the lightbox, browsing the images of its message. */
  private openImage(path: string): void {
    const img = this.images;
    const media = this.media;
    if (!img || !media) return;
    const shows = (p: string): boolean => media.images.isImage(p) || media.media.isVideo(p);
    if (!shows(path)) {
      osDesktop.open(path);
      return;
    }
    let group: string[] = [path];
    const shown = this.shownCards();
    for (let i = 0; i < shown.length; i++) {
      const c = shown.rowData(i);
      if (c?.media.some((m) => m.path === path)) group = c.media.map((m) => m.path).filter(shows);
    }
    img.openClicked(path, group);
  }

  /** The last picture a tab asked for: one clicked before it whose file is still being read doesn't open over it. */
  private imageAsked = 0;

  /** A tab's picture or video (a Persons message's) in the lightbox, browsing `group`; `pictures`: those known to be
   *  pictures, which never go to the system's viewer (images.ts `viewable`). What it can't show, the system opens. */
  private async openImageIn(path: string, group: readonly string[] = [path], pictures: readonly string[] = []): Promise<void> {
    const asked = ++this.imageAsked;
    const img = this.images;
    const list = img && this.media ? await this.media.images.viewable(path, group, pictures) : null;
    if (asked !== this.imageAsked) return;
    // videos play in the lightbox too (VideoPane, libmpv drawn natively)
    if (img && list) img.openClicked(path, list);
    else if (pictures.includes(path)) this.toast("Couldn't show that picture: the image viewer isn't loaded");
    else osDesktop.open(path);
  }

  private refreshLightbox(): void {
    const w = this.win;
    const v = this.images?.view();
    this.videoPane?.show(v?.video === true);
    if (!v || v.video) {
      w.lb_open = false;
      return;
    }
    const full = v.full?.state === "ready" ? v.full : null;
    const small = v.small?.state === "ready" ? v.small : null;
    const shown = full ?? small;
    const failed = v.full?.state === "failed" ? v.full.error : v.small?.state === "failed" ? v.small.error : "";
    const name = v.key.split("/").at(-1) ?? v.key;
    w.lb_data = {
      image: shown ? shown.image : noPixels,
      width: shown ? shown.dims[0] : 0,
      height: shown ? shown.dims[1] : 0,
      caption: shown ? `${name}  ·  ${shown.dims[0]} × ${shown.dims[1]}` : name,
      loading: shown !== null && full === null,
      error: shown ? "" : failed,
      index: v.index,
      count: v.gallery.length,
      path: isAbsolute(v.key),
    };
    w.lb_open = true;
  }

  /** Copy image (or Ctrl+C in the lightbox): the file's bytes go to the clipboard. */
  private async copyShownImage(): Promise<void> {
    const key = this.images?.openKey();
    if (!key || !this.media) return;
    const bytes = this.images?.bytesOf(key) ?? (await Bun.file(key).bytes().catch(() => null));
    if (bytes) await this.media.clipboard.copyImageNoticed(bytes);
  }

  /** picker.rs `show_toast`: 8 seconds over the bottom edge. */
  /** worktree.rs `ws_folder_busy`: a live terminal of a pane runs in `dir` or under it. */
  terminalIn(dir: string): boolean {
    return this.surfaces.terminalIn(dir);
  }

  /** `action`: a button at the toast's end (its label and what it does), e.g. "Show in folder". */
  toast(message: string, action: { label: string; run: () => void } | null = null): void {
    this.win.toast = message;
    this.win.toast_action = message === "" ? "" : (action?.label ?? "");
    this.toastAction = message === "" ? null : (action?.run ?? null);
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.win.toast = "";
      this.win.toast_action = "";
      this.toastAction = null;
      this.toastTimer = null;
    }, 8000);
  }

  /** Download on a file a reply attached (`harbor:file/<path>`, net's attach.ts): saved into the Downloads folder under
   * its own name, never over another file. Copied when it's on this PC; a copy of another PC's chat fetches it from that
   * PC, part by part. Nothing of it runs on the main thread's time but the toasts. */
  private async downloadFile(path: string): Promise<void> {
    const pkg = this.media;
    if (pkg === null) return this.toast("Hub is still starting: try again in a moment");
    const name = path.split(/[\\/]/).pop() ?? "file";
    const homeFile = this.hub.homeFile;
    // The chats on screen that run on another PC: one of them has it.
    const foreign = [this.view === "chat" ? this.chatId : -1, ...this.split.onScreenChats()].map((id) => this.data.chat(id)).filter((c): c is Chat => this.meshChat.foreign(c));
    const fetch =
      homeFile && foreign.length > 0
        ? (from: number) => this.homePart(foreign, path, from)
        : null;
    this.toast(`Downloading ${name}…`);
    try {
      const to = await pkg.files.saveTo(await osDesktop.downloadsDirAsync(), path, name, fetch);
      const base = to.split(/[\\/]/).pop() ?? name;
      this.toast(`Saved ${base} in Downloads`, { label: "Show in folder", run: () => osDesktop.reveal(to) });
    } catch (e) {
      this.toast(`Couldn't download ${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** The window's dictation, for the Voice settings tab; null until the media package has loaded. */
  get dictation(): import("@harbor/media").voiceCtl.VoiceCtl | null {
    return this.voice;
  }

  private mic(): void {
    if (!this.voice) return this.toast("Dictation is still starting");
    void this.voice.toggle(this.key()).then(() => this.refreshVoice());
    this.refreshVoice();
  }

  private insertDictation(key: number, text: string): void {
    const spaced = this.media?.voice.insertSpaced;
    if (!spaced) return;
    if (key === this.key()) {
      const [t, c] = spaced(this.win.draft, charAt(this.win.draft, this.win.cursor), text);
      this.win.draft = t;
      this.drafts.set(key, t);
      this.win.set_cursor(byteAt(t, c));
      this.refreshComposer();
    } else {
      const d = this.drafts.get(key) ?? "";
      this.drafts.set(key, spaced(d, [...d].length, text)[0]);
    }
  }

  /** voice.rs `voice_button`'s states for this composer, redrawn every 100ms while it records or transcribes. */
  private refreshVoice(): void {
    const v = this.voice;
    const w = this.win;
    if (!v || !this.media) return;
    const key = this.key();
    const rec = v.recordingFor(key);
    const busy = v.busyFor(key);
    const shortcut = keyLabel(this.keys.get("voice"));
    const progress = this.media.voice.modelProgress();
    w.voice = rec ? "rec" : busy ? "busy" : "";
    if (rec) {
      const s = Math.floor(rec.elapsedMs / 1000);
      w.voice_level = rec.level;
      w.voice_time = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
      w.voice_note = progress ? `Speech model ${progress}` : "";
      w.mic_tip = `Stop and transcribe (${shortcut})`;
    } else if (busy) {
      w.voice_note = progress && v.waitingForModel() ? `Getting the speech model… ${progress}` : "Transcribing…";
    } else {
      w.mic_tip = this.media.voice.cantRecord() ?? `Dictate (${shortcut})`;
    }
    const live = v.recording !== null || v.busy !== null;
    if (live && this.voiceTimer === null) this.voiceTimer = setInterval(() => this.refreshVoice(), 100);
    if (!live && this.voiceTimer !== null) {
      clearInterval(this.voiceTimer);
      this.voiceTimer = null;
    }
    // A dictation that ended with "press enter" / "enviar": as if Enter was pressed.
    if (v.send === key && w.pop_id === "") {
      v.takeSend();
      this.send();
    }
  }

  private termOf(d: Dock): Terminal | null {
    const s = this.surfaces.showing(d);
    return s?.kind === "terminal" ? s.term : null;
  }

  private fitTerm(d: Dock): void {
    const g = this.gridOf[d];
    if (g) this.termOf(d)?.resize(g[0], g[1]);
    this.termWake();
  }

  /** A terminal's output redraws at most every 16ms. */
  private termWake(): void {
    if (this.termQueued) return;
    this.termQueued = true;
    setTimeout(() => {
      this.termQueued = false;
      for (const d of ["right", "bottom"] as const) {
        const t = this.termOf(d);
        if (!t) continue;
        const f = t.frame(this.dark);
        this.win[d === "right" ? "right_screen" : "bottom_screen"] = { lines: f.rows, cursor_row: f.cursor_row, cursor_col: f.cursor_col, cursor_text: f.cursor_text, scrolled: f.scrolled };
      }
    }, 16);
  }

  private refreshPanes(): void {
    const w = this.win;
    if (this.devicesShown()) this.refreshDevices();
    for (const d of ["right", "bottom"] as const) {
      const fb = this.filesOf(d);
      if (fb) this.refreshBrowsed(d, fb);
    }
    for (const d of ["right", "bottom"] as const) {
      const p = this.surfaces.panes[d];
      sync(
        this.paneTabs[d],
        p.surfaces.map((s) => ({ kind: s.kind, title: tabTitle(s) })),
        sameJson,
      );
      const shown = this.surfaces.showing(d);
      if (shown?.kind === "list") {
        const v = this.patchBar.listView(shown.list.id);
        if (d === "right") w.right_list = v.data;
        else w.bottom_list = v.data;
        sync(this.listRows[d], v.rows, sameJson);
      }
      if (d === "right") {
        w.right_open = p.open;
        w.right_active = p.active;
      } else {
        w.bottom_open = p.open;
        w.bottom_active = p.active;
      }
      this.fitTerm(d);
    }
    w.pane_max = this.surfaces.max ?? "";
  }

  /** Where the composer's patches come from: the open chat's folder, a draft's project, else home; null for another PC's chat. */
  private patchWhere(): { cwd: string; project: string | null; chat: number | null } | null {
    if (this.view === "chat") {
      const chat = this.data.chat(this.chatId);
      const away: boolean = this.meshChat.foreign(chat);
      if (!chat || away) return null;
      const r = chat.repoId === null ? undefined : this.data.repo(chat.repoId);
      return { cwd: this.data.cwd(chat), project: r ? (r.local ?? r.path) : null, chat: chat.id };
    }
    if (this.view !== "draft") return null;
    const r = this.draftRepo === null ? undefined : this.data.repo(this.draftRepo);
    return r ? { cwd: r.local ?? r.path, project: r.local ?? r.path, chat: null } : { cwd: homedir(), project: null, chat: null };
  }

  /** A reloadable unit was swapped (hotdev.ts): what it draws is drawn again with it. */
  hotSwapped(unit: string): void {
    if (unit !== "cards") return;
    for (const o of this.opened.values()) o.memo.clear();
    this.refreshCards();
  }

  /** A patch's message: sent in the open chat as if typed (the draft stays); in a draft, it becomes the draft. */
  private sendCanned(text: string): void {
    const open = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    const mode = this.engine.followDefault();
    if (!open) {
      if (this.win.draft.trim() !== "") return this.toast("Send or clear the draft first: this button writes its message there");
      this.win.draft = text;
      this.win.focus_composer();
      return;
    }
    if (this.syncRefused(open.id)) return;
    const away: boolean = this.meshChat.foreign(open);
    if (away) this.meshChat.send(open, text, [], [], mode);
    else this.engine.send(open.id, text, { files: [], mentions: [], mode });
    this.refreshAll();
    setTimeout(() => this.win.scroll_to_end(), 30);
  }

  /** app.rs `cwd_here`: the open chat's folder, else the draft's project, else home. */
  private cwdHere(): string {
    const chat = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    if (chat) return this.data.cwd(chat);
    const r = this.draftRepo === null ? undefined : this.data.repo(this.draftRepo);
    return r ? (r.local ?? r.path) : homedir();
  }

  private pickSurface(d: Dock, key: string): void {
    if (key === "T") {
      const cwd = this.cwdHere();
      this.surfaces.openTerminal(basename(cwd) || "~", cwd, [], d);
    } else if (key === "M") this.surfaces.openDevices(d);
  }

  /** Saves what runs, so the next Harbor finds it, and stops following the turns (they go on). */
  /** The window is on the screen: this PC's zoom applies. */
  shown(): void {
    this.zoomer.shown();
  }

  shutdown(): void {
    void this.modalOpacity.update(false);
    if (this.spinTimer !== null) clearInterval(this.spinTimer);
    if (this.zoomCards !== null) clearTimeout(this.zoomCards);
    this.surfaces.dispose();
    this.videoPane?.shutdown();
    for (const [id, run] of this.engine.turns) {
      this.engine.persist(id);
      run.turn?.release();
    }
  }


  private popup(id: string, x: number, y: number, items: PopRow[], width = 240, above = false, native = false): void {
    const w = this.win;
    this.closeSub();
    this.popActions = items.map((i) => i.act ?? (() => {}));
    this.popSubs = items.map((i) => i.sub ?? null);
    sync(
      this.popItems,
      items.map(({ act: _a, sub: _s, ...rest }) => rest),
    );
    w.pop_x = x;
    w.pop_y = y;
    w.pop_w = width;
    w.pop_above = above;
    w.pop_native = native;
    w.pop_spacing = id === "effort" || id === "usage" || id.startsWith("mem-") ? 0 : 8;
    w.pop_id = id;
  }

  private closePopup(): void {
    this.closeSub();
    this.win.pop_id = "";
  }

  /** A cascading submenu (a parent row with `sub`) opens beside its row: right away on hover or click, and when the pointer goes to another row, only after `SUB_GRACE` without reaching the open submenu, so a diagonal move into it doesn't close it. `i` = -1 (a part of a row that opens nothing, like a memory card's body) closes it after the same delay. */
  private hoverPop(i: number, y: number): void {
    this.popHover = { i, y };
    if (this.subTimer !== null) clearTimeout(this.subTimer);
    this.subTimer = null;
    if (i === this.win.sub_row) return;
    if (this.win.sub_row < 0) {
      this.openSub(i, y);
      return;
    }
    this.subTimer = setTimeout(() => {
      this.subTimer = null;
      if (this.popHover?.i === i) this.openSub(i, y);
    }, SUB_GRACE);
  }

  private openSub(i: number, y: number): void {
    const menu = this.popSubs[i]?.() ?? null;
    if (menu === null) {
      this.win.sub_row = -1;
      return;
    }
    const w = this.win;
    this.subActions = menu.items.map((it) => it.act ?? (() => {}));
    sync(
      this.subItems,
      menu.items.map(({ act: _a, sub: _s, ...rest }) => rest),
    );
    w.sub_w = menu.width;
    w.sub_spacing = menu.spacing ?? 8;
    w.sub_row_y = y;
    w.sub_row = i;
  }

  private closeSub(): void {
    if (this.subTimer !== null) clearTimeout(this.subTimer);
    this.subTimer = null;
    this.popHover = null;
    this.win.sub_row = -1;
  }

  /** A PC's submenu in the gauge's popover: why it's low, and its chats. */
  private memSub(c: PcCard): SubMenu {
    return { items: c.sub, width: 260, spacing: 0 };
  }

  /** The "mem-chat" popover is chat `id`'s: its rows, and its chip drawn open. */
  private memChat(id: number): void {
    this.memWatch.pick(id);
    this.win.mem_pop_chat = id;
  }

  /** A card's "Default" pill: that PC's RAM goes to the sidebar's gauge now; the popover and its submenu stay as they are. */
  private memDefault(i: number): void {
    const c = this.memCards[i];
    if (!c || (this.data.store.get(MEM_SIDEBAR_KEY) ?? "") === c.pc) return;
    this.data.store.set(MEM_SIDEBAR_KEY, c.pc);
    this.memWatch.sample();
  }

  private item(label: string, act: () => void, extra: Partial<PopItem> = {}): PopItem & { act: () => void } {
    return { kind: "item", icon: "", label, desc: "", checked: false, enabled: true, badge: "", value: 0, ...extra, act };
  }

  private label(text: string): PopItem {
    return { kind: "label", icon: "", label: text, desc: "", checked: false, enabled: false, badge: "", value: 0 };
  }

  private separator(): PopItem {
    return { kind: "separator", icon: "", label: "", desc: "", checked: false, enabled: false, badge: "", value: 0 };
  }

  private composerPopup(id: string, x: number, y: number): void {
    if (this.win.pop_id === id) {
      this.closePopup();
      return;
    }
    const sel = this.chatSel();
    const kind = this.kind(sel);
    const set = (patch: Partial<Sel>) => this.setSel(patch);
    if (id === "model") {
      this.picker = { rail: sel.account, search: "", more: false, hover: 0 };
      this.win.picker_search = "";
      this.refreshPicker();
      this.win.pop_x = x;
      this.win.pop_y = y;
      this.win.pop_id = "model";
    } else if (id === "effort") {
      const def = providers.defaultEffort(kind);
      const cur = sel.effort === "" ? def : sel.effort;
      const rows: (PopItem & { act?: () => void })[] = [{ ...this.label("Reasoning"), kind: "header" }];
      for (const [k, label, detail] of providers.efforts(kind)) rows.push({ ...this.item(label, () => set({ effort: k }), { desc: detail, checked: k === cur, badge: k === def ? "Default" : "" }), kind: "choice" });
      if (providers.hasFast(kind)) {
        const fast = this.data.store.get("fast_mode") === "1";
        rows.push({ ...this.separator(), kind: "gap" }, { ...this.separator(), kind: "rule" }, { ...this.separator(), kind: "gap" }, { ...this.label("Fast Mode"), kind: "header" });
        for (const [on, label] of [[true, "On"], [false, "Off"]] as const) {
          rows.push({ ...this.item(label, () => this.data.store.set("fast_mode", on ? "1" : "0"), { checked: fast === on }), kind: "choice" });
        }
      }
      this.popup(id, x, y, rows, 300, true);
    } else if (id === "access") {
      this.popup(
        id,
        x,
        y,
        [{ ...this.label("Access"), kind: "caption" }, ...providers.access(kind).map(([k, label, detail]) => this.item(label, () => set({ access: k }), { desc: detail, checked: k === sel.access, icon: k === "full" ? ICONS.LOCK_OPEN : k === "plan" ? ICONS.EYE : ICONS.LOCK }))],
        320,
        true,
      );
    } else if (id === "device") {
      this.runOnMenu(kind, x, y);
    } else if (id === "ws-bar") {
      this.workspaceChip(x, y);
    } else if (id === "branch-bar") {
      this.branchChip(x, y);
    } else if (id === "pr-bar") {
      const c = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
      const p = c ? (c.home !== "" ? chatpr.prFrom(this.shellMesh.remote(c.id)?.pr) : this.prs.of(c)) : null;
      if (p) this.openExternal(p.url);
    }
  }

  /** A lead switches to any provider (a started one continues in a fresh session with the conversation so far) unless
   *  it started on another device, which only Claude runs on; a started subagent stays on its provider. */
  private lockedKind(): Kind | null {
    const c = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    if (!c) return null;
    return providers.lockedKind(c, (id) => this.account(id)?.kind ?? kindOfAccount(id)) ?? null;
  }

  private logoOf(kind: Kind): Pixels {
    const key = `${kind}:${this.dark}`;
    const hit = this.logos.get(key);
    if (hit) return hit;
    void providerLogo(kind, token("fg", this.dark)).then((p) => {
      this.logos.set(key, p);
      if (this.win.pop_id === "model") this.refreshPicker();
      this.split.refreshHeads();
    });
    return { width: 1, height: 1, data: new Uint8ClampedArray(4) };
  }

  /** The mesh's accounts, each sign-in once (meshaccounts.ts), read at most every 2 s; none without a hub. */
  private shared(): SharedAccount[] {
    const now = Date.now();
    if (now - this.sharedAt > 2000) {
      this.sharedList = this.hub.sharedAccounts?.() ?? [];
      this.sharedAt = now;
    }
    return this.sharedList;
  }

  /** A started chat switched to another PC's account: it moves there (or to this PC, for a copy picking one of this
   *  PC's) and goes on with it; what happens shows as a toast and in the chat. */
  private switchShared(c: Chat, account: string, model: string): void {
    if (this.syncRefused(c.id)) return;
    const label = this.shared().find((x) => x.id === account)?.label ?? account;
    const id = c.id;
    if (this.meshChat.patch(c, { account, model })) {
      this.toast(`Switching to ${label}…`);
      return;
    }
    const call = this.hub.call;
    if (!call) return;
    void call("PATCH", `v1/chats/${id}`, undefined, { account, model }).then(
      (r) => {
        const b = typeof r.body === "object" && r.body !== null ? (r.body as { to?: unknown; error?: unknown }) : {};
        if (r.status === 202) this.toast(`Moving to ${typeof b.to === "string" ? b.to : "that PC"}: it goes on there with ${label}`);
        else if (r.status >= 300) this.toast(typeof b.error === "string" ? b.error : `Couldn't switch to ${label}`);
        this.refreshAll();
      },
      (e: unknown) => this.toast(`Couldn't switch to ${label}: ${e instanceof Error ? e.message : String(e)}`),
    );
  }

  /** One of this PC's accounts' badge: its owner's while the mesh has other PCs (meshaccounts.ts), else its own. */
  private badgeOf(id: string, acc: Account | undefined): string {
    return this.shared().find((x) => x.pc === "" && x.account === id)?.badge ?? acc?.badge ?? "";
  }

  /** The picker's accounts: this PC's (a second profile of the same sign-in left out), then the other PCs' (as accounts
   *  whose id is meshaccounts.ts' key), each with its owner's badge. */
  private pickerAccounts(): { on: Account[]; mesh: Map<string, SharedAccount> } {
    // Accounts turned off in Settings › Providers aren't offered.
    const own = this.data.accounts.filter((a) => a.off !== true);
    const shared = this.shared();
    const mesh = new Map<string, SharedAccount>();
    if (shared.length === 0) return { on: own, mesh };
    const on: Account[] = [];
    for (const a of own) {
      const s = shared.find((x) => x.pc === "" && x.account === a.id);
      if (s === undefined && providers.usable(a)) continue;
      if (s) mesh.set(a.id, s);
      on.push(s ? { ...a, badge: s.badge } : a);
    }
    for (const s of shared) {
      if (s.pc === "") continue;
      const kind = providers.kindOf(kindLabel(s.kind));
      if (kind === undefined) continue;
      mesh.set(s.id, s);
      on.push({ id: s.id, kind, name: s.person === "" ? kindLabel(s.kind) : s.person, email: "", badge: s.badge, plan: "", configDir: null, bin: "mesh", loggedIn: true, usage: [] });
    }
    return { on, mesh };
  }

  private refreshPicker(): void {
    const sel = this.chatSel();
    const locked = this.lockedKind();
    const { on, mesh } = this.pickerAccounts();
    const pinNow = this.pinMenu();
    this.pinActs = pinNow.acts;
    sync(this.pinRowsModel, pinNow.rows, (a, b) => JSON.stringify(a) === JSON.stringify(b));
    const accounts = on.filter(providers.installed);
    // Another PC's account: a new chat starts there; a started lead moves there (Move to PC) and goes on with it.
    const open = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    const notHere = (s: SharedAccount): string => {
      if (s.why !== "") return s.why;
      if (!open) return "";
      if (open.role === "sub") return "A sub-agent moves with its lead: switch the lead";
      if (open.device !== "") return "It runs on a device: bring it to this PC first";
      return this.hub.call === undefined && !this.meshChat.foreign(open) ? "This Hub can't move chats" : "";
    };
    const ok = (a: Account) => {
      const s = isSharedId(a.id) ? mesh.get(a.id) : undefined;
      return s === undefined ? !isSharedId(a.id) : notHere(s) === "";
    };
    const tipOf = (a: Account) => {
      const s = mesh.get(a.id);
      if (!s) return railTip(a);
      const no = isSharedId(a.id) ? notHere(s) : "";
      const why = no !== "" ? no : isSharedId(a.id) && open?.started === true && open.home !== s.pc ? `Picked, this chat moves to ${s.pcName} and goes on there` : "";
      return railTip(a, { title: s.label, owner: sharedTip(s), why });
    };
    sync(
      this.railItems,
      accounts.map((a) => {
        // Its owner's photo in place of the initials, once loaded (meshaccounts.ts `photo`).
        const photo = this.photoPixels(mesh.get(a.id)?.photo ?? "");
        return { id: a.id, logo: this.logoOf(a.kind), badge: a.badge, photo: photo ?? noPixels, has_photo: photo !== null, active: this.picker.rail === a.id, dim: a.loggedIn === false || (locked !== null && locked !== a.kind) || !ok(a), tip: pinNow.account === a.id ? `${tipOf(a)} · pinned` : tipOf(a), pinned: pinNow.account === a.id };
      }),
      (a, b) => a.logo === b.logo && a.photo === b.photo && JSON.stringify({ ...a, logo: 0, photo: 0 }) === JSON.stringify({ ...b, logo: 0, photo: 0 }),
    );
    // The rail scrolls the picked account into view (at open, and as Tab moves it).
    this.railIds = accounts.map((a) => a.id);
    this.win.picker_rail_reveal = this.picker.rail === null ? -1 : this.railIds.indexOf(this.picker.rail);
    const look: PickerLook = {
      label: (a) => workspaceLine(mesh.get(a.id)) ?? mesh.get(a.id)?.label ?? providers.short(a),
      models: (a) => {
        const m = mesh.get(a.id)?.models ?? [];
        return m.length > 0 && isSharedId(a.id) ? m.map(([id, label]) => ({ id, label, more: false })) : providers.staticModels(a.kind);
      },
      ok,
    };
    this.favorites.migrate(this.shared());
    const { rows, more } = pickerRows(this.picker, on, this.favorites.list, locked, look);
    this.pickerRowsNow = rows;
    sync(
      this.modelRows,
      rows.map((r) => ({ label: r.label, sub: r.sub, logo: this.logoOf(r.kind), enabled: r.enabled, current: r.account === sel.account && r.model === sel.model, favorite: this.favorites.has(r.account, r.model) })),
      (a, b) => a.logo === b.logo && JSON.stringify({ ...a, logo: 0 }) === JSON.stringify({ ...b, logo: 0 }),
    );
    const w = this.win;
    w.picker_favorites = this.picker.rail === null;
    w.picker_hover = this.picker.hover;
    w.picker_more_label = more?.[0] ?? "";
    w.picker_more_count = more?.[1] ?? 0;
    w.picker_in_more = this.picker.more;
    w.picker_empty = emptyText(this.picker);
  }

  private pickModel(i: number): void {
    const r = this.pickerRowsNow[i];
    if (!r?.enabled) return;
    const open = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    // Another PC's account in a chat: the chat's home PC moves it there (phone.ts PATCH), where it goes on with it.
    if (open && isSharedId(r.account)) {
      this.closePopup();
      this.switchShared(open, r.account, r.model);
      return;
    }
    const sel = this.chatSel();
    const kind = this.account(r.account)?.kind ?? kindOfAccount(r.account);
    this.setSel({ account: r.account, model: r.model, effort: kind === this.kind(sel) ? sel.effort : providers.defaultEffort(kind) });
    this.closePopup();
    this.win.focus_composer();
  }

  private pickerKey(e: KeyEvent): boolean {
    const n = Math.max(this.pickerRowsNow.length, 1);
    const k = pressOf(e.text, e.modifiers);
    // Tab and Shift+Tab step through the rail: the favourites, then each account.
    if ((k.key === "Tab" || e.text === "\u{19}") && !k.ctrl && !k.alt) {
      const rail = railStep(this.railIds, this.picker.rail, k.shift || e.text === "\u{19}" ? -1 : 1);
      this.picker = { ...this.picker, rail, more: false, hover: 0 };
      this.refreshPicker();
      return true;
    }
    if (k.ctrl && /^[1-9]$/.test(k.key)) {
      this.pickModel(Number(k.key) - 1);
      return true;
    }
    if (k.key === "ArrowDown" || k.key === "ArrowUp") {
      this.picker.hover = (this.picker.hover + (k.key === "ArrowDown" ? 1 : n - 1)) % n;
      this.win.picker_hover = this.picker.hover;
      return true;
    }
    if (k.key === "Enter") {
      this.picker.hover = this.win.picker_hover;
      if (this.pickerRowsNow[this.picker.hover]?.enabled) this.pickModel(this.picker.hover);
      else if (this.picker.search.trim() !== "") {
        this.setSel({ account: this.picker.rail ?? this.chatSel().account, model: this.picker.search.trim() });
        this.closePopup();
      }
      return true;
    }
    if (k.key === "Escape") {
      this.closePopup();
      this.win.focus_composer();
      return true;
    }
    return false;
  }

  /** The chat (null: the draft) the composer's device menu is for, and the device it's on. */
  private deviceOf(): [number | null, string] {
    const c = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    return c ? [c.id, c.device] : [null, this.draftTarget() ?? this.sel.device];
  }

  /** Where project `repo`'s folder is when it isn't on this PC (null: it's here). */
  private placeOf(repo: number): Place | null {
    return this.hub.projectPlace?.(repo) ?? null;
  }

  /** The draft's project's place, when the draft starts a chat of its own in it (not its main chat). */
  private draftPlace(): Place | null {
    if (this.view !== "draft" || this.draftRepo === null) return null;
    if (this.draftMain && this.data.mainChat(this.draftRepo) !== null) return null;
    return this.placeOf(this.draftRepo);
  }

  /**
   * The PC a new chat starts on when the draft's project folder isn't here: the PC that holds it,
   * while it's on, unless This PC or another device was picked for the project. The default device
   * (the last one picked anywhere, or Auto) doesn't count: the folder isn't on it, so the chat would
   * only fail with "isn't on this PC".
   */
  /** A draft in a project whose folder's PC is off: where it starts instead (failover.ts), null when that isn't so. */
  private draftFailover(): { to: string | null; line: string; off: string } | null {
    if (this.view === "chat" || this.draftRepo === null || this.draftHere.has(this.draftRepo)) return null;
    if (this.sel.device !== "" && this.draftPicked.get(this.draftRepo) === this.sel.device) return null;
    return this.hub.failover?.draft(this.draftRepo) ?? null;
  }

  private draftTarget(): string | null {
    const p = this.draftPlace();
    const repo = this.draftRepo ?? -1;
    const fo = p !== null && !p.online ? this.draftFailover() : null;
    if (fo !== null) return fo.to === "" ? null : fo.to;
    if (p === null || p.pc === "" || !p.online || this.draftHere.has(repo)) return null;
    if (this.sel.device !== "" && this.draftPicked.get(repo) === this.sel.device) return null;
    return p.pc;
  }

  /**
   * Run anywhere: where a copy runs, as its Runs on chip says it. `free`: a chat of the account's workspaces, which comes
   * to the PC it's typed on (else it runs at its PC). `id` "" is this PC; `running`: it runs at `id` now.
   */
  private copyRunsOn(c: Chat): { id: string; label: string; running: boolean; free: boolean } {
    const fo = this.hub.failover;
    const why = fo?.whyNotHere ? fo.whyNotHere(c) : "not known";
    const running = why === "it runs there now";
    const free = why === null || running || why === "picked to run there";
    if (!free) return { id: c.home, label: this.meshChat.homeName(c), running: false, free };
    if (running) return { id: c.home, label: this.meshChat.homeName(c), running, free };
    const pick = fo?.picked?.(c) ?? null;
    if (pick !== null && pick !== c.home) {
      const p = fo?.pcs?.().find((x) => x.id === pick);
      if (p) return { id: p.id, label: p.name, running: false, free };
    } else if (pick === c.home) return { id: c.home, label: this.meshChat.homeName(c), running: false, free };
    return { id: "", label: "This PC", running: false, free };
  }

  private deviceLabel(kind: string, of?: Chat): string {
    const [chat, current] = of ? [of.id, of.device] : this.deviceOf();
    // Another PC's chat: its device is that PC's ("" is that PC itself, not this one).
    const open = chat === null ? undefined : this.data.chat(chat);
    const placed = open === undefined ? null : (this.hub.auto?.label(open) ?? null);
    if (placed !== null) return placed;
    if (this.meshChat.foreign(open)) return this.copyRunsOn(open).label;
    if (current === "") return "This PC";
    if (current === AUTO_DEVICE) {
      // Where it would go now; decided at the first message.
      const best = this.hub.auto?.pick(kind) ?? null;
      return best === null ? "Auto" : `Auto \u{2192} ${best.id === "" ? "This PC" : best.name}`;
    }
    return this.hub.runOnRows(chat, current, kind).find((r) => r.id === current)?.name ?? "Missing device";
  }

  /** remoteui.rs `device_menu`: where the chat runs; a started chat moves where it's picked, its sessions with it. */
  private runOnMenu(kind: string, x: number, y: number): void {
    const [chat, current] = this.deviceOf();
    if (this.syncRefused(chat)) return;
    const open = chat === null ? undefined : this.data.chat(chat);
    if (this.meshChat.foreign(open) && this.hub.failover?.whyNotHere !== undefined && this.copyRunsOn(open).free) {
      // Run anywhere: the PC it's typed on runs it, unless another is picked; it stays where it runs while it runs.
      const fo = this.hub.failover;
      const at = this.copyRunsOn(open);
      const pickPc = (id: string) => () => {
        fo.pick?.(open, id);
        this.refreshComposer();
      };
      const rows: PopRow[] = [{ ...this.label("Runs on"), kind: "caption" }];
      rows.push(this.item("This PC", pickPc(""), { icon: ICONS.MONITOR, desc: "Runs here, with its session and work", checked: at.id === "" }));
      for (const p of fo.pcs?.() ?? []) rows.push(this.item(p.name, pickPc(p.id), { icon: ICONS.MONITOR, desc: at.running && at.id === p.id ? "Runs there now: messages go to that run" : "Runs there, with its session and work", checked: at.id === p.id }));
      this.popup("device", x, y, rows, 300, true);
      return;
    }
    if (this.meshChat.foreign(open)) {
      // Another person's chat (or a sub-agent, a device's chat) runs at its PC: that PC is the place, not this one's list.
      const auto = this.hub.auto?.label(open) ?? null;
      // Auto's chat: its PC by the name the composer's "Auto → <PC>" gives it.
      const home = auto !== null && open !== undefined ? (this.hub.auto?.name?.(open.home) ?? this.meshChat.homeName(open)) : this.meshChat.homeName(open);
      this.popup("device", x, y, [{ ...this.label("Runs on"), kind: "caption" }, this.item(home, () => {}, { icon: ICONS.MONITOR, desc: auto !== null ? "Auto put it there (most free memory): it runs there" : "It runs there", checked: true })], 300, true);
      return;
    }
    const started = chat !== null && this.data.chat(chat)?.started === true;
    const pick = (id: string) => () => {
      if (id === current) return;
      const place = chat === null ? this.draftPlace() : null;
      if (started && chat !== null && id === AUTO_DEVICE) {
        // Auto: the PC with the most free memory now; the chat moves there as a pick of that PC moves it.
        const moving = this.hub.auto?.relocate?.(chat, kind) ?? Promise.reject(new Error("this Hub can't do that"));
        void moving.then(
          (r) => {
            this.toast(r.moved ? `Moving to ${r.name}…` : `Already on ${r.name}, the PC with the most free memory`);
            this.refreshComposer();
          },
          (e: unknown) => this.toast(`Couldn't move this chat: ${e instanceof Error ? e.message : String(e)}`),
        );
      } else if (started && chat !== null) {
        void this.hub.relocate(chat, id).then(
          (name) => this.toast(`Moving to ${name}…`),
          (e: unknown) => this.toast(`Couldn't move this chat: ${e instanceof Error ? e.message : String(e)}`),
        );
      } else if (place !== null && this.draftRepo !== null && (id === "" || id === place.pc)) {
        // The project's own PC, or This PC instead of it: for this project's drafts, not the default device.
        if (id === "") this.draftHere.add(this.draftRepo);
        else this.draftHere.delete(this.draftRepo);
        this.draftPicked.delete(this.draftRepo);
        if (this.sel.device !== "") this.setSel({ device: "" });
        this.refreshComposer();
      } else {
        // Another device for a project whose folder is on another PC: picked for it, so it beats that PC.
        if (place !== null && this.draftRepo !== null) this.draftPicked.set(this.draftRepo, id);
        this.setSel({ device: id });
      }
    };
    const runRows = this.hub.runOnRows(chat, current, kind);
    const rows = runRows.map((r) => this.item(r.name, pick(r.id), { icon: r.id === "" ? ICONS.HOUSE : r.glyph, desc: r.desc, checked: r.current, enabled: r.enabled }));
    const items: (PopItem & { act?: () => void })[] = [{ ...this.label("Runs on"), kind: "caption" }, ...rows];
    if (runRows.filter((r) => r.id !== AUTO_DEVICE).length === 1) items.push(this.label("No other PCs yet: pair one in Settings › Workspace, or add one by SSH."));
    items.push(this.separator(), this.item("Manage devices…", () => void this.pages.openSettings("account"), { icon: ICONS.SETTINGS }));
    this.popup("device", x, y, items, 300, true);
  }

  /** An agent card's account menu: every account that's on, signed in and installed; a pick moves the agent there with
   *  its conversation (Engine.switchAccount), now or when its running turn ends. */
  private agentAccountMenu(id: number, x: number, y: number): void {
    const c = this.data.chat(id);
    if (!c) return;
    if (this.syncRefused(id)) return;
    if (c.home !== "") {
      this.toast("This agent runs on another PC: switch its account there");
      return;
    }
    const wanted = this.engine.wantAccount.get(id)?.to;
    const pick = (to: string) => () => {
      this.closePopup();
      try {
        this.toast(this.engine.switchAccount(id, to, { why: "switched by hand", byUser: true }));
      } catch (e) {
        this.toast(`Couldn't switch ${c.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
      this.refreshTeam();
    };
    const items: (PopItem & { act?: () => void })[] = [{ ...this.label(`${c.name}'s account`), kind: "caption" }];
    for (const a of this.data.accounts) {
      if (a.bin === null || a.off === true || a.loggedIn === false) continue;
      const block = this.engine.limits.blocked(a.id);
      const desc = a.id === wanted ? "Moves here when this turn ends" : block?.kind === limits.BILLING ? "No usable subscription" : block ? `At its ${block.cap !== null ? "cap" : "limit"} · resets ${limits.when(block.until)}` : a.kind !== (this.account(c.account)?.kind ?? a.kind) ? "New session, conversation kept" : "";
      items.push(this.item(providers.short(a), pick(a.id), { desc, checked: a.id === c.account }));
    }
    this.popup("agent-account", x, y, items, 280);
  }

  private setSel(patch: Partial<Sel>): void {
    if (this.view === "chat") {
      const c = this.data.chat(this.chatId);
      if (!c) return;
      if (this.syncRefused(c.id)) {
        this.refreshComposer();
        return;
      }
      if (this.meshChat.foreign(c) && patch.device === undefined) {
        const n = { account: c.account, model: c.model, effort: c.effort, access: c.access, ...patch };
        this.meshChat.patch(c, { account: n.account, model: n.model, effort: n.effort, access: n.access });
        return;
      }
      // A started subagent moves with its session, and goes on if it waited at a limit (as the Agents panel's menu).
      if (c.role === "sub" && c.started && patch.account !== undefined && patch.account !== c.account) {
        try {
          this.toast(this.engine.switchAccount(c.id, patch.account, { model: patch.model, effort: patch.effort, why: "switched by hand", byUser: true }));
        } catch (e) {
          this.toast(`Couldn't switch ${c.name}: ${e instanceof Error ? e.message : String(e)}`);
        }
        this.refreshComposer();
        return;
      }
      // A pick by hand moves a pin that governs the chat to it (pins.ts): the pick sticks.
      const repinned = patch.account !== undefined && patch.account !== c.account && this.engine.pickedByHand(c.id, patch.account);
      if (patch.account !== undefined) c.account = patch.account;
      if (patch.model !== undefined) c.model = patch.model;
      if (patch.effort !== undefined) c.effort = patch.effort;
      if (patch.access !== undefined) c.access = parseAccess(patch.access);
      if (patch.device !== undefined) c.device = patch.device;
      this.data.saveChat(c);
      // What waited for a pinned account that couldn't run goes out on the one picked.
      if (repinned) this.engine.pinChanged(c.id);
    } else {
      if (patch.account !== undefined) this.draftAccountPick = { repo: this.draftRepo };
      this.sel = { ...this.sel, ...patch };
      const s = this.sel;
      for (const [k, v] of [
        ["default_account", s.account],
        ["default_model", s.model],
        ["default_effort", s.effort],
        ["default_access", s.access],
        ["default_device", s.device],
      ] as const) {
        // Another PC's account is this draft's pick alone: the saved defaults (synced to every PC) stay this PC's own.
        if (isSharedId(s.account) && (k === "default_account" || k === "default_model" || k === "default_effort")) continue;
        this.data.store.set(k, v);
      }
    }
    this.refreshComposer();
  }

  /** The new chat's project popover, under the project's name (logic/projectpop.ts): search, the projects, Add project. */
  private projectPicker(x: number, y: number): void {
    if (this.win.pop_id === "project") return this.closePopup();
    this.closeSub();
    this.projPop = { rows: [], search: "" };
    this.win.proj_search = "";
    this.refreshProjPop(true);
    this.win.pop_x = x;
    this.win.pop_y = y;
    this.win.pop_id = "project";
  }

  /** `reset`: the highlight goes back to the current project (or the first match). */
  private refreshProjPop(reset: boolean): void {
    const rows = popRows(this.data.repos.map((r) => ({ id: r.id, name: r.name })), this.projPop.search);
    this.projPop.rows = rows;
    // As the sidebar's project rows: the PC that holds its folder, or for two of one name its folder.
    const clash = clashingNames(this.data.repos);
    const hint = (id: number | null): string => {
      const repo = id === null ? undefined : this.data.repo(id);
      return repo && id !== null ? placeHint(this.placeOf(id), tilde(repo.local ?? repo.path, homedir()), clash.has(repo.name)) : "";
    };
    sync(
      this.projRows,
      rows.map((r) => {
        const logo = r.kind === "project" && r.id !== null ? this.avatar(r.id) : null;
        const current = r.kind === "project" ? r.id === this.draftRepo : r.kind === "none" && this.draftRepo === null;
        return { kind: r.kind, label: r.label, hint: r.kind === "project" ? hint(r.id) : "", initials: initials(r.label), tint: tint(r.label), logo: logo ?? noPixels, has_logo: logo !== null, current };
      }),
    );
    if (reset) this.win.proj_hover = popStart(rows, this.draftRepo, this.projPop.search);
    else this.win.proj_hover = Math.min(this.win.proj_hover, rows.length - 1);
  }

  private projPick(i: number): void {
    const r = this.projPop.rows[i];
    if (!r) return;
    this.closePopup();
    if (r.kind === "add") return void this.addProject();
    this.newDraft(r.kind === "project" ? r.id : null);
  }

  private projKey(e: KeyEvent): boolean {
    const k = pressOf(e.text, e.modifiers);
    const n = this.projPop.rows.length;
    if ((k.key === "ArrowDown" || k.key === "ArrowUp") && !k.ctrl && !k.alt) {
      this.win.proj_hover = popStep(this.win.proj_hover, n, k.key === "ArrowDown");
      return true;
    }
    if (k.key === "Enter") {
      this.projPick(this.win.proj_hover);
      return true;
    }
    if (k.key === "Escape") {
      this.closePopup();
      this.win.focus_composer();
      return true;
    }
    return false;
  }

  private chatMenu(id: number, x: number, y: number): void {
    const c = this.data.chat(id);
    if (!c) return;
    // Syncing: every change here waits, greyed out with why.
    const sync = this.syncWhy(id);
    const native = (label: string, act: () => void, extra: Partial<PopItem> = {}) => ({ ...this.item(label, act, sync === null ? extra : { ...extra, enabled: false, badge: "", desc: `Syncing… ${sync}` }), kind: "native" as const });
    const items: PopRow[] = [native("Rename", () => this.renameDialog(id)), native(c.settled ? "Unsettle" : "Settle", () => this.setSettled(id, !c.settled))];
    if (c.role === "lead" && c.repoId !== null && this.data.repo(c.repoId)) {
      items.push(native("Make main chat", () => this.makeMain(id), { desc: "The project's row opens this chat, and what you write on the project's page goes here" }));
    }
    if (c.role !== "sub") {
      let why = "";
      // A copy whose PC is off becomes this PC's when it's moved (MeshChat.takeOver).
      if (!this.meshChat.offCopy(c)) {
        try {
          this.engine.movable(id);
        } catch (e) {
          why = e instanceof Error ? e.message : String(e);
        }
      }
      items.push(why === "" ? { ...native("Move to project…", () => {}, { badge: "submenu" }), sub: () => this.moveMenu(id) } : native("Move to project…", () => {}, { enabled: false, desc: why }));
      // movepc.rs `move_pc_menu`: greyed out with why when the chat can't go to any PC.
      const mv = this.hub.moveTargets(id);
      const off = mv.targets.length === 0 ? (mv.why ?? "No other PCs: pair one in Settings › Workspace") : mv.why;
      items.push(off === null ? { ...native("Move to PC…", () => {}, { badge: "submenu" }), sub: () => this.movePcMenu(id) } : native("Move to PC…", () => {}, { enabled: false, desc: off }));
      const ws = this.hub.moves?.chatMenu(id) ?? null;
      if (ws !== null) items.push(ws.why === null ? { ...native("Move to workspace…", () => {}, { badge: "submenu" }), sub: () => this.wsMoveMenu("chat", id) } : native("Move to workspace…", () => {}, { enabled: false, desc: ws.why }));
      const sh = this.hub.moves?.chatShares(id) ?? null;
      if (sh !== null) items.push(sh.why === null ? { ...native(SHARE_LABEL, () => {}, { badge: "submenu", desc: sh.line }), sub: () => this.wsShareMenu("chat", id) } : native(SHARE_LABEL, () => {}, { enabled: false, desc: sh.why }));
    }
    // Account pins (pins.ts): this chat's own; a copy's goes to its home PC.
    const pinned = this.engine.pinOf(id);
    if (!c.retired) items.push({ ...native(PIN_LABEL, () => {}, { badge: "submenu", desc: pinned === null ? "Hub may switch its account at a limit" : `Pinned to ${this.pinName(pinned)}` }), sub: () => this.chatPinMenu(id) });
    // Its chat link (harbor://chat/<gid>?pc=<PC>): pasted in a chat it reads as the chat's title; another app or a
    // browser on the phone opens the chat with it. Not a change: offered while syncing too.
    items.push({ ...this.item("Copy link", () => void this.media?.clipboard.copyTextNoticed(this.engine.chatLink(c))), kind: "native" as const });
    items.push(native("Delete", () => this.deleteDialog(id)));
    if (sync !== null) {
      for (const it of items) delete (it as { sub?: unknown }).sub;
      items.unshift({ ...this.item("Syncing… changes wait", () => {}, { enabled: false }), kind: "native" as const });
    }
    this.popup("chat", x, y, items, 240, false, true);
  }

  /** team.rs `make_main`: the chat becomes its project's main chat (back from Settled or snooze). */
  private makeMain(id: number): void {
    const c = this.data.chat(id);
    if (!c || c.repoId === null) return;
    if (this.syncRefused(id)) return;
    if (c.settled) {
      c.settled = false;
      this.data.saveChat(c);
    }
    this.data.setSnooze(`c${id}`, null, () => {});
    this.data.store.setMainChat(c.repoId, id);
    this.refreshAll();
  }

  /** The PCs of the mesh the chat can move to; one that can't take it says why. */
  private movePcMenu(id: number): SubMenu {
    const go = (pc: string) => () =>
      void (this.syncRefused(id) ? Promise.resolve("") : this.hub.movePc(id, pc)).then(
        (n) => n !== "" && this.toast(`Moving to ${n}…`),
        (e: unknown) => this.toast(`Couldn't move this chat: ${e instanceof Error ? e.message : String(e)}`),
      );
    const items = this.hub.moveTargets(id).targets.map((t) => this.item(t.name, go(t.id), { icon: ICONS.MONITOR, desc: t.why ?? "Goes on there", enabled: t.why === null }));
    return { items, width: 240 };
  }

  /** Move to workspace…: the account's workspaces, the one it's in ticked, then back to its PC's. */
  private wsMoveMenu(kind: "chat" | "project", id: number): SubMenu | null {
    const m = this.hub.moves;
    const menu = m ? (kind === "chat" ? m.chatMenu(id) : m.projectMenu(id)) : null;
    if (!m || menu === null || menu.why !== null) return null;
    const go = (ws: string) => () =>
      void ((kind === "chat" ? this.syncRefused(id) : this.projectSyncRefused(id)) ? null : kind === "chat" ? m.moveChat(id, ws) : m.moveProject(id, ws))?.then(
        (r) => {
          const b = (r.body ?? {}) as { notice?: unknown; error?: unknown };
          this.toast(r.status < 300 ? String(b.notice ?? "Moved") : `Couldn't move it: ${String(b.error ?? r.status)}`);
          this.data.reload();
          this.refreshAll();
        },
        (e: unknown) => this.toast(`Couldn't move it: ${e instanceof Error ? e.message : String(e)}`),
      );
    const items: (PopItem & { act?: () => void })[] = [{ ...this.label("Move to workspace"), kind: "caption" }];
    for (const it of menu.items) {
      if (it.back) items.push(this.separator());
      items.push(this.item(it.label, it.on ? () => {} : go(it.id), { icon: it.back ? ICONS.HOUSE : ICONS.USERS, desc: it.hint, checked: it.on }));
    }
    return { items, width: 260, spacing: 0 };
  }

  /**
   * Share with workspace…: the account's workspaces as a checklist, the owner shown (not a toggle),
   * the project's shares ticked and locked, the rest ticked when shared; a pick ticks or unticks.
   */
  private wsShareMenu(kind: "chat" | "project", id: number): SubMenu | null {
    const m = this.hub.moves;
    const menu = m ? (kind === "chat" ? m.chatShares(id) : m.projectShares(id)) : null;
    if (!m || menu === null || menu.why !== null) return null;
    const go = (ws: string, on: boolean) => () =>
      void ((kind === "chat" ? this.syncRefused(id) : this.projectSyncRefused(id)) ? null : kind === "chat" ? m.shareChat(id, ws, on) : m.shareProject(id, ws, on))?.then(
        (r) => {
          const b = (r.body ?? {}) as { notice?: unknown; error?: unknown };
          this.toast(r.status < 300 ? String(b.notice ?? "Shared") : `Couldn't share it: ${String(b.error ?? r.status)}`);
          this.data.reload();
          this.refreshAll();
        },
        (e: unknown) => this.toast(`Couldn't share it: ${e instanceof Error ? e.message : String(e)}`),
      );
    const items: PopRow[] = [{ ...this.label("Share with workspace"), kind: "caption" }, { ...this.label(menu.line), kind: "caption" }];
    for (const it of menu.items) {
      const fixed = it.owner || it.locked;
      items.push(this.item(it.label, fixed ? () => {} : go(it.id, !it.on), { icon: it.owner ? ICONS.HOUSE : ICONS.USERS, desc: it.hint, checked: it.on, enabled: !fixed }));
    }
    items.push({ ...this.label(SHARE_NOTE), kind: "caption" });
    return { items, width: 300 };
  }

  /** sidebar.rs `move_menu`: the chat and its sub-agents to another project, or none. */
  private moveMenu(id: number): SubMenu | null {
    const c = this.data.chat(id);
    if (!c) return null;
    const move = (repo: number | null) => () => {
      if (this.syncRefused(id)) return;
      if (!this.meshChat.takeOver(this.data.chat(id), "move the chat")) return;
      try {
        this.engine.moveChat(id, repo);
      } catch (e) {
        this.dialog("Couldn't move this chat", e instanceof Error ? e.message : String(e), "OK", false, null, () => {});
      }
      this.data.reload();
      this.refreshAll();
    };
    const items: (PopItem & { act?: () => void })[] = [this.item("No project", move(null), { icon: ICONS.MESSAGE, desc: "Home folder", checked: c.repoId === null })];
    if (this.data.repos.length > 0) items.push(this.separator());
    for (const r of this.data.repos) items.push(this.item(r.name, move(r.id), { icon: ICONS.FOLDER, desc: tilde(r.local ?? r.path, homedir()), checked: c.repoId === r.id }));
    return { items, width: 280 };
  }

  private projectTerminal(id: number): void {
    const r = this.data.repo(id);
    if (!r) return;
    const dir = r.local ?? r.path;
    this.surfaces.openTerminal(basename(dir), dir);
  }

  /** sidebar.rs's project row menu, egui's own context menu (logic/projectmenu.ts: the phone's sheet lists the same). */
  private projectMenu(id: number, x: number, y: number): void {
    const native = (label: string, act: () => void, extra: Partial<PopItem> = {}) => ({ ...this.item(label, act, extra), kind: "native" as const });
    const stored = this.data.repo(id)?.remote ?? "";
    const remote = this.gitStatus.get(id)?.remote ?? (stored === "" ? null : git.webUrl(stored));
    const main = this.data.mainChat(id);
    const custom = this.media !== null && existsSync(this.media.favicon.customPath(id));
    const settled = this.data.store.settledProjects().has(id);
    const acts: Record<ProjectAct, () => void> = {
      terminal: () => this.projectTerminal(id),
      prs: () => this.pages.openPrs(id),
      issues: () => this.pages.openIssues(id),
      remote: () => remote !== null && this.openExternal(remote),
      rename_project: () => this.renameProjectDialog(id),
      rename_main: () => main !== null && this.renameDialog(main),
      settle_main: () => main !== null && this.setSettled(main, true),
      refresh_icon: () => this.loadIcon(id, true),
      choose_icon: () => void this.pickIcon(id),
      website_icon: () => {
        void import("@harbor/media").then(({ favicon }) => {
          favicon.clearCustom(id);
          this.loadIcon(id, false);
        });
      },
      clean_worktrees: () => void this.cleanWorktrees(id),
      settle_project: () => this.settleProject(id, true),
      unsettle_project: () => this.settleProject(id, false),
      move_workspace: () => {},
      share_workspace: () => {},
      move_pc: () => void this.projectMovePc(id, x, y),
      pin_account: () => {},
      remove: () => this.removeRepoDialog(id),
    };
    const ws = this.hub.moves?.projectMenu(id) ?? null;
    const items: PopRow[] = [];
    // A project whose folder is on another PC says which, over its options.
    const place = this.placeOf(id);
    const r = this.data.repo(id);
    if (place !== null && r) items.push({ ...this.label(placeLine(place, tilde(r.local ?? r.path, homedir()))), kind: "caption" });
    const sh = this.hub.moves?.projectShares(id) ?? null;
    // A project here offers it when it's a git one; one on another PC always (that PC answers).
    const isGit = this.hub.call !== undefined && r !== undefined && (place !== null ? place.pc !== "" : existsSync(join(r.local ?? r.path, ".git")));
    const pinNow = pins.projectPinned(this.engine.pins.project(r), this.data.accounts);
    for (const it of projectMenu({ remote, main: main !== null, customIcon: custom, settled, git: isGit, pin: pinNow === null ? null : this.pinName(pinNow), ...(ws ? { moveWhy: ws.why } : {}), ...(sh ? { shareWhy: sh.why, shareLine: sh.line } : {}), moving: this.hub.projectMoving?.(id) ?? null })) {
      if (it.sep) items.push(this.separator());
      const extra: Partial<PopItem> = {};
      if (it.icon !== "") extra.icon = it.icon;
      if (it.desc !== "") extra.desc = it.desc;
      if (it.off === true) extra.enabled = false;
      if (it.act === "move_workspace" || it.act === "share_workspace" || it.act === "pin_account") extra.badge = it.off === true ? "" : "submenu";
      const sub = it.off === true ? null : it.act === "move_workspace" ? () => this.wsMoveMenu("project", id) : it.act === "share_workspace" ? () => this.wsShareMenu("project", id) : it.act === "pin_account" ? () => this.projectPinMenu(id) : null;
      items.push(sub !== null ? { ...native(it.label, acts[it.act], extra), sub } : native(it.label, acts[it.act], extra));
    }
    this.popup("project-row", x, y, items, 260, false, true);
  }

  /** Clean up merged worktrees (worktreeclean.ts on the PC that holds the project's folder): what it did, in the toast. */
  private async cleanWorktrees(id: number): Promise<void> {
    const call = this.hub.call;
    const r = this.data.repo(id);
    if (!call || !r) return;
    const place = this.placeOf(id);
    const body = place !== null && place.pc !== "" ? { project: r.path, pc: place.pc, act: "clean_worktrees" } : { project: id, act: "clean_worktrees" };
    this.toast("Cleaning up merged worktrees…");
    const res = await call("POST", "v1/projects/do", {}, body).catch((e: unknown) => ({ status: 500, body: { error: e instanceof Error ? e.message : String(e) } }));
    const b = typeof res.body === "object" && res.body !== null ? (res.body as Record<string, unknown>) : {};
    if (res.status < 300) this.toast(typeof b.said === "string" ? b.said : "Done");
    else this.toast(`Couldn't clean up: ${typeof b.error === "string" ? b.error : "it didn't work"}`);
  }

  /** A project's Move to PC… (projectmoverun.ts through `hub.projectMove`): its state if one runs, else the PCs, the confirmation, then the move with its progress in the toast. */
  private async projectMovePc(id: number, x: number, y: number): Promise<void> {
    const call = this.hub.projectMove;
    if (!call) return;
    const name = this.data.repo(id)?.name ?? "Project";
    const ask = async (body: Record<string, unknown>): Promise<Record<string, unknown>> => {
      const r = await call(id, body);
      const b = typeof r.body === "object" && r.body !== null && !Array.isArray(r.body) ? (r.body as Record<string, unknown>) : {};
      if (r.status >= 300) throw new Error(typeof b.error === "string" ? b.error : "it didn't work");
      return b;
    };
    const fail = (e: unknown) => this.dialog(`Couldn't move ${name}`, e instanceof Error ? e.message : String(e), "OK", false, null, () => {});
    try {
      const st = await ask({ step: "status" });
      if (st.state === "running") {
        this.dialog(`Moving ${name} to ${String(st.to_name)}`, `${String(st.stage)}\n\nIt goes on by itself; this menu says how far it is.`, "OK", false, null, () => {});
        return;
      }
      const t = await ask({ step: "targets" });
      const targets = (Array.isArray(t.targets) ? t.targets : []) as { id: string; name: string; why: string | null }[];
      if (targets.length === 0 || (typeof t.why === "string" && t.why !== "")) {
        fail(new Error(typeof t.why === "string" && t.why !== "" ? t.why : "No other PCs: pair one in Settings › Workspace"));
        return;
      }
      const go = (pc: string) => () =>
        void (async () => {
          try {
            this.toast(`Reading ${name}…`);
            const plan = await ask({ step: "plan", to: pc });
            this.dialog(String(plan.title), String(plan.text), String(plan.ok ?? "Move"), false, null, (yes) => {
              if (!yes) return;
              void ask({ step: "start", to: pc }).then(
                (r) => {
                  this.toast(`Moving ${name} to ${String(r.to)}…`);
                  // Asked of the PC the move runs on: the project may leave this PC's list meanwhile.
                  const where = typeof r.ask === "object" && r.ask !== null ? (r.ask as Record<string, unknown>) : {};
                  this.followProjectMove(id, name, (b) => ask({ ...b, ...where }));
                },
                fail,
              );
            });
          } catch (e) {
            fail(e);
          }
        })();
      const items = targets.map((pc) => this.item(pc.name, go(pc.id), { icon: ICONS.MONITOR, desc: pc.why ?? "Goes there with its chats", enabled: pc.why === null }));
      setTimeout(() => this.popup("move-pc", x, y, items, 260), 0);
    } catch (e) {
      fail(e);
    }
  }

  /** The move's progress in the toast while it runs, then its result. */
  private followProjectMove(id: number, name: string, ask: (b: Record<string, unknown>) => Promise<Record<string, unknown>>): void {
    let misses = 0;
    const tick = () =>
      void ask({ step: "status" }).then(
        (st) => {
          misses = 0;
          const to = String(st.to_name ?? "");
          if (st.state === "running") {
            this.toast(`${name} → ${to}: ${String(st.stage)}`);
            setTimeout(tick, 1500);
            return;
          }
          if (st.state === "none") return;
          this.data.reload();
          this.refreshAll();
          this.dialog(projectMoveTitle(String(st.state), name, to), String(st.result ?? ""), "OK", false, null, () => {});
        },
        () => {
          if (++misses < 20) setTimeout(tick, 3000);
        },
      );
    setTimeout(tick, 1000);
  }

  /** The window's icon of project `repo` again (a phone changed it). */
  reloadIcon(repo: number, refresh: boolean): void {
    this.loadIcon(repo, refresh);
  }

  /** sidebar.rs `snooze_menu`: presets, a time typed by hand with its preview, Unsnooze. */
  private snoozeMenu(key: string, x: number, y: number): void {
    const t = now();
    const off = utcOffset();
    const apply = (until: number | null) => this.data.setSnooze(key, until, this.refreshAllBound);
    const items: (PopItem & { act?: () => void })[] = [{ ...this.label("Snooze until"), kind: "caption" }];
    for (const [label, until] of snoozePresets(t, off)) items.push(this.item(label, () => apply(until), { icon: ICONS.CLOCK }));
    items.push(this.separator(), { ...this.item("Custom: 5h, 2d, 18:00", () => {}, { desc: "Snooze until then" }), kind: "input" });
    if (this.data.snoozed().has(key)) items.push(this.separator(), this.item("Unsnooze", () => apply(null), { icon: ICONS.X }));
    const w = this.win;
    w.pop_input = "";
    w.pop_input_note = "";
    w.pop_input_ok = false;
    w.pop_input_edited = (text) => {
      const [until, line] = snoozePreview(text, now(), off);
      w.pop_input_ok = until !== null;
      w.pop_input_note = line;
    };
    w.pop_input_accept = () => {
      const until = parseSnooze(w.pop_input, now(), off);
      if (until === null) return;
      this.closePopup();
      apply(until);
    };
    this.popup("snooze", x, y, items, 220);
  }

  private refreshAllBound = (): void => this.refreshAll();

  /** The sidebar gauge's read-out, on numbers read now. */
  private usageMenu(x: number, y: number): void {
    const rows = usageRows(this.engine.usageReadings(), now());
    this.popup("usage", x, y, rows.map((r) => ({ icon: "", checked: false, enabled: false, ...r })), 300, true);
  }

  private filterMenu(x: number, y: number): void {
    const byActivity = this.data.store.get("order_by_activity") === "1";
    const order = (on: boolean) => () => {
      this.data.store.set("order_by_activity", on ? "1" : "0");
      this.refreshSidebar();
    };
    this.popup("filter", x, y, [{ ...this.label("Order projects"), kind: "caption" }, this.item("Manual", order(false), { icon: ICONS.GRIP, desc: "Drag projects to reorder", checked: !byActivity }), this.item("Last activity", order(true), { icon: ICONS.ACTIVITY, desc: "Most recent first; a drag switches to Manual", checked: byActivity })], 260);
  }


  /** sidebar.rs `ws_filter_menu`: a checklist that stays open, All then the account's workspaces. */
  private wsMenu(x: number, y: number): void {
    const ws = this.workspaces();
    const stored = this.data.store.get("sidebar_workspace") ?? "";
    const shown = picked(stored, ws.all);
    const pick = (ids: string) => () => {
      this.setWsFilter(ids);
      this.wsMenu(x, y);
    };
    const items = [
      { ...this.label("Workspace"), kind: "caption" as const },
      this.item("All", pick(""), { icon: ICONS.LAYERS, desc: "Every chat on this PC", checked: shown.length === 0 }),
      ...ws.all.map((x) => this.item(x.name, pick(toggled(stored, x.id, ws.all)), { icon: ICONS.USERS, desc: x.id === ws.mine ? "This PC's workspace" : "", checked: shown.includes(x.id) })),
    ];
    this.popup("workspace", x, y, items, 260);
  }

  /**
   * A project dropped above or below another: every project's order saved (those a workspace filter hides keep their
   * places). In Last activity order the drag starts Manual from the order on screen, so the project lands where it
   * was dropped and stays there.
   */
  private reorder(dragged: number, target: number, above: boolean): void {
    const d = this.data;
    const byActivity = d.store.get("order_by_activity") === "1";
    reordered(sidebarOrder(d.repos, byActivity, d.chats), dragged, target, above).forEach((id, sort) => d.store.saveRepoMeta({ id, sort }));
    if (byActivity) d.store.set("order_by_activity", "0");
    this.engine.reload();
    this.refreshSidebar();
  }

  private devicesShown(): boolean {
    return (["right", "bottom"] as const).some((d) => this.surfaces.panes[d].open && this.surfaces.showing(d)?.kind === "devices");
  }

  private refreshDevices(): void {
    const { list } = this.hub.devices();
    this.paired = list;
    const others = list.filter((d) => !d.here);
    const online = others.filter((d) => d.online).length;
    const w = this.win;
    w.devices_summary = others.length === 0 ? "Nothing else paired yet" : `${online} of ${others.length} online`;
    const directory = this.hub.account?.directory();
    const mine = this.workspaces().mine;
    sync(
      this.deviceRows,
      list.map((d) => {
        const owner = deviceWorkspace(d, directory?.workspaces ?? [], mine);
        const photo = this.photoPixels(owner.photo);
        return { key: d.key, name: d.name, phone: isPhoneDevice(d), online: d.online, can_send: deviceCanSend(d), here: d.here, workspace: owner.name, photo: photo ?? noPixels, has_photo: photo !== null };
      }),
      (a, b) => a.key === b.key && a.name === b.name && a.phone === b.phone && a.online === b.online && a.can_send === b.can_send && a.here === b.here && a.workspace === b.workspace && a.photo === b.photo && a.has_photo === b.has_photo,
    );
    sync(
      this.transferRows,
      [...this.transfers].reverse().map(transferRow),
      sameJson,
    );
    w.transfers_clearable = this.transfers.some((x) => x.done || x.error !== null);
  }

  /** devices.rs `send_menu_ui`: what goes to a device, and the text box for its clipboard. */
  private deviceMenu(key: string, x: number, y: number): void {
    const d = this.paired.find((p) => p.key === key);
    if (!d) return;
    const pick = (kind: DeviceSendKind, title: string, images: boolean, multiple: boolean) => () =>
      void pickFiles({ title, multiple, ...(images ? { pictures: "all" as const } : {}) }).then((files) => {
        if (files.length > 0) this.sendToDevice(d, kind, null, files);
      });
    const note = sendMenuNote(d);
    const items = [
      { ...this.label(`Send to ${d.name}`), kind: "caption" as const },
      this.item("Text to clipboard", () => this.deviceText(d, x, y), { icon: ICONS.CLIP }),
      this.item("File", pick("file", "Send files", false, true), { icon: ICONS.FILE }),
      this.item("Image", pick("image", "Send images", true, true), { icon: ICONS.IMAGE }),
      this.item("Image to clipboard", pick("clip-image", "Image to clipboard", true, false), { icon: ICONS.FILE_IMAGE }),
      ...(note === null ? [] : [{ ...this.label(note), kind: "caption" as const }]),
    ];
    this.popup("device-send", x, y, items, 240);
  }

  private deviceText(d: PairedDevice, x: number, y: number): void {
    const w = this.win;
    w.pop_input = "";
    w.pop_input_accept = () => {
      const text = w.pop_input;
      if (text === "") return;
      this.closePopup();
      this.sendToDevice(d, "text", text, []);
    };
    this.popup("device-text", x, y, [{ ...this.label(`Text for ${d.name}'s clipboard`), kind: "caption" }, { kind: "textbox", icon: "", label: "Send", desc: "Type or paste text", checked: false, enabled: true, badge: "", value: 0 }], 300);
  }

  private sendToDevice(d: PairedDevice, kind: DeviceSendKind, text: string | null, files: string[]): void {
    void deviceSend(d, kind, text, files, this.transfers, { ...this.hub.deviceEnv, wake: () => this.refreshDevices() });
    this.refreshDevices();
  }

  /** devices.rs `Action::Files`: a PC's files over ssh, in a new tab. */
  private deviceFiles(d: Dock, key: string): void {
    const dev = this.paired.find((p) => p.key === key);
    const host = dev ? this.hub.deviceHost(dev) : null;
    if (!dev || !host) return;
    const home = homedir();
    this.surfaces.openFiles(d, new FileBrowser(dev, host.ssh, null, { home, downloads: () => deviceDownloadsDir(home), wake: () => this.refreshPanes(), ...(dev.here ? { spawn: spawnLocal } : {}) }));
  }

  private filesOf(d: Dock): FileBrowser | null {
    const s = this.surfaces.showing(d);
    return s?.kind === "files" && s.files instanceof FileBrowser ? s.files : null;
  }

  private thumbOf(local: string): Pixels | null {
    const got = this.thumbs.get(local);
    if (got !== undefined) return got || null;
    const media = this.media;
    if (!media) return null;
    this.thumbs.set(local, null);
    media.images
      .decode(local, null, media.images.THUMB_PX)
      .then(({ image }) => {
        this.thumbs.set(local, image);
        this.refreshPanes();
      })
      .catch(() => this.thumbs.set(local, false));
    return null;
  }

  private refreshBrowsed(d: Dock, fb: FileBrowser): void {
    const rows = fb.shown().map((e) => {
      const image = !e.dir && deviceIsImage(e.name);
      const local = image ? fb.preview(fb.join(e.name), e.size, e.mtime) : null;
      const thumb = local === null ? null : this.thumbOf(local);
      return { name: e.name, dir: e.dir, image, meta: e.dir ? "" : deviceHumanSize(e.size), thumb: thumb ?? noPixels, has_thumb: thumb !== null };
    });
    fb.pumpPreviews();
    const transfers = [...fb.transfers].reverse().map(transferRow);
    const data = { path: fb.path, loading: fb.loading, error: fb.error ?? "", can_back: fb.history.length > 0, can_up: fb.path !== "/", hidden: fb.showHidden };
    const w = this.win;
    sync(this.fileRows[d], rows, (a, b) => a.name === b.name && a.dir === b.dir && a.meta === b.meta && a.has_thumb === b.has_thumb);
    sync(this.fileTransfers[d], transfers, sameJson);
    if (d === "right") {
      w.right_files = data;
      w.right_file_clearable = fb.transfers.some((x) => x.done || x.error !== null);
    } else {
      w.bottom_files = data;
      w.bottom_file_clearable = fb.transfers.some((x) => x.done || x.error !== null);
    }
  }

  private filesAct(d: Dock, action: string, i: number): void {
    const fb = this.filesOf(d);
    if (!fb) return;
    const e = fb.shown()[i];
    switch (action) {
      case "back":
        fb.back();
        break;
      case "up": {
        const p = fb.parent();
        if (p !== null) fb.go(p);
        break;
      }
      case "home":
        fb.go("~");
        break;
      case "hidden":
        fb.showHidden = !fb.showHidden;
        break;
      case "refresh":
        fb.list(fb.path);
        break;
      case "upload":
        void pickFiles({ title: "Upload files" }).then((files) => {
          if (files.length > 0) fb.upload(files);
        });
        break;
      case "open":
        if (e) void fb.click(e).then((local) => local !== null && this.openImage(local));
        break;
      case "download":
        if (e) void fb.downloadToDownloads(fb.join(e.name), e.size);
        break;
      case "clear":
        fb.transfers = clearDeviceTransfers(fb.transfers);
        break;
    }
    this.refreshPanes();
  }

  /** surface.rs: a terminal on a paired PC, ssh into it. */
  private deviceTerminal(d: Dock, key: string): void {
    const dev = this.paired.find((p) => p.key === key);
    const host = dev ? this.hub.deviceHost(dev) : null;
    if (dev && host) this.surfaces.openTerminal(dev.name, homedir(), host.shell, d);
  }

  /** Shows the workspaces `ids` in the sidebar ("": all of them), on this device from now on. */
  private setWsFilter(ids: string): void {
    this.data.store.set("sidebar_workspace", ids);
    this.refreshSidebar();
  }

  private dialog(title: string, text: string, ok: string, danger: boolean, input: string | null, act: (ok: boolean, input: string) => void): void {
    const w = this.win;
    w.dialog_title = title;
    w.dialog_text = text;
    w.dialog_ok = ok;
    w.dialog_danger = danger;
    w.dialog_has_input = input !== null;
    w.dialog_stop = false;
    w.dialog_extra = "";
    this.dialogExtra = null;
    w.dialog_input = input ?? "";
    this.dialogAction = act;
    this.renaming = null;
    w.dialog_id = "dialog";
  }

  /** Rename project…: its name in every PC's sidebar (`POST /v1/projects/do` act `rename`, workspacemoves.ts); its folder stays. */
  private renameProjectDialog(id: number): void {
    const r = this.data.repo(id);
    if (!r) return;
    this.dialog(RENAME_PROJECT.title, "Its name in the sidebar, on every PC. Its folder keeps its own.", RENAME_PROJECT.ok, false, r.name, (ok, input) => {
      const name = input.trim();
      if (!ok || name === "" || name === r.name) return;
      const call = this.hub.call;
      if (!call) {
        this.data.store.renameRepo(id, name);
        this.data.reload();
        this.refreshAll();
        return;
      }
      void call("POST", "v1/projects/do", {}, { project: id, act: "rename", name })
        .catch((e: unknown) => ({ status: 500, body: { error: e instanceof Error ? e.message : String(e) } }))
        .then((res) => {
          const b = typeof res.body === "object" && res.body !== null ? (res.body as Record<string, unknown>) : {};
          if (res.status >= 300) this.toast(`Couldn't rename it: ${typeof b.error === "string" ? b.error : "it didn't work"}`);
          else if (typeof b.said === "string" && b.said.includes(";")) this.toast(b.said);
          this.data.reload();
          this.refreshAll();
        });
    });
  }

  private renameDialog(id: number): void {
    const c = this.data.chat(id);
    if (!c) return;
    if (this.syncRefused(id)) return;
    this.dialog("Rename chat", "", "Save changes", false, c.title, (ok, title) => {
      if (!ok || title.trim() === "") return;
      if (this.syncRefused(id)) return;
      // Another PC's chat: renamed there (its copies follow), or here when that PC is off (it becomes this PC's).
      if (this.meshChat.rename(c, title.trim())) return;
      c.title = title.trim();
      this.data.saveChat(c);
      this.refreshAll();
    });
    this.renaming = id;
  }

  private deleteDialog(id: number): void {
    const c = this.data.chat(id);
    if (!c) return;
    if (this.syncRefused(id)) return;
    this.dialog("Delete chat?", "The transcript is removed from Hub. The provider's session stays on disk.", "Delete", true, null, (ok) => {
      if (!ok) return;
      if (this.syncRefused(id)) return;
      // Another PC's chat: deleted there (its copies go with it), or here when that PC is off (it hears of it when back).
      if (!this.meshChat.remove(c)) {
        this.data.deleteChat(id);
        this.hub.deleted?.(id);
      }
      if (this.view === "chat" && this.chatId === id) this.newDraft(c.repoId);
      else this.refreshAll();
    });
  }

  private removeRepoDialog(id: number): void {
    const r = this.data.repo(id);
    if (!r) return;
    if (this.projectSyncRefused(id)) return;
    this.dialog(REMOVE_PROJECT.title, REMOVE_PROJECT.text, REMOVE_PROJECT.ok, true, null, (ok) => {
      if (!ok) return;
      this.data.removeRepo(id);
      this.projectRemoved(id);
    });
  }

  /** After project `id` left Harbor (here, or from a phone): off the draft, out of a chat of it. */
  /** Settle project (logic/projectmenu.ts): it and its chats go to Settled; Unsettle brings them back. */
  /** One of project `id`'s chats is syncing: an act that rewrites them waits (says so and returns true). */
  private projectSyncRefused(id: number): boolean {
    for (const c of this.data.chats) if (c.repoId === id && this.syncRefused(c.id)) return true;
    return false;
  }

  private settleProject(id: number, on: boolean): void {
    if (this.projectSyncRefused(id)) return;
    this.data.store.settleProject(id, on);
    this.data.reload();
    this.projectSettled(id, on);
  }

  /** After project `id` was settled or unsettled (here, or from a phone): out of a chat of it. */
  projectSettled(id: number, on: boolean): void {
    const c = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    if (on && ((c !== undefined && c.repoId === id) || (this.view === "draft" && this.draftRepo === id))) this.newDraft(null);
    else this.refreshAll();
  }

  projectRemoved(id: number): void {
    this.avatars.delete(id);
    if (this.draftRepo === id) this.draftRepo = null;
    const c = this.view === "chat" ? this.data.chat(this.chatId) : undefined;
    if (this.view === "chat" && !c) this.newDraft(null);
    else this.refreshAll();
  }

  private addProject(): void {
    this.pages.openAddProject((id) => {
      this.data.reload();
      this.newDraft(id);
    });
  }

  private openPage(p: Page): void {
    if (this.page === null) this.pageBack = this.view === "chat" ? this.chatId : null;
    this.page = p;
    this.win.palette_open = false;
    this.closePopup();
    this.win.view = p;
    this.refreshInvite();
  }

  /** Esc or a page's own close: the chat it was opened from, else the draft (app.rs `leave_settings`, `close_prs`). */
  private leavePage(): void {
    const back = this.pageBack;
    this.pageBack = null;
    if (back !== null && this.data.chat(back)) this.openChat(back);
    else this.newDraft(this.draftRepo);
  }

  private applyTheme(dark: boolean): void {
    if (dark === this.dark) return;
    this.dark = dark;
    this.win.dark = dark;
    this.refreshAll();
  }

  private openPalette(): void {
    if (this.win.palette_open) {
      this.pages.closePalette();
      return;
    }
    this.closePopup();
    const chat = this.view === "chat" && this.page === null ? this.data.chat(this.chatId) : undefined;
    this.pages.openPalette(
      () =>
        paletteItems({
          repos: this.data.repos.map((r) => ({ id: r.id, name: r.name, dir: placeLine(this.placeOf(r.id), tilde(r.local ?? r.path, homedir())) })),
          chats: this.data.chats.map((c) => ({ id: c.id, title: c.title, role: c.role, parent: c.parent, name: c.name, repoId: c.repoId, settled: c.settled, updated: c.updated })),
          devices: [],
          current: chat?.id ?? null,
          draftRepo: this.draftRepo,
          fast: this.data.store.get("fast_mode") === "1",
          forkable: chat ? forkable(this.items(chat.id)).some((x) => x !== null) : false,
        }),
      (it) => this.paletteRun(it),
    );
  }

  /** palette.rs `palette_run`. */
  private paletteRun(it: PaletteItem): void {
    const a = it.act;
    switch (a.kind) {
      case "project":
        this.openProject(a.id);
        break;
      case "chat":
        this.openChat(a.id);
        break;
      case "new_chat":
        this.newDraft(a.repo);
        break;
      case "prs":
        this.pages.openPrs();
        break;
      case "issues":
        this.pages.openIssues();
        break;
      case "settings":
        void this.pages.openSettings(a.tab);
        break;
      case "settle":
        this.setSettled(a.id, a.on);
        break;
      case "fork": {
        const at = forkable(this.items(a.id)).findLastIndex((x) => x !== null);
        if (at >= 0) this.fork(a.id, at);
        break;
      }
      case "fast":
        this.data.store.set("fast_mode", a.on ? "1" : "0");
        break;
      case "toggle_sidebar":
        this.win.sidebar_open = !this.win.sidebar_open;
        break;
      case "check_updates":
        this.checkUpdates();
        break;
      case "toggle_terminal":
        this.surfaces.toggleTerminal(this.cwdHere());
        break;
    }
  }

  private checkUpdates(): void {
    this.toast("Checking for updates\u{2026}");
    this.hub.checkUpdates().then(
      (status) => this.toast(updateToast(status)),
      (e: unknown) => this.toast(`Update check failed: ${e instanceof Error ? e.message : String(e)}`),
    );
  }

  /** fork.rs `fork_from`: a new chat with the conversation up to that reply. */
  private fork(id: number, reply: number): void {
    if (this.syncRefused(id)) return;
    if (this.meshChat.fork(this.data.chat(id), reply)) return;
    const c = this.engine.forkFrom(id, reply);
    if (!c) return;
    this.data.reload();
    this.openChat(c.id);
  }

  /** A hover-bar button of message `seq` (chat.rs `msg_action`); "excerpt" mentions the `excerpt` selected in it. */
  private cardAction(seq: number, a: string, excerpt = ""): void {
    if (a.startsWith("q-")) {
      this.queueAction(seq, a);
      return;
    }
    const chat = this.data.chat(this.chatId);
    const item = chat ? this.items(chat.id)[seq] : undefined;
    if (!chat || !item) return;
    const text = item.kind === "user" || item.kind === "text" ? item.text : "";
    if (a === "copy") {
      void this.copyMessage(seq, text, true);
    } else if (a === "quote") {
      const quote = defuse(text)
        .split("\n")
        .map((l) => `> ${l}\n`)
        .join("");
      this.win.draft = `${quote}\n${this.win.draft}`;
      this.drafts.set(this.key(), this.win.draft);
      this.win.focus_composer();
    } else if (a === "mention" || a === "excerpt") {
      const whole = mentionOf(item, seq, mentionAgent({ sub: chat.role === "sub", name: chat.name }, this.kind(this.chatSel())));
      const m = whole && a === "excerpt" ? excerptOf(whole, excerpt) : whole;
      if (!m) return;
      const list = this.mentions.get(this.key()) ?? [];
      addMention(list, m);
      this.mentions.set(this.key(), list);
      // mentions.rs: a selection just mentioned gets its note box focused; a message, the composer.
      this.noteFocus = a === "excerpt" ? (list.find((x) => x.item === m.item && x.excerpt === m.excerpt && x.text === m.text) ?? null) : null;
      this.refreshMentions();
      this.noteFocus = null;
      if (a !== "excerpt") this.win.focus_composer();
    } else {
      this.fork(chat.id, seq);
    }
  }


  private openLink(url: string): void {
    if (url.startsWith("sel:")) {
      const sel = selectionAt(url);
      const w = this.win;
      if (sel === null) {
        // The press on the button is what ends the selection: the button stays for that press.
        const was = this.selection;
        setTimeout(() => {
          if (this.selection !== was) return;
          this.selection = null;
          w.sel_shown = false;
        }, 150);
        return;
      }
      this.selection = sel;
      this.selButton = sel.text.trim() !== "" ? new SelectionButton(performance.now() / 1000) : null;
      this.selHover = false;
      w.sel_x = sel.x;
      w.sel_y = sel.y;
      this.stepSelButton();
      return;
    }
    const scroll = /^scroll:(up|down|home|end)$/.exec(url)?.[1];
    if (scroll === "up" || scroll === "down" || scroll === "home" || scroll === "end") {
      if (!this.win.lb_open && !this.win.vid_open) this.win.transcript_key(scroll);
      return;
    }
    // A chat link in a reply (chatlink.ts): opens that chat here, a copy of another PC's or a
    // sub-agent's too, never the system's harbor:// handler; a short notice says why it can't.
    if (isChatLink(url)) {
      const r = openChatLink(this.linkWorld(), url, (id) => this.openChat(id));
      if ("error" in r) this.toast(r.error);
      return;
    }
    const chat = /^harbor:chat\/(.+)$/.exec(url);
    if (chat?.[1]) {
      const c = this.data.chats.find((x) => x.gid === chat[1]);
      if (c) this.openChat(c.id);
      return;
    }
    const byId = /^harbor:chat-id\/(\d+)/.exec(url);
    if (byId?.[1]) {
      this.openChat(Number(byId[1]));
      return;
    }
    // A message's file: its card was clicked.
    if (url.startsWith("harbor:open/")) {
      this.fileCards.openKey(url.slice("harbor:open/".length));
      return;
    }
    // A reply's attached file: its card's Download.
    if (url.startsWith("harbor:file/")) {
      void this.downloadFile(url.slice("harbor:file/".length));
      return;
    }
    if (url.startsWith("harbor:")) return;
    this.openExternal(url);
  }

  /** What chat links resolve against: this PC's chats (copies of other PCs' included) and the mesh's PCs. */
  private linkWorld(): ChatLinkWorld {
    return { chats: this.data.chats, peers: this.hub.mesh?.peers?.() ?? [], me: this.hub.mesh?.myName?.() ?? hostname() };
  }

  /** The title each chat link in a reply reads as, against the chats as they are now. */
  private linkTitle(): (url: string) => string {
    let world: ChatLinkWorld | null = null;
    return (url) => chatLinkTarget((world ??= this.linkWorld()), url).title;
  }

  private stepSelButton(): void {
    if (this.selTimer !== null) clearTimeout(this.selTimer);
    this.selTimer = null;
    const b = this.selButton;
    if (b === null || this.selection === null) {
      this.win.sel_shown = false;
      return;
    }
    const s = b.step(performance.now() / 1000, false, this.selHover);
    this.win.sel_shown = s.show;
    if (s.wake !== null) this.selTimer = setTimeout(() => this.stepSelButton(), s.wake * 1000 + 5);
  }

  /** Hub's top-level tabs (tabs.slint): TabsBus.select switches; a tab's TabUi mounts the first time it's opened. */
  private readonly tabChanged = new Set<() => void>();
  /** The tab bar's bus, once mounted (which tab is on screen, the Projects tab's count). */
  private tabsBus: { current: string; projects_unread: number } | null = null;

  /** The Projects tab's count on the tab row (TabsBus.projects-unread): the sidebar's chats whose turn ended unseen and
   *  that weren't opened since (their dots), as the phone's tab bar reads it (GET v1/projects/unread). */
  private projectsBadge(): void {
    const tabs = this.tabsBus;
    if (!tabs) return;
    const n = sidebartree.needsYou(this.data.chats, (id) => this.engine.unread.has(id));
    if (tabs.projects_unread !== n) tabs.projects_unread = n;
  }
  /** Switches the top-level tab (as a click on the tab bar). */
  selectTab: (id: string) => void = () => {};
  /** The tabs mounted so far (a tab mounts the first time it's shown). */
  private readonly tabsMounted = new Set<string>();
  /** A tab's place from the last run, given to it once it mounts (and carried into the next snapshot until then). */
  private readonly tabPending = new Map<string, unknown>();
  /** A snapshot was put back already (a restart's): the crash path leaves it. */
  private hubResumed = false;
  private resumeJson = "";
  private resumeAt = 0;
  private readonly keepResume = new Debounce(1000, () => this.persistResume());

  /** Hub's tabs as they stand: the one on screen, each mounted tab's own place, the Agents panel, the open chat. */
  hubSnap(): HubSnap {
    const tabs: Record<string, unknown> = {};
    for (const [id, v] of this.tabPending) tabs[id] = v;
    for (const ui of TAB_UIS) {
      if (!this.tabsMounted.has(ui.id) || !ui.snapshot) continue;
      try {
        const v = ui.snapshot();
        if (v !== undefined && v !== null) tabs[ui.id] = v;
      } catch {
        // a tab that can't say where it is comes back on its first page
      }
    }
    return { tab: this.tabsBus?.current ?? "projects", tabs, teamPop: this.win.team_pop, chat: this.view === "chat" ? this.chatId : null };
  }

  /**
   * kv `ui_resume`: the whole snapshot a restart would take (the tab, chat, transcript's place, composers, panes, each
   * tab's place), when it changed (or once a minute, for its time): a crash comes back to it too.
   */
  private persistResume(now = false): void {
    if (this.leavingNow || !this.started) return;
    let snap: Record<string, unknown>;
    try {
      snap = this.snapshot();
    } catch {
      return;
    }
    const { at: _at, ...rest } = snap;
    const json = JSON.stringify(rest);
    const t = Date.now();
    if (!now && json === this.resumeJson && t - this.resumeAt < RESUME_REFRESH_MS) return;
    this.resumeJson = json;
    this.resumeAt = t;
    try {
      const v = JSON.stringify({ at: t, tries: 0, snap: { ...rest, at: t } });
      if (now) this.data.store.set(RESUME_KEY, v);
      else this.data.store.setLater(RESUME_KEY, v);
    } catch {
      // the store closed under it
    }
  }

  /** Back on the tab a snapshot names, each tab's place handed to it when it mounts, the Agents panel as it was. */
  resumeHub(h: HubSnap): void {
    if (this.win.team_pop !== h.teamPop) this.win.team_pop = h.teamPop;
    for (const [id, v] of Object.entries(h.tabs)) if (!this.tabsMounted.has(id)) this.tabPending.set(id, v);
    if (h.tab !== (this.tabsBus?.current ?? "projects")) this.selectTab(h.tab);
  }

  /** A start that isn't a planned restart: when the last run ended a moment ago (a crash), back where it was. Each
   *  start that takes the state counts (kv first): one that crashes on it gives up after RESUME_TRIES. */
  resumeCrash(): void {
    if (this.hubResumed) return;
    const r = parseResume(this.data.store.get(RESUME_KEY), Date.now());
    if (r === null) return;
    try {
      this.data.store.set(RESUME_KEY, JSON.stringify({ ...r, tries: r.tries + 1 }));
    } catch {
      return;
    }
    this.restore(r.snap);
  }

  /** The window is up and restored: the resume state may be written from now on (not the default screen first). */
  private started = false;
  markStarted(): void {
    this.started = true;
  }

  private mountTabs(): void {
    type Bus = { current: string; select: (id: string) => void; persons_unread: number; collector_unread: number; projects_unread: number; routine_unread: number };
    let found: Bus;
    try {
      found = busOf<Bus>(this.win, "TabsBus");
    } catch {
      return;
    }
    const tabs: Bus = found;
    this.tabsBus = tabs;
    const mounted = this.tabsMounted;
    const ctx = (id: string): TabCtx => ({
      win: this.win,
      call: async (method, path, query, body) => {
        const call = this.hub.call;
        if (!call) throw new Error("Hub isn't running here");
        return call(method, path.replace(/^\/+/, ""), query, body);
      },
      dark: () => this.dark,
      toast: (t) => this.toast(t),
      openExternal: (url) => this.openExternal(url),
      openImage: (path, group, pictures) => void this.openImageIn(path, group, pictures),
      shown: () => tabs.current === id,
      onChanged: (f) => void this.tabChanged.add(f),
      openChat: (chat) => {
        const n = Number(chat);
        if (!Number.isInteger(n)) return;
        tabs.select("projects");
        this.openChat(n);
      },
      kv: { get: (k) => this.data.store.get(k), setLater: (k, v) => this.data.store.setLater(k, v) },
      saveSoon: () => this.keepResume.poke(),
    });
    // What a phone changed shows here too: while a tab besides Projects is on screen, it re-reads every 3 s.
    const tick = setInterval(() => {
      if (tabs.current !== "projects") this.tabsChanged();
    }, 3000);
    tick.unref?.();
    // The Persons tab's unread count (manually unread chats too), on whichever tab is shown: read every 3 s (the engine
    // counts it once per change); the Persons tab sets it at once from each state it reads.
    const personsUnread = async (): Promise<void> => {
      const call = this.hub.call;
      if (!call) return;
      const r = await call("GET", "v1/persons/unread").catch(() => null);
      const n = r?.status === 200 ? Number((r.body as { unread?: unknown } | null)?.unread) : NaN;
      if (Number.isInteger(n) && n >= 0 && tabs.persons_unread !== n) tabs.persons_unread = n;
    };
    // The Collector tab's count the same way: finished runs not looked at yet (v1/collector/unread). Shown on its tab,
    // it's seen: the count goes (v1/collector/seen), for the phone too.
    const collectorSeen = (): void => {
      if (tabs.collector_unread !== 0) tabs.collector_unread = 0;
      void this.hub.call?.("POST", "v1/collector/seen").catch(() => null);
    };
    const collectorUnread = async (): Promise<void> => {
      const call = this.hub.call;
      if (!call) return;
      const r = await call("GET", "v1/collector/unread").catch(() => null);
      const n = r?.status === 200 ? Number((r.body as { unread?: unknown } | null)?.unread) : NaN;
      if (!Number.isInteger(n) || n < 0) return;
      if (n > 0 && tabs.current === "collector") collectorSeen();
      else if (tabs.collector_unread !== n) tabs.collector_unread = n;
    };
    // The Routine tab's: today's goals still to do (v1/routine/pending), the phone's tab bar the same.
    const routinePending = async (): Promise<void> => {
      const call = this.hub.call;
      if (!call) return;
      const r = await call("GET", "v1/routine/pending").catch(() => null);
      const n = r?.status === 200 ? Number((r.body as { pending?: unknown } | null)?.pending) : NaN;
      if (Number.isInteger(n) && n >= 0 && tabs.routine_unread !== n) tabs.routine_unread = n;
    };
    void personsUnread();
    void collectorUnread();
    void routinePending();
    // The Projects tab's own count is the window engine's (each sidebar refresh sets it); read here too, for a phone's
    // open or a turn's end that didn't redraw the sidebar.
    this.projectsBadge();
    const badge = setInterval(() => {
      void personsUnread();
      void collectorUnread();
      void routinePending();
      this.projectsBadge();
    }, 3000);
    badge.unref?.();
    const select = (id: string): void => {
      const was = tabs.current;
      if (id === was) return;
      const ui = TAB_UIS.find((t) => t.id === id);
      if (id !== "projects" && ui === undefined) return;
      tabs.current = id;
      if (ui && !mounted.has(id)) {
        mounted.add(id);
        // A tab's place from the last run (an update's restart, a crash) goes in once it's mounted.
        const back = this.tabPending.get(id);
        this.tabPending.delete(id);
        // Given right after mount's synchronous part (the tab's bus is bound, its first data not read yet), so the
        // tab's first frame is already the page it was on.
        const fail = (e: unknown): void => this.toast(`${id}: ${e instanceof Error ? e.message : String(e)}`);
        try {
          void Promise.resolve(ui.mount(ctx(id))).catch(fail);
          if (back !== undefined && ui.restore) void Promise.resolve(ui.restore(back)).catch(fail);
        } catch (e) {
          fail(e);
        }
      }
      TAB_UIS.find((t) => t.id === was)?.shown?.(false);
      ui?.shown?.(true);
      if (id === "collector") collectorSeen();
      this.keepResume.poke();
      // Back on Projects: the chats on screen (the open one, its split panes) are looked at, their dots and count go.
      if (id === "projects" && this.view === "chat") {
        let read = false;
        for (const c of new Set([this.chatId, ...this.split.onScreenChats()])) read = this.engine.opened(c) || read;
        if (read) this.refreshSidebar();
      }
    };
    tabs.select = select;
    this.selectTab = select;
  }

  /** The hub said something changed: the tabs re-read what they show. */
  tabsChanged(): void {
    for (const f of this.tabChanged) f();
  }

  private openExternal(url: string): void {
    if (!web(url) && !/^mailto:/i.test(url)) return;
    osDesktop.open(url);
  }
}

function sameCard(a: CardData, b: CardData): boolean {
  const plain = a.kind === "group" || a.kind === "space" || a.kind === "status" || a.kind === "divider" || a.kind === "earlier";
  return a === b || (plain && a.kind === b.kind && a.seq === b.seq && a.label === b.label && a.open === b.open && a.pending === b.pending && a.text === b.text && a.url === b.url && a.tone === b.tone);
}

function shortElapsed(secs: number): string {
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m`;
  return `${Math.floor(secs / 3600)}h`;
}

function elapsed(secs: number): string {
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m ${secs % 60}s`;
  return `${Math.floor(secs / 3600)}h ${Math.floor((secs % 3600) / 60)}m`;
}

/** This PC's offset from UTC now, in seconds (team.rs `utc_offset`). */
export function utcOffset(): number {
  return -new Date().getTimezoneOffset() * 60;
}


interface Draft {
  text: string;
  files: string[];
  mentions: Mention[];
}

/** devices.rs `transfers_ui`: one transfer, newest first in the list. */
function transferRow(x: DeviceTransfer): TransferRow {
  return { label: x.label, state: x.error !== null ? "error" : x.done ? "done" : x.waiting ? "wait" : "run", line: transferStatus(x), frac: x.size > 0 ? x.sent / x.size : 0 };
}

/** What the window takes from the running hub. */
/** Which chats are syncing (net's syncing.ts), as the window asks it. */
export interface ShellSyncing {
  /** Why chat `id` is syncing (a few words), or null when it isn't. */
  why(id: number): string | null;
  /** Told when something took too long and its chat (null: the cloud's) opened again anyway. */
  lates?: Set<(chat: number | null, why: string) => void>;
}

export interface ShellHub extends PageHub {
  /** Which chats are syncing: while one is, nothing that changes what syncs of it is done (none without a hub). */
  syncing?: ShellSyncing;
  /** One of this PC's chats was deleted in the window: the other PCs and phones hear of it now. */
  deleted?: (chatId: number) => void;
  /** The composer's "Runs on" menu for a chat (null: the draft) whose device is `current`. */
  runOnRows: (chatId: number | null, current: string, kind: string) => { id: string; name: string; glyph: string; desc: string; online: boolean | null; current: boolean; enabled: boolean }[];
  /** This PC's and the mesh's agent accounts, each sign-in once (meshaccounts.ts); absent: this PC's alone. */
  sharedAccounts?: () => SharedAccount[];
  relocate: (chatId: number, to: string) => Promise<string>;
  /** The composer's "Auto" pick of where a new chat runs (runon.ts): resolved at the first message, remembered, shown as "Auto → <PC>". */
  /** A chat or new chat whose PC is off goes on on another PC (failover.ts). */
  failover?: {
    draft(repo: number): { to: string | null; line: string; off: string } | null;
    startedNotice(chat: number, off: string): void;
    /** Run anywhere: why a message typed here for copy `c` doesn't bring it here (null: it does). */
    whyNotHere?(c: Chat): string | null;
    /** The PC picked for copy `c` in Runs on (a mesh id; null: the PC it's typed on). */
    picked?(c: Chat): string | null;
    /** Picks where copy `c` runs ("" the PC it's typed on). */
    pick?(c: Chat, pc: string): void;
    /** This account's PCs that are on, besides this one (Runs on's rows for another PC's chat). */
    pcs?(): { id: string; name: string }[];
  };
  auto?: {
    pick: (kind: string) => { id: string; name: string; ram: number | null } | null;
    resolve: (device: string, kind: string) => { device: string; auto: boolean };
    mark: (gid: string, place: string) => void;
    label: (chat: Chat) => string | null;
    /** Auto picked in a started chat: it moves now to the PC with the most free memory (nothing moves when it's there). */
    relocate?: (chatId: number, kind: string) => Promise<{ name: string; moved: boolean }>;
    /** A PC's name as the Runs on menu's rows show it (runon.ts `nameOf`). */
    name?: (id: string) => string;
  };
  prs: chatpr.ChatPrs;
  workspaces: () => Workspaces;
  devices: () => { list: PairedDevice[]; served: number };
  deviceEnv: DeviceSendEnv;
  deviceHost: (d: PairedDevice) => { shell: string[]; ssh: string[] } | null;
  moveTargets: (chatId: number) => { why: string | null; targets: { id: string; name: string; why: string | null }[] };
  movePc: (chatId: number, peerId: string) => Promise<string>;
  /** A project's Move to PC… (`POST /v1/projects/move`'s body and reply); absent without a hub. */
  projectMove?: (repo: number, body: Record<string, unknown>) => Promise<{ status: number; body: unknown }>;
  /** What a project's move does now (null: none runs). */
  projectMoving?: (repo: number) => string | null;
  /** Harbor's own video player (update.rs `video_lib`, `video_auto`); without it the system's libmpv. */
  player?: import("@harbor/media").video.PlayerSource;
  /** An image of a chat that runs on another PC, from that PC (null: it's off or hasn't got it). */
  homeImage?: (chat: number, path: string) => Promise<Uint8Array | null>;
  /** Part of a file a reply of a chat that runs on another PC attached, from that PC (`range`: a Range header's value). */
  homeFile?: (chat: number, path: string, range: string) => Promise<{ status: number; body: Uint8Array; range?: string } | null>;
  /** Answers a key request's card (secrettools.ts `answer`): what went wrong, "" for nothing; absent without a hub. */
  answerAsk?: (id: string, body: Record<string, unknown>) => string;
  /** Chats homed on other PCs and the leases (mesh.rs); none without a hub. */
  mesh?: ShellMesh;
  /** Move to workspace… (workspacemoves.ts); none without a hub. */
  moves?: ShellMoves;
  /** The account: invitations; none without a hub. */
  account?: ShellAccount;
  /** A call to this PC's own API routes (the phone's), for the footer's worktree and branch; none without a hub. */
  call?: (method: string, path: string, query?: Record<string, string>, body?: unknown) => Promise<{ status: number; body: unknown }>;
  /** A new chat's own worktree (`POST /v1/chats` with `worktree`); none without a hub. */
  newWorktree?: { make(repo: number, base: string, about: string): Promise<unknown>; attach(chat: number, made: unknown): void; discard(repo: number, made: unknown): void };
  /** Where a project's folder is when it isn't on this PC (null: it's here; projectclones.ts `place`). */
  projectPlace?: (repo: number) => Place | null;
}

/** The signed-in account as the window uses it: invitations to answer (the top-right card), and when anything changed. */
export interface ShellAccount {
  invites(): readonly Invite[];
  busy(): boolean;
  /** Accepts or declines; never rejects (`error` says what went wrong). */
  answer(id: string, accept: boolean): Promise<void>;
  /** The last action's error ("": none). */
  error(): string;
  subscribe(f: () => void): () => void;
  /** Who is signed in (null: nobody): their initial and photo in the sidebar's bottom bar. */
  account(): { id: string; email: string; name: string; image: string } | null;
  directory(): { workspaces: readonly import("./logic/devices.ts").DeviceWorkspace[] };
}

/** Move to workspace… as the window asks it: a menu (null: no such chat or project) and the move, answered as the phone API answers it. */
export interface ShellMoves {
  chatMenu(id: number): { why: string | null; items: MoveItem[] } | null;
  projectMenu(id: number): { why: string | null; items: MoveItem[] } | null;
  moveChat(id: number, ws: string): Promise<{ status: number; body: unknown }>;
  moveProject(id: number, ws: string): Promise<{ status: number; body: unknown }>;
  /** Share with workspace…: the checklists (null: no such chat or project) and a tick or untick. */
  chatShares(id: number): { why: string | null; line: string; items: ShareItem[] } | null;
  projectShares(id: number): { why: string | null; line: string; items: ShareItem[] } | null;
  shareChat(id: number, ws: string, on: boolean): Promise<{ status: number; body: unknown }>;
  shareProject(id: number, ws: string, on: boolean): Promise<{ status: number; body: unknown }>;
}

/** The account's workspaces, this PC's ("" for none) and each PC the directory lists, by mesh id. */
export interface Workspaces {
  all: Workspace[];
  mine: string;
  pcs: ReadonlyMap<string, string>;
}

export interface ShellHooks {
  /** The screen to come back to after a restart (a snapshot the previous process left), or null. */
  restore?: Record<string, unknown> | null;
  /** Gets a function that reads the screen's state, for the next restart. */
  snapshotWith?: (read: () => Record<string, unknown>) => void;
  /** Gets what the window does once its snapshot is taken: edits from then on go to the next process at once. */
  leaveWith?: (leave: () => void) => void;
  /** Gets what the new window does once the old process is gone: takes the edits it made after its snapshot. */
  lateWith?: (late: () => void) => void;
  /** The first frame is on screen. */
  shown?: (window: slint.Window) => void;
  quit?: () => void;
  /** Gets a function that closes this window (the tray's Quit while it is open). */
  closer?: (close: () => void) => void;
  /** Gets the window's toast, for what finishes behind it (a move to another PC). */
  toaster?: (toast: (text: string) => void) => void;
  /** Gets why a folder can't be renamed now as far as the window knows (a terminal open in it). */
  busyIn?: (busy: (dir: string) => string | null) => void;
  /** Gets what the window does when a phone changes a project's icon or removes it. */
  projects?: (p: { icon: (repo: number, refresh: boolean) => void; removed: (repo: number) => void; settled: (repo: number, on: boolean) => void }) => void;
}

let warm: Promise<AppWindow> | null = null;

/** Builds the window ahead (Slint compiles the UI: the slow part of a start), for a restart's handover while the old
 * process still runs; `run` takes it. */
export function prewarm(): Promise<void> {
  warm ??= loadWindow();
  return warm.then(() => undefined);
}

export async function run(data: Data, hub: ShellHub, hooks: ShellHooks = {}): Promise<void> {
  const win = await (warm ?? loadWindow());
  warm = null;
  const shell = new Shell(win, data, hub);
  data.onChange = (id) => shell.changed(id);
  data.onRestoreDraft = (id, text, files, mentions) => shell.restoreDraft(id, { text, files, mentions });
  data.visible = (id) => shell.showing(id);
  data.onNotificationOpen = (gids) => {
    const c = data.chats.find((x) => gids.includes(x.gid));
    if (c) shell.openChat(c.id);
  };
  void import("@harbor/media").then((pkg) => {
    shell.useMedia(pkg);
    shell.changed(null);
  });
  const last = Number(data.store.get("last_chat") ?? 0);
  // What was typed comes back after a crash too (kv `composer_drafts` and the hub's shared drafts).
  shell.resumeComposers();
  shell.newDraft(null);
  if (process.env.HARBOR_VIEW) shell.devView(process.env.HARBOR_VIEW, last);
  const restored = hooks.restore ? shell.restore(hooks.restore) : null;
  // Not a planned restart: a crash a moment ago comes back where it was (HARBOR_VIEW=resume: a rig trying just that).
  if (!process.env.HARBOR_VIEW || process.env.HARBOR_VIEW === "resume") shell.resumeCrash();
  shell.markStarted();
  hooks.snapshotWith?.(() => shell.snapshot());
  hooks.leaveWith?.(() => shell.leaving());
  hooks.lateWith?.(() => shell.takeLate(restored));
  shell.onQuit = hooks.quit ?? null;
  hooks.closer?.(() => win.hide());
  hooks.toaster?.((t) => shell.toast(t));
  hooks.busyIn?.((dir) => (shell.terminalIn(dir) ? "a terminal is open in it" : null));
  hooks.projects?.({ icon: (repo, refresh) => shell.reloadIcon(repo, refresh), removed: (repo) => shell.projectRemoved(repo), settled: (repo, on) => shell.projectSettled(repo, on) });
  win.show();
  osDesktop.settleShownWindow();
  shell.shown();
  win.focus_composer();
  scripted(win.window, process.env.HARBOR_POINTER);
  switchTrace.probeWith(() => `end=${win.at_end ? 1 : 0} h=${Math.round(win.transcript_height)} fe=${Math.round(win.transcript_from_end)}`);
  switchTrace.drive((id) => shell.openChatReady(id));
  switchTrace.stream((id) => data.engine.transcript(id).items as never, (id) => shell.changed(id));
  hooks.shown?.(win.window);
  const tick = setInterval(() => shell.tick(), 1000);
  const unhot = followHot(shell);
  // Where agents read the patch format (team.ts points them at it).
  patches.writeDoc(homedir());
  await runLoop();
  unhot();
  clearInterval(tick);
  shell.shutdown();
}

export type { Item };

/** Dev hot reload (hotdev.ts), while `harbor hot on DIR` (or HARBOR_HOT) points at a checkout: checked every 3 s. */
function followHot(shell: Shell): () => void {
  let dev: HotDev | null = null;
  let dir: string | null = null;
  const check = (): void => {
    const d = hotDir();
    if (d === dir) return;
    dir = d;
    dev?.stop();
    dev = null;
    if (d === null) return;
    const ts = tsRoot(d);
    if (ts === null) return shell.toast(`Hot reload: no Hub checkout in ${d}`);
    shareHost();
    const next = new HotDev(ts, { notice: (t) => shell.toast(t), log: (l) => console.error(l) });
    next.onSwapped = (t) => shell.hotSwapped(t.unit);
    dev = next;
    void next.start().then(() => shell.toast(`Hot reload: following ${ts.replace(/\/ts$/, "")}`));
  };
  check();
  const timer = setInterval(check, 3000);
  return () => {
    clearInterval(timer);
    dev?.stop();
  };
}

/** The UTF-16 index of UTF-8 byte offset `byte` of `text` (the composer's cursor). */
function utf16At(text: string, byte: number): number {
  return Buffer.from(text).subarray(0, byte).toString().length;
}

/** A patch's command in a terminal: it runs, says how it ended, then the shell stays for another go. */
export function runScript(title: string, command: string): string {
  const q = (t: string) => `'${t.replaceAll("'", "'\\''")}'`;
  return `${command}\ncode=$?\nprintf '\\n\\033[2m[%s exited %d]\\033[0m\\n' ${q(title)} "$code"\nexec "\${SHELL:-bash}" -l`;
}
