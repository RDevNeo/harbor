// What a person chat draws and keeps while it's open, so its scroll never moves by itself: which rows are drawn, the
// older pages through live refreshes, the row being sent turning into its message, the unread line. Pure functions.
import { CHAT_PAGE, type ChatJson, type MsgJson, type MsgRow, type OutJson } from "./view.ts";

type RowId = Pick<MsgRow, "id" | "kind">;

/** A line between messages: it comes, goes and moves with them, so nothing is anchored to it. */
const isLine = (r: RowId | undefined): boolean => r?.kind === "day" || r?.kind === "unread" || r?.kind === "subject";

/** The lines right above the row at `i` go with it. */
const withLines = (rows: readonly RowId[], i: number): number => {
  let at = i;
  while (at > 0 && isLine(rows[at - 1])) at--;
  return at;
};

/**
 * The first row to draw. `drawn` are the ids drawn last (`drawnIds`, oldest first; [] when the chat opens): the top
 * one still there stays the top, so rows come in below it and none leaves above what's being read (a fixed number of
 * newest rows dropped one above for each that came in). The newest CHAT_PAGE rows are always drawn.
 */
export function windowStart(rows: readonly RowId[], drawn: readonly string[]): number {
  const newest = Math.max(0, rows.length - CHAT_PAGE);
  if (drawn.length && newest > 0) {
    const at = new Map(rows.map((r, i) => [r.id, i]));
    for (const id of drawn) {
      const i = at.get(id);
      if (i !== undefined) return withLines(rows, Math.min(i, newest));
    }
  }
  return withLines(rows, newest);
}

/** What `windowStart` is given next time: the messages (no lines) drawn from `start` on. */
export const drawnIds = (rows: readonly RowId[], start: number): string[] => rows.slice(start).filter((r) => !isLine(r)).map((r) => r.id);

/** `drawn` with the rows from `to` on as well (a page more, or a row jumped to with some above it). */
export function drawFrom(rows: readonly RowId[], drawn: readonly string[], to: number): string[] {
  const first = rows.slice(Math.max(0, to)).find((r) => !isLine(r));
  return first ? [first.id, ...drawn] : [...drawn];
}

const at = (m: { at: string }): number => Date.parse(m.at) || 0;

/** The chats a page's timeline is made of (the engine's `shown`; one without it showed every chat). */
const shownIds = (c: Pick<ChatJson, "accounts" | "shown">): string[] => c.shown ?? c.accounts.map((x) => x.id);

/** Which timeline a page shows: another account of a service picked (here or on the phone) makes it another one. */
export const timelineKey = (c: Pick<ChatJson, "person" | "accounts" | "shown">): string => `${c.person.id}\n${[...shownIds(c)].sort().join("\n")}`;

/** Their unread messages on the chats the timeline doesn't show (another account's DM with them): the picker's count. */
export function unreadElsewhere(c: Pick<ChatJson, "accounts" | "shown">): number {
  const shown = new Set(shownIds(c));
  return c.accounts.reduce((n, a) => n + (shown.has(a.id) ? 0 : a.unread ?? 0), 0);
}

const sameChats = (a: ChatJson, b: ChatJson): boolean => timelineKey(a) === timelineKey(b);

/**
 * A live refresh (`next`) over the open chat, whose older pages were read (`older`): those it doesn't have stay above
 * it, and everything it covers is as it says (edits, deletions). Without a message in common there may be others
 * between the two: the old ones go rather than hide the gap (scrolling up reads them again).
 */
export function refreshed(prev: ChatJson | null, next: ChatJson, older: boolean): ChatJson {
  const first = next.messages[0];
  if (!prev || !older || !first || !sameChats(prev, next)) return next;
  const now = new Set(next.messages.map((m) => m.id));
  if (!prev.messages.some((m) => now.has(m.id))) return next;
  const k = prev.messages.findIndex((m) => m.id === first.id);
  const kept = k >= 0 ? prev.messages.slice(0, k) : prev.messages.filter((m) => at(m) < at(first));
  const messages = [...kept.filter((m) => !now.has(m.id)), ...next.messages];
  // the engine always says there may be more: the start was reached, unless something older came in
  return { ...next, messages, more: messages[0]?.id === prev.messages[0]?.id ? prev.more : next.more };
}

/**
 * The page before message `before`, put above the chat as it is now (a refresh may have come in meanwhile, with that
 * page or not). Nothing when the chat doesn't have `before` any more: there would be a gap between them.
 */
export function withOlder(cur: ChatJson, before: string, page: { messages: MsgJson[]; more: boolean }): ChatJson | null {
  if (!cur.messages.some((m) => m.id === before)) return null;
  const have = new Set(cur.messages.map((m) => m.id));
  const messages = [...page.messages.filter((m) => !have.has(m.id)), ...cur.messages].sort((a, b) => at(a) - at(b));
  return { ...cur, messages, more: page.more && page.messages.length > 0 };
}

const same = (o: OutJson, m: MsgJson): boolean => o.text.trim() === m.text.trim() && o.files.length > 0 === m.files.length > 0;

/**
 * Which of my new messages is which row that was being sent (message id → `o<key>`): the row stays and becomes the
 * message, where one going and another coming moved the chat twice. A message may be here (the platform's echo) a
 * moment before its row goes: the one with the same text. A row that's gone took the next new message of mine.
 */
export function settled(prev: ChatJson | null, next: ChatJson, before: ReadonlyMap<string, string> = new Map()): Map<string, string> {
  const failed = new Set(next.outgoing.filter((o) => o.status === "failed").map((o) => `o${o.key}`));
  const here = new Set(next.messages.map((m) => m.id));
  const out = new Map([...before].filter(([id, row]) => here.has(id) && !failed.has(row)));
  if (!prev) return out;
  const had = new Set(prev.messages.map((m) => m.id));
  const mine = next.messages.filter((m) => m.fromMe && !had.has(m.id) && !out.has(m.id));
  const taken = new Set(out.values());
  const still = new Set(next.outgoing.map((o) => o.key));
  const rows = new Map([...prev.outgoing, ...next.outgoing].map((o) => [o.key, o]));
  for (const pass of ["text", "gone"] as const) {
    for (const o of rows.values()) {
      const row = `o${o.key}`;
      if (taken.has(row) || failed.has(row) || (pass === "gone" && still.has(o.key))) continue;
      const i = mine.findIndex((m) => pass === "gone" || same(o, m));
      if (i < 0) continue;
      out.set(mine[i]!.id, row);
      taken.add(row);
      mine.splice(i, 1);
    }
  }
  return out;
}

/**
 * Where the unread line is while a chat is open (WhatsApp's: it stays where it was when the chat opened, read or
 * not). The engine's goes as soon as the chat is read and comes back with each message: drawn as it said, the line
 * blinked in over every message received. It's the engine's while the chat opens, while the chat isn't on screen
 * (what came in meanwhile) and once it's marked unread by hand.
 */
export const unreadAt = (kept: string | null, engine: string | null, engines: boolean): string | null => (engines ? (engine ?? kept) : kept);
