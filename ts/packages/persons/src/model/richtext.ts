// A message's text as people read it: Discord's tokens (<@id>, <@!id>, <#id>, <@&id>, <t:…>, </command:id>, <id:…>) and
// WhatsApp's @number become names, from what the message keeps (`mentions`), never the raw token. `richText` also says
// where each one is, for the pills; `plainText` is for one-line places (notifications, quotes, the AI's context). Tokens
// in code stay as they are. Pure.
import type { MentionRef, Message } from "./types.ts";

/** A mention or a time in the text `richText` gives: UTF-16 indexes (JavaScript's and Java's). */
export interface Mark {
  from: number;
  to: number;
  kind: "user" | "channel" | "role" | "all" | "time";
  /** It names the account itself. */
  me?: true;
}

// code first: what's inside it is never a token
const TOKEN =
  /(```[\s\S]*?```|``[\s\S]+?``|`[^`]+`)|<@!?(\d{15,21})>|<@&(\d{15,21})>|<#(\d{15,21})>|<a?:([\w~]{1,32}):\d{15,21}>|<t:(-?\d{1,17})(?::([a-zA-Z]))?>|<\/([^:>\n]{1,100}):\d{15,21}>|<id:(customize|browse|guide|linked-roles)>|(?<![\w.])@(everyone|here)\b/g;

const PLACES: Readonly<Record<string, string>> = { customize: "Channels & Roles", browse: "Browse Channels", guide: "Server Guide", "linked-roles": "Linked Roles" };

/** A name someone chose, safe inside a line: no control or direction characters, nothing that reads as a token or code. */
export function cleanName(name: string): string {
  return name
    .replace(/\s+/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f​‎‏‪-‮⁦-⁩﻿<>`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}

const fmt = (o: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => new Intl.DateTimeFormat("en-GB", { ...o, hour12: false });
const DATE_STYLES: Readonly<Record<string, Intl.DateTimeFormat>> = {
  t: fmt({ hour: "2-digit", minute: "2-digit" }),
  T: fmt({ hour: "2-digit", minute: "2-digit", second: "2-digit" }),
  d: fmt({ day: "2-digit", month: "2-digit", year: "numeric" }),
  D: fmt({ day: "numeric", month: "long", year: "numeric" }),
  F: fmt({ weekday: "long", day: "numeric", month: "long", year: "numeric" }),
};
const ago = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });
const STEPS: readonly [Intl.RelativeTimeFormatUnit, number][] = [["year", 31_536_000], ["month", 2_592_000], ["day", 86_400], ["hour", 3600], ["minute", 60], ["second", 1]];

/** Discord's <t:seconds:style> as it reads (its default style is "20 April 2021 16:20"). */
export function formatStamp(seconds: number, style = "f", now = Date.now()): string {
  const d = new Date(seconds * 1000);
  if (Number.isNaN(d.getTime())) return "Invalid date";
  if (style === "R") {
    const s = Math.round(seconds - now / 1000);
    const [unit, n] = STEPS.find(([, x]) => Math.abs(s) >= x) ?? (["second", 1] as const);
    return ago.format(Math.trunc(s / n), unit);
  }
  const one = DATE_STYLES[style];
  if (one && style !== "F") return one.format(d);
  return `${DATE_STYLES[style === "F" ? "F" : "D"]!.format(d)} ${DATE_STYLES.t!.format(d)}`;
}

/** The mention tokens of `text` outside code, once each. */
export function mentionTokens(text: string): { kind: "user" | "role" | "channel"; id: string }[] {
  if (!text.includes("<")) return [];
  const out = new Map<string, { kind: "user" | "role" | "channel"; id: string }>();
  for (const m of text.matchAll(TOKEN)) {
    const kind = m[2] ? "user" : m[3] ? "role" : m[4] ? "channel" : null;
    const id = m[2] ?? m[3] ?? m[4];
    if (kind && id) out.set(`${kind}:${id}`, { kind, id });
  }
  return [...out.values()];
}

export interface TextOptions {
  /** Custom emoji as `:name:` (one-line places); else left for the bubble, which draws their pictures. */
  plainEmoji?: boolean;
  now?: number;
}

/** `content` with its tokens as they read, and where they are. */
export function richText(content: string, mentions: readonly MentionRef[] | undefined, o: TextOptions = {}): { text: string; marks: Mark[] } {
  const phones = new Map((mentions ?? []).filter((m) => m.kind === "phone").map((m) => [m.id, m]));
  if (!phones.size && !content.includes("<") && !content.includes("@")) return { text: content, marks: [] };
  const refs = new Map((mentions ?? []).map((m) => [`${m.kind}:${m.id}`, m]));
  let text = "";
  let last = 0;
  const marks: Mark[] = [];
  const put = (s: string, kind: Mark["kind"], me?: boolean): void => {
    marks.push({ from: text.length, to: text.length + s.length, kind, ...(me ? { me: true as const } : {}) });
    text += s;
  };
  const named = (kind: "user" | "role" | "channel", id: string): void => {
    const r = refs.get(`${kind}:${id}`);
    put(`${kind === "channel" ? "#" : "@"}${r?.name || `unknown-${kind}`}`, kind, r?.me);
  };
  const re = phones.size ? /@(\d{5,25})(?!\d)/g : TOKEN;
  for (const m of content.matchAll(re)) {
    const at = m.index;
    if (phones.size) {
      const r = phones.get(m[1]!);
      if (!r) continue;
      text += content.slice(last, at);
      put(`@${r.name}`, "user", r.me);
    } else {
      text += content.slice(last, at);
      if (m[2]) named("user", m[2]);
      else if (m[3]) named("role", m[3]);
      else if (m[4]) named("channel", m[4]);
      else if (m[5]) text += o.plainEmoji ? `:${m[5]}:` : m[0];
      else if (m[6] !== undefined) put(formatStamp(Number(m[6]), m[7], o.now), "time");
      else if (m[8]) put(`/${m[8]}`, "channel");
      else if (m[9]) put(PLACES[m[9]]!, "channel");
      else if (m[10]) put(m[0], "all");
      else text += m[0]; // code
    }
    last = at + m[0].length;
  }
  return { text: text + content.slice(last), marks };
}

/** A message's text (or a quote's) with nothing raw in it. */
export const plainText = (m: { content?: string; mentions?: readonly MentionRef[] }): string => richText(m.content ?? "", m.mentions, { plainEmoji: true }).text;

/** plainText, or what its first embed says when the message is only embeds (a bot's). */
export function messageText(m: Pick<Message, "content" | "mentions" | "embeds">): string {
  const t = plainText(m);
  if (t.trim() || !m.embeds?.length) return t;
  return m.embeds
    .map((e) => plainText({ content: [e.title, e.description].filter(Boolean).join(": "), ...(m.mentions ? { mentions: m.mentions } : {}) }))
    .filter(Boolean)
    .join("\n");
}

// ---------- writing a mention ----------

/** Someone the composer can mention. */
export interface Mentionable {
  id: string;
  name: string;
  username: string;
}

/** What the composer writes for someone (after the @): their name, or their username when another one has that name. */
export function mentionLabel(p: Mentionable, all: readonly Mentionable[]): string {
  return p.name && !all.some((x) => x.id !== p.id && (x.name === p.name || x.username === p.name)) ? p.name : p.username || p.name;
}

/** `text` as Discord takes it: `@Name` or `@username` of one of `people` becomes `<@id>` (as Discord's own client does
 *  with what's typed), only as a whole word and never in code. */
export function withMentions(text: string, people: readonly Mentionable[]): string {
  if (!text.includes("@")) return text;
  const ids = new Map<string, string | null>();
  for (const p of people) for (const label of new Set([p.name, p.username])) if (label) ids.set(label, ids.has(label) && ids.get(label) !== p.id ? null : p.id);
  const labels = [...ids].filter(([, id]) => id).map(([l]) => l);
  if (!labels.length) return text;
  labels.sort((a, b) => b.length - a.length);
  const words = labels.map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const re = new RegExp(`(\`\`\`[\\s\\S]*?\`\`\`|\`\`[\\s\\S]+?\`\`|\`[^\`]+\`|https?://\\S+)|(?<![\\p{L}\\p{N}_.<@/])@(${words})(?![\\p{L}\\p{N}_]|\\.[\\p{L}\\p{N}_])`, "gu");
  return text.replace(re, (all: string, code: string | undefined, label: string | undefined) => (code !== undefined || !label ? all : `<@${ids.get(label)}>`));
}
