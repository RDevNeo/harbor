// Big Dogs: the big Brazilian creators (more than 900k followers / subscribers, and pt-BR: lib/brazil.ts), kept in a
// list of their own instead of Available. A lead is routed once: on capture (a run, Add by link, the CRM import) and,
// on the engine's start, any lead not routed yet that is past the line (the leads kept before the list existed; one
// whose count grew past it since). A big lead that is foreign goes to Restricted instead (routed the same way, once);
// one whose language can't be told yet isn't routed (it stays where it is, and a later start looks again). A Sent lead
// is never moved (a Sent lead stays Sent; it's routed if it ever leaves Sent). Once routed, the lead is marked
// (`bigdogs_routed`): moving it out by hand (Approve, Reject, No Contact, To Available) is never undone.
// The leads the rule put in Big Dogs before it asked for Brazilians, that are foreign, leave for Restricted on the
// engine's start (`unrouteForeignBigDogs`); one the user put there by hand (`bigdogs_hand`) is never moved.
import { nationality } from "./brazil.ts";
import type { CreatorRecord } from "./types.ts";

/** More than this many followers (subscribers on YouTube): a Big Dog. */
export const BIG_DOG_FOLLOWERS = 900_000;

export const isBigDog = (c: Pick<CreatorRecord, "subscriber_count">): boolean => (c.subscriber_count ?? 0) > BIG_DOG_FOLLOWERS;

/** Where the rule sends a lead: "bigdogs" (big and Brazilian), "restricted" (big and foreign), or null (not due: not
 *  big, already routed, Sent, or its language can't be told yet). Out of Available, Approved, No Contact and
 *  Restricted. */
export function routeBigDogTo(c: CreatorRecord, at = new Date().toISOString()): "bigdogs" | "restricted" | null {
  if (c.bigdogs_routed || c.contacted || !isBigDog(c)) return null;
  const n = nationality(c);
  if (n === "unknown") return null;
  c.bigdogs_routed = at;
  delete c.approved;
  delete c.nocontact;
  if (n === "br") {
    c.bigdogs = at;
    delete c.restricted;
    return "bigdogs";
  }
  delete c.bigdogs;
  c.restricted = true;
  return "restricted";
}

/** Into Big Dogs when it's due (routeBigDogTo). True when it went to Big Dogs. */
export const routeBigDog = (c: CreatorRecord, at = new Date().toISOString()): boolean => routeBigDogTo(c, at) === "bigdogs";

/** Every lead due (routeBigDogTo), counted by the list it left: those into Big Dogs, and the foreign ones into
 *  Restricted. */
export function routeBigDogs(creators: CreatorRecord[], listOf: (c: CreatorRecord) => string, at = new Date().toISOString()): { bigdogs: Record<string, number>; restricted: Record<string, number> } {
  const moved = { bigdogs: {} as Record<string, number>, restricted: {} as Record<string, number> };
  for (const c of creators) {
    const from = listOf(c);
    const to = routeBigDogTo(c, at);
    if (to) moved[to][from] = (moved[to][from] ?? 0) + 1;
  }
  return moved;
}

/** Whether the rule put this lead in Big Dogs (not the user): it moved there when it was routed, and was big. */
const byRule = (c: CreatorRecord): boolean => !!c.bigdogs && !c.bigdogs_hand && c.bigdogs === c.bigdogs_routed && isBigDog(c);

/** The leads the rule put in Big Dogs that are foreign: to Restricted (Sent, No Contact and Restricted ones aren't in
 *  Big Dogs; hand-placed ones stay). Their names, in order. */
export function unrouteForeignBigDogs(creators: CreatorRecord[], listOf: (c: CreatorRecord) => string): string[] {
  const out: string[] = [];
  for (const c of creators) {
    if (listOf(c) !== "bigdogs" || !byRule(c) || nationality(c) !== "foreign") continue;
    delete c.bigdogs;
    c.restricted = true;
    out.push(c.name);
  }
  return out;
}
