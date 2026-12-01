// storesite.ts's network: a store site's page (safeget.ts's rules: a public host, a time and a size limit) and where
// spokpay.com/<slug> redirects to (SpokPay itself, one GET, the redirect not followed). And storediscord.ts's: who a
// Discord invite is for, Discord's public answer (one GET: no account, token or cookie, and nothing is joined).
import { decodePage } from "./linkpreview.ts";
import { looksPrivate, Refused, safeGet, USER_AGENT } from "./safeget.ts";
import { inviteLook } from "./storediscord.ts";
import { locationHost, type SiteWeb } from "./storesite.ts";

const SPOKPAY = "https://www.spokpay.com/";
const INVITES = "https://discord.com/api/v10/invites/";

export function siteWeb(timeoutMs = 10_000): SiteWeb {
  return {
    async page(url) {
      try {
        // the page's head is enough: its first 512 KB
        const got = await safeGet(url, { types: /^text\/html$/, accept: "text/html", max: () => 512 << 10, cut: true, timeoutMs, refuse: looksPrivate });
        return { html: decodePage(got.body, got.contentType), url: got.url };
      } catch (e) {
        if (e instanceof Refused) return null;
        throw e;
      }
    },
    async home(slug) {
      const from = SPOKPAY + encodeURIComponent(slug);
      const res = await fetch(from, { redirect: "manual", headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(timeoutMs) });
      await res.body?.cancel();
      if (res.status >= 500 || res.status === 429) throw new Error(`HTTP ${res.status}`);
      return res.status >= 300 && res.status < 400 ? locationHost(res.headers.get("location"), from) : null;
    },
    async invite(code) {
      const res = await fetch(INVITES + encodeURIComponent(code), { redirect: "error", credentials: "omit", headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 200) return inviteLook(await res.json());
      await res.body?.cancel();
      if (res.status === 404) return null;
      throw Object.assign(new Error(`HTTP ${res.status}`), { retryAfter: res.headers.get("retry-after") });
    },
  };
}
