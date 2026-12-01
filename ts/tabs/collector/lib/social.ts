// TikTok and Instagram sweeps (the userscript's ttCollectCreators / igCollectCreators, from the engine): discovery
// searches the term for videos (TikTok's video search; Instagram's search page, reels first, on the user's session) and
// hands their creators in the order the platform ranked the videos; each new one is read (profile, 3 newest videos),
// dropped when it hasn't posted within the window, enriched (links, email) and kept. Same rules as YouTube: never twice,
// drops don't count. TikTok keeps only Brazilian creators: a video with nothing Portuguese about it is skipped unread,
// the rest are kept only when their video was made in Brazil (its page's `locationCreated`; a video that doesn't say
// passes only when TikTok itself tags it Portuguese).
import { handleKey } from "./identity.ts";
import { daysSince, formatUploadAge, type SeenText, type Stats } from "./sweep.ts";
import type { VideoText } from "./partnerships.ts";
import type { CreatorLink, CreatorRecord, RecentVideo } from "./types.ts";

export interface Profile {
  platform: "tiktok" | "instagram";
  platform_id: string;
  name: string;
  handle: string;
  profile_url: string;
  avatar_url: string | null;
  followers: number | null;
  posts: number | null;
  likes: number | null;
  bio: string | null;
  links: { label: string | null; url: string }[];
  email: string | null;
  country: string | null;
  last_post_at: string | null;
  recent: RecentVideo[];
  private: boolean;
  /** The newest videos' captions, for partnerships.ts; absent = not read. */
  texts?: VideoText[];
  /** False when the profile's links weren't in what was read (TikTok's embed page). */
  linksRead?: boolean;
  precision: "exact" | "rounded";
}

export interface Hit {
  handle: string;
  id?: string;
  name?: string;
  avatarUrl?: string | null;
  followers?: number | null;
  latestAt?: number | null;
  /** The search result (video or post) that led to them. */
  videoUrl?: string;
  /** TikTok: how Portuguese that video is ("clear": TikTok tags its caption or speech pt; "caption": its words read
   *  Portuguese); absent = nothing Portuguese. */
  pt?: "clear" | "caption";
}

export interface DiscoverOpts {
  stopped(): boolean;
  sleep(ms: number): Promise<void>;
  log(t: string): void;
  maxQueries?: number;
}

/** `strict`: a refusal anywhere in the read throws ("HTTP 429") instead of being made up for elsewhere (the crawler page,
 *  a profile without its videos): Update stops at it. */
export interface ProfileOpts {
  strict?: boolean;
}

export interface SocialClient {
  profile(handle: string, o?: ProfileOpts): Promise<Profile>;
  discover(query: string, o: DiscoverOpts): AsyncIterable<Hit[]>;
  /** Where a found video was made (an ISO country, "BR"; null when it doesn't say). A client that has it (TikTok)
   *  keeps only Brazilian creators. */
  madeIn?(videoUrl: string): Promise<string | null>;
}

export interface SocialSweepCtx {
  platform: "tiktok" | "instagram";
  client: SocialClient;
  query: string;
  target: number;
  gapDays: number;
  isKnown(keys: string[]): boolean;
  enrich(rec: CreatorRecord, bioSource: string, seen: SeenText): Promise<CreatorRecord>;
  add(rec: CreatorRecord): string | null;
  count(): number;
  stopped(): boolean;
  log(text: string, tone?: "ok" | "drop" | "skip" | "info" | "error"): void;
  progress(stats: Stats): void;
  sleep(ms: number): Promise<void>;
  now?(): number;
}

export const PROFILE_DELAY_MS = 1200;
/** Blocked reads in a row before the sweep gives the platform a rest (the CRM's refresh rule). */
export const BLOCKED_LIMIT = 5;

const LABEL = { tiktok: "TikTok", instagram: "Instagram" } as const;
/** A refusal (not a missing page): enough of these in a row and the sweep stops. */
export const isBlocked = (msg: string): boolean => /blocked|refused|429|401|403|captcha|verify|challenge/i.test(msg);
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A profile as Collector's record (the userscript's fields: followers in subscriber_count, likes in view_count). */
export function profileRecord(p: Profile, query: string, at: string, foundVideo?: string): CreatorRecord {
  const links: CreatorLink[] = p.links.map((l) => ({ label: l.label, url: l.url }));
  return {
    platform: p.platform,
    platform_id: p.platform_id,
    name: p.name || p.handle,
    handle: p.handle,
    profile_url: p.profile_url,
    avatar_url: p.avatar_url,
    subscriber_count: p.followers,
    video_count: p.posts,
    view_count: p.platform === "tiktok" ? p.likes : null,
    description: p.bio,
    links,
    country: p.country,
    discovered_via: query,
    captured_at: at,
    ...(p.recent.length ? { recent_videos: p.recent } : {}),
    last_upload_at: p.last_post_at,
    updated_at: at,
    ...(p.email ? { email: p.email, email_source: `${LABEL[p.platform]} contact` } : {}),
    ...(foundVideo ? { found_video: foundVideo } : {}),
  };
}

/** What a profile read says about its words: the captions (Instagram's newest posts' come as their titles) and whether
 *  its links were read. */
export function seenOf(p: Profile): SeenText {
  const captions = p.texts ?? (p.platform === "instagram" && p.recent.length ? p.recent.map((v): VideoText => ({ url: v.url, title: "", text: v.title ?? "", published_at: v.published_at })) : null);
  return { texts: captions, linksRead: p.linksRead !== false };
}

export async function sweepSocial(c: SocialSweepCtx): Promise<Stats> {
  const label = LABEL[c.platform];
  const now = c.now ?? Date.now;
  const at = new Date(now()).toISOString();
  const stats: Stats = { considered: 0, kept: 0, dropped: 0, discovered: 0, known: 0 };
  const reached = (): boolean => c.target > 0 && c.count() >= c.target;
  const seenNow = new Set<string>();
  let blocked = 0;
  const brazil = typeof c.client.madeIn === "function";
  c.log(c.target > 0 ? `Searching ${label} videos for "${c.query}" - target ${c.target} lead(s).` : `Searching ${label} videos for "${c.query}" - no target, collecting everything.`);
  c.log(c.gapDays > 0 ? `Dropping any account with no post in the last ${c.gapDays} days.` : "No freshness filter - collecting accounts whenever they last posted.");
  if (brazil) c.log("Keeping only Brazilian creators: a video in Portuguese, made in Brazil.");
  try {
    for await (const batch of c.client.discover(c.query, { stopped: () => c.stopped() || reached(), sleep: c.sleep, log: (t) => c.log(t), maxQueries: c.target > 0 ? Math.min(200, 30 + c.target * 4) : 200 })) {
      if (c.stopped() || reached()) break;
      const fresh = batch.filter((h) => {
        const k = h.handle.replace(/^@/, "").toLowerCase();
        if (!k || seenNow.has(k)) return false;
        seenNow.add(k);
        return true;
      });
      let todo = fresh.filter((h) => !c.isKnown([handleKey(c.platform, h.handle)!, ...(h.id ? [`${c.platform}:${h.id}`] : [])]));
      stats.known += fresh.length - todo.length;
      stats.discovered += todo.length;
      if (brazil) {
        const pt = todo.filter((h) => h.pt);
        const skipped = todo.length - pt.length;
        if (skipped) {
          stats.dropped += skipped;
          c.log(`Skipped ${skipped} creator${skipped === 1 ? "" : "s"} whose video isn't in Portuguese.`, "drop");
        }
        todo = pt;
      }
      c.progress(stats);
      for (const h of todo) {
        if (c.stopped() || reached()) break;
        const who = `@${h.handle.replace(/^@/, "")}`;
        stats.considered++;
        c.log(`Checking ${who}…`);
        // TikTok: where the video that found them was made (a Portuguese video from Portugal or a non-Brazilian creator
        // is dropped before their profile is read).
        let where: string | null = null;
        if (brazil) {
          try {
            where = h.videoUrl ? await c.client.madeIn!(h.videoUrl) : null;
            blocked = 0;
          } catch (e) {
            const msg = errText(e);
            c.log(`${who}: couldn't read where their video was made (${msg}).`);
            if (isBlocked(msg) && ++blocked >= BLOCKED_LIMIT) {
              c.log(`${label} refused ${blocked} reads in a row - stopping here to go easy on it. Try again later.`, "error");
              return stats;
            }
          }
          const why = where && where !== "BR" ? `not Brazilian - their video was made in ${where}.` : !where && h.pt !== "clear" ? "no country on their video, and only its words look Portuguese." : "";
          await c.sleep(PROFILE_DELAY_MS);
          if (why) {
            stats.dropped++;
            c.log(`DROP ${who}: ${why}`, "drop");
            c.progress(stats);
            continue;
          }
        }
        // A post seen in discovery inside the window is enough; else the profile's newest post decides.
        let p: Profile;
        try {
          p = await c.client.profile(h.handle.replace(/^@/, ""));
          blocked = 0;
        } catch (e) {
          const msg = errText(e);
          stats.dropped++;
          c.log(`SKIP ${who}: ${msg}`, "skip");
          c.progress(stats);
          if (isBlocked(msg) && ++blocked >= BLOCKED_LIMIT) {
            c.log(`${label} refused ${blocked} reads in a row - stopping here to go easy on it. Try again later.`, "error");
            return stats;
          }
          await c.sleep(PROFILE_DELAY_MS);
          continue;
        }
        if (p.private) {
          stats.dropped++;
          c.log(`DROP ${who}: private account.`, "drop");
          c.progress(stats);
          await c.sleep(PROFILE_DELAY_MS);
          continue;
        }
        const newest = Math.max(p.last_post_at ? Date.parse(p.last_post_at) : 0, h.latestAt ?? 0) || null;
        if (c.gapDays > 0) {
          if (newest === null && p.precision === "exact") {
            stats.dropped++;
            c.log(`DROP ${who}: no posts found.`, "drop");
            c.progress(stats);
            await c.sleep(PROFILE_DELAY_MS);
            continue;
          }
          if (newest !== null && daysSince(newest, now()) > c.gapDays) {
            stats.dropped++;
            c.log(`DROP ${who}: dead - last post ${formatUploadAge(daysSince(newest, now()))} (limit ${c.gapDays} days).`, "drop");
            c.progress(stats);
            await c.sleep(PROFILE_DELAY_MS);
            continue;
          }
        }
        let rec = profileRecord(p, c.query, at, h.videoUrl);
        if (where === "BR") rec.country = "Brazil";
        if (!rec.last_upload_at && newest) rec.last_upload_at = new Date(newest).toISOString();
        if (!rec.avatar_url && h.avatarUrl) rec.avatar_url = h.avatarUrl;
        rec = await c.enrich(rec, `${label} bio`, seenOf(p));
        const why = c.add(rec);
        if (why) {
          stats.known++;
          c.log(`SKIP ${rec.name}: ${why}`, "skip");
        } else {
          stats.kept++;
          const f = rec.subscriber_count === null ? "hidden" : rec.subscriber_count;
          c.log(`OK ${rec.name} (${who}) - ${f} followers, ${rec.links.length} link(s)${rec.email ? `, email (${rec.email_source})` : ""}${newest ? `, last post ${formatUploadAge(daysSince(newest, now()))}` : ""}`, "ok");
        }
        c.progress(stats);
        await c.sleep(PROFILE_DELAY_MS);
      }
    }
  } catch (e) {
    c.log(`${label} search stopped: ${errText(e)}`, "error");
  }
  if (stats.discovered === 0 && stats.known === 0) c.log("Nothing found for that term.");
  else if (c.target > 0 && !reached() && !c.stopped()) c.log(`${label} has no more accounts for "${c.query}" and the target is still ${Math.max(c.target - c.count(), 0)} short. Try another term.`);
  return stats;
}
