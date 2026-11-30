/**
 * Someone else's phone on this PC. A phone signed in as another member of this PC's workspace reaches it directly (its
 * own PC may be off: the phone falls back to the PCs of every workspace its account is in). What it may do here is what
 * this PC's owner lets that person's PCs' chats do here (Settings › Workspace, the `machines` levels, keyed by PC):
 * the most any of their PCs gets, "full" when none is set (the levels' default) or they have no PC. The owner's own
 * phones aren't guests.
 *
 * `/v1/state` says it as `guest` ({level, start, why}; null for the owner's phones), so the phone offers this PC only
 * when it may start chats here; a chat such a phone starts runs at most at that level (`guestAccess`), as one another
 * PC starts on this PC's accounts does (meshaccounts.ts `sharedAccess`).
 */
import { sharedWith } from "./meshaccounts.ts";
import type { Json } from "./wire.ts";

const RANK: Record<string, number> = { off: 0, read: 1, edit: 2, full: 3 };
/** What a chat may do for each level ("off": nothing). */
const CAP: Record<string, string> = { read: "plan", edit: "edits", full: "full" };
const ACCESS_RANK: Record<string, number> = { plan: 0, edits: 1, full: 2 };

/** A PC of the directory: its mesh id and the account that registered it. */
export interface GuestPc {
  id: string;
  owner: string;
}

/**
 * The level that applies to a phone signed in as `caller`: null for this PC's owner (or a phone from before accounts,
 * `caller` ""); else the most `levelOf` gives any PC `caller` owns, "full" when they own none.
 */
export function guestLevel(caller: string, owner: string, pcs: readonly GuestPc[], levelOf: (pc: string) => string): string | null {
  if (caller === "" || caller === owner) return null;
  let best: string | null = null;
  const seen = new Set<string>();
  for (const p of pcs) {
    if (p.owner !== caller || p.id === "" || seen.has(p.id)) continue;
    seen.add(p.id);
    const l = levelOf(p.id);
    if (RANK[l] === undefined) continue;
    if (best === null || (RANK[l] ?? 0) > (RANK[best] ?? 0)) best = l;
  }
  return best ?? "full";
}

/** `guest` in `/v1/state`: whether that phone may start chats here (one of this PC's accounts runs within its level). */
export function guestJson(level: string, owner: string, me: string, accounts: readonly { kind: string; access: readonly string[] }[]): { level: string; start: boolean; why: string | null } {
  if (CAP[level] === undefined) return { level, start: false, why: `${ownerOf(owner, me)} doesn't let your PCs' chats use ${me}` };
  if (accounts.length === 0) return { level, start: false, why: `${me} has no agent account signed in` };
  if (!accounts.some((a) => sharedWith(level, a.access))) return { level, start: false, why: `${ownerOf(owner, me)} lets your chats only ${level === "read" ? "read" : "edit files"} on ${me}, and its accounts run with full access only` };
  return { level, start: true, why: null };
}

/** The access a chat that phone starts here runs with: what it asked for, at most what its level allows; or why not. */
export function guestAccess(level: string, asked: string, choices: readonly string[], who: { me: string; owner: string }): { access: string } | { why: string } {
  const cap = CAP[level];
  if (cap === undefined) return { why: `${ownerOf(who.owner, who.me)} doesn't let your PCs' chats use ${who.me} (Settings › Workspace there)` };
  const want = (ACCESS_RANK[asked] ?? 2) <= (ACCESS_RANK[cap] ?? 2) ? asked : cap;
  if (choices.includes(want)) return { access: want };
  return { why: `${ownerOf(who.owner, who.me)} lets your chats only ${level === "read" ? "read" : "edit files"} on ${who.me}, and this account runs with full access only` };
}

/** What says whose a call is. */
export interface CallOwner {
  /** The phones this PC knows, by the handle a checked sign-in or pairing gave them (hub.ts `tokens`). */
  tokens: readonly { token: string; fp: string; account: string }[];
  /** The account this PC is signed in to, "" for none. */
  me: string;
  /** Whether the phone with this key is paired with this PC now (hubpair.ts). */
  paired: (fp: string) => boolean;
}

/** Whether this PC itself made a call (api.ts `Call.local`): never a phone's, nor one another PC forwards. */
export function localCall(call: { local?: true; from?: unknown }): boolean {
  return call.local === true && call.from === undefined;
}

/**
 * Whether a call is this PC's owner's: its window and control socket, or a phone of theirs (signed in to this PC's
 * account, paired with this PC, or paired before accounts). Hub's tabs (Persons, Routine, Collector) answer only these.
 * A call another PC forwards never is: it comes with no token of its own, who wrote it is only what that PC says, and
 * nothing in Hub forwards a tab's calls.
 */
export function ownersCall(call: { token: string; local?: true; from?: unknown }, o: CallOwner): boolean {
  if (localCall(call)) return true;
  if (call.from !== undefined || call.token === "") return false;
  const t = o.tokens.find((x) => x.token === call.token);
  if (t === undefined) return false;
  if (t.account === "") return true;
  // A paired phone has no account: its key is its name (hubpair.ts `admit`, `byKey`).
  if (t.account.startsWith("hub:")) return t.account === `hub:${t.fp}` && o.paired(t.fp);
  return o.me !== "" && t.account === o.me;
}

/**
 * Whether only this PC's owner may make a call (`ownersCall`), whatever the PC's levels let someone else's chats do:
 * - `v1/people`, but to read it: who this PC's owner is and what each PC may do here. It is the only route that changes
 *   them (workspace settings passed between PCs are only those of settingsync.ts's class "workspace").
 * - `v1/apps`: the apps' accounts, read (their names are private) or changed. Google's sign-in from a phone checks its
 *   own one-time state besides; nothing here has to be open to anyone else.
 * - `v1/secrets`: agents' requests for keys, read or answered. Saying no to one goes through another PC too, as
 *   `dismiss_ask` of its chat (phoneroutes.ts), which takes nothing else and shows nothing (`hideAsks`).
 *
 * By the whole path, as routes match it, so one in other pieces is the same.
 */
export function ownersOnly(call: { method: string; path: readonly string[] }): boolean {
  const at = (p: string): boolean => new RegExp(`^${p}(/|$)`).test(call.path.join("/"));
  return at("v1/apps") || at("v1/secrets") || (at("v1/people") && call.method !== "GET");
}

/** A chat's status for someone who isn't this PC's owner: that a key is asked for, not which or why. */
export function hideAsks(status: Json): Json {
  const rec = (v: unknown): Record<string, Json> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, Json>) : {});
  const s = rec(status);
  if (!Array.isArray(s.asks)) return status;
  const asks = s.asks.map(rec).map((o): Json => ({ id: o.id ?? "", kind: "use", text: "A key is asked for", reason: "", at_ms: o.at_ms ?? 0, passed: o.passed === true }));
  return { ...s, asks };
}

/** A note about a person's messages (their text, or that they were read): only this PC's owner's phones get it. */
export function personal(n: { kind?: unknown; key?: unknown }): boolean {
  return n.kind === "person" || (typeof n.key === "string" && (n.key.startsWith("person:") || n.key.startsWith("seen:person:")));
}

const ownerOf = (owner: string, me: string): string => (owner === "" ? `${me}'s owner` : owner);
