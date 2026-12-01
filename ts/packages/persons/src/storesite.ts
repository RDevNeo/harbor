// A store's own site (a custom domain such as sharkrobux.com) → its SpokPay store. SpokPay's store list doesn't give
// a store's site (storeStorefronts.migratedUrl), but spokpay.com/<slug> answers with a redirect (308) to it. So the
// site's page says its name (og:site_name "Shark Store"), the store list is searched by that name, and a store counts
// only when its spokpay.com address leads to this very site. When none does, the card shows the page's name and icon.
// Pure: storecards.ts (also read by the tab's UI) uses it; the network is in storesiteweb.ts.
import type { DiscordLook } from "./storediscord.ts";

/** What a site's page says of itself. */
export interface SiteLook {
  name: string;
  iconUrl: string | null;
}

/** The network a site or Discord lookup uses (storesiteweb.ts; tests give their own). */
export interface SiteWeb {
  /** The site's page and where it ended up; null when it isn't a page or isn't fetched (for good). Throws on a
   *  network error (asked again later). */
  page(url: string): Promise<{ html: string; url: string } | null>;
  /** The host spokpay.com/<slug> sends to ("sharkrobux.com", no www); null when it sends nowhere (no own site, no
   *  store). Throws on a network error. */
  home(slug: string): Promise<string | null>;
  /** The server a Discord invite leads to, asked without an account; null when the invite doesn't exist (any more) or
   *  isn't a server's. Throws on a network error or a rate limit (`retryAfter`: seconds, when Discord says). */
  invite(code: string): Promise<DiscordLook | null>;
}

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–" };
const decode = (s: string): string =>
  s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (all, dec?: string, hex?: string, name?: string) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? all;
    const n = dec ? Number(dec) : parseInt(hex ?? "", 16);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
  });

const clean = (s: string): string => decode(s).replace(/\s+/g, " ").trim().slice(0, 80);

/** A page title without its tagline: "Shark Store — Robux e gamepasses" → "Shark Store". */
export const titleName = (t: string): string => clean(t).split(/\s+[—–|·:-]\s+/)[0]!.trim();

function attrsOf(tag: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) out.set(a[1]!.toLowerCase(), a[2] ?? a[3] ?? a[4] ?? "");
  return out;
}

/** An https address on the page (`at`), else null. */
function httpsUrl(href: string, at: string): string | null {
  try {
    const u = new URL(decode(href.trim()), at);
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

/** The page's name (og:site_name, else its title without the tagline) and icon (the largest icon or apple-touch-icon,
 *  else og:image); null without a name. `at` is where the page was. */
export function sitePage(html: string, at: string): SiteLook | null {
  const head = html.slice(0, 512 << 10).replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|noscript)\b[\s\S]*?<\/\1\s*>/gi, "");
  const meta = new Map<string, string>();
  for (const m of head.matchAll(/<meta\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const a = attrsOf(m[1]!);
    const k = (a.get("property") ?? a.get("name"))?.toLowerCase();
    const v = a.get("content");
    if (k && v?.trim() && !meta.has(k)) meta.set(k, v);
  }
  const title = /<title\b[^>]*>([\s\S]{0,2000}?)<\/title/i.exec(head)?.[1] ?? "";
  const name = clean(meta.get("og:site_name") ?? meta.get("application-name") ?? "") || titleName(meta.get("og:title") ?? title);
  if (!name) return null;
  let icon: { url: string; size: number } | null = null;
  for (const m of head.matchAll(/<link\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const a = attrsOf(m[1]!);
    const rel = (a.get("rel") ?? "").toLowerCase().split(/\s+/);
    if (!rel.includes("icon") && !rel.includes("apple-touch-icon")) continue;
    const url = httpsUrl(a.get("href") ?? "", at);
    if (!url || /\.ico(\?|$)/i.test(url) || /svg/i.test(a.get("type") ?? "")) continue;
    // "256x256" → 256; none said: an apple-touch-icon is 180, a plain icon small
    const size = Number(/(\d+)x\d+/i.exec(a.get("sizes") ?? "")?.[1] ?? (rel.includes("apple-touch-icon") ? 180 : 32));
    if (!icon || size > icon.size) icon = { url, size };
  }
  const og = meta.get("og:image");
  return { name, iconUrl: icon?.url ?? (og ? httpsUrl(og, at) : null) };
}

/** The host a redirect's Location goes to, without www ("sharkrobux.com"); null when it isn't an address. */
export function locationHost(location: string | null, from: string): string | null {
  if (!location) return null;
  try {
    return new URL(location, from).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}
