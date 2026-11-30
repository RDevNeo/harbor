// Edit person's "SpokPay store" and "Blox Survivors" fields: what is typed, read into what a person keeps
// (Person.spokpayStores, Person.bloxSurvivors). Pure, no imports: the model, the engine and the tab all use it.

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

/** Stores as sent (strings, typed any way): one per slug, in order; anything else dropped. */
export const storeList = (v: readonly unknown[]): string[] => [...new Set(v.map((x) => (typeof x === "string" ? storeSlugOf(x) : null)))].filter((x): x is string => !!x);

/** The field: stores separated by commas or spaces, one per slug, in order. Blank: none. */
export function storeField(text: string): { slugs: string[]; error: string | null } {
  const entries = text.split(/[\s,;]+/).filter(Boolean);
  const bad = entries.filter((x) => !storeSlugOf(x));
  if (bad.length) return { slugs: [], error: `Not a SpokPay store (slug or spokpay.com/slug): ${bad.join(", ")}` };
  return { slugs: [...new Set(entries.map((x) => storeSlugOf(x)!))], error: null };
}

/** What the field shows for these stores. */
export const storeFieldText = (slugs: readonly string[]): string => slugs.map((s) => `spokpay.com/${s}`).join(", ");

/** A Blox Survivors link as kept: https, no spaces; "" when blank or not a web address. A bare domain gets https://. */
export function bloxUrl(text: string): string {
  const t = text.trim();
  if (!t || /\s/.test(t)) return "";
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`);
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    if (!u.hostname.includes(".")) return "";
    u.protocol = "https:";
    return u.href;
  } catch {
    return "";
  }
}

/** Shown under the card's name: the link without https:// (nor a lone trailing slash). */
export const bloxSub = (url: string): string => url.replace(/^https?:\/\//, "").replace(/^([^/]+)\/$/, "$1");
