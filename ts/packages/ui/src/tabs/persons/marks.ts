// Mentions in a person chat's messages (the engine's richtext.ts says where: UTF-16 indexes): their pills in the drawn
// text, by the UTF-8 byte offsets Slint's text has, and the composer's @ list. Pure, unit tested.
import { inlineLayout } from "./emoji.ts";

export interface MarkJson {
  from: number;
  to: number;
  kind: string;
  me?: boolean;
}

/** One word of a mention (each is on one line, but for one longer than the bubble); `next`: the mention's next word. */
export interface PillWord {
  from: number;
  to: number;
  next: number;
  me: boolean;
}

/** A mention in the drawn text, in bytes. */
export interface Span {
  from: number;
  to: number;
  me: boolean;
}

/** The marks where `inlineLayout` (custom emoji as gaps) put their text. */
export function drawnSpans(text: string, marks: readonly MarkJson[]): Span[] {
  const out: Span[] = [];
  let end = 0;
  for (const m of marks) {
    if (!(m.from >= end && m.to > m.from && m.to <= text.length)) continue;
    end = m.to;
    const from = Buffer.byteLength(inlineLayout(text.slice(0, m.from)).text);
    out.push({ from, to: from + Buffer.byteLength(text.slice(m.from, m.to)), me: !!m.me });
  }
  return out;
}

/** Styles (UTF-16 indexes in `text`) where `inlineLayout` put their text, in bytes. */
export function drawnStyles<T extends { from: number; to: number }>(text: string, styles: readonly T[]): T[] {
  const at = (i: number): number => Buffer.byteLength(inlineLayout(text.slice(0, Math.max(0, Math.min(i, text.length)))).text);
  return styles.map((s) => ({ ...s, from: at(s.from), to: at(s.to) })).filter((s) => s.to > s.from);
}

export function pillWords(text: string, spans: readonly Span[]): PillWord[] {
  const bytes = Buffer.from(text);
  return spans.flatMap((s) => {
    const part = bytes.subarray(s.from, s.to).toString();
    const words = [...part.matchAll(/\S+/g)].map((m) => {
      const from = s.from + Buffer.byteLength(part.slice(0, m.index));
      return { from, to: from + Buffer.byteLength(m[0]) };
    });
    return words.map((w, i) => ({ ...w, next: words[i + 1]?.from ?? w.to, me: s.me }));
  });
}

// ---------- the composer's @ ----------

export interface MentionableJson {
  id: string;
  name: string;
  username: string;
}

/** The @ being written at the cursor (a byte offset): where it starts (bytes) and what's typed after it; null: none. */
export function mentionQuery(text: string, cursor: number): { at: number; q: string } | null {
  const head = Buffer.from(text).subarray(0, Math.max(0, cursor)).toString();
  const m = /(?:^|[\s([{"'])@([^\s@]{0,32})$/u.exec(head);
  if (!m) return null;
  const q = m[1] ?? "";
  return { at: Buffer.byteLength(head.slice(0, head.length - q.length - 1)), q };
}

/** The people `q` finds: by the start of a name's word or of the username first, then anywhere in them. */
export function findMentionable(people: readonly MentionableJson[], q: string): MentionableJson[] {
  const s = q.toLowerCase();
  const rank = (p: MentionableJson): number => {
    const name = p.name.toLowerCase();
    const user = p.username.toLowerCase();
    if (user.startsWith(s) || name.split(/\s+/).some((w) => w.startsWith(s))) return 0;
    return name.includes(s) || user.includes(s) ? 1 : 2;
  };
  return people
    .map((p) => ({ p, r: rank(p) }))
    .filter((x) => x.r < 2 && (x.p.name || x.p.username))
    .sort((a, b) => a.r - b.r)
    .map((x) => x.p);
}

/** What goes in for someone: "@Name ", or their username when another one has that name (the engine's mentionLabel). */
export function mentionInsert(p: MentionableJson, all: readonly MentionableJson[]): string {
  const taken = all.some((x) => x.id !== p.id && (x.name === p.name || x.username === p.name));
  return `@${p.name && !taken ? p.name : p.username || p.name} `;
}
