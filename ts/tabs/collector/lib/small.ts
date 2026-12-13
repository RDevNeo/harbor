// Small leads: fewer than 250 followers (subscribers on YouTube), on every platform, go to Restricted instead of
// Available. Modeled on Big Dogs (lib/bigdogs.ts): a lead is routed once, on capture (a run, Add by link, the CRM
// import) and, on the engine's start, any lead still in Available that was never routed and is under the line (the
// leads kept before the rule; one whose count dropped under it since, or was read later). Only leads in Available are
// moved (never an Approved, Sent, Big Dogs or No Contact one). An unknown count (null) is never restricted. Once routed,
// the lead is marked (`small_routed`): moving it back by hand (Unrestrict) is never undone; restricting it is the same
// path as POST v1/collector/restrict (`restricted: true`).
import { listOf, type CreatorRecord } from "./types.ts";

/** Fewer than this many followers (subscribers on YouTube): restricted. */
export const SMALL_FOLLOWERS = 250;

export const isSmall = (c: Pick<CreatorRecord, "subscriber_count">): boolean => c.subscriber_count != null && c.subscriber_count < SMALL_FOLLOWERS;

/** Into Restricted when it's due (under the line, never routed, in Available). True when it moved. */
export function routeSmall(c: CreatorRecord, at = new Date().toISOString()): boolean {
  if (c.small_routed || !isSmall(c) || listOf(c) !== "available") return false;
  c.small_routed = at;
  c.restricted = true;
  return true;
}

/** Every lead due (routeSmall): how many moved. */
export function routeSmalls(creators: CreatorRecord[], at = new Date().toISOString()): number {
  let n = 0;
  for (const c of creators) if (routeSmall(c, at)) n++;
  return n;
}
