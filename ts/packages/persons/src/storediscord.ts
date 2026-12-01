// A store's Discord server: the invite its public site links to (storeInvite, over the page's raw HTML) and what
// Discord says of an invite (inviteLook). SpokPay's store list has no Discord link; its CRM may have a contact's server
// (channels.discordServer), used first when that contact has one store (spokpay-core's tiesOfDiscord).
// Pure: storecards.ts (also read by the tab's UI) uses it; the network is in storesiteweb.ts.
import { isInviteCode } from "./storefields.ts";

/** What Discord says of an invite's server. */
export interface DiscordLook {
  /** The server's id. */
  id: string;
  name: string;
  iconUrl: string | null;
}

/** Invites that are never a store's own, lowercase: SpokPay's (its lib/links.ts), on SpokPay's own pages, and Roblox's. */
const NOT_A_STORE: ReadonlySet<string> = new Set(["amhhnrryf6", "roblox"]);
/** SpokPay's own server, whatever the invite. */
export const SPOKPAY_SERVER = "1341844820095799306";

export const isPlatformInvite = (code: string): boolean => NOT_A_STORE.has(code.toLowerCase());

/** The invite code a store's page links to: the one it has most, the first of equals; null: none. Scripts count too
 *  (a Next.js page repeats its links there, escaped: "https:\/\/discord.gg\/abc\"", "\\u002F"), so the page isn't
 *  stripped. One the page's cut end may have shortened doesn't count. */
export function storeInvite(html: string): string | null {
  const text = html.replace(/\\+u002f|\\+\/|%2f|&#x2f;|&#47;/gi, "/").replace(/\\+[nrt]/g, " ");
  const seen = new Map<string, number>();
  for (const m of text.matchAll(/(?<![\w.-])(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite)\/([a-z0-9-]+)(?=[^a-z0-9-])/gi)) {
    const code = m[1]!.replace(/-+$/, "");
    if (isInviteCode(code) && !isPlatformInvite(code)) seen.set(code, (seen.get(code) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [code, n] of seen) if (best === null || n > seen.get(best)!) best = code;
  return best;
}

const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Discord's answer for an invite (GET /invites/CODE): its server; null when it isn't a server's (a group chat).
 *  Throws when it isn't an invite at all. */
export function inviteLook(body: unknown): DiscordLook | null {
  const b = obj(body);
  if (typeof b.code !== "string") throw new Error("not an invite");
  const g = obj(b.guild);
  const name = typeof g.name === "string" ? g.name.replace(/\s+/g, " ").trim().slice(0, 100) : "";
  if (typeof g.id !== "string" || !/^\d{15,21}$/.test(g.id) || !name) return null;
  const icon = typeof g.icon === "string" && /^(a_)?[0-9a-f]+$/.test(g.icon) ? g.icon : null;
  return { id: g.id, name, iconUrl: icon && `https://cdn.discordapp.com/icons/${g.id}/${icon}.png?size=128` };
}
