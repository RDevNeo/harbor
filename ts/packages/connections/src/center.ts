// Settings › Connections: every account Hub has, how it is, and where it's used, over the registry (registry.ts). The
// same rules for the PC page, the phone's screen and the routes: what a place may use, removing a use or an account
// (said in full, then checked again by the server), and AI access, which stays off. Nothing here signs in or out.
import { createHash } from "node:crypto";
import { type Account, ConnectionError, isMine, type Kind, KINDS, type Place, type Registry, samePlace } from "./registry.ts";

export const KIND_TITLE: Record<Kind, string> = { discord: "Discord", gmail: "Gmail", whatsapp: "WhatsApp", instagram: "Instagram" };

/** Why no place gives AI an account yet: shown wherever AI access would be. */
export const AI_OFF =
  "Off for every account for now: Hub can't yet keep a chat's tools apart from the rest of this PC, so no chat gets an account's tools from here. Gmail and WhatsApp keep the access they have in Settings › Integrations.";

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

export interface CenterView {
  rev: number;
  kinds: { kind: Kind; title: string; accounts: CenterAccount[] }[];
  removed: CenterAccount[];
  ai: { on: false; why: string };
}

export interface CenterFacts {
  places: CenterPlace[];
  /** How an account is now, from what runs it. */
  status(a: Account): { ready: boolean; note: string };
  /** A PC's name by its id ("" this PC). */
  pcName?(id: string): string;
}

export const accountName = (a: Account): string => {
  const who = a.identity?.username ?? a.identity?.value ?? "";
  const shown = a.kind === "discord" && who && !/^\d+$/.test(who) ? `@${who}` : who;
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

export function centerView(reg: Registry, f: CenterFacts): CenterView {
  const all = reg.data.accounts;
  return {
    rev: reg.rev,
    kinds: KINDS.map((kind) => ({ kind, title: KIND_TITLE[kind], accounts: all.filter((a) => a.kind === kind && !a.removed).map((a) => accountView(reg, a, f)) })),
    removed: all.filter((a) => a.removed).map((a) => accountView(reg, a, f)),
    ai: { on: false, why: AI_OFF },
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
  const expect = createHash("sha256")
    .update(JSON.stringify([a.id, reg.usesOf(a.id).map((u) => [u.place.type, u.place.id, u.runtime, u.default]), reg.data.ai.filter((g) => g.account === a.id).map((g) => [g.place.type, g.place.id, g.access])]))
    .digest("hex")
    .slice(0, 16);
  const where = v.uses.length ? `It's used in ${v.uses.map((u) => (u.default ? `${u.name} (its default)` : u.name)).join(", ")}, and won't be any more.` : "It isn't used anywhere.";
  return { account: v, uses: v.uses, expect, text: `${where} ${KEEPS[a.kind]}` };
}

/** What removing an account keeps: said every time. */
export const KEEPS: Record<Kind, string> = {
  discord: "Discord Host on the MacBook stays signed in and nothing there is deleted. Its chats stay in Hub, and adding it back gives the same account.",
  gmail: "Nothing is signed out at Google and Hub's access isn't revoked, so the agents' Gmail in Settings › Integrations goes on as it is. Its mail stays in Hub.",
  whatsapp: "It stays a linked device on the phone (remove it there, in Linked devices, if you want). Its chats stay in Hub.",
  instagram: "Its session stays saved and its chats stay in Hub.",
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
