// Settings › Connections: every account Hub has, how it is, and where it's used, over the registry (registry.ts). The
// same rules for the PC page, the phone's screen and the routes: what a place may use, and removing a use or an account
// (checked again by the server). The PC's page shows one card per login (`cards`), the AI's own sign-ins (its Gmail
// addresses, its WhatsApp link) among them. Nothing here signs in or out. Hub's AI may use every account (README.md
// "AI"): there's no setting for it.
import { createHash } from "node:crypto";
import { type Account, ConnectionError, isMine, type Kind, KINDS, type Place, type Registry, samePlace } from "./registry.ts";

export const KIND_TITLE: Record<Kind, string> = { discord: "Discord", gmail: "Gmail", whatsapp: "WhatsApp", instagram: "Instagram", tiktok: "TikTok" };

/** A place an account can be used in, as the user knows it. */
export interface CenterPlace {
  place: Place;
  name: string;
  /** "Persons", "Stores", "Collector", "Projects", "Coach". */
  group: string;
  /** The kinds it can use. */
  kinds: readonly Kind[];
}

export interface CenterUse {
  place: Place;
  name: string;
  group: string;
  default: boolean;
}

export interface CenterAccount {
  id: string;
  kind: Kind;
  /** "Ana · @ana": the user's label and who the provider says it is. */
  name: string;
  /** The user's own label, null for none. */
  label: string | null;
  /** What the provider said, pinned: a Discord user id, an address, a number. Null: not verified yet. */
  identity: string | null;
  username: string | null;
  /** "Yours", "Fagner's", "Someone else's (not known)". */
  owner: string;
  mine: boolean;
  ready: boolean;
  /** How it is ("Ready", or why not). */
  status: string;
  /** Where its sign-in is: "This PC", "Discord Host on Fagner's MacBook"… */
  where: string;
  uses: CenterUse[];
  /** Places it may be added to now (the ones it isn't in that take its kind), with why not for those that can't. */
  can: { place: Place; name: string; group: string; why: string | null }[];
  removed: boolean;
}

/** What a card offers when its login isn't ready: Discord's sign-in picture (your own, at its sign-in page), Gmail's or
 *  WhatsApp's connect again, Instagram's or TikTok's sign-in imported again from the browser ("session": a pasted
 *  Instagram session, older Hubs). "" none (it's said, and done elsewhere). */
export type CardAction = "" | "signin" | "reconnect" | "session" | "import";

/** One login on the PC's page: every account with the same verified identity (two sign-ins of one Gmail) is one card. */
export interface CenterCard {
  /** `<kind>:<identity>`, or `id:<account>` for one not verified yet. */
  key: string;
  kind: Kind;
  /** The Discord username, the address, the number: as the provider says it. */
  login: string;
  /** The accounts it stands for (one, unless the same login was signed in to more than once). */
  ids: string[];
  ready: boolean;
  /** Why not, when it isn't ready ("" when it is). */
  status: string;
  action: CardAction;
  /** The AI's own sign-in of this login is one of it (Remove signs that out too). */
  ai: boolean;
}

/** A login the AI signed in to itself (its Gmail addresses, its WhatsApp link): a card like Persons' ones. */
export interface AiLogin {
  /** As a Persons account's pinned identity: the address, the number's digits. */
  identity: string;
  /** As the provider says it. */
  login: string;
  ready: boolean;
  note: string;
}

export interface CenterView {
  rev: number;
  kinds: { kind: Kind; title: string; accounts: CenterAccount[]; cards: CenterCard[] }[];
  removed: CenterAccount[];
}

export interface CenterFacts {
  places: CenterPlace[];
  /** How an account is now, from what runs it, and what its card offers then. `signedOut`: known to be signed out (not
   *  connecting, not away), so a Discord, Gmail or WhatsApp of it has no card (Add signs it in again). */
  status(a: Account): { ready: boolean; note: string; action?: CardAction; signedOut?: boolean };
  /** A PC's name by its id ("" this PC). */
  pcName?(id: string): string;
  /** Whether the AI's own Gmail is that address with the same Google client: signing it out ends the AI's too. */
  aiGmail?(address: string): boolean;
  /** The AI's own logins of a kind: each joins the card of the same login, or is a card of its own. */
  ai?(kind: Kind): AiLogin[];
}

export const accountName = (a: Account): string => {
  const who = a.identity?.username ?? a.identity?.value ?? "";
  const shown = (a.kind === "discord" || a.kind === "tiktok" || a.kind === "instagram") && who && !/^\d+$/.test(who) && !who.startsWith("@") ? `@${who}` : who;
  return [a.label, shown].filter((x, i, l) => x && l.indexOf(x) === i).join(" · ") || KIND_TITLE[a.kind];
};

export const ownerName = (a: Account): string => (a.owner.who === "me" ? "Yours" : a.owner.who === "person" ? `${a.owner.name}'s` : "Someone else's (not known)");

const placeKey = (p: Place): string => `${p.type}:${p.id}`;

/** The Persons section a store's accounts come from. */
export const STORES: Place = { type: "persons", id: "stores" };

/** Why `a` can't be used in `p`, null when it can. A store uses the Stores section's accounts, Collector any section's: they send through Persons, which runs only those. */
export function whyNot(reg: Registry, a: Account, p: CenterPlace): string | null {
  if (a.removed) return "It's off Hub's list";
  if (!p.kinds.includes(a.kind)) return `${p.name} doesn't use ${KIND_TITLE[a.kind]}`;
  const inPersons = reg.usesOf(a.id).filter((u) => u.place.type === "persons");
  if (p.place.type === "store" && !inPersons.some((u) => samePlace(u.place, STORES))) return "Use it in the Stores section first: a store chooses among its accounts";
  if (p.place.type === "collector" && !inPersons.length) return "Use it in a Persons section first: Collector sends through Persons";
  return null;
}

function accountView(reg: Registry, a: Account, f: CenterFacts): CenterAccount {
  const byKey = new Map(f.places.map((p) => [placeKey(p.place), p]));
  const uses = reg.usesOf(a.id).map((u): CenterUse => {
    const p = byKey.get(placeKey(u.place));
    return { place: u.place, name: p?.name ?? `${u.place.type} ${u.place.id}`, group: p?.group ?? "", default: u.default };
  });
  const st = a.removed ? { ready: false, note: "Off Hub's list" } : f.status(a);
  const where = reg.runtimes(a.id).map((r) => (r.type === "discord-host" ? `Discord Host on ${f.pcName?.(r.host) || r.host}` : r.type === "local" ? (r.host === "" ? "This PC" : (f.pcName?.(r.host) ?? r.host)) : "Not signed in here"));
  return {
    id: a.id,
    kind: a.kind,
    name: accountName(a),
    label: a.label,
    identity: a.identity?.value ?? null,
    username: a.identity?.username ?? null,
    owner: ownerName(a),
    mine: isMine(a),
    ready: st.ready,
    status: st.ready ? "Ready" : st.note || "Not ready",
    where: [...new Set(where)].join(", ") || "Not signed in here",
    uses,
    can: f.places.filter((p) => p.kinds.includes(a.kind) && !uses.some((u) => samePlace(u.place, p.place))).map((p) => ({ place: p.place, name: p.name, group: p.group, why: whyNot(reg, a, p) })),
    removed: a.removed === true,
  };
}

/** The login as the provider says it: never Hub's own label when there's an identity. */
export const loginOf = (a: Account): string => {
  const who = a.identity?.username || a.identity?.value || "";
  if (!who) return a.label || `${KIND_TITLE[a.kind]} account`;
  return (a.kind === "discord" || a.kind === "tiktok" || a.kind === "instagram") && !/^\d+$/.test(who) && !who.startsWith("@") ? `@${who}` : who;
};

/** The same real login: the kind and the identity the provider gave (an address in any case). */
export const loginKey = (a: Account): string => (a.identity?.value ? `${a.kind}:${a.identity.value.toLowerCase()}` : `id:${a.id}`);

/** Kinds whose signed-out logins aren't shown (the user's choice): they come back with Add. Instagram's stay, with its
 *  Paste session…. */
export const HIDE_SIGNED_OUT: readonly Kind[] = ["discord", "gmail", "whatsapp"];

/** The page's cards: one per login, in the registry's order, then the AI's own logins that no account here has. Ready
 *  only when every sign-in of it is. A Discord, Gmail or WhatsApp known to be signed out has none: it stays in the
 *  registry and in its places, and Add signs it in again. When the AI is signed in to the same login, its card shows,
 *  and stands for those signed-out accounts too (Remove takes them off with it). */
export function cardsOf(reg: Registry, kind: Kind, f: Pick<CenterFacts, "status" | "ai">): CenterCard[] {
  const out = new Map<string, CenterCard>();
  const hidden = new Map<string, string[]>();
  for (const a of reg.data.accounts) {
    if (a.kind !== kind || a.removed) continue;
    const st = f.status(a);
    const key = loginKey(a);
    if (st.signedOut && HIDE_SIGNED_OUT.includes(kind)) {
      hidden.set(key, [...(hidden.get(key) ?? []), a.id]);
      continue;
    }
    const c = out.get(key);
    if (!c) {
      out.set(key, { key, kind, login: loginOf(a), ids: [a.id], ready: st.ready, status: st.ready ? "" : st.note || "Not ready", action: st.ready ? "" : (st.action ?? ""), ai: false });
      continue;
    }
    c.ids.push(a.id);
    if (c.ready && !st.ready) Object.assign(c, { ready: false, status: st.note || "Not ready", action: st.action ?? "" });
  }
  for (const l of f.ai?.(kind) ?? []) {
    if (!l.identity) continue;
    const key = `${kind}:${l.identity.toLowerCase()}`;
    const c = out.get(key) ?? { key, kind, login: l.login, ids: [], ready: true, status: "", action: "" as CardAction, ai: false };
    if (c.ai) continue;
    c.ai = true;
    c.ids.push(...(hidden.get(key) ?? []));
    if (c.ready && !l.ready) Object.assign(c, { ready: false, status: l.note || "Not ready" });
    out.set(key, c);
  }
  return [...out.values()];
}

/** The card with that key, as it is now; throws when it's gone. */
export function cardOf(reg: Registry, key: string, f: Pick<CenterFacts, "status" | "ai">): CenterCard {
  for (const k of KINDS) {
    const c = cardsOf(reg, k, f).find((x) => x.key === key);
    if (c) return c;
  }
  throw new ConnectionError("That account isn't on Hub's list any more");
}

export function centerView(reg: Registry, f: CenterFacts): CenterView {
  const all = reg.data.accounts;
  return {
    rev: reg.rev,
    kinds: KINDS.map((kind) => ({ kind, title: KIND_TITLE[kind], accounts: all.filter((a) => a.kind === kind && !a.removed).map((a) => accountView(reg, a, f)), cards: cardsOf(reg, kind, f) })),
    removed: all.filter((a) => a.removed).map((a) => accountView(reg, a, f)),
  };
}

/** What taking the account off one place changes: refused while what depends on it there would be left without it. */
export function useRemovalBlocker(reg: Registry, a: Account, place: Place, f: CenterFacts): string | null {
  if (!reg.usesOf(a.id).some((u) => samePlace(u.place, place))) return null;
  const names = (ps: Place[]): string => ps.map((p) => f.places.find((x) => samePlace(x.place, p))?.name ?? p.id).join(", ");
  if (samePlace(place, STORES)) {
    const stores = reg.usesOf(a.id).filter((u) => u.place.type === "store").map((u) => u.place);
    if (stores.length) return `${names(stores)} ${stores.length === 1 ? "uses" : "use"} it through the Stores section: take it off ${stores.length === 1 ? "that store" : "those stores"} first`;
  }
  if (place.type === "persons") {
    const others = reg.usesOf(a.id).filter((u) => u.place.type === "persons" && !samePlace(u.place, place));
    const collector = reg.usesOf(a.id).filter((u) => u.place.type === "collector").map((u) => u.place);
    if (!others.length && collector.length) return "Collector uses it, and sends through Persons: take it off Collector first";
  }
  return null;
}

/** Every place that uses the account, and a sum of them: removing it needs the same sum back. */
export function removalPlan(reg: Registry, id: string, f: CenterFacts): { account: CenterAccount; uses: CenterUse[]; expect: string; text: string } {
  const a = reg.account(id);
  if (!a || a.removed) throw new ConnectionError("That account isn't on Hub's list");
  const v = accountView(reg, a, f);
  const expect = sumOf([a.id, reg.usesOf(a.id).map((u) => [u.place.type, u.place.id, u.runtime, u.default])]);
  const where = v.uses.length ? `It's used in ${v.uses.map((u) => (u.default ? `${u.name} (its default)` : u.name)).join(", ")}, and won't be any more.` : "It isn't used anywhere.";
  return { account: v, uses: v.uses, expect, text: `${where} ${KEEPS[a.kind]}` };
}

const sumOf = (v: unknown): string => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);

/** A card's Remove: one question, and a sum of the accounts it stands for and their uses, which the server checks again. */
export function cardRemoval(reg: Registry, key: string, f: CenterFacts): { card: CenterCard; expect: string; text: string; detail: string; signOut: string[] } {
  const card = cardOf(reg, key, f);
  const expect = sumOf(card.ids.map((id) => removalPlan(reg, id, f).expect));
  // the sign-ins on this PC that Remove signs out (never Discord's: those are Discord Host's, on the MacBook; nor one
  // that's signed out already)
  const signOut =
    card.kind === "discord"
      ? []
      : card.ids.filter((id) => !f.status(reg.account(id)!).signedOut).flatMap((id) => reg.runtimes(id).filter((r) => r.type === "local").map((r) => r.id));
  const mine = card.ids.some((id) => isMine(reg.account(id)!));
  const both = card.ai && card.ids.length > 0 ? ", for you and the AI" : "";
  const what: Record<Kind, string> = {
    gmail: `This signs ${card.login} out of Hub${both || (!card.ai && f.aiGmail?.(card.login) ? ", for you and the AI" : "")}.`,
    whatsapp: `This unlinks Hub from that WhatsApp${both}.`,
    instagram: "Hub stops using it. Your browser stays signed in to Instagram: the session is the browser's too.",
    tiktok: "Hub stops using it. Your browser and the agents' TikTok tool stay signed in: TikTok's session is theirs too.",
    discord: mine ? "Hub stops using it. Discord Host on the MacBook stays signed in: it has no sign-out Hub can use." : "Hub stops using it. It stays signed in on the MacBook.",
  };
  // (the phone's dialog has the question as its title and the rest under it: the same words)
  const detail = `${what[card.kind]} Its chats stay in Hub.`;
  return { card, expect, signOut, detail, text: `Remove ${card.login}? ${detail}` };
}

/** What removing an account keeps: said every time. */
export const KEEPS: Record<Kind, string> = {
  discord: "Discord Host on the MacBook stays signed in and nothing there is deleted. Its chats stay in Hub, and adding it back gives the same account.",
  gmail: "Nothing is signed out at Google and Hub's access isn't revoked, so the AI's own sign-in of it goes on as it is. Its mail stays in Hub.",
  whatsapp: "It stays a linked device on the phone (remove it there, in Linked devices, if you want). Its chats stay in Hub.",
  instagram: "Nothing is signed out at Instagram. Its chats stay in Hub, and adding it back gives the same account.",
  tiktok: "Nothing is signed out at TikTok. Its chats stay in Hub, and adding it back gives the same account.",
};

/** The checks of the account's changes, so a route and a screen refuse the same things. */
export class Center {
  constructor(
    private readonly reg: () => Registry,
    private readonly facts: () => CenterFacts,
    /** Runs a change of the registry (Persons follows it before this resolves). */
    private readonly change: (fn: (r: Registry) => void) => Promise<void>,
  ) {}

  view(): CenterView {
    return centerView(this.reg(), this.facts());
  }

  private live(id: string): Account {
    const a = this.reg().account(id);
    if (!a || a.removed) throw new ConnectionError("That account isn't on Hub's list any more");
    return a;
  }

  private place(p: unknown): CenterPlace {
    const found = this.facts().places.find((x) => typeof p === "object" && p !== null && samePlace(x.place, p as Place));
    if (!found) throw new ConnectionError("That place isn't in Hub any more");
    return found;
  }

  async rename(id: string, label: string): Promise<void> {
    this.live(id);
    const l = label.trim();
    if (l.length > 60) throw new ConnectionError("A name of 60 characters at most");
    await this.change((r) => r.setLabel(id, l || null));
  }

  /** The account is used in `place` (`on`) or not any more. Taking it off one place changes nothing else. */
  async use(id: string, place: unknown, on: boolean, runtime?: string): Promise<void> {
    const a = this.live(id);
    const p = this.place(place);
    const reg = this.reg();
    const has = reg.usesOf(a.id).some((u) => samePlace(u.place, p.place));
    if (on === has) return;
    if (on) {
      const why = whyNot(reg, a, p);
      if (why) throw new ConnectionError(why);
      await this.change((r) => r.addUse(p.place, a.id, runtime ? { runtime } : {}));
      return;
    }
    const why = useRemovalBlocker(reg, a, p.place, this.facts());
    if (why) throw new ConnectionError(why);
    await this.change((r) => r.removeUse(p.place, a.id));
  }

  /** The uses the user ticked, out of the places shown: each one added or taken off, the refused ones said. */
  async setUses(id: string, wanted: Record<string, boolean>): Promise<string[]> {
    const refused: string[] = [];
    const order = (k: string): number => (k.startsWith("persons:") ? (wanted[k] ? 0 : 3) : wanted[k] ? 1 : 2);
    for (const k of Object.keys(wanted).sort((x, y) => order(x) - order(y))) {
      const p = this.facts().places.find((x) => placeKey(x.place) === k);
      if (!p) continue;
      try {
        await this.use(id, p.place, wanted[k] === true);
      } catch (e) {
        refused.push(`${p.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return refused;
  }

  async setDefault(id: string, place: unknown): Promise<void> {
    const a = this.live(id);
    const p = this.place(place);
    await this.change((r) => r.setDefault(p.place, a.id));
  }

  /** Off Hub's list, only when `expect` is the sum the user was shown: if the places changed meanwhile, it's asked again. */
  async remove(id: string, expect: string): Promise<{ ok: true } | { ok: false; plan: ReturnType<typeof removalPlan> }> {
    const plan = removalPlan(this.reg(), id, this.facts());
    if (plan.expect !== expect) return { ok: false, plan };
    await this.change((r) => r.removeAccount(id));
    return { ok: true };
  }

  /** A card's Remove, only when `expect` is the sum the page had (else it's asked again): each of its sign-ins on this
   *  PC signed out by `signOut` (the provider's own sign-out; never Discord's), then every account it stands for off
   *  Hub's list with all their uses, in one change, then the AI's own sign-in of it by `aiSignOut`. Its chats stay. */
  async removeCard(key: string, expect: string, signOut?: (runtime: string) => Promise<void>, aiSignOut?: (card: CenterCard) => Promise<void>): Promise<{ ok: true; said: string } | { ok: false; plan: ReturnType<typeof cardRemoval> }> {
    const plan = cardRemoval(this.reg(), key, this.facts());
    if (plan.expect !== expect) return { ok: false, plan };
    if (plan.signOut.length && !signOut) throw new ConnectionError("Hub can't sign it out here, so nothing was changed");
    if (plan.card.ai && !aiSignOut) throw new ConnectionError("Hub can't sign the AI out of it here, so nothing was changed");
    for (const r of plan.signOut) await signOut!(r);
    if (plan.card.ids.length)
      await this.change((r) => {
        for (const id of plan.card.ids) r.removeAccount(id);
      });
    if (plan.card.ai) await aiSignOut!(plan.card);
    const login = plan.card.login;
    return { ok: true, said: plan.card.kind === "discord" ? `${login} is off Hub. It stays signed in on the MacBook.` : `${login} is signed out and off Hub. Its chats stay.` };
  }

  async restore(id: string): Promise<void> {
    const a = this.reg().account(id);
    if (!a?.removed) throw new ConnectionError("That account is on Hub's list already");
    await this.change((r) => r.restoreAccount(id));
  }
}

export const placeId = placeKey;
export function placeOfId(k: string): Place | null {
  const i = k.indexOf(":");
  return i > 0 ? ({ type: k.slice(0, i), id: k.slice(i + 1) } as Place) : null;
}
