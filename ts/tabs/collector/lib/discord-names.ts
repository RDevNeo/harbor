// The usernames of the Discord user IDs a lead has (its Reach, its contacts): kept beside them (`discord_names`, ID →
// username), so the ID stays what a send, the sent-message matching and the CRM's import use, and shown in its place
// (a username is what Discord's Add Friend takes). Filled only by POST v1/collector/discord-names. Never a guess.
import type { CreatorRecord } from "./types.ts";

const SNOWFLAKE = /^\d{17,20}$/;
export const isUserId = (v: string): boolean => SNOWFLAKE.test(v);

/** Pause between two requests, and the IDs in a row Discord may not know before a run stops. */
export const LOOKUP_PAUSE_MS = 5_000;
export const NOT_FOUND_MAX = 5;

type Names = Pick<CreatorRecord, "discord_names">;

/** The user IDs a lead has now, its Reach's first. */
export function discordIds(c: Pick<CreatorRecord, "reach" | "contacts">): string[] {
  const all = [...(c.reach?.kind === "discord" ? [c.reach.value] : []), ...(c.contacts ?? []).filter((x) => x.kind === "discord").map((x) => x.value)];
  return [...new Set(all.map((v) => v.trim()).filter((v) => SNOWFLAKE.test(v)))];
}

/** A Discord value as shown and copied: the username of an ID that has one, else the value as it is. */
export const shownDiscord = (c: Names, value: string): string => c.discord_names?.[value.trim()] ?? value;

/** What was typed (or left) in a Discord field, as kept and sent to: the username shown for an ID the lead has now is
 *  that ID; anything else stays as typed. */
export function typedDiscord(c: CreatorRecord, text: string): string {
  const t = text.trim().replace(/^@/, "").toLowerCase();
  if (!t || SNOWFLAKE.test(t)) return text;
  return discordIds(c).find((id) => c.discord_names?.[id]?.toLowerCase() === t) ?? text;
}

/** The username a user has, or why there's none to show. A legacy name keeps its discriminator ("Ana#0420"). */
export function usernameOf(u: { username: string; discriminator?: string }): { name: string; why: string } {
  const name = u.username.trim();
  if (!name) return { name: "", why: "Discord gave no username" };
  if (/^deleted[_ ]user/i.test(name)) return { name: "", why: "the account was deleted" };
  const legacy = u.discriminator && !/^0+$/.test(u.discriminator) ? `#${u.discriminator}` : "";
  // would read as another person's ID in a field
  if (!legacy && SNOWFLAKE.test(name)) return { name: "", why: "their username looks like a user ID" };
  return { name: name + legacy, why: "" };
}

/** A username Persons has that can be shown unchecked: a current one ("ana.b"; a legacy one lacks its discriminator). */
export const knownUsername = (name: string): string => (/^[a-z0-9_.]{2,32}$/.test(name) && !/^\d+$/.test(name) ? usernameOf({ username: name }).name : "");

/** A username handed in (POST discord-names/import), checked as a lookup's is: a current one ("ana.b") or a legacy one
 *  with its discriminator ("Ana B#0420"; "#0" is none). Nothing is corrected: one that doesn't fit says why. */
export function importedUsername(raw: unknown): { name: string; why: string } {
  if (typeof raw !== "string") return { name: "", why: "the username isn't text" };
  const m = raw.trim().match(/^(.+)#(0|\d{4})$/);
  const username = m ? m[1]! : raw.trim();
  const got = usernameOf({ username, ...(m ? { discriminator: m[2]! } : {}) });
  if (!got.name) return got;
  const fits = got.name.includes("#") ? /^[^\s@#:`\p{C}](?:[^@#:`\p{C}]{0,30}[^\s@#:`\p{C}])#\d{4}$/u.test(got.name) : /^[a-z0-9_.]{2,32}$/.test(got.name);
  return fits ? got : { name: "", why: "not a Discord username" };
}

/** What an import did with each ID handed in. */
export interface DiscordNamesImport {
  saved: { id: string; username: string; who: string }[];
  /** Already had exactly that username. */
  unchanged: { id: string; username: string; who: string }[];
  skipped: { id: string; why: string }[];
  /** Another username is already saved for it: kept. */
  conflicts: { id: string; username: string; saved: string; who: string }[];
}

export interface DiscordNameResult {
  id: string;
  /** The leads that have it (record ids) and how they read ("@axel"). */
  leads: string[];
  who: string;
  /** "not attempted" until its turn; "failed": the request the run stopped on. */
  state: "not attempted" | "resolved" | "unresolved" | "failed";
  username: string;
  /** Where the username came from. */
  from: "persons" | "discord" | "";
  why: string;
}

/** The last (or current) run of POST discord-names. */
export interface DiscordNamesRun {
  running: boolean;
  startedAt: string;
  endedAt: string;
  /** The Persons connection asked. */
  connection: string;
  /** IDs looked up on Discord, and the HTTP requests that took. */
  lookups: number;
  requests: number;
  /** Why it stopped early ("" it didn't). */
  stopped: string;
  results: DiscordNameResult[];
}

/** A lead's `discord_names` from the file, bad entries dropped (undefined: none). */
export function parseNames(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const ok = Object.entries(raw).filter((e): e is [string, string] => SNOWFLAKE.test(e[0]) && typeof e[1] === "string" && !!e[1].trim() && !SNOWFLAKE.test(e[1].trim()));
  return ok.length ? Object.fromEntries(ok.map(([id, n]) => [id, n.trim()])) : undefined;
}

/** The saved run; one cut by Hub closing is stopped (nothing starts it again by itself). */
export function parseNamesRun(raw: unknown): DiscordNamesRun | undefined {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as DiscordNamesRun).results)) return undefined;
  const r = raw as DiscordNamesRun;
  return r.running ? { ...r, running: false, endedAt: r.endedAt || new Date().toISOString(), stopped: r.stopped || "Interrupted: Hub restarted." } : r;
}

/** A refusal in full: "HTTP 403, code 20001: Only bots can use this endpoint". */
export function lookupError(e: unknown): string {
  const x = (e ?? {}) as { message?: unknown; status?: unknown; code?: unknown; captcha?: unknown };
  const tags = [x.captcha ? "captcha" : "", typeof x.status === "number" && x.status ? `HTTP ${x.status}` : "", typeof x.code === "number" ? `code ${x.code}` : ""].filter(Boolean);
  const msg = typeof x.message === "string" ? x.message : String(e);
  return tags.length ? `${tags.join(", ")}: ${msg}` : msg;
}
