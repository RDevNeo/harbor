// Persons tab, window side: drives PersonsBus (slint/persons.slint) from the engine's v1/persons routes (in-process
// through ctx.call — the same routes Hub for Android uses). Pictures are local files the engine cached, decoded here.
import * as slint from "slint-ui";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { clipboard, files as mediaFiles, images, media, preview, sharpLib } from "@harbor/media";
import { desktop as osDesktop } from "@harbor/os";
import { filekind, GLYPHS, type GlyphName } from "@harbor/net";
import { dataDir } from "@harbor/store";
import { basename, extname, join } from "node:path";
import type { TabCtx, TabUi } from "../api.ts";
import { sameRow, syncKeyed, syncRows } from "../../modelsync.ts";
import { addFiles, type Limits, pastedImage, pickFiles } from "../../attach.ts";
import { Attached, sameFile } from "../../attachthumbs.ts";
import { type CardFile, type FileFrom, FileCards, type FileHost, pictureGrid } from "../../filecards.ts";
import { Pictures } from "../../pictures.ts";
import { Gifs, sharpAnim } from "./gifs.ts";
import type { FileItem } from "../../window.ts";
import { drawFrom, drawnIds, refreshed, settled, timelineKey, unreadAt, unreadElsewhere, windowStart, withOlder } from "./chatwindow.ts";
import { loadQr } from "../../qr.ts";
import { releaseBlocks } from "../../markdown.ts";
import { aiFiles, aiMedia, aiSlintParts, picTile, type PPartData } from "./aiparts.ts";
import { messageLinks, type TextStyle } from "./links.ts";
import { drawnSpans, drawnStyles, findMentionable, mentionInsert, mentionQuery, pillWords, type MentionableJson, type PillWord } from "./marks.ts";
import { customEmojiUrl, emojiCategories, emojiRows, inlineLayout, insertAt, jumboEmoji, oneLine, plainEmoji, searchEmoji, type EmojiEntry } from "./emoji.ts";
import { socialsField } from "../../../../persons/src/socials.ts";
import { bloxUrl, discordUrl, storeField, storeFieldText } from "../../../../persons/src/storefields.ts";
import { splitCards } from "../../../../persons/src/storecards.ts";
import { normPartnership, type Partnership, partnershipForm, type PartnershipForm, partnershipLines, partnershipOfForm } from "../../../../persons/src/partnership.ts";
import { typingLine } from "../../../../persons/src/model/typing.ts";
import bloxIconFile from "../../../../../../assets/logos/blox-survivors.rgba" with { type: "file" };
import { accountActions, accountsToAdd, accountState, type AccountAct, type AccountJson } from "./accounts.ts";
import { aiMenu, blockedNote, chatPlace, composerHint, CONTACT_FIELD, deleteWords, failedMenu, forwardedStem, forwardInto, groupMove, messageMenu, moveEntries, noChannelNote, pictureExt, placeOfRow, quoteInto, spokpayFields, type MenuEntry, type MoveEntry } from "./menus.ts";
import { fwdSubtitle, pickable, pickerRows, quoteMeta, stepPick, type FwdProject } from "./fwdproject.ts";
import { aiFolds, LIST_SECTIONS, audioRow, blankRow, byRecent, cardRows, CHAT_PAGE, chatRows, discordLinks, friendButton, groupOfPerson, hhmm, shortAgo, listRows, matches, moveSection, nextAudio, nextSpeed, personSections, sectionOrder, servesSection, sideRows, srTimeline, restFiles, type AiFileJson, type AiJson, type AiMediaJson, type AudioRow, type AudioStateJson, type ChatJson, type ImgTile, type MsgRow, type PersonJson, type Row, type SrFileJson, type SrPaneJson, type StateJson, type UiState } from "./view.ts";

interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}
/** The sign-in page's picture is taken off the screen after this long. */
/** Discord's sign-in dialog renews its code this often while it waits, and gives up after the other. */
const SIGN_IN_REFRESH_MS = 30_000;
const SIGN_IN_PICTURE_MS = 10 * 60_000;
const NO_PX: Pixels = { width: 1, height: 1, data: new Uint8ClampedArray(4) };
/** A GIF's frames are read at most this many pixels a side (drawn at most 300px wide; twice that on HiDPI). */
const GIF_PX = 600;
/** A video tile asks for its poster by itself up to this size (the engine downloads the video for it); a larger one once opened. */
const POSTER_AUTO = 48 << 20;
/** The store owner's avatar colour behind their initials when the store has no icon (SrLogo's gray). */
const SR_OWNER_COLOR = "#71717a";

type Cb = (...a: never[]) => unknown;
interface Bus extends Record<string, unknown> {
  [k: string]: unknown;
}

interface PanelJson {
  person: Record<string, unknown> & { id: string; notes?: string; settled?: Record<string, string>; storeIds: string[]; listIds: string[]; socials?: string[]; spokpayStores?: string[]; bloxSurvivors?: string; discordServer?: string; partnership?: Partnership; discordId?: string; discordUsername?: string; email?: string; whatsapp?: string; name: string };
  name: string;
  initials: string;
  color: string;
  avatarPath: string | null;
  stores: { id: string; name: string; owner: boolean; color: string }[];
  lists: { id: string; name: string }[];
  spokpayGroup?: string | null;
  identities: { kind: string; value: string; section: string | null; label: string }[];
  /** People linked into them: who, their identifiers, their own AI chats (still reachable). */
  linked?: { id: string; name: string; at: string; ids: string[]; aiChats: { section: string; chat: string }[] }[];
  storeCards?: StoreCardJson[];
  socials: { url: string; platform: string | null; handle: string | null; note?: string; uploads: { title: string; url: string; thumb: string | null; meta?: string }[] }[];
}

/** A SpokPay store of the open person (engine: persons/src/storecards.ts). */
interface StoreCardJson {
  /** "blox": their Blox Survivors partnership; "discord": their store's Discord server. */
  kind?: "spokpay" | "blox" | "discord";
  slug: string;
  name: string;
  url: string;
  sub: string;
  state: "" | "frozen" | "closed";
  initials: string;
  iconUrl: string | null;
}
/** More stores than this fold under "Show all N". */
const STORES_SHOWN = 4;

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", pdf: "application/pdf", mp4: "video/mp4", mov: "video/quicktime", mp3: "audio/mpeg", ogg: "audio/ogg", m4a: "audio/mp4", wav: "audio/wav", txt: "text/plain", zip: "application/zip" };
/** What a message (or a note to the AI) takes, and a site request's reply (SpokPay's limits). */
const MSG_FILES: Limits = { max: 10, full: "Up to 10 files a message", bytes: 25 << 20 };
const SR_FILES: Limits = { max: 5, full: "SpokPay takes up to 5 pictures a message", bytes: 10 << 20, picture: (p) => mimeOf(p).startsWith("image/") };
const mimeOf = (f: string): string => MIME[f.toLowerCase().split(".").pop() ?? ""] ?? "application/octet-stream";

const initials = (name: string): string => {
  const w = name.trim().split(/\s+/).filter(Boolean);
  return w.length > 1 ? `${w[0]![0] ?? ""}${w.at(-1)![0] ?? ""}`.toUpperCase() : (w[0] ?? "?").slice(0, 2).toUpperCase();
};
const hash = (id: string): number => {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
};
const shortAgoText = (iso: string): string => shortAgo(iso);
const SECTION_LABEL: Record<string, string> = { stores: "Stores", spokpay: "SpokPay", neobux: "Neobux", personal: "Personal" };
const KIND_LABEL: Record<string, string> = { discord: "Discord", gmail: "Gmail", whatsapp: "WhatsApp", instagram: "Instagram", tiktok: "TikTok", spokpay: "SpokPay" };
/** One entry of a Persons menu (showMenu): `children` makes it open a submenu. */
type MenuIn = { id?: string; label: string; icon?: string; sub?: string; hint?: string; danger?: boolean; sep?: boolean; header?: boolean; disabled?: boolean; checked?: boolean; children?: MenuIn[]; run?: () => void };

/** The picker's Recent tab before anything was picked (Discord's frequently used). */
const RECENT_START = ["👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "🎉", "✅", "👀", "😊", "😅", "🤔", "👏", "💯", "🚀", "😎", "🥲"];
const EMOJI_COLS = 9;

/** kv: the composers' unsent text per chat and recipient, and which chats write to the AI (kept across starts). */
export const DRAFTS_KEY = "persons_drafts";
/** Drafts from kv as {drafts, toAi} maps; anything odd left out. */
export function draftsFrom(text: string | null): { drafts: Map<string, string>; toAi: Map<string, boolean> } {
  const out = { drafts: new Map<string, string>(), toAi: new Map<string, boolean>() };
  if (!text) return out;
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return out;
  }
  const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  for (const [k, v] of Object.entries(rec(rec(o).drafts))) if (typeof v === "string" && v.trim() !== "") out.drafts.set(k, v);
  for (const [k, v] of Object.entries(rec(rec(o).toAi))) if (v === true) out.toAi.set(k, true);
  return out;
}
/** What kv keeps of them: non-empty drafts, chats switched to the AI. */
export function draftsJson(drafts: ReadonlyMap<string, string>, toAi: ReadonlyMap<string, boolean>): string {
  const d: Record<string, string> = {};
  for (const [k, v] of drafts) if (v.trim() !== "") d[k] = v;
  const a: Record<string, boolean> = {};
  for (const [k, v] of toAi) if (v) a[k] = true;
  return JSON.stringify({ drafts: d, toAi: a });
}

/** Where the tab was, as TabUi.snapshot gives it (an update's restart, a crash). */
export interface PersonsSnap {
  open: { id: string; section: string; store: string } | null;
  allActive: boolean;
  sr: string | null;
  query: string;
  panelOpen: boolean;
  sideHidden: boolean;
  aiMode: boolean;
  draft: string;
  cursor: number;
  subject: string;
  replyTo: { id: string; name: string; text: string } | null;
  forwarded: { id: string; name: string; text: string } | null;
  files: string[];
  aiFiles: string[];
  srFiles: string[];
  /** Each chat's place (PersonsTab.places: at its end, or the row at the view's top and its offset), the open
   *  chat's as it is now: a restart reopens every chat where it was left, as within a run. */
  places: [string, { end: boolean; id: string; off: number }][];
}

export function personsSnapFrom(v: unknown): PersonsSnap | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const str = (x: unknown): string => (typeof x === "string" ? x : "");
  const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((y): y is string => typeof y === "string").slice(0, 10) : []);
  const msg = (x: unknown): { id: string; name: string; text: string } | null => {
    const m = x && typeof x === "object" ? (x as Record<string, unknown>) : null;
    return m && typeof m.id === "string" && m.id !== "" ? { id: m.id, name: str(m.name), text: str(m.text) } : null;
  };
  const op = o.open && typeof o.open === "object" ? (o.open as Record<string, unknown>) : null;
  const places: PersonsSnap["places"] = [];
  for (const e of Array.isArray(o.places) ? o.places : []) {
    if (!Array.isArray(e) || typeof e[0] !== "string" || !e[1] || typeof e[1] !== "object") continue;
    const pl = e[1] as Record<string, unknown>;
    const id = str(pl.id);
    const off = typeof pl.off === "number" && Number.isFinite(pl.off) ? pl.off : 0;
    if (pl.end === true || id !== "") places.push([e[0], { end: pl.end === true, id, off }]);
  }
  return {
    open: op && typeof op.id === "string" && op.id !== "" ? { id: op.id, section: str(op.section), store: str(op.store) } : null,
    allActive: o.allActive !== false,
    sr: typeof o.sr === "string" && o.sr !== "" ? o.sr : null,
    query: str(o.query),
    panelOpen: o.panelOpen !== false,
    sideHidden: o.sideHidden === true,
    aiMode: o.aiMode === true,
    draft: str(o.draft),
    cursor: typeof o.cursor === "number" && o.cursor >= 0 ? Math.round(o.cursor) : -1,
    subject: str(o.subject),
    replyTo: msg(o.replyTo),
    forwarded: msg(o.forwarded),
    files: strs(o.files),
    aiFiles: strs(o.aiFiles),
    srFiles: strs(o.srFiles),
    places: places.slice(-200),
  };
}

const COLORS = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#06b6d4", "#ec4899", "#84cc16", "#f97316", "#8b5cf6", "#0ea5e9"];

class PersonsTab {
  private bus: Bus;
  private state: StateJson | null = null;
  private ui: UiState = { closed: new Set(), stores: new Set(), settledOpen: new Set(), open: null, allActive: true };
  private query = "";
  private chat: ChatJson | null = null;
  private panelData: PanelJson | null = null;
  /** Counts the panel's store reads: only the newest one's answer is drawn. */
  private storesAsk = 0;
  /** "Show all N" pressed: whose stores are all shown. */
  private storesAll = "";
  private panelOpen = true;
  /** The composer writes to the person's AI (Person Hub's "To: AI | Name" switch), remembered per chat. */
  private aiMode = false;
  private toAi = new Map<string, boolean>();
  private replyTo: { id: string; name: string; text: string } | null = null;
  /** A message forwarded to the AI (Forward to AI): quoted in the AI composer, for the chat it came from. */
  private forwarded: { id: string; name: string; text: string } | null = null;
  /** Files going with the next message (paths on this PC); the AI composer has its own. */
  private files: string[] = [];
  private aiFiles: string[] = [];
  /** Unsent text per chat and recipient (kept when switching people or recipient). */
  private drafts = new Map<string, string>();
  private menuActions = new Map<string, () => void>();
  /** A menu entry's submenu (its PMenu rows), by the entry's id. */
  private subMenus = new Map<string, Record<string, unknown>[]>();
  private dialogOk: (() => Promise<void> | void) | null = null;
  private chipState = new Map<string, boolean>();
  private colorPick = "";
  private typingAt = 0;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private toastAction: (() => void) | null = null;
  private pics: Pictures;
  /** The chat's animated GIFs (gifs.ts): their frames in PersonsBus.anim-frames, playing while in view. */
  private gifs: Gifs;
  private sideModel = new slint.ArrayModel<Record<string, unknown>>([]);
  private listModel = new slint.ArrayModel<Record<string, unknown>>([]);
  private msgModel = new slint.ArrayModel<Record<string, unknown>>([]);
  /** The files going with the next message, in the composer's strip (the shared AttachStrip). */
  private fileModel = new slint.ArrayModel<FileItem>([]);
  private readonly attached: Attached;
  /** The chat's received and sent files (the shared cards under its bubbles). */
  private readonly cards: FileCards;
  /** How a file comes: the engine downloads it (WhatsApp, Discord, Gmail), once. */
  private readonly fromEngine: FileFrom = {
    here: (f) => this.attachPaths.get(f.key) ?? null,
    fetch: async (f) => {
      const got = await this.fetchFile(f.key);
      if (got.path !== null) this.attachPaths.set(f.key, got.path);
      return got;
    },
  };
  private renderQueued = false;
  /** The keys of msgModel's rows (syncKeyed): their ids, a message that was a row being sent keeping that row's. */
  private msgKeys: string[] = [];
  /** The open chat's reads: the last one asked for, and the last one drawn (an older answer that comes late isn't). */
  private chatSeq = 0;
  private chatDrawn = 0;
  /** The open chat's drawn messages (chatwindow.ts windowStart; []: its newest CHAT_PAGE rows). */
  private drawn: string[] = [];
  private trimTimer: ReturnType<typeof setTimeout> | null = null;
  /** Older pages of the open chat were read: live refreshes keep them. */
  private olderRead = false;
  private olderBusy: Promise<void> | null = null;
  /** The open chat's messages that were rows being sent (message id → row id). */
  private sentAs = new Map<string, string>();
  /** The open chat's unread line, and whether the read that opened it is still on its way. */
  private unreadLine: string | null = null;
  private opening = false;
  /**
   * The chat (chatKey) the user marked unread while it was open: it isn't marked seen again until it's opened again
   * (another chat, then this one). Without it the open chat's reload, which follows its row going unread, read it at once.
   */
  private holdUnread = "";
  private qr: ((text: string) => Pixels) | null = null;
  private alive = true;
  /** kv `persons_drafts` as last written, and the write that's due. */
  private draftsKept = "";
  private draftsTimer: ReturnType<typeof setTimeout> | null = null;
  /** The first state read (start): a restore waits for it. */
  private started: Promise<void> = Promise.resolve();

  constructor(private readonly ctx: TabCtx) {
    this.bus = Reflect.get(ctx.win, "PersonsBus") as Bus;
    this.pics = new Pictures(() => this.render(), (b, cap) => images.decodeBytes(b, cap).then((r) => r.image));
    this.gifs = new Gifs(() => this.render(), sharpAnim(sharpLib));
    this.gifs.focus(ctx.focused?.() ?? true);
    const host: FileHost & ConstructorParameters<typeof Attached>[0] = {
      changed: () => this.render(),
      toast: (m) => this.setToast(m),
      show: (path, group, pictures) => ctx.openImage?.(path, group, pictures),
      openFile: (path) => osDesktop.openFile(path),
      media: () => ({ preview, images }),
    };
    this.attached = new Attached(host);
    this.cards = new FileCards(host);
    // What was typed before (the last run, a crash or an update's restart): every chat's draft and recipient.
    const kept = draftsFrom(ctx.kv?.get(DRAFTS_KEY) ?? null);
    this.drafts = kept.drafts;
    this.toAi = kept.toAi;
    this.draftsKept = draftsJson(this.drafts, this.toAi);
    const b = this.bus;
    b.side = this.sideModel;
    b.attach_files = this.fileModel;
    b.list = this.listModel;
    b.msgs = this.msgModel;
    b.anim_frames = this.gifs.frames;
    const on = (name: string, f: Cb): void => {
      b[name] = f;
    };
    on("all_people", () => {
      this.keepPlace();
      this.stopAudio();
      this.leaveSr();
      this.ui.open = null;
      this.ui.allActive = true;
      this.chat = null;
      this.render();
    });
    on("open_person", ((id: string, section: string, store: string) => void this.openPerson(id, section, store)) as Cb);
    on("open_sr", ((ref: string) => this.openSiteRequest(ref)) as Cb);
    on("sr_menu", ((ref: string, x: number, y: number) => this.siteRequestMenu(ref, x, y)) as Cb);
    on("sr_close", () => {
      this.leaveSr();
      this.ui.allActive = true;
      this.render();
    });
    on("sr_status_menu", ((x: number, y: number) => this.srStatusMenu(x, y)) as Cb);
    on("sr_copy", () => {
      const p = this.sr?.pane;
      if (p) void clipboard.copyText(p.url).then(() => this.setToast(`Link to ${p.ref} copied`), () => this.setToast("The link could not be copied."));
    });
    on("sr_retry", () => void this.loadSr());
    on("sr_open_image", ((owner: string, i: number) => void this.srOpenImage(owner, i)) as Cb);
    on("sr_open_file", ((owner: string, i: number) => {
      const f = this.srFilesOf(owner).filter((x) => !x.image)[i];
      if (f) ctx.openExternal(f.url);
    }) as Cb);
    // SpokPay's Clients / Leads fold as stores do, but start open (kept in `closed`)
    on("toggle_store", ((id: string) => this.toggle(id.startsWith("spokpay:") ? this.ui.closed : this.ui.stores, id)) as Cb);
    on("toggle_section", ((sec: string) => (sec.startsWith("settled:") ? this.toggle(this.ui.settledOpen, sec.slice(8)) : this.toggle(this.ui.closed, sec))) as Cb);
    on("section_menu", ((sec: string, x: number, y: number) => void this.sectionMenu(sec, x, y)) as Cb);
    // a section's head dragged onto another's: it takes that one's place (kept in folds.json)
    on("section_drop", ((from: string, to: string) => {
      b.drag_sec = "";
      b.drag_over = "";
      this.moveSectionTo(from, to);
    }) as Cb);
    on("row_menu", ((id: string, sec: string, store: string, x: number, y: number) => this.rowMenu(id, sec, store, x, y)) as Cb);
    on("store_menu", ((id: string, x: number, y: number) => this.storeMenu(id, x, y)) as Cb);
    on("edited_query", ((q: string) => {
      this.query = q;
      this.render();
    }) as Cb);
    on("add_friend", () => this.addFriend());
    on("close_chat", () => {
      this.keepPlace();
      this.stopAudio();
      this.ui.open = null;
      this.chat = null;
      this.render();
    });
    // the composer is the person chats' own: in a site request's pane it writes to the store (or to the AI about it)
    on("send", () => void (this.sr ? this.srSend() : this.send()));
    on("typing", () => this.typing());
    on("older", () => void this.older());
    on("anim_seen", ((off: string, on: string) => this.gifs.seen(off, on)) as Cb);
    on("pane_up", () => setTimeout(() => this.comeBack(), 0));
    on("jump_reply", ((id: string) => void this.jumpReply(id)) as Cb);
    on("all_stores", () => {
      this.storesAll = this.ui.open?.id ?? "";
      this.render();
    });
    on("toggle_panel", () => {
      this.panelOpen = !this.panelOpen;
      if (this.panelOpen) void this.loadPanel();
      this.render();
    });
    on("account_menu", ((x: number, y: number) => this.accountMenu(x, y)) as Cb);
    on("msg_menu", ((id: string, x: number, y: number) => this.msgMenu(id, x, y)) as Cb);
    on("open_file", ((id: string, i: number) => void this.openFile(id, i)) as Cb);
    on("open_card", ((id: string, i: number) => void this.openCard(id, i)) as Cb);
    b.mention_rows = [];
    on("mention_check", () => this.mentionCheck());
    on("mention_pick", ((id: string) => this.mentionPick(id)) as Cb);
    on("mention_nav", ((k: string) => this.mentionNav(k)) as Cb);
    on("open_image", ((id: string, i: number) => void this.openImage(id, i)) as Cb);
    on("ai_image", ((id: string, i: number) => this.openAiImage(id, i)) as Cb);
    // an AI answer's file card: open it (Hub's viewer or the system's app), or Download it as the main chat does
    on("ai_file", ((key: string) => this.cards.openKey(key)) as Cb);
    on("ai_download", ((path: string) => (ctx.downloadFile ? ctx.downloadFile(path) : this.setToast("Update Hub to download files here"))) as Cb);
    on("attach", () => void this.attach());
    // the composer's emoji picker: the smiley button, a tab, the search, a pick (into the draft at its cursor)
    b.emoji_cats = [{ icon: "🕘", label: "Recent" }, ...emojiCategories().map((c) => ({ icon: c.icon, label: c.label }))];
    on("emoji_toggle", ((x: number, y: number) => this.emojiToggle(x, y)) as Cb);
    on("emoji_tab", ((i: number) => {
      this.emojiTab = i;
      b.emoji_query = "";
      this.emojiGrid();
    }) as Cb);
    on("emoji_search", ((q: string) => this.emojiGrid(q)) as Cb);
    on("emoji_pick", ((e: string) => this.emojiPick(e)) as Cb);
    on("emoji_first", () => {
      const q = String(b.emoji_query ?? "");
      const first = q.trim() ? searchEmoji(q, 1)[0] : this.emojiList(this.emojiTab)[0];
      if (first) this.emojiPick(first.e);
    });
    // Ctrl+V / Shift+Insert in the composer: a picture on the clipboard joins the message (the text pastes as usual)
    on("paste", () => void this.pasteImage());
    on("remove_attached", ((i: number) => {
      const f = this.curFiles[i];
      if (f === undefined) return;
      this.curFiles = this.curFiles.filter((x, j) => j !== i || x !== f);
      this.render();
    }) as Cb);
    // a tile clicked: the lightbox browses the pictures and videos attached; the rest opens in the system's app
    on("open_attached", ((i: number) => {
      void this.attached.open([...this.curFiles], i);
    }) as Cb);
    on("play_attached", ((i: number) => {
      // one at a time: a bubble's audio pauses
      if (!this.attached.sounds && this.audioSt?.playing) void this.audioCall("pause");
      this.attached.play(this.curFiles[i]);
    }) as Cb);
    on("set_to", ((to: string) => this.setTo(to === "ai")) as Cb);
    on("cancel_forward", () => {
      this.forwarded = null;
      this.render();
    });
    on("open_ai_chat", () => {
      const id = this.sr ? this.sr.pane?.aiChat : this.chat?.aiChat;
      if (id) this.ctx.openChat?.(id);
    });
    on("msg_unread", ((id: string) => this.markUnread(id)) as Cb);
    on("card_act", ((id: string, act: string) => void this.cardAct(id, act)) as Cb);
    on("cancel_reply", () => {
      this.replyTo = null;
      this.render();
    });
    on("toggle_ai", () => this.setTo(!this.aiMode));
    on("save_notes", ((text: string) => void this.saveNotes(text)) as Cb);
    on("open_url", ((url: string) => ctx.openExternal(url)) as Cb);
    on("copy_url", ((url: string) => void clipboard.copyText(url).then(() => this.setToast("Link copied"), () => this.setToast("The link could not be copied."))) as Cb);
    // markdown.slint also reports selections ("sel:…") and keys ("scroll:…"): only web and mail links open
    on("md_link", ((url: string) => {
      if (/^(https?:|mailto:)/i.test(url)) ctx.openExternal(url);
    }) as Cb);
    on("use_draft", ((text: string) => this.useDraft(text)) as Cb);
    on("ai_fold", ((id: string) => {
      this.aiFold.set(id, !this.foldedNow.has(id));
      this.render();
    }) as Cb);
    on("menu_pick", ((id: string) => this.pick(id)) as Cb);
    on("menu_hover", ((id: string, y: number) => this.menuHover(id, y)) as Cb);
    on("menu_close", () => {
      b.menu_open = false;
      b.sub_open = false;
    });
    on("dialog_ok", () => void this.okDialog());
    on("fp_edited", ((t: string) => {
      b.fp_can_send = t.trim() !== "";
    }) as Cb);
    on("fp_toggle", () => this.fwdToggle());
    on("fp_search", ((q: string) => {
      const f = this.fwd;
      if (!f) return;
      f.query = q;
      f.hi = pickable(pickerRows(f.projects, q, f.selected))[0]?.id ?? "";
      this.renderFwd();
    }) as Cb);
    on("fp_pick", ((id: string) => this.fwdPick(id)) as Cb);
    on("fp_key", ((k: string) => {
      const f = this.fwd;
      if (!f) return;
      if (k === "escape") return this.fwdClosePicker();
      if (k === "enter") return f.hi ? this.fwdPick(f.hi) : undefined;
      f.hi = stepPick(pickerRows(f.projects, f.query, f.selected), f.hi, k === "up" ? -1 : 1);
      this.renderFwd();
    }) as Cb);
    on("dialog_cancel", () => this.closeDialog());
    on("deal_edited", () => this.dealEdited());
    on("chip", ((id: string) => {
      // Add contact's platform: one at a time
      if (b.dialog === "contact") return this.renderContactKind(id);
      this.chipState.set(id, !this.chipState.get(id));
      this.renderChips();
    }) as Cb);
    on("color", ((id: string) => {
      this.colorPick = id;
      this.renderColors();
    }) as Cb);
    on("add_person", () => this.personDialog(null));
    on("prev", () => this.step(-1));
    on("next", () => this.step(1));
    on("toast_act", () => {
      const f = this.toastAction;
      this.setToast("");
      f?.();
    });
    on("audio_toggle", ((id: string) => void this.audioToggle(id)) as Cb);
    on("audio_seek", ((id: string, f: number) => void this.audioSeek(id, f)) as Cb);
    on("audio_speed", () => void this.audioSpeed());
    on("audio_transcribe", ((id: string) => void this.audioTranscribe(id)) as Cb);
    on("pick_toggle", ((id: string) => {
      if (this.picks.has(id)) this.picks.delete(id);
      else this.picks.add(id);
      this.renderPicks();
    }) as Cb);
    on("pick_query", ((q: string) => {
      this.pickQ = q;
      this.renderPicks();
    }) as Cb);
    on("unlink", ((id: string) => {
      const open = this.ui.open;
      if (open) this.unlinkDialog(open.id, id);
    }) as Cb);
    on("panel_menu", ((x: number, y: number) => {
      const open = this.ui.open;
      if (open) this.panelMenu(open.id, x, y);
    }) as Cb);
    ctx.onChanged(() => void this.refresh());
  }

  // ---------- data ----------

  async start(): Promise<void> {
    this.started = (async () => {
      await this.loadFolds();
      await this.refresh();
    })();
    await this.started;
    void this.loop();
  }

  // ---------- kept across starts ----------

  /** The composer's draft went into its map, and the maps to kv half a second later (a burst of keys writes once). */
  private draftsChanged(): void {
    if (this.draftsTimer) return;
    this.draftsTimer = setTimeout(() => {
      this.draftsTimer = null;
      this.keepDrafts();
    }, 500);
  }

  private keepDrafts(): void {
    const k = this.composerKey();
    if (k) this.drafts.set(`${k}:${this.aiMode ? "ai" : "person"}`, String(this.bus.draft ?? ""));
    for (const [key, v] of this.drafts) if (v === "") this.drafts.delete(key);
    const json = draftsJson(this.drafts, this.toAi);
    if (json === this.draftsKept) return;
    this.draftsKept = json;
    this.ctx.kv?.setLater(DRAFTS_KEY, json);
  }

  /** Where the tab is (TabUi.snapshot): the page, the open chat or request, the composer in full, the scroll. */
  snapshot(): PersonsSnap {
    this.keepDrafts();
    const b = this.bus;
    this.keepPlace();
    return {
      open: this.ui.open ? { ...this.ui.open } : null,
      allActive: this.ui.allActive,
      sr: this.sr?.ref ?? null,
      query: this.query,
      panelOpen: this.panelOpen,
      sideHidden: b.side_hidden === true,
      aiMode: this.aiMode,
      draft: String(b.draft ?? ""),
      cursor: Number(b.draft_cursor) || 0,
      subject: String(b.subject ?? ""),
      replyTo: this.replyTo ? { ...this.replyTo } : null,
      forwarded: this.forwarded ? { ...this.forwarded } : null,
      files: [...this.files],
      aiFiles: [...this.aiFiles],
      srFiles: [...this.srFiles],
      places: [...this.places].slice(-200),
    };
  }

  /** Back where a snapshot left it: the page before the first data is read (no flash of All people), then the chat,
   *  its composer as it was (recipient, text, cursor, reply, files) and its place in the conversation. */
  async restore(v: unknown): Promise<void> {
    const s = personsSnapFrom(v);
    if (!s) return;
    const b = this.bus;
    this.query = s.query;
    b.query = s.query;
    this.panelOpen = s.panelOpen;
    b.side_hidden = s.sideHidden;
    for (const [k, pl] of s.places) if (!this.places.has(k)) this.places.set(k, pl);
    await this.started;
    if (!this.alive) return;
    const there = (id: string): boolean => this.state?.people.some((p) => p.id === id) ?? false;
    if (s.sr) this.openSiteRequest(s.sr);
    else if (s.open && there(s.open.id)) await this.openPerson(s.open.id, s.open.section, s.open.store);
    else {
      this.render();
      return;
    }
    if (s.aiMode !== this.aiMode) this.setTo(s.aiMode);
    const exist = (fs: string[]): string[] => fs.filter((f) => existsSync(f));
    this.files = exist(s.files);
    this.aiFiles = exist(s.aiFiles);
    this.srFiles = exist(s.srFiles);
    this.replyTo = s.replyTo;
    this.forwarded = s.forwarded;
    b.draft = s.draft;
    b.subject = s.subject;
    if (s.cursor >= 0) {
      const at = Math.min(s.cursor, Buffer.byteLength(s.draft));
      b.draft_cursor = at;
      b.draft_anchor = at;
      b.cursor_to = at;
      b.cursor_rev = (Number(b.cursor_rev) || 0) + 1;
    }
    if (s.draft !== "") this.focusField();
    this.render();
    const k = this.chatKey();
    const pl = this.places.get(k);
    if (!pl || pl.end || !this.ui.open) return;
    // The row it was at may be in an older page: those are read again, then the chat goes back to it.
    for (let i = 0; i < 40; i++) {
      if (!this.chat) await new Promise((r) => setTimeout(r, 50));
      const c = this.chat;
      if (this.chatKey() !== k) return;
      if (!c || c.messages.length === 0 || c.messages.some((m) => m.id === pl.id) || !c.more) break;
      await this.fetchOlder();
    }
    if (this.chat && this.chatKey() === k) setTimeout(() => this.chat && this.chatKey() === k && this.placeOpened(this.chat), 30);
  }

  /** Long-poll: the engine answers when its rev moves (or after 25 s). */
  private async loop(): Promise<void> {
    while (this.alive) {
      try {
        const rev = this.state?.rev ?? 0;
        const r = await this.ctx.call("GET", "v1/persons/state", { rev: String(rev) });
        if (r.status === 200) this.applyState(r.body as StateJson);
        else await new Promise((res) => setTimeout(res, 2000));
      } catch {
        await new Promise((res) => setTimeout(res, 2000));
      }
    }
  }

  private async refresh(): Promise<void> {
    try {
      const r = await this.ctx.call("GET", "v1/persons/state");
      if (r.status === 200) this.applyState(r.body as StateJson);
      else this.bus.note = String((r.body as { error?: string } | null)?.error ?? `Persons answered ${r.status}`);
    } catch (e) {
      this.bus.note = e instanceof Error ? e.message : String(e);
    }
  }

  private applyState(s: StateJson): void {
    if (s.loading) return;
    const before = this.state;
    this.state = s;
    if (s.audio !== undefined) this.applyAudio(s.audio ?? null);
    if (this.ui.open && !s.people.some((p) => p.id === this.ui.open?.id)) {
      this.ui.open = null;
      this.chat = null;
    }
    // a WhatsApp link by QR code: its code in a dialog
    const linking = s.connections.find((c) => c.kind === "whatsapp" && c.status === "signing-in");
    if (linking && (this.bus.dialog === "" || this.bus.dialog === "qr")) void this.showQr(linking.qr, linking.id);
    else if (!linking && this.bus.dialog === "qr") {
      this.dialogCancel = null; // signed in (or gave up): nothing to cancel
      this.closeDialog();
    }
    this.render();
    // the open request follows its row in the list (a message, a move)
    const sr = this.sr;
    if (sr) {
      const was = before?.siteRequests?.rows.find((r) => r.ref === sr.ref);
      const now = s.siteRequests?.rows.find((r) => r.ref === sr.ref);
      if (now && was && now.at !== was.at && now.at > (sr.pane?.lastActivityAt ?? 0)) void this.loadSr();
    }
    // the open chat follows its person's row (a message, typing, presence)
    const open = this.ui.open;
    if (open) {
      const was = before?.people.find((p) => p.id === open.id);
      const now = s.people.find((p) => p.id === open.id);
      if (JSON.stringify(was?.rows) !== JSON.stringify(now?.rows) || before?.rev !== s.rev) void this.loadChat(false);
    }
  }

  private person(id: string): PersonJson | undefined {
    return this.state?.people.find((p) => p.id === id);
  }

  private async api(method: string, path: string, body?: unknown, query?: Record<string, string>): Promise<{ status: number; body: Record<string, unknown> }> {
    const r = await this.ctx.call(method, `v1/persons/${path}`, query, body);
    return { status: r.status, body: (r.body ?? {}) as Record<string, unknown> };
  }

  // ---------- rendering ----------

  private render(): void {
    // Every change of the composer (a send that empties it, a switch, a reply) is a render: the drafts go to kv after.
    this.draftsChanged();
    if (this.renderQueued) return;
    this.renderQueued = true;
    queueMicrotask(() => {
      this.renderQueued = false;
      // one person's odd data must never end the window: a throw here would be an uncaught exception
      try {
        this.draw();
      } catch (e) {
        console.error(`hub: persons: drawing the page failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
        this.bus.note = `Couldn't draw this page: ${e instanceof Error ? e.message : String(e)}`;
      }
    });
  }

  private rowJs(r: Row): Record<string, unknown> {
    const px = r.avatarPath ? this.pics.get(r.avatarPath, r.kind === "store" ? 48 : 96) : null;
    return {
      kind: r.kind,
      id: r.id,
      section: r.section,
      store: r.store,
      name: r.name,
      initials: r.initials,
      color: r.color,
      avatar: px ?? NO_PX,
      has_avatar: !!px,
      presence: r.presence,
      status: r.status,
      tone: r.tone,
      channel: r.channel,
      time: r.time,
      unread: r.unread,
      typing: r.typing,
      owner: r.owner,
      active: r.active,
      expanded: r.expanded,
      count: r.count,
      depth: r.depth,
      dim: r.dim,
      tip: r.tip,
    };
  }

  private draw(): void {
    const b = this.bus;
    const s = this.state;
    if (!s) {
      b.view = "loading";
      return;
    }
    syncRows(this.sideModel, sideRows(s, this.ui).map((r) => this.rowJs(r)), sameRow);
    b.unread_total = s.unread;
    // the Persons tab's count in the tab row, at once (the window also reads it every 3 s from any tab)
    const tabsBus = Reflect.get(this.ctx.win, "TabsBus") as { persons_unread: number } | undefined;
    if (tabsBus && typeof s.unread === "number" && tabsBus.persons_unread !== s.unread) tabsBus.persons_unread = s.unread;
    const off = s.connections.filter((c) => c.status === "signed-out");
    b.note = off.length ? `${off.map((c) => `${SECTION_LABEL[c.section]} ${KIND_LABEL[c.kind]}`).join(", ")} signed out` : "";
    if (this.sr && this.ui.srOpen === this.sr.ref) {
      b.view = "sr";
      this.drawSr();
      return;
    }
    if (!this.ui.open || !this.chat) {
      b.view = this.ui.open ? "chat" : "list";
      const rows = listRows(s, this.query, this.ui.open);
      syncRows(this.listModel, rows.map((r) => this.rowJs(r)), sameRow);
      b.list_title = "All people";
      b.list_sub = this.query ? `${rows.length} of ${s.people.length} match “${this.query}”` : `${s.people.length} ${s.people.length === 1 ? "person" : "people"}`;
      if (!this.ui.open) return;
    }
    b.view = "chat";
    this.drawChat();
    this.drawPanel();
  }

  private drawChat(): void {
    const b = this.bus;
    const c = this.chat;
    if (!c) {
      b.c_loading = true;
      b.c_typing = "";
      syncKeyed(this.msgModel, this.msgKeys, [], []);
      this.gifs.keep(new Set());
      return;
    }
    const pp = c.person;
    const px = this.pics.get(pp.avatarPath, 96);
    b.c_name = pp.name;
    b.c_initials = pp.initials;
    b.c_color = pp.color;
    b.c_avatar = px ?? NO_PX;
    b.c_has_avatar = !!px;
    b.c_presence = pp.presence ?? "";
    b.c_status = c.typing ? (c.typing === "recording" ? "recording audio…" : "typing…") : pp.status?.text ?? "";
    b.c_tone = c.typing ? "green" : pp.status?.tone ?? "";
    b.c_typing = c.typing === "typing" || c.typing === "recording" ? typingLine(pp.name, c.typing) : "";
    b.c_channel = c.account?.kind ?? "";
    // the chat the composer sends on; with two of a kind (a linked person's other number) it says which
    b.c_account = c.account ? (c.account.to && c.account.to.includes(" · ") && c.account.to !== c.account.label ? `${c.account.label} → ${c.account.to.split(" · ").slice(1).join(" · ")}` : c.account.label) : "No channel";
    b.c_accounts = c.accounts.length > 1;
    b.c_elsewhere = unreadElsewhere(c);
    b.c_friend = friendButton(c.relation ?? null);
    b.c_gmail = c.account?.kind === "gmail";
    b.c_connected = !!c.account?.connected;
    const all = this.allRows(c);
    const start = windowStart(all, this.drawn);
    this.drawn = drawnIds(all, start);
    // more above: older rows not drawn yet, or older pages the engine has
    b.c_more = c.more || start > 0;
    b.c_loading = !!this.olderBusy;
    b.c_empty = c.account ? "No messages yet." : noChannelNote(c.noDiscord);
    // the composer (Person Hub's): who it goes to, the reply / forward, the subject of a first email, the files
    const aiOn = c.aiOn !== false;
    if (!aiOn) this.aiMode = false;
    const kind = c.account?.kind ?? "";
    const blocked = blockedNote({ noDiscord: c.noDiscord, hasAccount: !!c.account, hasPeer: !!c.peer, connected: !!c.account?.connected, kind, error: c.account?.error });
    b.c_ai_on = aiOn;
    b.c_can_send = !blocked;
    b.c_blocked = blocked ?? "";
    b.c_need_subject = kind === "gmail" && c.messages.length === 0 && c.outgoing.length === 0 && !blocked;
    b.c_hint = composerHint({ toAi: this.aiMode, forwarded: !!this.forwarded, name: pp.name, kind, me: kind === "gmail" ? c.account?.label.replace(/^Gmail · /, "").replace(/^Gmail$/, "") ?? "" : kind === "discord" ? (c.from ?? "").replace(/^Discord( · )?/, "") : kind === "whatsapp" || kind === "instagram" || kind === "tiktok" ? (c.account?.label ?? "").replace(/^(WhatsApp|Instagram|TikTok)( · )?/, "") : "" });
    b.has_ai_chat = !!c.aiChat;
    b.reply_name = this.aiMode ? "" : this.replyTo?.name ?? "";
    b.reply_text = this.aiMode ? "" : oneLine(this.replyTo?.text ?? "");
    b.fwd_name = this.aiMode && this.forwarded ? this.forwarded.name : "";
    b.fwd_text = this.aiMode && this.forwarded ? oneLine(this.forwarded.text) : "";
    this.paintAttached(b);
    b.ai_mode = this.aiMode;
    b.panel = this.panelOpen;
    this.countArrived(c);
    const rows = aiFolds(all.slice(start), this.aiFold);
    this.foldedNow = new Set(rows.filter((r) => r.folded).map((r) => r.id));
    this.keepParts(rows);
    this.askPreviews(c, rows);
    const js = rows.map((r) => this.msgJs(r));
    // pictures (`images[].image`) compare by identity: never serialised (see sameRow)
    const end = this.msgKeys.at(-1);
    syncKeyed(this.msgModel, this.msgKeys, js, rows.map((r) => this.sentAs.get(r.id) ?? r.id), sameRow);
    this.gifs.keep(new Set(rows.map((r) => r.id)));
    this.trimSoon(end !== this.msgKeys.at(-1));
    // the row the pane holds still is gone: it picks another
    const held = String(b.c_held_id ?? "");
    if (held && !rows.some((r) => r.id === held)) b.c_hold_rev = (Number(b.c_hold_rev) || 0) + 1;
  }

  private allRows(c: ChatJson): MsgRow[] {
    return chatRows(c, Date.now(), this.gone, this.sentAs);
  }

  /** A chat at its end, with many rows drawn (a long talk, older ones scrolled through): a moment after it's still,
   *  back to its newest ones. Those that go are far above the view, which stays at its end. */
  private trimSoon(moved: boolean): void {
    if (this.drawn.length <= 2 * CHAT_PAGE) return;
    if (this.trimTimer) {
      if (!moved) return;
      clearTimeout(this.trimTimer);
    }
    this.trimTimer = setTimeout(() => {
      this.trimTimer = null;
      if (!this.alive || this.olderBusy || this.bus.c_at_bottom === false) return;
      this.drawn = [];
      this.render();
    }, 1200);
  }

  /** The files the composer on screen sends with its next message: the AI's, a site request's reply's or the person's. */
  private get curFiles(): string[] {
    return this.aiMode ? this.aiFiles : this.sr ? this.srFiles : this.files;
  }
  private set curFiles(v: string[]) {
    if (this.aiMode) this.aiFiles = v;
    else if (this.sr) this.srFiles = v;
    else this.files = v;
  }

  /** The composer's attachments in the shared strip. No image numbers: those are for prompts. */
  private paintAttached(b: Bus): void {
    const list = this.curFiles;
    b.attached = list.map((f) => basename(f)).join(", ");
    const items = this.attached.items(list, [this.files, this.aiFiles, this.srFiles], false);
    syncRows(this.fileModel, items, sameFile);
    b.attach_tiles = items.filter((f) => f.tile).length;
  }

  private attachPaths = new Map<string, string | null>();
  /** Video posters by their route (null: asked for, or none). */
  private posters = new Map<string, string | null>();
  /** Videos being downloaded for the viewer (their tiles spin), by file route. */
  private videoLoading = new Set<string>();
  /** Downloads asked of the engine and not answered yet, by file route (a click joins the preview's). */
  private fetching = new Map<string, Promise<{ path: string | null; error: string }>>();
  /** The AI answers the user folded (true) or opened (false) with their chevron, by row id: kept for the session. */
  private aiFold = new Map<string, boolean>();
  /** The answers folded on screen now (what a chevron click turns around). */
  private foldedNow = new Set<string>();
  /** Each AI answer's parts for its bubble, by row id, while its text stays the same (a streaming one is redone). */
  private aiParts = new Map<string, { key: string; parts: PPartData[]; media: AiMediaJson[]; files: AiFileJson[] }>();

  private partsOf(r: MsgRow): PPartData[] {
    if (r.kind !== "ai") return [];
    const key = JSON.stringify(r.parts);
    const had = this.aiParts.get(r.id);
    if (had?.key === key) return this.withMedia(had.parts, had.media, had.files);
    const owner = `persons-${r.id}`;
    releaseBlocks(owner);
    const parts = aiSlintParts(r.parts, owner);
    const list = aiMedia(r.parts);
    const files = aiFiles(r.parts);
    this.aiParts.set(r.id, { key, parts, media: list, files });
    return this.withMedia(parts, list, files);
  }

  /** An answer's picture tiles with their pixels once they're read (and their own shape when the file didn't say), and
   *  its files' cards as the main chat draws them. */
  private withMedia(parts: PPartData[], list: readonly AiMediaJson[], files: readonly AiFileJson[]): PPartData[] {
    if (!list.length && !files.length) return parts;
    return parts.map((p) => {
      if (p.has_file) {
        const f = files[p.pic.at];
        return f ? { ...p, file: this.cards.card({ key: `ai-file:${f.path}`, name: f.name, size: f.size ?? null, path: f.path, download: true }, this.aiFrom) } : p;
      }
      const m = p.has_pic ? list[p.pic.at] : undefined;
      const px = m ? this.aiPic(m) : null;
      return m && px ? { ...p, pic: picTile(m, p.pic.at, px) } : p;
    });
  }

  /** An AI answer's attached files: their kept copies in the chat's uploads on this PC (media's files.ts), as the main
   *  chat finds them (its copy may still be under way). */
  private readonly aiFrom: FileFrom = {
    here: (f) => (f.path && mediaFiles.servable(f.path) && existsSync(f.path) ? f.path : null),
    fetch: async (f) => (f.path && mediaFiles.servable(f.path) && (await mediaFiles.fileWait(f.path)) ? { path: f.path, error: "" } : { path: null, error: "it's no longer on this PC" }),
  };

  /** Video posters of AI answers by the video's path (null: being made, or none). */
  private aiPosters = new Map<string, string | null>();
  /** Pictures of AI answers still downloading (an https one into Hub's media cache): drawn again once they're here. */
  private aiWaits = new Set<string>();

  /** An AI answer's picture (a video's poster) here: the file it names, else Hub's kept copy of it (`located`). */
  private aiPic(m: AiMediaJson): ReturnType<Pictures["get"]> {
    let src: string | null = media.located(m.path);
    if (m.kind === "video") {
      const known = this.aiPosters.get(src);
      if (known === undefined) {
        this.aiPosters.set(src, null);
        const video = src;
        void media
          .poster(video)
          .catch(() => null)
          .then((p) => {
            this.aiPosters.set(video, p);
            if (p) this.render();
          });
      }
      src = known ?? null;
    } else if (!existsSync(src) && !this.aiWaits.has(src)) {
      const path = src;
      this.aiWaits.add(path);
      void media.waitFor(path, 120_000).then(() => {
        if (existsSync(path)) this.render();
      });
    }
    return src ? this.pics.get(src, 640) : null;
  }

  /** A picture or video of an AI answer was clicked: Hub's viewer, browsing every picture and video of that answer. */
  private openAiImage(id: string, i: number): void {
    const list = this.aiParts.get(id)?.media ?? [];
    const paths = list.map((m) => media.located(m.path));
    const path = paths[i];
    if (!path || !existsSync(path)) {
      this.setToast(list[i]?.kind === "video" ? "Couldn't open that video" : "Couldn't open that picture");
      return;
    }
    const here = paths.filter((p) => existsSync(p));
    this.ctx.openImage?.(path, here, here.filter((p) => !media.isVideo(p)));
  }

  /** Forgets the parts of answers no longer shown (another chat open). */
  private keepParts(rows: readonly MsgRow[]): void {
    const shown = new Set(rows.map((r) => r.id));
    for (const id of this.aiParts.keys()) {
      if (shown.has(id)) continue;
      releaseBlocks(`persons-${id}`);
      this.aiParts.delete(id);
    }
  }

  /** A draft from the AI's answer into the composer, to send to the person. */
  private useDraft(text: string): void {
    this.setTo(false);
    this.bus.draft = text;
    this.draftsChanged();
    this.render();
  }

  /** The chat's key for what the composer remembers (recipient, drafts). */
  private chatKey(): string {
    const o = this.ui.open;
    return o ? `${o.id}:${o.section}` : "";
  }

  /** What the composer remembers its recipient and drafts by: the open chat, or `sr:<ref>` in a site request's pane. */
  private composerKey(): string {
    return this.sr ? `sr:${this.sr.ref}` : this.chatKey();
  }

  /** Switches the composer between the person and their AI, each with its own draft. */
  private setTo(ai: boolean): void {
    const k = this.composerKey();
    if (!k || ai === this.aiMode) return;
    this.drafts.set(`${k}:${this.aiMode ? "ai" : "person"}`, String(this.bus.draft ?? ""));
    this.mentionClose();
    this.aiMode = ai;
    this.toAi.set(k, ai);
    this.bus.draft = this.drafts.get(`${k}:${ai ? "ai" : "person"}`) ?? "";
    this.draftsChanged();
    if (ai) this.typingAt = 0;
    this.focusField();
    this.render();
  }

  private emojiTab = 0;
  private emojiRecent: string[] = [];

  /** The smiley button: the picker opens over it (Recent first, or the tab left last), or closes back to the field. */
  private emojiToggle(x: number, y: number): void {
    const b = this.bus;
    if (b.emoji_open) {
      b.emoji_open = false;
      this.focusField();
      return;
    }
    b.emoji_x = x;
    b.emoji_y = y;
    b.emoji_query = "";
    this.emojiGrid();
    b.emoji_open = true;
  }

  /** A tab's emoji (0: Recent, then Unicode's groups). */
  private emojiList(tab: number): EmojiEntry[] {
    if (tab > 0) return emojiCategories()[tab - 1]?.items ?? [];
    const names = new Map(emojiCategories().flatMap((c) => c.items.map((x) => [x.e, x.name] as const)));
    const list = [...this.emojiRecent, ...RECENT_START.filter((e) => !this.emojiRecent.includes(e))].slice(0, 4 * EMOJI_COLS);
    return list.map((e) => ({ e, name: names.get(e) ?? "" }));
  }

  /** The grid: what the search finds, else the tab's emoji. */
  private emojiGrid(q = ""): void {
    const b = this.bus;
    const found = q.trim() ? searchEmoji(q) : null;
    b.emoji_cat = found ? -1 : this.emojiTab;
    b.emoji_rows = emojiRows(found ?? this.emojiList(this.emojiTab), EMOJI_COLS).map((cells) => ({ cells }));
    b.emoji_empty = found ? "No emoji found" : "";
    b.emoji_rev = (Number(b.emoji_rev) || 0) + 1;
  }

  /** An emoji into the draft where the field's cursor is (over its selection); the picker closes, the field has the
   *  focus with the cursor after the emoji. */
  private emojiPick(e: string): void {
    const b = this.bus;
    const r = insertAt(String(b.draft ?? ""), Number(b.draft_anchor) || 0, Number(b.draft_cursor) || 0, e);
    b.draft = r.text;
    b.draft_cursor = r.cursor;
    b.draft_anchor = r.cursor;
    b.cursor_to = r.cursor;
    b.cursor_rev = (Number(b.cursor_rev) || 0) + 1;
    this.emojiRecent = [e, ...this.emojiRecent.filter((x) => x !== e)].slice(0, 4 * EMOJI_COLS);
    b.emoji_open = false;
    b.emoji_query = "";
  }

  /** The Blox Survivors game's icon (bundled, 64×64 RGBA); null until read, or if it can't be. */
  private bloxPx: Pixels | null | undefined;
  private bloxIcon(): Pixels | null {
    if (this.bloxPx === undefined) {
      this.bloxPx = null;
      void Bun.file(bloxIconFile)
        .bytes()
        .then((bytes) => {
          const side = Math.sqrt(bytes.length / 4);
          if (!Number.isInteger(side)) return;
          this.bloxPx = { width: side, height: side, data: new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.byteLength) };
          this.render();
        }, () => {});
    }
    return this.bloxPx;
  }

  /** A picture from the web (a Discord emoji), through the engine's picture cache; null until it's here. */
  private urlPic(url: string, cap: number): Pixels | null {
    const f = this.attachPaths.get(url);
    if (f === undefined) {
      this.attachPaths.set(url, null);
      void this.ctx.call("GET", "v1/persons/img/url", { u: url, path: "1" }).then((r) => {
        const path = r.status === 200 ? (r.body as { path?: string }).path ?? null : null;
        this.attachPaths.set(url, path);
        if (path) this.render();
      }, () => {});
    }
    return f ? this.pics.get(f, cap) : null;
  }

  /** A message's text as drawn: Discord's custom emoji as pictures in it, or 1-3 emoji alone drawn big. */
  private emojiJs(r: MsgRow, text = r.text): { text: string; emojis: Record<string, unknown>[]; jumbo: Record<string, unknown>[] } {
    if ((r.kind !== "msg" && r.kind !== "out") || r.toAi || !text) return { text, emojis: [], jumbo: [] };
    const big = jumboEmoji(text);
    if (big) {
      const jumbo = big.map((j) => {
        if (j.kind === "unicode") return { image: NO_PX, has_image: false, custom: false, text: j.text, name: "", from: 0, to: 0 };
        const px = this.urlPic(customEmojiUrl(j, 96), 96);
        return { image: px ?? NO_PX, has_image: !!px, custom: true, text: "", name: j.name, from: 0, to: 0 };
      });
      return { text, emojis: [], jumbo };
    }
    const lay = inlineLayout(text);
    const emojis = lay.emojis.map((e) => {
      const px = this.urlPic(customEmojiUrl(e), 48);
      return { image: px ?? NO_PX, has_image: !!px, custom: true, text: "", name: e.name, from: e.from, to: e.to };
    });
    return { text: lay.text, emojis, jumbo: [] };
  }

  /** The composer's field takes the focus (Person Hub's switchTo / startReply). */
  private focusField(): void {
    this.bus.focus_rev = (Number(this.bus.focus_rev) || 0) + 1;
  }

  private msgJs(r: MsgRow): Record<string, unknown> {
    const images = r.images.map((t, i) => {
      if (t.video) {
        const poster = this.posterPath(t);
        const px = poster ? this.pics.get(poster, 640) : null;
        return { image: px ?? NO_PX, x: t.x, y: t.y, w: t.w, h: t.h, video: true, dur: t.gif ? "GIF" : (t.dur ?? ""), loading: this.videoLoading.has(t.url), at: t.at ?? i, tip: "", anim: 0 };
      }
      const known = t.embed ? this.embedPath(t.url) : this.localPath(t.url);
      // HEIC, BMP and the like: an ffmpeg still of it (the decoder can't read them)
      const src = known && t.still ? this.cards.still(known, filekind.fileType("x.heic")) : known;
      const px = src ? this.pics.get(src, 640) : null;
      // a GIF plays (its first frame drawn until it's read)
      const anim = t.gif && px ? this.gifs.slot(src, GIF_PX, r.id) : 0;
      return { image: px ?? NO_PX, x: t.x, y: t.y, w: t.w, h: t.h, video: false, dur: "", loading: false, at: t.at ?? i, tip: "", anim };
    });
    const files = r.files.map((f) => this.cards.card(this.cardFile(f), this.fromEngine));
    // stickers: the picture (asked for once; a chip with the name when there's none or it couldn't be had)
    const stickers = r.stickers.map((st) => {
      const drawn = st.url !== "" && !this.gone.has(st.url);
      const path = drawn ? this.embedPath(st.url) : null;
      const px = path ? this.pics.get(path, 320) : null;
      // a GIF sticker plays (APNG ones stay still: the decoder reads their first frame only)
      const anim = px && /\.gif(?:[?&%]|$)/i.test(st.url) ? this.gifs.slot(path, 320, r.id) : 0;
      return { image: px ?? NO_PX, has_image: drawn, name: st.name, anim };
    });
    // nothing but GIFs (Discord's GIF picker): drawn as stickers are, without a bubble
    const gifOnly = images.length > 0 && r.images.every((t) => t.gif && !t.video);
    // a Discord message's markdown: drawn without its marks (the engine's discordmd.ts), the styles over that
    const md = (r.kind === "msg" || r.kind === "out") && !r.toAi ? r.md : null;
    const shown = md?.text ?? r.text;
    const marks = md?.marks ?? r.marks;
    const em = this.emojiJs(r, shown);
    const spans = em.jumbo.length || !marks.length ? [] : drawnSpans(shown, marks);
    const styles = md && !em.jumbo.length ? drawnStyles(shown, md.styles) : [];
    const ln = this.linksOf(r.kind === "ai" ? "" : em.text, spans, styles);
    return {
      kind: r.kind,
      id: r.id,
      mine: r.mine,
      text: em.text,
      time: r.time,
      meta: r.meta,
      reply: r.reply,
      has_reply: r.reply !== "",
      emojis: em.emojis,
      jumbo: em.jumbo,
      reply_id: r.replyId,
      images,
      has_image: images.length > 0,
      img_w: r.imgW,
      img_h: r.imgH,
      files,
      has_files: files.length > 0,
      stickers,
      // only stickers: no bubble behind them
      sticker_only: (stickers.length > 0 || gifOnly) && (!images.length || gifOnly) && !em.text && !files.length && !r.cards.length && !r.audio,
      anim: images.some((t) => t.anim > 0) || stickers.some((t) => t.anim > 0),
      first: r.first,
      failed: r.failed,
      sending: r.sending,
      streaming: r.streaming,
      to_ai: r.toAi,
      parts: this.partsOf(r),
      folded: r.folded,
      preview: r.preview,
      draft: r.draft,
      card_title: r.card.title,
      card_sub: r.card.sub,
      card_state: r.card.state,
      card_note: r.card.note,
      card_why: r.card.why,
      card_chat: r.card.chat,
      chan: r.chan,
      chan_label: r.chanLabel,
      day: r.day,
      has_audio: !!r.audio,
      a_key: r.audio?.key ?? "",
      a_dur: r.audio?.duration ?? 0,
      a_bars: r.audio?.bars ?? [],
      a_played: r.audio ? r.audio.played || (this.audioSt?.key === r.audio.key && this.audioSt.playing) : true,
      a_voice: !!r.audio?.voice,
      a_transcript: r.audio?.transcript ?? "",
      a_transcribing: !!r.audio && (r.audio.transcribing || this.transcribing.has(r.audio.key)),
      a_hidden: !!r.audio && !this.shownTranscripts.has(r.audio.key),
      links: ln.links,
      styled: ln.styled,
      rich: ln.rich,
      pills: ln.pills,
      mentions_me: spans.some((x) => x.me),
      cards: this.cardsJs(r),
    };
  }

  /** Links' pictures (file and picture routes) that couldn't be had: hidden. */
  private gone = new Set<string>();

  /** A link's picture on disk: asked for once; gone from its message when it can't be had. */
  private embedPath(route: string): string | null {
    const known = this.attachPaths.get(route);
    if (known !== undefined) return known;
    this.attachPaths.set(route, null);
    void this.fetchPath(route).then((p) => {
      this.attachPaths.set(route, p);
      if (!p) {
        if (this.gone.size > 500) this.gone.clear();
        this.gone.add(route);
      }
      this.render();
    });
    return null;
  }

  private cardsJs(r: MsgRow): Record<string, unknown>[] {
    return r.cards.map(({ card: c, thumb, media, mediaW, mediaH }) => {
      const small = thumb ? this.pics.get(this.embedPath(thumb), 160) : null;
      const big = media ? this.pics.get(this.embedPath(media), 640) : null;
      return {
        site: c.site,
        author: c.author,
        author_url: c.authorUrl ?? "",
        title: c.title,
        url: c.url ?? "",
        text: c.text,
        footer: c.footer,
        accent: c.color ?? "#71717a",
        has_accent: !!c.color,
        fields: c.fields.map((f) => ({ name: f.name, value: f.value })),
        thumb: small ?? NO_PX,
        has_thumb: thumb !== "",
        media: big ?? NO_PX,
        has_media: media !== "",
        media_w: mediaW,
        media_h: mediaH,
        play: !!c.media?.play,
      };
    });
  }

  /** A card's large picture clicked: a video's page in the browser, else the picture in Hub's lightbox. */
  private async openCard(id: string, i: number): Promise<void> {
    const m = this.chat?.messages.find((x) => x.id === id);
    const card = m ? cardRows(m.cards ?? [], this.gone)[i]?.card : undefined;
    if (!card?.media) return;
    if (card.media.play) {
      if (card.url) this.ctx.openExternal(card.url);
      return;
    }
    const u = new URL(card.media.src, "http://hub").searchParams.get("u");
    // the full picture, else the one the card shows
    const path = (u ? await this.fetchPath(`/v1/persons/embed-file?u=${encodeURIComponent(u)}`) : null) ?? (await this.fetchPath(card.media.src));
    if (path) this.ctx.openImage?.(path, [path], [path]);
    else this.setToast("Couldn't download that picture");
  }

  /** Messages whose link preview was asked for (once each while this window runs). */
  private asked = new Set<string>();

  /** The drawn messages whose link has no preview yet: the engine makes it, and the chat changes when one comes. */
  private askPreviews(c: ChatJson, rows: readonly MsgRow[]): void {
    const open = this.ui.open;
    if (!open || c.person.id !== open.id || !this.ctx.shown()) return;
    const ids = rows.filter((r) => r.needPreview && !this.asked.has(r.id)).map((r) => r.id);
    if (!ids.length) return;
    if (this.asked.size > 5000) this.asked.clear();
    for (const x of ids) this.asked.add(x);
    void this.api("POST", `chat/${encodeURIComponent(open.id)}/previews`, { section: open.section, account: c.account?.id, ids }).catch(() => {});
  }

  // ---------- the composer's @ (Discord) ----------

  private mention: { at: number; list: MentionableJson[]; hi: number } | null = null;
  /** The @ Esc closed the list on (its place in the draft): it stays closed while that one is written. */
  private mentionShut = -1;

  private mentionDraw(): void {
    const m = this.mention;
    this.bus.mention_rows = (m?.list ?? []).map((p, i) => ({ id: p.id, name: p.name || p.username, username: p.username, hi: i === m?.hi }));
  }

  private mentionClose(): void {
    if (!this.mention) return;
    this.mention = null;
    this.mentionDraw();
  }

  /** Is an @ being written at the cursor, to someone in this chat? Its list opens, changes or closes. */
  private mentionCheck(): void {
    const people = this.sr || this.aiMode || !this.ui.open ? [] : (this.chat?.mentionables ?? []);
    const q = people.length ? mentionQuery(String(this.bus.draft ?? ""), Number(this.bus.draft_cursor) || 0) : null;
    if (!q) this.mentionShut = -1;
    const list = q && q.at !== this.mentionShut ? findMentionable(people, q.q) : [];
    if (!q || !list.length) return this.mentionClose();
    const was = this.mention;
    const kept = was?.at === q.at ? list.findIndex((p) => p.id === was.list[was.hi]?.id) : 0;
    this.mention = { at: q.at, list, hi: Math.max(0, kept) };
    this.mentionDraw();
  }

  private mentionNav(k: string): void {
    const m = this.mention;
    if (!m) return;
    if (k === "escape") {
      this.mentionShut = m.at;
      return this.mentionClose();
    }
    if (k === "pick") return this.mentionPick(m.list[m.hi]?.id ?? "");
    m.hi = (m.hi + (k === "up" ? -1 : 1) + m.list.length) % m.list.length;
    this.mentionDraw();
  }

  /** Someone picked: "@Name " takes the place of what was typed (the engine sends it as the mention). */
  private mentionPick(id: string): void {
    const m = this.mention;
    const p = m?.list.find((x) => x.id === id);
    if (!m || !p) return;
    const b = this.bus;
    const r = insertAt(String(b.draft ?? ""), m.at, Number(b.draft_cursor) || 0, mentionInsert(p, this.chat?.mentionables ?? []));
    this.mentionClose();
    b.draft = r.text;
    b.draft_cursor = r.cursor;
    b.draft_anchor = r.cursor;
    b.cursor_to = r.cursor;
    b.cursor_rev = (Number(b.cursor_rev) || 0) + 1;
    this.draftsChanged();
  }

  /** Messages' web addresses and mentions as their bubbles draw them, by text (a redraw doesn't parse them again). */
  private links = new Map<string, { links: ReturnType<typeof messageLinks>["links"]; styled: slint.StyledText; pills: PillWord[]; rich: boolean }>();
  private static readonly NO_LINKS = { links: [], styled: slint.StyledText.fromPlainText(""), pills: [] as PillWord[], rich: false };

  private linksOf(text: string, spans: ReturnType<typeof drawnSpans> = [], styles: TextStyle[] = []): { links: ReturnType<typeof messageLinks>["links"]; styled: slint.StyledText; pills: PillWord[]; rich: boolean } {
    if (!text || (!spans.length && !styles.length && !/https?:\/\//i.test(text))) return PersonsTab.NO_LINKS;
    const key = spans.length || styles.length ? `${JSON.stringify(spans)}${JSON.stringify(styles)}\n${text}` : text;
    const had = this.links.get(key);
    if (had) return had;
    const m = messageLinks(text, spans, styles);
    let styled: slint.StyledText;
    try {
      styled = slint.StyledText.fromMarkdown(m.markdown);
    } catch {
      styled = slint.StyledText.fromPlainText(text);
    }
    const out = m.markdown ? { links: m.links, styled, pills: pillWords(text, spans), rich: true } : PersonsTab.NO_LINKS;
    if (this.links.size >= 500) this.links.clear();
    this.links.set(key, out);
    return out;
  }

  /** A video tile's poster here (null until it is): asked for once, which downloads the video into the engine's
   *  cache, so only for videos up to POSTER_AUTO bytes (or of unknown size); a larger one gets its poster once it was
   *  opened. */
  private posterPath(t: ImgTile, force = false): string | null {
    const route = t.poster;
    if (!route) return null;
    const known = this.posters.get(route);
    if (known !== undefined) return known;
    if (!force && t.size != null && t.size > POSTER_AUTO) return null;
    this.posters.set(route, null);
    const u = new URL(route, "http://hub");
    const q: Record<string, string> = { path: "1" };
    for (const [k, v] of u.searchParams) q[k] = v;
    void this.ctx
      .call("GET", u.pathname.replace(/^\//, ""), q)
      .catch(() => null)
      .then((r) => {
        const b = r && r.status === 200 ? (r.body as { path?: string; video?: string }) : null;
        this.posters.set(route, b?.path ?? null);
        if (b?.video) this.attachPaths.set(t.url, b.video);
        if (b?.path) this.render();
      });
    return null;
  }

  /** A file route's local path when it's here; else fetched once in the background (then drawn again). */
  private localPath(url: string): string | null {
    const known = this.attachPaths.get(url);
    if (known !== undefined) return known;
    this.attachPaths.set(url, null);
    void this.fetchPath(url).then((p) => {
      this.attachPaths.set(url, p);
      if (p) this.render();
    });
    return null;
  }

  /** A file route's local path (the engine downloads it once). */
  private async fetchPath(url: string): Promise<string | null> {
    return (await this.fetchFile(url)).path;
  }

  /** A file route's local path, or why the engine couldn't download it; one request per route at a time. */
  private fetchFile(url: string): Promise<{ path: string | null; error: string }> {
    const had = this.fetching.get(url);
    if (had) return had;
    const u = new URL(url, "http://hub");
    const q: Record<string, string> = {};
    for (const [k, v] of u.searchParams) q[k] = v;
    q.path = "1";
    const p = this.ctx
      .call("GET", u.pathname.replace(/^\//, ""), q)
      .then(
        (r) => {
          const path = r.status === 200 ? (r.body as { path?: string } | null)?.path : undefined;
          if (path) return { path, error: "" };
          const why = (r.body as { error?: string } | null)?.error;
          return { path: null, error: why || `the engine answered ${r.status}` };
        },
        (e: unknown) => ({ path: null, error: e instanceof Error ? e.message : String(e) }),
      )
      .finally(() => this.fetching.delete(url));
    this.fetching.set(url, p);
    return p;
  }

  /** A message's file as its card takes it. */
  private cardFile(f: { url: string; name: string; type: string | null; size: number | null }): CardFile {
    return { key: f.url, name: f.name, type: f.type, size: f.size };
  }

  private drawPanel(): void {
    const b = this.bus;
    const d = this.panelData;
    if (!d || !this.panelOpen) return;
    const px = this.pics.get(d.avatarPath, 256);
    b.p_name = d.name;
    b.p_initials = d.initials;
    b.p_color = d.color;
    b.p_avatar = px ?? NO_PX;
    b.p_has_avatar = !!px;
    const p = d.person;
    b.p_sub = [p.discordUsername ? `@${p.discordUsername}` : "", p.email ?? ""].filter(Boolean).join(" · ");
    // their Blox Survivors partnership and Discord server aren't stores: tabs under the first store's card; with no
    // store the first of them is the card and the other hangs under it
    const { stores, tabs } = splitCards(d.storeCards ?? []);
    const fold = stores.length > STORES_SHOWN && this.storesAll !== p.id;
    const card = (s: StoreCardJson) => {
      const logo = s.kind === "blox" ? this.bloxIcon() : s.iconUrl ? this.urlPic(s.iconUrl, 96) : null;
      return { name: s.name, sub: s.sub, url: s.url, state: s.state === "frozen" ? "Frozen" : s.state === "closed" ? "Closed" : "", initials: s.initials, mark: s.kind === "discord" ? "discord" : "", logo: logo ?? NO_PX, has_logo: !!logo };
    };
    const shown = (fold ? stores.slice(0, STORES_SHOWN) : stores).map(card);
    const hung = tabs.map(card);
    b.p_stores = shown.length ? shown : hung.splice(0, 1);
    b.p_tabs = hung;
    b.p_stores_total = stores.length;
    b.p_stores_more = fold;
    const deal = normPartnership(p.partnership);
    const lines = deal ? partnershipLines(deal) : { title: "", sub: "" };
    b.p_deal_kind = deal?.kind ?? "";
    // a deal for a store's members (its creators, the sidebar's STORES; not its owner) and for anyone in Neobux
    b.p_deal_shown = (p.storeIds.length > 0 && !(this.state?.stores ?? []).some((s) => s.ownerId === p.id)) || p.listIds.includes("neobux");
    b.p_deal_title = lines.title;
    b.p_deal_sub = lines.sub;
    b.p_socials = d.socials.map((s) => ({
      platform: s.platform ?? "Link",
      handle: s.handle ?? s.url,
      url: s.url,
      note: s.note ?? "",
      uploads: s.uploads.slice(0, 3).map((u) => {
        const f = u.thumb ? this.attachPaths.get(u.thumb) : null;
        if (u.thumb && f === undefined) {
          this.attachPaths.set(u.thumb, null);
          void this.ctx.call("GET", "v1/persons/img/url", { u: u.thumb, path: "1" }).then((r) => {
            const path = r.status === 200 ? (r.body as { path?: string }).path ?? null : null;
            this.attachPaths.set(u.thumb!, path);
            if (path) this.render();
          }, () => {});
        }
        const tpx = f ? this.pics.get(f, 320) : null;
        return { title: u.title, meta: u.meta ?? "", url: u.url, thumb: tpx ?? NO_PX, has_thumb: !!tpx };
      }),
    }));
    b.p_linked = (d.linked ?? []).map((l) => ({ id: l.id, name: l.name, sub: l.ids.join(" · "), initials: initials(l.name), color: COLORS[hash(l.id) % COLORS.length]!, avatar: NO_PX, has_avatar: false, on: false }));
    const order = this.order();
    const i = order.indexOf(p.id);
    b.p_pos = i >= 0 ? `${i + 1} of ${order.length}` : "";
  }

  // ---------- opening a person ----------

  private order(): string[] {
    const s = this.state;
    if (!s) return [];
    const open = this.ui.open;
    if (open && open.section) return sideRows(s, this.ui).filter((r) => r.kind === "person" && r.section === open.section && !r.dim).map((r) => r.id);
    return listRows(s, this.query, null).map((r) => r.id);
  }

  private step(d: number): void {
    const order = this.order();
    const cur = this.ui.open;
    if (!cur) return;
    const i = order.indexOf(cur.id);
    const next = order[i + d];
    if (next) void this.openPerson(next, cur.section, "");
  }

  private async openPerson(id: string, section: string, store: string): Promise<void> {
    if (this.ui.open?.id === id && this.ui.open.section === section && this.ui.open.store === store) return;
    const was = this.chatKey();
    if (was) this.drafts.set(`${was}:${this.aiMode ? "ai" : "person"}`, String(this.bus.draft ?? ""));
    this.keepPlace();
    this.stopAudio();
    this.leaveSr();
    this.mentionClose();
    this.ui.open = { id, section, store };
    this.holdUnread = "";
    this.ui.allActive = false;
    this.chat = null;
    this.panelData = null;
    this.replyTo = null;
    this.forwarded = null;
    this.files = [];
    this.aiFiles = [];
    const k = this.chatKey();
    this.drawn = [];
    this.olderRead = false;
    this.olderBusy = null;
    this.sentAs = new Map();
    this.unreadLine = null;
    this.opening = true;
    this.bus.place_id = "";
    this.bus.jump_id = "";
    this.bus.c_open_rev = (Number(this.bus.c_open_rev) || 0) + 1;
    this.bus.c_arrived = 0;
    this.arrivedOf = { key: k, ids: null };
    this.aiMode = this.toAi.get(k) ?? false;
    this.bus.draft = this.drafts.get(`${k}:${this.aiMode ? "ai" : "person"}`) ?? "";
    this.bus.subject = "";
    this.render();
    this.draftsChanged();
    this.ctx.saveSoon?.();
    await Promise.all([this.loadChat(true), this.panelOpen ? this.loadPanel() : Promise.resolve()]);
  }

  private account: string | null = null;

  /** Where each chat was left (this run): at its end, or the row at the top and how far above the view's top it
   *  started (WhatsApp's: opened again, it's back there). */
  private places = new Map<string, { end: boolean; id: string; off: number }>();
  /** The open chat's message ids drawn so far (null: not drawn yet), to count theirs that come in (`c_arrived`). */
  private arrivedOf: { key: string; ids: Set<string> | null } = { key: "", ids: null };

  /** The chat on screen is left: its place is kept. */
  private keepPlace(): void {
    const k = this.chatKey();
    if (!k || !this.chat) return;
    const b = this.bus;
    const end = b.c_at_bottom !== false;
    const id = String(b.c_top_id ?? "");
    if (!end && !id) return;
    this.places.set(k, { end, id, off: Number(b.c_top_off) || 0 });
  }

  /** A chat's first draw: back where it was left; else at its unread line ("N unread messages") near the top; else
   *  its end (where ChatPane starts it). Rows exist once Slint has laid them out: placed on its next frames. */
  private placeOpened(c: ChatJson): void {
    const k = this.chatKey();
    const was = this.places.get(k);
    let target: { id: string; off: number } | null = null;
    if (c.unreadFrom && (!was || was.end)) target = { id: `u${c.unreadFrom}`, off: 24 };
    else if (was && !was.end) target = { id: was.id, off: was.off };
    if (target) this.place(target);
  }

  /** Puts a row of the open chat `off` under the view's top (nothing when it isn't in the chat). */
  private place(t: { id: string; off: number }): void {
    const k = this.chatKey();
    const open = this.ui.open;
    const c = this.chat;
    if (!c || !this.allRows(c).some((r) => r.id === t.id)) return;
    this.reveal(t.id);
    const put = (): void => {
      if (this.chatKey() !== k || this.ui.open !== open) return;
      this.bus.place_id = t.id;
      this.bus.place_off = t.off;
      this.bus.place_rev = (Number(this.bus.place_rev) || 0) + 1;
    };
    put();
    const rev = this.bus.place_rev;
    const again = (): void => {
      if (this.bus.place_id === t.id) put();
    };
    setTimeout(again, 16);
    setTimeout(again, 60);
    // placed: a row that takes this id later (or a pane built anew) isn't placed again
    setTimeout(() => {
      if (this.bus.place_id === t.id && this.ui.open === open && Number(this.bus.place_rev) <= Number(rev) + 2) this.bus.place_id = "";
    }, 160);
  }

  /** Their messages new in the open chat since it was drawn: `c_arrived` goes up by them (ChatPane's "↓" badge). */
  private countArrived(c: ChatJson): void {
    const k = this.chatKey();
    if (this.arrivedOf.key !== k) this.arrivedOf = { key: k, ids: null };
    const ids = new Set(c.messages.map((m) => m.id));
    const before = this.arrivedOf.ids;
    this.arrivedOf.ids = ids;
    if (!before) return;
    const last = c.messages.findLastIndex((m) => before.has(m.id));
    const n = c.messages.slice(last + 1).filter((m) => !m.fromMe && !before.has(m.id)).length;
    if (n > 0) this.bus.c_arrived = (Number(this.bus.c_arrived) || 0) + n;
  }

  private async loadChat(first: boolean): Promise<void> {
    const open = this.ui.open;
    if (!open) return;
    const seq = ++this.chatSeq;
    // a new page opens on the engine's choice: the chat last chosen for them, else where they talked last
    if (first) this.account = null;
    const account = this.account;
    const q: Record<string, string> = { section: open.section };
    if (account) q.account = account;
    const r = await this.ctx.call("GET", `v1/persons/chat/${encodeURIComponent(open.id)}`, q).catch(() => null);
    if (this.ui.open !== open) return;
    let opening = this.opening;
    if (first) this.opening = false;
    // answers may cross: one asked for before what's drawn, or for another account, is let go
    if (seq < this.chatDrawn || this.account !== account || !r || r.status !== 200) return;
    this.chatDrawn = seq;
    let was = this.chat;
    const next = r.body as ChatJson;
    // another timeline (another account of a service picked, here or on the phone): drawn as a chat just opened
    if (was && timelineKey(was) !== timelineKey(next)) {
      this.newTimeline();
      was = null;
      opening = true;
    }
    const c = refreshed(was, next, this.olderRead);
    this.sentAs = settled(was, c, this.sentAs);
    this.unreadLine = unreadAt(this.unreadLine, c.unreadFrom, opening || !this.ctx.shown() || this.holdUnread === this.chatKey());
    c.unreadFrom = this.unreadLine;
    this.chat = c;
    this.render();
    // its first draw, whichever read answered first (a refresh may overtake the one that opened it)
    if (!was) this.placeOpened(c);
    this.seenOpen();
    this.aiFollow(c.ai ?? []);
  }

  /**
   * The open page's timeline is another one (two of Hub's Discord accounts with the same person are two conversations:
   * the one picked shows): nothing of the one before stays (older pages, rows drawn, the unread line, the reply, its
   * place), and the pane starts as a chat just opened: at the new one's unread line, else its end.
   */
  private newTimeline(): void {
    this.drawn = [];
    this.olderRead = false;
    this.olderBusy = null;
    this.sentAs = new Map();
    this.unreadLine = null;
    this.replyTo = null;
    this.places.delete(this.chatKey());
    this.arrivedOf = { key: this.chatKey(), ids: null };
    this.bus.place_id = "";
    this.bus.jump_id = "";
    this.bus.c_arrived = 0;
    this.bus.c_open_rev = (Number(this.bus.c_open_rev) || 0) + 1;
  }

  /**
   * The open page is on screen: its unread messages are seen (the newest, as opening it in the official client does,
   * unless it was just marked unread), and so are the Person AI's answers on it (ai-seen: nothing goes to Discord).
   */
  private seenOpen(): void {
    const open = this.ui.open;
    const c = this.chat;
    if (!open || !c || !this.ctx.shown()) return;
    const row = this.person(open.id)?.rows[open.section];
    const ai = row?.aiUnread ?? 0;
    // the timeline's own (another account's chat with them isn't on it: it stays unread), else the row's
    const unread = c.unread ?? (row?.unread ?? 0) - ai;
    const q = { section: open.section, account: c.account?.id };
    if (unread > 0 && this.holdUnread !== this.chatKey()) void this.api("POST", `chat/${encodeURIComponent(open.id)}/read`, q);
    else if (ai > 0) void this.api("POST", `chat/${encodeURIComponent(open.id)}/ai-seen`, q);
  }

  private aiTimer: ReturnType<typeof setTimeout> | null = null;
  /** A question just sent from page `key`: until `until` (ms) the page waits for its answer (its turn may not show yet). */
  private aiSent: { key: string; until: number } | null = null;

  /**
   * Follows the open page's Person AI while an answer is on its way (a question queued or being answered, or one just
   * sent): the page is read again every 1.5 s, so the answer shows as it's written and once it's done. The engine also
   * moves `rev` when an AI turn ends, which reloads the page at once; this is the safety net for a missed one.
   */
  private aiFollow(ai: readonly AiJson[]): void {
    if (this.aiTimer || !this.alive) return;
    const key = this.chatKey();
    const sent = this.aiSent?.key === key && Date.now() < this.aiSent.until && ai.at(-1)?.role !== "assistant";
    if (!aiWaiting(ai) && !sent) return;
    this.aiTimer = setTimeout(() => {
      this.aiTimer = null;
      if (this.alive && this.ui.open && this.chatKey() === key) void this.loadChat(false);
    }, 1500);
  }

  /** The panel: at once with the socials and SpokPay stores as cached, then again as their latest uploads and
   *  SpokPay's answer are read. */
  private async loadPanel(): Promise<void> {
    const open = this.ui.open;
    if (!open) return;
    const get = async (socials: string): Promise<boolean> => {
      const r = await this.api("GET", `person/${encodeURIComponent(open.id)}`, undefined, { socials }).catch(() => null);
      if (!r || r.status !== 200 || this.ui.open?.id !== open.id) return false;
      const first = this.panelData?.person.id !== open.id;
      this.panelData = r.body as unknown as PanelJson;
      if (first) this.bus.p_notes = this.panelData.person.notes ?? "";
      this.render();
      return true;
    };
    if (!(await get("cached"))) return;
    void this.loadStores(open.id);
    if (!this.panelData?.person.socials?.length) return;
    this.bus.p_socials_loading = true;
    await get("fresh");
    this.bus.p_socials_loading = false;
  }

  /** The store cards as SpokPay, the store's site and Discord have them now; a late answer, or one for someone no longer open, is dropped. */
  private async loadStores(id: string): Promise<void> {
    const p = this.panelData?.person;
    if (!this.panelData?.spokpayGroup && !p?.spokpayStores?.length && !p?.discordServer) return;
    const ask = ++this.storesAsk;
    const r = await this.api("GET", `person/${encodeURIComponent(id)}/stores`).catch(() => null);
    const cards = (r?.body as { storeCards?: StoreCardJson[] } | undefined)?.storeCards;
    if (r?.status !== 200 || !cards || ask !== this.storesAsk || this.ui.open?.id !== id || this.panelData?.person.id !== id) return;
    this.panelData.storeCards = cards;
    this.render();
  }

  /** Scrolled to the top: older rows already read are drawn (a page more), else the engine's next older page. */
  private async older(): Promise<void> {
    const c = this.chat;
    if (!c || this.olderBusy) return;
    const rows = this.allRows(c);
    const start = windowStart(rows, this.drawn);
    if (start > 0) {
      this.drawn = drawFrom(rows, this.drawn, start - CHAT_PAGE);
      this.render();
      return;
    }
    await this.fetchOlder();
  }

  /** The engine's next older page of the open chat, a page of its rows drawn. One at a time: a second caller waits. */
  private fetchOlder(): Promise<void> {
    if (this.olderBusy) return this.olderBusy;
    const busy = this.readOlder().finally(() => {
      if (this.olderBusy !== busy) return; // another chat was opened meanwhile
      this.olderBusy = null;
      this.render();
    });
    this.olderBusy = busy;
    return busy;
  }

  private async readOlder(): Promise<void> {
    const open = this.ui.open;
    const c = this.chat;
    const first = c?.messages[0];
    if (!open || !c || !first || !c.more) return;
    this.bus.c_loading = true;
    const r = await this.ctx.call("GET", `v1/persons/chat/${encodeURIComponent(open.id)}`, { section: open.section, before: first.id, ...(c.account ? { account: c.account.id } : {}) }).catch(() => null);
    const cur = this.chat;
    if (!r || r.status !== 200 || this.ui.open !== open || !cur) return;
    // a live refresh may have come in meanwhile: the page goes over the chat as it is now
    const next = withOlder(cur, first.id, r.body as { messages: ChatJson["messages"]; more: boolean });
    if (!next) return;
    this.olderRead = true;
    this.chat = next;
    const rows = this.allRows(next);
    this.drawn = drawFrom(rows, this.drawn, windowStart(rows, this.drawn) - CHAT_PAGE);
    this.render();
  }

  /** The row `id` (a reply's original, where the chat was left) is drawn, with a few above it, so it can be scrolled
   *  to on the next frames. */
  private reveal(id: string): void {
    const c = this.chat;
    if (!c) return;
    const rows = this.allRows(c);
    const i = rows.findIndex((r) => r.id === id);
    if (i < 0) return;
    // not let go again before it's scrolled to
    if (this.trimTimer) clearTimeout(this.trimTimer);
    this.trimTimer = null;
    if (i >= windowStart(rows, this.drawn)) return;
    this.drawn = drawFrom(rows, this.drawn, i - 8);
    this.render();
  }

  /** Where the chat on screen was when the tab left the screen. */
  private leftAt: { key: string; id: string; off: number } | null = null;

  /** The tab left the screen: a chat scrolled far up goes back to its newest rows, so coming back (Slint builds the
   *  whole page again) is quick; then it's put back where it was (`comeBack`). */
  private trim(): void {
    this.keepPlace();
    const p = this.places.get(this.chatKey());
    this.leftAt = p && !p.end && this.chat ? { key: this.chatKey(), id: p.id, off: p.off } : null;
    if (this.drawn.length <= CHAT_PAGE) return;
    this.drawn = [];
    this.render();
  }

  /** The tab is on screen again, its page built anew (at the chat's end): back where the chat was. */
  private comeBack(): void {
    const at = this.leftAt;
    this.leftAt = null;
    if (at && at.key === this.chatKey()) this.place(at);
  }

  /** The conversation goes to its end and stays there (a message was sent), and its unread line goes. */
  private toEnd(): void {
    this.unreadLine = null;
    if (this.chat) this.chat.unreadFrom = null;
    this.bus.place_id = "";
    this.bus.jump_id = "";
    this.bus.c_end_rev = (Number(this.bus.c_end_rev) || 0) + 1;
  }

  /** Older pages read at most while looking for a replied-to message (Discord's are 50 messages each). */
  private static readonly JUMP_PAGES = 40;
  private flashTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * A click on a reply's quote: the chat scrolls to the message it replies to and flashes it (WhatsApp's). One not
   * loaded yet is looked for in older pages; one that isn't there (deleted, too old) says so in a toast.
   */
  private async jumpReply(rowId: string): Promise<void> {
    const target = this.chat?.messages.find((m) => m.id === rowId)?.reply?.id;
    const key = this.chatKey();
    if (!target) return;
    const has = (): boolean => !!this.chat?.messages.some((m) => m.id === target);
    let loaded = false;
    for (let page = 0; !has() && page < PersonsTab.JUMP_PAGES; page++) {
      const c = this.chat;
      if (!c?.more || this.chatKey() !== key) break;
      const n = c.messages.length;
      await this.fetchOlder();
      loaded = true;
      // a page that brought nothing ends it
      if (this.chat?.messages[0]?.id === c.messages[0]?.id && this.chat?.messages.length === n) break;
    }
    if (this.chatKey() !== key) return;
    if (!has()) return this.setToast("Original message not available");
    // read before but not drawn yet (older than the rows drawn): drawn now, jumped to on the next frames
    const top = this.drawn[0];
    this.reveal(target);
    if (this.drawn[0] !== top) loaded = true;
    // rows of a page just read exist once Slint has laid them out: jump on its next frames
    if (loaded) setTimeout(() => this.chatKey() === key && this.flash(target), 80);
    else this.flash(target);
  }

  /** Scrolls the chat to a message and tints its row, fading out over ~1.5 s. */
  private flash(id: string): void {
    const b = this.bus;
    b.flash_id = id;
    b.place_id = "";
    b.jump_id = id;
    b.jump_rev = (Number(b.jump_rev) || 0) + 1;
    if (this.flashTimer) clearTimeout(this.flashTimer);
    // the tint holds a moment, then fades as the row's flash goes off (persons.slint MsgRow)
    this.flashTimer = setTimeout(() => {
      this.flashTimer = null;
      if (b.flash_id === id) b.flash_id = "";
      // jumped: a row that takes this id later doesn't jump again
      if (b.jump_id === id) b.jump_id = "";
    }, 400);
  }

  // ---------- sending ----------

  private async send(): Promise<void> {
    const open = this.ui.open;
    const text = String(this.bus.draft ?? "").replace(/\s+$/, "");
    this.mentionClose();
    if (!open) return;
    if (this.aiMode) {
      // to the AI: the question, the forwarded message (empty question: the default one) and the files' paths
      const fwd = this.forwarded;
      const paths = this.aiFiles;
      if (!text.trim() && !fwd && !paths.length) return;
      this.bus.draft = "";
      this.draftsChanged();
      this.forwarded = null;
      this.aiFiles = [];
      this.toEnd();
      this.render();
      const r = await this.api("POST", `chat/${encodeURIComponent(open.id)}/ai`, { section: open.section || this.chat?.account?.section || "stores", text, account: this.chat?.account?.id, ...(fwd ? { forward: fwd.id } : {}), ...(paths.length ? { paths } : {}) });
      if (r.status !== 200) {
        this.bus.draft = text;
        this.forwarded = fwd;
        this.aiFiles = paths;
        this.setToast(`AI: ${String(r.body.error ?? "the Person AI didn't answer")}`);
      }
      if (r.status === 200) this.aiSent = { key: `${open.id}:${open.section}`, until: Date.now() + 30_000 };
      void this.loadChat(false);
      return;
    }
    if (!text.trim() && !this.files.length) return;
    if (this.bus.c_can_send === false) return;
    const subject = String(this.bus.subject ?? "").trim();
    if (this.bus.c_need_subject && !subject) {
      this.setToast("Add a subject for the first email");
      return;
    }
    this.bus.draft = "";
    this.draftsChanged();
    const body: Record<string, unknown> = { section: open.section, account: this.chat?.account?.id, text };
    if (this.replyTo) body.replyTo = this.replyTo.id;
    if (this.files.length) {
      const out: { name: string; type: string; data: string }[] = [];
      for (const f of this.files) {
        try {
          out.push({ name: basename(f), type: mimeOf(f), data: readFileSync(f).toString("base64") });
        } catch {
          this.setToast(`Can't read ${basename(f)}`);
          return;
        }
      }
      body.files = out;
      this.files = [];
    }
    if (subject && this.bus.c_need_subject) body.subject = subject;
    this.replyTo = null;
    this.bus.subject = "";
    this.toEnd();
    this.render();
    const r = await this.api("POST", `chat/${encodeURIComponent(open.id)}/send`, body);
    if (r.status !== 200 || r.body.ok === false) this.setToast(String(r.body.error ?? "Not sent"));
    void this.loadChat(false);
  }

  /** The header's Add friend (Discord): their profile in Discord's app or website, where the user adds them. */
  private addFriend(): void {
    const c = this.chat;
    if (c?.peer && /^\d+$/.test(c.peer) && friendButton(c.relation ?? null)) this.openInDiscord(`/users/${c.peer}`);
  }

  /** Opens a Discord path in Discord's app (the browser's discord.com without it); a toast tells which. */
  private openInDiscord(path: string): void {
    const l = discordLinks(path);
    void osDesktop.openApp(l.app, l.web).then((how) => {
      this.setToast(how === "app" ? "Opened in Discord" : "Opened discord.com in the browser");
    });
  }

  /** The composer files are added to: the AI's, a site request's reply's or the person's. A picker stays open while
   *  the user may go elsewhere: what it brings is for where it was opened, never for someone else. */
  private filesPlace(): { what: "ai" | "sr" | "person"; at: string } {
    return { what: this.aiMode ? "ai" : this.sr ? "sr" : "person", at: `${this.sr?.ref ?? ""}|${this.ui.open?.id ?? ""}|${this.ui.open?.section ?? ""}` };
  }

  /** Files picked, pasted or forwarded join the message they're for, within its limits (what isn't attached is said). */
  private addTo(to: { what: "ai" | "sr" | "person"; at: string }, got: readonly string[], skipped = ""): void {
    if (got.length === 0 && skipped === "") return;
    if (this.filesPlace().at !== to.at) return this.setToast("Not attached: that chat isn't open any more");
    const key = to.what === "ai" ? "aiFiles" : to.what === "sr" ? "srFiles" : "files";
    const r = addFiles(this[key], got, to.what === "sr" ? SR_FILES : MSG_FILES);
    this[key] = r.files;
    const said = [r.said, skipped].filter((x) => x !== "").join("; ");
    if (said !== "") this.setToast(said);
    this.focusField();
    this.render();
  }

  /** A picture on the clipboard (Ctrl+V in the composer) joins the next message, as in Projects' composer. */
  private async pasteImage(): Promise<void> {
    if (!this.ui.open && !this.sr) return;
    const to = this.filesPlace();
    const path = await pastedImage().catch(() => {
      this.setToast("Couldn't keep the pasted picture");
      return null;
    });
    if (path !== null && !this.noFiles()) this.addTo(to, [path]);
  }

  /** The chat the composer sends on takes no files (Instagram's, TikTok's and the SpokPay chat send text only):
   *  said, true. */
  private noFiles(): boolean {
    const k = this.chat?.account?.kind;
    if (this.aiMode || this.sr || (k !== "instagram" && k !== "tiktok" && k !== "spokpay")) return false;
    this.setToast(k === "spokpay" ? "SpokPay's API takes text only for store chats: send the text alone" : `Pictures and files can't be sent to ${k === "tiktok" ? "TikTok" : "Instagram"} from here: send the text alone`);
    return true;
  }

  /** The clip button: files, or pictures for a site request's reply (all SpokPay takes). */
  private async attach(): Promise<void> {
    if (this.noFiles()) return;
    const to = this.filesPlace();
    const say = (msg: string): void => this.setToast(msg);
    this.addTo(to, await pickFiles(to.what === "sr" ? { title: "Attach pictures", pictures: "photos", say } : { title: "Attach files", say }));
  }

  private typing(): void {
    this.draftsChanged();
    this.ctx.saveSoon?.();
    if (this.sr) return;
    const open = this.ui.open;
    if (!open || this.aiMode || Date.now() - this.typingAt < 8000) return;
    this.typingAt = Date.now();
    void this.api("POST", `chat/${encodeURIComponent(open.id)}/typing`, { section: open.section, account: this.chat?.account?.id, on: true });
  }

  /** A file card below the bubble (its `i`th; the menu's Open attachment: the first). A message with only pictures
   *  shows them in the lightbox. */
  private async openFile(id: string, i = 0): Promise<void> {
    const m = this.chat?.messages.find((x) => x.id === id);
    if (!m) return;
    const rest = restFiles(m);
    const f = rest[i] ?? rest[0] ?? m.files.find((x) => !x.image && !x.video);
    if (!f) {
      if (m.files.some((x) => x.image || x.video)) await this.openImage(id, 0);
      return;
    }
    await this.cards.open(this.cardFile(f), this.fromEngine);
  }

  /** A picture or video in a bubble was clicked: Hub's lightbox (videos play there, natively), browsing every picture
   *  and video of that message. A video downloads first (once, into the engine's cache): its tile spins meanwhile. */
  private async openImage(id: string, i: number): Promise<void> {
    const m = this.chat?.messages.find((x) => x.id === id);
    const imgs = m?.files.filter((x) => x.image || x.video) ?? [];
    if (!imgs.length) return;
    const at = Math.min(Math.max(i, 0), imgs.length - 1);
    const clicked = imgs[at]!;
    if (clicked.video && this.videoLoading.has(clicked.url)) return;
    const slow = imgs.filter((f) => f.video && !this.attachPaths.get(f.url));
    for (const f of slow) this.videoLoading.add(f.url);
    if (slow.length) this.render();
    const paths = await Promise.all(
      imgs.map(async (f) => {
        const known = this.attachPaths.get(f.url);
        if (known) return known;
        const p = await this.fetchPath(f.url);
        if (p) this.attachPaths.set(f.url, p);
        return p;
      }),
    ).finally(() => {
      for (const f of slow) this.videoLoading.delete(f.url);
      if (slow.length) this.render();
    });
    const path = paths[at];
    if (!path) {
      this.setToast(clicked.video ? "Couldn't download that video" : "Couldn't download that picture");
      return;
    }
    // a large video's poster, now that it's here
    if (clicked.video && clicked.poster && !this.posters.get(clicked.poster)) {
      this.posters.delete(clicked.poster);
      this.posterPath({ url: clicked.url, poster: clicked.poster, x: 0, y: 0, w: 0, h: 0, video: true }, true);
    }
    const group = paths.filter((p): p is string => !!p);
    this.ctx.openImage?.(path, group, paths.filter((p, j): p is string => !!p && imgs[j]!.image));
  }

  // ---------- voice messages and audio files ----------

  /** The engine's player as last heard (play, pause, its end). */
  private audioSt: AudioStateJson | null = null;
  /** Audio being transcribed (their bubble says so). */
  private transcribing = new Set<string>();

  private applyAudio(st: AudioStateJson | null): void {
    const was = this.audioSt;
    this.audioSt = st;
    const b = this.bus;
    b.a_key = st?.key ?? "";
    b.a_playing = !!st?.playing;
    b.a_pos = st ? st.pos + (st.playing ? Math.max(0, (Date.now() - st.at) / 1000) * st.speed : 0) : 0;
    b.a_dur = st?.duration ?? 0;
    b.a_speed = st?.speed ?? 1;
    if (st?.error && st.error !== was?.error) this.setToast(`Couldn't play it: ${st.error}`);
    // the played dot goes as it starts
    if (st?.playing && st.key !== was?.key) this.render();
    // it played to its end (not a pause): the next message, when it's an audio too, plays at the same speed
    if (st?.ended && st.key && was?.playing && was.key === st.key) void this.playNext(st.key);
  }

  /** WhatsApp's run of audios: after `key` ends, the next message's audio (nextAudio), from its start. */
  private async playNext(key: string): Promise<void> {
    const c = this.chat;
    if (!c || this.attached.sounds) return;
    const rows = c.messages.map((m) => ({ at: m.at, a: this.audioOf(m.id) }));
    const next = nextAudio(rows.map((r) => ({ at: r.at, keys: r.a ? [r.a.key] : [] })), key);
    const a = next ? rows.find((r) => r.a?.key === next)?.a : null;
    if (!a || this.chat !== c) return;
    await this.audioCall("play", { ...this.fileBody(a), at: 0 });
  }

  /** The audio of a message in the open chat. */
  private audioOf(id: string): AudioRow | null {
    const c = this.chat;
    const m = c?.messages.find((x) => x.id === id);
    const f = m?.files.find((x) => x.kind === "audio" || (m.voice && !x.image));
    return m && f && c ? audioRow(f, m.voice, c.account?.conn ?? c.account?.id ?? "") : null;
  }

  private async audioCall(act: string, body: Record<string, unknown> = {}): Promise<void> {
    const r = await this.api("POST", `audio/${act}`, body).catch(() => null);
    if (!r) return;
    if (r.status !== 200) {
      this.setToast(String(r.body.error ?? "Audio didn't work"));
      return;
    }
    if (act !== "transcribe" && act !== "played") this.applyAudio(r.body as unknown as AudioStateJson);
  }

  private fileBody(a: AudioRow): Record<string, unknown> {
    return { key: a.key, account: a.account, url: a.raw, name: a.name, ...(a.duration ? { duration: a.duration } : {}) };
  }

  private async audioToggle(id: string): Promise<void> {
    const a = this.audioOf(id);
    if (!a) return;
    if (this.attached.sounds) {
      this.attached.stop();
      this.render();
    }
    const st = this.audioSt;
    if (st?.key === a.key && st.playing) return this.audioCall("pause");
    // the same one paused: on from there; another one: from the start (the engine stops the one playing)
    await this.audioCall("play", { ...this.fileBody(a), ...(st?.key === a.key ? {} : { at: 0 }) });
  }

  private async audioSeek(id: string, frac: number): Promise<void> {
    const a = this.audioOf(id);
    if (!a) return;
    const st = this.audioSt;
    const dur = (st?.key === a.key ? st.duration : null) ?? a.duration;
    if (!dur) return this.audioToggle(id);
    const pos = frac * dur;
    if (st?.key === a.key && st.playing) return this.audioCall("play", { ...this.fileBody(a), at: pos });
    await this.audioCall("seek", { key: a.key, pos, duration: dur });
  }

  private async audioSpeed(): Promise<void> {
    const st = this.audioSt;
    const speed = nextSpeed(st?.speed ?? 1);
    const a = st?.playing && st.key ? this.chat?.messages.map((m) => this.audioOf(m.id)).find((x) => x?.key === st.key) : null;
    this.bus.a_speed = speed;
    await this.audioCall("speed", { speed, ...(a ? this.fileBody(a) : {}) });
  }

  /** Transcripts the user opened (hidden by default), for the session. */
  private shownTranscripts = new Set<string>();

  /** The bubble's button: show / hide its transcript, or make one (none yet, or the background one failed). */
  private async audioTranscribe(id: string): Promise<void> {
    const a = this.audioOf(id);
    if (a?.transcript) {
      if (!this.shownTranscripts.delete(a.key)) this.shownTranscripts.add(a.key);
      this.render();
      return;
    }
    if (!a || this.transcribing.has(a.key)) return;
    this.transcribing.add(a.key);
    this.render();
    try {
      const r = await this.api("POST", "audio/transcribe", this.fileBody(a)).catch(() => null);
      if (!r || r.status !== 200) this.setToast(String(r?.body.error ?? "Couldn't transcribe it"));
      else if (!String(r.body.text ?? "").trim()) this.setToast("No speech in it");
      else this.shownTranscripts.add(a.key);
    } finally {
      this.transcribing.delete(a.key);
    }
    await this.loadChat(false);
  }

  /** Stops what plays (another chat, the chat closed). */
  private stopAudio(): void {
    if (this.audioSt?.key) void this.audioCall("stop");
  }

  // ---------- Link with… / Unlink ----------

  private linkFor: string | null = null;
  private picks = new Set<string>();
  private pickQ = "";

  /** Link with…: pick the others who are the same human; they become one person (Unlink splits them back). */
  private linkDialog(id: string): void {
    const p = this.person(id);
    if (!p) return;
    this.linkFor = id;
    this.picks.clear();
    this.pickQ = "";
    this.bus.f_query = "";
    this.renderPicks();
    this.openDialog("link", `Link ${p.name} with…`, "Pick the people who are the same person on another channel. They become one: every channel's messages in one chat, their notes, stores and lists together. Unlink splits them back out.", "Link", async () => {
      const ids = [...this.picks];
      if (!ids.length) throw new Error("Pick at least one person");
      const names = ids.map((x) => this.person(x)?.name ?? "them");
      const r = await this.api("POST", `person/${encodeURIComponent(id)}/link`, { ids });
      if (r.status !== 200 || r.body.ok === false) throw new Error(String(r.body.error ?? "Not linked"));
      const linked = (r.body.linked as string[] | undefined) ?? ids;
      this.setToast(`Linked ${names.join(", ")} into ${p.name}`, "Undo", () => void (async () => {
        for (const x of linked) await this.api("POST", `person/${encodeURIComponent(id)}/unlink`, { id: x });
        await this.refresh();
        if (this.ui.open?.id === id) void Promise.all([this.loadChat(false), this.loadPanel()]);
      })());
      await this.refresh();
      if (this.ui.open && linked.includes(this.ui.open.id)) void this.openPerson(id, this.ui.open.section, "");
      else if (this.ui.open?.id === id) void Promise.all([this.loadChat(false), this.loadPanel()]);
    });
  }

  /** The picker's people: everyone else matching the search, picked ones first, then the same first name, then recent. */
  private renderPicks(): void {
    const s = this.state;
    const me = this.linkFor ? this.person(this.linkFor) : undefined;
    if (!s || !me) return;
    const first = (n: string): string => n.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^\p{L}\p{N}]+/u)[0] ?? "";
    const mine = first(me.name);
    const rank = (p: PersonJson): number => (this.picks.has(p.id) ? 0 : mine && first(p.name) === mine ? 1 : 2);
    const people = s.people
      .filter((p) => p.id !== me.id && (this.picks.has(p.id) || matches(p, this.pickQ)))
      .sort((a, b) => rank(a) - rank(b) || byRecent(a, b))
      .slice(0, 200);
    this.bus.f_picks = people.map((p) => {
      const px = this.pics.get(p.avatarPath, 96);
      const r = p.rows[""];
      const sub = [r?.channel ? KIND_LABEL[r.channel] ?? r.channel : "", r?.lastAt ? shortAgoText(r.lastAt) : "", p.linked?.length ? `+${p.linked.length} linked` : ""].filter(Boolean).join(" · ");
      return { id: p.id, name: p.name, sub, initials: p.initials, color: p.color, avatar: px ?? NO_PX, has_avatar: !!px, on: this.picks.has(p.id) };
    });
    const names = [...this.picks].map((x) => this.person(x)?.name ?? "?");
    this.bus.f_picked = names.length ? `${names.length} picked: ${names.join(", ")}` : "Nobody picked yet.";
  }

  private unlinkDialog(id: string, linkedId: string): void {
    const p = this.person(id);
    const l = p?.linked?.find((x) => x.id === linkedId) ?? this.panelData?.linked?.find((x) => x.id === linkedId);
    if (!p || !l) return;
    this.confirm(`Unlink ${l.name}?`, `${l.name} goes back to being their own person, with their channels, notes, stores and lists as they were when linked. ${p.name} keeps the rest.`, "Unlink", async () => {
      const r = await this.api("POST", `person/${encodeURIComponent(id)}/unlink`, { id: linkedId });
      if (r.status !== 200) throw new Error(String(r.body.error ?? "Not unlinked"));
      await this.refresh();
      this.setToast(`${l.name} is on their own again`);
      if (this.ui.open?.id === id) void Promise.all([this.loadChat(false), this.loadPanel()]);
    });
  }

  /** The panel's ⋯: Link with…, Unlink, a linked person's own AI chats. */
  private panelMenu(id: string, x: number, y: number): void {
    const d = this.panelData;
    const linked = d?.person.id === id ? d.linked ?? [] : [];
    this.showMenu(x, y, [
      ...this.groupItems(id),
      { label: "Link with…", run: () => this.linkDialog(id) },
      ...linked.map((l) => ({ label: `Unlink ${l.name}…`, run: () => this.unlinkDialog(id, l.id) })),
      ...linked.flatMap((l) => l.aiChats.map((c) => ({ label: `${l.name}'s AI chat`, sub: SECTION_LABEL[c.section] ?? c.section, run: () => this.ctx.openChat?.(c.chat) }))),
    ]);
  }

  // ---------- menus ----------

  private showMenu(x: number, y: number, items: MenuIn[], width = 264): void {
    this.menuActions.clear();
    this.subMenus.clear();
    this.bus.sub_open = false;
    let n = 0;
    const entry = (it: MenuIn): Record<string, unknown> => {
      const id = it.id ?? `m${n++}`;
      if (it.run) this.menuActions.set(id, it.run);
      if (it.children) this.subMenus.set(id, it.children.map(entry));
      return { id, label: it.label, icon: it.icon ?? "", sub: it.sub ?? "", hint: it.hint ?? "", danger: !!it.danger, sep: !!it.sep, header: !!it.header, disabled: !!it.disabled, checked: !!it.checked, submenu: !!it.children };
    };
    this.bus.menu = items.map(entry);
    this.bus.menu_w = width;
    this.bus.menu_x = x;
    this.bus.menu_y = y;
    this.bus.menu_open = true;
  }

  /** The pointer on a menu entry: its submenu opens beside it (another one closes). */
  private menuHover(id: string, y: number): void {
    const kids = this.subMenus.get(id);
    if (!kids) {
      if (this.bus.sub_open) this.bus.sub_open = false;
      return;
    }
    if (this.bus.sub_open && this.bus.sub_of === id) return;
    this.bus.sub_menu = kids;
    this.bus.sub_of = id;
    this.bus.sub_y = y;
    this.bus.sub_open = true;
  }

  private pick(id: string): void {
    this.bus.menu_open = false;
    this.bus.sub_open = false;
    if (id === "panel:edit" && this.ui.open) return this.personDialog(this.ui.open.id, this.ui.open.section, this.ui.open.store);
    if (id === "panel:rename" && this.ui.open) return this.renameDialog(this.ui.open.id);
    if (id === "panel:delete" && this.ui.open) return void this.deletePerson(this.ui.open.id);
    if (id === "panel:add-social" && this.ui.open) return this.socialDialog(this.ui.open.id);
    if (id === "panel:partnership" && this.ui.open) return this.dealDialog(this.ui.open.id);
    if (id === "panel:partnership-remove" && this.ui.open) return void this.removeDeal(this.ui.open.id);
    if (id.startsWith("panel:remove-social:") && this.ui.open) return void this.setSocials(this.ui.open.id, (l) => l.filter((u) => u !== id.slice(20)));
    this.menuActions.get(id)?.();
  }

  /** A section's + menu: add someone, the accounts it uses, and the ones it can use (accounts.ts has the rules). */
  private async sectionMenu(sec: string, x: number, y: number): Promise<void> {
    const kinds = sec === "personal" ? ["discord", "whatsapp", "instagram", "tiktok"] : ["discord", "gmail", "whatsapp", "instagram", "tiktok"];
    const place = SECTION_LABEL[sec] ?? sec;
    const lists = new Map<string, AccountJson[]>();
    await Promise.all([...new Set([...kinds, ...(this.state?.connections ?? []).filter((c) => servesSection(c, sec)).map((c) => c.kind)])].map(async (k) => {
      const r = await this.api("GET", "accounts", undefined, { section: sec, kind: k });
      lists.set(k, (r.body.accounts as AccountJson[] | undefined) ?? []);
    }));
    const s = this.state;
    if (!s) return;
    const mine = s.connections.filter((c) => servesSection(c, sec));
    const entries = (list: ReturnType<typeof accountsToAdd>): MenuIn[] => list.map((e) => ({ label: e.label, sub: e.sub, run: () => void this.accountAct(sec, e.do) }));
    const own = (c: (typeof mine)[number], a: AccountJson | undefined): MenuIn[] => {
      const id = encodeURIComponent(c.id);
      const up = c.status === "connected";
      return [
        ...(up || (c.kind === "discord" && a?.canSignIn) ? [] : [c.kind === "instagram" || c.kind === "tiktok" ? { label: "Import the sign-in again", sub: "From your browser (Helium)", run: () => void this.importSignIn(c.id, c.kind) } : { label: c.kind === "discord" ? "Check again" : "Connect", run: () => void this.api("POST", `connections/${id}/connect`) }]),
        ...entries(accountActions(lists.get(c.kind) ?? [], a?.id ?? "", place)),
        // the provider's own sign-out, apart from the section: Discord's is done in Discord
        ...(c.kind !== "discord" && up
          ? [{ sep: true, label: "" }, { label: "Sign out…", danger: true, run: () => this.confirm(`Sign out of ${KIND_LABEL[c.kind]}${c.who ? ` (${c.who})` : ""}?`, `Everywhere Hub uses it, not only in ${place}: its session and its messages kept here go.${c.kind === "gmail" ? " Google takes back Hub's access, which can also end the AI's Gmail." : ""}`, "Sign out", async () => void (await this.api(c.kind === "instagram" || c.kind === "tiktok" ? "POST" : "DELETE", c.kind === "instagram" || c.kind === "tiktok" ? `connections/${id}/disconnect` : `connections/${id}`))) }]
          : []),
      ];
    };
    const order = this.sections();
    const at = order.indexOf(sec);
    const moves = [
      ...(at > 0 ? [{ label: "Move up", run: () => this.moveSectionTo(sec, order[at - 1]!) }] : []),
      ...(at >= 0 && at < order.length - 1 ? [{ label: "Move down", run: () => this.moveSectionTo(sec, order[at + 1]!) }] : []),
    ];
    const signIn = (k: string): void => void (async () => {
      const r = await this.api("POST", "connections", { section: sec, kind: k });
      if (r.status !== 200) return this.setToast(String(r.body.error ?? "It couldn't be added"));
      if ((k === "instagram" || k === "tiktok") && r.body.id) await this.importSignIn(String(r.body.id), k);
    })();
    this.showMenu(x, y, [
      sec === "stores" ? { label: "New store", icon: "", run: () => this.storeDialog(null) } : sec === "personal" ? { label: "Add contact", run: () => this.contactDialog() } : { label: `Add to ${place}`, run: () => this.personDialog(null, sec) },
      ...(sec === "stores" ? [{ label: "Add person", run: () => this.personDialog(null, sec) }] : []),
      { sep: true, label: "" },
      { header: true, label: "ACCOUNTS" },
      ...(mine.length ? [] : [{ label: "None yet.", disabled: true }]),
      ...mine.map((c): MenuIn => {
        const a = lists.get(c.kind)?.find((l) => l.id === c.account);
        const same = mine.filter((m) => m.kind === c.kind).length > 1;
        return { label: a?.label || c.who || KIND_LABEL[c.kind] || c.kind, icon: c.kind, sub: `${KIND_LABEL[c.kind]} · ${a ? accountState(a) : (c.error ?? "")}${same && a?.default ? " · default" : ""}`, children: own(c, a) };
      }),
      { sep: true, label: "" },
      ...kinds.map((k): MenuIn => {
        const add = entries(accountsToAdd(lists.get(k) ?? []));
        if (k === "discord") return { label: "Discord", icon: k, children: add.length ? add : [{ label: lists.get(k)?.length ? "Every account is used here" : "No Discord account is set up", disabled: true }] };
        // (Discord's accounts are the MacBook's; the others can also be signed in to here. One TikTok per PC: its
        // sign-in is the browser's, imported)
        if (k === "tiktok") return add.length ? { label: "TikTok", icon: k, children: add } : (lists.get(k)?.length ? { label: "TikTok", icon: k, children: [{ label: "Hub's TikTok is used here already", disabled: true }] } : { label: "Connect TikTok", icon: k, sub: "Imports the sign-in of your browser", run: () => signIn(k) });
        // Instagram's sign-in is the browser's too (imported): the accounts Hub has, else one imported from Helium
        if (k === "instagram") return add.length ? { label: "Instagram", icon: k, children: add } : (lists.get(k)?.length ? { label: "Instagram", icon: k, children: [{ label: "Hub's Instagram is used here already", disabled: true }] } : { label: "Connect Instagram", icon: k, sub: "Imports the sign-in of your browser", run: () => signIn(k) });
        return add.length ? { label: KIND_LABEL[k]!, icon: k, children: [...add, { sep: true, label: "" }, { label: `Add another ${KIND_LABEL[k]}…`, run: () => signIn(k) }] } : { label: `Connect ${KIND_LABEL[k]}`, icon: k, run: () => signIn(k) };
      }),
      ...(moves.length ? [{ sep: true, label: "" }, ...moves] : []),
    ]);
  }

  private async accountAct(section: string, a: AccountAct): Promise<void> {
    if (a.act === "sign-in") return this.signInDialog(a.account);
    const { act, ...body } = a;
    const r = await this.api("POST", `accounts/${act}`, { section, ...body });
    if (r.status !== 200 || r.body.ok === false) this.setToast(String(r.body.error ?? "Nothing was changed"));
  }

  /**
   * Discord's sign-in on the MacBook: its QR code alone, big on white (the hub crops Discord's page to it), held by this
   * dialog alone and gone with it. Discord's code expires, so a new picture is taken every 30 s while that Discord is at
   * its sign-in page, for 10 minutes at most, and only while the dialog is open. A captcha is said, and shown on the
   * MacBook only when the user taps for it (that account's own instance); once signed in, its window is hidden again.
   * Only its status is asked meanwhile.
   */
  private signInDialog(account: string): void {
    const b = this.bus;
    const id = encodeURIComponent(account);
    const opened = Date.now();
    let shownAt = 0;
    let state = "";
    let shown = false;
    const clear = (): void => {
      b.has_qr = false;
      b.qr = NO_PX;
    };
    const load = async (): Promise<void> => {
      const r = await this.api("POST", `accounts/${id}/picture`);
      if (b.dialog !== "signin" || this.dialogOk !== ok) return;
      if (r.body.ok !== true || typeof r.body.data !== "string") throw new Error(String(r.body.error ?? "There's no picture"));
      const sharp = await sharpLib();
      const { data, info } = await sharp(Buffer.from(r.body.data, "base64")).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      if (b.dialog !== "signin" || this.dialogOk !== ok) return;
      b.qr = { width: info.width, height: info.height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
      b.has_qr = true;
      b.d_error = "";
      shownAt = Date.now();
    };
    // the dialog's button: a new picture, or, while Discord wants a captcha, its window on the MacBook
    const ok = async (): Promise<void> => {
      if (state === "captcha") {
        const r = await this.api("POST", `accounts/${id}/show`);
        if (r.body.ok !== true) throw new Error(String(r.body.error ?? "It couldn't be shown"));
        shown = true;
        b.d_wait = "Discord's window is open on the MacBook: solve the captcha there.";
        return;
      }
      await load();
    };
    this.openDialog("signin", "Sign in to Discord", "In Discord on your phone: You › Scan QR code, scan this code, then confirm there. It's renewed every 30 seconds while it waits.", "Refresh picture", ok);
    b.d_wait = "Getting the code…";
    let busy = false;
    const timer = setInterval(() => void (async () => {
      if (!this.ctx.shown()) return this.closeDialog();
      if (Date.now() - opened > SIGN_IN_PICTURE_MS) {
        clearInterval(timer);
        clear();
        b.d_wait = "That took too long: close this and press Sign in again.";
        return;
      }
      if (busy) return;
      busy = true;
      try {
        const r = await this.api("GET", `accounts/${id}/status`);
        if (b.dialog !== "signin" || this.dialogOk !== ok) return;
        state = String(r.body.state ?? "");
        if (state === "captcha") {
          clear();
          b.d_ok = "Show it on the MacBook";
          if (!shown) b.d_wait = "Discord wants a captcha.";
          return;
        }
        b.d_ok = "Refresh picture";
        if (state === "login") {
          // Discord's code expires: a new one every 30 s
          if (!shownAt || Date.now() - shownAt >= SIGN_IN_REFRESH_MS) await load().catch((e: unknown) => void (b.d_error = e instanceof Error ? e.message : String(e)));
          return;
        }
        if (!state || state === "loading") return;
        this.closeDialog();
        if (state === "ready") void this.api("POST", `accounts/${id}/hide`);
        this.setToast(state === "ready" ? "Signed in" : String(r.body.note || "Discord isn't at its sign-in page"));
      } finally {
        busy = false;
      }
    })(), 3000);
    this.dialogCancel = () => {
      clearInterval(timer);
      clear();
      b.d_wait = "";
    };
    void load().catch((e: unknown) => {
      if (this.dialogOk === ok) b.d_error = e instanceof Error ? e.message : String(e);
    });
  }

  // ---------- Personal ----------

  private contactKind = "discord";
  /** A conflict the form showed (the fields it was for): OK with the same fields confirms it. */
  private contactPending: { kind: string; handle: string; name: string } | null = null;

  /** Add contact's platform chips, `kind` picked; the field's label and hint follow it. */
  private renderContactKind(kind: string): void {
    const b = this.bus;
    this.contactKind = CONTACT_FIELD[kind] ? kind : "discord";
    b.f_chips = ["discord", "whatsapp", "instagram"].map((k) => ({ id: k, label: KIND_LABEL[k]!, on: k === this.contactKind, color: "#64748b" }));
    b.f_handle_label = CONTACT_FIELD[this.contactKind]!.label;
    b.f_handle_hint = CONTACT_FIELD[this.contactKind]!.hint;
    b.d_error = "";
    b.d_ok = "Add";
    this.contactPending = null;
  }

  /**
   * Personal › Add contact: the platform, their number or username, a name if wanted. The engine finds them on that
   * platform first; when it can't, the reason shows in the form and nothing is saved. Their chat opens once added.
   */
  private contactDialog(): void {
    const b = this.bus;
    b.f_name = "";
    b.f_discord = "";
    b.f_lists = [];
    this.renderContactKind(this.contactKind);
    this.openDialog("contact", "Add contact", "Their WhatsApp number, or their Discord or Instagram username: their conversation shows here.", "Add", async () => {
      const fields = { kind: this.contactKind, handle: String(b.f_discord ?? "").trim(), name: String(b.f_name ?? "").trim() };
      const p0 = this.contactPending;
      const confirm = !!p0 && p0.kind === fields.kind && p0.handle === fields.handle && p0.name === fields.name;
      const r = await this.api("POST", "contacts", { ...fields, ...(confirm ? { confirm: true } : {}) });
      const conflict = r.body.conflict as { confirm?: string } | undefined;
      if (r.status === 200 && r.body.ok === false && conflict) {
        // already someone else, or WhatsApp names the number otherwise: said in the form; the button confirms it
        this.contactPending = fields;
        b.d_ok = String(conflict.confirm || "Add anyway");
        throw new Error(String(r.body.error ?? "Check the number"));
      }
      this.contactPending = null;
      b.d_ok = "Add";
      if (r.status !== 200 || r.body.ok === false) throw new Error(String(r.body.error ?? "Not added"));
      const np = r.body.person as { id?: string; name?: string } | undefined;
      await this.refresh();
      // already in Persons (the same number or account): said, with the name they have now; their chat opens
      if (r.body.existed) this.setToast(String(r.body.message || "Already in Persons"));
      if (np?.id) void this.openPerson(np.id, "personal", "");
    });
  }

  /** TikTok's or Instagram's sign-in imported from the user's browser into that connection (the PC's Helium by default),
   *  then checked with the platform: said in a toast either way. No password and no pasted cookie. */
  private async importSignIn(connId: string, kind: string): Promise<void> {
    const app = KIND_LABEL[kind] ?? kind;
    this.setToast(`Importing your ${app} sign-in from your browser…`);
    const r = await this.api("POST", `connections/${encodeURIComponent(connId)}/session`, { cookie: "" });
    this.setToast(r.status !== 200 || r.body.ok === false ? String(r.body.error ?? `${app} isn't connected`) : `${app} connected`);
  }

  private rowMenu(id: string, sec: string, store: string, x: number, y: number): void {
    const p = this.person(id);
    if (!p) return;
    const settled = !!(sec && p.settled[sec]);
    this.showMenu(x, y, [
      { label: "Open", run: () => void this.openPerson(id, sec, store) },
      { label: "Rename", icon: "", run: () => this.renameDialog(id) },
      { label: "Edit…", run: () => this.personDialog(id, sec, store) },
      { label: "Link with…", run: () => this.linkDialog(id) },
      ...(p.linked ?? []).map((l) => ({ label: `Unlink ${l.name}…`, run: () => this.unlinkDialog(id, l.id) })),
      // in a section: Settle / Unsettle there; in All people: one for each section they're in (the panel has none)
      ...(sec
        ? [{ label: settled ? "Unsettle" : "Settle", run: () => void this.api("PATCH", `person/${encodeURIComponent(id)}`, { settle: { section: sec, on: !settled } }) }]
        : personSections(p).map((x) => {
            const on = !!p.settled[x];
            return { label: `${on ? "Unsettle" : "Settle"} in ${SECTION_LABEL[x] ?? x}`, run: () => void this.api("PATCH", `person/${encodeURIComponent(id)}`, { settle: { section: x, on: !on } }) };
          })),
      ...this.groupItems(id),
      ...(store ? [{ label: `Remove from ${this.state?.stores.find((s) => s.id === store)?.name ?? "the store"}`, run: () => void this.removeFromStore(id, store) }] : []),
      ...(store ? [{ label: "Make store owner", run: () => void this.api("PATCH", `stores/${encodeURIComponent(store)}`, { ownerId: id }) }] : []),
      { sep: true, label: "" },
      { header: true, label: "MOVE TO" },
      ...this.moveItems(id, placeOfRow(sec, store)),
      { sep: true, label: "" },
      { label: "Delete", danger: true, run: () => void this.deletePerson(id) },
    ]);
  }

  /** SpokPay's Move to Clients (a Lead) or Move to Leads (a Client); nothing for someone outside SpokPay. */
  private groupItems(id: string): MenuIn[] {
    const p = this.person(id);
    const g = p ? groupMove(p) : null;
    return g ? [{ label: g.label, run: () => void this.setGroup(id, g.to) }] : [];
  }

  /** Moves a SpokPay person between Clients and Leads (Undo puts them back). */
  private async setGroup(id: string, to: "clients" | "leads", undo = true): Promise<void> {
    const p = this.person(id);
    if (!p) return;
    const was = groupOfPerson(p);
    const r = await this.api("PATCH", `person/${encodeURIComponent(id)}`, { spokpayGroup: to });
    if (r.status !== 200) return this.setToast(String(r.body.error ?? "Not moved"));
    await this.refresh();
    if (undo) this.setToast(`Moved ${p.name} to SpokPay › ${to === "clients" ? "Clients" : "Leads"}`, "Undo", () => void this.setGroup(id, was, false));
  }

  /** Where a person is: their stores (and the ones they own), SpokPay, Neobux, Personal (as menus.ts moveEntries' words). */
  private placesOf(id: string): string[] {
    const p = this.person(id);
    if (!p) return [];
    const owned = (this.state?.stores ?? []).filter((s) => s.ownerId === id).map((s) => s.id);
    return [...new Set([...p.storeIds, ...owned])].map((s) => `store:${s}`).concat(p.listIds.filter((l) => LIST_SECTIONS.includes(l)));
  }

  /** Move to…'s entries (menus.ts), with their actions. */
  private moveItems(id: string, from: string): MenuIn[] {
    const item = (e: MoveEntry): MenuIn =>
      e.sep ? { sep: true, label: "" } : {
        label: e.label,
        ...(e.here ? { checked: true, disabled: true } : {}),
        ...(e.sub ? { children: e.sub.map(item) } : e.to === "new-store" ? { run: () => this.storeDialog(null, (sid) => void this.movePerson(id, from, `store:${sid}`)) } : { run: () => void this.movePerson(id, from, e.to) }),
      };
    return moveEntries({ places: this.placesOf(id), from, stores: this.state?.stores ?? [] }).map(item);
  }

  /** Move to…: they leave `from` ("" = everywhere) for `to`; their chats, notes, picture and AI come along. */
  private async movePerson(id: string, from: string, to: string): Promise<void> {
    const p = this.person(id);
    if (!p) return;
    const r = await this.api("POST", `person/${encodeURIComponent(id)}/move`, { to, ...(from ? { from } : {}) });
    if (r.status !== 200) return this.setToast(String(r.body.error ?? "Not moved"));
    await this.refresh();
    const where = to.startsWith("store:") ? this.state?.stores.find((s) => `store:${s.id}` === to)?.name ?? "the store" : SECTION_LABEL[to] ?? to;
    this.setToast(`Moved ${p.name} to ${where}`);
    // their open chat follows them to the new place
    if (this.ui.open?.id === id) void this.openPerson(id, to.startsWith("store:") ? "stores" : to, to.startsWith("store:") ? to.slice(6) : "");
  }

  // ---------- SpokPay › Site requests (Headquarters' Home list) ----------

  // ---------- a site request's pane (SpokPay's admin request page, in Hub) ----------

  /** The open request: its ref, the pane as last read, and whether a read is under way or failed. */
  private sr: { ref: string; pane: SrPaneJson | null; loading: boolean; error: string; sending: boolean; moving: boolean; aiUntil?: number } | null = null;
  /** Pictures going with the next reply (paths on this PC); the drafts are the composer's (`sr:<ref>:person|ai`). */
  private srFiles: string[] = [];
  private srTimer: ReturnType<typeof setInterval> | null = null;
  private srSeq = 0;

  /** A request's row: its pane opens in the main area (read now, and every 30 s while it shows). */
  private openSiteRequest(ref: string): void {
    if (this.sr?.ref === ref && this.ui.srOpen === ref) return;
    const was = this.chatKey();
    if (was) this.drafts.set(`${was}:${this.aiMode ? "ai" : "person"}`, String(this.bus.draft ?? ""));
    this.keepPlace();
    this.stopAudio();
    this.leaveSr();
    this.ui.open = null;
    this.chat = null;
    this.ui.allActive = false;
    this.ui.srOpen = ref;
    this.sr = { ref, pane: null, loading: true, error: "", sending: false, moving: false };
    this.replyTo = null;
    this.forwarded = null;
    this.files = [];
    this.aiFiles = [];
    const k = this.composerKey();
    this.aiMode = this.toAi.get(k) ?? false;
    this.bus.draft = this.drafts.get(`${k}:${this.aiMode ? "ai" : "person"}`) ?? "";
    this.bus.subject = "";
    this.bus.sr_rev = (Number(this.bus.sr_rev) || 0) + 1;
    this.focusField();
    this.srTimer = setInterval(() => void this.loadSr(), 30_000);
    void this.loadSr();
    this.render();
  }

  /** The pane closes (another row, All people, Esc): its reply stays for next time. */
  private leaveSr(): void {
    if (this.sr) this.drafts.set(`${this.composerKey()}:${this.aiMode ? "ai" : "person"}`, String(this.bus.draft ?? ""));
    if (this.srTimer) clearInterval(this.srTimer);
    this.srTimer = null;
    if (this.srAiTimer) clearTimeout(this.srAiTimer);
    this.srAiTimer = null;
    this.sr = null;
    this.srFiles = [];
    this.aiFiles = [];
    this.forwarded = null;
    this.ui.srOpen = null;
  }

  /** Reads the request now (the engine marks what the store wrote seen). */
  private async loadSr(): Promise<void> {
    const sr = this.sr;
    if (!sr) return;
    const seq = ++this.srSeq;
    sr.loading = true;
    const r = await this.api("GET", `site-request/${encodeURIComponent(sr.ref)}`).catch((e: unknown) => ({ status: 0, body: { error: e instanceof Error ? e.message : String(e) } as Record<string, unknown> }));
    if (this.sr !== sr || seq !== this.srSeq) return;
    sr.loading = false;
    if (r.status === 200 && r.body.pane) {
      sr.pane = r.body.pane as SrPaneJson;
      sr.error = "";
      if (srAiBusy(sr.pane.ai ?? [])) this.srAiFollow(sr, 0);
    } else sr.error = String(r.body.error ?? `SpokPay answered ${r.status}`);
    this.render();
  }

  private srAiTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Follows the open request's turns with the AI (GET site-request/{ref}/ai, no SpokPay read) every 1.5 s while one is
   * queued or being written, and until `until` while the newest note has no answer yet.
   */
  private srAiFollow(sr: NonNullable<typeof this.sr>, until: number): void {
    sr.aiUntil = Math.max(sr.aiUntil ?? 0, until);
    if (this.srAiTimer) return;
    const tick = async (): Promise<void> => {
      this.srAiTimer = null;
      if (this.sr !== sr || !this.alive) return;
      const r = await this.api("GET", `site-request/${encodeURIComponent(sr.ref)}/ai`).catch(() => null);
      if (this.sr !== sr) return;
      if (r?.status === 200 && sr.pane && Array.isArray(r.body.ai)) {
        const ai = r.body.ai as AiJson[];
        if (JSON.stringify(ai) !== JSON.stringify(sr.pane.ai ?? [])) {
          sr.pane.ai = ai;
          if (r.body.aiChat != null) sr.pane.aiChat = String(r.body.aiChat);
          this.render();
        }
      }
      const ai = sr.pane?.ai ?? [];
      if (srAiBusy(ai) || (Date.now() < (sr.aiUntil ?? 0) && ai.at(-1)?.role !== "assistant")) this.srAiTimer = setTimeout(() => void tick(), 1500);
    };
    this.srAiTimer = setTimeout(() => void tick(), 1500);
  }

  private drawSr(): void {
    const b = this.bus;
    const sr = this.sr!;
    const p = sr.pane;
    const row = this.state?.siteRequests?.rows.find((r) => r.ref === sr.ref);
    b.sr_ref = sr.ref;
    b.sr_loading = sr.loading;
    b.sr_error = p ? "" : sr.error;
    b.sr_moving = sr.moving;
    const icon = this.pics.get(p?.iconPath ?? row?.iconPath, 96);
    b.sr_icon = icon ?? NO_PX;
    b.sr_has_icon = !!icon;
    b.sr_initials = p?.initials ?? row?.initials ?? "";
    // the composer (the person chats' own): "To <avatar> <owner>", "Message <owner> on SpokPay", To: AI | <owner>
    const who = p?.person ?? null;
    const name = who?.name ?? p?.owner ?? row?.store ?? sr.ref;
    const face = who?.avatarPath ? this.pics.get(who.avatarPath, 96) : icon;
    b.c_name = name;
    b.c_initials = who?.initials ?? p?.initials ?? row?.initials ?? "";
    b.c_color = who?.color ?? SR_OWNER_COLOR;
    b.c_avatar = face ?? NO_PX;
    b.c_has_avatar = !!face;
    b.c_ai_on = true;
    b.c_can_send = !!p && !p.writeBlocked;
    b.c_blocked = p ? p.writeBlocked ?? "" : "Reading the request…";
    b.c_need_subject = false;
    b.c_hint = this.aiMode ? (this.forwarded ? composerHint({ toAi: true, forwarded: true, name, kind: "spokpay", me: "" }) : `Tell the AI what to do about ${sr.ref}`) : composerHint({ toAi: false, forwarded: false, name, kind: "spokpay", me: "" });
    b.has_ai_chat = !!p?.aiChat;
    b.reply_name = "";
    b.reply_text = "";
    b.fwd_name = this.aiMode && this.forwarded ? this.forwarded.name : "";
    b.fwd_text = this.aiMode && this.forwarded ? oneLine(this.forwarded.text) : "";
    this.paintAttached(b);
    b.ai_mode = this.aiMode;
    if (!p) {
      b.sr_subject = row?.subject || sr.ref;
      b.sr_store = row?.store ?? "";
      b.sr_status = "";
      b.sr_brief_sub = "";
      b.sr_items = [];
      b.sr_facts = [];
      b.sr_brief_imgs = [];
      b.sr_brief_files = [];
      return;
    }
    b.sr_subject = p.subject;
    b.sr_note = p.note ?? "";
    b.sr_status = p.statusLabel;
    b.sr_tone = p.tone;
    b.sr_store = p.store;
    b.sr_brief_title = p.brief.title;
    b.sr_brief_sub = p.brief.sub;
    b.sr_summary = p.brief.summary;
    b.sr_facts = p.factRows.map(([a, c]) => ({ a_label: a.label, a_text: a.text, b_label: c?.label ?? "", b_text: c?.text ?? "", two: !!c }));
    const brief = this.srImgs(p.brief.files);
    b.sr_brief_imgs = brief.images;
    b.sr_brief_img_w = brief.w;
    b.sr_brief_img_h = brief.h;
    b.sr_brief_files = this.srCards(p.brief.files);
    // the request's lines with its own turns with the Person AI, each where it was sent (person chats' AI card)
    const lines = srTimeline(p.items, p.ai ?? [], this.aiFold);
    const aiRows = lines.flatMap((l) => (l.kind === "ai" ? [l.row] : []));
    this.foldedNow = new Set(aiRows.filter((r) => r.folded).map((r) => r.id));
    this.keepParts(aiRows);
    const none = this.msgJs(blankRow("msg", ""));
    b.sr_items = lines.map((l) => {
      if (l.kind === "ai") return { kind: "ai", id: l.row.id, mine: l.row.mine, head: "", text: "", avatar: false, joins_prev: false, joins_next: false, images: [], img_w: 0, img_h: 0, files: [], ai: this.msgJs(l.row) };
      const it = l.item;
      const pics = it.kind === "msg" ? this.srImgs(it.files) : null;
      return it.kind === "event" || !pics
        ? { kind: "event", id: it.id, mine: false, head: "", text: it.text, avatar: false, joins_prev: false, joins_next: false, images: [], img_w: 0, img_h: 0, files: [], ai: none }
        : { kind: "msg", id: it.id, mine: it.mine, head: it.joinsPrev ? "" : it.head, text: it.text, avatar: !it.joinsNext, joins_prev: it.joinsPrev, joins_next: it.joinsNext, images: pics.images, img_w: pics.w, img_h: pics.h, files: this.srCards(it.files), ai: none };
    });
    b.sr_more = p.hasMore;
    b.sr_finished = p.finished;
    b.sr_finished_note = p.finishedNote;
    b.sr_can_move = p.statuses.length > 1;
  }

  /** A list's pictures in their box (each decoded once from the engine's copy; a placeholder until then). */
  private srImgs(files: SrFileJson[]): { images: Record<string, unknown>[]; w: number; h: number } {
    const pics = files
      .filter((f) => f.image && f.src)
      .map((f) => {
        const path = this.localPath(f.src!);
        return path ? this.pics.get(path, 640) : null;
      });
    const box = pictureGrid(pics.map((px) => ({ width: px?.width ?? null, height: px?.height ?? null })));
    return { images: box.places.map((p, i) => ({ image: pics[i] ?? NO_PX, ...p, video: false, dur: "", loading: false, at: i, tip: "" })), w: box.w, h: box.h };
  }

  /** Its other files: cards a click opens in the browser (SpokPay's links). */
  private srCards(files: SrFileJson[]): Record<string, unknown>[] {
    return files.filter((f) => !f.image).map((f) => ({ ...this.cards.card({ key: "", name: f.name, size: null }, this.fromEngine), key: f.url, can_open: true }));
  }

  private srFilesOf(owner: string): SrFileJson[] {
    const p = this.sr?.pane;
    if (!p) return [];
    if (owner === "brief") return p.brief.files;
    const it = p.items.find((x) => x.id === owner);
    return it?.kind === "msg" ? it.files : [];
  }

  /** A picture of the brief or of a message: Hub's lightbox, browsing that one's pictures. */
  private async srOpenImage(owner: string, i: number): Promise<void> {
    const imgs = this.srFilesOf(owner).filter((f) => f.image && f.src);
    const paths = await Promise.all(imgs.map(async (f) => this.attachPaths.get(f.src!) || (await this.fetchPath(f.src!))));
    const path = paths[Math.min(Math.max(i, 0), paths.length - 1)];
    if (!path) {
      this.setToast("Couldn't download that picture");
      return;
    }
    const group = paths.filter((x): x is string => !!x);
    this.ctx.openImage?.(path, group, group);
  }

  /** The status select: the current status, then SpokPay's moves from it; a final one (Complete, Close) asks first. */
  private srStatusMenu(x: number, y: number): void {
    const p = this.sr?.pane;
    if (!p || p.statuses.length < 2) return;
    const items: MenuIn[] = [{ label: "Status", header: true }];
    if (p.statusBlocked) items.push({ label: p.statusBlocked, disabled: true });
    for (const st of p.statuses)
      items.push({
        label: st.label,
        checked: st.current,
        disabled: st.current || !!p.statusBlocked,
        run: () => {
          if (st.status === "completed" || st.status === "closed") {
            const words = p.confirms[st.status];
            this.openDialog("confirm", words.title, words.text, words.ok, () => this.srMove(st.status, st.label));
          } else void this.srMove(st.status, st.label);
        },
      });
    this.showMenu(x, y, items, 232);
  }

  private async srMove(to: string, label: string): Promise<void> {
    const sr = this.sr;
    if (!sr) return;
    sr.moving = true;
    this.render();
    const r = await this.api("POST", `site-request/${encodeURIComponent(sr.ref)}/status`, { to }).catch((e: unknown) => ({ status: 0, body: { error: e instanceof Error ? e.message : String(e) } as Record<string, unknown> }));
    sr.moving = false;
    if (r.status === 200 && r.body.pane) {
      if (this.sr === sr) sr.pane = r.body.pane as SrPaneJson;
      this.setToast(`Now ${label.toLowerCase()}`);
    } else this.setToast(`Status not changed: ${String(r.body.error ?? "SpokPay didn't answer")}`);
    this.render();
  }

  /**
   * Send: to the store as SpokPay (the reply and its pictures), or, with "To: AI", a note to the Person AI about the
   * request (its context goes along, hidden); on a refusal the words and files come back to the composer.
   */
  private async srSend(): Promise<void> {
    const sr = this.sr;
    if (!sr) return;
    const text = String(this.bus.draft ?? "").replace(/\s+$/, "");
    const key = `${this.composerKey()}:${this.aiMode ? "ai" : "person"}`;
    const fail = (e: unknown): { status: number; body: Record<string, unknown> } => ({ status: 0, body: { error: e instanceof Error ? e.message : String(e) } });
    if (this.aiMode) {
      const paths = this.aiFiles;
      const fwd = this.forwarded;
      if (!text.trim() && !paths.length && !fwd) return;
      this.bus.draft = "";
      this.aiFiles = [];
      this.forwarded = null;
      this.render();
      const r = await this.api("POST", `site-request/${encodeURIComponent(sr.ref)}/ai`, { text, ...(paths.length ? { paths } : {}), ...(fwd ? { forward: fwd.id } : {}) }).catch(fail);
      if (r.status === 200 && r.body.chat != null) {
        // the note and the AI's answer show in the timeline (its AI card), followed while the AI works
        if (sr.pane) {
          sr.pane.aiChat = String(r.body.chat);
          if (Array.isArray(r.body.ai)) sr.pane.ai = r.body.ai as AiJson[];
        }
        this.drafts.delete(key);
        if (this.sr === sr) this.bus.sr_rev = (Number(this.bus.sr_rev) || 0) + 1;
        this.srAiFollow(sr, Date.now() + 180_000);
      } else {
        if (this.sr === sr && this.aiMode) {
          if (!String(this.bus.draft ?? "")) this.bus.draft = text;
          if (!this.aiFiles.length) this.aiFiles = paths;
          if (!this.forwarded) this.forwarded = fwd;
        } else this.drafts.set(key, text);
        this.setToast(`AI: ${String(r.body.error ?? "the Person AI didn't answer")}`);
      }
      this.render();
      return;
    }
    const files = this.srFiles;
    if (sr.sending || !sr.pane || sr.pane.writeBlocked || (!text.trim() && !files.length)) return;
    const images: { name: string; type: string; data: string }[] = [];
    for (const f of files) {
      try {
        images.push({ name: basename(f), type: mimeOf(f), data: readFileSync(f).toString("base64") });
      } catch {
        this.setToast(`Can't read ${basename(f)}`);
        return;
      }
    }
    sr.sending = true;
    this.bus.draft = "";
    this.srFiles = [];
    this.render();
    const r = await this.api("POST", `site-request/${encodeURIComponent(sr.ref)}/reply`, { text: text.trim(), images, key: crypto.randomUUID() }).catch(fail);
    sr.sending = false;
    if (r.status === 200 && r.body.pane) {
      if (this.sr === sr) {
        sr.pane = r.body.pane as SrPaneJson;
        this.bus.sr_rev = (Number(this.bus.sr_rev) || 0) + 1;
      }
      this.drafts.delete(key);
    } else {
      if (this.sr === sr && !this.aiMode) {
        if (!String(this.bus.draft ?? "")) this.bus.draft = text;
        if (!this.srFiles.length) this.srFiles = files;
      } else this.drafts.set(key, text);
      this.setToast(`Not sent: ${String(r.body.error ?? "SpokPay didn't answer")}`);
    }
    this.render();
  }

  /** Right-click › Copy link (the request's admin page). */
  private siteRequestMenu(ref: string, x: number, y: number): void {
    const r = this.state?.siteRequests?.rows.find((x) => x.ref === ref);
    if (!r) return;
    this.showMenu(x, y, [{ label: "Copy link", icon: GLYPHS.LINK, run: () => void clipboard.copyText(r.url).then(() => this.setToast(`Link to ${ref} copied`), () => this.setToast("The link could not be copied.")) }], 200);
  }

  private storeMenu(id: string, x: number, y: number): void {
    const st = this.state?.stores.find((s) => s.id === id);
    if (!st) return;
    this.showMenu(x, y, [
      { label: `Add to ${st.name}`, run: () => this.personDialog(null, "stores", id) },
      { label: "Edit store…", run: () => this.storeDialog(id) },
      { sep: true, label: "" },
      { label: "Delete store", danger: true, run: () => this.confirm(`Delete ${st.name}?`, "Its people stay (they just leave the store).", "Delete", async () => void (await this.api("DELETE", `stores/${encodeURIComponent(id)}`))) },
    ]);
  }

  private accountMenu(x: number, y: number): void {
    const c = this.chat;
    if (!c) return;
    // this picks where the next message goes, and the timeline: one account per service (two of Hub's Discord accounts
    // with the same person are two conversations: the one picked shows), so another one's unread messages are said here
    this.showMenu(x, y, [
      { header: true, label: "SEND ON" },
      ...c.accounts.map((a) => ({ label: a.to && a.to.includes(" · ") ? `${a.label} → ${a.to.split(" · ").slice(1).join(" · ")}` : a.label, icon: a.kind, sub: a.id === c.account?.id ? "In use" : a.connected === false ? "Not connected" : a.unread ? `${a.unread} unread` : "", run: () => {
        this.account = a.id;
        void this.loadChat(false);
        // kept on the person (engine: Person.via): reopening them, after a restart or on the phone, it's this one again
        const open = this.ui.open;
        if (open) void this.api("POST", `chat/${encodeURIComponent(open.id)}/via`, { section: open.section, account: a.id }).catch(() => {});
      } })),
    ]);
  }

  /** A shared menu's entries (menus.ts) with their actions; compact, as Person Hub's. */
  private showEntries(x: number, y: number, entries: (MenuEntry & { run?: () => void })[]): void {
    const glyph = (n?: GlyphName): string => (n ? GLYPHS[n] : "");
    const hint = entries.some((e) => e.hint);
    this.showMenu(x, y, entries.map((e) => ({ label: e.label, icon: glyph(e.icon), ...(e.hint ? { hint: e.hint } : {}), sep: !!e.sep, danger: !!e.danger, ...(e.run ? { run: e.run } : {}) })), hint ? 236 : 208);
  }

  private copy(text: string): void {
    void clipboard.copyText(text).then(() => this.setToast("Copied"), () => this.setToast("Couldn't copy"));
  }

  private markUnread(id: string): void {
    const open = this.ui.open;
    const c = this.chat;
    const m = c?.messages.find((x) => x.id === id);
    if (!open || !c || !m || m.fromMe) return;
    this.holdUnread = this.chatKey();
    void this.api("POST", `chat/${encodeURIComponent(open.id)}/unread`, { section: open.section, account: c.account?.id, messageId: m.id }).then(() => this.setToast("Marked as unread"));
  }

  /** Delete message / Delete for me, asked first; gone from the chat at once when the platform took it, else the
   *  dialog says why. */
  private deleteMsg(id: string, kind: string): void {
    const open = this.ui.open;
    const m = this.chat?.messages.find((x) => x.id === id);
    if (!open || !m?.del) return;
    const w = deleteWords(kind, m.del);
    this.confirm(w.title, w.text, w.ok, async () => {
      const r = await this.api("POST", `chat/${encodeURIComponent(open.id)}/delete`, { section: open.section, account: this.chat?.account?.id, messageId: id });
      if (r.body.ok !== true) throw new Error(typeof r.body.error === "string" && r.body.error ? r.body.error : "It wasn't deleted.");
      const c = this.chat;
      if (c && this.ui.open === open) {
        this.chat = { ...c, messages: c.messages.filter((x) => x.id !== id) };
        this.render();
      }
      this.setToast(m.del === "me" ? "Deleted for you" : "Message deleted");
    });
  }

  private msgMenu(id: string, x: number, y: number): void {
    if (this.sr) return this.srMsgMenu(id, x, y);
    const open = this.ui.open;
    const c = this.chat;
    if (!open || !c) return;
    const canSend = this.bus.c_can_send !== false;
    if (id.startsWith("oo")) {
      const key = id.slice(1);
      const [retry, dismiss] = failedMenu();
      const again = (): void => void this.api("POST", `chat/${encodeURIComponent(open.id)}/retry`, { section: open.section, account: c.account?.id, key });
      // nobody knows whether it went: sending it again is the user's call, asked first
      const unsure = !!c.outgoing.find((o) => o.key === key)?.unsure;
      this.showEntries(x, y, [
        { ...retry!, run: () => (unsure ? this.confirm("Send it again?", "It may have been sent already. Check the chat first.", "Send again", async () => again()) : again()) },
        { ...dismiss!, run: () => void this.api("POST", `chat/${encodeURIComponent(open.id)}/retry`, { section: open.section, account: c.account?.id, key, dismiss: true }) },
      ]);
      return;
    }
    if (id.startsWith("ai")) {
      const a = c.ai.find((x) => `ai${x.id}` === id);
      if (!a) return;
      // the drafts the AI fenced as ```reply (the engine's persons aiparts.ts), else the whole answer
      const drafts = a.role === "user" ? [] : (a.parts ?? []).flatMap((p) => (p.type === "draft" ? [p.text] : []));
      const entries = aiMenu({ drafts, text: a.text, canSend: canSend && a.role !== "user" });
      this.showEntries(x, y, entries.map((e) => ({ ...e, ...(e.use !== undefined ? { run: () => this.useDraft(e.use!) } : e.action === "copy" ? { run: () => this.copy(a.text) } : {}) })));
      return;
    }
    const m = c.messages.find((x) => x.id === id);
    if (!m) return;
    const who = m.fromMe ? "You" : c.person.name;
    const kind = m.channel?.kind ?? c.account?.kind ?? "";
    const entries = messageMenu({ fromMe: m.fromMe, hasText: !!m.text, hasFiles: m.files.length > 0, canSend, aiOn: c.aiOn !== false, siteRequests: !!c.siteRequests, proposing: (c.proposing ?? []).some((p) => p.messageId === m.id && !p.error), del: m.del ?? null, kind });
    const run: Record<string, () => void> = {
      reply: () => {
        this.setTo(false);
        this.replyTo = { id: m.id, name: who, text: plainEmoji(m.text).slice(0, 160) || (m.stickers?.length ? `Sticker: ${m.stickers[0]!.name}` : m.files.length ? "📎 attachment" : "") };
        this.focusField();
        this.render();
      },
      forward: () => {
        // Person Hub's Forward to AI: the AI composer, with this message quoted, ready for a question
        this.forwarded = { id: m.id, name: who, text: plainEmoji(m.text).slice(0, 160) || (m.stickers?.length ? `Sticker: ${m.stickers[0]!.name}` : m.files[0] ? (m.voice ? "Voice message" : m.files[0].image ? "Photo" : m.files[0].name) : "Message") };
        this.setTo(true);
        this.focusField();
        this.render();
      },
      project: () =>
        this.forwardToProject({
          author: m.fromMe ? "You" : c.person.name,
          at: m.at,
          section: SECTION_LABEL[open.section] ?? open.section,
          text: plainEmoji(m.text) || this.filesLine(m.files.map((f) => f.name), m.voice),
          send: (project, prompt) => this.api("POST", `chat/${encodeURIComponent(open.id)}/to-project`, { section: open.section, account: c.account?.id, messageId: m.id, project, prompt }),
        }),
      "site-request": () => void this.siteRequest(m.id),
      copy: () => this.copy(plainEmoji(m.text)),
      "open-file": () => void this.openFile(m.id),
      unread: () => this.markUnread(m.id),
      delete: () => this.deleteMsg(m.id, kind),
    };
    this.showEntries(x, y, entries.map((e) => ({ ...e, ...(e.action ? { run: run[e.action] } : {}) })));
  }

  /**
   * A site request message's menu: the person chats' (messageMenu) as far as SpokPay's admin API and Hub can do it:
   * Quote (no reply to a message there), Forward to AI, Copy text, Open attachment.
   */
  private srMsgMenu(id: string, x: number, y: number): void {
    const p = this.sr?.pane;
    if (p && id.startsWith("ai")) {
      // an AI card: the person chats' AI menu (Use as reply into the composer to the store, Copy text)
      const a = (p.ai ?? []).find((x) => `ai${x.id}` === id);
      if (!a) return;
      const drafts = a.role === "user" ? [] : (a.parts ?? []).flatMap((q) => (q.type === "draft" ? [q.text] : []));
      const entries = aiMenu({ drafts, text: a.text, canSend: !p.finished && !p.writeBlocked && a.role !== "user" });
      this.showEntries(x, y, entries.map((e) => ({ ...e, ...(e.use !== undefined ? { run: () => this.useDraft(e.use!) } : e.action === "copy" ? { run: () => this.copy(a.text) } : {}) })));
      return;
    }
    const it = p?.items.find((i) => i.id === id);
    if (!p || !it || it.kind !== "msg") return;
    const entries = messageMenu({ fromMe: it.mine, hasText: !!it.text, hasFiles: it.files.length > 0, canSend: !p.finished && !p.writeBlocked, aiOn: !p.finished, siteRequests: false, siteRequest: true, forwardTo: p.person?.name ?? "" });
    const run: Record<string, () => void> = {
      quote: () => {
        this.setTo(false);
        this.bus.draft = quoteInto(String(this.bus.draft ?? ""), it.text);
        this.focusField();
        this.render();
      },
      forward: () => {
        const f = it.files[0];
        this.forwarded = { id: it.id, name: it.author, text: it.text.slice(0, 160) || (f ? (f.image ? "Photo" : f.name) : "Message") };
        this.setTo(true);
        this.focusField();
        this.render();
      },
      owner: () => void this.srForwardToOwner(it),
      project: () =>
        this.forwardToProject({
          author: it.author,
          at: new Date(it.at).toISOString(),
          section: `SpokPay · ${p.ref}`,
          text: it.text || this.filesLine(it.files.map((f) => f.name), false),
          send: (project, prompt) => this.api("POST", `site-request/${encodeURIComponent(p.ref)}/to-project`, { messageId: it.id, project, prompt }),
        }),
      copy: () => this.copy(it.text),
      "open-file": () => {
        const f = it.files[0];
        if (!f) return;
        if (f.image && f.src) void this.srOpenImage(it.id, 0);
        else this.ctx.openExternal(f.url);
      },
    };
    this.showEntries(x, y, entries.map((e) => ({ ...e, ...(e.action ? { run: run[e.action] } : {}) })));
  }

  /**
   * Forward to <owner> (the store's linked person): their own chat opens (as their row in the list opens it), the
   * message's words go under its draft to them (not their AI) and its pictures are attached there (copied under Hub's
   * pastes folder, named after the picture so a second forward doesn't add it again), the field focused. Nothing is
   * sent: the user reads it and presses Send.
   */
  private async srForwardToOwner(it: { text: string; files: SrFileJson[] }): Promise<void> {
    const who = this.sr?.pane?.person;
    if (!who) return;
    const at = chatPlace(this.state, who.id, who.section);
    const opened = this.openPerson(at.id, at.section, at.store);
    // openPerson's first part ran: the site request is left and the person's chat is the open one
    const open = this.ui.open;
    if (!open || open.id !== at.id) return;
    this.setTo(false);
    this.bus.draft = forwardInto(String(this.bus.draft ?? ""), it.text);
    this.draftsChanged();
    this.focusField();
    this.render();
    const pics = it.files.filter((f) => f.image && f.src);
    const skipped = it.files.filter((f) => !(f.image && f.src)).map((f) => f.name);
    await opened;
    if (this.ui.open !== open) return;
    if (pics.length && this.noFiles()) return;
    const got: string[] = [];
    const dir = join(dataDir(), "pastes");
    for (const f of pics) {
      const stem = forwardedStem(f.src!);
      const had = this.files.find((x) => basename(x).startsWith(`${stem}.`));
      if (had) {
        got.push(had);
        continue;
      }
      try {
        const from = await this.fetchPath(f.src!);
        if (!from) throw new Error("not downloaded");
        const bytes = await readFile(from);
        if (bytes.length > 25 << 20) {
          skipped.push(f.name);
          continue;
        }
        const ext = pictureExt(bytes.subarray(0, 12), f.name) ?? (extname(f.name).slice(1).toLowerCase() || "jpg");
        await mkdir(dir, { recursive: true });
        const to = join(dir, `${stem}.${ext}`);
        await writeFile(to, bytes);
        got.push(to);
      } catch {
        skipped.push(f.name);
      }
    }
    if (this.ui.open !== open) return;
    this.addTo({ what: "person", at: this.filesPlace().at }, got, skipped.length ? `Not attached: ${skipped.join(", ")}` : "");
  }

  // ---------- Forward to Projects ----------

  /** The open Forward to Projects dialog: how it sends, Hub's projects, the one picked, the picker's search and keyboard row. */
  private fwd: { send: (project: string, prompt: string) => Promise<{ status: number; body: Record<string, unknown> }>; projects: FwdProject[]; selected: string | null; query: string; hi: string; loaded: boolean } | null = null;

  /** A message with no words: its files, as the quote shows it. */
  private filesLine(names: string[], voice: boolean): string {
    if (voice) return "Voice message";
    return names.length ? `📎 ${names.join(", ")}` : "Message";
  }

  /** Forward to Projects: the dialog (the message quoted, a prompt, the project), Hub's projects read meanwhile. */
  private forwardToProject(o: { author: string; at: string; section: string; text: string; send: (project: string, prompt: string) => Promise<{ status: number; body: Record<string, unknown> }> }): void {
    const b = this.bus;
    const meta = quoteMeta({ author: o.author, time: o.at ? hhmm(o.at) : "", section: o.section });
    const t = o.text.trim();
    b.fp_author = meta.author;
    b.fp_meta = meta.rest;
    b.fp_text = t.length > 600 ? `${t.slice(0, 600).trimEnd()}…` : t;
    b.fp_prompt = "";
    b.fp_can_send = false;
    b.fp_open = false;
    b.fp_query = "";
    this.fwd = { send: o.send, projects: [], selected: null, query: "", hi: "", loaded: false };
    this.renderFwd();
    this.openDialog("fwd-project", "Forward to Projects", fwdSubtitle(""), "Send", async () => {
      const f = this.fwd;
      if (!f) return;
      const prompt = String(b.fp_prompt ?? "").trim();
      if (!prompt) throw new Error("Write a prompt: what should change?");
      if (!f.selected) throw new Error(f.loaded ? "Pick a project" : "Still reading Hub's projects…");
      b.fp_open = false;
      const r = await f.send(f.selected, prompt);
      const chat = r.body.chat;
      if (r.status !== 200 || chat == null) throw new Error(String(r.body.error ?? "The chat didn't start"));
      // Projects, on the new chat
      this.ctx.openChat?.(String(chat));
    });
    this.dialogCancel = () => {
      this.fwd = null;
      b.fp_open = false;
    };
    b.d_text = fwdSubtitle(this.fwdProject()?.name ?? "");
    void this.loadFwdProjects();
  }

  private fwdProject(): FwdProject | null {
    const f = this.fwd;
    return f?.projects.find((p) => p.id === f.selected) ?? null;
  }

  private async loadFwdProjects(): Promise<void> {
    const f = this.fwd;
    if (!f) return;
    const r = await this.api("GET", "projects").catch((e: unknown) => ({ status: 500, body: { error: e instanceof Error ? e.message : String(e) } as Record<string, unknown> }));
    if (this.fwd !== f) return;
    f.loaded = true;
    if (r.status !== 200) {
      this.bus.d_error = String(r.body.error ?? "Couldn't read Hub's projects");
    } else {
      f.projects = (Array.isArray(r.body.projects) ? r.body.projects : []) as FwdProject[];
      f.selected = typeof r.body.selected === "string" ? r.body.selected : (f.projects[0]?.id ?? null);
    }
    this.renderFwd();
  }

  private renderFwd(): void {
    const f = this.fwd;
    const b = this.bus;
    if (!f) return;
    const p = this.fwdProject();
    b.fp_name = p ? p.name : f.loaded ? "Pick a project" : "Reading Hub's projects…";
    b.fp_path = p?.short ?? "";
    if (b.dialog === "fwd-project") b.d_text = fwdSubtitle(p?.name ?? "");
    const rows = pickerRows(f.projects, f.query, f.selected);
    b.fp_rows = rows.map((r) => ({ ...r, name: r.kind === "head" ? r.name.toUpperCase() : r.name, hi: r.kind === "item" && r.id === f.hi }));
    // the list's height: every row, at most ~9 projects (it scrolls past that)
    const h = rows.reduce((n, r) => n + (r.kind === "head" ? 26 : 32), 8);
    b.fp_list_h = Math.min(h, 304);
  }

  private fwdToggle(): void {
    const f = this.fwd;
    if (!f) return;
    if (this.bus.fp_open) return this.fwdClosePicker();
    f.query = "";
    f.hi = f.selected ?? "";
    this.bus.fp_query = "";
    this.renderFwd();
    this.bus.fp_open = true;
  }

  private fwdClosePicker(): void {
    this.bus.fp_open = false;
    this.bus.fp_focus_rev = (Number(this.bus.fp_focus_rev) || 0) + 1;
  }

  private fwdPick(id: string): void {
    const f = this.fwd;
    if (!f || !f.projects.some((p) => p.id === id)) return;
    f.selected = id;
    this.bus.d_error = "";
    this.renderFwd();
    this.fwdClosePicker();
  }

  // ---------- SpokPay site requests ----------

  /** Open Site Request: SpokPay's agent drafts it from this message; its card shows in the chat. */
  private async siteRequest(messageId: string): Promise<void> {
    const open = this.ui.open;
    const c = this.chat;
    if (!open || !c) return;
    const r = await this.api("POST", `chat/${encodeURIComponent(open.id)}/site-request`, { section: open.section, account: c.account?.id, messageId });
    if (r.status !== 200) this.setToast(String(r.body.error ?? "Couldn't start the site request"));
    void this.loadChat(false);
  }

  /** A site request card's buttons: a proposal (p<id>) or one being drafted (q<message id>). */
  private async cardAct(rowId: string, act: string): Promise<void> {
    const open = this.ui.open;
    const c = this.chat;
    if (!open || !c) return;
    if (rowId.startsWith("q")) {
      const mid = rowId.slice(1);
      const p = (c.proposing ?? []).find((x) => x.messageId === mid);
      if (act === "agent" && p?.chat) this.ctx.openChat?.(p.chat);
      else if (act === "local") await this.api("POST", `proposing/${encodeURIComponent(mid)}/local`, { personId: open.id, section: open.section, account: c.account?.id });
      else if (act === "dismiss") await this.api("DELETE", `proposing/${encodeURIComponent(mid)}`);
      void this.loadChat(false);
      return;
    }
    const p = (c.proposals ?? []).find((x) => `p${x.id}` === rowId);
    if (!p) return;
    const path = `proposal/${encodeURIComponent(p.id)}`;
    if (act === "agent" && p.chat) return this.ctx.openChat?.(p.chat);
    if (act === "edit") return this.proposalDialog(p.id);
    if (act === "discard") {
      await this.api("DELETE", path);
      this.setToast("Proposal discarded");
    } else if (act === "open") {
      if (!p.store) return this.proposalDialog(p.id);
      const r = await this.api("POST", `${path}/open`, {});
      if (r.status !== 200) this.setToast(String(r.body.error ?? "Not opened"));
      else if ((r.body.state as { kind?: string; ref?: string } | undefined)?.kind === "opened") this.setToast(`Site request ${(r.body.state as { ref: string }).ref} opened`);
    }
    void this.loadChat(false);
  }

  /** Edit a proposal before Open: the store (its SpokPay slug), the subject and the details the store reads. */
  private proposalDialog(id: string): void {
    const p = (this.chat?.proposals ?? []).find((x) => x.id === id);
    if (!p) return;
    const b = this.bus;
    b.f_store = p.store?.slug ?? "";
    b.f_subject = p.subject;
    b.f_details = p.details;
    this.openDialog("proposal", "Site request", "The store reads the subject and the details (in Portuguese). Open sends it to SpokPay.", "Save", async () => {
      const slug = String(b.f_store ?? "").trim().toLowerCase();
      if (slug && !/^[a-z0-9][a-z0-9-]{0,99}$/.test(slug)) throw new Error("The store is its SpokPay slug: lowercase letters, numbers and dashes");
      const subject = String(b.f_subject ?? "").trim();
      const details = String(b.f_details ?? "").trim();
      if (!subject || !details) throw new Error("A site request needs a subject and details");
      const fields = { category: p.category, subject, details, brief: (p as unknown as { brief?: unknown }).brief ?? {} };
      const r = await this.api("PATCH", `proposal/${encodeURIComponent(id)}`, { fields, store: slug ? { slug, name: slug === p.store?.slug ? p.store.name : slug } : null });
      if (r.status !== 200) throw new Error(String(r.body.error ?? "Not saved"));
      void this.loadChat(false);
    });
  }

  // ---------- people ----------

  private async removeFromStore(id: string, store: string): Promise<void> {
    const p = this.person(id);
    if (!p) return;
    await this.api("PATCH", `person/${encodeURIComponent(id)}`, { storeIds: p.storeIds.filter((s) => s !== store) });
    this.setToast(`Removed ${p.name} from ${this.state?.stores.find((s) => s.id === store)?.name ?? "the store"}`, "Undo", () => void this.api("PATCH", `person/${encodeURIComponent(id)}`, { storeIds: p.storeIds }));
  }

  private async deletePerson(id: string): Promise<void> {
    const r = await this.api("DELETE", `person/${encodeURIComponent(id)}`);
    const p = r.body.person as Record<string, unknown> | undefined;
    if (this.ui.open?.id === id) {
      this.ui.open = null;
      this.chat = null;
    }
    this.render();
    if (p) this.setToast(`Deleted ${String(p.name || "them")}`, "Undo", () => void this.api("POST", "people", { ...p, restore: true }));
  }

  private async saveNotes(text: string): Promise<void> {
    const open = this.ui.open;
    if (!open || !this.panelData || (this.panelData.person.notes ?? "") === text) return;
    this.panelData.person.notes = text;
    await this.api("PATCH", `person/${encodeURIComponent(open.id)}`, { notes: text });
  }

  // ---------- dialogs ----------

  private openDialog(kind: string, title: string, text: string, ok: string, run: () => Promise<void> | void, danger = false): void {
    const b = this.bus;
    this.dialogCancel = null;
    b.d_title = title;
    b.d_text = text;
    b.d_ok = ok;
    b.d_danger = danger;
    b.d_error = "";
    b.d_busy = false;
    this.dialogOk = run;
    b.dialog = kind;
  }

  private dialogCancel: (() => void) | null = null;

  private closeDialog(): void {
    const c = this.dialogCancel;
    this.dialogCancel = null;
    this.bus.dialog = "";
    this.dialogOk = null;
    c?.();
  }

  private async okDialog(): Promise<void> {
    const f = this.dialogOk;
    if (!f) return this.closeDialog();
    if (this.bus.d_busy) return; // Enter again while it saves
    this.bus.d_busy = true;
    // (closed meanwhile, maybe with another dialog open: that one isn't ours to touch)
    try {
      await f();
      if (this.dialogOk === f && this.bus.dialog !== "signin") this.closeDialog();
    } catch (e) {
      if (this.dialogOk === f) this.bus.d_error = e instanceof Error ? e.message : String(e);
    } finally {
      if (this.dialogOk === f || !this.dialogOk) this.bus.d_busy = false;
    }
  }

  private confirm(title: string, text: string, ok: string, run: () => Promise<void>): void {
    this.openDialog("confirm", title, text, ok, run, true);
  }

  private renameDialog(id: string): void {
    const p = this.person(id);
    if (!p) return;
    this.bus.f_name = p.name;
    this.openDialog("rename", `Rename ${p.name}`, "Your own name for them: shown everywhere, never overwritten by Discord, Gmail or WhatsApp.", "Rename", async () => {
      const name = String(this.bus.f_name ?? "").trim();
      if (name) await this.api("PATCH", `person/${encodeURIComponent(id)}`, { name });
    });
  }

  private async setSocials(id: string, fn: (l: string[]) => string[]): Promise<void> {
    const cur = this.panelData?.person.id === id ? this.panelData.person.socials ?? [] : [];
    const r = await this.api("PATCH", `person/${encodeURIComponent(id)}`, { socials: fn(cur) });
    if (r.status !== 200) throw new Error(String(r.body.error ?? "Not saved"));
    if (this.ui.open?.id === id) await this.loadPanel();
  }

  private socialDialog(id: string): void {
    this.bus.f_socials = "";
    this.openDialog("social", "Add a social profile", "Paste their TikTok, Instagram or YouTube profile link: the panel shows its 3 latest uploads, and their picture becomes the profile's.", "Add", async () => {
      const url = String(this.bus.f_socials ?? "").trim();
      if (!/(tiktok\.com|instagram\.com|youtube\.com|youtu\.be)/i.test(url)) throw new Error("Paste a TikTok, Instagram or YouTube profile link");
      const before = this.panelData?.person.socials?.length ?? 0;
      await this.setSocials(id, (l) => [...l, url]);
      if ((this.panelData?.person.socials?.length ?? 0) === before) throw new Error("That isn't a profile link, or it's there already");
    });
  }

  /** The panel's PARTNERSHIP editor: the deal they have (or a commission to fill in), Save while it's valid. */
  private dealDialog(id: string): void {
    const d = this.panelData?.person.id === id ? this.panelData : null;
    if (!d) return;
    const f = partnershipForm(normPartnership(d.person.partnership));
    const b = this.bus;
    b.f_deal_kind = f.kind;
    b.f_deal_percent = f.percent;
    b.f_deal_fixed = f.fixed;
    b.f_deal_every = f.every;
    b.f_deal_video = f.video;
    b.f_deal_set = !!normPartnership(d.person.partnership);
    this.dealEdited();
    this.openDialog("partnership", "Partnership", `What ${d.name || "they"} get${d.name ? "s" : ""} from working with you.`, "Save", async () => {
      const deal = partnershipOfForm(this.dealForm());
      if (!deal) throw new Error(this.bus.f_deal_kind === "commission" ? "A commission is over 0% and at most 100%" : "Type an amount over R$ 0, like 500 or 1.500,50");
      await this.setDeal(id, deal);
    });
  }

  private dealForm(): PartnershipForm {
    const b = this.bus;
    const kind = String(b.f_deal_kind ?? "");
    return {
      kind: kind === "fixed" || kind === "video" ? kind : "commission",
      percent: String(b.f_deal_percent ?? ""),
      fixed: String(b.f_deal_fixed ?? ""),
      every: b.f_deal_every === "week" ? "week" : "month",
      video: String(b.f_deal_video ?? ""),
    };
  }

  private dealEdited(): void {
    this.bus.f_deal_valid = partnershipOfForm(this.dealForm()) !== null;
    this.bus.d_error = "";
  }

  /** Their deal saved (null: removed), then shown in the panel at once. */
  private async setDeal(id: string, deal: Partnership | null): Promise<void> {
    const r = await this.api("PATCH", `person/${encodeURIComponent(id)}`, { partnership: deal });
    if (r.status !== 200) throw new Error(String(r.body.error ?? "Not saved"));
    const saved = (r.body.person as { partnership?: Partnership } | null | undefined)?.partnership;
    if (this.panelData?.person.id === id) {
      if (saved) this.panelData.person.partnership = saved;
      else delete this.panelData.person.partnership;
      this.render();
    }
  }

  /** The editor's Remove deal: gone from them, and the editor closes. */
  private async removeDeal(id: string): Promise<void> {
    if (this.bus.dialog !== "partnership" || this.bus.d_busy) return;
    this.bus.d_busy = true;
    try {
      await this.setDeal(id, null);
      if (this.bus.dialog === "partnership") this.closeDialog();
    } catch (e) {
      this.bus.d_error = e instanceof Error ? e.message : String(e);
    } finally {
      this.bus.d_busy = false;
    }
  }

  private renderChips(): void {
    const s = this.state;
    if (!s) return;
    this.bus.f_chips = s.stores.map((st) => ({ id: `s:${st.id}`, label: st.name, on: !!this.chipState.get(`s:${st.id}`), color: st.color }));
    this.bus.f_lists = s.lists.map((l) => ({ id: `l:${l.id}`, label: l.name, on: !!this.chipState.get(`l:${l.id}`), color: "#64748b" }));
  }

  private renderColors(): void {
    this.bus.f_colors = COLORS.map((c) => ({ id: c, label: c, on: c === this.colorPick, color: c }));
  }

  /** `section`: the one it's opened from ("" = All people); it decides whether SpokPay's own fields show (spokpayFields). */
  private personDialog(id: string | null, section?: string, store?: string): void {
    const b = this.bus;
    const s = this.state;
    if (!s) return;
    this.chipState.clear();
    void (async () => {
      let p: PanelJson["person"] | null = null;
      let found: string[] = [];
      if (id) {
        const r = await this.api("GET", `person/${encodeURIComponent(id)}`);
        if (r.status !== 200) return;
        const panel = r.body as unknown as PanelJson;
        p = panel.person;
        found = splitCards(panel.storeCards ?? []).stores.filter((c) => c.slug).map((c) => c.slug);
      }
      // the SpokPay store field: the stores set here, else the ones the panel finds on its own (left as is, they stay found)
      const storesShown = storeFieldText(p?.spokpayStores ?? found);
      b.f_name = p?.name ?? "";
      b.f_discord = p ? p.discordId || (p.discordUsername ? `@${p.discordUsername}` : "") : "";
      b.f_email = p?.email ?? "";
      b.f_whatsapp = p?.whatsapp ? `+${p.whatsapp}` : "";
      b.f_socials = (p?.socials ?? []).join(" ");
      b.f_spstore = storesShown;
      b.f_blox = p?.bloxSurvivors ?? "";
      b.f_server = p?.discordServer ?? "";
      for (const sid of p?.storeIds ?? (store ? [store] : [])) this.chipState.set(`s:${sid}`, true);
      for (const lid of p?.listIds ?? (section && section !== "stores" ? [section] : [])) this.chipState.set(`l:${lid}`, true);
      this.renderChips();
      // SpokPay store, Blox Survivors and Discord server: only when opened from the SpokPay section
      const spokpay = spokpayFields(section);
      b.f_spokpay = spokpay;
      this.openDialog("person", p ? `Edit ${p.name || "person"}` : "Add person", "", p ? "Save" : "Add", async () => {
        const discord = String(b.f_discord ?? "").trim().replace(/^@/, "");
        const socials = socialsField(String(b.f_socials ?? ""), p?.socials ?? []);
        if (socials.error) throw new Error(socials.error);
        // (opened elsewhere: its fields aren't shown, and what they hold is left as it is)
        const storeText = spokpay ? String(b.f_spstore ?? "").trim() : "";
        const stores = storeField(storeText);
        if (stores.error) throw new Error(stores.error);
        const bloxText = spokpay ? String(b.f_blox ?? "").trim() : "";
        const blox = bloxUrl(bloxText);
        if (bloxText && !blox) throw new Error(`Not a web address: ${bloxText}`);
        const serverText = spokpay ? String(b.f_server ?? "").trim() : "";
        const server = discordUrl(serverText);
        if (serverText && !server) throw new Error(`Not a Discord invite (discord.gg/…): ${serverText}`);
        const fields: Record<string, unknown> = {
          name: String(b.f_name ?? "").trim(),
          email: String(b.f_email ?? "").trim(),
          whatsapp: String(b.f_whatsapp ?? "").trim(),
          storeIds: [...this.chipState].filter(([k, v]) => v && k.startsWith("s:")).map(([k]) => k.slice(2)),
          listIds: [...this.chipState].filter(([k, v]) => v && k.startsWith("l:")).map(([k]) => k.slice(2)),
          socials: socials.urls,
        };
        if (spokpay) Object.assign(fields, { bloxSurvivors: blox, discordServer: server });
        if (spokpay && (p?.spokpayStores || storeText !== storesShown.trim())) fields.spokpayStores = stores.stores;
        if (/^\d{15,21}$/.test(discord)) fields.discordId = discord;
        else if (discord) fields.discordUsername = discord;
        else if (p) Object.assign(fields, { discordId: "", discordUsername: "" });
        if (p) {
          const r = await this.api("PATCH", `person/${encodeURIComponent(p.id)}`, fields);
          if (r.status !== 200) throw new Error(String(r.body.error ?? "Not saved"));
          if (this.ui.open?.id === p.id) void this.loadPanel();
        } else {
          const r = await this.api("POST", "people", fields);
          if (r.status !== 200 || r.body.ok === false) throw new Error(String(r.body.error ?? "Not added"));
          const np = r.body.person as { id?: string } | undefined;
          await this.refresh();
          if (np?.id) void this.openPerson(np.id, section ?? "", store ?? "");
        }
      });
    })();
  }

  private storeDialog(id: string | null, created?: (storeId: string) => void): void {
    const st = id ? this.state?.stores.find((s) => s.id === id) : undefined;
    this.bus.f_name = st?.name ?? "";
    this.colorPick = st?.color ?? COLORS[(this.state?.stores.length ?? 0) % COLORS.length]!;
    this.renderColors();
    this.bus.f_chips = [];
    this.bus.f_lists = [];
    this.openDialog("store", st ? `Edit ${st.name}` : "New store", "", st ? "Save" : "Create", async () => {
      const name = String(this.bus.f_name ?? "").trim();
      if (!name) throw new Error("A store needs a name");
      const r = st ? await this.api("PATCH", `stores/${encodeURIComponent(st.id)}`, { name, color: this.colorPick }) : await this.api("POST", "stores", { name, color: this.colorPick });
      if (r.status !== 200) throw new Error(String(r.body.error ?? "Not saved"));
      const sid = (r.body.store as { id?: string } | undefined)?.id;
      if (!st && sid && created) created(sid);
    });
  }

  private qrConn = "";

  private async showQr(text: string | null, connId: string): Promise<void> {
    if (this.bus.dialog !== "qr" || this.qrConn !== connId) {
      this.qrConn = connId;
      // closing the dialog cancels the link (the connection goes back to signed out)
      this.openDialog("qr", "Link WhatsApp", "On your phone: WhatsApp › Settings › Linked devices › Link a device, then scan this code.", "", () => {});
      this.dialogCancel = () => void this.api("POST", `connections/${encodeURIComponent(connId)}/cancel`);
    }
    if (!text) {
      this.bus.has_qr = false;
      return;
    }
    this.qr ??= (await loadQr()) as (t: string) => Pixels;
    this.bus.qr = this.qr(text);
    this.bus.has_qr = true;
  }

  private toggle(set: Set<string>, id: string): void {
    if (set.has(id)) set.delete(id);
    else set.add(id);
    this.render();
    this.saveFolds();
  }

  /** The sidebar's folds as last left on this PC (the engine's folds.json): sections, stores, Settled, Site requests. */
  private async loadFolds(): Promise<void> {
    const r = await this.ctx.call("GET", "v1/persons/folds").catch(() => null);
    if (!r || r.status !== 200) return;
    const f = foldsOf(r.body);
    this.ui.closed = new Set(f.closed);
    this.ui.stores = new Set(f.stores);
    this.ui.settledOpen = new Set(f.settledOpen);
    this.ui.order = f.order;
  }

  /** The sidebar's sections top first, as shown (Stores and the engine's lists, in the order the user dragged them). */
  private sections(): string[] {
    return sectionOrder(["stores", ...(this.state?.lists ?? []).map((l) => l.id)], this.ui.order);
  }

  /** Section `from` takes section `to`'s place in the sidebar (a drag, or the section menu's Move up / Move down). */
  private moveSectionTo(from: string, to: string): void {
    const next = moveSection(this.sections(), from, to);
    if (!next) return this.render();
    this.ui.order = next;
    this.render();
    this.saveFolds();
  }

  private saveFolds(): void {
    const body = { closed: [...this.ui.closed], stores: [...this.ui.stores], settledOpen: [...this.ui.settledOpen], order: this.ui.order ?? [] };
    void this.ctx.call("POST", "v1/persons/folds", undefined, body).catch(() => {});
  }

  private setToast(text: string, action = "", run?: () => void): void {
    this.bus.toast = text;
    this.bus.toast_action = action;
    this.toastAction = run ?? null;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    if (text) this.toastTimer = setTimeout(() => this.setToast(""), action ? 8000 : 4000);
  }

  stop(): void {
    this.alive = false;
    this.gifs.stop();
    this.attached.stop();
  }
}

let tab: PersonsTab | null = null;

export const personsUi: TabUi = {
  id: "persons",
  mount: async (ctx) => {
    tab = new PersonsTab(ctx);
    Reflect.set(Reflect.get(ctx.win, "PersonsBus") as object, "ready", true);
    await tab.start();
  },
  focus: (on) => tab?.["gifs"].focus(on),
  shown: (on) => {
    tab?.["gifs"].shown(on);
    if (on) void tab?.["refresh"]().then(() => tab?.["seenOpen"]());
    else tab?.["trim"]();
  },
  snapshot: () => tab?.snapshot() ?? null,
  restore: (s) => tab?.restore(s),
};

/** A page's Person AI is working: an answer being written or waited for (its question queued). */
export function aiWaiting(ai: readonly AiJson[]): boolean {
  return ai.some((a) => a.streaming || a.queued);
}

/** A request's turn with the AI is on its way: a note queued, or an answer being written. */
function srAiBusy(ai: readonly AiJson[]): boolean {
  return ai.some((a) => a.streaming || a.queued);
}

/** The engine's folds reply (GET v1/persons/folds), anything odd left out. */
export function foldsOf(v: unknown): { closed: string[]; stores: string[]; settledOpen: string[]; order: string[] } {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const ids = (x: unknown): string[] => (Array.isArray(x) ? x.filter((y): y is string => typeof y === "string") : []);
  return { closed: ids(o.closed), stores: ids(o.stores), settledOpen: ids(o.settledOpen), order: ids(o.order) };
}
