// What Update keeps of a lead's new read (pure). Nothing known is ever emptied: a field the read didn't give, or gave
// empty, stays as it was. What the user typed stays (Edit's fields, `edited`; contacts, emails and numbers typed), and
// the list the lead is in, its Reach, note and partnership aren't this one's business.
import { dedupeContacts, refreshContacts } from "./contacts.ts";
import { mergeLinks } from "./links.ts";
import type { Contact, CreatorRecord, RecentVideo } from "./types.ts";

/** The newest three: the read's (what it misses of a video, "views", from the same one as kept); with fewer than three
 *  (Instagram's last posts may have few reels), the kept ones after them. */
export function newestVideos(kept: RecentVideo[], read: RecentVideo[]): RecentVideo[] {
  if (!read.length) return kept;
  const fresh = read.map((v): RecentVideo => {
    const old = kept.find((x) => x.video_id === v.video_id);
    if (!old) return v;
    return { ...v, title: v.title ?? old.title, thumbnail_url: v.thumbnail_url ?? old.thumbnail_url, published_at: v.published_at ?? old.published_at, view_count: v.view_count ?? old.view_count };
  });
  const all = fresh.length >= 3 ? fresh : [...fresh, ...kept.filter((x) => !fresh.some((v) => v.video_id === x.video_id))];
  const at = (v: RecentVideo): number => (v.published_at ? Date.parse(v.published_at) || 0 : 0);
  return all.sort((a, b) => at(b) - at(a)).slice(0, 3);
}

/** A read's fields into the lead as it is now; `found`: that read's links, email, WhatsApp number and contacts (the
 *  bio's and its link pages'), null when only the videos were read. */
export function keepRead(cur: CreatorRecord, fresh: Partial<CreatorRecord>, found: Pick<CreatorRecord, "links" | "email" | "email_source" | "whatsapp" | "contacts"> | null): void {
  const typed = new Set(cur.edited ?? []);
  for (const k of ["name", "handle", "description"] as const) if (!typed.has(k) && fresh[k]?.trim()) Object.assign(cur, { [k]: fresh[k] });
  for (const k of ["profile_url", "country"] as const) if (fresh[k]) cur[k] = fresh[k];
  for (const k of ["subscriber_count", "video_count", "view_count"] as const) if (fresh[k] !== null && fresh[k] !== undefined) cur[k] = fresh[k];
  if (fresh.recent_videos?.length) cur.recent_videos = newestVideos(cur.recent_videos ?? [], fresh.recent_videos);
  if (fresh.last_upload_at) cur.last_upload_at = fresh.last_upload_at;
  if (!found) return;
  // The read's links first; older ones stay (they also say who the lead is on other platforms).
  if (!typed.has("links")) cur.links = mergeLinks(found.links, cur.links);
  const read = (found.contacts ?? []).filter((x) => !x.manual);
  const before = cur.contacts ?? [];
  const old = before.filter((x) => !x.manual);
  // A found email or number no longer shown makes way for one that is (it stays among the contacts), unless a message
  // went to it (or a failed one waits to): later messages are known by it.
  const shown = (kind: Contact["kind"], v: string): boolean => read.some((x) => x.kind === kind && (kind === "whatsapp" ? x.value.replace(/\D/g, "") === v.replace(/\D/g, "") : x.value.toLowerCase() === v.toLowerCase()));
  if (found.email && !cur.email_manual && (!cur.email || (!shown("email", cur.email) && cur.contacted?.via !== "gmail"))) {
    if (cur.email) old.push({ kind: "email", value: cur.email, source: cur.email_source ?? "bio" });
    cur.email = found.email;
    cur.email_source = found.email_source ?? null;
  }
  if (found.whatsapp && !cur.whatsapp_manual && (!cur.whatsapp || (!shown("whatsapp", cur.whatsapp) && cur.contacted?.via !== "whatsapp"))) {
    if (cur.whatsapp) old.push({ kind: "whatsapp", value: `+${cur.whatsapp.replace(/\D/g, "")}`, source: "bio" });
    cur.whatsapp = found.whatsapp;
  }
  cur.contacts = [...before.filter((x) => x.manual), ...dedupeContacts([...read, ...old])];
  refreshContacts(cur, { keepOld: true });
}
