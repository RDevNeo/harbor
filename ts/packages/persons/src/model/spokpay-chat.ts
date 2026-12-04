// Whose SpokPay store chat is whose (conn/spokpay-chat.ts): a person's chat there is their store's,
// found by its slug. Most people's store is known before any chat (Edit person's SpokPay store, which peerOf reads when
// it's a slug); the others get an identity ("spokpay", the slug, section "spokpay"): the store whose chat SpokPay's
// store chats list (the remembered links, an imported note, the CRM by Discord handle: storecards.ts), else their first
// store as the store cards know it (a site set in Edit person is its store's slug there). Pure, so it is unit tested.
import { allPeers, peerOf } from "./accounts.ts";
import type { AppData, Person } from "./types.ts";

/**
 * The identities to add: for each listed chat's store no one in Persons has as their chat yet, the one SpokPay person
 * whose stores include it and whose own chat there isn't a listed one (none yet, or a store with no chat). Two people
 * with the same store: neither (it can't be told whose).
 */
export function storeChatOwners(data: Pick<AppData, "people">, slugs: readonly string[], slugsOf: (p: Person) => string[]): { personId: string; slug: string }[] {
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

/**
 * The identities to add for SpokPay people with no store chat at all yet (no slug in Edit person, nothing found): their
 * first store's (`slugsOf`: a site set in Edit person counts once the store cards know its store), so the composer's
 * SEND ON has their SpokPay chat even before SpokPay lists it. Not a store someone in Persons has as their chat, nor
 * one two such people share (it can't be told whose).
 */
export function storeChatGuesses(data: Pick<AppData, "people">, slugsOf: (p: Person) => string[]): { personId: string; slug: string }[] {
  const taken = new Set(data.people.flatMap((p) => allPeers(p, "spokpay")));
  const firsts = data.people.flatMap((p) => {
    if (!p.listIds.includes("spokpay") || peerOf(p, "spokpay", "spokpay")) return [];
    const slug = slugsOf(p).find((s) => !taken.has(s));
    return slug ? [{ personId: p.id, slug }] : [];
  });
  const seen = new Map<string, number>();
  for (const f of firsts) seen.set(f.slug, (seen.get(f.slug) ?? 0) + 1);
  return firsts.filter((f) => seen.get(f.slug) === 1);
}

/** The person with that identity added (replacing their SpokPay one, if any). */
export function withStoreChat(p: Person, slug: string): Person {
  const rest = (p.identities ?? []).filter((i) => !(i.kind === "spokpay" && i.section === "spokpay"));
  return { ...p, identities: [...rest, { kind: "spokpay", value: slug, section: "spokpay" }] };
}

/** "clara-bou-store" → "Clara Bou Store". */
export const slugTitle = (slug: string): string => slug.split("-").filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");

/** The stores of the people in SpokPay, one per slug (the mock's stores). */
export function storesOfPeople(data: Pick<AppData, "people">, slugsOf: (p: Person) => string[]): { slug: string; name: string }[] {
  const out = new Set<string>();
  for (const p of data.people) {
    if (!p.listIds.includes("spokpay")) continue;
    for (const s of [peerOf(p, "spokpay", "spokpay"), ...slugsOf(p)]) if (s) out.add(s);
  }
  return [...out].map((slug) => ({ slug, name: slugTitle(slug) }));
}
