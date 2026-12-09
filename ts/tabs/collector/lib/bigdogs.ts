// Big Dogs: the big creators (more than 900k followers / subscribers), kept in a list of their own instead of
// Available. A lead is routed there once: on capture (a run, Add by link, the CRM import) and, on the engine's start,
// any lead not routed yet that is past the line (the leads kept before the list existed; one whose count grew past
// it since). A Sent lead is never moved (a Sent lead stays Sent; it's routed if it ever leaves Sent). Once routed, the
// lead is marked (`bigdogs_routed`): moving it out by hand (Approve, Reject, No Contact, To Available) is never undone.
import type { CreatorRecord } from "./types.ts";

/** More than this many followers (subscribers on YouTube): a Big Dog. */
export const BIG_DOG_FOLLOWERS = 900_000;

export const isBigDog = (c: Pick<CreatorRecord, "subscriber_count">): boolean => (c.subscriber_count ?? 0) > BIG_DOG_FOLLOWERS;

/** Into Big Dogs when it's due (past the line, never routed, not Sent): out of Available, Approved, No Contact and
 *  Restricted. True when it moved. */
export function routeBigDog(c: CreatorRecord, at = new Date().toISOString()): boolean {
  if (c.bigdogs_routed || c.contacted || !isBigDog(c)) return false;
  c.bigdogs_routed = at;
  c.bigdogs = at;
  delete c.approved;
  delete c.restricted;
  delete c.nocontact;
  return true;
}

/** Every lead due (routeBigDog), counted by the list it left. */
export function routeBigDogs(creators: CreatorRecord[], listOf: (c: CreatorRecord) => string, at = new Date().toISOString()): Record<string, number> {
  const moved: Record<string, number> = {};
  for (const c of creators) {
    const from = listOf(c);
    if (routeBigDog(c, at)) moved[from] = (moved[from] ?? 0) + 1;
  }
  return moved;
}
