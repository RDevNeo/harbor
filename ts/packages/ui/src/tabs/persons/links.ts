// Web addresses in a person chat's messages, made clickable: found in the text as drawn, handed to the bubble as
// link words (markdown.slint `LinkLayer`, as Projects' answers) and as inline markdown for its link colour.
import { escape, linkWords, type Link, type MdLinkData } from "../../markdown.ts";

/** Characters that end a sentence after an address rather than belong to it. */
const TRAILING = new Set([".", ",", ";", ":", "!", "?", "'", '"', "*", "_", "~"]);
const CLOSERS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

function count(s: string, c: string): number {
  let n = 0;
  for (const x of s) if (x === c) n++;
  return n;
}

/** An address as matched, without what follows it in the sentence: "https://a.b/c)." from "(see https://a.b/c)." is
 *  "https://a.b/c"; a closing bracket that has its opening one in the address stays ("…/Foo_(bar)"). */
export function trimUrl(url: string): string {
  let u = url;
  for (;;) {
    const last = u.slice(-1);
    if (TRAILING.has(last)) u = u.slice(0, -1);
    else if (last in CLOSERS && count(u, last) > count(u, CLOSERS[last] as string)) u = u.slice(0, -1);
    else return u;
  }
}

/** The http(s) addresses in `text`, by UTF-8 byte offsets in it (what Slint's text reports), the whole address with
 *  its query; one with nothing after "://" isn't one. */
export function urlLinks(text: string): Link[] {
  const out: Link[] = [];
  for (const m of text.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
    const url = trimUrl(m[0]);
    if (!/^https?:\/\/[^/?#\s]/i.test(url)) continue;
    const from = Buffer.byteLength(text.slice(0, m.index));
    out.push({ from, to: from + Buffer.byteLength(url), url });
  }
  return out;
}

/** `text` as inline markdown for StyledText that draws it as it is (every character literal, its line breaks kept)
 *  with `links` (byte offsets in it, in order) as links. */
export function linkedMarkdown(text: string, links: readonly Link[]): string {
  const bytes = Buffer.from(text);
  const lit = (s: string): string => escape(s).replace(/&/g, "\\&").replace(/\r?\n/g, "\\\n");
  let out = "";
  let at = 0;
  for (const l of links) {
    out += lit(bytes.subarray(at, l.from).toString());
    out += `[${lit(bytes.subarray(l.from, l.to).toString())}](<${l.url}>)`;
    at = l.to;
  }
  return out + lit(bytes.subarray(at).toString());
}

/** A style in a message's text as drawn (the engine's discordmd.ts, by UTF-8 byte offsets here): b i u s code pre h1-h3
 *  sub bar link (`url`). */
export interface TextStyle {
  from: number;
  to: number;
  k: string;
  url?: string;
}

/** Grey for Discord's "-#" subtext and a quote's bar (readable on light and dark bubbles). */
const DIM = "#8b8f98";
/** Each style's marks in StyledText's markdown; one inside another of its group adds none (bold in a heading). */
const MARKS: Record<string, { group: string; open: string; close: string }> = {
  b: { group: "b", open: "**", close: "**" },
  h1: { group: "b", open: "**", close: "**" },
  h2: { group: "b", open: "**", close: "**" },
  h3: { group: "b", open: "**", close: "**" },
  i: { group: "i", open: "*", close: "*" },
  s: { group: "s", open: "~~", close: "~~" },
  u: { group: "u", open: "<u>", close: "</u>" },
  sub: { group: "font", open: `<font color="${DIM}">`, close: "</font>" },
  bar: { group: "font", open: `<font color="${DIM}">`, close: "</font>" },
};
/** Drawn whole: a link, a mention, code. */
const LEAF = new Set(["link", "mention", "code", "pre"]);

const lit = (s: string): string => escape(s).replace(/&/g, "\\&").replace(/\r?\n/g, "\\\n");

function codeSpan(s: string): string {
  const longest = Math.max(0, ...(s.match(/`+/g) ?? []).map((r) => r.length));
  const fence = "`".repeat(longest + 1);
  const pad = s.startsWith("`") || s.endsWith("`") ? " " : "";
  return `${fence}${pad}${s}${pad}${fence}`;
}

function leaf(k: string, s: string, url: string): string {
  if (k === "code" || k === "pre") return s.split(/\r?\n/).map((l) => (l === "" ? "" : codeSpan(l))).join("\\\n");
  return `[${lit(s)}](<${url.replace(/[<>]/g, "")}>)`;
}

type Tok = { t: "open" | "close"; k: string } | { t: "text"; s: string } | { t: "leaf"; md: string };

/** `text` as inline markdown for StyledText: every character literal, its line breaks kept, with `ranges` (byte
 *  offsets in it) drawn: styles (MARKS), and links, mentions and code (LEAF) whole. Styles that cross are split; their
 *  marks hug the text (spaces and line breaks at a style's ends go outside it, where markdown wants them). */
export function styledMarkdown(text: string, ranges: readonly TextStyle[]): string {
  const bytes = Buffer.from(text);
  const str = (a: number, b: number): string => bytes.subarray(a, b).toString();
  const leaves: TextStyle[] = [];
  for (const r of [...ranges].filter((x) => LEAF.has(x.k) && x.to > x.from).sort((a, b) => a.from - b.from || b.to - a.to)) {
    if (!leaves.some((l) => r.from < l.to && l.from < r.to)) leaves.push(r);
  }
  const styles = ranges.filter((x) => MARKS[x.k] && x.to > x.from).map((x, i) => ({ ...x, i })).sort((a, b) => a.from - b.from || b.to - a.to || a.i - b.i);
  const points = new Set<number>([0, bytes.length]);
  for (const r of [...leaves, ...styles]) {
    points.add(Math.max(0, Math.min(r.from, bytes.length)));
    points.add(Math.max(0, Math.min(r.to, bytes.length)));
  }
  const cuts = [...points].sort((a, b) => a - b);
  const toks: Tok[] = [];
  const stack: typeof styles = [];
  let at = 0;
  for (const p of cuts) {
    if (p <= at) continue;
    // one piece of text, or a whole leaf, under the styles that cover its start
    const lf = leaves.find((l) => l.from === at);
    const end = lf ? lf.to : p;
    if (!lf && leaves.some((l) => l.from < at && at < l.to)) continue;
    const on = styles.filter((x) => x.from <= at && x.to >= end);
    let keep = 0;
    while (keep < stack.length && keep < on.length && stack[keep] === on[keep]) keep++;
    while (stack.length > keep) toks.push({ t: "close", k: stack.pop()!.k });
    for (const x of on.slice(keep)) {
      stack.push(x);
      toks.push({ t: "open", k: x.k });
    }
    toks.push(lf ? { t: "leaf", md: leaf(lf.k, str(lf.from, lf.to), lf.url ?? "") } : { t: "text", s: str(at, end) });
    at = end;
  }
  while (stack.length) toks.push({ t: "close", k: stack.pop()!.k });
  // spaces out of the marks; marks around nothing gone
  for (let moved = true; moved; ) {
    moved = false;
    for (let i = 0; i < toks.length; i++) {
      const a = toks[i]!;
      const b = toks[i + 1];
      if (a.t === "open" && b?.t === "close") {
        toks.splice(i, 2);
        moved = true;
      } else if (a.t === "open" && b?.t === "text" && /^\s/.test(b.s)) {
        const ws = /^\s+/.exec(b.s)![0];
        toks.splice(i, 2, { t: "text", s: ws }, a, ...(b.s.length > ws.length ? [{ t: "text" as const, s: b.s.slice(ws.length) }] : []));
        moved = true;
      } else if (a.t === "text" && b?.t === "close" && /\s$/.test(a.s)) {
        const ws = /\s+$/.exec(a.s)![0];
        toks.splice(i, 2, ...(a.s.length > ws.length ? [{ t: "text" as const, s: a.s.slice(0, -ws.length) }] : []), b, { t: "text", s: ws });
        moved = true;
      }
    }
  }
  const depth: Record<string, number> = {};
  let out = "";
  let closed = false;
  for (const t of toks) {
    if (t.t === "text") out += lit(t.s);
    else if (t.t === "leaf") out += t.md;
    else {
      const m = MARKS[t.k]!;
      const d = depth[m.group] ?? 0;
      if (t.t === "open") {
        // "**" closed then "*" opened would read as one run of stars: a zero-width space between them
        if (d === 0 && closed && /[*~]$/.test(out) && out.endsWith(m.open[0]!)) out += "\u200b";
        if (d === 0) out += m.open;
        depth[m.group] = d + 1;
      } else {
        depth[m.group] = d - 1;
        if (d === 1) out += m.close;
      }
    }
    closed = t.t === "close";
  }
  return out;
}

/** A message's text as its bubble draws it: its link words (none without an address) and the markdown with them; its
 *  mentions (`spans`, byte offsets) are in the link colour too, but not links; `styles` its Discord markdown (bytes). */
export function messageLinks(text: string, spans: readonly { from: number; to: number }[] = [], styles: readonly TextStyle[] = []): { links: MdLinkData[]; markdown: string } {
  const code = styles.filter((s) => s.k === "code" || s.k === "pre");
  const masked: Link[] = styles.filter((s) => s.k === "link" && s.url).map((s) => ({ from: s.from, to: s.to, url: s.url! }));
  const off = (l: { from: number; to: number }, rs: readonly { from: number; to: number }[]): boolean => !rs.some((s) => l.from < s.to && s.from < l.to);
  // an address inside a mention (someone's name), a [text](link) or code isn't a link of its own
  const links = [...urlLinks(text).filter((l) => off(l, spans) && off(l, code) && off(l, masked)), ...masked.filter((l) => off(l, spans))].sort((a, b) => a.from - b.from);
  const rest = styles.filter((s) => s.k !== "link");
  if (links.length === 0 && spans.length === 0 && rest.length === 0) return { links: [], markdown: "" };
  if (rest.length === 0) {
    const all = [...links, ...spans.map((s) => ({ from: s.from, to: s.to, url: "mention:" }))].sort((a, b) => a.from - b.from);
    return { links: linkWords({ plain: text, links }), markdown: linkedMarkdown(text, all) };
  }
  const ranges: TextStyle[] = [...rest, ...links.map((l) => ({ ...l, k: "link" })), ...spans.map((s) => ({ from: s.from, to: s.to, k: "mention", url: "mention:" }))];
  return { links: linkWords({ plain: text, links }), markdown: styledMarkdown(text, ranges) };
}
