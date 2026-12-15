// Collector (the Lead Collector userscript, RDevNeo/spok-lead-collector, moved into Hub): the records it keeps.
// A lead is what the user sees: picture, profile link, handle, platform, an email when there is one, the 3 newest
// videos, and whether it's Restricted (kept out of Available). The record stays the userscript's, field for field (one
// JSON object per line is what SpokPayCRM → Creators → Import parses: influencers/src/lib/leadImport.ts, platform +
// platform_id + name required), so Copy JSONL and Send message (Persons) carry everything along.
import { parseNames, parseNamesRun, type DiscordNamesRun } from "./discord-names.ts";
import { refreshContacts } from "./contacts.ts";
import { backfillRuns, parseRuns, type RunRecord } from "./history.ts";
import { parsePartnership, type Partnership } from "./partnerships.ts";
import { parseJobs, type UpdateJobs } from "./update.ts";

export interface RecentVideo {
  video_id: string;
  title: string | null;
  url: string;
  thumbnail_url: string | null;
  published_at: string | null;
  view_count: number | null;
  is_short: boolean;
}

export interface CreatorLink {
  label: string | null;
  url: string;
  /** Where it was found ("bio", "linktr.ee/x"); absent for the platform's own link list. */
  source?: string;
}

/** A message Send message couldn't send, as it was written: the composer opens on it again. */
export interface Unsent {
  channel: string;
  /** The channel's kind ("discord"), when that connection is gone. */
  via: string;
  to: string;
  subject: string;
  text: string;
  template: string;
  place: string;
  /** It may have gone (and isn't in their chat in Persons). */
  unsure?: boolean;
}

/** The last message to a lead from Send message (sent, or tried and failed) or Persons (only ones that went): what puts
 *  them in Sent. One that went is never replaced by a failed try; the next one that goes replaces either. */
export interface Contacted {
  at: string;
  /** Why it wasn't sent (a failed try); absent when it went. */
  error?: string;
  /** The failed try may have gone. */
  unsure?: boolean;
  /** A failed try's message (not one that may have gone and is in their chat), also kept beside an earlier message that went. */
  unsent?: Unsent;
  /** "gmail", "whatsapp", "discord", "instagram"; "tiktok" only when marked by hand. */
  via: string;
  to: string;
  /** The person it made (or joined) in Persons; null for a failed try that couldn't (Persons wasn't up). */
  person: string | null;
  /** Where in Persons: "creators" (also when absent), "spokpay", "neobux", "personal" or "store:<id>"; and its name then. */
  place?: string;
  placeLabel?: string;
  /** Marked as sent by the user (Mark as sent, `POST sent`): written to by hand outside Hub, nothing sent from here.
   *  `via` may then also be "tiktok" (the platform's own DMs). */
  manual?: boolean;
  /** What the mark replaced (a failed try's record, Restricted): Unmark puts it back. */
  before?: { contacted: Contacted | null; restricted?: boolean };
}

export interface CreatorRecord {
  platform: string;
  platform_id: string;
  name: string;
  handle: string | null;
  profile_url: string | null;
  avatar_url: string | null;
  /** When Update found another picture at the same address (the phone keeps pictures by their id, which this is part
   *  of). Hub's own: never exported. */
  avatar_rev?: number;
  /** null when the channel hides it: never 0 for "hidden". Followers on Instagram/TikTok. */
  subscriber_count: number | null;
  /** Videos (YouTube, TikTok) or posts (Instagram). */
  video_count: number | null;
  /** Views (YouTube) or likes (TikTok). */
  view_count: number | null;
  description: string | null;
  links: CreatorLink[];
  country: string | null;
  discovered_via: string;
  captured_at: string;
  /** Omitted (not empty) when the sweep never read the feed: the CRM reads [] as "no uploads". */
  recent_videos?: RecentVideo[];
  // Hub's own, past the userscript's record:
  email?: string | null;
  /** "YouTube About", "Instagram bio", "linktr.ee/x", "site x.com.br/contato", "typed". */
  email_source?: string | null;
  /** Typed by hand: never replaced by one found later. */
  email_manual?: boolean;
  /** Every way to contact them found (bio, links, link-in-bio pages) or typed (Add contact), each with where it came
   *  from: lib/contacts.ts. The email and the WhatsApp number also keep their own fields (Send writes to those). */
  contacts?: Contact[];
  /** A WhatsApp number their bio or links give (digits, country code first). */
  whatsapp?: string | null;
  last_upload_at?: string | null;
  /** When the record was last read (the capture). */
  updated_at?: string | null;
  /** The video in the search results that led to them (its URL). */
  found_video?: string | null;
  contacted?: Contacted | null;
  /** Restricted by the user: kept (never collected again) but never shown in Available. */
  restricted?: boolean;
  /** No Contact, set by the user (ISO, when): they have no way to be reached. Kept (never collected again), never in
   *  Available; out of Approved and Restricted (each move takes it out of the others). A send still makes it Sent. */
  nocontact?: string;
  /** In Big Dogs (ISO, when it moved there): more than 900k followers and Brazilian (lib/bigdogs.ts). Kept (never collected again),
   *  never in Available; out of Approved, No Contact and Restricted (each move takes it out of the others). */
  bigdogs?: string;
  /** When the Big Dogs rule routed it (ISO): it's routed once, so moving it out by hand sticks. */
  bigdogs_routed?: string;
  /** Put in Big Dogs by the user (`POST bigdogs`), not the rule: the rule never moves it out (lib/bigdogs.ts). */
  bigdogs_hand?: boolean;
  /** When the small-leads rule (fewer than 250 followers, lib/small.ts) restricted it, or it left Restricted by hand
   *  (ISO): it's routed once, so moving it back by hand sticks. */
  small_routed?: string;
  /** The one way to contact them the user picked in the lead's detail (its icon shows on the card). Only ever typed. */
  reach?: Reach | null;
  /** The WhatsApp number was typed (Reach): never replaced by one found later. */
  whatsapp_manual?: boolean;
  /** Fields typed in the detail's Edit ("name", "handle", "description", "links"): a later read never replaces them. */
  edited?: string[];
  /** When opening the detail last filled missing data (bio, counts, videos' views and dates) from the platform. */
  filled_at?: string | null;
  /** Brought in from elsewhere rather than found by a run ("SpokPay CRM · Has Contact"). */
  imported_from?: string;
  /** Approved in the detail's review bar: out of Available, into Approved (still never collected again). */
  approved?: Approved | null;
  /** The detail's Quick note: private, never exported. */
  note?: string;
  /** Whether they promote a store or a brand now (lib/partnerships.ts): found by a check, or set by the user. Hub's
   *  own: not in the note, never exported. */
  partnership?: Partnership;
  /** Discord user ID → username (lib/discord-names.ts): shown in the ID's place, which stays the value kept and sent to.
   *  Hub's own: never exported. */
  discord_names?: Record<string, string>;
}

/** Where Approve sends a lead: Approved alone ("list": the review bar's; they reach Persons with their first message,
 *  in the place it pitches for), or Approved and Persons › Neobux ("neobux"), no message sent. "persons" (Persons ›
 *  Creators, a list that's gone since 2026-12-07) is read as "list". */
export type ApproveTo = "list" | "neobux";
export const APPROVE_TO: readonly ApproveTo[] = ["list", "neobux"];
/** An Approve target as kept or asked for: "persons" (Creators, gone) is the Approved list alone. */
export const approveTo = (x: unknown): ApproveTo | null => (x === "persons" ? "list" : APPROVE_TO.includes(x as ApproveTo) ? (x as ApproveTo) : null);
/** The Persons place each Approve target adds the lead to (Persons' parsePlace words), and its name. */
export const APPROVE_PLACE: Record<ApproveTo, { place: string; label: string } | null> = {
  list: null,
  neobux: { place: "neobux", label: "Neobux" },
};
export interface Approved {
  at: string;
  to: ApproveTo;
  /** The person in Persons, when Approve added them there (Neobux; Creators until it went). */
  person: string | null;
}

/** A way to contact a creator: the channel, its value ("a@b.com", "+5511987654321", "discord.gg/x" / a user ID / a
 *  username, "@handle"), where it was found ("YouTube About", "linktr.ee/x", "typed"); typed ones are never replaced. */
export type ContactKind = ReachKind;
export interface Contact {
  kind: ContactKind;
  value: string;
  source: string;
  manual?: boolean;
}

/** The CRM's Reach (creator-contacts.ts): one operator-owned way to contact a creator. */
export type ReachKind = "email" | "discord" | "whatsapp" | "instagram";
export const REACH_KINDS: readonly ReachKind[] = ["email", "discord", "whatsapp", "instagram"];
export interface Reach {
  kind: ReachKind;
  value: string;
}

export type CreatorPlatform = "instagram" | "tiktok" | "youtube";
export const PLATFORMS: readonly CreatorPlatform[] = ["instagram", "tiktok", "youtube"];

export interface Settings {
  platform: CreatorPlatform;
  query: string;
  /** Days without an upload/post before a creator is dropped; 0 = any time. */
  gapDays: number;
  /** Stop-at count (0 = everything the source gives). */
  target: number;
  /** Send message opens on the template picked (or sent with) last… */
  lastTemplate: string;
  /** …and on the channel picked last (a Persons connection id: its kind and its account), when the lead
   *  has someone there. */
  lastChannel?: string;
  /** …and in the Persons place picked last ("creators", "store:<id>"…): where Send puts them. */
  lastPlace?: string;
  /** Mark as sent's Persons place picked last ("" = Don't add to Persons; unset = never picked: Neobux). */
  lastMarkPlace?: string;
  /** The review bar's "Approve to", the last one picked. */
  approveTo: ApproveTo;
  /** The lists' Sort: followers high → low (the default) or low → high. */
  sort: SortMode;
  /** The lists' "Show only — platforms" ([] = every platform). */
  platforms: CreatorPlatform[];
}

/** Followers (YouTube subscribers count as followers), high → low or low → high; or when each lead came into the list
 *  it's in (sent, moved, approved; collected for Available and Restricted), newest or oldest first. Every list. */
export type SortMode = "followers-desc" | "followers-asc" | "newest" | "oldest";
export const SORT_MODES: readonly SortMode[] = ["followers-desc", "followers-asc", "newest", "oldest"];

export interface RunState {
  running: boolean;
  /** What runs: "YouTube", "Instagram", "TikTok". */
  label: string;
  platform: CreatorPlatform;
  query: string;
  startedAt: number;
  endedAt: number;
  status: string;
  found: number;
  target: number;
  considered: number;
  dropped: number;
  /** Already collected (or already in Persons): passed over. */
  known: number;
  /** The leads this run kept (record ids), in the order found: the Collector page's results. */
  ids: string[];
  /** What it's doing now, one line. */
  line: string;
  /** The Last upload window it runs with (days, 0 any time): History keeps it. */
  gapDays?: number;
}

export interface LogLine {
  at: number;
  text: string;
  /** "ok", "drop", "skip", "info", "error". */
  tone: string;
}

/** The platforms left alone after they refused a read (until when, how many times). `doneRules`/`doneAt`: what the old
 *  one-time background check of older leads did (it's gone: the daily update checks partnerships), kept as read. */
export interface PartnershipSweep {
  doneRules: number;
  doneAt?: string;
  rest?: Partial<Record<CreatorPlatform, { until: string; times: number; why: string }>>;
}

export interface CollectorData {
  v: 2;
  settings: Settings;
  creators: CreatorRecord[];
  /** Every identity key ever collected (ids, handles, linked profiles, emails): Clear and Remove keep them. */
  seen: string[];
  /** The last run started (or, once it ended while others go on, the newest of those): what an older client follows. */
  run: RunState | null;
  /** The runs going now, one per platform at most (runs on different platforms go at once); absent: none. `run` is
   *  one of them while any goes. */
  active?: Partial<Record<CreatorPlatform, RunState>>;
  log: LogLine[];
  /** Runs that finished since the user last looked at the Collector tab (PC or phone): the tab's count. */
  unseen: number;
  /** Every finished run (History), oldest first (lib/history.ts). */
  runs: RunRecord[];
  partnershipSweep?: PartnershipSweep;
  /** The last run of POST discord-names. */
  discordNames?: DiscordNamesRun;
  /** Each list's last update, going or ended (lib/update.ts); kept with the leads, so what's done and what's saved agree. */
  updates?: UpdateJobs;
  /** When the last daily update began (ISO): the next one a day after it. */
  dailyUpdateAt?: string;
}

export const GAP_CHOICES: { value: number; label: string }[] = [
  { value: 7, label: "7 days" },
  { value: 14, label: "14 days" },
  { value: 30, label: "30 days" },
  { value: 90, label: "90 days" },
  { value: 0, label: "Any time" },
];

export const PLATFORM_LABEL: Record<CreatorPlatform, string> = { instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube" };

export function defaultSettings(): Settings {
  return { platform: "youtube", query: "", gapDays: 14, target: 20, lastTemplate: "", approveTo: "list", sort: "followers-desc", platforms: [] };
}

export function defaultData(): CollectorData {
  return { v: 2, settings: defaultSettings(), creators: [], seen: [], run: null, log: [], unseen: 0, runs: [] };
}

/** A "Show only — platforms" choice: known platforms, once each, in the usual order; anything else is "all" ([]). */
export function normalizePlatforms(v: unknown): CreatorPlatform[] {
  const got = Array.isArray(v) ? v.filter((x): x is CreatorPlatform => PLATFORMS.includes(x as CreatorPlatform)) : [];
  const out = (["youtube", "tiktok", "instagram"] as const).filter((p) => got.includes(p));
  return out.length === 3 ? [] : out;
}

export function normalizeTarget(v: unknown): number {
  const n = Math.floor(Number(String(v ?? "").replace(/[^\d]/g, "")));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 5000) : 0;
}

/**
 * Whatever the file holds, as data this version understands (v1's Servers dropped, unknown fields dropped, bad ones
 * defaulted). Every creator stays; the daily update's leftovers (its state, each record's history and error) go.
 */
export function migrate(raw: unknown): CollectorData {
  const d = defaultData();
  if (!raw || typeof raw !== "object") return d;
  const r = raw as Record<string, unknown>;
  const s = (r.settings ?? {}) as Record<string, unknown>;
  const t = s.targets && typeof s.targets === "object" ? (s.targets as Record<string, unknown>).creators : s.target;
  d.settings = {
    platform: PLATFORMS.includes(s.platform as CreatorPlatform) ? (s.platform as CreatorPlatform) : d.settings.platform,
    query: typeof s.query === "string" ? s.query : "",
    gapDays: GAP_CHOICES.some((c) => c.value === s.gapDays) ? (s.gapDays as number) : d.settings.gapDays,
    target: t === undefined ? d.settings.target : normalizeTarget(t),
    lastTemplate: typeof s.lastTemplate === "string" ? s.lastTemplate : "",
    ...(typeof s.lastChannel === "string" && s.lastChannel ? { lastChannel: s.lastChannel } : {}),
    ...(typeof s.lastPlace === "string" && s.lastPlace ? { lastPlace: s.lastPlace } : {}),
    ...(typeof s.lastMarkPlace === "string" ? { lastMarkPlace: s.lastMarkPlace } : {}),
    approveTo: approveTo(s.approveTo) ?? "list",
    sort: SORT_MODES.includes(s.sort as SortMode) ? (s.sort as SortMode) : "followers-desc",
    platforms: normalizePlatforms(s.platforms),
  };
  d.creators = Array.isArray(r.creators)
    ? (r.creators.filter((c) => c && typeof c === "object" && typeof (c as CreatorRecord).platform_id === "string" && typeof (c as CreatorRecord).platform === "string") as CreatorRecord[]).map((c) => ({
        ...c,
        links: Array.isArray(c.links) ? c.links.filter((l) => l && typeof l.url === "string") : [],
      }))
        .map((c) => {
          // Reach and Edit came later: absent on older records, a bad one dropped.
          const { reach, edited, ...rest } = c;
          const okReach = reach && typeof reach === "object" && REACH_KINDS.includes(reach.kind) && typeof reach.value === "string" && reach.value.trim();
          const okEdited = Array.isArray(edited) ? edited.filter((f): f is string => typeof f === "string") : [];
          return { ...rest, ...(okReach ? { reach: { kind: reach.kind, value: reach.value.trim() } } : {}), ...(okEdited.length ? { edited: okEdited } : {}) };
        })
        .map((c) => {
          // Approve and the Quick note came later: a bad one dropped.
          const { approved, note, ...rest } = c;
          const okApproved = approved && typeof approved === "object" && typeof approved.at === "string";
          return {
            ...rest,
            ...(okApproved ? { approved: { at: approved.at, to: approveTo(approved.to) ?? "list", person: typeof approved.person === "string" ? approved.person : null } } : {}),
            ...(typeof note === "string" && note.trim() ? { note } : {}),
          };
        })
        .map((c) => {
          // Contacts came later: an older lead's are found once in what it already keeps (its bio and links), nothing
          // fetched; a bad entry dropped.
          const { contacts, ...rest } = c;
          if (!Array.isArray(contacts)) {
            const out: CreatorRecord = { ...rest };
            refreshContacts(out);
            return out;
          }
          const ok = contacts.filter((x) => x && typeof x === "object" && REACH_KINDS.includes(x.kind) && typeof x.value === "string" && x.value.trim() && typeof x.source === "string").map((x) => ({ kind: x.kind, value: x.value.trim(), source: x.source, ...(x.manual ? { manual: true } : {}) }));
          return { ...rest, contacts: ok };
        })
        .map((c) => {
          // The partnership came later: absent on older records (not checked), a bad one dropped.
          const { partnership, ...rest } = c;
          const ok = parsePartnership(partnership);
          return { ...rest, ...(ok ? { partnership: ok } : {}) };
        })
        .map((c) => {
          const { discord_names, ...rest } = c;
          const ok = parseNames(discord_names);
          return { ...rest, ...(ok ? { discord_names: ok } : {}) };
        })
        .map((c) => {
          const { history: _h, update_error: _e, ...rest } = c as CreatorRecord & { history?: unknown; update_error?: unknown };
          return rest;
        })
    : [];
  d.seen = Array.isArray(r.seen) ? r.seen.filter((k): k is string => typeof k === "string") : [];
  const runOf = (v: unknown): RunState | null => {
    const run = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
    return run && run.tab !== "servers" ? ({ known: 0, platform: "youtube", line: "", ...run, ids: Array.isArray(run.ids) ? run.ids.filter((x) => typeof x === "string") : [] } as unknown as RunState) : null;
  };
  d.run = runOf(r.run);
  // (files from before runs went at once have none)
  if (r.active && typeof r.active === "object") {
    const active: NonNullable<CollectorData["active"]> = {};
    for (const p of PLATFORMS) {
      const x = runOf((r.active as Record<string, unknown>)[p]);
      if (x?.running && x.platform === p) active[p] = d.run?.running && d.run.startedAt === x.startedAt ? d.run : x;
    }
    if (Object.keys(active).length) d.active = active;
  }
  // a file from before runs went at once: its one run going is its platform's
  if (d.run?.running && PLATFORMS.includes(d.run.platform) && !d.active?.[d.run.platform]) d.active = { ...(d.active ?? {}), [d.run.platform]: d.run };
  d.log = Array.isArray(r.log) ? (r.log.filter((l) => l && typeof l === "object" && typeof (l as LogLine).text === "string") as LogLine[]) : [];
  d.unseen = typeof r.unseen === "number" && Number.isInteger(r.unseen) && r.unseen > 0 ? r.unseen : 0;
  // History came later: a file without it gets its runs rebuilt once from the leads (and the last run as saved).
  d.runs = Array.isArray(r.runs) ? parseRuns(r.runs) : backfillRuns(d.creators, d.run);
  const sw = r.partnershipSweep && typeof r.partnershipSweep === "object" ? (r.partnershipSweep as PartnershipSweep) : null;
  if (sw) {
    const rest: NonNullable<PartnershipSweep["rest"]> = {};
    for (const p of PLATFORMS) {
      const x = sw.rest?.[p];
      if (x && Number.isFinite(Date.parse(x.until)) && typeof x.times === "number") rest[p] = { until: x.until, times: x.times, why: String(x.why ?? "") };
    }
    d.partnershipSweep = { doneRules: Number(sw.doneRules) || 0, ...(typeof sw.doneAt === "string" ? { doneAt: sw.doneAt } : {}), ...(Object.keys(rest).length ? { rest } : {}) };
  }
  const names = parseNamesRun(r.discordNames);
  if (names) d.discordNames = names;
  const updates = parseJobs(r.updates);
  if (Object.keys(updates).length) d.updates = updates;
  if (typeof r.dailyUpdateAt === "string" && Number.isFinite(Date.parse(r.dailyUpdateAt))) d.dailyUpdateAt = r.dailyUpdateAt;
  return d;
}

/** The CRM's fields (and the email), as the record it imports. */
export function exportRecord(c: CreatorRecord): Record<string, unknown> {
  const { email_manual: _m, whatsapp: _w, contacts: _ct, updated_at: _u, contacted: _c, last_upload_at: _l, restricted: _r, nocontact: _nc, bigdogs: _bd, bigdogs_routed: _bdr, bigdogs_hand: _bdh, small_routed: _sr, found_video: _f, reach, whatsapp_manual: _wm, edited: _e, filled_at: _fa, imported_from: _if, approved: _a, note: _n, partnership: _p, discord_names: _dn, avatar_rev: _ar, ...rest } = c;
  const out: Record<string, unknown> = { ...rest, links: c.links.map(({ label, url }) => ({ label, url })) };
  // The CRM's own Reach columns (creators.reach_kind / reach_value).
  if (reach) {
    out.reach_kind = reach.kind;
    out.reach_value = reach.value;
  }
  if (!c.email) {
    delete out.email;
    delete out.email_source;
  }
  return out;
}

/** The list a lead is in: Restricted (kept out), else Sent (written to: a message that went, from Collector or Persons, or a try from Collector that failed), else
 *  No Contact (no way to reach them, set by the user), else Big Dogs (more than 900k followers), else Approved, else Available. */
export function listOf(c: CreatorRecord): "available" | "approved" | "restricted" | "sent" | "nocontact" | "bigdogs" {
  return c.restricted ? "restricted" : c.contacted ? "sent" : c.nocontact ? "nocontact" : c.bigdogs ? "bigdogs" : c.approved ? "approved" : "available";
}

/** Copy for the CRM: the Available leads (or the Approved ones) as JSONL, one complete record per line. */
export function exportText(d: CollectorData, which: "available" | "approved" = "available"): string {
  return d.creators
    .filter((c) => listOf(c) === which)
    .map((c) => JSON.stringify(exportRecord(c)))
    .join("\n");
}
