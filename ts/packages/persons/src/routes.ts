// `v1/persons/…`: the Persons tab's API (API.md). The Slint window calls it in-process and Hub for Android over the
// phone API, so both see and change the same state. JSON only (pictures and files as base64).
import { Once, sendKey } from "@harbor/net";
import type { AgentDiscord } from "./agent/index.ts";
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { paths } from "@harbor/os";
import { allPeers, chatKey, KIND_LABEL, isSection, SECTION_LABEL, normInstagram, normTiktok, normWhatsApp, peerOf, personSections, pickChat, SECTIONS, serves, shownChats, validPeer, type ChatRef } from "./model/accounts.ts";
import { ContactConflict, isAddKind } from "./model/personal.ts";
import { aiPartsJson, type AiMediaPort } from "./aiparts.ts";
import { attachmentKind, stickerText } from "./model/conversation.ts";
import { hasNameOnlySticker, stickersOf, stickerUrl } from "./conn/discord-core.ts";
import { loadStickerPacks, standardSticker } from "./stickerpacks.ts";
import { lottieStickerFile, lottieStickerRoute } from "./stickers.ts";
import { deleteMode } from "./model/deleteMsg.ts";
import { initials } from "./model/format.ts";
import { parsePlace, type Place } from "./model/move.ts";
import { groupOf, isSpokpayGroup } from "./model/spokpay-group.ts";
import { applyDiscordUser, awaitsDiscord, cleanUsername, dropDiscordProfile, isDiscordId, isEmail, joinScope, normalizeData, personLabel, sameUsername, searchText, validPerson } from "./model/data.ts";
import { embedCard, embedFile, gifLink } from "./model/embeds.ts";
import { discordMarkdown } from "./model/discordmd.ts";
import { messageText, plainText, richText, withMentions, type Mentionable } from "./model/richtext.ts";
import { previewLink, type LinkPreviews } from "./linkpreview.ts";
import { headerStatus } from "./model/presence.ts";
import { seenOf } from "./model/readState.ts";
import type { AppData, ChannelKind, ChannelUser, EmbedMedia, Message, OutgoingFile, Person, SectionId, Store } from "./model/types.ts";
import { Avatars, maxPx, pictureUrls, storeImageFile, whatsappNumber } from "./avatars.ts";
import { normalizeSocials } from "./socials.ts";
import type { ConnView, PersonsService, RowInfo } from "./service.ts";
import { forwardableFiles, forwardedNote, projectChatTitle, projectNote, splitForwarded } from "./forward.ts";
import { defaultProject, projectChoices } from "./projects.ts";
import type { SiteRequests } from "./siterequests.ts";
import { ownCards, type PersonStores, type StoreCard } from "./storecards.ts";
import { bloxUrl, discordUrl, storeList } from "./storefields.ts";
import { normPartnership } from "./partnership.ts";
import type { SiteRequestBoard } from "./srboard.ts";
import type { SpokEnvios } from "./spokenvios.ts";
import { EnviosError } from "./spokenvios-core.ts";
import { initialsOf, siteRequestPageUrl } from "./srlist.ts";
import { normalizeRef } from "./spokpay-core.ts";
import { siteRequestSection, spError } from "./spokpay-view.ts";
import { factRows, finishWords, type PaneView } from "./srpane.ts";
import { normFolds, readFolds, writeFolds } from "./folds.ts";
import type { Proposal, ProposalFields } from "./spokpay-core.ts";
import { audioKey, waveBars, type AudioService } from "./audio.ts";
import type { VoiceQueue } from "./voicequeue.ts";

export interface Call {
  method: string;
  path: string[];
  query: [string, string][];
  body: unknown;
}
export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export interface Reply {
  status: number;
  body: Json;
}

const ok = (body: Json): Reply => ({ status: 200, body });
const err = (status: number, msg: string): Reply => ({ status, body: { error: msg } });
/** How long the phone's long-poll lets a change settle before it builds the state again (stateSince). */
const SETTLE_MS = 150;
const q = (c: Call, k: string): string | null => c.query.find(([x]) => x === k)?.[1] ?? null;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const json = (v: unknown): Json => JSON.parse(JSON.stringify(v ?? null)) as Json;
/** A Discord message's `md` (its markdown as drawn: text, mentions there, styles), only when it has some. */
const mdJson = (text: string, marks: Parameters<typeof discordMarkdown>[1]): { md?: Json } => {
  const md = discordMarkdown(text, marks);
  return md ? { md: json(md) } : {};
};
/** The AI thread for a chat: each answer also split into its markdown (with the phone's blocks) and its ```reply drafts. */
const aiJson = (items: readonly { role: string; text: string }[], media: AiMediaPort | null = null): Json =>
  json(items.map((a) => {
    if (a.role !== "user") return { ...a, parts: aiPartsJson(a.text, media) };
    // a forwarded message (Forward to AI) shows as its quote and the question
    const f = splitForwarded(a.text);
    return f.forwarded ? { ...a, text: f.question, forwarded: { from: f.forwarded.from, text: f.forwarded.text || f.forwarded.attachment || "" } } : a;
  }));
/** A proposal as the chat's card shows it (Headquarters' ProposalCard). */
const proposalJson = (p: Proposal): Json =>
  json({
    id: p.id,
    at: new Date(p.createdAt).toISOString(),
    messageId: p.source?.messageId ?? null,
    store: p.store,
    category: p.shown.category,
    subject: p.shown.subject,
    details: p.shown.details,
    brief: p.shown.brief,
    why: p.why,
    from: p.from.name,
    chat: p.from.chat,
    images: p.images.filter((i) => i.picked).length,
    state: p.state,
  });

const COLORS = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#06b6d4", "#ec4899", "#84cc16", "#f97316", "#8b5cf6", "#0ea5e9"];
export const colorOf = (id: string): string => {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length]!;
};
const TONE: Record<string, string> = { online: "green", idle: "yellow", dnd: "red", muted: "muted" };
/** What Add contact says when they were already in Persons (shown on the PC and the phone); "" for someone new. */
export function contactMessage(r: { person: Person; existed: boolean; was: string; joined: boolean; renamed: boolean }): string {
  if (!r.existed) return "";
  const now = personLabel(r.person);
  const as = r.renamed ? `${r.was}, now named ${now}` : r.was;
  return r.joined ? `Already in Persons as ${as}: added to Personal` : `Already in Personal as ${as}`;
}

const NOBODY = "give a name, a Discord id or username, an email or a WhatsApp number";
const sectionOf = (s: string | null | undefined): SectionId | null => (s && isSection(s) ? s : null);

/** A store card as the PC (`iconUrl`) and the phone (`icon`, through the PC) draw it. */
const storeCardJson = (c: StoreCard) => ({ ...c, initials: initials(c.name), icon: c.iconUrl ? `/v1/persons/img/url?u=${encodeURIComponent(c.iconUrl)}` : null });

export class PersonsRoutes {
  readonly avatars: Avatars;
  /** WhatsApp photos by number: file or null (asked once per run per number). */
  private waPhotos = new Map<string, string | null>();

  constructor(private readonly s: PersonsService, private readonly extra: { socials?: (urls: string[], fresh: boolean) => Promise<Json>; ai?: AiPort; aiMedia?: AiMediaPort; qr?: (text: string) => Promise<string[] | null>; agent?: AgentDiscord; sites?: SiteRequests; board?: SiteRequestBoard; storeCards?: PersonStores; audio?: AudioService; voice?: VoiceQueue; poster?: (video: string) => Promise<string | null>; uploads?: string; previews?: LinkPreviews; envios?: SpokEnvios } = {}) {
    this.avatars = new Avatars(s.dir, () => s.touch());
  }

  async route(c: Call): Promise<Reply | null> {
    const p = c.path;
    if (p[0] !== "v1" || p[1] !== "persons") return null;
    const m = c.method;
    const rest = p.slice(2);
    try {
      if (m === "GET" && rest[0] === "state" && rest.length === 1) return await this.state(c);
      // `people`: how many, so the owner's other PCs know this one's Persons is the one with them (net's tabrelay.ts)
      if (m === "GET" && rest[0] === "unread" && rest.length === 1) return ok({ rev: this.s.rev, unread: this.unreadTotal(), people: this.s.data?.people.length ?? 0 });
      // what moved `rev` this run, by cause (service.ts bumps), and how often the state's content really changed
      if (m === "GET" && rest[0] === "revs" && rest.length === 1) return ok({ rev: this.s.rev, shown: this.shownChanges, by: Object.fromEntries([...this.s.bumps].sort((a, b) => b[1] - a[1])) });
      // the PC's sidebar folds (folds.ts): read once when the tab starts, saved on each fold
      if (rest[0] === "folds" && rest.length === 1) {
        if (m === "GET") return ok(json(readFolds(this.s.dir)));
        if (m === "POST") {
          const f = normFolds(c.body);
          await writeFolds(this.s.dir, f);
          return ok(json({ ok: true, ...f }));
        }
      }
      if (rest[0] === "chat" && rest[1]) {
        if (m === "GET" && rest.length === 2) return await this.chat(rest[1], c);
        if (m === "POST" && rest[2] === "send") return await this.sendOnce(rest[1], obj(c.body));
        if (m === "POST" && rest[2] === "previews") return this.askPreviews(rest[1], obj(c.body));
        if (m === "POST" && rest[2] === "read") return this.read(rest[1], obj(c.body));
        if (m === "POST" && rest[2] === "ai-seen") return this.aiSeen(rest[1], obj(c.body));
        if (m === "POST" && rest[2] === "unread") return this.unread(rest[1], obj(c.body));
        if (m === "POST" && rest[2] === "via") return this.via(rest[1], obj(c.body));
        if (m === "POST" && rest[2] === "delete") return await this.deleteMsg(rest[1], obj(c.body));
        if (m === "POST" && rest[2] === "typing") return this.typing(rest[1], obj(c.body));
        if (m === "POST" && rest[2] === "friend") return this.friend(rest[1], obj(c.body));
        if (m === "POST" && rest[2] === "retry") return this.retry(rest[1], obj(c.body));
        if (m === "POST" && rest[2] === "ai") return await this.ai(rest[1], obj(c.body));
        if (m === "POST" && rest[2] === "site-request") return this.siteRequest(rest[1], obj(c.body));
        if (m === "POST" && rest[2] === "to-project") return await this.toProject(rest[1], obj(c.body));
      }
      if (m === "GET" && rest[0] === "projects" && rest.length === 1) return await this.projects();
      if (rest[0] === "spokenvios") return await this.envios(m, rest.slice(1), obj(c.body));
      if (m === "POST" && rest[0] === "site-requests" && rest.length === 2) return await this.siteRequestsRoute(rest[1]!, obj(c.body));
      if (rest[0] === "site-request" && rest[1]) return await this.srPane(m, decodeURIComponent(rest[1]), rest[2] ?? "", obj(c.body));
      if (rest[0] === "proposal" && rest[1]) return await this.proposal(m, decodeURIComponent(rest[1]), rest[2] ?? "", obj(c.body));
      if (rest[0] === "proposing" && rest[1]) return await this.proposing(m, decodeURIComponent(rest[1]), rest[2] ?? "", obj(c.body));
      if (rest[0] === "person" && rest[1]) {
        if (m === "POST" && rest[2] === "link") return this.link(rest[1], obj(c.body));
        if (m === "POST" && rest[2] === "unlink") return this.unlinkRoute(rest[1], obj(c.body));
        if (m === "POST" && rest[2] === "move") return this.moveRoute(rest[1], obj(c.body));
        if (m === "GET" && rest[2] === "stores") return await this.storesRoute(rest[1]);
        if (m === "GET") return await this.panel(rest[1], q(c, "socials") !== "cached");
        if (m === "PATCH") return await this.patchPerson(rest[1], obj(c.body));
        if (m === "DELETE") return this.deletePerson(rest[1]);
      }
      if (m === "POST" && rest[0] === "people") return await this.createPerson(obj(c.body));
      if (m === "POST" && rest[0] === "contacts" && rest.length === 1) return await this.addContact(obj(c.body));
      if (m === "GET" && rest[0] === "lookup") return await this.lookup(c);
      if (rest[0] === "stores") {
        if (m === "POST" && rest.length === 1) return this.saveStore(null, obj(c.body));
        if (m === "PATCH" && rest[1]) return this.saveStore(rest[1], obj(c.body));
        if (m === "DELETE" && rest[1]) return this.deleteStore(rest[1]);
      }
      if (rest[0] === "accounts") return await this.accounts(m, rest.slice(1), c);
      if (rest[0] === "connections") {
        if (m === "POST" && rest.length === 1) return await this.addConn(obj(c.body));
        if (m === "POST" && rest[1] && rest[2] === "connect") return this.connConnect(rest[1]);
        if (m === "POST" && rest[1] && rest[2] === "session") return await this.connSession(rest[1], obj(c.body));
        if (m === "POST" && rest[1] && rest[2] === "disconnect") {
          await this.s.disconnect(decodeURIComponent(rest[1]));
          return ok({ ok: true });
        }
        if (m === "POST" && rest[1] && rest[2] === "cancel") {
          await this.s.cancelSignIn(decodeURIComponent(rest[1]));
          return ok({ ok: true });
        }
        if (m === "DELETE" && rest[1]) return await this.connRemove(rest[1]);
      }
      if (rest[0] === "agent" && rest[1] === "discord" && rest.length === 2) return await this.agentDiscord(m, obj(c.body));
      if (rest[0] === "agent" && rest[1] === "gmail" && rest.length === 2) return await this.agentGmail(m, obj(c.body));
      if (rest[0] === "audio") return await this.audioRoute(m, rest[1] ?? "", obj(c.body));
      if (m === "GET" && rest[0] === "img") return await this.img(rest, c);
      if (m === "GET" && rest[0] === "file") return await this.file(c);
      if (m === "GET" && rest[0] === "embed-file") return await this.embedFile(c);
      if (m === "GET" && rest[0] === "sticker") return await this.sticker(c);
      if (m === "GET" && rest[0] === "poster") return await this.poster(c);
    } catch (e) {
      return err(500, e instanceof Error ? e.message : String(e));
    }
    return err(404, "no such call");
  }

  /** SpokEnvios alerts (spokenvios.ts): GET the view; POST `key {key}` checks and keeps the key, DELETE `key` drops it;
   *  PATCH `settings {late?, messages?}`; POST `check` looks now. The key itself never comes back, only its hint. */
  private async envios(m: string, rest: string[], b: Record<string, unknown>): Promise<Reply> {
    const e = this.extra.envios;
    if (!e) return err(503, "SpokEnvios alerts aren't running on this PC");
    const view = (): Reply => ok(json(e.view()));
    try {
      if (rest.length === 0 && m === "GET") return view();
      if (rest[0] === "key" && rest.length === 1 && m === "POST") {
        await e.setKey(str(b.key) ?? "");
        return view();
      }
      if (rest[0] === "key" && rest.length === 1 && m === "DELETE") {
        e.clearKey();
        return view();
      }
      if (rest[0] === "settings" && rest.length === 1 && (m === "PATCH" || m === "POST")) {
        e.setSettings(b);
        return view();
      }
      if (rest[0] === "check" && rest.length === 1 && m === "POST") {
        await e.tick();
        return view();
      }
    } catch (x) {
      if (x instanceof EnviosError) return { status: x.status >= 400 && x.status < 600 ? x.status : 502, body: { error: x.message, code: x.code } };
      throw x;
    }
    return err(404, "no such call");
  }

  /** The agents' Discord (agent/index.ts): GET its accounts, POST {tool, args} runs one on the account it names or yours. */
  private async agentDiscord(m: string, b: Record<string, unknown>): Promise<Reply> {
    const a = this.extra.agent;
    if (!a) return err(503, "Hub's agents have no Discord here");
    if (m === "GET") return ok(a.info() as unknown as Json);
    if (m !== "POST") return err(405, "GET or POST");
    return ok((await a.run(String(b.tool ?? ""), b.args ?? null)) as unknown as Json);
  }

  /** Hub's AI's Gmail (`hub app gmail`) on Persons' Gmail logins: GET the addresses connected here, POST {account} a
   *  fresh access token of one, made by Persons' own connection (the refresh token never leaves it). */
  private async agentGmail(m: string, b: Record<string, unknown>): Promise<Reply> {
    if (m === "GET") return ok({ accounts: this.s.gmailAgentAccounts() });
    if (m !== "POST") return err(405, "GET or POST");
    try {
      return ok({ token: await this.s.gmailAgentToken(str(b.account) ?? "") });
    } catch (e) {
      return ok({ error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** A QR code as rows of "0"/"1" for the phone to draw (computed once per code by the engine's encoder). */
  private qrCache = new Map<string, string[] | null>();
  private qrRowsOf(text: string): Json {
    if (this.qrCache.has(text)) return this.qrCache.get(text) ?? null;
    const enc = this.extra.qr;
    if (!enc) return null;
    this.qrCache.set(text, null);
    void enc(text).then((rows) => {
      if (this.qrCache.size > 20) this.qrCache.clear();
      this.qrCache.set(text, rows);
      if (rows) this.s.touch();
    }, () => {});
    return null;
  }

  // ---------- pictures ----------

  /** The person's picture on disk: the best URL that's cached (the best one is fetched meanwhile), else WhatsApp. */
  picture(p: Person, size = 128): string | null {
    for (const u of pictureUrls(p, size)) {
      const f = this.avatars.file(u);
      if (f) return f;
    }
    const n = whatsappNumber(p);
    if (n) {
      if (this.waPhotos.has(n)) return this.waPhotos.get(n) ?? null;
      const wa = this.s.views().find((v) => v.kind === "whatsapp" && v.connected);
      const conn = wa ? this.s.conn(wa.id) : undefined;
      if (conn?.photo) {
        this.waPhotos.set(n, null);
        void conn.photo(n).then((f) => {
          this.waPhotos.set(n, f);
          if (f) this.s.touch();
        }, () => {});
      }
    }
    return null;
  }

  /** Their picture's route for the phone (`/v1/persons/img/person/<id>?v=<mtime>`), null when they have none. */
  pictureRef(p: Person): string | null {
    const f = this.picture(p);
    if (!f) return null;
    let v = 0;
    try {
      v = Math.floor(statSync(f).mtimeMs);
    } catch {
      // gone meanwhile
    }
    return `/v1/persons/img/person/${encodeURIComponent(p.id)}?v=${v}`;
  }

  private async img(rest: string[], c: Call): Promise<Reply> {
    const d = this.s.data;
    if (!d) return err(503, "not loaded");
    let f: string | null = null;
    if (rest[1] === "person" && rest[2]) {
      const p = this.s.person(decodeURIComponent(rest[2]));
      if (p) {
        const size = Number(q(c, "size") ?? "128") >= 200 ? 256 : 128;
        f = this.picture(p, size);
        if (!f) for (const u of pictureUrls(p, size)) if ((f = await this.avatars.fetch(u))) break;
      }
    } else if (rest[1] === "url") {
      const u = q(c, "u") ?? "";
      if (/^https:\/\//.test(u)) f = this.avatars.file(u) ?? (await this.avatars.fetch(u));
    } else if (rest[1] === "embed") {
      // a preview's picture (an address a stranger wrote): safeget.ts's rules
      f = (await this.extra.previews?.picture(q(c, "u") ?? "")) ?? null;
    } else if (rest[1] === "msg") {
      // the small picture that came in a WhatsApp message's link preview
      const m = this.s.view(q(c, "account") ?? "")?.convos[q(c, "peer") ?? ""]?.messages.find((x) => x.id === q(c, "id"));
      const data = m?.embeds?.find((e) => e.thumbnail?.data)?.thumbnail?.data;
      f = (data && (await this.extra.previews?.inline(data))) || null;
    } else if (rest[1] === "store" && rest[2]) {
      const st = d.stores.find((x) => x.id === decodeURIComponent(rest[2]!));
      if (st) f = storeImageFile(this.s.dir, st);
    }
    if (f && q(c, "path") === "1") {
      const t = Avatars.read(f);
      return t ? ok({ type: t.type, path: f }) : err(404, "no picture");
    }
    const out = f ? await Avatars.readSized(f, maxPx(q(c, "max"))) : null;
    if (!out) return err(404, "no picture");
    return ok(out);
  }

  private async file(c: Call): Promise<Reply> {
    const url = q(c, "url") ?? "";
    const name = q(c, "name") ?? "file";
    const f = await this.s.fetchAttachment(url, name, q(c, "account") ?? undefined);
    if (!f) return err(404, "the account it came on isn't connected here");
    const size = statSync(f).size;
    if (q(c, "path") === "1") return ok({ path: f, name, size });
    const max = maxPx(q(c, "max"));
    if (size > 20 << 20 && max === null) return err(413, "too large for the phone");
    const out = await Avatars.readSized(f, max);
    return out ? ok({ ...out, name, size }) : err(404, "gone");
  }

  /** `GET sticker?id=&name=`: a Lottie sticker drawn as a PNG (stickers.ts, once, then from disk); answers as `file` does. */
  private async sticker(c: Call): Promise<Reply> {
    const f = await lottieStickerFile(this.s.dir, q(c, "id") ?? "", { offline: this.s.offline });
    if (!f) return err(404, "that sticker couldn't be drawn");
    const name = `${q(c, "name") || "sticker"}.png`;
    const size = statSync(f).size;
    if (q(c, "path") === "1") return ok({ path: f, name, size });
    const out = await Avatars.readSized(f, maxPx(q(c, "max")));
    return out ? ok({ ...out, name, size }) : err(404, "gone");
  }

  /** `GET embed-file?u=&video=`: a direct picture, GIF or video link of a message, downloaded once (safeget.ts's rules);
   *  answers as `file` does. */
  private async embedFile(c: Call): Promise<Reply> {
    const f = (await this.extra.previews?.media(q(c, "u") ?? "", q(c, "video") === "1", q(c, "gif") === "1")) ?? null;
    if (!f) return err(404, "it couldn't be downloaded");
    const size = statSync(f).size;
    if (q(c, "path") === "1") return ok({ path: f, size });
    const max = maxPx(q(c, "max"));
    if (size > 20 << 20 && max === null) return err(413, "too large for the phone");
    const out = await Avatars.readSized(f, max);
    return out ? ok({ ...out, size }) : err(404, "gone");
  }

  /**
   * `POST chat/{person}/previews { section?, account?, ids }`: these messages are on screen and say `preview: true`;
   * their links' previews are fetched (linkpreview.ts) and the chat changes when one comes. Only messages of the
   * chat's, and the link is picked here: nothing else can be asked for.
   */
  private askPreviews(personId: string, b: Record<string, unknown>): Reply {
    const p = this.s.person(decodeURIComponent(personId));
    const previews = this.extra.previews;
    if (!p || !previews) return ok({ ok: false });
    const { choices } = this.chatConn(p, sectionOf(str(b.section)), str(b.account));
    const ids = new Set((Array.isArray(b.ids) ? b.ids : []).filter((x): x is string => typeof x === "string").slice(0, 60));
    for (const { m, chat } of this.timeline(choices)) {
      if (!ids.has(m.id) || !previewLink(m, chat.conn.kind)) continue;
      const ask = (): void => {
        // Discord's own embed may have come meanwhile, or the message been deleted
        const now = this.s.view(chat.conn.id)?.convos[chat.peer]?.messages.find((x) => x.id === m.id);
        const link = now ? previewLink(now, chat.conn.kind) : null;
        if (link) void previews.ask(link);
      };
      // Discord makes its embeds a few seconds after the message
      const wait = chat.conn.kind === "discord" ? Date.parse(m.timestamp) + 20_000 - Date.now() : 0;
      if (wait > 0) setTimeout(ask, Math.min(wait, 20_000)).unref?.();
      else ask();
    }
    return ok({ ok: true });
  }

  /** Who a Discord chat's messages can mention: the person and the account itself. */
  private mentionables(p: Person, ch: ChatRef<ConnView>): Mentionable[] {
    if (ch.conn.kind !== "discord") return [];
    const own = p.discordId === ch.peer;
    const as = own ? undefined : p.identities?.find((i) => i.kind === "discord" && i.value === ch.peer);
    const username = (own ? p.discordUsername : as?.username) ?? "";
    const out: Mentionable[] = [{ id: ch.peer, name: (own ? p.displayName : as?.displayName) || username || personLabel(p), username }];
    const me = ch.conn.state.me;
    if (me?.id) out.push({ id: me.id, name: me.globalName || me.username, username: me.username });
    return out;
  }

  /**
   * `GET poster?account=&url=&name=`: a video attachment's first frame (JPEG, at most 1280 wide), the video downloaded
   * once into the attachment cache; `path=1` answers `{path, video}` (both files here) instead of the picture.
   */
  private async poster(c: Call): Promise<Reply> {
    const make = this.extra.poster;
    if (!make) return err(404, "no posters here");
    const video = await this.s.fetchAttachment(q(c, "url") ?? "", q(c, "name") ?? "video.mp4", q(c, "account") ?? undefined);
    if (!video) return err(404, "can't fetch that video");
    const f = await make(video).catch(() => null);
    if (!f) return err(404, "no picture of that video");
    if (q(c, "path") === "1") return ok({ path: f, video });
    const out = Avatars.read(f);
    return out ? ok(out) : err(404, "gone");
  }

  /** A file the phone sent ahead with `POST /v1/upload` (`{id}`), when it is one of the uploads folder's. */
  private uploaded(id: string): Uint8Array | null {
    const dir = this.extra.uploads;
    if (!dir || !id) return null;
    const root = resolve(dir);
    const f = resolve(root, id);
    if (!f.startsWith(root + sep)) return null;
    try {
      return new Uint8Array(readFileSync(f));
    } catch {
      return null;
    }
  }

  // ---------- state ----------

  private unreadAt = { rev: -1, n: 0 };
  /** Everyone's unread messages (stateJson's `unread`): the window's Persons tab badge reads it every few seconds, so
   *  it's counted once per change of the data. */
  private unreadTotal(): number {
    if (this.unreadAt.rev !== this.s.rev) this.unreadAt = { rev: this.s.rev, n: this.s.totalUnread() };
    return this.unreadAt.n;
  }

  private rowJson(i: RowInfo): Json {
    return {
      lastAt: i.lastAt ?? null,
      unread: i.unread,
      aiUnread: i.aiUnread ?? 0,
      presence: i.presence ?? null,
      status: i.status ? { text: i.status.text, tone: TONE[i.status.tone] ?? "muted" } : null,
      channel: i.channel ?? null,
      typing: i.typing ?? null,
    };
  }

  private connJson(v: ConnView): Json {
    const who = v.state.me?.globalName || v.state.me?.username || "";
    return {
      id: v.id,
      account: v.account,
      kind: v.kind,
      section: v.section,
      // the sections it serves besides its own (Personal shares the Stores Discord and WhatsApp)
      also: v.also ?? [],
      status: v.state.status,
      gateway: v.state.gateway,
      label: who ? `${KIND_LABEL[v.kind]} · ${who}` : KIND_LABEL[v.kind],
      who,
      error: v.state.error ?? null,
      host: v.state.host ?? null,
      qr: v.state.qr ?? null,
      qrRows: v.state.qr ? this.qrRowsOf(v.state.qr) : null,
      contacts: v.state.contacts ?? null,
    };
  }

  stateJson(): Json {
    const d = this.s.data;
    if (!d) return { rev: this.s.rev, loading: true };
    const sections: SectionId[] = SECTIONS;
    const counts = new Map<string, number>();
    for (const p of d.people) for (const sid of p.storeIds) counts.set(sid, (counts.get(sid) ?? 0) + 1);
    let unread = 0;
    const people = d.people.map((p) => {
      const rows: Record<string, Json> = {};
      const all = this.s.rowInfo(p, null);
      unread += all.unread;
      rows[""] = this.rowJson(all);
      for (const sec of sections) {
        const inSec = sec === "stores" ? p.storeIds.length > 0 || d.stores.some((s) => s.ownerId === p.id) : p.listIds.includes(sec);
        if (inSec) rows[sec] = this.rowJson(this.s.rowInfo(p, sec));
      }
      const settled: Record<string, Json> = {};
      for (const sec of sections) if (p.settled?.[sec] && this.isSettledNow(p, sec)) settled[sec] = true;
      const avatarPath = this.picture(p);
      return {
        id: p.id,
        name: personLabel(p),
        initials: initials(personLabel(p)),
        color: colorOf(p.id),
        avatar: avatarPath ? this.pictureRef(p) : null,
        avatarPath,
        storeIds: p.storeIds,
        listIds: p.listIds,
        // SpokPay › Clients or Leads (null outside SpokPay)
        spokpayGroup: groupOf(p),
        settled,
        rows,
        search: searchText(p).replace(/\n/g, " "),
        linked: (p.links ?? []).map((l) => ({ id: l.person.id, name: personLabel(l.person) })),
      };
    });
    return {
      rev: this.s.rev,
      unread,
      audio: this.audioState(),
      connections: this.s.views().map((v) => this.connJson(v)),
      stores: d.stores.map((st) => {
        const f = storeImageFile(this.s.dir, st);
        return { id: st.id, name: st.name, color: st.color ?? "#64748b", image: f ? `/v1/persons/img/store/${encodeURIComponent(st.id)}` : null, imagePath: f, ownerId: st.ownerId ?? null, count: counts.get(st.id) ?? 0 };
      }),
      lists: d.lists.map((l) => ({ id: l.id, name: l.name, accountId: l.accountId })),
      people,
      siteRequests: this.siteRequestsJson(),
    };
  }

  /**
   * The SpokPay section's Site requests (Headquarters' Home list, srboard.ts): SpokPay's active requests, newest
   * activity first, each with its store's side ("Store replied" / "Store waiting"), its store icon (a file here, a
   * picture URL for the phone) and its admin page; the notices that keep it from being current; `waits` lights the
   * heading's amber dot. Null without SpokPay in this engine.
   */
  private siteRequestsJson(): Json {
    const b = this.extra.board;
    if (!b) return null;
    const v = b.view();
    return json({
      waits: v.waits,
      notices: v.notices,
      rows: v.rows.map((r) => {
        const icon = r.storeSlug ? v.icons[r.storeSlug] ?? null : null;
        return {
          ref: r.ref,
          subject: r.subject,
          store: r.store,
          storeSlug: r.storeSlug,
          initials: initialsOf(r.store),
          line: r.line,
          waiting: r.waiting,
          unread: r.unread,
          at: r.lastActivityAt,
          side: r.side,
          iconPath: icon ? this.avatars.file(icon) : null,
          icon: icon ? `/v1/persons/img/url?u=${encodeURIComponent(icon)}` : null,
          url: siteRequestPageUrl(r.ref),
        };
      }),
    });
  }

  /** POST site-requests/seen {ref, at} (a row opened: the store's words read, here only); POST site-requests/reload. */
  private async siteRequestsRoute(act: string, b: Record<string, unknown>): Promise<Reply> {
    const board = this.extra.board;
    if (!board) return err(404, "SpokPay isn't in this engine");
    if (act === "seen") {
      const ref = str(b.ref) ?? "";
      const at = Number(b.at);
      if (!ref || !Number.isFinite(at)) return err(400, "ref and at are needed");
      board.markSeen(ref, at);
      return ok({ ok: true });
    }
    if (act === "reload") {
      await board.reload();
      return ok({ ok: true });
    }
    return err(404, "no such call");
  }

  /**
   * A site request's pane (SpokPay's admin request page): `GET site-request/{ref}` reads it now (and marks what the
   * store wrote seen); `POST site-request/{ref}/reply { text, images?: [{ name, type, data: base64 }], key? }` answers
   * the store as SpokPay; `POST site-request/{ref}/status { to }` moves it. Each answers `{ ok, pane }` (srpane.ts
   * PaneView plus the store's icon and the admin page's link); a refusal is `{ error, code }`.
   */
  private async srPane(m: string, ref: string, act: string, b: Record<string, unknown>): Promise<Reply> {
    const board = this.extra.board;
    if (!board) return err(404, "SpokPay isn't in this engine");
    try {
      if (m === "POST" && act === "reply") {
        const images = (Array.isArray(b.images) ? b.images : []).map((x) => {
          const im = obj(x);
          return { name: str(im.name) ?? "image.png", type: str(im.type) ?? "image/png", data: new Uint8Array(Buffer.from(str(im.data) ?? "", "base64")) };
        });
        await board.reply(ref, str(b.text) ?? "", images, str(b.key));
      } else if (m === "POST" && act === "status") {
        await board.move(ref, str(b.to) ?? "");
      } else if (m === "POST" && act === "ai") {
        return await this.srAi(ref, b);
      } else if (m === "POST" && act === "to-project") {
        return await this.srToProject(ref, b);
      } else if (m === "GET" && act === "ai") {
        // the request's AI turns alone (no SpokPay read): the pane asks again while the AI works
        const r = normalizeRef(ref);
        if (!r) return err(400, "Not a site request ref (SR-…)");
        const v = { ref: r, storeSlug: board.slugOf(r) };
        const chat = this.srAiChat(v);
        return ok({ ok: true, ai: aiJson(await this.srAiItems(r, chat), this.extra.aiMedia ?? null), aiChat: chat });
      } else if (!(m === "GET" && act === "")) return err(404, "no such call");
      return ok({ ok: true, pane: await this.paneJson(await board.pane(ref, (u) => `/v1/persons/img/url?u=${encodeURIComponent(u)}`)) });
    } catch (e) {
      const x = spError(e);
      const status = typeof (e as { status?: unknown }).status === "number" ? (e as { status: number }).status : 502;
      return { status: status >= 400 ? status : 502, body: { error: x.message, code: x.code } };
    }
  }

  /**
   * The person a site request's composer writes "To" and whose Person AI hears its notes: the one Hub opened it for,
   * else the one remembered as that SpokPay store (spokpay-links.json, the person's or their Persons store's).
   */
  private srPerson(ref: string, slug: string | null): { p: Person; section: SectionId } | null {
    const board = this.extra.board;
    const d = this.s.data;
    if (!board || !d) return null;
    const links = board.links();
    const byId = (id: string | null | undefined): Person | undefined => (id ? this.s.person(id) ?? undefined : undefined);
    const p =
      byId(board.openedBy(ref)) ??
      (slug
        ? d.people.find((x) => links.people[x.id] === slug) ?? d.people.find((x) => d.stores.some((st) => links.stores[st.id] === slug && (st.ownerId === x.id || x.storeIds.includes(st.id))))
        : undefined);
    if (!p) return null;
    const secs = personSections(p);
    return { p, section: secs.includes("spokpay") ? "spokpay" : secs[0] ?? "spokpay" };
  }

  /** The Person AI chat of a request: its person's (that section's), else the store's own ("<Store> · SpokPay"). */
  private srAiChat(v: { ref: string; storeSlug: string | null }): string | null {
    const ai = this.extra.ai;
    if (!ai) return null;
    const who = this.srPerson(v.ref, v.storeSlug);
    return who ? ai.chatOf?.(who.p, who.section) ?? null : ai.chatOfKey?.(srAiKey(v)) ?? null;
  }

  /** A request's turns with the Person AI (none when it isn't there or its chat can't be read now). */
  private async srAiItems(ref: string, chat: string | null): Promise<{ id: string; role: string; text: string; at: string }[]> {
    return (await this.extra.ai?.srItems?.(ref, chat).catch(() => [])) ?? [];
  }

  /**
   * `POST site-request/{ref}/ai { text, paths?, forward? }`: the composer's "To: AI" note, to the Person AI as person chats send
   * theirs, with the request (ref, subject, status, brief, the newest messages) as hidden context: the chat of the
   * person linked to its store, else the store's own. Remembered as the request's (ai.ts sr-ai.json), so the note and
   * the answer to it show in the pane, at the point it was sent. Answers `{ ok, chat, ai }` (`ai`: the request's turns).
   */
  private async srAi(ref: string, b: Record<string, unknown>): Promise<Reply> {
    const board = this.extra.board;
    const ai = this.extra.ai;
    if (!board) return err(404, "SpokPay isn't in this engine");
    if (!ai) return err(503, "Person AI isn't available");
    const attached = (Array.isArray(b.paths) ? b.paths : []).filter((x): x is string => typeof x === "string" && x.startsWith("/")).slice(0, 10);
    let text = str(b.text) ?? "";
    if (attached.length) text = `${text.trim()}\n\nFiles attached to this note (on this PC): ${attached.join(", ")}`.trim();
    if (!text.trim() && !str(b.forward)) return err(400, "empty");
    const r = normalizeRef(ref);
    if (!r) return err(400, "Not a site request ref (SR-…)");
    const c = await board.aiContext(r, siteRequestPageUrl(r));
    // Forward to AI (a message's menu): the message quoted as person chats quote theirs, the question after it
    const fwdId = str(b.forward);
    if (fwdId) {
      const m = board.message(r, fwdId);
      if (!m) return err(404, "That message isn't in this request any more");
      const from = m.side === "spokpay" ? `SpokPay (${m.authorName || "SpokPay"})` : `${m.authorName || c.store} (${c.store})`;
      text = forwardedNote({ message: { content: m.text, timestamp: new Date(m.createdAt).toISOString(), attachments: m.attachments.filter((a) => a.url).map((a) => ({ name: a.name || "file", url: a.url!, ...(a.contentType ? { type: a.contentType } : {}) })) }, from, question: text });
    }
    const who = this.srPerson(c.ref, c.storeSlug);
    if (who && this.s.data) {
      const { chat, choices } = this.chatConn(who.p, who.section);
      const msgs = this.timeline(choices).map((x) => x.m);
      const chatId = String(await ai.ask(who.p, who.section, text, msgs, chat?.conn.kind ?? null, this.s.data, undefined, c.context));
      ai.noteSr?.(c.ref, chatId, text);
      return ok({ ok: true, chat: chatId, ai: aiJson(await this.srAiItems(c.ref, chatId), this.extra.aiMedia ?? null) });
    }
    if (!ai.askAbout) return err(503, "Person AI can't take notes about a store here");
    const chatId = String(await ai.askAbout(srAiKey(c), `${c.store} · SpokPay`, text, c.context));
    ai.noteSr?.(c.ref, chatId, text);
    return ok({ ok: true, chat: chatId, ai: aiJson(await this.srAiItems(c.ref, chatId), this.extra.aiMedia ?? null) });
  }

  private async paneJson(v: PaneView): Promise<Json> {
    const icon = v.storeSlug ? this.extra.board?.view().icons[v.storeSlug] ?? null : null;
    const who = this.srPerson(v.ref, v.storeSlug);
    const pic = who ? this.picture(who.p) : null;
    const aiChat = this.srAiChat(v);
    // the request's notes to the AI and its answers, drawn in the timeline at the point each was sent
    const ai = aiJson(await this.srAiItems(v.ref, aiChat), this.extra.aiMedia ?? null);
    return json({
      ...v,
      // "To <avatar> <name>": the linked person as their chat shows them, else the owner with the store's icon
      person: who ? { id: who.p.id, section: who.section, name: personLabel(who.p), initials: initials(personLabel(who.p)), color: colorOf(who.p.id), avatarPath: pic, avatar: pic ? this.pictureRef(who.p) : null } : null,
      aiChat,
      ai,
      factRows: factRows(v.brief.facts),
      confirms: { completed: finishWords("completed", v.store), closed: finishWords("closed", v.store) },
      initials: initialsOf(v.store),
      iconPath: icon ? this.avatars.file(icon) : null,
      icon: icon ? `/v1/persons/img/url?u=${encodeURIComponent(icon)}` : null,
      url: siteRequestPageUrl(v.ref),
    });
  }

  private isSettledNow(p: Person, sec: SectionId): boolean {
    const mark = p.settled?.[sec];
    if (!mark) return false;
    const last = this.s.rowInfo(p, sec).lastAt;
    return !(last && Date.parse(last) > Date.parse(mark));
  }

  private async state(c: Call): Promise<Reply> {
    const ms = Math.min(25_000, Number(q(c, "wait") ?? "25000") || 25_000);
    const tag = q(c, "tag");
    if (tag !== null) return ok(await this.stateSince(tag, ms));
    const rev = Number(q(c, "rev") ?? "0");
    if (!rev) {
      // a first read: with the tag the phone's long-poll goes on from
      const cur = this.shownNow(true);
      return ok({ ...(cur.json as Record<string, Json>), rev: cur.rev, tag: cur.tag });
    }
    if (rev === this.s.rev) await this.s.waitChange(rev, ms);
    return ok(this.stateJson());
  }

  /** The state as last built, its `tag` (a hash of all of it but `rev`) and the `rev` it was built at. */
  private shown: { rev: number; tag: string; json: Json } | null = null;
  /** How many times the built state's content changed (GET revs). */
  private shownChanges = 0;

  /** The state now, built again only when `rev` moved (`fresh`: anyway) and kept with its tag. */
  private shownNow(fresh = false): { rev: number; tag: string; json: Json } {
    const was = this.shown;
    if (was && was.rev === this.s.rev && !fresh) return was;
    const rev = this.s.rev;
    const json = this.stateJson() as Record<string, Json>;
    const { rev: _, ...rest } = json;
    const tag = createHash("sha1").update(JSON.stringify(rest)).digest("base64url").slice(0, 16);
    if (tag !== was?.tag) this.shownChanges++;
    this.shown = { rev, tag, json: tag === was?.tag ? was.json : json };
    return this.shown;
  }

  /**
   * The phone's long-poll (`?tag=T`): the whole state with its `tag` once it differs from `T`, else, after `ms`, only
   * `{rev, tag, same: true}`. `rev` moves on things no list shows (a presence or a typing nobody here is shown with, a
   * chat page read again, a picture checked): only a change of what the state says is sent, so a phone on mobile data
   * doesn't download every person again every couple of seconds.
   */
  private async stateSince(tag: string, ms: number): Promise<Json> {
    const end = Date.now() + ms;
    for (let fresh = false; ; ) {
      const cur = this.shownNow(fresh);
      if (cur.tag !== tag) return { ...(cur.json as Record<string, Json>), rev: cur.rev, tag: cur.tag };
      const left = end - Date.now();
      // (at the end, built once more whatever `rev` says: a change that didn't move it still reaches the phone)
      if (left <= 0) {
        if (fresh) return { rev: cur.rev, tag: cur.tag, same: true };
        fresh = true;
        continue;
      }
      await this.s.waitChange(this.s.rev, left);
      // (what moves together comes as one: the state isn't built again for each of a burst's changes)
      await new Promise((r) => setTimeout(r, Math.max(0, Math.min(SETTLE_MS, end - Date.now()))));
    }
  }

  // ---------- chat ----------

  /** The chat the composer uses: `account` (a chat key, or a connection id) if it's one of the person's, else the default. */
  private chatConn(p: Person, section: SectionId | null, account?: string | null): { chat: ChatRef<ConnView> | undefined; choices: ChatRef<ConnView>[] } {
    const { choices, current } = this.s.chatChoices(p, section);
    return { chat: pickChat(choices, this.accountNow(account)) ?? current, choices };
  }

  /** A chat's key (or a connection id) as it's called now: one merged into another still means it. */
  private accountNow(account: string | null | undefined): string | null {
    if (!account) return null;
    const i = account.indexOf(":");
    return i < 0 ? this.s.idNow(account) : this.s.idNow(account.slice(0, i)) + account.slice(i);
  }

  /** Every message of the chats given (oldest first), each with the chat it is in: their page's one timeline is that of
   *  the chats it shows (`shownChats`: one account per service). */
  private timeline(choices: ChatRef<ConnView>[]): { m: Message; chat: ChatRef<ConnView> }[] {
    const out: { m: Message; chat: ChatRef<ConnView> }[] = [];
    for (const ch of choices) {
      const cur = this.s.view(ch.conn.id) ?? ch.conn;
      for (const m of cur.convos[ch.peer]?.messages ?? []) out.push({ m, chat: { conn: cur, peer: ch.peer } });
    }
    return out.sort((a, b) => Date.parse(a.m.timestamp) - Date.parse(b.m.timestamp) || (a.m.timestamp < b.m.timestamp ? -1 : a.m.timestamp > b.m.timestamp ? 1 : 0));
  }

  /** A message of the person's chats by id, with its chat (menus, Forward to AI, site requests). */
  private findMessage(choices: ChatRef<ConnView>[], id: string | undefined): { m: Message; chat: ChatRef<ConnView> } | undefined {
    return id ? this.timeline(choices).find((x) => x.m.id === id) : undefined;
  }

  /** The chats' channel as the timeline marks it: kind, and a label when the person has more than one chat. */
  private channelJson(ch: ChatRef<ConnView>, choices: ChatRef<ConnView>[]): Json {
    return { key: chatKey(ch), kind: ch.conn.kind, label: this.chatLabel(ch, choices) };
  }

  /** "WhatsApp", or "WhatsApp · +55 11 9…" when they have two chats of that kind (a linked person's other number). */
  private chatLabel(ch: ChatRef<ConnView>, choices: ChatRef<ConnView>[]): string {
    const same = choices.filter((c) => c.conn.kind === ch.conn.kind);
    if (same.length < 2) return KIND_LABEL[ch.conn.kind];
    const twoConns = new Set(same.map((c) => c.conn.id)).size > 1;
    const who = ch.conn.kind === "whatsapp" ? `+${ch.peer}` : ch.conn.kind === "discord" ? ch.peer.slice(-4).padStart(5, "…") : ch.peer;
    // two accounts of Hub's with the same person: which one, always
    if (ch.conn.kind === "discord" && twoConns) return this.s.accountName(ch.conn.id);
    return `${KIND_LABEL[ch.conn.kind]} · ${twoConns && new Set(same.map((c) => c.peer)).size < 2 ? (ch.conn.state.me?.globalName || ch.conn.state.me?.username || ch.conn.section) : who}`;
  }

  private msgJson(m: Message, ch: ChatRef<ConnView>, mine: Map<string, Message>, choices: ChatRef<ConnView>[]): Json {
    const conn = ch.conn;
    // Discord's stickers: drawn as stickers (old copies kept them as a picture file or "[Sticker: name]")
    const st = conn.kind === "discord" ? stickersOf(m) : { stickers: [], attachments: m.attachments ?? [], content: m.content };
    const stickers = st.stickers.map((said) => {
      // old copies' "[Sticker: name]" have no id: Discord's standard sticker of that name (stickerpacks.ts), else a chip
      const std = said.id ? null : standardSticker(this.s.dir, said.name);
      const x = std ? { ...said, ...std } : said;
      // Lottie ones are drawn here from their animation (stickers.ts)
      if (x.format === 3) return { name: x.name, url: x.id ? lottieStickerRoute(x.id, x.name) : "" };
      const u = stickerUrl(x);
      const name = `${x.name}.${x.format === 4 ? "gif" : "png"}`;
      return { name: x.name, url: u ? `/v1/persons/file?account=${encodeURIComponent(conn.id)}&url=${encodeURIComponent(u)}&name=${encodeURIComponent(name)}` : "" };
    });
    const files: Record<string, Json>[] = st.attachments.map((a, i) => {
      const kind = attachmentKind(a, m.voice);
      const key = audioKey(conn.id, m.id, i);
      const meta = kind === "audio" ? this.extra.audio?.meta(key) : undefined;
      return {
        name: a.name,
        url: `/v1/persons/file?account=${encodeURIComponent(conn.id)}&url=${encodeURIComponent(a.url)}&name=${encodeURIComponent(a.name)}`,
        raw: a.url,
        type: a.type ?? null,
        size: a.size ?? null,
        width: a.width ?? null,
        height: a.height ?? null,
        kind,
        image: kind === "image",
        video: kind === "video",
        // a GIF picture: drawn animated
        ...(kind === "image" && (a.type === "image/gif" || /\.gif$/i.test(a.name)) ? { gif: true } : {}),
        // a video's first frame (GET poster), drawn as its tile with ▶ and its length
        ...(kind === "video" ? { poster: `/v1/persons/poster?account=${encodeURIComponent(conn.id)}&url=${encodeURIComponent(a.url)}&name=${encodeURIComponent(a.name)}` } : {}),
        duration: a.duration ?? meta?.duration ?? null,
        // audio: the bubble's bars (the platform's waveform, else measured once played), played, its transcript
        ...(kind === "audio" ? { audio: key, bars: waveBars(a.waveform) ?? meta?.bars ?? null, played: !!meta?.played || m.fromMe, transcript: meta?.transcript ?? null, transcribing: !!this.extra.audio?.isTranscribing(key) || this.extra.voice?.current === key, transcriptFailed: meta?.transcript === undefined && !!meta?.failed } : {}),
      };
    });
    const r = m.reply;
    const quoted = r ? mine.get(r.id) : undefined;
    // embeds as the service sent them, else the preview Hub made of the link; direct pictures, GIFs and videos are
    // drawn and opened as attachments are, the rest as cards
    const link = this.extra.previews ? previewLink(m, conn.kind) : null;
    const made = link ? this.extra.previews?.known(link) : undefined;
    const embeds = m.embeds ?? (made ? [made] : []);
    const src = (x: EmbedMedia): string => (x.data ? `/v1/persons/img/msg?account=${encodeURIComponent(conn.id)}&peer=${encodeURIComponent(ch.peer)}&id=${encodeURIComponent(m.id)}` : `/v1/persons/img/embed?u=${encodeURIComponent(x.proxy ?? x.url)}`);
    const cards: Json[] = [];
    let direct = 0;
    for (const e of embeds) {
      const f = embedFile(e);
      if (!f) {
        cards.push(json(embedCard(e, src, (t) => plainText({ content: t, ...(m.mentions ? { mentions: m.mentions } : {}) }))));
        continue;
      }
      direct++;
      files.push({
        name: f.name,
        url: `/v1/persons/embed-file?u=${encodeURIComponent(f.src)}${f.video ? "&video=1" : ""}${f.gif ? "&gif=1" : ""}`,
        raw: f.src,
        type: null,
        size: null,
        width: f.width,
        height: f.height,
        kind: f.video ? "video" : "image",
        image: !f.video,
        video: f.video,
        ...(f.video ? { poster: f.poster ? `/v1/persons/img/embed?u=${encodeURIComponent(f.poster)}` : "" } : {}),
        duration: null,
        embed: true,
        gif: f.gif,
      });
    }
    // the phone (PersonsChat.java) draws stickers as pictures (Lottie ones drawn here too), and one with none as its name
    for (const x of stickers) if (x.url) files.push({ name: x.name, url: x.url, raw: x.url, type: null, size: null, width: 160, height: 160, kind: "image", image: true, video: false, duration: null, sticker: true });
    const lottieOnly = !st.content.trim() && stickers.length > 0 && stickers.every((x) => !x.url);
    const shown = richText(lottieOnly ? stickerText({ content: "", stickers: st.stickers }) : st.content, m.mentions);
    return {
      id: m.id,
      fromMe: m.fromMe,
      // names, not tokens (custom emoji stay: the bubble draws them); `marks`: where the mentions are in it
      text: conn.kind === "discord" || m.mentions ? shown.text : st.content,
      marks: conn.kind === "discord" || m.mentions ? json(shown.marks) : [],
      // Discord's markdown as drawn (model/discordmd.ts); none when it has none
      ...(conn.kind === "discord" ? mdJson(shown.text, shown.marks) : {}),
      // nothing but the link of the picture or GIF under it
      // (a GIF's link, as Discord: also while its preview is being made, so it doesn't show for a moment first)
      hideText: /^https?:\/\/\S+$/.test(m.content.trim()) && ((direct === 1 && embeds.length === 1) || (!!link && made === undefined && gifLink(m.content.trim()))),
      cards,
      // a link without a preview yet: one is made once the message is on screen (POST …/previews)
      preview: !!link && made === undefined,
      at: m.timestamp,
      edited: !!m.edited,
      subject: m.subject ?? null,
      threadId: m.threadId ?? null,
      status: m.status ?? null,
      voice: !!m.voice,
      embed: !!m.embed,
      forwarded: !!m.forwarded,
      reply: r ? { id: r.id, text: quoted ? messageText(quoted) || stickerText(quoted) : r.sticker && !r.content ? `Sticker: ${r.sticker}` : r.content !== undefined ? plainText(r) : (r.attachments ? "📎 Attachment" : r.deleted ? "Deleted message" : ""), fromMe: quoted?.fromMe ?? !!r.fromMe } : null,
      files,
      stickers,
      ...(lottieOnly ? { stickerText: true } : {}),
      channel: this.channelJson(ch, choices),
      // the message menu's Delete: "everyone", "me" (WhatsApp's Delete for me) or null (model/deleteMsg.ts)
      del: deleteMode({ kind: conn.kind, fromMe: m.fromMe, at: m.timestamp, connected: conn.connected }),
      ai: false,
    };
  }

  /** Chats whose oldest page was reached (`before` stops asking them). */
  private exhausted = new Set<string>();
  /** Chats whose newest page was read this run (on first open). */
  private historyRead = new Set<string>();

  /** Chats whose old name-only stickers were read again this run (once each). */
  private stickersReread = new Set<string>();

  /**
   * Discord messages kept before stickers had their own field say only "[Sticker: Wave]". When a chat with such a one
   * opens: its page around the newest of them is read again, once per run (one request, the same as scrolling up), so
   * those messages are kept with their stickers' ids; meanwhile, and for any farther back, Discord's standard sticker
   * of that name is drawn (its list loaded first, from disk after the first time).
   */
  private async oldStickers(choices: ChatRef<ConnView>[]): Promise<void> {
    const stale = this.timeline(choices).filter((x) => x.chat.conn.kind === "discord" && hasNameOnlySticker(x.m));
    if (!stale.length) return;
    for (const ch of choices) {
      const k = chatKey(ch);
      const last = stale.filter((x) => chatKey(x.chat) === k).at(-1);
      const cur = this.s.view(ch.conn.id) ?? ch.conn;
      if (!last || !cur.connected || this.stickersReread.has(k) || !/^\d{5,25}$/.test(last.m.id)) continue;
      this.stickersReread.add(k);
      // not awaited: the chat reloads when the page changes it
      void this.s.loadHistory(ch.conn.id, ch.peer, (BigInt(last.m.id) + 1n).toString()).catch(() => 0);
    }
    await loadStickerPacks(this.s.dir, { offline: this.s.offline });
  }

  private async chat(personId: string, c: Call): Promise<Reply> {
    const p = this.s.person(decodeURIComponent(personId));
    if (!p) return err(404, "no such person");
    const section = sectionOf(q(c, "section"));
    const { chat: picked, choices } = this.chatConn(p, section, q(c, "account"));
    const conn = picked?.conn;
    const pic = this.pictureRef(p);
    const row = this.s.rowInfo(p, section);
    const personJson = { id: p.id, name: personLabel(p), initials: initials(personLabel(p)), color: colorOf(p.id), avatar: pic, avatarPath: this.picture(p), presence: row.presence ?? null };
    const ai = this.extra.ai ? await this.extra.ai.items(p, section ?? conn?.section ?? "stores").catch(() => []) : [];
    // the composer's AI switch and Forward to AI; the message menu's Open Site Request, the proposals' cards
    // site requests show only in the SpokPay section's chats (not Stores, Neobux, Personal or All people)
    const sites = siteRequestSection(section) ? this.extra.sites : undefined;
    const extras = {
      aiOn: !!this.extra.ai,
      aiChat: this.extra.ai?.chatOf?.(p, section ?? conn?.section ?? "stores") ?? null,
      siteRequests: !!sites && !!this.s.data && sites.offered(p, this.s.data, section),
      proposals: sites ? sites.proposals(p.id).map(proposalJson) : [],
      proposing: sites ? json(sites.proposing(p.id).map((x) => ({ ...x, at: new Date(x.at).toISOString() }))) : [],
      linked: (p.links ?? []).map((l) => ({ id: l.person.id, name: personLabel(l.person) })),
    };
    if (!picked || !conn) return ok({ person: { ...personJson, status: null }, account: null, accounts: [], shown: [], noDiscord: this.noDiscord(p, section), peer: null, typing: null, more: false, unreadFrom: null, messages: [], outgoing: [], ai: aiJson(ai, this.extra.aiMedia ?? null), ...extras });
    // the timeline: one account per service, the picked one for its service (two of Hub's Discord accounts with them are
    // two conversations: the one chosen in the header shows, never both mixed)
    const shown = shownChats(choices, picked);
    const before = q(c, "before");
    if (before) {
      // an older page of the timeline: each chat that may still have messages before that one loads its page
      const at = this.timeline(shown).find((x) => x.m.id === before)?.m.timestamp ?? "";
      await Promise.all(shown.map(async (ch) => {
        const cur = this.s.view(ch.conn.id) ?? ch.conn;
        const first = cur.convos[ch.peer]?.messages[0];
        const k = chatKey(ch);
        if (!first || this.exhausted.has(k) || (at && Date.parse(first.timestamp) < Date.parse(at))) return;
        const n = await this.s.loadHistory(ch.conn.id, ch.peer, first.id).catch(() => 0);
        if (!n) this.exhausted.add(k);
      }));
      const older = this.timeline(shown).filter((x) => at && Date.parse(x.m.timestamp) < Date.parse(at));
      const byId = new Map(older.map((x) => [x.m.id, x.m]));
      return ok({ messages: older.map((x) => this.msgJson(x.m, x.chat, byId, choices)), more: older.length > 0 });
    }
    // each chat's newest page, read once per run when it first opens (connected): its past shows even when a few live
    // messages came in first; never again on the reloads every change brings (that looped while a chat stayed empty)
    await Promise.all(shown.map(async (ch) => {
      const cur = this.s.view(ch.conn.id) ?? ch.conn;
      const k = chatKey(ch);
      if (!cur.connected || this.historyRead.has(k)) return;
      this.historyRead.add(k);
      await this.s.loadHistory(ch.conn.id, ch.peer).catch(() => {
        this.historyRead.delete(k);
        return 0;
      });
    }));
    await this.oldStickers(shown);
    this.s.watch(conn.id, picked.peer);
    const cur = this.s.view(conn.id) ?? conn;
    const all = this.timeline(shown);
    const byId = new Map(all.map((x) => [x.m.id, x.m]));
    const isUnread = (x: { m: Message; chat: ChatRef<ConnView> }): boolean => {
      if (x.m.fromMe) return false;
      const seen = seenOf(p, x.chat.conn.id, x.chat.peer);
      return seen ? Date.parse(x.m.timestamp) > Date.parse(seen) : x.m.unread === true;
    };
    // the first unread message over the chats shown
    const firstUnread = all.find(isUnread);
    // each chat's unread messages: the picker says them for the accounts not shown
    const unreadOf = (ch: ChatRef<ConnView>): number => this.timeline([ch]).filter(isUnread).length;
    const typingOf = (ch: ChatRef<ConnView>) => {
      const t = (this.s.view(ch.conn.id) ?? ch.conn).typing[ch.peer];
      return t && t.until > Date.now() ? t.kind : undefined;
    };
    const typing = typingOf(picked) ?? shown.map(typingOf).find(Boolean);
    const status = headerStatus(conn.kind, this.s.presenceOf(picked.peer), cur.lastSeen[picked.peer], typing);
    const outgoing = shown.flatMap((ch) => ((this.s.view(ch.conn.id) ?? ch.conn).outgoing[ch.peer] ?? []).map((o) => {
      const rich = ch.conn.kind === "discord" ? richText(o.text, this.mentionables(p, ch).map((x) => ({ kind: "user" as const, id: x.id, name: x.name }))) : null;
      return { key: o.key, text: rich ? rich.text : o.text, ...(rich ? mdJson(rich.text, rich.marks) : {}), status: o.status, error: o.error ?? null, unsure: !!o.unsure, at: o.at, subject: o.subject ?? null, files: (o.files ?? []).map((f) => ({ name: f.name, type: f.type, size: f.data.length })), channel: this.channelJson(ch, choices) };
    }));
    return ok({
      person: { ...personJson, status: status ? { text: status.text, tone: TONE[status.tone] ?? "muted" } : null },
      // `id` is the chat's key ("<connection>:<who>"): what `account` takes back; `conn` the connection
      account: { id: chatKey(picked), conn: conn.id, kind: conn.kind, section: conn.section, label: this.connLabel(cur), to: this.chatLabel(picked, choices), connected: cur.connected, error: cur.state.error ?? null },
      // every chat of theirs (the header's picker), each with its unread messages
      accounts: choices.map((x) => ({ id: chatKey(x), conn: x.conn.id, kind: x.conn.kind, label: this.connLabel(x.conn), to: this.chatLabel(x, choices), connected: x.conn.connected, unread: unreadOf(x) })),
      // the chats the timeline is made of (their keys): it changes when another account of a service is picked
      shown: shown.map(chatKey),
      peer: picked.peer,
      // Discord: who the composer's @ offers (`send` turns "@Name" into the mention)
      mentionables: json(this.mentionables(p, picked)),
      // Discord: "none" while they haven't written here (the header's Add friend, which opens their profile in Discord)
      relation: conn.kind === "discord" && !(cur.convos[picked.peer]?.messages ?? []).some((m) => !m.fromMe) ? "none" : null,
      // who a message goes from: always said for Discord, whose accounts are chosen per section
      from: conn.kind === "discord" ? this.s.accountName(conn.id) : null,
      typing: typing ?? null,
      more: all.length > 0,
      unreadFrom: firstUnread?.m.id ?? null,
      // their unread messages in the timeline shown (what `read` clears; another account's stay unread)
      unread: all.filter(isUnread).length,
      messages: all.map((x) => this.msgJson(x.m, x.chat, byId, choices)),
      outgoing: json(outgoing),
      ai: aiJson(ai, this.extra.aiMedia ?? null),
      ...extras,
    });
  }

  /** No chat because their Discord username's id isn't known (in a section with a Discord): the username, and who else
   *  in Persons already is that account. */
  private noDiscord(p: Person, section: SectionId | null): Json {
    const sections = [...(section ? [section] : []), ...personSections(p)];
    if (!awaitsDiscord(p) || !this.s.metas.some((m) => m.kind === "discord" && sections.some((x) => serves(m, x)))) return null;
    const username = cleanUsername(p.discordUsername!);
    const owner = this.s.discordOwner("", username, p.id);
    // asked again (at most every 10 minutes): someone who became a friend or wrote meanwhile links by themselves
    if (!owner) this.s.lookForDiscord(p.id);
    const accounts = this.s.metas.filter((m) => m.kind === "discord" && sections.some((x) => serves(m, x)))
      // "Ana · @ana" (an account with no name of its own: none, "this section's Discord" is said instead)
      .map((m) => this.s.accountName(m.id).replace(/^Discord · /, ""))
      .filter((x) => x && x !== "Discord");
    return { username, owner: owner && allPeers(owner, "discord").length ? personLabel(owner) : null, ...(accounts.length ? { accounts: [...new Set(accounts)] } : {}) };
  }

  private connLabel(v: ConnView): string {
    // "SpokPay chat": where the store reads it, whatever the key's state
    if (v.kind === "discord" || v.kind === "spokpay") return this.s.accountName(v.id);
    const who = v.state.me?.globalName || v.state.me?.username || "";
    return who ? `${KIND_LABEL[v.kind]} · ${who}` : KIND_LABEL[v.kind];
  }

  private resolve(personId: string, b: Record<string, unknown>): { p: Person; conn: ConnView; peer: string; choices: ChatRef<ConnView>[] } | null {
    const p = this.s.person(decodeURIComponent(personId));
    if (!p) return null;
    const named = this.accountNow(str(b.account));
    const { chat, choices } = this.chatConn(p, sectionOf(str(b.section)), named);
    // the account named, or none: never another one in its place
    if (named && !pickChat(choices, named)) return null;
    return chat ? { p, conn: chat.conn, peer: chat.peer, choices } : null;
  }

  /** Sends the phone may repeat (its outbox): one with a `client_id` runs once; a copy (the answer was lost on 3G/4G, the
   *  app restarted) gets the first one's answer, also while it still runs. One that didn't go (an error, `ok: false`) may
   *  be tried again with the same id. 10 minutes, in memory (once.ts). */
  private readonly sends = new Once<{ status: number; reply: Reply }>();

  private async sendOnce(personId: string, b: Record<string, unknown>): Promise<Reply> {
    const key = sendKey(`persons/${personId}`, b);
    if (key === null) return await this.send(personId, b);
    const r = await this.sends.run(key, async () => {
      const reply = await this.send(personId, b);
      const went = reply.status >= 200 && reply.status < 300 && (reply.body as { ok?: unknown } | null)?.ok !== false;
      return { status: went ? 200 : 500, reply };
    });
    return r.reply;
  }

  private async send(personId: string, b: Record<string, unknown>): Promise<Reply> {
    const r = this.resolve(personId, b);
    if (!r) return err(404, str(b.account) ? "That account isn’t used here any more, so nothing was sent" : "no channel to send through");
    const text = withMentions(str(b.text) ?? "", this.mentionables(r.p, { conn: r.conn, peer: r.peer }));
    const files: OutgoingFile[] = (Array.isArray(b.files) ? b.files : []).map((x) => {
      const f = obj(x);
      // a video (or any large file) comes ahead through /v1/upload: {name, type, upload: id}
      const up = str(f.upload);
      const data = up ? this.uploaded(up) ?? new Uint8Array() : new Uint8Array(Buffer.from(str(f.data) ?? "", "base64"));
      return { name: str(f.name) ?? "file", type: str(f.type) ?? "application/octet-stream", data };
    });
    // never sent without a file the user attached
    const gone = files.find((f) => f.data.length === 0);
    if (gone) return err(400, `${gone.name} is empty or isn't on the PC any more, so nothing was sent: attach it again`);
    if (!text.trim() && !files.length) return err(400, "nothing to send");
    const opts: { files?: OutgoingFile[]; replyTo?: string; subject?: string; peer?: string } = { peer: r.peer };
    if (files.length) opts.files = files;
    const replyTo = str(b.replyTo);
    if (replyTo) opts.replyTo = replyTo;
    const subject = str(b.subject);
    if (subject) opts.subject = subject;
    const res = await this.s.send(r.p.id, r.conn.id, text, opts);
    return ok(json(res));
  }

  /** Seen: every chat the page shows (its one timeline; another account's chats of the same service aren't on it, so
   *  they stay unread, there and on Discord), and the Person AI's answers shown on it. */
  private read(personId: string, b: Record<string, unknown>): Reply {
    const r = this.resolve(personId, b);
    if (r) for (const ch of shownChats(r.choices, r.choices.find((x) => x.conn.id === r.conn.id && x.peer === r.peer))) this.s.markSeen(r.p.id, ch.conn.id, str(b.upTo), ch.peer);
    this.aiSeen(personId, b);
    return ok({ ok: !!r });
  }

  /**
   * `POST chat/{person}/ai-seen { section?, account? }`: the person's page was looked at, so the Person AI's answers on it
   * (the AI chat of that page's section, as `chat` picks it) aren't unread any more. Nothing goes to Discord or Gmail.
   */
  private aiSeen(personId: string, b: Record<string, unknown>): Reply {
    const p = this.s.person(decodeURIComponent(personId));
    const ai = this.extra.ai;
    if (!p || !ai?.seen) return ok({ ok: false });
    const section = sectionOf(str(b.section)) ?? this.chatConn(p, null, str(b.account)).chat?.conn.section ?? "stores";
    const gone = ai.seen([p.id, ...(p.links ?? []).map((l) => l.person.id)], section);
    if (gone) this.s.touch();
    return ok({ ok: true, seen: gone });
  }

  /**
   * `POST chat/{person}/via { section?, account }`: the user chose the chat to send on (the header's SEND ON; `account`
   * a chat key as `chat`'s `accounts[].id`). Kept on the person (data.json): their page opens on it from now on, after
   * switching chats and restarts, on the phone too, while it is one of their chats there.
   */
  private via(personId: string, b: Record<string, unknown>): Reply {
    const p = this.s.person(decodeURIComponent(personId));
    if (!p) return err(404, "no such person");
    const picked = pickChat(this.chatConn(p, sectionOf(str(b.section))).choices, this.accountNow(str(b.account)));
    if (!picked) return ok({ ok: false });
    return ok({ ok: this.s.chooseChat(p.id, chatKey(picked)), account: chatKey(picked) });
  }

  private unread(personId: string, b: Record<string, unknown>): Reply {
    const r = this.resolve(personId, b);
    const hit = r ? this.findMessage(r.choices, str(b.messageId)) : undefined;
    if (r && hit) this.s.markUnread(r.p.id, hit.chat.conn.id, hit.m, hit.chat.peer);
    return ok({ ok: !!hit });
  }

  /** Delete message: on its platform (the chat it's in among the person's), then gone from the chat. */
  private async deleteMsg(personId: string, b: Record<string, unknown>): Promise<Reply> {
    const r = this.resolve(personId, b);
    if (!r) return err(404, "no channel");
    const hit = this.findMessage(r.choices, str(b.messageId));
    if (!hit) return ok({ ok: false, error: "That message isn't in this chat any more" });
    return ok(json(await this.s.deleteMessage(r.p.id, hit.chat.conn.id, hit.m, hit.chat.peer)));
  }

  private typing(personId: string, b: Record<string, unknown>): Reply {
    const r = this.resolve(personId, b);
    if (r) this.s.sendTyping(r.conn.id, r.peer, b.on !== false);
    return ok({ ok: !!r });
  }

  /**
   * Add friend in a Discord chat's header: their profile, for the official Discord app or website, where the user adds
   * them. Hub never sends a friend request. (`error` is what an older phone app says as it opens it.)
   */
  private friend(personId: string, b: Record<string, unknown>): Reply {
    const r = this.resolve(personId, b);
    if (!r) return err(404, "no channel");
    if (r.conn.kind !== "discord") return err(400, "friends are Discord's only");
    return ok({ ok: false, open: `/users/${r.peer}`, error: "Add them on their Discord profile." });
  }

  /** A failed message: retried or dismissed in the chat it was sent on (`key` is the outgoing item's). */
  private retry(personId: string, b: Record<string, unknown>): Reply {
    const r = this.resolve(personId, b);
    const key = str(b.key);
    if (r && key) {
      const ch = r.choices.find((c) => ((this.s.view(c.conn.id) ?? c.conn).outgoing[c.peer] ?? []).some((o) => o.key === key)) ?? { conn: r.conn, peer: r.peer };
      if (b.dismiss === true) this.s.dismiss(ch.conn.id, ch.peer, key);
      else this.s.retry(r.p.id, ch.conn.id, key, ch.peer);
    }
    return ok({ ok: !!r });
  }

  private async ai(personId: string, b: Record<string, unknown>): Promise<Reply> {
    const p = this.s.person(decodeURIComponent(personId));
    if (!p) return err(404, "no such person");
    if (!this.extra.ai) return err(503, "Person AI isn't available");
    const section = sectionOf(str(b.section)) ?? "stores";
    let text = str(b.text) ?? "";
    const { chat, choices } = this.chatConn(p, section, str(b.account));
    const conn = chat?.conn;
    // the conversation over every chat of theirs (one timeline)
    const msgs = this.timeline(choices).map((x) => x.m);
    // Forward to AI: the message quoted in the note (its images and PDFs fetched to this PC for the agent to read)
    const fwdId = str(b.forward);
    const fwdHit = this.findMessage(choices, fwdId);
    const fwd = fwdHit?.m;
    if (fwdId && !fwd) return err(404, "That message isn't in this chat any more");
    // files attached to the note: paths on this PC (the window's attach button)
    const attached = (Array.isArray(b.paths) ? b.paths : []).filter((x): x is string => typeof x === "string" && x.startsWith("/")).slice(0, 10);
    if (fwd && fwdHit) {
      const files: string[] = [];
      for (const f of forwardableFiles(fwd)) {
        const path = await this.s.fetchAttachment(f.url, f.name, fwdHit.chat.conn.id).catch(() => null);
        if (path) files.push(path);
      }
      const me = fwdHit.chat.conn.state.me?.globalName || fwdHit.chat.conn.state.me?.username;
      const said = (fwd.attachments ?? []).map((_, i) => this.extra.audio?.meta(audioKey(fwdHit.chat.conn.id, fwd.id, i))?.transcript).filter((t): t is string => !!t);
      text = forwardedNote({ message: fwd, from: fwd.fromMe ? `Me${me ? ` (${me})` : ""}` : personLabel(p), question: text, files, transcripts: said });
    }
    if (attached.length) text = `${text.trim()}\n\nFiles attached to this note (on this PC): ${attached.join(", ")}`.trim();
    if (!text.trim()) return err(400, "empty");
    // what was said in their voice messages (transcribed in the background, voicequeue.ts): "[voice 0:20] …"
    const connOf = new Map(this.timeline(choices).map((x) => [x.m.id, x.chat.conn.id]));
    const transcriptOf = (m: Message, i: number): string | undefined => {
      const c = connOf.get(m.id);
      return c ? this.extra.audio?.meta(audioKey(c, m.id, i))?.transcript : undefined;
    };
    const aiChat = await this.extra.ai.ask(p, section, text, msgs, conn?.kind ?? null, this.s.data!, transcriptOf);
    return ok({ ok: true, chat: aiChat });
  }

  // ---------- Forward to Projects ----------

  /** The project Forward to Projects used last (fwd-project.json), picked first next time. */
  private lastProject(): string | null {
    try {
      const v = JSON.parse(readFileSync(join(this.s.dir, "fwd-project.json"), "utf8")) as { last?: unknown };
      return typeof v.last === "string" ? v.last : null;
    } catch {
      return null;
    }
  }

  /** `GET projects`: Hub's projects for Forward to Projects' picker, `{ projects, selected }` (projects.ts). */
  private async projects(): Promise<Reply> {
    const ai = this.extra.ai;
    if (!ai?.hubState) return err(503, "Hub's projects aren't reachable from here");
    const list = projectChoices(await ai.hubState(), paths.home());
    return ok(json({ projects: list, selected: defaultProject(list, this.lastProject()) }));
  }

  /** A new chat in the project, the prompt then the message (projectNote); remembered as the project used last. */
  private async startInProject(b: Record<string, unknown>, note: (prompt: string) => string): Promise<Reply> {
    const ai = this.extra.ai;
    if (!ai?.startIn) return err(503, "Hub isn't reachable from here");
    const project = str(b.project);
    const prompt = (str(b.prompt) ?? "").trim();
    if (!project) return err(400, "Pick a project");
    if (!prompt) return err(400, "Write a prompt");
    const chat = await ai.startIn(project, projectChatTitle(prompt) || "Forwarded message", note(prompt));
    try {
      await writeFile(join(this.s.dir, "fwd-project.json"), JSON.stringify({ last: project }));
    } catch {
      // remembering it is a nicety
    }
    return ok({ ok: true, chat });
  }

  /** `POST chat/{person}/to-project { section, account?, messageId, prompt, project }`: a person chat's message. */
  private async toProject(personId: string, b: Record<string, unknown>): Promise<Reply> {
    const p = this.s.person(decodeURIComponent(personId));
    if (!p) return err(404, "no such person");
    const section = sectionOf(str(b.section)) ?? "stores";
    const { choices } = this.chatConn(p, section, str(b.account));
    const hit = this.findMessage(choices, str(b.messageId));
    if (!hit) return err(404, "That message isn't in this chat any more");
    const m = hit.m;
    // its images and PDFs fetched to this PC (the agent reads them there), its voice transcripts, as Forward to AI
    const files: string[] = [];
    for (const f of forwardableFiles(m)) {
      const path = await this.s.fetchAttachment(f.url, f.name, hit.chat.conn.id).catch(() => null);
      if (path) files.push(path);
    }
    const said = (m.attachments ?? []).map((_, i) => this.extra.audio?.meta(audioKey(hit.chat.conn.id, m.id, i))?.transcript).filter((t): t is string => !!t);
    const me = hit.chat.conn.state.me?.globalName || hit.chat.conn.state.me?.username;
    const from = m.fromMe ? `Me${me ? ` (${me})` : ""}, to ${personLabel(p)}` : personLabel(p);
    const where = `${SECTION_LABEL[section] ?? section} · ${KIND_LABEL[hit.chat.conn.kind] ?? hit.chat.conn.kind}`;
    return this.startInProject(b, (prompt) => projectNote({ prompt, message: m, from, section: where, files, transcripts: said }));
  }

  /** `POST site-request/{ref}/to-project { messageId, prompt, project }`: a site request's message. */
  private async srToProject(ref: string, b: Record<string, unknown>): Promise<Reply> {
    const board = this.extra.board;
    if (!board) return err(404, "SpokPay isn't in this engine");
    const r = normalizeRef(ref);
    if (!r) return err(400, "Not a site request ref (SR-…)");
    const m = board.message(r, str(b.messageId) ?? "");
    if (!m) return err(404, "That message isn't in this request any more");
    const store = board.slugOf(r) ?? "";
    const from = m.side === "spokpay" ? `SpokPay (${m.authorName || "SpokPay"})` : `${m.authorName || store || "the store"}${store ? ` (${store})` : ""}`;
    const message = { content: m.text, timestamp: new Date(m.createdAt).toISOString(), attachments: m.attachments.filter((a) => a.url).map((a) => ({ name: a.name || "file", url: a.url!, ...(a.contentType ? { type: a.contentType } : {}) })) };
    return this.startInProject(b, (prompt) => projectNote({ prompt, message, from, section: `SpokPay › site request ${r} (${siteRequestPageUrl(r)})` }));
  }

  // ---------- SpokPay site requests ----------

  /** Open Site Request on a message: SpokPay's agent drafts the proposal (siterequests.ts); the card shows in the chat. */
  private siteRequest(personId: string, b: Record<string, unknown>): Reply {
    const sites = this.extra.sites;
    const r = this.resolve(personId, b);
    if (!sites || !r || !this.s.data) return err(404, "no chat");
    if (!sites.offered(r.p, this.s.data, str(b.section))) return err(409, "Site requests are only offered in SpokPay chats");
    const hit = this.findMessage(r.choices, str(b.messageId));
    if (!hit) return err(404, "That message isn't in this chat any more");
    const m = hit.m;
    const tl = this.timeline(r.choices);
    const msgs = tl.map((x) => x.m);
    const conns = new Map(tl.map((x) => [x.m.id, x.chat.conn.id]));
    const k = hit.chat.conn.kind;
    const handle = k === "discord" ? (r.p.discordUsername ? `@${r.p.discordUsername}` : "") : k === "gmail" ? (hit.chat.peer || r.p.email || "") : `+${hit.chat.peer}`;
    sites.fromMessage({ person: r.p, message: m, recent: msgs.filter((x) => x.timestamp <= m.timestamp).slice(-30), account: hit.chat.conn.id, handle, data: this.s.data, accountOf: (id) => conns.get(id) });
    return ok({ ok: true });
  }

  /** A proposal's card: POST …/open {fields?}, PATCH {fields?, store?}, DELETE (discard). */
  private async proposal(m: string, id: string, act: string, b: Record<string, unknown>): Promise<Reply> {
    const sites = this.extra.sites;
    if (!sites) return err(503, "SpokPay isn't set up here");
    const fields = b.fields && typeof b.fields === "object" ? (b.fields as ProposalFields) : undefined;
    if (m === "POST" && act === "open") {
      const p = await sites.open(id, fields);
      return ok(p ? proposalJson(p) : null);
    }
    if (m === "PATCH") {
      const patch: { fields?: ProposalFields; store?: { slug: string; name: string } | null } = {};
      if (fields) patch.fields = fields;
      if ("store" in b) {
        const st = obj(b.store);
        const slug = (str(st.slug) ?? "").trim().toLowerCase();
        patch.store = slug ? { slug, name: str(st.name) || slug } : null;
      }
      const p = sites.sp.saveProposal(id, patch);
      this.s.touch();
      return ok(proposalJson(p));
    }
    if (m === "DELETE") {
      sites.sp.discardProposal(id);
      this.s.touch();
      return ok({ ok: true });
    }
    return err(405, "POST open, PATCH or DELETE");
  }

  /** A proposal still drafting: POST …/local {personId, section, account} (the message itself), DELETE (dismiss). */
  private async proposing(m: string, messageId: string, act: string, b: Record<string, unknown>): Promise<Reply> {
    const sites = this.extra.sites;
    if (!sites || !this.s.data) return err(503, "SpokPay isn't set up here");
    if (m === "DELETE") {
      sites.dismiss(messageId);
      return ok({ ok: true });
    }
    if (m !== "POST" || act !== "local") return err(405, "POST local or DELETE");
    const r = this.resolve(str(b.personId) ?? "", b);
    if (!r) return err(404, "no chat");
    const msgs = this.timeline(r.choices).map((x) => x.m);
    await sites.local(messageId, { person: r.p, message: msgs.find((x) => x.id === messageId), recent: msgs.slice(-30), data: this.s.data });
    return ok({ ok: true });
  }

  // ---------- voice messages and audio files ----------

  private audioState(): Json {
    const a = this.extra.audio;
    return a ? (a.state() as unknown as Json) : null;
  }

  /**
   * `POST audio/play {key, account, url, name, at?, speed?, duration?}` (the attachment downloaded and decrypted
   * once, then played here), `pause`, `stop`, `seek {key, pos, duration?}`, `speed {speed}`, `played {key}` (the
   * phone plays it itself), `transcribe {key, account, url, name}` → `{ text }`; `GET audio` → the player's state.
   */
  private async audioRoute(m: string, act: string, b: Record<string, unknown>): Promise<Reply> {
    const a = this.extra.audio;
    if (!a) return err(503, "Audio isn't available here");
    if (m === "GET" && !act) return ok(this.audioState());
    if (m !== "POST") return err(405, "GET or POST");
    const key = str(b.key) ?? "";
    const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
    const speedOf = (v: unknown): number | null => { const n = num(v); return n === null ? null : Math.min(2, Math.max(0.5, n)); };
    const fileOf = async (): Promise<string> => {
      const url = str(b.url) ?? "";
      if (!url) throw new Error("no file");
      const f = await this.s.fetchAttachment(url, str(b.name) ?? "audio", str(b.account));
      if (!f) throw new Error("Couldn't download that audio");
      return f;
    };
    if (act === "play") {
      if (!/^[\w-]{1,60}:.{1,200}:\d{1,3}$/.test(key)) return err(400, "bad key");
      if (!a.canPlay()) return err(501, "No audio player on this PC (install ffmpeg, or mpv)");
      const f = await fileOf();
      return ok((await a.play(key, f, num(b.at), speedOf(b.speed), num(b.duration))) as unknown as Json);
    }
    if (act === "pause") return ok(a.pause() as unknown as Json);
    if (act === "stop") return ok(a.stop() as unknown as Json);
    if (act === "seek") return ok(a.seek(key, num(b.pos) ?? 0, num(b.duration)) as unknown as Json);
    if (act === "speed") {
      const sp = speedOf(b.speed) ?? 1;
      const st = a.state();
      // playing: it goes on from where it is at the new speed
      if (st.playing && st.key && str(b.url)) return ok((await a.play(st.key, await fileOf(), null, sp, st.duration)) as unknown as Json);
      return ok(a.setSpeed(sp) as unknown as Json);
    }
    if (act === "played") {
      if (key) a.markPlayed(key);
      return ok({ ok: !!key });
    }
    if (act === "transcribe") {
      if (!a.canTranscribe()) return err(501, "Speech to text isn't set up on this PC");
      const text = await a.transcribe(key, await fileOf());
      return ok({ ok: true, text });
    }
    return err(404, "no such call");
  }

  // ---------- Link with… / Unlink ----------

  /** `POST person/{id}/link {ids}`: they become part of this person (data.json backed up before the first link). */
  private link(personId: string, b: Record<string, unknown>): Reply {
    const id = decodeURIComponent(personId);
    const ids = (Array.isArray(b.ids) ? b.ids : []).filter((x): x is string => typeof x === "string");
    if (!this.s.person(id)) return err(404, "no such person");
    if (!ids.length) return err(400, "pick who to link");
    const linked = this.s.link(id, ids);
    if (!linked.length) return err(400, "nobody to link");
    return ok({ ok: true, linked, person: json(this.s.person(id)) });
  }

  /** `POST person/{id}/unlink {id}`: someone linked into this person back on their own. */
  private unlinkRoute(personId: string, b: Record<string, unknown>): Reply {
    const id = decodeURIComponent(personId);
    const other = str(b.id) ?? "";
    if (!this.s.unlink(id, other)) return err(400, "they aren't linked here");
    return ok({ ok: true, person: json(this.s.person(other)) });
  }

  /** `POST person/{id}/move {to, from?}`: Move to… ("spokpay", "neobux", "personal" or "store:<id>"; `from` the place the menu
   *  was opened in, none = everywhere). Their chats, identities, notes, pictures and AI chat come along; nothing is sent. */
  private moveRoute(personId: string, b: Record<string, unknown>): Reply {
    const id = decodeURIComponent(personId);
    const p = this.s.person(id);
    if (!p) return err(404, "no such person");
    const to = parsePlace(str(b.to) ?? "");
    if (!to) return err(400, "to: spokpay, neobux, personal or store:<id>");
    const from = str(b.from) ? parsePlace(str(b.from)!) : null;
    const left = this.s.move(id, from, to);
    if (!left) return err(400, "nothing to move");
    for (const sec of left) this.extra.ai?.move?.(p, sec, to.section);
    return ok({ ok: true, person: json(this.s.person(id)) });
  }

  // ---------- people ----------

  /** `fresh` false: socials as cached (instant); true: read now where stale (may take a few seconds). */
  private async panel(personId: string, fresh = true): Promise<Reply> {
    const d = this.s.data;
    const p = this.s.person(decodeURIComponent(personId));
    if (!d || !p) return err(404, "no such person");
    const socials = this.extra.socials && p.socials?.length ? await this.extra.socials(p.socials, fresh).catch(() => null) : null;
    const identities = [
      ...(p.discordId ? [{ kind: "discord", value: p.discordId, section: null, label: p.discordUsername ? `@${p.discordUsername}` : p.discordId }] : []),
      ...(p.email ? [{ kind: "gmail", value: p.email, section: null, label: p.email }] : []),
      ...(p.whatsapp ? [{ kind: "whatsapp", value: p.whatsapp, section: null, label: `+${p.whatsapp}` }] : []),
      ...(peerOf(p, "instagram") ? [{ kind: "instagram", value: peerOf(p, "instagram"), section: null, label: /^\d+$/.test(peerOf(p, "instagram")) ? peerOf(p, "instagram") : `@${peerOf(p, "instagram")}` }] : []),
      ...(peerOf(p, "tiktok") ? [{ kind: "tiktok", value: peerOf(p, "tiktok"), section: null, label: `@${peerOf(p, "tiktok")}` }] : []),
      ...(p.identities ?? []).map((i) => ({ kind: i.kind, value: i.value, section: i.section, label: (i.kind === "discord" && i.username) || i.kind === "tiktok" || (i.kind === "instagram" && (i.username || !/^\d+$/.test(i.value))) ? `@${i.username ?? i.value}` : i.kind === "whatsapp" ? `+${i.value}` : i.value })),
    ];
    return ok({
      person: json(p),
      name: personLabel(p),
      initials: initials(personLabel(p)),
      color: colorOf(p.id),
      avatar: this.pictureRef(p),
      avatarPath: this.picture(p, 256) ?? this.picture(p),
      stores: d.stores.filter((s) => p.storeIds.includes(s.id) || s.ownerId === p.id).map((s) => ({ id: s.id, name: s.name, owner: s.ownerId === p.id, color: s.color ?? "#64748b" })),
      lists: d.lists.filter((l) => p.listIds.includes(l.id)).map((l) => ({ id: l.id, name: l.name })),
      spokpayGroup: groupOf(p),
      storeCards: json((this.extra.storeCards?.now(this.s.person(p.id) ?? p, d) ?? ownCards(p)).map(storeCardJson)),
      identities: json(identities),
      linked: json((p.links ?? []).map((l) => ({ id: l.person.id, name: personLabel(l.person), at: l.at, ids: [l.person.discordUsername ? `@${l.person.discordUsername}` : l.person.discordId, l.person.email ? l.person.email : "", l.person.whatsapp ? `+${l.person.whatsapp}` : "", l.person.instagramUsername ? `@${l.person.instagramUsername}` : "", ...(l.person.identities ?? []).map((i) => (i.kind === "whatsapp" ? `+${i.value}` : i.value))].filter(Boolean), aiChats: this.extra.ai?.chatsOf?.(l.person) ?? [] }))),
      socials: socials ?? (p.socials ?? []).map((url) => ({ url, platform: null, handle: null, uploads: [] })),
    });
  }

  /** `GET person/{id}/stores`: the panel's SpokPay store cards, read from SpokPay where the kept answers are old. */
  private async storesRoute(personId: string): Promise<Reply> {
    const d = this.s.data;
    const p = this.s.person(decodeURIComponent(personId));
    if (!d || !p) return err(404, "no such person");
    return ok({ storeCards: json(((await this.extra.storeCards?.read(p, d)) ?? ownCards(p)).map(storeCardJson)) });
  }

  private async patchPerson(personId: string, b: Record<string, unknown>): Promise<Reply> {
    const id = decodeURIComponent(personId);
    const before = this.s.person(id);
    if (!before) return err(404, "no such person");
    // the panel's PARTNERSHIP: a deal (commission, fixed or per video), or null to remove it
    const deal = b.partnership === null ? null : b.partnership === undefined ? undefined : normPartnership(b.partnership);
    if (deal === undefined && b.partnership !== undefined) return err(400, "partnership: a commission (0–100%), a fixed amount every week or month, or a price per video");
    const settle = obj(b.settle);
    const sec = sectionOf(str(settle.section));
    if (sec) this.s.setSettled(id, sec, settle.on !== false);
    // SpokPay's Move to Clients / Move to Leads
    if (b.spokpayGroup !== undefined) {
      if (!isSpokpayGroup(b.spokpayGroup)) return err(400, "spokpayGroup: clients or leads");
      if (!this.s.setGroup(id, b.spokpayGroup)) return err(400, "they aren't in SpokPay");
    }
    if (typeof b.name === "string") this.s.rename(id, b.name);
    let empty = false;
    this.s.updatePerson(id, (p) => {
      let n: Person = { ...p };
      const at = new Date().toISOString();
      let changed = false;
      const set = <K extends "notes" | "email" | "whatsapp" | "tiktok" | "instagramUsername">(k: K, v: string | undefined): void => {
        if (v === undefined) return;
        changed = true;
        if (v) n[k] = v;
        else delete n[k];
      };
      if (typeof b.notes === "string") set("notes", b.notes.trim() ? b.notes : "");
      if (typeof b.email === "string") set("email", isEmail(b.email) ? b.email.trim().toLowerCase() : "");
      if (typeof b.whatsapp === "string") set("whatsapp", normWhatsApp(b.whatsapp));
      // their TikTok @username (or profile link); "" goes back to the one among their socials
      if (typeof b.tiktok === "string") set("tiktok", normTiktok(b.tiktok));
      // their Instagram @username (or profile link); "" goes back to the one among their socials. Another one than the
      // user id Persons has was for is another account: the id goes
      if (typeof b.instagram === "string") {
        const h = normInstagram(b.instagram);
        if (h !== (n.instagramUsername ?? "").toLowerCase() && n.instagram) delete n.instagram;
        set("instagramUsername", h);
      }
      // who they are on Discord: an id sent wins; another username alone is another account, so the old id goes (the new
      // one is looked up below). What was read from the old account goes with it.
      const sentId = typeof b.discordId === "string" && (b.discordId === "" || isDiscordId(b.discordId)) ? b.discordId.trim() : undefined;
      const sentName = typeof b.discordUsername === "string" ? cleanUsername(b.discordUsername) : undefined;
      if (sentId !== undefined || sentName !== undefined) {
        const renamed = !!sentName && !sameUsername(sentName, p.discordUsername);
        const discordId = sentId ?? (renamed ? "" : p.discordId);
        if (discordId !== p.discordId || (renamed && !discordId)) n = dropDiscordProfile(n);
        if (sentName) n.discordUsername = sentName;
        else if (sentName === "" || (p.discordId && discordId !== p.discordId)) delete n.discordUsername;
        n.discordId = discordId;
        changed = true;
      }
      if (Array.isArray(b.storeIds)) {
        n.storeIds = b.storeIds.filter((x): x is string => typeof x === "string" && !!this.s.data?.stores.some((s) => s.id === x));
        changed = true;
      }
      if (Array.isArray(b.listIds)) {
        n.listIds = b.listIds.filter((x): x is string => typeof x === "string" && !!this.s.data?.lists.some((l) => l.id === x));
        changed = true;
      }
      // Edit person's SpokPay store field: these stores only ([] = none); null = found on their own again
      if (Array.isArray(b.spokpayStores) || b.spokpayStores === null) {
        const slugs = Array.isArray(b.spokpayStores) ? storeList(b.spokpayStores) : null;
        if (slugs) n.spokpayStores = slugs;
        else delete n.spokpayStores;
        // their store chat follows the stores: found again from these (Persons' engine), not an older store's
        const chat = (i: { kind: string; section: string }) => i.kind === "spokpay" && i.section === "spokpay";
        if (JSON.stringify(slugs) !== JSON.stringify(p.spokpayStores ?? null) && n.identities?.some(chat)) n.identities = n.identities.filter((i) => !chat(i));
        changed = true;
      }
      if (typeof b.bloxSurvivors === "string") {
        const url = bloxUrl(b.bloxSurvivors);
        if (url) n.bloxSurvivors = url;
        else delete n.bloxSurvivors;
        changed = true;
      }
      if (typeof b.discordServer === "string") {
        const url = discordUrl(b.discordServer);
        if (url) n.discordServer = url;
        else delete n.discordServer;
        changed = true;
      }
      if (deal !== undefined) {
        if (deal) n.partnership = deal;
        else delete n.partnership;
        changed = true;
      }
      if (Array.isArray(b.socials)) {
        // TikTok / Instagram / YouTube profile links, canonical (tiktok.com/@x without https too)
        const urls = normalizeSocials(b.socials);
        if (urls.length) n.socials = urls;
        else delete n.socials;
        changed = true;
      }
      if (!changed) return p;
      if (!validPerson(n)) {
        empty = true;
        return p;
      }
      n.updatedAt = at;
      return n;
    });
    if (empty) return err(400, NOBODY);
    // a WhatsApp number set or changed in Personal (or a person with one joining it): saved in the user's WhatsApp contacts
    this.s.saveWhatsAppContact(before, this.s.person(id));
    // a username saved without its id: found now, so their chat is there (only when it was sent: notes don't wait)
    const p = this.s.person(id);
    if (typeof b.discordUsername === "string" && p && awaitsDiscord(p)) {
      const name = p.discordUsername!;
      const r = await this.s.findDiscordSoon(p);
      if (r.user) this.s.adoptDiscord(id, name, r.user);
      void r.late?.then((u) => u && this.s.adoptDiscord(id, name, u));
    }
    return ok({ ok: true, person: json(this.s.person(id) ?? null) });
  }

  private deletePerson(personId: string): Reply {
    const id = decodeURIComponent(personId);
    const p = this.s.person(id);
    if (!p) return err(404, "no such person");
    this.s.deletePerson(id);
    return ok({ ok: true, person: json(p) });
  }

  private async createPerson(b: Record<string, unknown>): Promise<Reply> {
    const d = this.s.data;
    if (!d) return err(503, "not loaded");
    // Undo of a delete: the person as they were (same id), if nobody took the id meanwhile
    if (b.restore === true && typeof b.id === "string" && !d.people.some((p) => p.id === b.id)) {
      const { restore: _r, ...raw } = b;
      const back = normalizeData({ ...d, people: [raw] }).people[0];
      if (!back) return err(400, "can't restore that");
      this.s.update((x) => ({ ...x, people: [...x.people, back] }));
      return ok({ ok: true, person: json(back) });
    }
    const at = new Date().toISOString();
    const discordId = str(b.discordId)?.trim() ?? "";
    const email = str(b.email)?.trim().toLowerCase() ?? "";
    const wa = normWhatsApp(str(b.whatsapp) ?? "");
    const uname = cleanUsername(str(b.discordUsername) ?? "");
    const taken = (by: Person | undefined): Reply | null => (by ? ok({ ok: false, existing: by.id, error: `${personLabel(by)} already has that` }) : null);
    const sameContact = (): Person | undefined => this.s.data?.people.find((p) => (email && p.email === email) || (wa && p.whatsapp === wa));
    const dup = taken(sameContact() ?? (isDiscordId(discordId) ? this.s.discordOwner(discordId) : undefined));
    if (dup) return dup;
    let p: Person = { id: this.s.newId(), name: (str(b.name) ?? "").trim(), discordId: isDiscordId(discordId) ? discordId : "", storeIds: [], listIds: [], createdAt: at, updatedAt: at };
    if (uname) p.discordUsername = uname;
    if (isEmail(email)) p.email = email;
    if (wa) p.whatsapp = wa;
    if (normTiktok(str(b.tiktok))) p.tiktok = normTiktok(str(b.tiktok));
    if (normInstagram(str(b.instagram))) p.instagramUsername = normInstagram(str(b.instagram));
    if (typeof b.avatar === "string" || b.avatar === null) p.avatar = b.avatar as string | null;
    if (str(b.displayName)) p.displayName = str(b.displayName)!;
    const socials = normalizeSocials(b.socials);
    if (socials.length) p.socials = socials;
    if (Array.isArray(b.spokpayStores)) p.spokpayStores = storeList(b.spokpayStores);
    const blox = typeof b.bloxSurvivors === "string" ? bloxUrl(b.bloxSurvivors) : "";
    if (blox) p.bloxSurvivors = blox;
    const server = typeof b.discordServer === "string" ? discordUrl(b.discordServer) : "";
    if (server) p.discordServer = server;
    for (const sid of Array.isArray(b.storeIds) ? b.storeIds : []) if (typeof sid === "string" && d.stores.some((s) => s.id === sid)) p = joinScope(p, { kind: "store", id: sid }, at);
    for (const lid of Array.isArray(b.listIds) ? b.listIds : []) if (typeof lid === "string" && d.lists.some((l) => l.id === lid)) p = joinScope(p, { kind: "list", id: lid }, at);
    if (!p.name && !p.discordId && !p.discordUsername && !p.email && !p.whatsapp) return err(400, NOBODY);
    // a username alone: their id, from whom the Discords of their sections know (friends, DMs, servers), up to 4 s
    let late: Promise<ChannelUser | null> | null = null;
    if (awaitsDiscord(p)) {
      const r = await this.s.findDiscordSoon(p);
      const u = r.user;
      late = r.late;
      if (u) p = applyDiscordUser(p, u, at);
      const same = this.s.discordOwner(p.discordId, uname);
      // they were waiting for this very id
      if (same && u) this.s.adoptDiscord(same.id, uname, u);
      // (added meanwhile, while this waited)
      const now = taken(sameContact() ?? same);
      if (now) return now;
    }
    const person = p;
    this.s.update((x) => ({ ...x, people: [...x.people, person] }));
    this.s.saveWhatsAppContact(undefined, person);
    if (late && uname) void late.then((u) => u && this.s.adoptDiscord(person.id, uname, u));
    return ok({ ok: true, person: json(this.s.person(person.id) ?? person) });
  }

  private saveStore(id: string | null, b: Record<string, unknown>): Reply {
    const name = (str(b.name) ?? "").trim();
    if (id === null) {
      if (!name) return err(400, "a store needs a name");
      const st: Store = { id: this.s.newId("s"), name, color: str(b.color) ?? COLORS[(this.s.data?.stores.length ?? 0) % COLORS.length]! };
      const owner = str(b.ownerId);
      if (owner && this.s.person(owner)) st.ownerId = owner;
      this.s.update((d) => ({ ...d, stores: [...d.stores, st] }));
      return ok({ ok: true, store: json(st) });
    }
    this.s.update((d) => ({
      ...d,
      stores: d.stores.map((s) => {
        if (s.id !== decodeURIComponent(id)) return s;
        const n: Store = { ...s };
        if (name) n.name = name;
        if (str(b.color)) n.color = str(b.color)!;
        if (typeof b.ownerId === "string") {
          if (b.ownerId && this.s.person(b.ownerId)) n.ownerId = b.ownerId;
          else delete n.ownerId;
        }
        return n;
      }),
    }));
    return ok({ ok: true });
  }

  private deleteStore(id: string): Reply {
    const sid = decodeURIComponent(id);
    this.s.update((d: AppData) => ({ ...d, stores: d.stores.filter((s) => s.id !== sid), people: d.people.map((p) => (p.storeIds.includes(sid) ? { ...p, storeIds: p.storeIds.filter((x) => x !== sid) } : p)) }));
    return ok({ ok: true });
  }

  private async lookup(c: Call): Promise<Reply> {
    const section = sectionOf(q(c, "section"));
    const kind = (q(c, "kind") ?? "discord") as ChannelKind;
    const text = (q(c, "q") ?? "").trim();
    if (!text) return ok({ matches: [] });
    // on the section's own account (Discord: whom it already knows), never another one
    if (!section) return ok({ matches: [], error: "Open a section to look someone up" });
    let conn: ConnView;
    try {
      conn = this.s.connFor(section, kind, str(q(c, "account")) ?? undefined);
    } catch (e) {
      return ok({ matches: [], error: e instanceof Error ? e.message : String(e) });
    }
    const r = await this.s.lookup(conn.id, kind === "whatsapp" ? normWhatsApp(text) || text : text);
    const known = (id: string): string | null => this.s.data?.people.find((p) => (kind === "discord" ? p.discordId === id : kind === "gmail" ? p.email === id : kind === "instagram" ? p.instagram === id || peerOf(p, "instagram") === id.toLowerCase() : kind === "tiktok" ? peerOf(p, "tiktok") === id : p.whatsapp === id))?.id ?? null;
    return ok({
      matches: r.matches.map((u) => ({ id: u.id, username: u.username, name: u.globalName ?? u.username, avatar: u.avatar, avatarUrl: u.avatarUrl, known: known(u.id) })),
      notFound: !!r.notFound,
      notes: json(r.notes ?? []),
    });
  }

  // ---------- connections ----------

  private async addConn(b: Record<string, unknown>): Promise<Reply> {
    const section = sectionOf(str(b.section));
    const kind = str(b.kind) as ChannelKind | undefined;
    if (!section || !kind || !["discord", "gmail", "whatsapp", "instagram", "tiktok"].includes(kind)) return err(400, "section and kind");
    if (kind === "discord") return err(400, "Choose one of the Discord accounts on the MacBook (update Hub on this device)");
    const m = await this.s.addConnection(section, kind);
    return ok({ ok: true, id: m.id });
  }

  /**
   * Hub's accounts and the sections that use them (API.md "Accounts"): `GET accounts?section&kind` lists a kind's, with
   * how each is; `POST accounts/use {section, account, instead?, runtime?}`, `accounts/unuse {section, account}` and
   * `accounts/default {section, account}` change what a section uses, and nothing else; `POST accounts/{id}/picture` is
   * the sign-in page's QR code, `accounts/{id}/show` and `/hide` your own Discord's window on the MacBook, and `GET accounts/{id}/status` how that account's Discord is now.
   */
  private async accounts(m: string, rest: string[], c: Call): Promise<Reply> {
    const b = obj(c.body);
    if (m === "GET" && rest.length === 0) {
      const section = sectionOf(q(c, "section"));
      const kind = q(c, "kind") ?? "discord";
      if (!section || !["discord", "gmail", "whatsapp", "instagram", "tiktok"].includes(kind)) return err(400, "section and kind");
      return ok({ accounts: json(await this.s.accountsFor(section, kind as ChannelKind)) });
    }
    if (m === "GET" && rest[0] && rest[1] === "status") return ok(json(await this.s.discordStatus(decodeURIComponent(rest[0]))));
    if (m !== "POST") return err(405, "GET or POST");
    try {
      if (rest[0] && rest[1] === "picture") return ok({ ok: true, ...(await this.s.signInPicture(decodeURIComponent(rest[0]))) });
      // that account's own Discord window on the MacBook (a captcha; hidden again after the sign-in): yours only
      if (rest[0] && rest[1] === "show") return (await this.s.discordShow(decodeURIComponent(rest[0])), ok({ ok: true }));
      if (rest[0] && rest[1] === "hide") return (await this.s.discordHide(decodeURIComponent(rest[0])), ok({ ok: true }));
      const section = sectionOf(str(b.section));
      const account = str(b.account);
      if (!section || !account) return err(400, "section and account");
      if (rest[0] === "use") await this.s.addUse(section, account, { ...(str(b.instead) ? { instead: str(b.instead)! } : {}), ...(str(b.runtime) ? { runtime: str(b.runtime)! } : {}) });
      else if (rest[0] === "unuse") await this.s.removeUse(section, account);
      else if (rest[0] === "default") await this.s.setDefault(section, account);
      else return err(404, "no such call");
      return ok({ ok: true });
    } catch (e) {
      return ok({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }

  /**
   * `POST contacts {kind, handle, name?, confirm?, section?, store?}`: Add contact, in Personal unless `section` says
   * another (Stores: `store` too); `kind` gmail takes an email. Someone already in Persons under another name
   * than the one typed, or a WhatsApp number named otherwise on WhatsApp, answers `{ ok: false, error, conflict: { confirm:
   * "Rename"|"Add anyway", personId, name } }` and changes nothing; the same call with `confirm: true` goes on. `handle` is a WhatsApp number, a Discord username or
   * an Instagram username, resolved on that platform before anything is saved. `{ ok: true, person, existed }`, or
   * `{ ok: false, error }` with the reason it couldn't be resolved (nothing saved).
   */
  private async addContact(b: Record<string, unknown>): Promise<Reply> {
    const kind = str(b.kind);
    if (!isAddKind(kind)) return err(400, "kind: discord, whatsapp, instagram or gmail");
    // the section it's added to (Personal unless said); Stores takes the store
    const section = sectionOf(str(b.section) ?? "") ?? "personal";
    const place: Place = section === "stores" ? { section, store: str(b.store) ?? "" } : { section };
    try {
      const r = await this.s.addContact(kind, str(b.handle) ?? "", str(b.name) ?? "", b.confirm === true, place);
      return ok({ ok: true, person: json(r.person), existed: r.existed, was: r.was, joined: r.joined, renamed: r.renamed, message: contactMessage(r) });
    } catch (e) {
      // needs the user's confirm: the reason for the form, and what its button says then (sent again with confirm: true)
      if (e instanceof ContactConflict) return ok({ ok: false, error: e.message, conflict: { confirm: e.confirm, personId: e.personId, name: e.current } });
      return ok({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** `POST connections/{id}/session {cookie}`: Instagram's session pasted from a browser; TikTok's: the browser to import
   *  its sign-in from ("" Helium). Checked before it's kept. */
  private async connSession(id: string, b: Record<string, unknown>): Promise<Reply> {
    try {
      const st = await this.s.setSession(decodeURIComponent(id), str(b.cookie) ?? "");
      return ok({ ok: true, status: st.status });
    } catch (e) {
      return ok({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }

  private connConnect(id: string): Reply {
    this.s.connect(decodeURIComponent(id));
    return ok({ ok: true });
  }

  private async connRemove(id: string): Promise<Reply> {
    await this.s.signOut(decodeURIComponent(id));
    return ok({ ok: true });
  }
}

/** The Person AI side (ai.ts): its items for a person+section, and asking it. */
export interface AiPort {
  items(p: Person, section: SectionId): Promise<{ id: string; role: "user" | "assistant"; text: string; at: string }[]>;
  /** `transcriptOf`: a message's voice transcript (attachment index), for the context's "[voice 0:20] …". */
  ask(p: Person, section: SectionId, text: string, conversation: Message[], kind: ChannelKind | null, data: AppData, transcriptOf?: (m: Message, index: number) => string | null | undefined, extra?: string): Promise<string | number>;
  /** A note about something that isn't a person here (a site request of a store nobody is linked to): its own chat. */
  askAbout?(key: string, title: string, text: string, context: string): Promise<string | number>;
  chatOfKey?(key: string): string | null;
  /** The person's AI chat once it exists (known after items or ask). */
  chatOf?(p: Person, section: SectionId): string | null;
  /** Every AI chat known for a person (a linked person's stay reachable from the panel). */
  chatsOf?(p: Person): { section: SectionId; chat: string }[];
  /** Move to…: the person's AI chat of `from` becomes their chat of `to` (when `to` has none yet). */
  move?(p: Person, from: SectionId, to: SectionId): void;
  /** A note went to `chat` from site request `ref`'s pane (its turns show in that pane; ai.ts sr-ai.json). */
  noteSr?(ref: string, chat: string, text: string): void;
  /** A site request's own turns with the Person AI (its notes and their answers; queued ones too), in time order. */
  srItems?(ref: string, current: string | null): Promise<{ id: string; role: "user" | "assistant"; text: string; at: string; streaming?: boolean; queued?: boolean }[]>;
  /** The answers of these people's AI chats in `section` were seen (their unread mark goes). True when any were unseen. */
  seen?(ids: readonly string[], section: SectionId): boolean;
  /** Hub's `/v1/state` body (projects, chats): Forward to Projects' picker. */
  hubState?(): Promise<unknown>;
  /** Forward to Projects: a new chat in project `project` (Hub's id), titled `title`, `text` its first message. */
  startIn?(project: string, title: string, text: string): Promise<string>;
}

export { validPeer };

/** The Person AI chat of a store nobody here is linked to (ai.ts askAbout): one per SpokPay store. */
const srAiKey = (v: { ref: string; storeSlug: string | null }): string => `sr:${v.storeSlug ?? v.ref}`;
