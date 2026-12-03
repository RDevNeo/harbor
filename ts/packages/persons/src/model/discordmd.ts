// Discord's markdown in a message as its bubble draws it: the text with the marks taken out (bullets for "- ", a bar for
// "> ") and where each style is, so the PC (persons.slint, through StyledText) and the phone (spans) draw the same
// thing without parsing it again. Discord's flavour, not CommonMark: a single newline is a line break, "__" underlines,
// "-# " is small grey text, "#".."###" are headings, no HTML. Mentions (`marks`), custom emoji and web addresses are
// never read as markup. Indexes are UTF-16 (JavaScript's and Java's), as `richText`'s marks. Pure.
import type { Mark } from "./richtext.ts";

/** b bold, i italic, u underline, s strikethrough, code inline code, pre a code block, h1-h3 headings, sub "-#"
 *  subtext, bar a quote's bar, link a `[text](url)` link (`url`). */
export type MdKind = "b" | "i" | "u" | "s" | "code" | "pre" | "h1" | "h2" | "h3" | "sub" | "bar" | "link";

export interface MdStyle {
  from: number;
  to: number;
  k: MdKind;
  url?: string;
}

/** The text as drawn, its mentions there, and its styles (by start, an outer one before what it holds). */
export interface DiscordMd {
  text: string;
  marks: Mark[];
  styles: MdStyle[];
}

/** What a quoted line starts with: the bar (styled `bar`) and a space. */
export const QUOTE_BAR = "▎ ";
const NBSP = " ";

/** Ends of an address that belong to the sentence (links.ts `trimUrl` on the PC). */
function trimUrl(url: string): string {
  let u = url;
  for (;;) {
    const last = u.slice(-1);
    const open = last === ")" ? "(" : last === "]" ? "[" : null;
    if (".,;:!?'\"*_~|".includes(last) && last !== "") u = u.slice(0, -1);
    else if (open && u.split(last).length > u.split(open).length) u = u.slice(0, -1);
    else return u;
  }
}

type Range = { from: number; to: number; url?: boolean };

/** What markup never reaches into: mentions, custom emoji, web addresses. */
function atomsOf(src: string, marks: readonly Mark[]): Range[] {
  const out: Range[] = marks.map((m) => ({ from: m.from, to: m.to }));
  for (const m of src.matchAll(/<a?:[\w~]{1,32}:\d{15,21}>/g)) out.push({ from: m.index, to: m.index + m[0].length });
  for (const m of src.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
    const url = trimUrl(m[0]);
    if (/^https?:\/\/[^/?#\s]/i.test(url)) out.push({ from: m.index, to: m.index + url.length, url: true });
  }
  out.sort((a, b) => a.from - b.from || b.to - a.to);
  const kept: Range[] = [];
  for (const r of out) if (r.to > r.from && !kept.some((k) => r.from < k.to && k.from < r.to)) kept.push(r);
  return kept.sort((a, b) => a.from - b.from);
}

class Parse {
  text = "";
  readonly styles: MdStyle[] = [];
  /** Where each source index went in `text` (-1: not yet). */
  readonly map: number[];
  /** The atom covering each index, by its end (0: none). */
  private readonly atomEnd: Int32Array;
  private readonly urlAt = new Map<number, number>();

  constructor(
    readonly src: string,
    atoms: readonly Range[],
  ) {
    this.map = new Array<number>(src.length + 1).fill(-1);
    this.atomEnd = new Int32Array(src.length + 1);
    for (const a of atoms) {
      for (let i = a.from; i < a.to; i++) this.atomEnd[i] = a.to;
      if (a.url) this.urlAt.set(a.from, a.to);
    }
  }

  /** Source [i, j) drawn as it is. */
  keep(i: number, j: number): void {
    for (let k = i; k < j; k++) this.map[k] = this.text.length + (k - i);
    this.text += this.src.slice(i, j);
  }
  /** Source [i, j) not drawn (a mark). */
  skip(i: number, j: number): void {
    for (let k = i; k < j; k++) this.map[k] = this.text.length;
  }
  add(s: string): void {
    this.text += s;
  }
  style(from: number, k: MdKind, url?: string): void {
    if (this.text.length > from) this.styles.push(url === undefined ? { from, to: this.text.length, k } : { from, to: this.text.length, k, url });
  }
  /** Ends a styled run started at `from`: the style goes before what it holds (they were pushed first). */
  wrap(from: number, at: number, k: MdKind, url?: string): void {
    if (this.text.length <= from) return;
    const s: MdStyle = url === undefined ? { from, to: this.text.length, k } : { from, to: this.text.length, k, url };
    this.styles.splice(at, 0, s);
  }

  inAtom(i: number): boolean {
    return this.atomEnd[i]! > i;
  }

  /** The first `delim` at or after `from` (before `end`) that `ok` accepts, outside atoms and escapes; -1: none. */
  private closer(delim: string, from: number, end: number, ok: (j: number) => boolean, skipDouble = false): number {
    const s = this.src;
    for (let j = from; j <= end - delim.length; ) {
      if (this.inAtom(j)) {
        j = this.atomEnd[j]!;
        continue;
      }
      if (s[j] === "\\") {
        j += 2;
        continue;
      }
      if (skipDouble && j + 2 * delim.length <= end && s.startsWith(delim + delim, j)) {
        j += 2 * delim.length;
        continue;
      }
      if (s.startsWith(delim, j) && ok(j)) return j;
      j++;
    }
    return -1;
  }

  /** Inline markup in source [a, b). */
  inline(a: number, b: number): void {
    const s = this.src;
    const word = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}_]/u.test(c);
    let i = a;
    while (i < b) {
      if (this.inAtom(i)) {
        const to = Math.min(this.atomEnd[i]!, b);
        this.keep(i, to);
        i = to;
        continue;
      }
      const c = s[i]!;
      // \* draws a *
      if (c === "\\" && i + 1 < b && /[^\p{L}\p{N}\s]/u.test(s[i + 1]!) && !this.inAtom(i + 1)) {
        this.skip(i, i + 1);
        this.keep(i + 1, i + 2);
        i += 2;
        continue;
      }
      // <https://…>: the address without its brackets (Discord's way to leave out its preview)
      if (c === "<" && this.urlAt.has(i + 1)) {
        const to = this.urlAt.get(i + 1)!;
        if (to < b && s[to] === ">") {
          this.skip(i, i + 1);
          this.keep(i + 1, to);
          this.skip(to, to + 1);
          i = to + 1;
          continue;
        }
      }
      // `code` / ``code``
      if (c === "`") {
        let n = 1;
        while (s[i + n] === "`") n++;
        const fence = "`".repeat(n);
        let j = i + n;
        let found = -1;
        while (j < b) {
          const k = s.indexOf(fence, j);
          if (k < 0 || k + n > b) break;
          if (s[k + n] !== "`" && k > i + n) {
            found = k;
            break;
          }
          j = k + 1;
          while (s[j] === "`") j++;
        }
        if (found > 0 && !this.inAtom(found)) {
          this.skip(i, i + n);
          const from = this.text.length;
          this.keep(i + n, found);
          this.style(from, "code");
          this.skip(found, found + n);
          i = found + n;
          continue;
        }
        this.keep(i, i + n);
        i += n;
        continue;
      }
      // [text](https://…)
      if (c === "[") {
        const close = this.closer("](", i + 1, b, () => true);
        const url = close > i + 1 ? this.urlAt.get(close + 2) : undefined;
        if (url !== undefined && s[url] === ")" && url < b && !s.slice(i + 1, close).includes("\n")) {
          this.skip(i, i + 1);
          const at = this.styles.length;
          const from = this.text.length;
          this.inline(i + 1, close);
          this.wrap(from, at, "link", s.slice(close + 2, url));
          this.skip(close, url + 1);
          i = url + 1;
          continue;
        }
      }
      const pair = (delim: string, k: MdKind, ok: (j: number) => boolean, first: (j: number) => boolean = () => true, skipDouble = false): boolean => {
        if (!s.startsWith(delim, i) || !first(i + delim.length)) return false;
        const j = this.closer(delim, i + delim.length, b, (x) => x > i + delim.length && ok(x), skipDouble);
        if (j < 0) return false;
        this.skip(i, i + delim.length);
        const at = this.styles.length;
        const from = this.text.length;
        this.inline(i + delim.length, j);
        this.wrap(from, at, k);
        this.skip(j, j + delim.length);
        i = j + delim.length;
        return true;
      };
      // what's past this run of text doesn't count (a closer at its end is followed by nothing)
      const at = (j: number): string | undefined => (j < b ? s[j] : undefined);
      const notSpace = (j: number): boolean => j < b && !/\s/.test(s[j]!);
      if (c === "*" && at(i + 1) === "*") {
        if (pair("**", "b", (j) => at(j + 2) !== "*" || at(j + 3) === "*")) continue;
      } else if (c === "_" && at(i + 1) === "_") {
        if (pair("__", "u", (j) => at(j + 2) !== "_")) continue;
      } else if (c === "~" && at(i + 1) === "~") {
        if (pair("~~", "s", () => true)) continue;
      } else if (c === "*") {
        if (pair("*", "i", (j) => !/\s/.test(s[j - 1]!) && at(j + 1) !== "*", notSpace, true)) continue;
      } else if (c === "_" && !word(s[i - 1])) {
        if (pair("_", "i", (j) => !word(at(j + 1)) && at(j + 1) !== "_" && !/\s/.test(s[j - 1]!), notSpace)) continue;
      }
      this.keep(i, i + 1);
      i++;
    }
  }

  /** A line from its start `a` to `b` (no newline in it): quote, heading, subtext and list marks, then inline. */
  line(a: number, b: number, quoted: boolean): boolean {
    const s = this.src;
    let i = a;
    let q = quoted;
    if (!q) {
      const m = /^> /.exec(s.slice(i, Math.min(b, i + 2)));
      if (m) {
        q = true;
        this.skip(i, i + m[0].length);
        i += m[0].length;
      }
    }
    if (q) {
      const from = this.text.length;
      this.add(QUOTE_BAR.slice(0, 1));
      this.style(from, "bar");
      this.add(QUOTE_BAR.slice(1));
    }
    const rest = s.slice(i, b);
    const h = /^(#{1,3}) +(?=\S)/.exec(rest);
    const sub = /^-# +(?=\S)/.exec(rest);
    const li = /^( *)([-*]|\d{1,9}\.) +(?=\S)/.exec(rest);
    let k: MdKind | null = null;
    if (h) {
      this.skip(i, i + h[0].length);
      i += h[0].length;
      k = `h${h[1]!.length}` as MdKind;
    } else if (sub) {
      this.skip(i, i + sub[0].length);
      i += sub[0].length;
      k = "sub";
    } else if (li) {
      const depth = Math.min(3, Math.floor(li[1]!.length / 2));
      this.skip(i, i + li[1]!.length);
      this.add(NBSP.repeat(depth * 3));
      const mark = li[2]!;
      const at = i + li[1]!.length;
      if (/\d/.test(mark)) {
        this.keep(at, at + mark.length);
        this.add(" ");
      } else {
        this.add(depth > 0 ? "◦ " : "• ");
        this.skip(at, at + mark.length);
      }
      this.skip(at + mark.length, i + li[0].length);
      i += li[0].length;
    }
    const at = this.styles.length;
    const from = this.text.length;
    this.inline(i, b);
    if (k) this.wrap(from, at, k);
    return h !== null || sub !== null || li !== null || q;
  }

  /** Lines (no code blocks) from `a` to `b`; plain lines in a row are inline together (bold may span them). */
  lines(a: number, b: number, quoteAll: boolean): void {
    const s = this.src;
    let i = a;
    let run = -1;
    const flush = (to: number): void => {
      if (run >= 0) this.inline(run, to);
      run = -1;
    };
    while (i <= b) {
      let e = s.indexOf("\n", i);
      if (e < 0 || e > b) e = b;
      const line = s.slice(i, e);
      const marked = quoteAll || /^(> |#{1,3} +\S|-# +\S| *([-*]|\d{1,9}\.) +\S)/.test(line);
      if (marked) {
        flush(i);
        this.line(i, e, quoteAll);
      } else if (run < 0) run = i;
      if (e >= b) {
        flush(e);
        break;
      }
      if (run < 0) this.keep(e, e + 1);
      i = e + 1;
    }
  }
}

/** `src` (a message's text as `richText` gives it, `marks` its mentions) as drawn with Discord's markdown; null when
 *  it has none (drawn as it is). */
export function discordMarkdown(src: string, marks: readonly Mark[] = []): DiscordMd | null {
  if (!/[*_~`#>\-\[\\<]|\d\./.test(src)) return null;
  const p = new Parse(src, atomsOf(src, marks));
  const s = src;
  let i = 0;
  let quoteAll = false;
  while (i < s.length) {
    // a code block: ```lang\n…``` (the language line isn't drawn)
    let f = s.indexOf("```", i);
    while (f >= 0 && p.inAtom(f)) f = s.indexOf("```", f + 1);
    const close = f >= 0 ? s.indexOf("```", f + 3) : -1;
    const end = close >= 0 ? f : s.length;
    if (end > i) {
      const seg = s.slice(i, end);
      const all = quoteAll || /(^|\n)>>> /.test(seg);
      if (!quoteAll && all) {
        const at = seg.search(/(^|\n)>>> /);
        const start = i + at + (seg[at] === "\n" ? 1 : 0);
        p.lines(i, start, false);
        p.skip(start, start + 4);
        quoteAll = true;
        p.lines(start + 4, end, true);
      } else p.lines(i, end, quoteAll);
    }
    if (close < 0) break;
    let body = f + 3;
    const lang = /^[\w+#.-]{0,20}\n/.exec(s.slice(body, close));
    if (lang && lang[0].length > 1) body += lang[0].length - 1;
    let a = body;
    let z = close;
    while (a < z && s[a] === "\n") a++;
    while (z > a && s[z - 1] === "\n") z--;
    if (p.text.length && !p.text.endsWith("\n")) p.add("\n");
    p.skip(f, a);
    const from = p.text.length;
    p.keep(a, z);
    p.style(from, "pre");
    p.skip(z, close + 3);
    i = close + 3;
    if (i < s.length && s[i] !== "\n") p.add("\n");
  }
  for (let k = 0, last = 0; k <= s.length; k++) {
    if (p.map[k]! < 0) p.map[k] = k === s.length ? p.text.length : last;
    last = p.map[k]!;
  }
  if (p.text === src && p.styles.length === 0) return null;
  const at = (k: number): number => p.map[Math.max(0, Math.min(k, s.length))]!;
  return {
    text: p.text,
    marks: marks.map((m) => ({ ...m, from: at(m.from), to: at(m.to) })).filter((m) => m.to > m.from),
    styles: p.styles.sort((x, y) => x.from - y.from || y.to - x.to),
  };
}
