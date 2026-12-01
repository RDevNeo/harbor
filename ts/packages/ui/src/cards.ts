import { basename } from "node:path";
import * as slint from "slint-ui";
import { actions, attachBefore, attachments, type Card, hasChatLink, stripAttachments, type Shown, chatLinks, dividerLook, FORK_DIVIDER, groups, labelChatLinks, noticeLook, project, runLook, senderLook, toolLook, type Viewer, webLinks } from "@harbor/net";
import { clock } from "./logic/team.ts";
import type { Item } from "@harbor/store";
import { captchaRoles, type CaptchaRole } from "@harbor/net";
import { chipHead, chipSnippet, chipTip, isChat, mentionFromJson } from "./logic/mentions.ts";
import { type Part, parts } from "./logic/usertext.ts";
import { type Block, blockScope, blocks, escape, type Link, linkWords, type MdLinkData, type Placed, place, registerBlock, releaseBlocks } from "./markdown.ts";
import { pictureGrid, sameFileCard } from "./filecards.ts";
import type { CardData, CiteData, FileCardData, MdBlockData, MediaRow, PicData } from "./window.ts";

/** Folded and opened state of one chat's cards, by seq. */
export interface Opened {
  /** Names its cards' markdown blocks (`blockOwner`): their keys go when the card is built again or leaves. */
  id: string;
  /** How many of the latest cards are built: scrolling up (or "Show earlier messages") raises it by PAGE,
   * and `trim` puts it back once the reader is at the end again. */
  limit: number;
  /** When `limit` last grew (ms), for `trim`. */
  grew: number;
  /** The cards built for the cards shown, by seq: streaming changes one item at a time, so the others keep
   * their card and their markdown isn't parsed again. Cards that leave the window leave this too. */
  memo: Map<number, { item: Item; sig: string; data: CardData | null; joins?: Joins }>;
  /** Set while a chat's first frame is built (px): only the latest cards that fill that much are built (by
   * `guessHeight`), the others of the page keep their memo for the build that follows. */
  fill?: number | undefined;
  /** Tool runs opened (by the seq of their first card). */
  groups: Set<number>;
  /** Tool calls, notices and thinking expanded. */
  cards: Set<number>;
}

/** A user card's look in a run of joined messages, kept with its memo so the same card is the same object. */
interface Joins {
  joined: boolean;
  tight: boolean;
  data: CardData;
}

export const PAGE = 15;
export const EARLIER = -5;

export const newOpened = (): Opened => ({ id: blockScope(), limit: PAGE, grew: 0, memo: new Map(), groups: new Set(), cards: new Set() });

/** The owner of card `seq`'s markdown blocks in a chat's transcript (markdown.ts `registerBlock`). */
export const blockOwner = (open: Opened, seq: number): string => `${open.id}.${seq}`;

/** One more page of earlier cards. */
export function earlier(open: Opened, at = Date.now()): void {
  open.limit += PAGE;
  open.grew = at;
}

/** Back to the latest PAGE cards; the next build lets the others' cards (and so their images) go. False: nothing to trim. */
export function trim(open: Opened): boolean {
  if (open.limit <= PAGE) return false;
  open.limit = PAGE;
  return true;
}

/** A chat no longer shown keeps none of its built cards. */
export function forget(open: Opened): void {
  open.limit = PAGE;
  for (const seq of open.memo.keys()) releaseBlocks(blockOwner(open, seq));
  open.memo.clear();
}

const TOOL_TEXT_MAX = 4000;
const RESULT_MAX = 8000;
const DETAIL_MAX = 6000;

export function clip(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

function styled(md: string): slint.StyledText {
  try {
    return slint.StyledText.fromMarkdown(md);
  } catch {
    return slint.StyledText.fromPlainText(md);
  }
}

function blockData(b: Block, at: Placed, seq: number, owner: string | null, index: number): MdBlockData {
  const base: MdBlockData = {
    kind: b.kind,
    text: slint.StyledText.fromPlainText(""),
    code: "",
    level: 0,
    marker: "",
    depth: 0,
    quote: b.quote,
    table: [],
    gap: at.gap,
    after: at.after,
    bar_top: at.barTop,
    bar_bottom: at.barBottom,
    trim: 0,
    plain: "",
    links: [],
    key: "",
  };
  switch (b.kind) {
    case "p":
      return { ...base, text: styled(b.text), plain: b.plain, links: linkWords(b), key: registerBlock(b.plain, seq, owner, index) };
    case "h":
      return { ...base, text: styled(b.level <= 1 ? `**${b.text}**` : b.text), level: b.level, plain: b.plain, links: linkWords(b), key: registerBlock(b.plain, seq, owner, index) };
    case "li":
      return { ...base, text: styled(b.text), marker: b.marker, depth: b.depth, plain: b.plain, links: linkWords(b), key: registerBlock(b.plain, seq, owner, index) };
    case "code":
      return { ...base, code: b.text };
    case "hr":
      return base;
    case "table": {
      const width = Math.max(0, ...b.rows.map((r) => r.length));
      const weights = columnWeights(Array.from({ length: width }, (_, c) => b.cells.map((r) => r[c]?.plain ?? "")));
      const cell = (r: number, c: number) => {
        const p = b.cells[r]?.[c] ?? { plain: "", links: [] };
        return { text: styled(b.rows[r]?.[c] ?? ""), plain: p.plain, links: linkWords(p), weight: weights[c] ?? 1 };
      };
      const table = b.rows.map((_, r) => ({ cells: Array.from({ length: width }, (_, c) => cell(r, c)) }));
      return { ...base, table };
    }
  }
}

/** How much of the shrinking each table column takes when the table is wider than the message column (its cells'
 * `horizontal-stretch`): by the cube of its longest cell, so a long column wraps first and short ones keep their
 * width (Slint shrinks every column by the same amount times its stretch, down to its minimum). At most 1: a grid
 * column's stretch is the least of 1 and its cells'. */
export function columnWeights(cols: string[][]): number[] {
  const longest = cols.map((cells) => Math.max(1, ...cells.map((c) => [...c].length)));
  const most = Math.max(1, ...longest);
  return longest.map((n) => Math.max(0.001, (n / most) ** 3));
}

const sources = new WeakMap<MdBlockData, string>();

/** `seq`: the transcript item the text is in, so a selection of it can be mentioned (-1: none). `owner`: the card
 * whose blocks these are (`blockOwner`), so their keys are its own and go with it; null: numbered ones (other pages).
 * `bold`: bold spans drawn bold (a Person AI bubble). */
export function mdBlocks(md: string, seq = -1, owner: string | null = null, bold = false): MdBlockData[] {
  const bs = blocks(md, bold);
  const at = place(bs);
  const out = bs.map((b, i) => {
    const d = blockData(b, at[i] as Placed, seq, owner, i);
    sources.set(d, JSON.stringify([b, at[i], seq]));
    return d;
  });
  const last = out.at(-1);
  if (last && (last.kind === "p" || last.kind === "li" || last.kind === "h") && last.after === 0) last.trim = 3;
  return out;
}

/**
 * A page's parsed markdown (PR and issue bodies, comments) by its text: the same text gives the same blocks, so
 * the window's rows stay as they are. What the last render (`drawn`) didn't draw goes, its blocks' keys with it:
 * kept by the page for the life of the process, it once held every body and comment ever opened.
 */
export class PageBlocks {
  private now = new Map<string, { blocks: MdBlockData[]; owner: string }>();
  private before = new Map<string, { blocks: MdBlockData[]; owner: string }>();

  constructor(private shape: (b: MdBlockData[]) => MdBlockData[] = (b) => b) {}

  get(md: string): MdBlockData[] {
    let e = this.now.get(md) ?? this.before.get(md);
    if (e === undefined) {
      const owner = blockScope("p");
      e = { blocks: this.shape(mdBlocks(md, -1, owner)), owner };
    }
    this.before.delete(md);
    this.now.set(md, e);
    return e.blocks;
  }

  /** After a render that drew everything shown: what it didn't ask for goes. */
  drawn(): void {
    for (const e of this.before.values()) releaseBlocks(e.owner);
    this.before = this.now;
    this.now = new Map();
  }

  get size(): number {
    return this.now.size + this.before.size;
  }
}

/** Two parses of the same markdown block: the older one can stay on screen, its key (the same one) still points at the same text. */
export function sameBlock(a: MdBlockData, b: MdBlockData): boolean {
  if (a === b) return true;
  const s = sources.get(a);
  return s !== undefined && s === sources.get(b) && a.trim === b.trim && a.key === b.key;
}

/** A user's message as its bubble draws it: a mentioned chat and a bare web address (the rule a reply's text
 *  follows, `webLinks`) are links; a tag or a command is only coloured as one (`harbor:token`), not clickable. */
export function userText(ps: readonly Part[]): { text: slint.StyledText; plain: string; links: MdLinkData[] } {
  const runs: { text: string; url: string | null }[] = [];
  for (const p of ps) {
    if (p.kind === "chat") runs.push({ text: p.text, url: `harbor:chat/${p.chat}` });
    else if (p.kind !== "plain") runs.push({ text: p.text, url: TOKEN });
    else {
      let at = 0;
      for (const [a, z] of webLinks(p.text)) {
        if (a > at) runs.push({ text: p.text.slice(at, a), url: null });
        runs.push({ text: p.text.slice(a, z), url: p.text.slice(a, z) });
        at = z;
      }
      if (at < p.text.length) runs.push({ text: p.text.slice(at), url: null });
    }
  }
  let md = "";
  let plain = "";
  const links: Link[] = [];
  for (const r of runs) {
    const one = (s: string) => (s === "" ? "" : r.url === null ? escape(s) : `[${escape(s)}](<${r.url.replace(/[<>]/g, "")}>)`);
    md += r.text.split("\n").map(one).join("\\\n");
    const from = Buffer.byteLength(plain);
    plain += r.text;
    if (r.url !== null && r.url !== TOKEN) links.push({ from, to: Buffer.byteLength(plain), url: r.url });
  }
  let text: slint.StyledText;
  try {
    text = slint.StyledText.fromMarkdown(md);
  } catch {
    text = slint.StyledText.fromPlainText(plain);
  }
  return { text, plain, links: linkWords({ plain, links }) };
}

const TOKEN = "harbor:token";

/** The messages a user's message mentions, as the composer's chips over its text, each with the note written under it
 * (a mentioned chat is a link in the text instead: `parts`). */
export function cites(ms: readonly unknown[]): CiteData[] {
  return ms.flatMap((v) => {
    const m = mentionFromJson(v);
    return m === null || isChat(m) ? [] : [{ head: chipHead(m), snippet: chipSnippet(m), tip: chipTip(m, false), note: m.note.trim() }];
  });
}

/** A message with no text, as its mentions read in one bubble of plain text: each one's note, else its chip. */
export function citesLabel(ms: readonly unknown[]): string {
  return cites(ms)
    .map((c) => (c.note !== "" ? c.note : `@${c.head} ${c.snippet}`))
    .join("\n");
}

function blank(seq: number): CardData {
  return { kind: "", seq, blocks: [], text: "", label: "", icon: "", tone: "", detail: "", result: "", open: false, pending: false, expandable: false, sender: "", joined: false, tight: false, files: [], pics: [], pics_w: 0, pics_h: 0, steer: false, url: "", actions: [], time: "", media: [], cites: [] };
}

/** The row over the bubble for a message written elsewhere: a phone or PC icon and the person (net's look.ts `senderLook`). */
function senderLine(c: Extract<Card, { kind: "user" }>): { sender: string; icon: string } {
  const l = senderLook(c);
  return { sender: l.name, icon: l.glyph };
}

/** An image drawn under the reply leaves its markdown reference out of the text (media.rs `strip_refs`). */
export function stripDrawn(text: string, drawn: readonly string[]): string {
  if (drawn.length === 0) return text;
  return text.replace(/!\[[^\]]*\]\(([^)\s]*)[^)]*\)/g, (ref, target: string) => (drawn.some((p) => p.endsWith(target.replace(/^~\//, "").replace(/^\.\//, ""))) ? "" : ref));
}

/** The images a card shows, as the window draws them; none until they are decoded. */
export type MediaOf = (c: Card) => MediaRow[];

/** The cards of a user message's files, or of those a reply attached, as they're drawn now (filecards.ts). */
export type FilesOf = (c: Card) => FileCardData[];

/** What a card shows of files: their cards, and a user message's pictures in their box. */
function withFiles(d: CardData, files: FileCardData[], media: MediaRow[]): CardData {
  // Where each was among the reply's blocks stays.
  const placed = files.map((f, i) => ({ ...f, after: d.files[i]?.after ?? 0 }));
  if (d.kind !== "user") return { ...d, files: placed, media };
  const box = pictureGrid(media.map((m) => ({ width: m.w, height: m.h, video: m.video })));
  const pics: PicData[] = media.map((m, at) => ({ ...(box.places[at] ?? { x: 0, y: 0, w: 0, h: 0 }), image: m.image, video: m.video, dur: "", loading: false, at, tip: m.path }));
  return { ...d, files: placed, media, pics, pics_w: box.w, pics_h: box.h };
}

/** The title a chat link (`harbor://chat/…`, as written) reads as: the chat's, or why it can't open (net's chatlink.ts `chatLinkTarget`). */
export type LinkTitle = (url: string) => string;

/** A reply's text with its bare chat links as markdown links labelled with their chat's title (chat.rs `labelled`). */
export function labelLinks(md: string, title: LinkTitle | null): string {
  return title === null || !hasChatLink(md) ? md : labelChatLinks(md, title);
}

/** What a reply's chat links read as now, for its card's signature: a renamed chat redraws it. */
function linkSig(text: string, title: LinkTitle | null): string {
  if (title === null || !hasChatLink(text)) return "";
  return chatLinks(text)
    .map(([u]) => title(u))
    .join("|");
}

/** A Discord captcha notice (net's `captchaRoles`): one plain line, or nothing. */
function captchaCard(d: CardData, c: Extract<Card, { kind: "notice" }>, r: CaptchaRole): CardData | null {
  if (r.role === "none") return null;
  const l = noticeLook(c, r);
  return { ...d, kind: "notice", icon: l.glyph, text: l.text };
}

function cardData(c: Card, seq: number, open: Opened, off: number, mediaOf: MediaOf, filesOf: FilesOf, captcha?: CaptchaRole, linkTitle: LinkTitle | null = null): CardData | null {
  const at = c.kind === "user" || c.kind === "text" ? c.at : 0;
  const d = { ...blank(seq), actions: c.kind === "user" || c.kind === "text" ? actions(c) : [], time: at > 0 ? clock(at, off) : "", media: mediaOf(c) };
  switch (c.kind) {
    case "hidden":
      return null;
    case "user": {
      // A message of mentions alone has no text line: its bubble is the chips.
      const ps = parts(c.text, c.mentions);
      const body = ps.length === 0 ? [] : [{ kind: "p", ...userText(ps), code: "", level: 0, marker: "", depth: 0, quote: 0, table: [], gap: 0, after: 0, bar_top: 0, bar_bottom: 0, trim: 0, key: "" }];
      return withFiles({ ...d, kind: "user", blocks: body, text: c.text, ...senderLine(c), joined: c.joined, steer: c.intent !== "", cites: cites(c.mentions) }, filesOf(c), d.media);
    }
    case "text": {
      // A paragraph of attached files alone is their cards (net's attach.ts), drawn under the text.
      const drawn = d.media.filter((m) => m.large).map((m) => m.path);
      const md = labelLinks(stripAttachments(stripDrawn(c.text, drawn)), linkTitle);
      // Each card after the blocks before its link (net's attach.ts `attachBefore`): where the link was.
      const at = attachments(c.text).map((x) => blocks(stripAttachments(stripDrawn(attachBefore(c.text, x), drawn))).length);
      const files = filesOf(c).map((f, i) => ({ ...f, after: at[i] ?? 0 }));
      return { ...d, kind: "text", blocks: mdBlocks(md, seq, blockOwner(open, seq)), text: c.text, files };
    }
    case "thinking":
      return { ...d, kind: "thinking", text: c.text, open: open.cards.has(seq) };
    case "tool": {
      const { glyph, tone } = toolLook(c);
      return { ...d, kind: "tool", label: c.label, text: c.summary, icon: glyph, tone, detail: clip(c.input, TOOL_TEXT_MAX), result: c.result === null ? "" : clip(c.result, RESULT_MAX), open: open.cards.has(seq) };
    }
    case "forked_from":
    case "chat_link": {
      const l = dividerLook(c);
      return { ...d, kind: "divider", icon: l.glyph, text: l.text, label: l.link, url: c.kind === "forked_from" ? `harbor:chat-id/${c.chat}/${c.seq}` : `harbor:chat/${c.gid}` };
    }
    case "notice": {
      if (captcha !== undefined) return captchaCard(d, c, captcha);
      const l = noticeLook(c);
      const opened = l.expandable && open.cards.has(seq);
      return {
        ...d,
        kind: "notice",
        icon: l.glyph,
        text: l.text,
        detail: l.markdown ? "" : clip(c.detail, DETAIL_MAX),
        blocks: opened && l.markdown ? mdBlocks(c.detail, -1, blockOwner(open, seq)) : [],
        expandable: l.expandable,
        open: opened,
        url: l.url ?? "",
      };
    }
    case "message":
      return { ...d, kind: "message", label: `${c.from} → ${c.to}`, text: clip(c.text, DETAIL_MAX) };
    case "error":
      return { ...d, kind: "error", text: clip(c.text, TOOL_TEXT_MAX) };
  }
}

/** Every card the transcript draws, a 24px space at each end and the status line if any. */

function signature(it: Item, open: Opened, seq: number, media: string): string {
  const body = it.kind === "tool" ? `${it.input.length}:${it.result?.length ?? -1}:${it.is_error}` : "text" in it ? String(it.text.length) : "";
  return `${seq}:${body}:${open.cards.has(seq)}:${media}`;
}

/** The images a card shows, for its signature: which ones, where and how large (not their pixels). */
const mediaSig = (media: readonly MediaRow[]): string => media.map((m) => `${m.path}|${m.large}|${m.w}x${m.h}`).join(",");

const sameFiles = (a: readonly FileCardData[], b: readonly FileCardData[]): boolean => a.length === b.length && a.every((f, i) => sameFileCard(f, b[i] as FileCardData));

/** The same images, the same pixels: a decode that came in is a new image. */
function samePixels(a: readonly MediaRow[], b: readonly MediaRow[]): boolean {
  return a.length === b.length && a.every((m, i) => m.image === b[i]?.image);
}

export function transcriptCards(items: readonly Item[], lead: boolean, forks: [number, number][], open: Opened, status: string | { text: string; tone: "waiting" }, off = 0, mediaOf: MediaOf = () => [], viewer: Viewer | null = null, linkTitle: LinkTitle | null = null, filesOf: FilesOf = () => []): CardData[] {
  // A copy of another PC's chat: the sender rows are this PC's view of it (senders.ts Viewer).
  const all = project(items, lead, forks, viewer);
  const who = viewer ? `${viewer.dev}|${viewer.label}|${viewer.home.name}|${viewer.home.owner}` : "";
  const captchas = captchaRoles(items);
  const runs = groups(all);
  const visible = all.filter((s) => s.card.kind !== "hidden" && (s.group === null || s.group === s.seq));
  const limit = open.fill === undefined ? open.limit : Math.min(open.limit, filling(visible, open, open.fill));
  const from = visible.length > limit ? (visible[visible.length - limit]?.seq ?? 0) : 0;
  // The page's own first card: memos from there on stay while only the latest cards are built.
  const page = visible.length > open.limit ? (visible[visible.length - open.limit]?.seq ?? 0) : 0;
  const shown = all.filter((s) => s.seq >= from && (s.group === null || s.group >= from));
  const out: CardData[] = [{ ...blank(-1), kind: "space" }];
  const built = new Set<number>();
  if (from > 0) out.push({ ...blank(EARLIER), kind: "earlier", label: `Show earlier messages (${visible.length - limit})` });
  const fork = (seq: number, f: number) => out.push({ ...blank(seq), kind: "divider", icon: FORK_DIVIDER.glyph, text: FORK_DIVIDER.text, label: FORK_DIVIDER.link, url: `harbor:chat-id/${f}/0` });
  for (const s of shown) {
    if (s.group !== null) {
      const g = runs.get(s.group) ?? { calls: 0, pending: false };
      const opened = open.groups.has(s.group);
      if (s.group === s.seq) out.push({ ...blank(groupSeq(s.seq)), kind: "group", ...runLook(g), open: opened });
      if (!opened) {
        for (const f of s.forksAfter) fork(s.seq, f);
        continue;
      }
    }
    const item = items[s.seq];
    const media = mediaOf(s.card);
    const files = s.card.kind === "user" || s.card.kind === "text" ? filesOf(s.card) : [];
    const cap = captchas.get(s.seq);
    const sig = item ? signature(item, open, s.seq, mediaSig(media)) + (cap ? `:${cap.role}` : "") + (item.kind === "user" ? `:${who}` : "") + (s.card.kind === "text" ? linkSig(s.card.text, linkTitle) : "") : "";
    const hit = open.memo.get(s.seq);
    const same = hit !== undefined && hit.item === item && hit.sig === sig;
    // Built again: its old blocks' keys go first (the new ones are the same where the blocks are).
    if (!same) releaseBlocks(blockOwner(open, s.seq));
    // Only an image's pixels came in (it kept its place meanwhile), or a file's card changed (its preview came, it
    // downloads): the card is the same, its text isn't parsed again.
    const pixels = same && hit.data !== null && !(samePixels(hit.data.media, media) && sameFiles(hit.data.files, files));
    const c = same ? (pixels && hit.data ? withFiles(hit.data, files, media) : hit.data) : cardData(s.card, s.seq, open, off, () => media, () => files, cap, linkTitle);
    if (item) {
      open.memo.set(s.seq, same && !pixels && hit.joins ? { item, sig, data: c, joins: hit.joins } : { item, sig, data: c });
      built.add(s.seq);
    }
    if (c) out.push(c);
    for (const f of s.forksAfter) fork(s.seq, f);
  }
  for (const k of open.memo.keys()) {
    if (built.has(k) || (k >= page && open.fill !== undefined)) continue;
    open.memo.delete(k);
    releaseBlocks(blockOwner(open, k));
  }
  joinRuns(out, open);
  // "Working… 12s", or (tone "waiting") what wakes the chat once its turn is done: "Waiting · 2 processes".
  if (typeof status !== "string") out.push({ ...blank(-2), kind: "status", text: status.text, tone: status.tone });
  else if (status !== "") out.push({ ...blank(-2), kind: "status", text: status });
  out.push({ ...blank(-3), kind: "space" });
  return out;
}

/** The cards whose images the latest `px` of a chat's transcript shows (folded runs of tool calls show none): their
 * images are decoded before the chat comes on screen (shell.ts `openChatReady`). */
export function latestCards(items: readonly Item[], lead: boolean, open: Opened, px: number, viewer: Viewer | null = null): Card[] {
  const all = project(items, lead, [], viewer);
  const visible = all.filter((s) => s.card.kind !== "hidden" && (s.group === null || s.group === s.seq));
  const limit = Math.min(open.limit, filling(visible, open, px));
  const from = visible.length > limit ? (visible[visible.length - limit]?.seq ?? 0) : 0;
  return all.filter((s) => s.seq >= from && (s.group === null || (s.group >= from && open.groups.has(s.group)))).map((s) => s.card);
}

/** How many of the latest cards (`visible`, a run of tool calls being one) fill `px`, at least FILL_MIN. */
function filling(visible: readonly Shown[], open: Opened, px: number): number {
  let h = 0;
  let n = 0;
  for (let i = visible.length - 1; i >= 0 && (h < px || n < FILL_MIN); i--) {
    const s = visible[i] as Shown;
    h += s.group !== null && !open.groups.has(s.group) ? 36 : guessHeight(s.card);
    n++;
  }
  return n;
}

const FILL_MIN = 3;

/** A card's height, roughly (px in the usual 760 px column; a little short rather than tall): enough to choose
 * how many of the latest cards fill the view. */
export function guessHeight(c: Card): number {
  const lines = (t: string) => t.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 100)), 0);
  switch (c.kind) {
    case "hidden":
      return 0;
    case "user":
      return 32 + 22 * lines(c.text) + 190 * Math.ceil(c.images.length / 2) + 64 * c.files.length;
    case "text":
      return 16 + 22 * lines(c.text) + 240 * (c.text.split("![").length - 1) + 64 * attachments(c.text).length;
    default:
      return 36;
  }
}

/** Joined user cards (WhatsApp-style runs): one joins only a user card drawn right above it (not
 * the first card after "Show earlier messages"), and the one above is marked `tight`. */
function joinRuns(out: CardData[], open: Opened): void {
  for (let i = 0; i < out.length; i++) {
    const c = out[i] as CardData;
    if (c.kind !== "user") continue;
    const joined = c.joined && out[i - 1]?.kind === "user";
    const tight = out[i + 1]?.kind === "user" && (out[i + 1] as CardData).joined;
    if (joined === c.joined && tight === c.tight) continue;
    const m = open.memo.get(c.seq);
    if (m?.data !== c) {
      out[i] = { ...c, joined, tight };
      continue;
    }
    if (!m.joins || m.joins.joined !== joined || m.joins.tight !== tight) m.joins = { joined, tight, data: { ...c, joined, tight } };
    out[i] = m.joins.data;
  }
}

/** A run's chevron row stands for the run, not its first card: its own (negative) seq. */
export function groupSeq(first: number): number {
  return -(first + 10);
}

/** Opens or folds what a click on card `seq` toggles: a run's row, a tool call, a notice, thinking. */
export function toggle(open: Opened, seq: number): void {
  if (seq === EARLIER) {
    earlier(open);
    return;
  }
  const [set, key] = seq <= -10 ? [open.groups, -seq - 10] : [open.cards, seq];
  if (set.has(key)) set.delete(key);
  else set.add(key);
}

export interface QueuedView {
  id: number;
  text: string;
  files: number;
  written: boolean;
  steering: boolean;
  note: string;
  editing: string;
  /** Its mentions (store's Mention): a message of mentions alone reads as them. */
  mentions?: readonly unknown[];
}

export interface QueueState {
  running: boolean;
  steerable: boolean;
  held: boolean;
  editing: number | null;
  unfolded: boolean;
}

export const QUEUE_MORE = -7;
const QUEUE_HEAD = -6;

/** queue.rs `steering_bubbles` and `queued_bubbles`: steers on their way in, then "Up next". */
export function queueCards(q: readonly QueuedView[], s: QueueState): { steers: CardData[]; next: CardData[] } {
  const label = (m: QueuedView) => (m.text !== "" ? m.text : citesLabel(m.mentions ?? []) || `${m.files} attachment(s)`);
  const steers = q.filter((m) => m.steering).map((m) => ({ ...blank(m.id), kind: "steering" as const, text: label(m) }));
  const waiting = q.filter((m) => !m.steering);
  if (waiting.length === 0) return { steers, next: [] };
  const open = waiting.filter((m) => !m.written).length;
  const fold = waiting.length > 3 && !s.unfolded;
  const next: CardData[] = [{ ...blank(QUEUE_HEAD), kind: "queue-head", label: `Up next · ${waiting.length} queued${s.held ? " · paused" : ""}` }];
  let place = 0;
  for (const m of waiting.slice(0, fold ? 2 : waiting.length)) {
    const at = place;
    if (!m.written) place++;
    const steerTip = s.running ? (at === 0 ? "Send as a steer instead (Ctrl+Shift+Enter)" : "Send as a steer instead") : "Send it now";
    next.push({
      ...blank(m.id),
      kind: "queued",
      text: label(m),
      pending: m.written,
      tone: s.editing === m.id ? "mine" : m.editing !== "" ? "other" : "",
      result: m.note,
      label: s.running ? "Steer" : "Send now",
      expandable: !s.running || s.steerable,
      url: s.running && !s.steerable ? "The agent can't be steered now: it waits for the turn to end" : steerTip,
      icon: at === open - 1 ? "Edit in the composer (Alt+↑)" : "Edit in the composer",
      detail: !m.written && open > 1 ? String(at + 1) : "",
      open: !m.written && open > 1,
    });
  }
  if (fold) next.push({ ...blank(QUEUE_MORE), kind: "queue-more", label: `Show all ${waiting.length} queued` });
  return { steers, next };
}

/** Steers go in with the turn, over "Working…"; "Up next" comes after it. */
export function withQueue(cards: CardData[], q: { steers: CardData[]; next: CardData[] }): CardData[] {
  const end = cards.length - 1;
  const status = cards[end - 1]?.kind === "status" ? end - 1 : end;
  return [...cards.slice(0, status), ...q.steers, ...cards.slice(status, end), ...q.next, ...cards.slice(end)];
}

/** waiting.rs `subs_running`: what follows "Working… 12s" while sub-agents run too. */
export function subsRunning(n: number): string {
  return n === 0 ? "" : n === 1 ? "  ·  1 sub-agent running" : `  ·  ${n} sub-agents running`;
}
