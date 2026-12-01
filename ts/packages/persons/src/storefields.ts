// Edit person's "SpokPay store", "Blox Survivors" and "Discord server" fields: what is typed, read into what a person
// keeps (Person.spokpayStores, Person.bloxSurvivors, Person.discordServer). Pure, no imports: the model, the engine and the tab all use it.

const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;
/** The same test as spokpay-view's isSlug. */
export const isSlug = (s: string): boolean => SLUG.test(s);

/** One store as typed: "blxstore", "spokpay.com/blxstore", "https://www.spokpay.com/blxstore/", "blxstore.spokpay.com". */
export function storeSlugOf(text: string): string | null {
  let t = text.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
  const sub = /^([a-z0-9][a-z0-9-]*)\.spokpay\.com$/.exec(t);
  if (sub && sub[1] !== "www") t = sub[1]!;
  else if (t.startsWith("spokpay.com/")) t = t.slice("spokpay.com/".length);
  return isSlug(t) ? t : null;
}

/** One store as typed: its slug (any spokpay.com form above), else its own site (a custom domain, kept as an https URL);
 *  null when neither (not a web address, or spokpay.com without a store). */
export function storeEntryOf(text: string): string | null {
  const slug = storeSlugOf(text);
  if (slug) return slug;
  const url = webUrl(text);
  if (!url || /^(www\.)?spokpay\.com$/.test(new URL(url).hostname)) return null;
  return url;
}

/** A store as kept in Person.spokpayStores: a slug or its site's https URL. */
export const isStoreEntry = (s: string): boolean => isSlug(s) || storeEntryOf(s) === s;

/** A site entry's host without www ("claraboustore.com"). */
export const siteHost = (url: string): string => new URL(url).hostname.replace(/^www\./, "");

/** Stores as sent (strings, typed any way): one per slug or site, in order; anything else dropped. */
export const storeList = (v: readonly unknown[]): string[] => [...new Set(v.map((x) => (typeof x === "string" ? storeEntryOf(x) : null)))].filter((x): x is string => !!x);

/** The field: stores separated by commas or spaces, one per slug or site, in order. Blank: none. */
export function storeField(text: string): { stores: string[]; error: string | null } {
  const entries = text.split(/[\s,;]+/).filter(Boolean);
  const bad = entries.filter((x) => !storeEntryOf(x));
  if (bad.length) return { stores: [], error: `Not a store (spokpay.com/slug or the store's site): ${bad.join(", ")}` };
  return { stores: [...new Set(entries.map((x) => storeEntryOf(x)!))], error: null };
}

/** What the field shows for these stores: spokpay.com/slug, or the site without https://. */
export const storeFieldText = (stores: readonly string[]): string => stores.map((s) => (isSlug(s) ? `spokpay.com/${s}` : bloxSub(s))).join(", ");

/** A web address as kept: https, no spaces; "" when blank or not a web address. A bare domain gets https://. */
function webUrl(text: string): string {
  const t = text.trim();
  if (!t || /\s/.test(t)) return "";
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`);
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(u.hostname)) return "";
    u.protocol = "https:";
    return u.href;
  } catch {
    return "";
  }
}

/** A Blox Survivors link as kept (webUrl). */
export const bloxUrl = (text: string): string => webUrl(text);

/** Shown under the card's name: the link without https:// (nor a lone trailing slash). */
export const bloxSub = (url: string): string => url.replace(/^https?:\/\//, "").replace(/^([^/]+)\/$/, "$1");

/** A Discord invite's code (its case counts). */
export const isInviteCode = (s: string): boolean => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}[A-Za-z0-9])$/.test(s);

/** The code of an invite link as typed: discord.gg/CODE, discord.com/invite/CODE, discordapp.com/invite/CODE, with or
 *  without https://, www. and a query; "" for anything else. */
export function discordCode(text: string): string {
  const code = /^(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite)\/([^\s/?#]+)\/?(?:[?#]\S*)?$/i.exec(text.trim())?.[1] ?? "";
  return isInviteCode(code) ? code : "";
}

/** An invite link as kept: https://discord.gg/CODE; "" when blank or not an invite. */
export function discordUrl(text: string): string {
  const code = discordCode(text);
  return code && `https://discord.gg/${code}`;
}
