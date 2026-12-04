// The Person AI's answer split into its markdown and the messages it drafted for the person, fenced as ```reply
// (ai.ts tells it to). Person Hub's personAi.ts `aiParts`, the same rule: an unclosed fence (a streaming answer)
// is a draft up to the end; other fences (```js…) stay markdown.
import { blocks, imageUrl, mediaUrl, type Block } from "@harbor/net";

export type AiPart = { type: "text"; text: string } | { type: "draft"; text: string };

export function aiParts(text: string): AiPart[] {
  const out: AiPart[] = [];
  const re = /```reply[^\n]*\n([\s\S]*?)(?:```|$)/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const before = text.slice(last, m.index).trim();
    if (before) out.push({ type: "text", text: before });
    out.push({ type: "draft", text: (m[1] ?? "").replace(/\n+$/, "") });
    last = m.index + m[0].length;
  }
  const rest = text.slice(last).trim();
  if (rest) out.push({ type: "text", text: rest });
  return out;
}

/**
 * How the answer's pictures and videos are found: the main chat's own rules (media's media.ts `linkedMedia`, `parts`,
 * `stripRefs`, `find`), handed in by the engine (this package reads no files). The chat's PC already copied each one
 * into the chat's uploads when the answer came (media.ts `adopt`), so they still show once a temp file is gone.
 */
export interface AiMediaPort {
  /** Plain links to a picture or a video written as pictures (`[card.png](/tmp/card.png)` → `![card.png](…)`). */
  linked(md: string): string;
  /** The text and the paragraphs of nothing but pictures, in order. */
  parts(md: string): { type: "text" | "media"; text: string }[];
  /** The text without its pictures. */
  strip(md: string): string;
  /** The pictures and videos it draws (`![…]`), as files here (an https one: its download in Hub's cache). */
  find(md: string): { path: string; caption: string; video: boolean; url: string | null; shown: boolean }[];
  /** A picture's width and height (null: unknown), and its size in bytes (null: not here). */
  facts?(path: string): { w: number | null; h: number | null; size: number | null };
}

/** One picture or video of an answer: the main chat's `media` card fields (phone.ts `mediaJson`, which the phone draws
 *  with FilePreview.large) plus `path`, the file on this PC (the desktop draws it and opens it in Hub's viewer). */
export interface AiMediaJson {
  name: string;
  caption: string;
  kind: "image" | "video";
  url: string;
  poster?: string;
  path: string;
  w?: number;
  h?: number;
}

/** What a chat's `ai[].parts` carries: the text parts' markdown also as the phone's block model (PROTOCOL.md); pictures
 *  and videos (hubs from December 2026) as their own part where they were, `blocks` the link as an older app drew it. */
export type AiPartJson = { type: "text"; text: string; blocks: Block[] } | { type: "draft"; text: string } | { type: "media"; text: string; blocks: Block[]; media: AiMediaJson[] };

const fileName = (p: string): string => p.split(/[\\/]/).reverse().find((s) => s !== "") ?? p;

/** The answers' parts by text (the chat asks again on every poll): the files are looked at once per answer. */
const made = new Map<string, AiPartJson[]>();

export function aiPartsJson(text: string, port: AiMediaPort | null = null): AiPartJson[] {
  if (port === null) return aiParts(text).map((p) => (p.type === "text" ? { ...p, blocks: blocks(p.text) } : p));
  const hit = made.get(text);
  if (hit) return hit;
  const out: AiPartJson[] = [];
  // Each picture once: by its file, and by its size and kind (an older answer named the same picture twice, its kept
  // copy and the temp file it came from).
  const seen = new Set<string>();
  let twice = 0;
  const items = (md: string): AiMediaJson[] => {
    const list: AiMediaJson[] = [];
    for (const m of port.find(md)) {
      if (!m.shown) continue;
      const f = port.facts?.(m.path) ?? { w: null, h: null, size: null };
      const dot = m.path.lastIndexOf(".");
      const same = f.size !== null ? `${f.size}${m.path.slice(dot).toLowerCase()}` : null;
      if (seen.has(m.path) || (same !== null && seen.has(same))) {
        twice++;
        continue;
      }
      seen.add(m.path);
      if (same !== null) seen.add(same);
      const name = m.url !== null ? fileName(m.url.split(/[?#]/)[0] ?? m.url) : fileName(m.path);
      const j: AiMediaJson = { name, caption: m.caption, kind: m.video ? "video" : "image", url: m.video ? mediaUrl(m.path) : imageUrl(m.path), path: m.path };
      if (m.video) j.poster = imageUrl(m.path);
      if (f.w && f.h) {
        j.w = f.w;
        j.h = f.h;
      }
      list.push(j);
    }
    return list;
  };
  const media = (md: string, list: AiMediaJson[]): void => {
    if (list.length) out.push({ type: "media", text: md.trim(), blocks: blocks(md.trim()), media: list });
  };
  for (const p of aiParts(text)) {
    if (p.type === "draft") {
      out.push(p);
      continue;
    }
    for (const q of port.parts(port.linked(p.text))) {
      if (q.type === "media") {
        const was = twice;
        const list = items(q.text);
        if (list.length) media(q.text, list);
        // none it can show (not a picture after all), and not one shown already: the link as it was
        else if (twice === was) out.push({ type: "text", text: q.text.trim(), blocks: blocks(q.text.trim()) });
        continue;
      }
      // pictures inside a paragraph: after its text
      const inline = items(q.text);
      const rest = (inline.length ? port.strip(q.text) : q.text).trim();
      if (rest) out.push({ type: "text", text: rest, blocks: blocks(rest) });
      media(q.text, inline);
    }
  }
  if (made.size >= 200) made.clear();
  made.set(text, out);
  return out;
}
