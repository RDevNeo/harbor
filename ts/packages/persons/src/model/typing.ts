// Who is typing (or recording audio) in each chat of one connection, as the connections say it: each event sets a
// person's state until a time, an event with no time (WhatsApp's paused, Discord's stop) or their message ends it.
// Pure, so it's unit tested; service.ts keeps one of these per connection and a timer per entry.

export type TypingKind = "typing" | "recording";
export type TypingState = Record<string, { kind: TypingKind; until: number }>;

/** How long a "typing" lasts unless it's said again: Discord's own 10 s (its client repeats it about every 8 s). */
export const DISCORD_TYPING_MS = 10_000;
/** WhatsApp says composing once and paused when they stop; WhatsApp Web lets it go after about 25 s without either. */
export const WHATSAPP_TYPING_MS = 25_000;

function without(s: TypingState, peer: string): TypingState {
  if (!(peer in s)) return s;
  const next = { ...s };
  delete next[peer];
  return next;
}

/** A typing event: `until` in the past (0) ends it. Returns `prev` when nothing changed. */
export function applyTyping(prev: TypingState, peer: string, kind: TypingKind, until: number, now: number = Date.now()): TypingState {
  if (until <= now) return without(prev, peer);
  const cur = prev[peer];
  if (cur && cur.kind === kind && cur.until === until) return prev;
  return { ...prev, [peer]: { kind, until } };
}

/** Their message arrived: they stopped typing. Our own messages leave it as it is. */
export function typingAfterMessages(prev: TypingState, peer: string, messages: readonly { fromMe?: boolean }[]): TypingState {
  return messages.some((m) => !m.fromMe) ? without(prev, peer) : prev;
}

/** The timer's end: removes the entry only when it's still the one that timer was for (a newer event moved it). */
export function expireTyping(prev: TypingState, peer: string, until: number): TypingState {
  return prev[peer]?.until === until ? without(prev, peer) : prev;
}

/** What one person does now, if anything. */
export function typingNow(s: TypingState, peer: string, now: number = Date.now()): TypingKind | undefined {
  const t = s[peer];
  return t && t.until > now ? t.kind : undefined;
}

/** "Ana is typing…", "Ana is recording audio…" (the first name), for the line over the composer. */
export function typingLine(name: string, kind: TypingKind | null | undefined): string {
  if (!kind) return "";
  const first = name.trim().split(/\s+/)[0] || "Someone";
  return `${first} is ${kind === "recording" ? "recording audio" : "typing"}…`;
}
