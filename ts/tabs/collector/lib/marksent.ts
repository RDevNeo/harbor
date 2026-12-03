// Mark as sent: the user wrote to a lead by hand outside Hub (TikTok's own DMs, Discord, an email…), so Collector puts
// them in Sent without sending anything (`POST v1/collector/sent`). Which channels, who it went to by default, and the
// preselected channel; the engine's `markSent` keeps it.
import { reachStart, sendToOf } from "./reach.ts";
import type { CreatorRecord } from "./types.ts";

/** The channels a lead can be marked as written on: Send message's four, and TikTok (the platform's own DMs). */
export type MarkVia = "tiktok" | "discord" | "gmail" | "whatsapp" | "instagram";
/** In the dialog's order. */
export const MARK_VIA: readonly MarkVia[] = ["tiktok", "discord", "gmail", "whatsapp", "instagram"];
export const MARK_LABEL: Record<MarkVia, string> = { tiktok: "TikTok", discord: "Discord", gmail: "Email", whatsapp: "WhatsApp", instagram: "Instagram" };

/** The Persons place Mark as sent adds them to unless another is picked (the user's choice). */
export const MARK_PLACE = "neobux";

/** "email" (the Reach's word) is Gmail's; null for anything else. */
export function markVia(raw: unknown): MarkVia | null {
  const v = String(raw ?? "").trim().toLowerCase();
  const k = v === "email" ? "gmail" : v;
  return (MARK_VIA as readonly string[]).includes(k) ? (k as MarkVia) : null;
}

/** Who it went to when the user didn't say: the Reach or best contact of that channel (Send message's To), or their
 *  TikTok handle for TikTok ("" when none is known: the mark still goes in). */
export function markTo(c: CreatorRecord, via: MarkVia): string {
  if (via === "tiktok") {
    const h = (c.handle ?? "").trim().replace(/^@/, "");
    return c.platform === "tiktok" && h ? `@${h}` : "";
  }
  return sendToOf(c, via === "gmail" ? "email" : via).trim();
}

/** The channel the dialog opens on: the Reach's (the detail's Reach icon), else TikTok. */
export function markStart(c: CreatorRecord): MarkVia {
  if (!c.reach) return "tiktok";
  const k = reachStart(c);
  return k === "email" ? "gmail" : k;
}
