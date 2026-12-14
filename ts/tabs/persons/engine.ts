// Persons tab, engine side: @harbor/persons' service and routes (`v1/persons/…`), data in <data dir>/persons/.
// Also the answer Hub's agents' Discord tools give (persons/src/agent): they're off.
// HUB_PERSONS_OFFLINE=1 (or Hub's HARBOR_OFFLINE=1) starts it without connections or background reads, conversations from
// the caches on disk (the screenshot rig); HARBOR_PERSONS_DIR points it at another folder (a copy of the data). HUB_SPOKPAY_MOCK=1 gives SpokPay's store
// chats from a mock (spokpay-chat-mock.ts: in memory, offline too, a store writing now and then) instead of
// SpokPay's API; the rest of SpokPay stays the real one.
import { dirname, join } from "node:path";
import { desktop, spawn } from "../../packages/os/src/index.ts";
import { type AiMediaPort, AgentDiscord, AudioService, VoiceQueue, createStoreChatMock, createSocials, createSpokpay, createSpokEnvios, type SpokEnvios, createSpokpayStoreChats, storeChatGuesses, storeChatOwners, storesOfPeople, withStoreChat, SiteRequestBoard, SiteRequests, FACTORIES, LinkPreviews, formatAge, formatCount, PersonAi, PersonStores, PersonsRoutes, siteWeb, PersonsService, type Socials } from "../../packages/persons/src/index.ts";
import { copyFileSync, mkdirSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dictate, media } from "../../packages/media/src/index.ts";
import { fileSize } from "../../packages/media/src/imagesize.ts";
import { parseSocialUrl, PLATFORM_LABEL, socialHandle } from "../../packages/persons/src/socials.ts";
import { colorOf } from "../../packages/persons/src/routes.ts";
import { personLabel } from "../../packages/persons/src/model/data.ts";
import { peerOf } from "../../packages/persons/src/model/accounts.ts";
import type { AppData, Person } from "../../packages/persons/src/model/types.ts";
import type { Call, Reply } from "../../packages/net/src/index.ts";
import type { TabEngine } from "../api.ts";
import { qrRows } from "../../packages/ui/src/qr.ts";

/** Store reads ending within this long are settled in one pass. */
const SETTLE_MS = 500;

let service: PersonsService | null = null;
let socials: Socials | null = null;
let routes: PersonsRoutes | null = null;
let audio: AudioService | null = null;
let voice: VoiceQueue | null = null;
let boardRef: SiteRequestBoard | null = null;
let mockStop: (() => void) | null = null;
let envios: SpokEnvios | null = null;
const enviosWatchers = new Set<() => void>();

/** SpokEnvios' alerts (persons/src/spokenvios.ts), for Settings › SpokEnvios on the PC and the phone; null while Persons
 *  isn't up. `onEnviosChange`: its status, stores or settings changed. */
export function spokEnvios(): SpokEnvios | null {
  return envios;
}
export function onEnviosChange(f: () => void): () => void {
  enviosWatchers.add(f);
  return () => enviosWatchers.delete(f);
}

/** The Person AI's pictures and videos, found as the main chat finds a reply's (media.ts): plain links to one too, its
 *  kept copy once the file it named is gone (`located`). Its answers' paths are already absolute: the chat's PC adopted
 *  them into the chat's uploads when the answer came. */
const aiMedia: AiMediaPort = {
  linked: (md) => media.linkedMedia(md),
  parts: (md) => media.parts(md),
  strip: (md) => media.stripRefs(md),
  find: (md) => media.find(md, null),
  facts: (path) => {
    const here = media.located(path);
    let size: number | null = null;
    try {
      size = statSync(here).size;
    } catch {
      // not here (yet: an https picture still downloading)
    }
    const d = size !== null && !media.isVideo(here) ? fileSize(here) : null;
    return { w: d?.[0] ?? null, h: d?.[1] ?? null, size };
  },
};

/** Persons' service, in-process, for Collector's Send message (Persons: find or add the creator, send, see
 * what was sent) and its "already in Persons" check; null while Persons isn't up. */
export function personsService(): PersonsService | null {
  return service;
}

export const personsEngine: TabEngine = {
  id: "persons",
  async start(ctx) {
    const offline = ctx.env.HUB_PERSONS_OFFLINE === "1" || ctx.env.HARBOR_PERSONS_OFFLINE === "1" || ctx.env.HARBOR_OFFLINE === "1";
    const dir = ctx.env.HUB_PERSONS_DIR || ctx.env.HARBOR_PERSONS_DIR || ctx.dir;
    const social = createSocials({ dir, log: (...a) => ctx.log(a.map(String).join(" ")) });
    socials = social;
    // SpokPay (the admin key in <dir>/spokpay.json): the message menu's Open Site Request, the proposals' cards, and
    // SpokPay's chats with the stores
    let board: SiteRequestBoard | null = null;
    const spokpay = createSpokpay({ dir, log: (...a) => ctx.log(a.map(String).join(" ")), emit: (ev) => void (ev.type !== "spokpay-links" && board?.reload()) });
    // SpokEnvios (the delivery key in <dir>/spokenvios.json): late orders and customers' messages as Hub notifications
    // (kind "envios"), each opening the order on SpokPay
    envios = createSpokEnvios({
      dir,
      log: (...a) => ctx.log(a.map(String).join(" ")),
      alert: (a) => ctx.alert?.("envios", a.key, a.title, a.body, a.url),
      changed: () => {
        for (const f of [...enviosWatchers]) f();
      },
    });
    const storeCards = new PersonStores(spokpay, dir, offline ? { offline } : { web: siteWeb() });
    const mock = ctx.env.HUB_SPOKPAY_MOCK === "1" ? createStoreChatMock({ stores: () => (service?.data ? storesOfPeople(service.data, (p) => storeCards.slugsOf(p, service!.data!)) : []) }) : null;
    const storeChatApi = mock ? createSpokpay({ dir, base: mock.base, memoryKey: mock.key, fetch: mock.fetch, log: (...a) => ctx.log(["mock store chats:", ...a].map(String).join(" ")) }) : spokpay;
    mockStop = mock?.startWriter(Number(ctx.env.HUB_SPOKPAY_MOCK_EVERY_MS) || 60_000) ?? null;
    if (mock) ctx.log("SpokPay's store chats come from the mock (HUB_SPOKPAY_MOCK=1)");
    // Whose store chat is whose (model/spokpay-chat.ts): a chat SpokPay's store chats list, of a store of someone in
    // SpokPay whose chat there isn't known yet, is theirs from now on; someone with no store chat at all gets their first
    // store's (a site set in Edit person is the store its card found), so SEND ON has it before SpokPay lists it. Their
    // stores, while none or a site's isn't known, are read once a run as the panel's STORES reads them (CRM, sites).
    const looked = new Set<string>();
    const settle = (slugs: string[]): void => {
      const give = (find: (d: AppData, slugsOf: (p: Person) => string[]) => { personId: string; slug: string }[]): void => {
        const d = service?.data;
        if (!d) return;
        for (const o of find(d, (p) => storeCards.slugsOf(p, d))) {
          service?.updatePerson(o.personId, (p) => withStoreChat(p, o.slug));
          ctx.log(`spokpay: a store chat is ${o.personId}'s`);
        }
      };
      if (slugs.length) give((d, slugsOf) => storeChatOwners(d, slugs, slugsOf));
      give(storeChatGuesses);
      const d = service?.data;
      if (!d || offline) return;
      for (const p of d.people) {
        if (!p.listIds.includes("spokpay") || looked.has(p.id) || peerOf(p, "spokpay", "spokpay") || (storeCards.slugsOf(p, d).length && !storeCards.unknownSites(p, d))) continue;
        looked.add(p.id);
        void storeCards.read(p, d).then(() => settleSoon(), () => {});
      }
    };
    // Each store read that ends settles again: one pass for the reads that end together, not one each (at start every
    // person in SpokPay is read, and a pass per read walked everyone again: seconds of Hub's main thread).
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    const settleSoon = (): void => {
      if (settleTimer) return;
      settleTimer = setTimeout(() => {
        settleTimer = null;
        settle([]);
      }, SETTLE_MS);
      (settleTimer as { unref?: () => void }).unref?.();
    };
    service = new PersonsService({
      dir,
      socialPhoto: async (url) => {
        const r = await social.fetchSocial(url);
        return r === null ? null : r.error && !r.photo ? undefined : r.photo;
      },
      factories: { ...FACTORIES, spokpay: (c) => createSpokpayStoreChats(c, { api: storeChatApi, onChats: (rows) => settle(rows.flatMap((r) => (r.storeSlug ? [r.storeSlug] : []))) }) },
      offline,
      ...(mock ? { liveOffline: ["spokpay" as const] } : {}),
      // the screenshot rig's composer (HUB_PERSONS_SHOT_CONNECTED=1): offline connections drawn as connected
      offlineConnected: offline && ctx.env.HUB_PERSONS_SHOT_CONNECTED === "1",
      openExternal: (url) => desktop.open(url),
      // hub-machines, which knows how to reach the MacBook, is beside Hub's executable
      installDir: dirname(spawn.selfArgv()[0] ?? ""),
    });
    // the panel's Socials: each profile with its latest uploads ("22d ago · 140K views"); offline: what's cached
    const panelSocials = async (urls: string[], fresh: boolean) =>
      Promise.all(urls.map(async (url) => {
        const t = parseSocialUrl(url);
        const r = offline || !fresh ? social.cached(url) : await social.fetchSocial(url).catch(() => social.cached(url));
        if (!r) return { url, platform: t ? PLATFORM_LABEL[t.platform] : "Link", handle: t ? socialHandle(t) : url, note: offline || !fresh ? "" : "Couldn't read the latest uploads", uploads: [] };
        return {
          url: r.url,
          platform: PLATFORM_LABEL[r.platform],
          handle: r.handle,
          note: r.unsupported ? "Uploads can't be read without a login" : r.error && !r.uploads.length ? "Couldn't read the latest uploads" : "",
          uploads: r.uploads.slice(0, 3).map((u) => ({ title: u.title ?? "", url: u.url, thumb: u.thumb ?? null, at: u.at ?? null, views: u.views ?? null, meta: [formatAge(u.at), u.views != null ? `${formatCount(u.views)} views` : ""].filter(Boolean).join(" · ") })),
        };
      }));
    // the agents' Discord: every account of the registry, through Persons' own clients (one pace log per account)
    const own = service;
    const agent = new AgentDiscord({ accounts: () => own.registry.accounts("discord"), client: (id) => own.discordClient(id) });
    const svc = service;
    // the SpokPay section's Site requests list (Headquarters'): read again when the key changes or a proposal opens one
    board = new SiteRequestBoard(spokpay, dir, () => svc.touch());
    if (!offline) {
      envios.start();
      spokpay.start();
      board.start();
    }
    boardRef = board;
    const sites = new SiteRequests(spokpay, async (m, p, q, b) => ctx.call(m, p, q, b), () => svc.touch(), (url, name, account) => svc.fetchAttachment(url, name, account), {
      log: (...a) => ctx.log(a.map(String).join(" ")),
      // the store's screenshots for the drafting agent: in uploads/pending, as a phone's upload for a new chat (net/api.ts `upload`)
      upload: (file, name) => {
        try {
          const dir = join(media.uploadsDir(), "pending");
          mkdirSync(dir, { recursive: true });
          const base = `${Date.now()}-${randomUUID().slice(0, 8)}-${name}`;
          const path = join(dir, base);
          copyFileSync(file, path);
          return { id: `pending/${base}`, path };
        } catch {
          return null;
        }
      },
    });
    // voice messages: played here (ffmpeg into PipeWire…), transcribed with the composer mic's speech to text
    audio = new AudioService({ dir, changed: () => svc.touch(), log: (...a) => ctx.log(a.map(String).join(" ")), transcribe: (samples) => dictate.local(samples, "auto") });
    // their voice messages transcribed in the background (one at a time, low priority), for the AI and the bubbles
    const au = audio;
    voice = offline ? null : new VoiceQueue({
      audio: au,
      chats: () => svc.views().flatMap((v) => Object.values(v.convos).map((c) => ({ connId: v.id, messages: c.messages }))),
      fetch: (url, name, connId) => svc.fetchAttachment(url, name, connId),
      log: (...a) => ctx.log(a.map(String).join(" ")),
    });
    // The Person AI: its chats run in Projects' engine, their answers show (and count as unread) on the person's row here.
    const personAi = new PersonAi(service.dir, async (m, p, q, b) => ctx.call(m, p, q, b));
    service.aiUnread = (ids, section) => personAi.unreadOf(ids, section);
    ctx.chats?.({
      quiet: (chat) => personAi.owns(chat),
      // An answer is there (or the turn stopped): one more unseen on the person's row, and an open page reads it now.
      turnEnded: (chat, stopped) => {
        if (!personAi.owns(chat)) return;
        if (!stopped) personAi.answered(chat);
        svc.touch();
      },
    });
    routes = new PersonsRoutes(service, { agent, sites, board, storeCards, audio, poster: (v) => media.poster(v), uploads: media.uploadsDir(), ...(offline ? {} : { previews: new LinkPreviews(service.dir, () => svc.touch()) }), ...(voice ? { voice } : {}), ai: personAi, envios, aiMedia, socials: panelSocials as never, qr: async (t) => (await qrRows(t))?.rows ?? null });
    // People the phones were told about (a notification each): once nothing of theirs is unread any more (read here
    // or on a phone, Mark as read, a reply), the phones take it away.
    const told = new Set<string>();
    service.onChange(() => {
      ctx.changed();
      voice?.kick();
      for (const id of [...told]) {
        const p = svc.person(id);
        if (p && svc.rowInfo(p, null).unread > 0) continue;
        told.delete(id);
        ctx.seenPerson?.(id);
      }
    });
    // A person wrote: Hub for Android's conversation notification (kind "person", android/PROTOCOL.md "Notifications").
    const rt = routes;
    service.onIncoming((m) => {
      told.add(m.person.id);
      ctx.notePerson?.({ id: m.person.id, name: personLabel(m.person), section: m.section, account: m.account, channel: m.channel, pic: rt.pictureRef(m.person) ?? "", color: colorOf(m.person.id), lines: m.lines });
    });
    await service.start();
    settle([]);
  },
  async route(call: Call): Promise<Reply | null> {
    if (call.path[0] !== "v1" || call.path[1] !== "persons") return null;
    if (!routes) return { status: 503, body: { error: "Persons is starting" } };
    return (await routes.route(call)) as Reply | null;
  },
  async stop() {
    boardRef?.stop();
    envios?.stop();
    mockStop?.();
    voice?.stop();
    audio?.close();
    await service?.stop();
    await socials?.flush().catch(() => {});
  },
};
