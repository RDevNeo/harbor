// What Collector's screens draw, computed once for the PC window and the phone (GET v1/collector): the settings, the
// sources (with why one can't run), the run (one line while it goes, its leads), and every lead as a simple card:
// picture, name and handle, platform, profile link, email (and where it came from), the 3 newest videos, Restricted / No Contact / Big Dogs.
import { avatarKey } from "./avatar-key.ts";
import { CONTACT_LABEL, contactHref, contactsOf, contactText, dedupeContacts } from "./lib/contacts.ts";
import { discordIds, shownDiscord } from "./lib/discord-names.ts";
import { compactCount, dayAgo, dayLabel } from "./lib/format.ts";
import { historyView, runId } from "./lib/history.ts";
import { partnershipView, type PartnershipView } from "./lib/partnerships.ts";
import { MARK_LABEL, MARK_VIA, markStart, markTo, type MarkVia } from "./lib/marksent.ts";
import { brandOf, linkTitle, linksText, REACH_META, reachDrafts, reachHref, reachStart } from "./lib/reach.ts";
import type { UpdateList, UpdateView } from "./lib/update.ts";
import { GAP_CHOICES, listOf, PLATFORM_LABEL, APPROVE_PLACE, type ApproveTo, type SortMode, type CollectorData, type CreatorPlatform, type CreatorRecord, type ReachKind, type RunState } from "./lib/types.ts";

export { compactCount as compact } from "./lib/format.ts";

export interface SourceInfo {
  value: CreatorPlatform;
  label: string;
  available: boolean;
  /** Why not, when it isn't; how it searches, when it is. */
  why: string;
  note: string;
}

export interface SessionInfo {
  platform: "instagram";
  label: string;
  connected: boolean;
  account: string | null;
  savedAt: number;
  /** It's Hub's Instagram (Settings › Connections, imported from the browser), used while Collector has none of its own:
   *  nothing to remove here. */
  hub?: boolean;
  /** What it's for and how to get it. */
  help: string;
}

export interface VideoView {
  url: string;
  title: string;
  /** The thumbnail's cached copy on the PC (null until fetched); `thumbId` for the phone. */
  thumbPath: string | null;
  thumbId: string | null;
}

export interface RowView {
  /** "<platform>:<platform_id>". */
  id: string;
  name: string;
  /** "@handle" (or "" when the platform gave none). */
  handle: string;
  platform: string;
  url: string;
  /** The profile URL without its scheme ("youtube.com/@x"). */
  short: string;
  /** The picture's cached copy on the PC (null until fetched), `avatarId` for the phone. */
  avatarPath: string | null;
  avatarId: string | null;
  email: string;
  /** "typed", "YouTube About", "linktr.ee/x"… */
  emailSource: string;
  videos: VideoView[];
  restricted: boolean;
  /** Moved to No Contact by the user (no way to reach them): in No Contact, not Available. */
  nocontact: boolean;
  /** When it was moved there (ISO, "" not there): No Contact's order. */
  nocontactAt: string;
  /** In Big Dogs (more than 900k followers): not Available. */
  bigdogs: boolean;
  /** When it was moved there (ISO, "" not there): Big Dogs' order. */
  bigdogsAt: string;
  /** Approved in the review bar: in Approved, not Available. */
  approved: boolean;
  /** A message reached them (Collector's Send message, or Persons): in Sent. */
  sent: boolean;
  /** When the newest one went, or failed (ISO, "" never): Sent's order. */
  sentAt: string;
  /** "Email · 27 Nov 2026", "TikTok · …", "Discord · not sent · …" after a try that failed ("" never written to). */
  sentLine: string;
  /** The channel of that line ("gmail", "whatsapp", "discord", "instagram", "tiktok"; "" never written to): its mark. */
  sentVia: string;
  /** The line is of a try that failed. */
  sentFailed: boolean;
  /** Where Approve put them: "Neobux" (the Persons list), "" (the Approved list alone, or not approved). */
  approvedTo: string;
  /** Approved's line: "Neobux · 27 Nov 2026", "Approved · …" (the list alone); "" not approved. */
  approvedLine: string;
  /** "youtube", "tiktok", "instagram": the lists' platform filter. */
  platformKey: string;
  /** When it came into its list (ISO, "" unknown: listAt): Sort's Newest / Oldest first. */
  listAt: string;
  /** Followers (YouTube subscribers count as followers): the lists' Sort (null: hidden or unknown). */
  subs: number | null;
  /** The Reach kind picked in the detail ("email", "discord", "whatsapp", "instagram"), "" when none: its icon on the card. */
  reach: string;
  /** As shown: a Discord ID as its username when known. */
  reachValue: string;
  /** Every way to contact them, best first (typed, then found: email, WhatsApp, Instagram, Discord): the card's
   *  contact line shows the first and the others' marks. */
  contacts: ContactView[];
  /** The card's mark: "Partner: Rox Store" ("found"), "Possible partner: …" ("possible"), "" for anything else; and
   *  every partner's name (the filter box matches them). */
  partner: string;
  partnerTone: "found" | "possible" | "";
  partners: string[];
}

export interface ContactView {
  /** "email", "whatsapp", "discord", "instagram". */
  kind: string;
  /** As shown: "a@b.com", "+55 11 98765-4321", "discord.gg/x", "@handle". */
  text: string;
  value: string;
  /** "YouTube About", "linktr.ee/x", "typed"… */
  source: string;
  /** Where it opens ("" for an email: copied, and a Discord username). */
  href: string;
  /** "WhatsApp +55 11 98765-4321 · from YouTube About". */
  tip: string;
}

/** At most this many rows: every lead that isn't Restricted, then the newest Restricted ones up to it. */
const ROWS_MAX = 2000;

/** The phone's id for a lead's picture: another one when Update replaced it at its address (phones keep them by id). */
const avatarId = (c: CreatorRecord): string | null => (c.avatar_url ? `${avatarKey(c.avatar_url)}${c.avatar_rev ? `-${c.avatar_rev.toString(36)}` : ""}` : null);


/** Sent's line: the channel a message went on. */
const SENT_VIA: Record<string, string> = { gmail: "Email", whatsapp: "WhatsApp", discord: "Discord", instagram: "Instagram", tiktok: "TikTok" };

/** The lists' Sort menu (every list: Available, Approved, Big Dogs, Sent, No Contact, Restricted): followers (YouTube
 *  subscribers count as followers), the default first; then when they came into the list (RowView.listAt). */
export const SORT_CHOICES: { value: SortMode; label: string; group: number }[] = [
  { value: "followers-desc", label: "Followers (high → low)", group: 0 },
  { value: "followers-asc", label: "Followers (low → high)", group: 0 },
  { value: "newest", label: "Newest first", group: 1 },
  { value: "oldest", label: "Oldest first", group: 1 },
];

/** When a lead came into the list it's in (ISO; "" unknown): sent, moved to No Contact or Big Dogs, approved; collected
 *  for Available and Restricted. Sort's Newest / Oldest first goes by it. */
export function listAt(c: CreatorRecord): string {
  switch (listOf(c)) {
    case "sent":
      return c.contacted?.at ?? "";
    case "nocontact":
      return c.nocontact ?? "";
    case "bigdogs":
      return c.bigdogs ?? "";
    case "approved":
      return c.approved?.at ?? "";
    default:
      return c.captured_at ?? "";
  }
}

/** The review bar's "Approve to" choices (the CRM's "Approve to [column]"). */
export const APPROVE_CHOICES: { value: ApproveTo; label: string; tip: string }[] = [
  { value: "list", label: "Approved list only", tip: "Out of Available, into Approved" },
  { value: "neobux", label: "Persons › Neobux", tip: "Also adds them there; sends nothing" },
];

const day = (iso: string): string => dayLabel(iso);

const notSent = (c: CreatorRecord): string => (!c.contacted?.error ? "" : c.contacted.unsure ? "may not have been sent" : "not sent");

/** The detail's line of the last message: what went, when and to whom; a failed try's why. Where they are in Persons. */
function contactedLine(c: CreatorRecord): string {
  const ct = c.contacted;
  if (!ct) return "";
  const what = SENT_WHAT[ct.via] ?? "a message";
  const to = ct.via === "discord" ? shownDiscord(c, ct.to) : ct.to;
  if (ct.manual) return `Marked as sent: ${SENT_VIA[ct.via] ?? ct.via} on ${day(ct.at)}${to ? ` to ${to}` : ""}, written to outside Hub${ct.placeLabel ? ` (Persons › ${ct.placeLabel})` : ""}`;
  if (!ct.error) return `Sent ${what} on ${day(ct.at)} to ${to}${ct.placeLabel ? ` (Persons › ${ct.placeLabel})` : ""}`;
  return `${ct.unsure ? "May not have been sent" : "Not sent"}: ${ct.error} ${ct.person ? `(Persons › ${ct.placeLabel || "SpokPay"})` : "(not in Persons)"}`;
}

export function creatorRow(c: CreatorRecord, pic: (url: string | null) => string | null, now = Date.now()): RowView {
  const handle = c.handle ? (c.handle.startsWith("@") ? c.handle : `@${c.handle}`) : "";
  const url = c.profile_url ?? "";
  const pv = partnershipView(c.partnership, now);
  return {
    id: `${c.platform}:${c.platform_id}`,
    name: c.name,
    handle,
    platform: PLATFORM_LABEL[c.platform as CreatorPlatform] ?? c.platform,
    url,
    short: url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""),
    avatarPath: pic(c.avatar_url),
    avatarId: avatarId(c),
    email: c.email ?? "",
    emailSource: c.email ? (c.email_manual ? "typed" : (c.email_source ?? "")) : "",
    videos: (c.recent_videos ?? []).slice(0, 3).map((v) => ({
      url: v.url,
      title: v.title ?? "",
      thumbPath: pic(v.thumbnail_url),
      thumbId: v.thumbnail_url ? avatarKey(v.thumbnail_url) : null,
    })),
    restricted: !!c.restricted,
    nocontact: listOf(c) === "nocontact",
    nocontactAt: listOf(c) === "nocontact" ? (c.nocontact ?? "") : "",
    bigdogs: listOf(c) === "bigdogs",
    bigdogsAt: listOf(c) === "bigdogs" ? (c.bigdogs ?? "") : "",
    approved: listOf(c) === "approved",
    sent: listOf(c) === "sent",
    sentAt: c.contacted?.at ?? "",
    sentLine: c.contacted ? [SENT_VIA[c.contacted.via] ?? "Sent", notSent(c), day(c.contacted.at)].filter(Boolean).join(" · ") : "",
    sentFailed: !!c.contacted?.error,
    sentVia: c.contacted?.via ?? "",
    approvedTo: c.approved ? (APPROVE_PLACE[c.approved.to]?.label ?? "") : "",
    approvedLine: c.approved ? `${APPROVE_PLACE[c.approved.to]?.label ?? "Approved"} · ${day(c.approved.at)}` : "",
    platformKey: c.platform,
    listAt: listAt(c),
    subs: c.subscriber_count ?? null,
    reach: c.reach?.kind ?? "",
    reachValue: c.reach?.kind === "discord" ? shownDiscord(c, c.reach.value) : (c.reach?.value ?? ""),
    contacts: dedupeContacts(contactsOf(c).map((x) => (x.kind === "discord" ? { ...x, value: shownDiscord(c, x.value) } : x))).map((x) => {
      // (a Discord ID with a username is that username from here on: shown, and copied as any username)
      const text = contactText(x);
      return { kind: x.kind, text, value: x.value, source: x.source, href: contactHref(x) ?? "", tip: `${CONTACT_LABEL[x.kind]} ${text} · ${x.source === "typed" ? "typed" : `from ${x.source}`}` };
    }),
    partner: pv.mark,
    partnerTone: pv.mark && (pv.state === "found" || pv.state === "possible") ? pv.state : "",
    partners: pv.names,
  };
}

export interface StatView {
  /** "users", "video", "eye", "heart". */
  icon: string;
  value: string;
  label: string;
}

export interface DetailVideo extends VideoView {
  /** "yesterday · 22K views". */
  meta: string;
  short: boolean;
}

export interface DetailLink {
  title: string;
  url: string;
  /** brandOf's key: "discord", "instagram", "youtube", "tiktok", "twitch", "x", "whatsapp", "email", "link". */
  brand: string;
  color: string;
}

/** A lead's detail (the CRM's creator profile dialog): everything Collector gathered, plus Reach and Edit. */
export interface DetailView extends RowView {
  hasContact: boolean;
  /** Only the tiles with data: YouTube subscribers, videos, views; TikTok followers, videos, likes; Instagram followers, posts. */
  stats: StatView[];
  /** The 3 newest, newest first. */
  recent: DetailVideo[];
  bio: string;
  /** The search term that found them ("" when not recorded). */
  foundVia: string;
  /** The search result that led to them. */
  foundVideo: string;
  reachKind: ReachKind;
  /** Each Reach kind's field: the saved value, else what Collector found. */
  drafts: Record<ReachKind, string>;
  /** The usernames shown for the Discord IDs they have: in the Reach field each is its ID (kept on Save, sent to). */
  discordNames: string[];
  /** The Reach's action button ("Send email", "Send WhatsApp", "Open in Discord", "Open Instagram") and where the
   *  non-message ones open. */
  reachSend: string;
  reachHref: string;
  links: DetailLink[];
  /** "Open channel" (YouTube) or "Open profile". */
  openLabel: string;
  /** "Sent an email on 3 Nov 2026 to a@b.c" (a WhatsApp, Discord or Instagram message); "Not sent: <why>
   *  (Persons › Shark Store)" (or "May not have been sent: …") after a try that failed. */
  contacted: string;
  /** Edit's fields as they are. */
  edit: { name: string; handle: string; bio: string; links: string };
  /** The Quick note (private). */
  note: string;
  /** Whether they promote a store or a brand: its line, where it was found, what the user set. */
  partnership: PartnershipView;
  /** "Approved on 3 Nov 2026" / "… and added to Persons › Neobux", "" when not approved. */
  approvedNote: string;
  /** Mark as sent (written to by hand outside Hub) can be used: never written to, or only a failed try. */
  canMark: boolean;
  /** In Sent by a mark made by hand: Unmark sent takes it back. */
  marked: boolean;
  /** Mark as sent's channels in order (TikTok, Discord, Email, WhatsApp, Instagram) with who it'd be to ("" unknown), and
   *  the one it opens on (the Reach's, else TikTok). */
  markChannels: { via: MarkVia; label: string; to: string }[];
  markVia: MarkVia;
  /** Persons' places Mark as sent can add them to (the engine's detail fills them in; Neobux is picked first). */
  markPlaces?: { value: string; label: string; section: string }[];
  /** The place picked first (Neobux; "" when Persons has none). */
  markPlace?: string;
}

const SENT_WHAT: Record<string, string> = { gmail: "an email", whatsapp: "a WhatsApp message", discord: "a Discord message", instagram: "an Instagram message", tiktok: "a TikTok message" };

const STAT_LABELS: Record<string, [string, string, string, string]> = {
  youtube: ["Subscribers", "Videos", "Views", "eye"],
  tiktok: ["Followers", "Videos", "Likes", "heart"],
  instagram: ["Followers", "Posts", "Views", "eye"],
};

export function creatorDetail(c: CreatorRecord, pic: (url: string | null) => string | null, now = Date.now()): DetailView {
  const row = creatorRow(c, pic, now);
  const L = STAT_LABELS[c.platform] ?? STAT_LABELS.youtube!;
  const stats: StatView[] = [];
  if (c.subscriber_count !== null && c.subscriber_count !== undefined) stats.push({ icon: "users", value: compactCount(c.subscriber_count), label: L[0] });
  if (c.video_count !== null && c.video_count !== undefined) stats.push({ icon: "video", value: compactCount(c.video_count), label: L[1] });
  if (c.view_count !== null && c.view_count !== undefined) stats.push({ icon: L[3], value: compactCount(c.view_count), label: L[2] });
  const recent = (c.recent_videos ?? []).slice(0, 3).map(
    (v): DetailVideo => ({
      url: v.url,
      title: v.title ?? "",
      thumbPath: pic(v.thumbnail_url),
      thumbId: v.thumbnail_url ? avatarKey(v.thumbnail_url) : null,
      meta: [dayAgo(v.published_at, now), v.view_count !== null && v.view_count !== undefined ? `${compactCount(v.view_count)} views` : ""].filter(Boolean).join(" · "),
      short: !!v.is_short,
    }),
  );
  const kind = reachStart(c);
  const drafts = reachDrafts(c);
  const href = c.reach ? reachHref(c.reach) : null;
  return {
    ...row,
    platformKey: c.platform,
    hasContact: !!(c.email || c.whatsapp || c.reach || row.contacts.length),
    stats,
    recent,
    bio: c.description ?? "",
    foundVia: c.discovered_via ?? "",
    foundVideo: c.found_video ?? "",
    reachKind: kind,
    drafts: { ...drafts, discord: shownDiscord(c, drafts.discord) },
    discordNames: discordIds(c).flatMap((id) => c.discord_names?.[id] ?? []),
    reachSend: c.reach ? REACH_META[c.reach.kind].send : "",
    reachHref: href ?? "",
    links: c.links.map((l) => {
      const b = brandOf(l);
      return { title: linkTitle(l), url: l.url, brand: b.key, color: b.color };
    }),
    openLabel: c.platform === "youtube" ? "Open channel" : "Open profile",
    contacted: contactedLine(c),
    edit: { name: c.name, handle: c.handle ?? "", bio: c.description ?? "", links: linksText(c.links) },
    note: c.note ?? "",
    partnership: partnershipView(c.partnership, now),
    approvedNote: row.approved && c.approved ? `Approved on ${day(c.approved.at)}${row.approvedTo ? ` and added to Persons › ${row.approvedTo}` : ""}` : "",
    canMark: !c.contacted || !!c.contacted.error,
    marked: !!c.contacted?.manual,
    markChannels: MARK_VIA.map((via) => {
      const to = markTo(c, via);
      return { via, label: MARK_LABEL[via], to: via === "discord" ? shownDiscord(c, to) : to };
    }),
    markVia: markStart(c),
  };
}

export interface ViewExtras {
  sources: SourceInfo[];
  sessions: SessionInfo[];
  /** Persons can send (a signed-in Gmail or WhatsApp there). */
  canSend: boolean;
  /** Each list's update, going or ended, and how far the leads here are (GET updates?since=). */
  updates: Partial<Record<UpdateList, UpdateView>>;
  seq: number;
}

/** The leads the lists show, newest first (the view's `creators`, in its order): every lead that isn't Restricted (never
 *  capped: Sent, No Contact, Big Dogs and Approved are often the oldest), and the newest Restricted ones while the rows
 *  stay under ROWS_MAX. Only the newest of Restricted can be missing from the rows; the counts are over every lead. */
export function listedCreators(d: CollectorData): CreatorRecord[] {
  const all = d.creators;
  let open = 0;
  for (const c of all) if (!c.restricted) open++;
  let room = Math.max(0, ROWS_MAX - open);
  const out: CreatorRecord[] = [];
  for (let i = all.length - 1; i >= 0; i--) {
    const c = all[i]!;
    if (!c.restricted) out.push(c);
    else if (room > 0) {
      out.push(c);
      room--;
    }
  }
  return out;
}

/** How many leads each list has, over every lead (not only the rows shown). */
export function listCounts(d: CollectorData): Record<ReturnType<typeof listOf>, number> {
  const n = { available: 0, approved: 0, restricted: 0, sent: 0, nocontact: 0, bigdogs: 0 };
  for (const c of d.creators) n[listOf(c)]++;
  return n;
}

/** A run as the view has it: what it searches, how far it is, its line while it goes, how it ended after. */
function runView(run: RunState, now: number) {
  return {
    id: runId(run.startedAt),
    running: run.running,
    label: run.label,
    platform: run.platform,
    query: run.query,
    found: run.found,
    target: run.target,
    known: run.known,
    line: run.running ? run.line : "",
    status: run.status,
    ids: run.ids,
    elapsed: Math.max(0, Math.round(((run.running ? now : run.endedAt || now) - run.startedAt) / 1000)),
  };
}

/** `made`: the rows of listedCreators(d) already built (engine.ts keeps them while their lead doesn't change). */
export function buildView(d: CollectorData, rev: number, x: ViewExtras, pic: (url: string | null) => string | null, now = Date.now(), made?: RowView[]): unknown {
  const run = d.run;
  const rows = made ?? listedCreators(d).map((c) => creatorRow(c, pic, now));
  return {
    rev,
    settings: d.settings,
    sources: x.sources,
    sessions: x.sessions,
    canSend: x.canSend,
    updates: x.updates,
    seq: x.seq,
    gaps: GAP_CHOICES,
    run: run ? runView(run, now) : null,
    /** The runs going now, one per platform at most, oldest first (`run` is one of them while any goes). */
    active: Object.values(d.active ?? {})
      .filter((r) => r.running)
      .sort((a, b) => a.startedAt - b.startedAt)
      .map((r) => runView(r, now)),
    counts: listCounts(d),
    approveTo: APPROVE_CHOICES,
    sorts: SORT_CHOICES,
    unseen: d.unseen,
    /** History: every search run by day, newest first (the run going now on top). */
    history: historyView(d, now),
    creators: rows,
  };
}
