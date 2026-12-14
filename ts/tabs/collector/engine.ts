// Collector (the Lead Collector userscript, RDevNeo/spok-lead-collector, moved into Hub), engine side. A run searches the
// term for VIDEOS on the platform (what the user sees searching there), goes from each video to its creator, keeps the
// active ones (an upload inside the window), and stores each lead once: picture, profile link, handle, an email when
// one can be found (bio, link-in-bio pages, their site; a typed one is never replaced), the 3 newest videos. YouTube:
// lib/sweep.ts; TikTok and Instagram: lib/social.ts. Never collected twice (any platform, nor anyone already in Persons ›
// SpokPay or Neobux). The user can Restrict a lead, or move it to No Contact (kept out of Available, still never
// collected again). A Brazilian lead with more than 900k followers goes to Big Dogs instead of Available, a foreign one to
// Restricted (lib/bigdogs.ts, lib/brazil.ts: on
// capture, and on start for any lead not routed yet; never a Sent one). A lead with fewer than 250 followers (any platform;
// an unknown count isn't) goes to Restricted instead of Available (lib/small.ts: on capture, and on start for any lead in
// Available not routed yet; moving it back by hand sticks). Approve keeps a lead in Approved; Send message (persons-bridge.ts) writes to one through the Persons
// place picked (the template's: SpokPay, Neobux or a store; SpokPay by default) and adds them there.
// Data in <data dir>/collector/: state.json, templates.json, sessions.json (0600: the Instagram session, never shown or
// logged), avatars/<key>.img (pictures and video thumbnails). The PC window (packages/ui/src/tabs/collector) and Hub for
// Android call the same routes. The engine runs on a thread of its own (host.ts, worker.ts), never on Hub's main thread:
//   GET  v1/collector                 the view (view.ts); lean=1&have=<tag>: the phone's (phoneview.ts), delta=1&have=
//                                     <tag>: the window's (only what changed); every answer that is a view takes them
//   GET  v1/collector/creator?id=     one lead's detail (view.ts creatorDetail: stats, newest videos, bio, Reach, links)
//   POST v1/collector/fill {id}       the detail after filling what an older lead misses (bio, counts, the videos'
//                                     views and dates) from the platform and checking its partnership when that's
//                                     due: only on opening it, at most once a day
//   POST v1/collector/update          {list: available|approved|bigdogs|sent|nocontact|restricted, again?}: that list's leads read again
//                                     (lib/update.ts; `again`: only those the last update didn't update); the view, 409
//                                     with why not. POST update-stop {list}; POST update-dismiss {list} (the line of a
//                                     finished one goes). GET updates?since=<seq>: the updates going and ended, and the
//                                     leads updated since (cheap, read every second while one goes)
//   POST v1/collector/reach           {id, kind, value}: the one way to contact them ("" clears it); never auto-found
//   POST v1/collector/add             {url, email?}: a YouTube channel by its link, read as a run reads one, into
//                                     Available (email typed); answers its detail (+ existed), 400/409 with why not
//   POST v1/collector/import-crm      {status?: "Has Contact"}: the SpokPay CRM's creators in that status (read-only, lib/crm.ts)
//                                     into Available, once each (idempotent), then their missing data read one at a time
//   POST v1/collector/edit            {id, name?, handle?, description?, links? (text, a link a line)}: typed by hand
//   POST v1/collector/settings        {platform?, query?, gapDays?, target?, approveTo?, sort?, platforms?}
//   POST v1/collector/start           {platform, query, target?, gapDays?}: a run with these (the settings untouched); no
//                                     platform (the window's Collect: {query?, target?} or {}): those are saved to the
//                                     settings and the run is the settings'. One run per platform at a time, runs on
//                                     different platforms at once: 409 with why when that platform has one going (or it
//                                     can't run: no term, no Instagram session); 400 for an unknown platform / gapDays
//   POST v1/collector/stop            {platform}: that platform's run; no body: every run (answers once they've ended)
//   GET v1/collector's `active`       the runs going, oldest first: [{id, running, label, platform, query, found, target,
//                                     known, line, status, ids, elapsed}]; `run` (same shape) the last one started, or
//                                     the newest still going once it ended (older clients follow it)
//   POST v1/collector/restrict        {id, restricted}: out of Available (or back) (back sticks: lib/small.ts)
//   POST v1/collector/nocontact       {id, nocontact}: to No Contact (no way to reach them; out of Available, Approved and
//                                     Restricted), or back to Available
//   POST v1/collector/bigdogs         {id, bigdogs}: to Big Dogs (out of Available, Approved, No Contact and Restricted),
//                                     or back to Available (never routed there again)
//   POST v1/collector/approve         {id, approved, to?: "list" | "neobux"}: the review bar's Approve (out of
//                                     Available into Approved; they reach Persons with their first message, Send's or
//                                     Mark as sent's place; "neobux" adds them to Persons › Neobux at once, no message
//                                     sent; "persons", Persons › Creators until that list went, is "list"; the last
//                                     "to" is remembered as settings.approveTo), or Unapprove
//   POST v1/collector/sent            {id, via: tiktok|discord|gmail (email)|whatsapp|instagram, to?, place?}: Mark as sent
//                                     (written to by hand outside Hub): into Sent, nothing sent; `to` defaults to that
//                                     channel's Reach / best contact (TikTok: their handle); `place` ("neobux") also makes
//                                     or joins the person there as Approve does. {id, undo: true}: back to the list it
//                                     was in (only a mark made by hand). Answers the view
//   POST v1/collector/note {id, note} the detail's Quick note (private: never exported)
//   POST v1/collector/partnership     {id, value: "yes" | "none" | "auto", name?}: set by hand (no check touches it), or
//                                     back to the checks (lib/partnerships.ts); answers the detail
//   POST v1/collector/partnership-rest {platform: "youtube" | "tiktok", until, why?}: it refused a read made outside Hub:
//                                     no partnership checks there until then (24 h ahead at most); runs go on
//   POST v1/collector/remove {id}     forget the row (still never collected again)
//   POST v1/collector/email           {id, email}: typed by hand ("" lets a found one take its place again)
//   POST v1/collector/contact         {id, kind: email|whatsapp|discord|instagram, value}: a card's Add contact (typed,
//                                     never replaced by one found later); answers the view
//   POST v1/collector/discord-names   the usernames Persons already has for the Discord IDs leads have (no network;
//                                     answers as import does); GET: the last look-up on Discord, which Hub does no more
//   POST v1/collector/discord-names/import {names: {"<id>": "<username>"}}: usernames found elsewhere, for IDs leads have
//                                     (no network, nothing overwritten); answers {saved, unchanged, skipped, conflicts}
//   GET  v1/collector/export?which=   {text, count}: the Available (or "approved") leads as JSONL for SpokPayCRM →
//                                     Creators → Import
//   GET  v1/collector/avatar?id=&max=  a cached picture or thumbnail (the phone; max=: at most that many px, sized.ts)
//   ?lean=1&have=<tag> on GET v1/collector and on the routes that answer the view: the phone's view, only what
//                                     changed since the one it has (phoneview.ts)
//   GET  v1/collector/templates       the Send menu's templates; POST template {id?, name, description, subject, body, place?};
//                                     POST template-delete {id} (a built-in one is reset)
//   GET  v1/collector/compose?id=&template=&channel=&kind=&place=&remember=1&bytemplate=1   the message for that lead (remember=1: the
//                                     template / channel was picked by the user, the next composer opens on it): channels (every
//                                     connection of the place's section: Gmail, WhatsApp, Discord, Instagram, with who
//                                     they are there), template (the one asked for, else the one picked last, else ""
//                                     = none: no default), to, subject (email), text, guard; place: the template's
//                                     Persons place when it was just picked (bytemplate=1) or opens on it, else the one asked for
//   POST v1/collector/send            {id, channel, to, subject, text, place}: a real send (only on the user's click);
//                                     place: where in Persons they go (compose's `places`; SpokPay when absent or
//                                     "creators", a list that's gone)
//   POST v1/collector/session         {platform: "instagram", cookie}; POST session-clear {platform}
//   GET  v1/collector/unread          {rev, unread, creators}: finished runs not looked at yet (the tab's count, as Persons'
//                                     v1/persons/unread); POST v1/collector/seen clears it (the tab was opened)
// Each run that ends (done, stopped, an error, none found) counts one and notifies through Hub's notifications (kind
// "collector": this PC's popup when the window isn't in front, the phones' note), as other Hub events do.
// HUB_COLLECTOR_DIR points it at another folder; HARBOR_OFFLINE=1 / HUB_COLLECTOR_OFFLINE=1 (the screenshot rig) never
// fetches anything and keeps a saved run's "running" as it was; HUB_COLLECTOR_SEND=fake sends nothing (records it).
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { err, ok, type Reply } from "../../packages/net/src/http.ts";
import type { Call } from "../../packages/net/src/api.ts";
import { avatarKey } from "./avatar-key.ts";
import { bioSourceOf, contactsOf, refreshContacts, typedContact } from "./lib/contacts.ts";
import { discordIds, importedUsername, isUserId, knownUsername, shownDiscord, typedDiscord, type DiscordNamesImport, type DiscordNamesRun } from "./lib/discord-names.ts";
import { enrich, fromText, PAGE_DELAY_MS, readLinkPages } from "./lib/enrich.ts";
import { allKeys, linkedKeys, ownKeys, recordId } from "./lib/identity.ts";
import { IG_BACKOFF_MS, Instagram } from "./lib/instagram.ts";
import { hostOf, kindOf, mergeLinks, normalizeUrl, whatsappOf } from "./lib/links.ts";
import { CHECK_STALE_DAYS, checkPartnership, keepCheck, PARTNERSHIP_RULES, setManual, type PartnershipCheck } from "./lib/partnerships.ts";
import { crmCreators, crmRecord } from "./lib/crm.ts";
import { keepRead } from "./lib/refresh.ts";
import { routeBigDog, routeBigDogs, unrouteForeignBigDogs } from "./lib/bigdogs.ts";
import { routeSmall, routeSmalls } from "./lib/small.ts";
import { clock, ReadGate, UPDATE_LISTS, Updater, updatesView, type ReadOutcome, type UpdateList, type UpdaterDeps } from "./lib/update.ts";
import { isReachKind, normalizeReach, parseLinks, reachError, sendToError, sendToOf, whatsappDigits } from "./lib/reach.ts";
import { MARK_LABEL, MARK_PLACE, markTo, markVia } from "./lib/marksent.ts";
import { isBlocked, seenOf, sweepSocial, type SocialClient } from "./lib/social.ts";
import { sweepYouTube, type SeenText, type Stats } from "./lib/sweep.ts";
import { BLANK_TEMPLATE, fillTemplate, loadTemplates, templatePlace, templatesToSave, type Template } from "./lib/templates.ts";
import { TikTok, TT_NOTE } from "./lib/tiktok.ts";
import { APPROVE_PLACE, approveTo, normalizePlatforms, SORT_MODES, type SortMode, defaultData, exportText, GAP_CHOICES, listOf, type ApproveTo, migrate, normalizeTarget, PLATFORM_LABEL, PLATFORMS, type CollectorData, type CreatorPlatform, type CreatorRecord, type LogLine, type RecentVideo, type RunState, type Unsent } from "./lib/types.ts";
import { YouTube } from "./lib/youtube.ts";
import { keepRun, runRecord, type RunOutcome } from "./lib/history.ts";
import { SECTION_LABEL } from "../../packages/persons/src/model/accounts.ts";
import { DEFAULT_PLACE, SEND_APP, SEND_KINDS, MAYBE_WENT, SEND_LABEL, socialsOf, whyNot, type Channel, type PersonsBridge, type PersonsPlace, type SendKind, type SendOutcome, type SentEvent } from "./persons-bridge.ts";
import { normWhatsApp } from "../../packages/persons/src/model/accounts.ts";

/** Send message: why a channel has nobody to write to yet, and what Send asks for when To is empty. */
const NO_TO: Record<SendKind, string> = {
  gmail: "No email yet: type one.",
  whatsapp: "No WhatsApp number in their bio: type one.",
  discord: "No Discord username or user ID yet: type one.",
  instagram: "No Instagram handle yet: type one.",
};
const TYPE_TO: Record<SendKind, string> = {
  gmail: "Type their email address.",
  whatsapp: "Type their WhatsApp number.",
  discord: "Type their Discord username or user ID.",
  instagram: "Type their Instagram handle.",
};
import { buildView, creatorDetail, creatorRow, listedCreators, type SessionInfo, type SourceInfo } from "./view.ts";
import { PhoneViews, RowMemo, type MemoRow } from "./phoneview.ts";
import { avatarReply, sizedPicture } from "./sized.ts";

const LOG_KEEP = 400;
const DAY = 86_400_000;
/** The background check of older leads: its start after Hub's, the pause between two leads, the failed reads in a row
 *  (and the refusals, a day apart) after which a platform is left alone. */
const CHECK_START_MS = 60_000;
const CHECK_PAUSE_MS = 4_000;
const BAD_READS_MAX = 3;
const REST_MAX = 3;
/** An update goes on this long after Hub's start (the window first); its leads are saved this often. */
const RESUME_MS = 5_000;
/** The rows say things like "checked 3 days ago": built again at least this often. */
const ROWS_HOUR_MS = 3_600_000;
/** A picture not on disk is looked for again (a stat) after this long; the ones Collector fetches say so at once. */
const MISSING_RECHECK_MS = 60_000;
/** At most one state.json write in this long, unless flushed (a run, an update or an import change it every second). */
const SAVE_GAP_MS = 5_000;
const UPDATE_SAVE_MS = 5_000;

/** Whether a lead's partnership is to be checked when its detail opens: never (fully) checked or an old check, not set
 *  by hand, and not tried in the last day. */
export function checkDue(c: CreatorRecord, now = Date.now()): boolean {
  const p = c.partnership;
  if (p?.manual) return false;
  if (p?.tried_at && p.tried_rules === PARTNERSHIP_RULES && now - Date.parse(p.tried_at) < DAY) return false;
  return !p?.auto || p.auto.rules < PARTNERSHIP_RULES || p.auto.missed.length > 0 || now - Date.parse(p.auto.at) > CHECK_STALE_DAYS * DAY;
}
const AVATAR_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
/** A read of a lead's profile: what it gave (null: the profile itself couldn't be read, `error` says why), the words
 *  the partnership check reads, and, for Update, the videos when only they were read, and what the read is worth. */
interface ProfileRead {
  fresh: Partial<CreatorRecord> | null;
  seen: SeenText;
  error: string;
  videos?: RecentVideo[];
  /** The platform's own id of who was read ("" it didn't say). */
  id: string;
  private: boolean;
  /** The page had the account in it. */
  named: boolean;
  /** Why the videos weren't read when the profile was (YouTube's feed). */
  feedError?: string;
  videosRead: boolean;
  email: string | null;
}
type InstagramClient = SocialClient & { whoami(): Promise<{ username: string } | null> };

interface Sessions {
  instagram?: { cookie: string; savedAt: number; account: string | null };
}

export interface CollectorDeps {
  offline: boolean;
  changed: () => void;
  log: (line: string) => void;
  /** Hub's notification (this PC's popup, the phones' note), as a Persons event would get: a run that ended. */
  notify?: (key: string, title: string, body: string) => void;
  persons: PersonsBridge;
  youtube?: Pick<YouTube, "search" | "continuation" | "feed" | "about"> & Partial<Pick<YouTube, "channelId">>;
  tiktok?: SocialClient;
  instagram?: (session: { cookie: string } | null) => InstagramClient;
  fetch?: Fetch;
  sleep?: (ms: number) => Promise<void>;
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A lead's pictures: its own and its videos'. */
const picsOf = (c: CreatorRecord): string[] => [c.avatar_url, ...(c.recent_videos ?? []).map((v) => v.thumbnail_url)].filter((u): u is string => !!u);

/** An error without the platform's name in front (the line it goes in has it). */
const bare = (error: string): string => error.replace(/^(YouTube|TikTok|Instagram) /, "");

/** Why a read failed, short (a card says it). */
const readError = (error: string): string => (/timed? ?out|abort/i.test(error) ? "Timed out" : error.replace(/^could not /i, "Couldn't ").slice(0, 80));

/** Send message's answer. `recorded`: it failed, but the lead moved to Sent (an earlier message that went stays as it
 *  was); without it a failure changed nothing. `notice`: what happened, as a toast says it. */
export interface SendAnswer {
  ok: boolean;
  error?: string;
  recorded?: boolean;
  unsure?: boolean;
  person?: string;
  notice?: string;
}

export class Collector {
  data: CollectorData = defaultData();
  rev = 1;
  templates: Template[] = loadTemplates([]);
  private sessions: Sessions = {};
  /** Hub is closing: the run it cuts is no news (no notification, no count). */
  private disposing = false;
  /** The runs going now, one per platform at most (each site read at the pace one run reads it): their state (also
   *  data.active[platform]), their stop flag, and their end. */
  private readonly live = new Map<CreatorPlatform, { r: RunState; stop: boolean; done: Promise<void> }>();
  /** The last run's start (two runs never share one: it's their History id). */
  private lastStart = 0;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly file: string;
  readonly avatars: string;
  private readonly picQueue: string[] = [];
  private picBusy = false;
  /** Pictures known to be on disk (the view is built every second during a run: no stat per row). */
  private readonly have = new Set<string>();
  /** Pictures not on disk when last looked for, and when (looked for again after MISSING_RECHECK_MS). */
  private readonly missing = new Map<string, number>();
  /** Every key ever collected (data.seen, plus the current records' own). */
  private seen = new Set<string>();
  /** People in Persons › SpokPay and Neobux (and the other places Collector sent to), as keys (read when a run starts). */
  private personsKeys = new Set<string>();
  private yt: CollectorDeps["youtube"] | null = null;
  private tt: SocialClient | null = null;
  /** Every profile read but a run's own goes through it. */
  private readonly gate: ReadGate;
  readonly updates: Updater;
  /** When each lead was last updated (a count going up, also through restarts): GET updates?since= gives the newer ones. */
  private readonly marks = new Map<string, number>();
  private seq = Date.now();
  /** Instagram asked to slow down: an update waits for it once, until then nothing of Collector's is asked there. */
  private igWaitUntil = 0;
  private igWaited = false;
  /** Pictures a lead no longer has: deleted once that's saved. */
  private readonly oldPics = new Set<string>();

  constructor(
    readonly dir: string,
    private readonly o: CollectorDeps,
  ) {
    this.gate = new ReadGate((ms) => (this.o.sleep ?? Bun.sleep)(ms));
    this.updates = new Updater({
      jobs: () => (this.data.updates ??= {}),
      exists: (id) => !!this.find(id),
      closed: (p) => this.closedTo(p),
      hold: this.runFirst,
      read: (id, wanted, open) => this.updateLead(id, wanted, open),
      moved: (ended) => {
        // each lead done is only saved now and then; a start or an end is told to the PC and the phones
        this.rev++;
        this.save(ended ? undefined : UPDATE_SAVE_MS);
        if (ended) {
          this.addLog(ended, "ok");
          this.o.changed();
        }
      },
    });
    this.file = join(dir, "state.json");
    this.avatars = join(dir, "avatars");
    try {
      mkdirSync(this.avatars, { recursive: true });
    } catch {
      // read-only data (a rig)
    }
    try {
      this.data = migrate(JSON.parse(readFileSync(this.file, "utf8")));
    } catch {
      // first run
    }
    try {
      this.templates = loadTemplates(JSON.parse(readFileSync(join(dir, "templates.json"), "utf8")));
    } catch {
      // the built-ins
    }
    try {
      this.sessions = JSON.parse(readFileSync(join(dir, "sessions.json"), "utf8")) as Sessions;
    } catch {
      // none
    }
    this.seen = new Set(this.data.seen);
    for (const c of this.data.creators) for (const k of allKeys(c)) this.seen.add(k);
    // Big Dogs: the leads past 900k followers not routed yet (those kept before the list, one that grew past it) move
    // there when Brazilian, to Restricted when foreign, once each; Sent ones and those whose language can't be told stay.
    const big = routeBigDogs(this.data.creators, listOf);
    const sum = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0);
    const from = (m: Record<string, number>) => Object.entries(m).map(([l, n]) => `${n} from ${l}`).join(", ");
    const bigN = sum(big.bigdogs);
    const farN = sum(big.restricted);
    if (bigN) this.addLog(`BIG DOGS: ${bigN} Brazilian lead${bigN === 1 ? "" : "s"} past 900k followers moved there (${from(big.bigdogs)}).`, "info");
    if (farN) this.addLog(`BIG DOGS: ${farN} foreign lead${farN === 1 ? "" : "s"} past 900k followers moved to Restricted (${from(big.restricted)}).`, "info");
    // The rule's Big Dogs from before it asked for Brazilians: the foreign ones leave for Restricted (hand-placed stay).
    const gone = unrouteForeignBigDogs(this.data.creators, listOf);
    if (gone.length) this.addLog(`BIG DOGS: ${gone.length} foreign lead${gone.length === 1 ? "" : "s"} moved from Big Dogs to Restricted (not pt-BR): ${gone.join(", ")}.`, "info");
    if (bigN || farN || gone.length) this.save();
    // Small leads: those in Available under 250 followers not routed yet (kept before the rule, one whose count dropped
    // or was read later) move to Restricted, once each.
    const smallN = routeSmalls(this.data.creators);
    if (smallN) {
      this.addLog(`SMALL: ${smallN} lead${smallN === 1 ? "" : "s"} under 250 followers moved from Available to Restricted.`, "info");
      this.save();
    }
    // A run can't outlive the engine: each one saved as running was cut by a restart (the rig keeps them, to show them).
    if (!o.offline) {
      const cut = (r: RunState): RunState => {
        const out = { ...r, running: false, endedAt: Date.now(), line: "", status: "Interrupted: Hub restarted." };
        this.data.runs = keepRun(this.data.runs, runRecord(out, "interrupted"));
        return out;
      };
      const active = Object.values(this.data.active ?? {}).filter((r) => r.running);
      const run = this.data.run;
      if (run?.running) this.data.run = cut(run);
      for (const r of active) if (!run || r.startedAt !== run.startedAt) cut(r);
      if (active.length || run?.running) {
        delete this.data.active;
        this.save();
      }
    }
    // A message that went out from Persons (or from Send message) to someone who is a lead moves that lead into Sent.
    o.persons.onSent?.((e) => this.sentFromPersons(e));
  }

  /** Persons sent a message that went out: the leads that person is (by the address it went to, else their profiles)
   *  are Sent from now on, the newest send kept; a failed try from Collector (its error and message) makes way for it,
   *  also when only its person says who it was (a username not found then). Persons tells only of sends that went. */
  sentFromPersons(e: SentEvent): number {
    const peer = e.peer.trim();
    const digits = (s: string): string => s.replace(/\D/g, "");
    const socials = new Set(e.socials);
    const emails = new Set(e.emails.map((x) => x.toLowerCase()));
    let n = 0;
    for (const c of this.data.creators) {
      const hit =
        (e.kind === "gmail" && !!c.email && (c.email.toLowerCase() === peer.toLowerCase() || emails.has(c.email.toLowerCase()))) ||
        (e.kind === "whatsapp" && !!c.whatsapp && (digits(c.whatsapp) === digits(peer) || normWhatsApp(c.whatsapp) === digits(peer))) ||
        (e.kind === "discord" && c.reach?.kind === "discord" && c.reach.value === peer) ||
        ((e.kind === "discord" || e.kind === "instagram") && contactsOf(c).some((x) => x.kind === e.kind && x.value.replace(/^@/, "").toLowerCase() === peer.replace(/^@/, "").toLowerCase())) ||
        (e.kind === "instagram" && c.platform === "instagram" && (c.platform_id === peer || (c.handle ?? "").replace(/^@/, "").toLowerCase() === peer.toLowerCase())) ||
        (e.kind === "tiktok" && c.platform === "tiktok" && (c.handle ?? "").replace(/^@/, "").toLowerCase() === peer.toLowerCase()) ||
        (socials.size > 0 && socialsOf(c).some((u) => socials.has(u))) ||
        (!!e.person && c.contacted?.person === e.person && !!(c.contacted.error || c.contacted.unsent));
      if (!hit) continue;
      if (c.contacted && (c.contacted.error ? c.contacted.at > e.at : c.contacted.at >= e.at)) continue;
      const to = e.kind === "whatsapp" ? `+${digits(peer)}` : e.kind === "instagram" && c.platform === "instagram" && c.handle ? `@${c.handle.replace(/^@/, "")}` : e.kind === "tiktok" || (e.kind === "instagram" && !/^\d+$/.test(peer)) ? `@${peer}` : peer;
      c.contacted = { at: e.at, via: e.kind, to, person: e.person, place: c.contacted?.place ?? e.place, placeLabel: c.contacted?.placeLabel ?? e.placeLabel };
      n++;
    }
    if (n) {
      this.logLine(`SENT from Persons (${e.kind === "tiktok" ? "TikTok" : SEND_APP[e.kind]}): ${n} lead${n === 1 ? "" : "s"} moved to Sent.`, "ok");
      this.touch();
    }
    return n;
  }

  // ---------- storage ----------

  private touch(): void {
    this.rev++;
    this.save();
    this.o.changed();
  }

  private save(ms = 400): void {
    // state.json is several MB: during a run (a change every second or so) it's written at most every SAVE_GAP_MS, not
    // after each change (that kept the disk busy, and Hub's other reads waited on it). flush() writes at once.
    const at = Math.max(Date.now() + ms, this.wroteAt + SAVE_GAP_MS);
    ms = at - Date.now();
    if (this.saveTimer) {
      if (at >= this.saveAt) return;
      clearTimeout(this.saveTimer);
    }
    this.saveAt = at;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.flush();
    }, ms);
  }
  private saveAt = 0;
  /** When state.json was last written (save() waits SAVE_GAP_MS after it). */
  private wroteAt = 0;
  private writing: Promise<unknown> = Promise.resolve();

  /** Whether it's on disk. */
  async flush(): Promise<boolean> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    // one write at a time (they share the temporary file)
    const w = this.writing.then(() => this.writeState());
    this.writing = w;
    return w;
  }

  private async writeState(): Promise<boolean> {
    this.wroteAt = Date.now();
    this.data.seen = [...this.seen];
    const old = [...this.oldPics];
    const tmp = `${this.file}.${process.pid}.tmp`;
    try {
      await writeFile(tmp, JSON.stringify(this.data), { mode: 0o600 });
      await rename(tmp, this.file);
      await this.dropPics(old);
      return true;
    } catch (e) {
      this.o.log(`collector: couldn't save: ${errText(e)}`);
      return false;
    }
  }

  private writeSide(name: string, value: unknown): void {
    const f = join(this.dir, name);
    try {
      writeFileSync(`${f}.tmp`, JSON.stringify(value, null, 1), { mode: 0o600 });
      renameSync(`${f}.tmp`, f);
      chmodSync(f, 0o600);
    } catch (e) {
      this.o.log(`collector: couldn't save ${name}: ${errText(e)}`);
    }
  }

  private addLog(text: string, tone = "info"): void {
    const l: LogLine = { at: Date.now(), text, tone };
    this.data.log.push(l);
    if (this.data.log.length > LOG_KEEP) this.data.log.splice(0, this.data.log.length - LOG_KEEP);
  }

  private logLine(text: string, tone = "info"): void {
    this.addLog(text, tone);
    this.touch();
  }

  /** A run's line: in the log, and what that run is doing now. */
  private runLog(r: RunState, text: string, tone = "info"): void {
    this.addLog(text, tone);
    if (r.running) r.line = text;
    this.touch();
  }

  // ---------- view ----------

  /** The Instagram session the search reads with: Collector's own (pasted), else Hub's Instagram (Settings ›
   *  Connections, imported from the browser) while it's connected. */
  private igSession(): { cookie: string; account: string | null; savedAt: number; hub?: boolean } | null {
    const own = this.sessions.instagram;
    if (own) return own;
    const hub = this.o.offline ? null : this.o.persons.instagramSession?.();
    return hub ? { cookie: hub.cookie, account: hub.account || null, savedAt: 0, hub: true } : null;
  }

  sources(): SourceInfo[] {
    const ig = !!this.igSession();
    return PLATFORMS.map((p): SourceInfo => {
      if (p === "instagram")
        return {
          value: p,
          label: "Instagram",
          available: ig,
          why: ig ? "" : "Instagram's search only answers a signed-in account: add Instagram in Settings › Connections (it imports your browser's sign-in), or paste a session below (it stays on this PC).",
          note: "Searches the term for reels and posts, as Instagram's own search shows them, then opens each one's creator. On your Instagram session, gently (a read every 2.5 s).",
        };
      if (p === "tiktok")
        return {
          value: p,
          label: "TikTok",
          available: true,
          why: "",
          note: TT_NOTE,
        };
      return { value: p, label: "YouTube", available: true, why: "", note: "Searches the term for videos, as YouTube's own search shows them, then opens each video's channel. No login needed." };
    });
  }

  sessionInfo(): SessionInfo[] {
    const s = this.igSession();
    return [
      {
        platform: "instagram",
        label: "Instagram",
        connected: !!s,
        account: s?.account ?? null,
        savedAt: s?.savedAt ?? 0,
        ...(s?.hub ? { hub: true } : {}),
        help: s?.hub
          ? "Hub's Instagram, from Settings › Connections (your browser's sign-in). A session pasted here would be used instead."
          : "Add Instagram in Settings › Connections: it imports the sign-in of your browser (Helium), and the search uses it. Or, for another account: in a browser signed in to it, DevTools (F12) › Application › Cookies › instagram.com, copy sessionid and ds_user_id (mid too, if there) and paste them here as sessionid=…; ds_user_id=…. Kept only on this PC, never shown again.",
      },
    ];
  }

  view(): unknown {
    return this.viewWith(this.memoRows(Date.now()));
  }

  private viewWith(rows: MemoRow[], now = Date.now()): unknown {
    const canSend = this.o.persons.channels().some((c) => c.connected);
    return buildView(this.data, this.rev, { sources: this.sources(), sessions: this.sessionInfo(), canSend, updates: this.updatesNow(), seq: this.seq }, (url) => this.avatarPath(url), now, rows.map((r) => r.row));
  }

  private readonly rowMemo = new RowMemo();
  private readonly phoneViews = new PhoneViews();

  /** The lists' rows, each built again only when its lead, its pictures on disk or the hour changed. The whole list is
   *  kept while nothing changed at all (same rev, no new picture, same hour): the window, the phones and `hub api` ask
   *  for the view every few seconds during a run, and checking each of 2,000 leads costs ~100 ms. */
  private memoRows(now: number): MemoRow[] {
    const key = `${this.rev}|${this.picsRev}|${Math.floor(now / ROWS_HOUR_MS)}`;
    if (this.rowsKept?.key === key) return this.rowsKept.rows;
    const pic = (url: string | null): string | null => this.avatarPath(url);
    const rows = listedCreators(this.data).map((c) => {
      const pics = `${pic(c.avatar_url) ?? ""}|${(c.recent_videos ?? []).slice(0, 3).map((v) => (pic(v.thumbnail_url) ? 1 : 0)).join("")}`;
      return this.rowMemo.get(c, pics, now, () => creatorRow(c, pic, now));
    });
    // (a picture found on disk while building them is a new picRev: kept under that one)
    this.rowsKept = { key: `${this.rev}|${this.picsRev}|${Math.floor(now / ROWS_HOUR_MS)}`, rows };
    return rows;
  }
  private rowsKept: { key: string; rows: MemoRow[] } | null = null;
  /** Bumped when a picture lands in the cache (a row's picture path changes without its lead changing). */
  private picsRev = 0;

  /** The view as the phone reads it (`lean=1`): only what changed since the view it has (`have`, its tag; phoneview.ts). */
  phoneView(have: string): unknown {
    const now = Date.now();
    const rows = this.memoRows(now);
    const { creators: _c, ...rest } = this.viewWith(rows, now) as Record<string, unknown>;
    return this.phoneViews.answer(rest, rows, have);
  }

  /** The view as the PC's window reads it (`delta=1`): the phone's way (only what changed since `have`), rows whole. */
  windowView(have: string): unknown {
    const now = Date.now();
    const rows = this.memoRows(now);
    const { creators: _c, ...rest } = this.viewWith(rows, now) as Record<string, unknown>;
    return this.windowViews.answer(rest, rows, have, true);
  }
  private readonly windowViews = new PhoneViews(8);

  /** A picture (sized.ts) at most `max` px, for the phone; null: none. */
  sizedPic(id: string, key: string, max: number): Promise<{ type: string; data: string } | null> {
    return sizedPicture(this.avatars, join(this.dir, "avatars-sized"), id, key, max);
  }

  private updatesNow(): ReturnType<typeof updatesView> {
    return updatesView(this.data.updates ?? {}, this.updates, this.runFirst);
  }

  /** The updates, and the leads updated since `seq` (a view's, or the last answer's). */
  updated(since: number): unknown {
    const rows = Number.isFinite(since) ? this.data.creators.filter((c) => (this.marks.get(recordId(c)) ?? 0) > since).map((c) => creatorRow(c, (url) => this.avatarPath(url))) : [];
    return { rev: this.rev, seq: this.seq, updates: this.updatesNow(), rows };
  }

  detail(id: string): unknown | null {
    const c = this.find(id);
    // (Mark as sent's places: Persons' as its sidebar has them, and the one picked first: the one picked last time
    // (Don't add to Persons too), else Neobux)
    const places = this.o.persons.places();
    const last = this.data.settings.lastMarkPlace;
    const markPlace = last !== undefined && (last === "" || places.some((x) => x.value === last)) ? last : places.some((x) => x.value === MARK_PLACE) ? MARK_PLACE : "";
    return c ? { ...creatorDetail(c, (url) => this.avatarPath(url)), markPlaces: places, markPlace } : null;
  }

  /** What an older lead misses that a read of their profile gives (the detail shows it). */
  static missing(c: CreatorRecord): boolean {
    const v = c.recent_videos;
    return !c.description || (c.subscriber_count === null && c.video_count === null) || !v?.length || v.some((x) => !x.published_at || x.view_count === null || x.view_count === undefined || !x.title);
  }

  /** Leads being read now (a fill, a partnership check): never two reads of one at once. */
  private filling = new Set<string>();

  /**
   * When the detail opens: fills what a lead misses (bio, counts, links, the newest videos with their views and dates)
   * and checks its partnership when that's due, with one read of its profile. At most once a day per lead, never during
   * a run on that platform (Instagram's pace). Typed things stay: the email, the Reach, a typed WhatsApp, every field
   * changed in Edit, the partnership set by hand. True when it read.
   */
  async fill(id: string): Promise<boolean> {
    const c = this.find(id);
    if (!c || this.o.offline || this.filling.has(id)) return false;
    if (this.live.has(c.platform as CreatorPlatform)) return false;
    if (c.platform === "instagram" && (!this.igSession() || Date.now() < this.igWaitUntil)) return false;
    const fill = Collector.missing(c) && !(c.filled_at && Date.now() - Date.parse(c.filled_at) < DAY);
    // No check (its link pages neither) while the platform is left alone; a fill of what's missing stays as it was.
    // Instagram is only ever read to fill what's missing (the check then reads what that gave): no request for a check.
    const check = checkDue(c) && !this.resting(c.platform) && (fill || c.platform !== "instagram");
    if (!fill && !check) return false;
    const r = await this.readLead(id, { fill, check });
    return r === "ok" || r === "held";
  }

  /** One read of a lead's profile: what fill fills (null: the profile couldn't be read, `error` says why) and the words
   *  the partnership check reads. Throws when nothing could be read, or the platform refused (nothing more is asked;
   *  `strict`: whichever of its requests was refused). */
  private async readProfile(c: CreatorRecord, strict = false): Promise<ProfileRead> {
    if (c.platform === "youtube") {
      const yt = this.youtube();
      let f: Awaited<ReturnType<typeof yt.feed>> | null = null;
      let feedError = "";
      try {
        f = await yt.feed(c.platform_id);
      } catch (e) {
        feedError = errText(e);
        if (isBlocked(feedError)) throw e;
      }
      const texts = f?.texts ?? null;
      let d: Awaited<ReturnType<typeof yt.about>>;
      try {
        d = await yt.about(c.platform_id);
      } catch (e) {
        if (!texts || isBlocked(errText(e))) throw e;
        return { fresh: null, seen: { texts, linksRead: false }, error: errText(e), videos: f?.videos ?? [], id: c.platform_id, private: false, named: false, videosRead: true, email: null };
      }
      return {
        fresh: {
          name: d.name || c.name,
          handle: d.handle || c.handle,
          avatar_url: d.avatarUrl || c.avatar_url,
          subscriber_count: d.subscribers ?? null,
          video_count: d.videos,
          view_count: d.views,
          description: d.description || null,
          links: d.links,
          profile_url: d.profileUrl,
          country: d.country,
          ...(f?.videos.length ? { recent_videos: f.videos, last_upload_at: f.videos[0]!.published_at } : {}),
        },
        seen: { texts, linksRead: true },
        error: "",
        feedError,
        id: c.platform_id,
        private: false,
        named: !!d.name,
        videosRead: !!f,
        email: null,
      };
    }
    const client = c.platform === "tiktok" ? this.tiktok() : this.instagram();
    const p = await client.profile((c.handle ?? "").replace(/^@/, "") || c.platform_id, { strict });
    const seen = seenOf(p);
    return {
      fresh: {
        name: p.name || c.name,
        handle: p.handle || c.handle,
        avatar_url: p.avatar_url || c.avatar_url,
        subscriber_count: p.followers,
        video_count: p.posts,
        view_count: p.platform === "tiktok" ? p.likes : null,
        description: p.bio,
        links: p.links.map((l) => ({ label: l.label, url: l.url })),
        profile_url: p.profile_url || null,
        country: p.country,
        last_upload_at: p.last_post_at ?? p.recent[0]?.published_at ?? null,
        ...(p.recent.length ? { recent_videos: p.recent } : {}),
      },
      seen,
      error: "",
      id: p.platform_id,
      private: p.private,
      named: true,
      // TikTok's videos come from its embed page; Instagram's strict read has them or throws
      videosRead: p.platform === "instagram" || !!p.texts || p.recent.length > 0 || p.posts === 0,
      email: p.email,
    };
  }

  /**
   * Reads a lead's profile (and, for the check, its link-in-bio pages; never a store's site) and keeps what was asked:
   * `fill` what's missing, `check` the partnership, from the live words only. "held": TikTok kept the bio link back;
   * "stopped": cut short, nothing kept.
   */
  private async readLead(id: string, o: { fill: boolean; check: boolean; stopped?: () => boolean }): Promise<"ok" | "held" | "gone" | "failed" | "blocked" | "stopped"> {
    const c = this.find(id);
    if (!c || this.filling.has(id) || !PLATFORMS.includes(c.platform as CreatorPlatform)) return "stopped";
    const stopped = (): boolean => this.disposing || (o.stopped?.() ?? false);
    this.filling.add(id);
    try {
      let got: ProfileRead | null = null;
      let error = "";
      let away = false;
      try {
        got = await this.gate.through(c.platform as CreatorPlatform, o.fill, async () => {
          // (a search may have begun while it waited for its turn)
          away = stopped() || this.runFirst(c.platform as CreatorPlatform) !== null;
          return away ? null : await this.readProfile(c);
        });
        error = got?.error ?? "";
      } catch (e) {
        error = errText(e);
      }
      if (away || stopped()) return "stopped";
      if (o.fill) this.keepFill(id, got?.fresh ?? null, error);
      const blocked = !got && isBlocked(error);
      if (blocked && c.platform !== "instagram") this.restPlatform(c.platform as CreatorPlatform, error);
      if (o.check) {
        let check: PartnershipCheck | null = null;
        if (got) {
          const bioSource = bioSourceOf(c.platform);
          const bio = got.fresh ? (got.fresh.description ?? null) : null;
          const sleep = async (ms: number): Promise<void> => {
            for (let left = ms; left > 0 && !stopped(); left -= 200) await (this.o.sleep ?? Bun.sleep)(Math.min(200, left));
          };
          const own = mergeLinks(got.fresh?.links ?? [], fromText(bio, bioSource).links);
          const pages = await readLinkPages({ fetch: this.o.fetch ?? fetch, sleep, stopped, refused: this.refusedHosts }, own);
          if (stopped()) return "stopped";
          check = checkPartnership({ name: c.name, handle: c.handle, bio, bioRead: !!got.fresh, bioSource, links: pages.links, linksRead: !!got.fresh && got.seen.linksRead, pages: pages.pages, missedPages: pages.missedPages, videos: got.seen.texts });
        }
        const cur = this.find(id);
        if (cur) cur.partnership = keepCheck(cur.partnership, check, error);
      }
      this.touch();
      if (got) return got.fresh && got.seen.linksRead ? "ok" : got.fresh ? "held" : "failed";
      return blocked ? "blocked" : /not found|HTTP 404|HTTP 410/i.test(error) ? "gone" : "failed";
    } finally {
      this.filling.delete(id);
    }
  }

  /** What a read gave, into what the lead misses (null: it couldn't be read; not tried again today). */
  private keepFill(id: string, fresh: Partial<CreatorRecord> | null, error: string): void {
    const cur = this.find(id);
    if (!cur) return;
    cur.filled_at = new Date().toISOString();
    if (!fresh) {
      this.o.log(`collector: couldn't fill ${id}: ${error}`);
      return;
    }
    const typed = new Set(cur.edited ?? []);
    if (!typed.has("name") && !cur.name && fresh.name) cur.name = fresh.name;
    if (!typed.has("handle") && !cur.handle && fresh.handle) cur.handle = fresh.handle;
    if (!typed.has("description") && !cur.description && fresh.description) cur.description = fresh.description;
    if (!typed.has("links") && fresh.links?.length) cur.links = mergeLinks(cur.links, fresh.links);
    if (!cur.avatar_url && fresh.avatar_url) cur.avatar_url = fresh.avatar_url;
    for (const k of ["subscriber_count", "video_count", "view_count"] as const) if (fresh[k] !== null && fresh[k] !== undefined) cur[k] = fresh[k];
    if (fresh.recent_videos?.length) {
      cur.recent_videos = fresh.recent_videos;
      cur.last_upload_at = fresh.recent_videos[0]?.published_at ?? cur.last_upload_at ?? null;
      for (const v of fresh.recent_videos) this.avatarPath(v.thumbnail_url);
    }
    this.avatarPath(cur.avatar_url);
    refreshContacts(cur, { keepOld: true });
  }

  // ---------- Update ----------

  /** The search on this platform, which goes before an update's reads there. */
  private readonly runFirst: UpdaterDeps["hold"] = (p) => {
    const l = this.live.get(p);
    return l ? { why: "waiting for the search", over: l.done } : null;
  };

  /** Until one of the runs going ends (null: none goes). */
  private anyRunEnds(): Promise<void> | null {
    return this.live.size ? Promise.race([...this.live.values()].map((l) => l.done)) : null;
  }

  /** Why an update can't read a platform now ("" it can): the rest after a refusal is kept, as a check keeps it. TikTok
   *  is read as a run reads it, which keeps no rest: only 5 refusals in a row stop it. */
  private closedTo(p: CreatorPlatform): string {
    if (p === "instagram" && !this.igSession()) return "needs a sign-in (Settings › Connections › Instagram, or a session in Collector › Instagram)";
    return p !== "tiktok" && this.resting(p) ? this.restText(p) : "";
  }

  private restText(p: CreatorPlatform): string {
    const until = Date.parse(this.data.partnershipSweep?.rest?.[p]?.until ?? "");
    const tomorrow = new Date(until).getDate() !== new Date().getDate();
    return `resting until ${tomorrow ? "tomorrow " : ""}${clock(until)}`;
  }

  /** Reads a list's leads again (all of them, whatever the filter shows); why not, else null. */
  startUpdate(list: UpdateList, again = false): string | null {
    if (this.o.offline) return "Collector is offline here.";
    if (this.disposing) return "Hub is closing.";
    if (!this.updates.active() && Date.now() >= this.igWaitUntil) this.igWaited = false;
    const ids = this.data.creators.filter((c) => listOf(c) === list && PLATFORMS.includes(c.platform as CreatorPlatform)).map(recordId);
    const why = this.updates.start(list, ids.reverse(), again);
    if (!why) this.touch();
    return why;
  }

  /** After Hub's start: the updates it cut go on with the leads left. */
  resumeUpdates(): void {
    this.updates.resume();
    if (this.updates.active()) this.touch();
  }

  /** Stops a list's update, or (`stop` false) takes a finished one's line away. */
  endUpdate(list: UpdateList, stop: boolean): null {
    if (stop) this.updates.stop(list);
    else this.updates.dismiss(list);
    this.touch();
    return null;
  }

  /** Link pages and sites: one page of a host at a time, a breath after each, however many leads are being updated. */
  private readonly hostTurn = new Map<string, Promise<unknown>>();
  private readonly pageFetch: Fetch = (url, init) => {
    const host = hostOf(url) ?? url;
    const got = (this.hostTurn.get(host) ?? Promise.resolve()).then(() => (this.o.fetch ?? fetch)(url, { ...init, signal: AbortSignal.timeout(15_000) }));
    const turn = got.then(() => {}, () => {}).then(() => (this.o.sleep ?? Bun.sleep)(PAGE_DELAY_MS));
    this.hostTurn.set(host, turn);
    void turn.then(() => {
      if (this.hostTurn.get(host) === turn) this.hostTurn.delete(host);
    });
    return got;
  };

  /**
   * One lead read again: its profile and newest videos, its link pages (its own site too while no email is known), its
   * pictures; then kept in the lead as it is by then (lib/refresh.ts), which may have been approved, sent to, edited or
   * removed meanwhile. A dead, private or different account changes nothing. The partnership stays as it is: its own
   * checks see the new videos when they're due.
   */
  private async updateLead(id: string, wanted: () => boolean, open: () => boolean = wanted): Promise<ReadOutcome> {
    // an opening detail or a check is reading it: after that
    while (this.filling.has(id) && wanted()) await Bun.sleep(100);
    const start = this.find(id);
    if (!start || !wanted()) return { r: "dropped" };
    const platform = start.platform as CreatorPlatform;
    this.filling.add(id);
    try {
      const got = await this.gate.through(platform, false, async (): Promise<ProfileRead | ReadOutcome> => {
        for (;;) {
          if (platform === "instagram" && Date.now() < this.igWaitUntil) {
            this.updates.notes.instagram = "asked to slow down: waiting up to 60 s";
            for (let left = this.igWaitUntil - Date.now(); left > 0 && wanted(); left -= 500) await (this.o.sleep ?? Bun.sleep)(Math.min(500, left));
            delete this.updates.notes.instagram;
          }
          const c = this.find(id);
          // (its platform left alone while it waited for its turn: not reached)
          if (!c || !open()) return { r: "dropped" };
          if (this.runFirst(platform)) return { r: "held" };
          // refused to another reader, or signed out, while it waited for its turn
          const closed = this.closedTo(platform);
          if (closed) return { r: "refused", why: closed };
          try {
            // TikTok: the run's read of a new creator (profile page, its embed page when the page comes without the
            // account or for the videos), not strict: a refused embed leaves the profile without its videos
            return await this.readProfile(c, platform !== "tiktok");
          } catch (e) {
            const error = errText(e);
            if (/not found|HTTP 404|HTTP 410/i.test(error)) return { r: "failed", why: "Not found", answered: true };
            // TikTok, as a run: a refusal is one failed read; 5 in a row stop it (no rest)
            if (!isBlocked(error) || platform === "tiktok") return { r: "failed", why: readError(error) };
            if (platform !== "instagram") {
              this.restPlatform(platform, error);
              return { r: "refused", why: `stopped: it refused a read (${bare(error)}), ${this.restText(platform)}` };
            }
            // Instagram's "slow down" is waited out once
            if (!/\b429\b/.test(error) || this.igWaited) return { r: "refused", why: `stopped: ${bare(error)}` };
            this.igWaited = true;
            this.igWaitUntil = Date.now() + IG_BACKOFF_MS;
          }
        }
      });
      if ("r" in got) return got;
      if (!wanted()) return { r: "dropped" };
      if (got.private) return { r: "failed", why: "Private", answered: true };
      if (!got.named && got.fresh) return /HTTP 404|HTTP 410/.test(got.feedError ?? "") ? { r: "failed", why: "Not found", answered: true } : { r: "failed", why: "Couldn't be read" };
      const numeric = /^\d+$/;
      if (numeric.test(got.id) && numeric.test(start.platform_id) && got.id !== start.platform_id) return { r: "failed", why: "Their handle is another account now", answered: true };
      const fresh: Partial<CreatorRecord> = got.fresh ?? { recent_videos: got.videos ?? [], last_upload_at: got.videos?.[0]?.published_at ?? null };
      let found: CreatorRecord | null = null;
      if (got.fresh) {
        // only what's published now: what's kept (and typed) comes in when it's kept
        const source = bioSourceOf(platform);
        const own: CreatorRecord = { ...start, ...got.fresh, links: got.fresh.links ?? [], email: got.email, email_source: got.email ? `${PLATFORM_LABEL[platform]} contact` : null, email_manual: false, whatsapp: null, whatsapp_manual: false, contacts: [] };
        found = await this.enrichRec(own, source, got.seen, () => !wanted(), { fetch: this.pageFetch, refused: this.refusedHosts, sites: !start.email });
      }
      // The pictures first, so a picture that can't be had never takes the place of one that's here.
      const pics = new Map<string, boolean | "same">();
      const avatar = fresh.avatar_url ?? "";
      if (avatar && wanted()) pics.set(avatar, await this.fetchPic(avatar, { compare: true }));
      for (const v of fresh.recent_videos ?? []) {
        const u = v.thumbnail_url;
        if (u && !pics.has(u) && wanted()) pics.set(u, this.have.has(this.picFile(u)) || existsSync(this.picFile(u)) || (await this.fetchPic(u)));
      }
      const cur = this.find(id);
      if (!cur || !wanted()) return { r: "dropped" };
      this.keepUpdate(cur, fresh, found, pics);
      if (!got.fresh) return { r: "failed", why: "Only its videos were read" };
      return got.videosRead ? { r: "ok" } : { r: "failed", why: "Its videos couldn't be read (the rest is updated)", answered: true };
    } finally {
      this.filling.delete(id);
    }
  }

  private keepUpdate(cur: CreatorRecord, fresh: Partial<CreatorRecord>, found: CreatorRecord | null, pics: Map<string, boolean | "same">): void {
    // Who they were (an old handle, an old email) stays known: never collected again as that either.
    for (const k of allKeys(cur)) this.seen.add(k);
    const before = picsOf(cur);
    const cached = (url: string | null | undefined): boolean => !!url && (this.have.has(this.picFile(url)) || existsSync(this.picFile(url)));
    const videos = (fresh.recent_videos ?? []).map((v) => {
      const old = cur.recent_videos?.find((x) => x.video_id === v.video_id)?.thumbnail_url ?? null;
      return v.thumbnail_url && !pics.get(v.thumbnail_url) && cached(old) ? { ...v, thumbnail_url: old } : v;
    });
    keepRead(cur, { ...fresh, recent_videos: videos }, found);
    const url = fresh.avatar_url;
    if (url) {
      const got = pics.get(url);
      if (url === cur.avatar_url) {
        if (got === true) cur.avatar_rev = Date.now();
      } else if (got || !cached(cur.avatar_url)) {
        cur.avatar_url = url;
        delete cur.avatar_rev;
      }
    }
    for (const k of allKeys(cur)) this.seen.add(k);
    const at = new Date().toISOString();
    cur.updated_at = at;
    cur.filled_at = at;
    for (const u of before) if (!picsOf(cur).includes(u)) this.oldPics.add(u);
    this.marks.set(recordId(cur), ++this.seq);
  }

  private picFile(url: string): string {
    return join(this.avatars, `${avatarKey(url)}.img`);
  }

  /** Deletes the pictures no lead has any more. */
  private async dropPics(urls: string[]): Promise<void> {
    if (!urls.length) return;
    const used = new Set(this.data.creators.flatMap(picsOf));
    for (const u of urls) {
      this.oldPics.delete(u);
      if (used.has(u)) continue;
      this.have.delete(this.picFile(u));
      await unlink(this.picFile(u)).catch(() => {});
    }
  }

  // ---------- partnerships ----------

  /** Link-in-bio hosts that refused a page (429, 403) since Hub started: not asked again by the checks. */
  private readonly refusedHosts = new Set<string>();
  private sweepOn = false;
  private sweeping: Promise<void> | null = null;

  /** The platform refused a check lately: it's left alone for a day. */
  private resting(platform: string): boolean {
    const r = this.data.partnershipSweep?.rest?.[platform as CreatorPlatform];
    return !!r && Date.parse(r.until) > Date.now();
  }

  /** The platform refused a read made elsewhere (told by hand, POST partnership-rest): no checks there until `until`,
   *  24 hours ahead at most. A rest already on stays as it is; runs aren't touched. */
  restFrom(b: Record<string, unknown>): string | null {
    if (b.platform !== "youtube" && b.platform !== "tiktok") return "YouTube or TikTok.";
    const until = Date.parse(String(b.until ?? ""));
    if (!Number.isFinite(until) || until <= Date.now() || until > Date.now() + DAY) return "A time in the next 24 hours.";
    this.restPlatform(b.platform, String(b.why ?? "").slice(0, 120) || "it refused a read", until);
    return null;
  }

  private restPlatform(platform: CreatorPlatform, why: string, until = Date.now() + DAY): void {
    if (this.resting(platform)) return;
    const sw = (this.data.partnershipSweep ??= { doneRules: 0 });
    const times = (sw.rest?.[platform]?.times ?? 0) + 1;
    sw.rest = { ...(sw.rest ?? {}), [platform]: { until: new Date(until).toISOString(), times, why } };
    this.logLine(`Partnership check: ${PLATFORM_LABEL[platform]} left alone for up to a day (${why}).`);
  }

  /** The next lead the background check reads: YouTube's only (the user's choice: TikTok's stay Not checked until
   *  their detail opens), Available, then Sent, then Approved, then Big Dogs; never Restricted or No Contact, nor one set by hand, nor while YouTube
   *  rests after a refusal (`evenResting`: those too; three refusals: not any more). */
  private nextToCheck(evenResting = false): CreatorRecord | null {
    const order = ["available", "sent", "approved", "bigdogs"];
    const todo = this.data.creators.filter((c) => {
      if (c.platform !== "youtube" || !order.includes(listOf(c)) || c.partnership?.manual) return false;
      if ((c.partnership?.tried_rules ?? 0) >= PARTNERSHIP_RULES || this.filling.has(recordId(c))) return false;
      if ((this.data.partnershipSweep?.rest?.[c.platform]?.times ?? 0) >= REST_MAX) return false;
      return evenResting || !this.resting(c.platform);
    });
    return todo.sort((a, b) => order.indexOf(listOf(a)) - order.indexOf(listOf(b)))[0] ?? null;
  }

  /** Turns the background check on (the engine does, a minute after it starts): the leads kept before there was one,
   *  once. A restart or a run only pauses it (a lead cut short is read again); which leads are done is on each lead. */
  checkOlderLeads(): Promise<void> {
    this.sweepOn = true;
    return this.sweepPartnerships();
  }

  private sweepPartnerships(): Promise<void> {
    if (!this.sweepOn || this.o.offline || this.disposing || (this.data.partnershipSweep?.doneRules ?? 0) >= PARTNERSHIP_RULES) return Promise.resolve();
    return (this.sweeping ??= this.sweepLeads().finally(() => {
      this.sweeping = null;
    }));
  }

  /** One lead at a time, a pause between each; out of a run's way (its end calls this again). */
  private async sweepLeads(): Promise<void> {
    const away = (): boolean => this.disposing || this.live.size > 0 || this.updates.active();
    const pause = async (ms: number): Promise<void> => {
      for (let left = ms; left > 0 && !this.disposing; left -= 500) await (this.o.sleep ?? Bun.sleep)(Math.min(500, left));
    };
    /** Reads in a row that failed, by platform: too many and it's left alone, those leads still to be checked. */
    const bad = new Map<string, string[]>();
    let read = 0;
    for (;;) {
      if (this.disposing) return;
      // a run, an update, an import's reads or an opening detail goes first
      if (this.live.size || this.updates.active() || this.importing || this.filling.size) {
        await (this.anyRunEnds() ?? (this.updates.active() ? this.updates.settled() : (this.importing ?? pause(1000))));
        continue;
      }
      const c = this.nextToCheck();
      if (!c) break;
      const id = recordId(c);
      const platform = c.platform as CreatorPlatform;
      const r = await this.readLead(id, { fill: false, check: true, stopped: away });
      if (this.disposing) return;
      if (r === "stopped") {
        await pause(1000);
        continue;
      }
      read++;
      if (r === "ok") bad.delete(platform);
      else if (r !== "gone") {
        const ids = [...(bad.get(platform) ?? []), id];
        bad.set(platform, ids);
        if (r === "blocked" || ids.length >= BAD_READS_MAX) {
          for (const x of ids) delete this.find(x)?.partnership?.tried_rules;
          this.restPlatform(platform, r === "blocked" ? "it refused a read" : `${ids.length} reads in a row didn't work`);
          bad.delete(platform);
        }
      }
      await pause(CHECK_PAUSE_MS);
    }
    if (!this.nextToCheck(true)) {
      this.data.partnershipSweep = { ...(this.data.partnershipSweep ?? {}), doneRules: PARTNERSHIP_RULES, doneAt: new Date().toISOString() };
      this.logLine(`Partnership check of older leads: done (${read} read now).`, "ok");
    } else {
      // YouTube is left alone: again once it isn't (or at Hub's next start). Another platform's rest starts nothing
      const until = Date.parse(this.data.partnershipSweep?.rest?.youtube?.until ?? "");
      if (until > Date.now()) setTimeout(() => void this.sweepPartnerships(), until - Date.now() + 60_000).unref?.();
    }
    this.touch();
  }

  /** The partnership set by hand ("yes" with a name or not, "none"), or back to the checks ("auto"). No check touches it. */
  setPartnership(id: string, value: string, name: string): string | null {
    const c = this.find(id);
    if (!c) return "No such lead.";
    const p = setManual(c.partnership, value, name);
    if (!p) return "Pick Automatic, Has a partner or No partner.";
    if (Object.keys(p).length) c.partnership = p;
    else delete c.partnership;
    this.touch();
    return null;
  }

  private find(id: string): CreatorRecord | undefined {
    return this.data.creators.find((c) => recordId(c) === id);
  }

  /** The cached file of a picture, null until it's fetched (a fetch is queued). */
  avatarPath(url: string | null): string | null {
    if (!url) return null;
    const f = join(this.avatars, `${avatarKey(url)}.img`);
    if (this.have.has(f)) return f;
    // (one not there was looked for lately: it's queued, or it couldn't be fetched)
    const missed = this.missing.get(f);
    if (missed !== undefined && Date.now() - missed < MISSING_RECHECK_MS) return null;
    if (existsSync(f)) {
      this.missing.delete(f);
      this.have.add(f);
      this.picsRev++;
      return f;
    }
    if (this.missing.size >= 50_000) this.missing.clear();
    this.missing.set(f, Date.now());
    if (!this.o.offline && !this.picQueue.includes(url)) {
      this.picQueue.push(url);
      void this.pump();
    }
    return null;
  }

  /** One picture into the cache; true when it was stored (`compare`: "same" when the one there is that one). */
  private async fetchPic(url: string, o: { compare?: boolean } = {}): Promise<boolean | "same"> {
    try {
      const r = await (this.o.fetch ?? fetch)(url, { headers: { "User-Agent": AVATAR_UA }, signal: AbortSignal.timeout(15_000) });
      if (!r.ok) return false;
      const b = new Uint8Array(await r.arrayBuffer());
      // ('<' and '{': a page or an error in a picture's place)
      if (b.length === 0 || b.length >= 4_000_000 || b[0] === 0x3c || b[0] === 0x7b) return false;
      const f = join(this.avatars, `${avatarKey(url)}.img`);
      if (o.compare && existsSync(f) && Buffer.from(b).equals(readFileSync(f))) return "same";
      const tmp = `${f}.${Math.random().toString(36).slice(2)}.tmp`;
      writeFileSync(tmp, b);
      renameSync(tmp, f);
      this.have.add(f);
      this.missing.delete(f);
      this.picsRev++;
      return true;
    } catch {
      return false; // shown with initials / an empty tile
    }
  }

  private async pump(): Promise<void> {
    if (this.picBusy) return;
    this.picBusy = true;
    let got = 0;
    try {
      while (this.picQueue.length) {
        const url = this.picQueue.shift()!;
        if (await this.fetchPic(url)) got++;
        if (got % 8 === 0 && got > 0) this.touch();
        await (this.o.sleep ?? Bun.sleep)(120);
      }
    } finally {
      this.picBusy = false;
      if (got) this.touch();
    }
  }

  /**
   * A lead's picture and newest thumbnails, fetched now (ahead of the queue) so the detail that's opening shows them:
   * a CRM import or a fill queues hundreds behind them, and the detail is only drawn from what's cached when it's read.
   * At most `ms`; whatever isn't there by then stays queued.
   */
  async picsNow(id: string, ms = 8_000): Promise<void> {
    const c = this.find(id);
    if (!c || this.o.offline) return;
    const urls = [c.avatar_url, ...(c.recent_videos ?? []).slice(0, 3).map((v) => v.thumbnail_url)].filter(
      (u): u is string => !!u && !existsSync(join(this.avatars, `${avatarKey(u)}.img`)),
    );
    if (!urls.length) return;
    for (const u of urls) {
      const i = this.picQueue.indexOf(u);
      if (i >= 0) this.picQueue.splice(i, 1);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const all = Promise.all(urls.map((u) => this.fetchPic(u)));
    await Promise.race([all, new Promise((res) => (timer = setTimeout(res, ms)))]);
    clearTimeout(timer);
    // Still missing (failed or slow): back in the queue.
    for (const u of urls) this.avatarPath(u);
  }

  // ---------- settings ----------

  setSettings(b: Record<string, unknown>): void {
    const s = this.data.settings;
    if (typeof b.platform === "string" && PLATFORMS.includes(b.platform as CreatorPlatform)) s.platform = b.platform as CreatorPlatform;
    if (typeof b.query === "string") s.query = b.query.slice(0, 200);
    if (typeof b.gapDays === "number" && GAP_CHOICES.some((c) => c.value === b.gapDays)) s.gapDays = b.gapDays;
    if (b.target !== undefined) s.target = normalizeTarget(b.target);
    if (approveTo(b.approveTo)) s.approveTo = approveTo(b.approveTo)!;
    if (typeof b.sort === "string" && SORT_MODES.includes(b.sort as SortMode)) s.sort = b.sort as SortMode;
    if (b.platforms !== undefined) s.platforms = normalizePlatforms(b.platforms);
    this.touch();
  }

  /** A run goes (on that platform, or on any). */
  isRunning(platform?: CreatorPlatform): boolean {
    return platform ? this.live.has(platform) : this.live.size > 0;
  }

  // ---------- never twice ----------

  /** Collected before (any platform), or in Persons › SpokPay or Neobux (or a place Collector sent to). */
  isKnown(keys: string[]): boolean {
    return keys.some((k) => this.seen.has(k) || this.personsKeys.has(k));
  }

  /** Keeps a creator (`run`: the run that found it); or why not (the same person is there already: then it's linked to
   *  them instead). Synchronous from the check to the push: two runs going at once never both keep one person. */
  add(rec: CreatorRecord, run?: RunState): string | null {
    const keys = [...ownKeys(rec), ...linkedKeys(rec), ...(rec.email ? [`email:${rec.email.toLowerCase()}`] : [])];
    const hit = keys.find((k) => this.seen.has(k) || this.personsKeys.has(k));
    if (hit) {
      const other = this.data.creators.find((c) => allKeys(c).includes(hit));
      if (other) {
        if (rec.profile_url && !other.links.some((l) => normalizeUrl(l.url) === normalizeUrl(rec.profile_url!))) {
          other.links = mergeLinks(other.links, [{ url: rec.profile_url, label: PLATFORM_LABEL[rec.platform as CreatorPlatform], source: "same person" }]);
        }
        for (const k of ownKeys(rec)) this.seen.add(k);
        this.touch();
        return `same person as ${other.name} (${PLATFORM_LABEL[other.platform as CreatorPlatform] ?? other.platform}) - linked there.`;
      }
      for (const k of ownKeys(rec)) this.seen.add(k);
      return this.personsKeys.has(hit) ? "already in Persons." : "collected before.";
    }
    routeBigDog(rec);
    routeSmall(rec);
    this.data.creators.push(rec);
    for (const k of allKeys(rec)) this.seen.add(k);
    this.avatarPath(rec.avatar_url);
    for (const v of rec.recent_videos ?? []) this.avatarPath(v.thumbnail_url);
    if (run?.running) {
      run.ids.push(recordId(rec));
      this.progress(run, { found: run.ids.length });
    } else this.touch();
    return null;
  }

  /** Links (bio, link-in-bio pages), the email and its source, a WhatsApp number. A typed email stays. */
  private async enrichRec(rec: CreatorRecord, bioSource: string, seen: SeenText, stopped: () => boolean, how: Partial<Parameters<typeof enrich>[0]> = {}): Promise<CreatorRecord> {
    if (this.o.offline) return rec;
    const sleep = async (ms: number): Promise<void> => {
      for (let left = ms; left > 0 && !stopped(); left -= 200) await (this.o.sleep ?? Bun.sleep)(Math.min(200, left));
    };
    const platformEmail = rec.email && !rec.email_manual ? { email: rec.email, source: rec.email_source ?? `${bioSource}` } : null;
    const e = await enrich({ fetch: this.o.fetch ?? fetch, sleep, stopped, ...how }, { links: rec.links, bio: rec.description, bioSource });
    const out: CreatorRecord = { ...rec, links: e.links, whatsapp: rec.whatsapp_manual ? (rec.whatsapp ?? null) : (whatsappOf(e.links.map((l) => l.url), rec.description ?? "") ?? rec.whatsapp ?? null) };
    if (!rec.email_manual) {
      const found = platformEmail ?? e.email;
      out.email = found?.email ?? rec.email ?? null;
      out.email_source = found?.source ?? rec.email_source ?? null;
    }
    // Every way to contact them (WhatsApp, Discord, Instagram, emails), each with where it was found.
    refreshContacts(out, { emails: [...(platformEmail ? [platformEmail] : []), ...e.emails], bioSource });
    // Whether they promote a store now, from what was just read (the videos' words aren't kept).
    out.partnership = keepCheck(undefined, checkPartnership({ name: rec.name, handle: rec.handle, bio: rec.description, bioRead: true, bioSource, links: e.links, linksRead: seen.linksRead, pages: e.pages, missedPages: e.missedPages, videos: seen.texts }));
    return out;
  }

  // ---------- runs ----------

  private youtube(): NonNullable<CollectorDeps["youtube"]> {
    return (this.yt ??= this.o.youtube ?? new YouTube(this.o.fetch));
  }

  private tiktok(): SocialClient {
    return (this.tt ??= this.o.tiktok ?? new TikTok(this.o.fetch));
  }

  private instagram(): InstagramClient {
    const ig = this.igSession();
    const s = ig ? { cookie: ig.cookie } : null;
    return this.o.instagram ? this.o.instagram(s) : (new Instagram(this.o.fetch, s) as unknown as InstagramClient);
  }

  /**
   * Starts a run; a reason (and nothing runs) when it can't. `o` (POST start's body with a platform): that run's own
   * platform, term, target and Last upload instead of the settings' (left as they are). One run per platform at a time;
   * runs on different platforms go at once.
   */
  start(o: { platform?: unknown; query?: unknown; target?: unknown; gapDays?: unknown } = {}): string | null {
    if (this.o.offline) return "Collector is offline here.";
    if (this.disposing) return "Hub is closing.";
    const s = this.data.settings;
    if (o.platform !== undefined && !PLATFORMS.includes(o.platform as CreatorPlatform)) return `No such platform: pick ${PLATFORMS.join(", ")}.`;
    if (o.gapDays !== undefined && !(typeof o.gapDays === "number" && GAP_CHOICES.some((c) => c.value === o.gapDays))) return `Last upload: one of ${GAP_CHOICES.map((c) => c.value).join(", ")} (days, 0 any time).`;
    const platform = (o.platform as CreatorPlatform | undefined) ?? s.platform;
    const src = this.sources().find((x) => x.value === platform);
    if (this.live.has(platform)) return `A ${src?.label ?? platform} run is already going.`;
    if (!src?.available) return src?.why ?? "That source isn't available.";
    const query = (typeof o.query === "string" ? o.query.slice(0, 200) : s.query).trim();
    if (!query) return "Type a search term first.";
    const target = o.target !== undefined ? normalizeTarget(o.target) : s.target;
    const gapDays = (o.gapDays as number | undefined) ?? s.gapDays;
    const now = Math.max(Date.now(), this.lastStart + 1);
    this.lastStart = now;
    const r: RunState = { running: true, label: src.label, platform, query, startedAt: now, endedAt: 0, status: "Running…", found: 0, target, considered: 0, dropped: 0, known: 0, ids: [], gapDays, line: `Searching ${src.label} for videos of “${query}”…` };
    const l = { r, stop: false, done: Promise.resolve() };
    const stopped = (): boolean => l.stop;
    const sleep = async (ms: number): Promise<void> => {
      for (let left = ms; left > 0 && !l.stop; left -= 200) await (this.o.sleep ?? Bun.sleep)(Math.min(200, left));
    };
    // everyone in Persons › SpokPay and Neobux, and in every other place Collector has sent leads to
    const sentPlaces = [...new Set(this.data.creators.map((c) => c.contacted?.place ?? "").filter((x) => x && x !== DEFAULT_PLACE))];
    this.personsKeys = new Set(this.o.persons.creatorKeys(sentPlaces));
    const common = {
      query,
      target,
      gapDays,
      isKnown: (keys: string[]) => this.isKnown(keys),
      enrich: (rec: CreatorRecord, bio: string, seen: SeenText) => this.enrichRec(rec, bio, seen, stopped),
      add: (rec: CreatorRecord) => this.add(rec, r),
      // the target counts this run's own new leads (another platform's run adds its own meanwhile)
      count: () => r.ids.length,
      stopped,
      log: (t: string, k?: string) => this.runLog(r, t, k ?? "info"),
      progress: (st: Stats) => this.progress(r, { considered: st.considered, dropped: st.dropped, known: st.known }),
      sleep,
    };
    const job =
      platform === "youtube"
        ? () => sweepYouTube({ ...common, yt: this.youtube() })
        : () => sweepSocial({ ...common, platform, client: platform === "tiktok" ? this.tiktok() : this.instagram() });
    this.live.set(platform, l);
    this.data.active = { ...(this.data.active ?? {}), [platform]: r };
    this.data.run = r;
    this.touch();
    let failed = "";
    l.done = (async () => {
      try {
        // what's being read there now (an update's last reads) ends first; a wait Instagram asked for, too
        while (!l.stop && (this.gate.busy(platform) || (platform === "instagram" && Date.now() < this.igWaitUntil))) await Bun.sleep(50);
        await job();
      } catch (e) {
        failed = errText(e);
        this.runLog(r, `Stopped on an error: ${failed}`, "error");
      } finally {
        const n = r.ids.length;
        r.found = n;
        r.running = false;
        r.endedAt = Date.now();
        r.line = "";
        const leads = `${n} new lead${n === 1 ? "" : "s"}`;
        const known = r.known ? ` · ${r.known} already collected, passed over` : "";
        // History: how it ended. A run cut by Hub closing is "interrupted" (the next start says so too).
        const outcome: RunOutcome = this.disposing ? "interrupted" : failed ? "failed" : l.stop ? "stopped" : n === 0 ? "none" : target > 0 && n >= target ? "done" : "exhausted";
        this.data.runs = keepRun(this.data.runs, runRecord(r, outcome, failed));
        r.status = (l.stop ? `Stopped: ${leads}` : target > 0 && n >= target ? `Done: ${leads}` : n === 0 ? `No new leads for “${query}”. Try another term or a wider Last upload.` : `Done: ${leads} (no more for this term)`) + (n === 0 && !l.stop ? "" : known);
        if (!this.disposing) {
          // The Collector tab's count (until the user opens it) and Hub's notification, as a Persons message gets.
          this.data.unseen++;
          const note = runNote({ n, query, label: src.label, stopped: l.stop, failed, target, known: r.known });
          try {
            this.o.notify?.("run", note.title, note.body);
          } catch (e) {
            this.o.log(`collector: couldn't notify: ${errText(e)}`);
          }
        }
        this.live.delete(platform);
        if (this.data.active?.[platform] === r) {
          const { [platform]: _ended, ...rest } = this.data.active;
          if (Object.keys(rest).length) this.data.active = rest;
          else delete this.data.active;
        }
        // `run` (the one an older client follows): this one as it ended, unless another goes on (the newest of them)
        if (this.data.run === r && this.live.size) this.data.run = [...this.live.values()].sort((a, b) => b.r.startedAt - a.r.startedAt)[0]!.r;
        this.touch();
        void this.flush();
      }
    })();
    return null;
  }

  private progress(r: RunState, p: { found?: number; considered?: number; dropped?: number; known?: number }): void {
    if (!r.running) return;
    if (p.found !== undefined) r.found = p.found;
    if (p.considered !== undefined) r.considered = p.considered;
    if (p.dropped !== undefined) r.dropped = p.dropped;
    if (p.known !== undefined) r.known = p.known;
    this.touch();
  }

  /** Until every run going (and any started meanwhile) ends by itself. */
  async settled(): Promise<void> {
    while (this.live.size) await Promise.all([...this.live.values()].map((l) => l.done));
  }

  /** Stops the run on that platform (none: every run); until they've ended. */
  async stop(platform?: CreatorPlatform): Promise<void> {
    const ls = [...this.live.entries()].filter(([p]) => !platform || p === platform).map(([, l]) => l);
    for (const l of ls) l.stop = true;
    await Promise.all(ls.map((l) => l.done));
  }

  /** The user looked at the Collector tab (PC or phone): the finished runs' count goes. True when there was one. */
  markSeen(): boolean {
    if (this.data.unseen === 0) return false;
    this.data.unseen = 0;
    this.touch();
    return true;
  }

  /** Out of Available (or back in). A restricted lead stays remembered: no run collects it again. Restricting an
   *  approved lead takes it out of Approved. */
  restrict(id: string, on: boolean): string | null {
    const c = this.find(id);
    if (!c) return "No such lead.";
    if (on) {
      c.restricted = true;
      delete c.approved;
      delete c.nocontact;
      delete c.bigdogs;
    } else {
      delete c.restricted;
      c.small_routed ??= new Date().toISOString();
    }
    this.touch();
    return null;
  }

  /** To No Contact (they have no way to be reached), or back to Available. Like Restricted: kept and never collected
   *  again, never in Available; moving there takes it out of Approved and Restricted. A Sent lead stays in Sent. */
  setNoContact(id: string, on: boolean): string | null {
    const c = this.find(id);
    if (!c) return "No such lead.";
    if (on) {
      c.nocontact = new Date().toISOString();
      delete c.approved;
      delete c.restricted;
      delete c.bigdogs;
    } else delete c.nocontact;
    this.touch();
    return null;
  }

  /** To Big Dogs (more than 900k followers: the rule does it on capture; by hand here), or back to Available. Like No
   *  Contact: kept and never collected again, never in Available; moving there takes it out of Approved, No Contact and
   *  Restricted, and out of it is for good (the rule never routes it again). A Sent lead stays in Sent. */
  setBigDogs(id: string, on: boolean): string | null {
    const c = this.find(id);
    if (!c) return "No such lead.";
    if (on) {
      c.bigdogs = new Date().toISOString();
      c.bigdogs_routed ??= c.bigdogs;
      c.bigdogs_hand = true;
      delete c.approved;
      delete c.restricted;
      delete c.nocontact;
    } else {
      delete c.bigdogs;
      delete c.bigdogs_hand;
      c.bigdogs_routed ??= new Date().toISOString();
    }
    this.touch();
    return null;
  }

  /** The review bar's Approve (or Unapprove: back to Available). "list" keeps it in Approved (they reach Persons with
   *  their first message, in the place it pitches for: Send message's or Mark as sent's); "neobux" also adds them to
   *  Persons › Neobux (the list made when missing), the way Send message does, without sending anything. Still never
   *  collected again. */
  approve(id: string, on: boolean, to?: string): { error?: string; person?: string } {
    const c = this.find(id);
    if (!c) return { error: "No such lead." };
    if (!on) {
      delete c.approved;
      this.touch();
      return {};
    }
    const where: ApproveTo = approveTo(to) ?? this.data.settings.approveTo;
    const dest = APPROVE_PLACE[where];
    let person: string | null = null;
    if (dest) {
      const r = this.o.persons.add(c, dest.place);
      if (!r.ok) return { error: r.error ?? `Couldn't add them to Persons › ${dest.label}.` };
      person = r.person ?? null;
    }
    const cur = this.find(id);
    if (!cur) return { error: "No such lead." };
    delete cur.restricted;
    delete cur.nocontact;
    delete cur.bigdogs;
    cur.approved = { at: new Date().toISOString(), to: where, person };
    this.data.settings.approveTo = where;
    this.logLine(`APPROVED ${cur.name}${dest ? `; they're in Persons › ${dest.label}` : ""}.`, "ok");
    this.touch();
    return person ? { person } : {};
  }

  /** Mark as sent: the user wrote to them by hand outside Hub (TikTok's own DMs, Discord, an email…). Into Sent with
   *  nothing sent: `contacted` {at: now, via, to, person, place, placeLabel, manual: true}. `to`: that channel's Reach or
   *  best contact when not given (TikTok: their handle). `place`: they're also made or joined in that Persons place as
   *  Approve does (by who they were written to first; email and number when known, their profiles; notes untouched).
   *  A lead already Sent by a message that went isn't marked; a failed try's record (and Restricted) is kept in
   *  `before` for `undo`, which takes a mark back to the list the lead was in (Persons keeps the person). */
  markSent(id: string, b: { via?: unknown; to?: unknown; place?: unknown; undo?: unknown }): { error?: string; person?: string } {
    const c = this.find(id);
    if (!c) return { error: "No such lead." };
    if (b.undo === true) {
      if (!c.contacted?.manual) return { error: c.contacted ? "Only a lead marked as sent by hand can be unmarked." : "They aren't in Sent." };
      const was = c.contacted.before;
      if (was?.contacted) c.contacted = was.contacted;
      else delete c.contacted;
      if (was?.restricted) c.restricted = true;
      this.logLine(`UNMARKED ${c.name}: not sent after all.`, "info");
      this.touch();
      return {};
    }
    const via = markVia(b.via);
    if (!via) return { error: "Pick the channel you wrote to them on: TikTok, Discord, Email, WhatsApp or Instagram." };
    if (c.contacted && !c.contacted.error && !c.contacted.manual) return { error: "A message already went to them: they're in Sent." };
    const typed = typeof b.to === "string" ? b.to.trim() : "";
    const to = typed ? (via === "discord" ? typedDiscord(c, typed) : typed) : markTo(c, via);
    if (typed && via !== "tiktok") {
      const bad = sendToError(via === "gmail" ? "email" : via, to);
      if (bad) return { error: bad };
    }
    const placeWord = typeof b.place === "string" ? b.place.trim() : "";
    let there: { person: string | null; place?: string; placeLabel?: string } = { person: c.contacted?.manual ? c.contacted.person : null };
    if (placeWord) {
      if (!this.o.persons.up()) return { error: "Persons isn't up: try again in a moment." };
      const place = this.o.persons.places().find((x) => x.value === placeWord);
      if (!place) return { error: "That place isn't in Persons." };
      const peer = via === "tiktok" || !to ? undefined : { kind: via, to: via === "whatsapp" ? `+${whatsappDigits(to)}` : to };
      const r = this.o.persons.add(c, place.value, peer);
      if (!r.ok) return { error: r.error ?? `Couldn't add them to Persons › ${place.label}.` };
      there = { person: r.person ?? null, place: place.value, placeLabel: place.label };
    }
    const cur = this.find(id);
    if (!cur) return { error: "No such lead." };
    // a mark over a mark keeps what the first one replaced
    const before = cur.contacted?.manual ? cur.contacted.before : cur.contacted || cur.restricted ? { contacted: cur.contacted ?? null, ...(cur.restricted ? { restricted: true } : {}) } : undefined;
    cur.contacted = { at: new Date().toISOString(), via, to, ...there, manual: true, ...(before ? { before } : {}) };
    delete cur.restricted;
    // the place picked (or none) is where the dialog opens next time, on the PC and the phone
    this.data.settings.lastMarkPlace = there.place ?? "";
    this.logLine(`MARKED AS SENT ${cur.name} (${MARK_LABEL[via]}${to ? `, ${to}` : ""}), written to outside Hub${there.placeLabel ? `; they're in Persons › ${there.placeLabel}` : ""}.`, "ok");
    this.touch();
    return there.person ? { person: there.person } : {};
  }

  /** The detail's Quick note: private (never exported), "" clears it. */
  setNote(id: string, note: string): string | null {
    const c = this.find(id);
    if (!c) return "No such lead.";
    const n = note.replace(/\r\n?/g, "\n").slice(0, 2000);
    if (n.trim()) c.note = n;
    else delete c.note;
    this.touch();
    return null;
  }

  remove(id: string): void {
    this.data.creators = this.data.creators.filter((c) => recordId(c) !== id);
    this.touch();
  }

  // ---------- added by hand ----------

  /**
   * A YouTube channel added by its link (`/@handle`, `/channel/UC…`, any of its tabs), read as a run reads one: its About
   * (name, handle, picture, counts, bio, links), its 3 newest videos, the links' pages for contacts, the partnership
   * check. No last-upload window. Into Available, `discovered_via` "Added by hand". `email` is kept as typed. A channel
   * that's already a lead isn't read again (its id comes back, `existed`); one in the ledger or Persons is refused as a
   * run would skip it.
   */
  async addByUrl(url: string, email?: string): Promise<{ id?: string; existed?: boolean; error?: string }> {
    if (this.o.offline) return { error: "Collector is offline here." };
    const e = (email ?? "").trim();
    if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) return { error: "That isn't an email address." };
    const yt = this.youtube();
    if (!yt.channelId) return { error: "Adding by link isn't available here." };
    let channelId: string;
    try {
      channelId = await yt.channelId(url);
    } catch (x) {
      return { error: errText(x) };
    }
    const id = recordId({ platform: "youtube", platform_id: channelId } as CreatorRecord);
    if (this.find(id)) {
      if (e && this.find(id)!.email !== e.toLowerCase()) this.setEmail(id, e);
      return { id, existed: true };
    }
    let feed: Awaited<ReturnType<typeof yt.feed>> | null = null;
    try {
      feed = await yt.feed(channelId);
    } catch {
      // the lead stands without its videos (the detail's fill tries again)
    }
    let d: Awaited<ReturnType<typeof yt.about>>;
    try {
      d = await yt.about(channelId);
    } catch (x) {
      return { error: `Couldn't read the channel: ${errText(x)}` };
    }
    const at = new Date().toISOString();
    const recent = feed?.videos ?? [];
    let rec: CreatorRecord = {
      platform: "youtube",
      platform_id: channelId,
      name: d.name || d.handle || channelId,
      handle: d.handle,
      profile_url: d.profileUrl || `https://www.youtube.com/channel/${channelId}`,
      avatar_url: d.avatarUrl,
      subscriber_count: d.subscribers ?? null,
      video_count: d.videos,
      view_count: d.views,
      description: d.description || null,
      links: d.links,
      country: d.country,
      discovered_via: "Added by hand",
      captured_at: at,
      ...(recent.length ? { recent_videos: recent } : {}),
      last_upload_at: recent[0]?.published_at ?? null,
      updated_at: at,
      ...(e ? { email: e.toLowerCase(), email_source: "typed", email_manual: true } : {}),
    } as CreatorRecord;
    rec = await this.enrichRec(rec, "YouTube About", { texts: feed?.texts ?? null, linksRead: true }, () => false);
    const why = this.add(rec);
    if (why) return { error: `Not added: ${why}` };
    this.logLine(`ADDED ${rec.name} by hand (YouTube)${rec.email ? `, email ${rec.email_source === "typed" ? "typed" : `(${rec.email_source})`}` : ""}.`, "ok");
    this.touch();
    void this.flush();
    await this.picsNow(id).catch(() => undefined);
    return { id };
  }

  // ---------- email ----------

  setEmail(id: string, email: string): string | null {
    const c = this.find(id);
    if (!c) return "No such creator.";
    const e = email.trim().toLowerCase();
    if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) return "That isn't an email address.";
    if (e) {
      c.email = e;
      c.email_source = "typed";
      c.email_manual = true;
      this.seen.add(`email:${e}`);
      if (c.reach?.kind === "email") c.reach = { kind: "email", value: e };
    } else {
      c.email = null;
      c.email_source = null;
      c.email_manual = false;
      if (c.reach?.kind === "email") delete c.reach;
    }
    this.touch();
    return null;
  }

  // ---------- the SpokPay CRM ----------

  private importing: Promise<void> | null = null;

  /**
   * The SpokPay CRM's creators in `status` ("Has Contact"), into Available: each once (a lead already here by its id is
   * only completed: empty fields filled, nothing typed replaced, a Restricted one stays Restricted; one matching another
   * lead's keys is left out), every key into the never-twice ledger. Then, in the background, their missing data (bio,
   * counts, the newest videos with views and dates) read one at a time through the usual fill. Read-only on the CRM.
   */
  async importCrm(status = "Has Contact"): Promise<{ total: number; added: number; updated: number; skipped: string[]; byPlatform: Record<string, number> }> {
    if (this.o.offline) throw new Error("Collector is offline here.");
    if (this.importing) throw new Error("An import is already going.");
    const rows = await crmCreators(this.o.fetch ?? fetch, status);
    const out = { total: rows.length, added: 0, updated: 0, skipped: [] as string[], byPlatform: {} as Record<string, number> };
    const toFill: string[] = [];
    for (const row of rows) {
      const rec = crmRecord(row, status);
      if (!PLATFORMS.includes(rec.platform as CreatorPlatform)) {
        out.skipped.push(`${rec.name} (${rec.platform}): not a platform Collector knows`);
        continue;
      }
      const id = recordId(rec);
      const cur = this.find(id);
      if (cur) {
        const typed = new Set(cur.edited ?? []);
        for (const k of ["profile_url", "avatar_url", "subscriber_count", "video_count", "view_count", "country"] as const) if ((cur[k] === null || cur[k] === undefined) && rec[k] !== null && rec[k] !== undefined) (cur as unknown as Record<string, unknown>)[k] = rec[k];
        if (!typed.has("description") && !cur.description && rec.description) cur.description = rec.description;
        if (!typed.has("handle") && !cur.handle && rec.handle) cur.handle = rec.handle;
        if (!typed.has("links") && rec.links.length) cur.links = mergeLinks(cur.links, rec.links);
        if (!cur.discovered_via && rec.discovered_via) cur.discovered_via = rec.discovered_via;
        if (!cur.reach && rec.reach) cur.reach = rec.reach;
        if (!cur.email && rec.email) Object.assign(cur, { email: rec.email, email_source: rec.email_source, email_manual: true });
        if (!cur.whatsapp && rec.whatsapp) Object.assign(cur, { whatsapp: rec.whatsapp, whatsapp_manual: true });
        if (!cur.imported_from && rec.imported_from) cur.imported_from = rec.imported_from;
        for (const k of allKeys(cur)) this.seen.add(k);
        out.updated++;
        toFill.push(id);
        continue;
      }
      // Only its own keys (id, handle): CRM cards share agency emails and link friends' channels.
      const keys = ownKeys(rec);
      const other = this.data.creators.find((c) => allKeys(c).some((k) => keys.includes(k)));
      if (other) {
        for (const k of ownKeys(rec)) this.seen.add(k);
        out.skipped.push(`${rec.name} (${PLATFORM_LABEL[rec.platform as CreatorPlatform]}): same person as ${other.name} here`);
        continue;
      }
      routeBigDog(rec);
      routeSmall(rec);
      this.data.creators.push(rec);
      for (const k of allKeys(rec)) this.seen.add(k);
      this.avatarPath(rec.avatar_url);
      out.added++;
      out.byPlatform[rec.platform] = (out.byPlatform[rec.platform] ?? 0) + 1;
      toFill.push(id);
    }
    this.logLine(`SpokPay CRM “${status}”: ${out.total} creator(s), ${out.added} added, ${out.updated} already here (completed), ${out.skipped.length} left out.`, "ok");
    this.touch();
    void this.flush();
    this.importing = this.fillAll(toFill).finally(() => {
      this.importing = null;
    });
    return out;
  }

  /** Each lead's missing data, one read at a time (TikTok's and YouTube's pace; Instagram keeps its own 2.5 s). */
  private async fillAll(ids: string[]): Promise<void> {
    let done = 0;
    let failed = 0;
    for (const id of ids) {
      const c = this.find(id);
      if (!c || !Collector.missing(c)) continue;
      const ok = await this.fill(id).catch(() => false);
      if (ok) done++;
      else if (this.find(id)?.filled_at) failed++;
      await (this.o.sleep ?? Bun.sleep)(c.platform === "instagram" ? 2500 : 1200);
    }
    this.logLine(`SpokPay CRM import: profile data read for ${done} lead(s)${failed ? `, ${failed} couldn't be read` : ""}.`, failed ? "info" : "ok");
    void this.flush();
  }

  /** Until a CRM import's background reads end. */
  async imported(): Promise<void> {
    await this.importing;
  }

  // ---------- Reach and Edit (the lead's detail) ----------

  /** The one way to contact them (the CRM's Reach). An email or WhatsApp Reach is also what Send message writes to,
   *  typed: never replaced by one found later. "" clears the Reach (the email and number stay). */
  setReach(id: string, kind: string, value: string): string | null {
    const c = this.find(id);
    if (!c) return "No such lead.";
    if (!isReachKind(kind)) return "Pick Email, Discord, WhatsApp or Instagram.";
    if (!value.trim()) {
      delete c.reach;
      this.touch();
      return null;
    }
    // the username shown for an ID they have is that ID
    const raw = kind === "discord" ? typedDiscord(c, value) : value;
    const why = reachError(kind, raw);
    if (why) return why;
    const v = normalizeReach(kind, raw);
    c.reach = { kind, value: v };
    if (kind === "email") {
      c.email = v;
      c.email_source = "typed";
      c.email_manual = true;
      this.seen.add(`email:${v}`);
    }
    if (kind === "whatsapp") {
      c.whatsapp = v.replace(/\D/g, "");
      c.whatsapp_manual = true;
    }
    this.touch();
    return null;
  }

  /** Edit: name, handle, bio and links typed by hand (kept over anything read later). */
  editLead(id: string, b: Record<string, unknown>): string | null {
    const c = this.find(id);
    if (!c) return "No such lead.";
    const typed = new Set(c.edited ?? []);
    if (typeof b.name === "string") {
      const n = b.name.trim();
      if (!n) return "The name can't be empty.";
      if (n !== c.name) {
        c.name = n.slice(0, 200);
        typed.add("name");
      }
    }
    if (typeof b.handle === "string") {
      const h = b.handle.trim().replace(/^@+/, "");
      const next = h ? `@${h}`.slice(0, 100) : null;
      if ((next ?? "").replace(/^@/, "") !== (c.handle ?? "").replace(/^@/, "")) {
        c.handle = next;
        typed.add("handle");
      }
    }
    if (typeof b.description === "string") {
      const d = b.description.trim() || null;
      if (d !== (c.description ?? null)) {
        c.description = d ? d.slice(0, 5000) : null;
        typed.add("description");
      }
    }
    if (typeof b.links === "string") {
      const ls = parseLinks(b.links);
      const same = ls.length === c.links.length && ls.every((l, i) => l.url === c.links[i]!.url && (l.label ?? null) === (c.links[i]!.label ?? null));
      if (!same) {
        c.links = ls.slice(0, 50);
        typed.add("links");
      }
    }
    if (typed.size) c.edited = [...typed];
    // The bio or links typed: the contacts they give read again (typed ones stay).
    if (typeof b.description === "string" || typeof b.links === "string") refreshContacts(c);
    this.touch();
    return null;
  }

  /** Add contact (a card's): a way to contact them typed by hand, on any channel. An email or a WhatsApp number is also
   *  what Send message writes to; none is ever replaced by one found later. */
  addContact(id: string, kind: string, value: string): string | null {
    const c = this.find(id);
    if (!c) return "No such lead.";
    if (!isReachKind(kind)) return "Pick Email, WhatsApp, Discord or Instagram.";
    const t = typedContact(kind, value);
    if (t.error) return t.error;
    if (kind === "email") return this.setEmail(id, t.value);
    if (kind === "whatsapp") {
      c.whatsapp = t.value.replace(/\D/g, "");
      c.whatsapp_manual = true;
    } else {
      // One typed per channel: a new one replaces the one typed before.
      c.contacts = [{ kind, value: t.value, source: "typed", manual: true }, ...(c.contacts ?? []).filter((x) => !(x.manual && x.kind === kind))];
    }
    this.touch();
    return null;
  }

  // ---------- Discord usernames ----------

  /** The last run that looked usernames up on Discord. Hub does no more of those: it's only the record. */
  discordNamesRun(): DiscordNamesRun | null {
    return this.data.discordNames ?? null;
  }

  /** The usernames Persons already has for the leads' Discord IDs that miss theirs. Nothing is asked of Discord. */
  matchDiscordNames(): ReturnType<Collector["importDiscordNames"]> {
    const names: Record<string, string> = {};
    for (const c of this.data.creators)
      for (const id of discordIds(c)) {
        const name = c.discord_names?.[id] ? "" : knownUsername(this.o.persons.discordKnown(id));
        if (name) names[id] = name;
      }
    return this.importDiscordNames(names);
  }

  /** Usernames found elsewhere, kept for the IDs leads have. Nothing is asked of anyone, a different username already
   *  saved stays (a conflict), and the last run's record isn't touched: these aren't its results. */
  async importDiscordNames(raw: unknown): Promise<{ status: number; error: string } | { done: DiscordNamesImport }> {
    if (this.disposing) return { status: 409, error: "Hub is closing." };
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { status: 400, error: 'Give {"names": {"<user ID>": "<username>"}}.' };
    const done: DiscordNamesImport = { saved: [], unchanged: [], skipped: [], conflicts: [] };
    const wrote: { c: CreatorRecord; id: string }[] = [];
    for (const [id, value] of Object.entries(raw)) {
      if (!isUserId(id)) {
        done.skipped.push({ id, why: "not a Discord user ID (17-20 digits)" });
        continue;
      }
      const { name, why } = importedUsername(value);
      if (!name) {
        done.skipped.push({ id, why });
        continue;
      }
      const leads = this.data.creators.filter((c) => discordIds(c).includes(id));
      if (!leads.length) {
        done.skipped.push({ id, why: "no lead has this ID" });
        continue;
      }
      const who = leads.map((c) => c.handle || c.name).join(", ");
      const others = [...new Set(leads.flatMap((c) => c.discord_names?.[id] ?? []))].filter((n) => n !== name);
      if (others.length) {
        done.conflicts.push({ id, username: name, saved: others.join(", "), who });
        continue;
      }
      const missing = leads.filter((c) => !c.discord_names?.[id]);
      for (const c of missing) {
        c.discord_names = { ...c.discord_names, [id]: name };
        wrote.push({ c, id });
      }
      (missing.length ? done.saved : done.unchanged).push({ id, username: name, who });
    }
    if (!wrote.length) return { done };
    this.touch();
    if (await this.flush()) return { done };
    for (const { c, id } of wrote) {
      const { [id]: _, ...rest } = c.discord_names ?? {};
      if (Object.keys(rest).length) c.discord_names = rest;
      else delete c.discord_names;
    }
    this.touch();
    return { status: 500, error: "Couldn't save state.json: no username was imported." };
  }

  // ---------- templates and Send message ----------

  saveTemplate(b: Record<string, unknown>): Template {
    const id = typeof b.id === "string" && b.id ? b.id : `t_${Date.now().toString(36)}`;
    const t: Template = { id, name: String(b.name ?? "").trim() || "Untitled", description: String(b.description ?? ""), subject: String(b.subject ?? ""), body: String(b.body ?? ""), ...(typeof b.place === "string" ? { place: b.place } : {}) };
    const i = this.templates.findIndex((x) => x.id === id);
    if (i >= 0) this.templates[i] = { ...this.templates[i]!, ...t };
    else this.templates.splice(Math.max(0, this.templates.length - 1), 0, t);
    this.templates = loadTemplates(templatesToSave(this.templates));
    this.writeSide("templates.json", templatesToSave(this.templates));
    this.touch();
    return this.templates.find((x) => x.id === id)!;
  }

  deleteTemplate(id: string): void {
    this.templates = loadTemplates(templatesToSave(this.templates.filter((t) => t.id !== id)));
    this.writeSide("templates.json", templatesToSave(this.templates));
    this.touch();
  }

  /** The message for a creator: the channels it can go on (and to whom), the template filled, the CRM's guards.
   *  `byTemplate`: the template was just picked, so its Persons place (if it has one) replaces `placeWord`. */
  compose(id: string, templateId: string, channelId: string, kind = "", remember = false, placeWord = "", byTemplate = false): unknown | null {
    const c = this.find(id);
    if (!c) return null;
    const places = this.o.persons.places();
    // No default template: the one asked for, else the one picked last, else none (an empty message, Blank's).
    // Opening it (nothing picked in it yet) on a lead whose last message wasn't sent: that message, as it was written.
    const asked = kind === "email" ? "gmail" : kind;
    const un = !templateId && !channelId && !placeWord && !byTemplate && c.contacted?.unsent && (!asked || asked === c.contacted.unsent.via) ? c.contacted.unsent : null;
    const t = this.templates.find((x) => x.id === (un?.template || templateId)) ?? this.templates.find((x) => x.id === this.data.settings.lastTemplate) ?? null;
    const from = t ?? BLANK_TEMPLATE;
    // the template's Persons place ("Robux Paradise" → that store, SpokPay's → SpokPay; Blank and most of the user's own:
    // none); an older saved template's is found by its name once, then kept in templates.json
    const tp = t ? templatePlace(t, places) : { place: "", found: false };
    if (t && tp.found && places.length) {
      t.place = tp.place;
      this.writeSide("templates.json", templatesToSave(this.templates));
    }
    // where in Persons they go: a template just picked with a place, else the place asked for (picked by hand, or the
    // composer's as it was), else the template's when it opens (the one picked last), else the place picked last, else SpokPay
    const word = un?.place || (byTemplate && tp.place) || placeWord || tp.place;
    const place = places.find((x) => x.value === word) ?? places.find((x) => x.value === this.data.settings.lastPlace) ?? places.find((x) => x.value === DEFAULT_PLACE) ?? places[0] ?? { value: DEFAULT_PLACE, label: "SpokPay", section: "spokpay" as const };
    const sectionName = SECTION_LABEL[place.section];
    this.keepPlaces();
    // a template or channel the user picked in the composer is where the next one opens (kept in state.json: PC and phone)
    if (remember) {
      let moved = false;
      if (templateId && this.templates.some((x) => x.id === templateId) && this.data.settings.lastTemplate !== templateId) {
        this.data.settings.lastTemplate = templateId;
        moved = true;
      }
      if (channelId && this.o.persons.channels(place.section).some((x) => x.id === channelId) && this.data.settings.lastChannel !== channelId) {
        this.data.settings.lastChannel = channelId;
        moved = true;
      }
      if (placeWord && place.value === placeWord && this.data.settings.lastPlace !== placeWord) {
        this.data.settings.lastPlace = placeWord;
        moved = true;
      }
      if (moved) this.save();
    }
    // Every way the picked Persons place can write to them: its connections (Gmail, WhatsApp, Discord, Instagram), each with
    // who they are there (the email, the number, the Reach's Discord ID or Instagram handle); a kind Creators has no
    // connection for is still listed, with why it can't send.
    // who they are on each kind: their email, number, Discord user ID or username, Instagram handle (as the card shows)
    const toOf = (k: SendKind): string => (k === "gmail" ? (c.email ?? "") : k === "whatsapp" ? (c.whatsapp ?? "") : sendToOf(c, k));
    const live = this.o.persons.channels(place.section, place.value);
    // Collector's default of a kind (Settings › Connections), else the place's own (Persons › Neobux's Gmail; a store's,
    // else the Stores section's): what opens on that kind, before the channel picked last or the first signed in
    const collectorDefaults = new Set(this.o.persons.channels().filter((y) => y.default === true).map((y) => y.id));
    const isDefault = (id: string): boolean => collectorDefaults.has(id);
    const isPlaceDefault = (id: string): boolean => live.some((y) => y.id === id && y.placeDefault === true);
    const rank = (id: string): number => (isDefault(id) ? 0 : isPlaceDefault(id) ? 1 : 2);
    const chans = [
      ...live,
      ...SEND_KINDS.filter((k) => !live.some((x) => x.kind === k)).map((k) => ({ id: `none-${k}`, kind: k, label: SEND_LABEL[k], account: null, connected: false, missing: true })),
    ]
      .sort((a, b) => SEND_KINDS.indexOf(a.kind) - SEND_KINDS.indexOf(b.kind) || rank(a.id) - rank(b.id))
      .map((ch) => {
        const to = un && ch.kind === un.via ? un.to : toOf(ch.kind);
        const why =
          "missing" in ch
            ? `Persons › ${sectionName} has no ${SEND_APP[ch.kind]}: add one there (${sectionName} › Connections).`
            : !ch.connected
              ? `The ${"conn" in ch && ch.conn ? ch.conn : `${sectionName} ${SEND_APP[ch.kind]}`} isn't signed in (Persons › ${sectionName}).`
              : !to
                ? NO_TO[ch.kind]
                : "";
        return { id: ch.id, kind: ch.kind, label: ch.label, account: ch.account, connected: ch.connected, to, why, conn: ("conn" in ch && ch.conn) || `${sectionName} ${SEND_APP[ch.kind]}` };
      });
    const want: SendKind | "" = kind === "email" || kind === "gmail" ? "gmail" : (SEND_KINDS as readonly string[]).includes(kind) ? (kind as SendKind) : "";
    const reachKind: SendKind | "" = c.reach ? (c.reach.kind === "email" ? "gmail" : c.reach.kind) : "";
    // Collector's default of the kind first, signed in or not (it says why): never another one in its place; else the
    // place's default of it (signed in or not, the same), else the first signed in
    const defaultOf = (k: SendKind): (typeof chans)[number] | undefined => chans.find((x) => x.kind === k && isDefault(x.id)) ?? chans.find((x) => x.kind === k && isPlaceDefault(x.id));
    const byKind = (k: SendKind | ""): (typeof chans)[number] | undefined => (k ? (defaultOf(k) ?? chans.find((x) => x.kind === k && x.connected) ?? chans.find((x) => x.kind === k)) : undefined);
    const lastId = this.data.settings.lastChannel ?? "";
    const lastKindNow = lastId ? this.o.persons.channels().find((y) => y.id === lastId)?.kind : undefined;
    // the channel picked last, unless Collector or the place has a default of that kind now
    const lastDefault = lastKindNow ? defaultOf(lastKindNow) : undefined;
    const valid = (x: (typeof chans)[number]): boolean => x.connected && !!x.to && !sendToError(x.kind === "gmail" ? "email" : x.kind, x.to);
    const pick = chans.find((x) => x.id === (un?.channel || channelId)) ?? byKind(un ? (un.via as SendKind) : want) ?? composeChannel(chans, valid, {
      // the lead's ways of contact in the card's order (the Reach first): the To it opens on
      theirs: [...new Set([...(reachKind ? [reachKind] : []), ...contactsOf(c).map((x): SendKind => (x.kind === "email" ? "gmail" : x.kind))])].filter((k) => !!toOf(k)),
      last: lastDefault?.id ?? lastId,
      lastKind: lastKindNow,
    });
    const shown = (x: (typeof chans)[number]): string => (x.kind === "discord" ? shownDiscord(c, x.to) : x.to);
    const who = { name: c.name, handle: (c.handle ?? "").replace(/^@/, "") };
    const guard = pick && pick.connected ? this.o.persons.guard(pick.id, pick.to) : null;
    if (guard && (c.contacted?.unsure || c.contacted?.unsent?.unsure) && !guard.already?.startsWith(MAYBE_WENT)) guard.already = [MAYBE_WENT, guard.already].filter(Boolean).join(" ");
    return {
      id,
      name: c.name,
      templates: this.templates.map((x) => ({ id: x.id, name: x.name, description: x.description, builtin: !!x.builtin, place: x.place ?? "" })),
      template: t?.id ?? "",
      // (the fields show a Discord ID's username; Send takes it back to the ID)
      channels: chans.map((x) => ({ ...x, to: shown(x) })),
      places: places.map((x) => ({ value: x.value, label: x.label, section: x.section })),
      place: place.value,
      placeLabel: place.label,
      channel: pick?.id ?? "",
      kind: pick?.kind ?? "gmail",
      to: pick ? shown(pick) : "",
      subject: pick && pick.kind !== "gmail" ? "" : un ? un.subject : fillTemplate(from.subject, who),
      text: un ? un.text : fillTemplate(from.body, who),
      guard,
      contacted: c.contacted ?? null,
    };
  }

  /** Persons' places and the channels that sent for each, as last seen: what a composer opened before Persons went
   *  down still knows. */
  private seenPlaces: PersonsPlace[] = [];
  private seenChannels = new Map<string, Channel[]>();
  private keepPlaces(): void {
    if (!this.o.persons.up()) return;
    this.seenPlaces = this.o.persons.places();
    for (const sec of new Set(this.seenPlaces.map((x) => x.section))) this.seenChannels.set(sec, this.o.persons.channels(sec));
  }

  /** A real send, on the user's click: through Persons (the creator becomes a person in the place picked, the message is
   *  in their chat). A mistake in the form changes nothing. Any other failure (`recorded`) sends nothing and still moves
   *  the lead to Sent, with why, and makes the person there: the message waits in their chat, else on the lead.
   *  `notice` says what happened. */
  async send(b: Record<string, unknown>): Promise<SendAnswer> {
    const c = this.find(String(b.id ?? ""));
    if (!c) return { ok: false, error: "No such creator." };
    const channel = String(b.channel ?? "");
    const up = this.o.persons.up();
    this.keepPlaces();
    // (an older phone's "creators": that list is gone, SpokPay's the place then)
    const placeWord = typeof b.place === "string" && b.place && b.place !== "creators" ? b.place : DEFAULT_PLACE;
    const place = this.seenPlaces.find((x) => x.value === placeWord);
    if (!place) return { ok: false, error: up ? "That place isn't in Persons any more: pick where they go." : "Persons isn't up." };
    const sectionName = SECTION_LABEL[place.section];
    const ch = (this.seenChannels.get(place.section) ?? []).find((x) => x.id === channel) ?? (up ? this.o.persons.refused?.(channel, place.section) : null);
    if (!ch) {
      const k = channel.replace(/^none-/, "");
      return { ok: false, error: (SEND_KINDS as readonly string[]).includes(k) ? `Persons › ${sectionName} has no ${SEND_APP[k as SendKind]}: add one there (${sectionName} › Connections).` : "Pick where it goes." };
    }
    const typedTo = String(b.to ?? "").trim();
    const to = ch.kind === "discord" ? typedDiscord(c, typedTo) : typedTo;
    const text = String(b.text ?? "").trim();
    const subject = String(b.subject ?? "").trim();
    if (!to) return { ok: false, error: TYPE_TO[ch.kind] };
    const bad = sendToError(ch.kind === "gmail" ? "email" : ch.kind, to);
    if (bad) return { ok: false, error: bad };
    if (!text) return { ok: false, error: "The message is empty." };
    if (ch.kind === "gmail" && !subject) return { ok: false, error: "Add a subject." };
    const g = this.o.persons.guard(ch.id, to);
    if (g.justSent) return { ok: false, error: "Just sent to them: wait a couple of minutes before another." };
    let r: SendOutcome;
    try {
      r = await this.o.persons.send({ rec: c, channel: ch.id, to, subject, text, place: place.value });
    } catch (e) {
      // nobody knows how far it got
      r = { ok: false, unsure: true, error: whyNot(e) };
    }
    if (!r.ok && r.form) return { ok: false, error: r.error ?? "Not sent." };
    const error = r.ok ? "" : whyNot(r.error);
    const template = typeof b.template === "string" ? b.template : "";
    const cur = this.find(String(b.id));
    if (cur) {
      const at = new Date().toISOString();
      const was = cur.contacted;
      const there = { person: r.person ?? null, ...(r.ok || r.person ? { place: place.value, placeLabel: place.label } : {}) };
      // one that may have gone is only in their chat, where Retry asks first (else here, said so when it's opened)
      const unsent: Unsent | null = r.unsure && r.held ? null : { channel: ch.id, via: ch.kind, to, subject, text, template, place: place.value, ...(r.unsure ? { unsure: true } : {}) };
      if (r.ok) cur.contacted = { at, via: ch.kind, to, ...there };
      // one that went stays as it is (the message that didn't is kept beside it)
      else if (was && !was.error) cur.contacted = unsent ? { ...was, unsent } : was;
      // (an earlier try that may have gone still may have)
      else cur.contacted = { at, via: ch.kind, to, ...there, error, ...(r.unsure || was?.unsure ? { unsure: true } : {}), ...(unsent ? { unsent } : {}) };
      if (ch.kind === "gmail" && !cur.email) {
        cur.email = to.toLowerCase();
        cur.email_source = "typed";
        cur.email_manual = true;
      }
      if (ch.kind === "whatsapp" && !cur.whatsapp) {
        cur.whatsapp = whatsappDigits(to);
        cur.whatsapp_manual = true;
      }
      // a Discord ID or Instagram handle typed here is kept as their Reach when they have none
      if ((ch.kind === "discord" || ch.kind === "instagram") && !cur.reach) cur.reach = { kind: ch.kind, value: normalizeReach(ch.kind, to) };
    }
    if (template) this.data.settings.lastTemplate = template;
    this.data.settings.lastChannel = ch.id;
    this.data.settings.lastPlace = place.value;
    const what = `${ch.kind === "gmail" ? "email" : SEND_APP[ch.kind]} to ${c.name} (${to})`;
    const person = r.person ? { person: r.person } : {};
    if (r.ok) {
      this.logLine(`SENT ${what}; they're in Persons › ${place.label}.`, "ok");
      return { ok: true, ...person, notice: `Sent to ${c.name}. They're in Persons › ${place.label}.` };
    }
    const why = /[.!?]$/.test(error) ? error : `${error}.`;
    this.logLine(`NOT SENT${r.unsure ? " (it may have gone)" : ""} ${what}: ${why} ${r.person ? `They're in Persons › ${place.label}.` : "They aren't in Persons."}`, "error");
    const inSent = !!cur && listOf(cur) === "sent";
    const where = r.person ? `They're in ${inSent ? "Sent and in " : ""}Persons › ${place.label}` : `They're ${inSent ? "in Sent, but not" : "not"} in Persons`;
    const next = r.unsure ? ": check the chat before sending it again." : r.held ? ", with the message to retry." : `. ${cur ? "Send message on them starts with this message." : ""}`;
    return { ok: false, recorded: true, error, ...person, ...(r.unsure ? { unsure: true } : {}), notice: `${r.unsure ? "May not have been sent" : "Not sent"}: ${why} ${where}${next}`.trim() };
  }

  // ---------- sessions ----------

  async setSession(platform: string, cookie: string): Promise<string | null> {
    if (platform !== "instagram") return "Only Instagram takes a session.";
    const c = cookie.trim().replace(/^cookie:\s*/i, "");
    const parts = c.includes("=") ? c : `sessionid=${c}`;
    if (!/(^|;\s*)sessionid=[^;]{10,}/.test(parts)) return "That has no sessionid: paste sessionid=…; ds_user_id=… from instagram.com's cookies.";
    let account: string | null = null;
    if (!this.o.offline) {
      try {
        const ig = this.o.instagram ? this.o.instagram({ cookie: parts }) : (new Instagram(this.o.fetch, { cookie: parts }) as unknown as InstagramClient);
        account = (await ig.whoami())?.username ?? null;
      } catch {
        account = null;
      }
      if (!account) return "Instagram didn't accept that session (signed out or expired). Copy fresh cookies and try again.";
    }
    this.sessions.instagram = { cookie: parts, savedAt: Date.now(), account };
    this.writeSide("sessions.json", this.sessions);
    this.logLine(`Instagram session saved${account ? ` (@${account})` : ""}.`, "ok");
    return null;
  }

  clearSession(platform: string): void {
    if (platform === "instagram") delete this.sessions.instagram;
    this.writeSide("sessions.json", this.sessions);
    this.touch();
  }

  dispose(): void {
    this.updates.dispose();
    this.disposing = true;
    for (const l of this.live.values()) l.stop = true;
  }
}

/** What a finished run's notification says: "Collector: done — 7 new leads for “term”", then how it ended. */
export function runNote(r: { n: number; query: string; label: string; stopped: boolean; failed: string; target: number; known: number }): { title: string; body: string } {
  const leads = r.n === 0 ? "no new leads" : `${r.n} new lead${r.n === 1 ? "" : "s"}`;
  const how = r.failed ? "stopped on an error" : r.stopped ? "stopped" : "done";
  const title = `Collector: ${how} — ${leads} for “${r.query}”`;
  const known = r.known ? ` ${r.known} already collected, passed over.` : "";
  const body = r.failed
    ? `${r.label}: ${r.failed}`
    : r.stopped
      ? `${r.label}: stopped before the target (${r.target}).${known}`
      : r.n === 0
        ? `${r.label}: try another term or a wider Last upload.${known}`
        : r.target > 0 && r.n >= r.target
          ? `${r.label}: the target (${r.target}) is in.${known}`
          : `${r.label}: no more for this term.${known}`;
  return { title, body };
}

const bodyOf = (call: Call): Record<string, unknown> => (typeof call.body === "object" && call.body !== null && !Array.isArray(call.body) ? (call.body as Record<string, unknown>) : {});
const queryOf = (call: Call, k: string): string => call.query.find(([key]) => key === k)?.[1] ?? "";

export async function collectorRoute(c: Collector, call: Call): Promise<Reply | null> {
  const at = `${call.method} ${call.path.slice(2).join("/")}`;
  // the view, as the phone asks for it (lean=1: only what changed since the one it has; phoneview.ts) or whole
  const view = (): unknown => (queryOf(call, "lean") === "1" ? c.phoneView(queryOf(call, "have")) : queryOf(call, "delta") === "1" ? c.windowView(queryOf(call, "have")) : c.view());
  switch (at) {
    case "GET ":
      return ok(view() as never);
    case "GET unread":
      // The tab's count (finished runs not looked at yet), read every few seconds by the window: no view built.
      // `creators`: how many, so the owner's other PCs know this one's Collector is the one with them (net's tabrelay.ts).
      return ok({ rev: c.rev, unread: c.data.unseen, creators: c.data.creators.length });
    case "POST seen":
      c.markSeen();
      return ok({ rev: c.rev, unread: 0 });
    case "GET creator": {
      const d = c.detail(queryOf(call, "id"));
      return d ? ok(d as never) : err(404, "No such creator");
    }
    case "POST settings":
      c.setSettings(bodyOf(call));
      return ok(view() as never);
    case "POST start": {
      // With a platform: that run's own platform, term, target and Last upload (the settings stay as they are: a script
      // starts a run on each platform without racing on them). Without one (the window's Collect): the fields given are
      // saved to the settings first, and the run is the settings'.
      const b = bodyOf(call);
      const own = b.platform !== undefined;
      if (!own && Object.keys(b).length) c.setSettings(b);
      const why = own ? c.start(b) : c.start();
      if (why) return err(why.startsWith("No such platform") || why.startsWith("Last upload") ? 400 : 409, why);
      return ok(view() as never);
    }
    case "POST stop": {
      const p = bodyOf(call).platform;
      if (p !== undefined && !PLATFORMS.includes(p as CreatorPlatform)) return err(400, `No such platform: pick ${PLATFORMS.join(", ")}.`);
      await c.stop(p as CreatorPlatform | undefined);
      return ok(view() as never);
    }
    case "POST restrict": {
      const b = bodyOf(call);
      const why = c.restrict(String(b.id ?? ""), b.restricted !== false);
      if (why) return err(404, why);
      return ok(view() as never);
    }
    case "POST nocontact": {
      const b = bodyOf(call);
      const why = c.setNoContact(String(b.id ?? ""), b.nocontact !== false);
      if (why) return err(404, why);
      return ok(view() as never);
    }
    case "POST bigdogs": {
      const b = bodyOf(call);
      const why = c.setBigDogs(String(b.id ?? ""), b.bigdogs !== false);
      if (why) return err(404, why);
      return ok(view() as never);
    }
    case "POST approve": {
      const b = bodyOf(call);
      const r = c.approve(String(b.id ?? ""), b.approved !== false, typeof b.to === "string" ? b.to : undefined);
      if (r.error) return err(r.error === "No such lead." ? 404 : 409, r.error);
      return ok(view() as never);
    }
    case "POST sent": {
      const b = bodyOf(call);
      const r = c.markSent(String(b.id ?? ""), b);
      if (r.error) return err(r.error === "No such lead." ? 404 : 409, r.error);
      return ok(view() as never);
    }
    case "POST note": {
      const b = bodyOf(call);
      const why = c.setNote(String(b.id ?? ""), String(b.note ?? ""));
      if (why) return err(404, why);
      return ok({ ok: true });
    }
    case "POST partnership": {
      const b = bodyOf(call);
      const why = c.setPartnership(String(b.id ?? ""), String(b.value ?? ""), typeof b.name === "string" ? b.name : "");
      if (why) return err(400, why);
      return ok((c.detail(String(b.id)) ?? {}) as never);
    }
    case "POST partnership-rest": {
      const why = c.restFrom(bodyOf(call));
      if (why) return err(400, why);
      return ok({ sweep: c.data.partnershipSweep ?? null } as never);
    }
    case "POST remove":
      c.remove(String(bodyOf(call).id ?? ""));
      return ok(view() as never);
    case "POST email": {
      const b = bodyOf(call);
      const why = c.setEmail(String(b.id ?? ""), String(b.email ?? ""));
      if (why) return err(400, why);
      return ok((c.detail(String(b.id)) ?? {}) as never);
    }
    case "POST fill": {
      const id = String(bodyOf(call).id ?? "");
      await c.fill(id);
      await c.picsNow(id);
      const d = c.detail(id);
      return d ? ok(d as never) : err(404, "No such creator");
    }
    case "POST contact": {
      const b = bodyOf(call);
      const why = c.addContact(String(b.id ?? ""), String(b.kind ?? ""), String(b.value ?? ""));
      if (why) return err(400, why);
      return ok(view() as never);
    }
    case "POST update":
    case "POST update-stop":
    case "POST update-dismiss": {
      const b = bodyOf(call);
      const list = UPDATE_LISTS.find((l) => l === b.list);
      if (!list) return err(400, "Pick Available, Approved, Big Dogs, Sent, No Contact or Restricted.");
      const why = at === "POST update" ? c.startUpdate(list, b.again === true) : c.endUpdate(list, at === "POST update-stop");
      if (why) return err(409, why);
      return ok(view() as never);
    }
    case "GET updates":
      return ok(c.updated(Number(queryOf(call, "since") || NaN)) as never);
    case "POST reach": {
      const b = bodyOf(call);
      const why = c.setReach(String(b.id ?? ""), String(b.kind ?? ""), String(b.value ?? ""));
      if (why) return err(400, why);
      return ok((c.detail(String(b.id)) ?? {}) as never);
    }
    case "POST add": {
      const b = bodyOf(call);
      const r = await c.addByUrl(String(b.url ?? ""), typeof b.email === "string" ? b.email : undefined);
      if (r.error || !r.id) return err(r.error?.startsWith("Not added") ? 409 : 400, r.error ?? "Not added.");
      return ok({ ...(c.detail(r.id) ?? {}), existed: !!r.existed } as never);
    }
    case "POST import-crm": {
      const b = bodyOf(call);
      try {
        return ok((await c.importCrm(typeof b.status === "string" && b.status.trim() ? b.status : "Has Contact")) as never);
      } catch (e) {
        return err(409, errText(e));
      }
    }
    case "GET discord-names":
      return ok({ run: c.discordNamesRun() } as never);
    case "POST discord-names/import": {
      const r = await c.importDiscordNames(bodyOf(call).names);
      return "done" in r ? ok(r.done as never) : err(r.status, r.error);
    }
    case "POST discord-names": {
      const r = await c.matchDiscordNames();
      return "done" in r ? ok(r.done as never) : err(r.status, r.error);
    }
    case "POST edit": {
      const b = bodyOf(call);
      const why = c.editLead(String(b.id ?? ""), b);
      if (why) return err(400, why);
      return ok((c.detail(String(b.id)) ?? {}) as never);
    }
    case "GET export": {
      const which = queryOf(call, "which") === "approved" ? "approved" : "available";
      return ok({ text: exportText(c.data, which), count: c.data.creators.filter((x) => listOf(x) === which).length });
    }
    case "GET avatar":
      return avatarReply(c.avatars, join(c.dir, "avatars-sized"), queryOf(call, "id"), queryOf(call, "max"));
    case "GET templates":
      return ok({ templates: c.templates, last: c.data.settings.lastTemplate } as never);
    case "POST template":
      return ok({ template: c.saveTemplate(bodyOf(call)), templates: c.templates } as never);
    case "POST template-delete":
      c.deleteTemplate(String(bodyOf(call).id ?? ""));
      return ok({ templates: c.templates } as never);
    case "GET compose": {
      const d = c.compose(queryOf(call, "id"), queryOf(call, "template"), queryOf(call, "channel"), queryOf(call, "kind"), queryOf(call, "remember") === "1", queryOf(call, "place"), queryOf(call, "bytemplate") === "1");
      return d ? ok(d as never) : err(404, "No such creator");
    }
    case "POST send": {
      const r = await c.send(bodyOf(call));
      // a failure that was recorded is an answer for those who know it (`recorded`); an older phone, which reads any
      // answer as sent, gets it as an error
      if (!r.ok && !(r.recorded && bodyOf(call).recorded === true)) return err(409, r.notice ?? r.error ?? "Not sent");
      return ok(r as never);
    }
    case "POST session": {
      const b = bodyOf(call);
      const why = await c.setSession(String(b.platform ?? ""), String(b.cookie ?? ""));
      if (why) return err(400, why);
      return ok(view() as never);
    }
    case "POST session-clear":
      c.clearSession(String(bodyOf(call).platform ?? ""));
      return ok(view() as never);
  }
  return err(404, "No such Collector route");
}

/** Where Send message's To opens when nothing was asked for (pure: tested). The channel picked last when the lead has
 *  someone valid there (an email, a number, a Discord user…); else the lead's best way of contact that can send (the
 *  card's order, `theirs`); a lead with no contact at all opens on the channel picked last; one whose contacts can't
 *  send yet (the connection isn't signed in) still opens on the best one, with its value and why; then any channel. */
export function composeChannel<C extends { id: string; kind: SendKind; connected: boolean; to: string }>(chans: C[], valid: (x: C) => boolean, o: { theirs: SendKind[]; last: string; lastKind?: SendKind | undefined }): C | null {
  const lastOf = (ok: (x: C) => boolean): C | undefined => (o.last ? (chans.find((x) => x.id === o.last && ok(x)) ?? (o.lastKind ? chans.find((x) => x.kind === o.lastKind && ok(x)) : undefined)) : undefined);
  const byKind = (k: SendKind): C | undefined => chans.find((x) => x.kind === k && x.connected) ?? chans.find((x) => x.kind === k);
  const best = o.theirs.map((k) => chans.find((x) => x.kind === k && valid(x))).find(Boolean);
  const none = o.theirs.length === 0;
  return lastOf(valid) ?? best ?? (none ? lastOf((x) => x.connected) : o.theirs[0] ? byKind(o.theirs[0]) : undefined) ?? chans.find((x) => x.connected && x.to) ?? chans.find((x) => x.connected) ?? chans[0] ?? null;
}

/** A started engine's own work (not offline): the older leads' checks a minute in, an update a restart cut goes on. */
export function startCollector(c: Collector, offline: boolean): void {
  if (offline) return;
  setTimeout(() => void c.checkOlderLeads(), CHECK_START_MS);
  setTimeout(() => c.resumeUpdates(), RESUME_MS);
}

/** Hub is closing: the run stops (no news of it), and what's not on disk yet goes there. */
export async function stopCollector(c: Collector): Promise<void> {
  c.dispose();
  await c.stop();
  await c.flush();
}
