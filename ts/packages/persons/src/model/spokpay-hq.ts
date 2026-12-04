// Whose store chat with SpokPay Headquarters is whose (conn/spokpay-hq.ts): a person's chat there is their store's,
// found by its slug. Most people's store is known before any chat (Edit person's SpokPay store, which peerOf reads);
// the others are found when Headquarters lists a chat of a store of theirs (the remembered links, an imported note,
// the CRM by Discord handle: storecards.ts) and kept as an identity ("spokpay", the slug, section "spokpay"), so the
// chat stays theirs. Pure, so it is unit tested.
import { allPeers, peerOf } from "./accounts.ts";
import type { AppData, Person } from "./types.ts";

/**
 * The identities to add: for each listed chat's store no one in Persons has as their chat yet, the one SpokPay person
 * whose stores include it and whose own chat there isn't a listed one (none yet, or a store with no chat). Two people
 * with the same store: neither (it can't be told whose).
 */
export function hqOwners(data: Pick<AppData, "people">, slugs: readonly string[], slugsOf: (p: Person) => string[]): { personId: string; slug: string }[] {
  const listed = new Set(slugs);
  const taken = new Set(data.people.flatMap((p) => allPeers(p, "spokpay")));
  const out: { personId: string; slug: string }[] = [];
  const given = new Set<string>();
  for (const slug of listed) {
    if (taken.has(slug)) continue;
    const owners = data.people.filter((p) => {
      if (!p.listIds.includes("spokpay") || given.has(p.id)) return false;
      const own = peerOf(p, "spokpay", "spokpay");
      return (!own || !listed.has(own)) && slugsOf(p).includes(slug);
    });
    if (owners.length !== 1) continue;
    out.push({ personId: owners[0]!.id, slug });
    given.add(owners[0]!.id);
  }
  return out;
}

/** The person with that identity added (replacing their SpokPay one, if any). */
export function withHqStore(p: Person, slug: string): Person {
  const rest = (p.identities ?? []).filter((i) => !(i.kind === "spokpay" && i.section === "spokpay"));
  return { ...p, identities: [...rest, { kind: "spokpay", value: slug, section: "spokpay" }] };
}

/** "clara-bou-store" → "Clara Bou Store". */
export const slugTitle = (slug: string): string => slug.split("-").filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");

/** The stores of the people in SpokPay, one per slug (the mock Headquarters' stores). */
export function storesOfPeople(data: Pick<AppData, "people">, slugsOf: (p: Person) => string[]): { slug: string; name: string }[] {
  const out = new Set<string>();
  for (const p of data.people) {
    if (!p.listIds.includes("spokpay")) continue;
    for (const s of [peerOf(p, "spokpay", "spokpay"), ...slugsOf(p)]) if (s) out.add(s);
  }
  return [...out].map((slug) => ({ slug, name: slugTitle(slug) }));
}
