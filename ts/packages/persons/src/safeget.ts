// GET for an address a stranger wrote (a link in a message, a preview's picture): http(s) on its usual port to a public
// host name only. Every hop (each redirect too) is checked: the address's shape, then every IP address its name
// resolves to, and the connection goes to the addresses that were checked (a name can't answer one thing to the check
// and another to the connection). No cookies, no login, a plain User-Agent, a time and a size limit; nothing is run.
import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { brotliDecompressSync, constants, gunzipSync, inflateSync } from "node:zlib";

export const USER_AGENT = "Mozilla/5.0 (compatible; LinkPreview/1.0)";
const MAX_HOPS = 4;

const v4 = (ip: string): number => ip.split(".").reduce((n, x) => n * 256 + Number(x), 0);
/** IPv4 ranges that aren't the public internet: this PC, local networks, Tailscale / carrier NAT, cloud metadata
 *  (link-local), documentation, benchmarks, multicast, reserved. */
const V4_BLOCKED: readonly (readonly [string, number])[] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.31.196.0", 24], ["192.52.193.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["192.175.48.0", 24], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];

/** Whether an IP address is on the public internet. */
export function isPublicIp(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) {
    const n = v4(ip);
    return !V4_BLOCKED.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(v4(base) / 2 ** (32 - bits)));
  }
  if (kind !== 6 || ip.includes("%") || ip.includes(".")) return false;
  // global unicast (2000::/3) alone: loopback, mapped IPv4, NAT64, unique local (Tailscale's fd7a:), link-local and
  // multicast are all outside it; inside it, what carries an IPv4 address or isn't routed
  const [a = "", b = ""] = ip.toLowerCase().split(":");
  const first = parseInt(a || "0", 16);
  const second = parseInt(b || "0", 16);
  if (first < 0x2000 || first > 0x3fff) return false;
  if (first === 0x2002 || (first === 0x3fff && second < 0x1000)) return false; // 6to4, documentation
  if (first === 0x2001 && (second < 0x200 || second === 0xdb8)) return false; // Teredo and other protocol blocks, documentation
  return true;
}

const LOCAL_NAME = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|private|home\.arpa|ts\.net|test|invalid|example|onion)$/;

/** `url` when it may be asked for: http(s), no login, its scheme's usual port, a public-looking host name (no IP). */
export function checkUrl(url: string): URL | null {
  if (url.length > 2048) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  // (the URL parser already turned 0x7f.1, 2130706433 and the like into a dotted address)
  if (!host.includes(".") || host.startsWith("[") || isIP(host) || LOCAL_NAME.test(host)) return null;
  return u;
}

/** Words in an address that say opening it does something, or that it's for one person only. */
const ONE_USE =
  /(^|[^a-z])(unsub|unsubscribe|optout|opt-out|verify|verification|validate|activate|activation|confirm|confirmation|confirmar|verificar|ativar|reset|recover|recovery|redefinir|password|senha|passwd|magic|magiclink|login|logout|signin|signout|sso|oauth2?|authorize|callback|auth|otp|token|session|invite|invites|invitation|convite|accept|decline|approve|delete|cancel|cancelar|checkout|payment|invoice|click|track|tracking)([^a-z]|$)/i;
const SECRET_PARAM = /^(.*[_-])?(token|code|key|apikey|api_key|sig|signature|hash|hmac|secret|jwt|auth|otp|ticket|nonce|state|session|sid|pass|pwd|password|email|e-mail|uid|credential|expires|x-amz-.*)$/i;
const INVITE_HOST = /(^|\.)(discord\.gg|chat\.whatsapp\.com|wa\.me|t\.me|discordapp\.com\/invite)$/i;

/** A long run of letters and digits that isn't a word: a token. */
function tokenLike(s: string): boolean {
  if (/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(s)) return true;
  return s.split(/[^A-Za-z0-9_=%+]/).some((w) => w.length >= 24 && /\d/.test(w) && /[A-Za-z]/.test(w));
}

/** Links that look single-use or personal (a sign-in, a reset, an invite, an unsubscribe…): never fetched on their own. */
export function looksPrivate(u: URL): boolean {
  if (INVITE_HOST.test(u.hostname) || /^\/(invite|join|joinchat)(\/|$)/i.test(u.pathname)) return true;
  let path = u.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // as it is
  }
  if (ONE_USE.test(path) || ONE_USE.test(u.hostname.split(".").slice(0, -2).join("."))) return true;
  if (path.split("/").some(tokenLike)) return true;
  for (const [k, v] of u.searchParams) if (SECRET_PARAM.test(k) || ONE_USE.test(k) || tokenLike(v) || /@.+\./.test(v)) return true;
  // what follows # is never sent, but a token there says whose link it is
  return tokenLike(u.hash) || /(token|code|key)=/i.test(u.hash);
}

export interface Addr {
  address: string;
  family: number;
}
/** What the tests put in place of the network's rules. */
export interface GetDeps {
  resolve?: (host: string) => Promise<Addr[]>;
  publicIp?: (ip: string) => boolean;
  check?: (url: string) => URL | null;
}

export interface GetOptions {
  /** What may come back, by its content type ("text/html"); else it stops before the body. */
  types: RegExp;
  accept: string;
  /** Bytes read at most. `cut`: what came until then is kept (a page's head), else it's an error. */
  max: (type: string) => number;
  cut?: boolean;
  timeoutMs?: number;
  /** Also says no to a hop (a redirect onto a sign-in link). */
  refuse?: (u: URL) => boolean;
}

export interface Got {
  /** Where it ended up. */
  url: string;
  type: string;
  /** The content-type header whole (its charset). */
  contentType: string;
  length: number | null;
  body: Buffer;
}

/** Why something wasn't fetched for good (blocked, not a page, HTTP 404…): the same next time, unlike a network error. */
export class Refused extends Error {}

function unpack(body: Buffer, encoding: string, max: number): Buffer {
  const o = { maxOutputLength: max };
  const e = encoding.toLowerCase().trim();
  if (e === "" || e === "identity") return body;
  try {
    if (e === "gzip" || e === "x-gzip") return gunzipSync(body, { ...o, finishFlush: constants.Z_SYNC_FLUSH });
    if (e === "deflate") return inflateSync(body, { ...o, finishFlush: constants.Z_SYNC_FLUSH });
    if (e === "br") return brotliDecompressSync(body, { ...o, finishFlush: constants.BROTLI_OPERATION_FLUSH });
  } catch {
    // too large once unpacked, or broken
  }
  throw new Refused(`can't read ${e}`);
}

type Hop = { redirect: string } | { got: Got };

function hop(u: URL, addrs: Addr[], o: GetOptions, left: number): Promise<Hop> {
  return new Promise((ok, no) => {
    let done = false;
    let asked = false;
    const timer = setTimeout(() => fail(new Error("timed out")), left);
    const end = (f: () => void): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      f();
      req.destroy();
    };
    const fail = (e: unknown): void => end(() => no(e));
    const req = (u.protocol === "https:" ? https : http).request(
      u,
      {
        agent: false,
        headers: { "User-Agent": USER_AGENT, Accept: o.accept, "Accept-Language": "en-US,en;q=0.8,pt-BR;q=0.6", "Accept-Encoding": "identity" },
        // the addresses that were checked, and no other lookup
        lookup: (_host: string, opts: unknown, cb: (e: Error | null, a: string | Addr[], family?: number) => void) => {
          asked = true;
          if ((opts as { all?: boolean } | null)?.all) cb(null, addrs);
          else cb(null, addrs[0]!.address, addrs[0]!.family);
        },
      },
      (res) => {
        if (!asked) return fail(new Refused("the checked address wasn't used"));
        const status = res.statusCode ?? 0;
        const location = res.headers.location;
        if ([301, 302, 303, 307, 308].includes(status) && location) return end(() => ok({ redirect: location }));
        if (status !== 200) return fail(status >= 500 || status === 429 ? new Error(`HTTP ${status}`) : new Refused(`HTTP ${status}`));
        const contentType = String(res.headers["content-type"] ?? "");
        const type = contentType.split(";")[0]!.trim().toLowerCase();
        if (!o.types.test(type)) return fail(new Refused(`not shown: ${type || "no type"}`));
        const max = o.max(type);
        const said = Number(res.headers["content-length"]);
        const length = Number.isFinite(said) && said >= 0 ? said : null;
        if (!o.cut && length !== null && length > max) return fail(new Refused("too large"));
        const parts: Buffer[] = [];
        let n = 0;
        const finish = (): void =>
          end(() => {
            try {
              // an unpacked page may be larger than what came, up to four times what may come
              ok({ got: { url: u.href, type, contentType, length, body: unpack(Buffer.concat(parts), String(res.headers["content-encoding"] ?? ""), max * 4) } });
            } catch (e) {
              no(e);
            }
          });
        if (max <= 0) return finish();
        res.on("data", (c: Buffer) => {
          if (done) return;
          const room = max - n;
          if (c.length > room && !o.cut) return fail(new Refused("too large"));
          parts.push(c.length > room ? c.subarray(0, room) : c);
          n += c.length;
          if (n >= max && o.cut) finish();
        });
        res.on("end", finish);
        res.on("error", fail);
      },
    );
    req.on("error", fail);
    req.end();
  });
}

/** GETs `url` under the rules above; throws `Refused` for what won't change, another error for the network. */
export async function safeGet(url: string, o: GetOptions, d: GetDeps = {}): Promise<Got> {
  const check = d.check ?? checkUrl;
  const publicIp = d.publicIp ?? isPublicIp;
  const resolve = d.resolve ?? ((host: string) => dnsLookup(host, { all: true }));
  const until = Date.now() + (o.timeoutMs ?? 10_000);
  let at = url;
  for (let i = 0; i <= MAX_HOPS; i++) {
    const u = check(at);
    if (!u || o.refuse?.(u)) throw new Refused("that address isn't fetched");
    const left = until - Date.now();
    if (left <= 0) throw new Error("timed out");
    let t: ReturnType<typeof setTimeout> | undefined;
    const addrs = await Promise.race([resolve(u.hostname), new Promise<never>((_, no) => (t = setTimeout(() => no(new Error("timed out")), left)))]).finally(() => clearTimeout(t));
    // one private address among them is enough to say no
    if (!addrs.length || addrs.some((a) => !publicIp(a.address))) throw new Refused("that address isn't public");
    // IPv4 first: not every connection has IPv6
    const r = await hop(u, [...addrs].sort((a, b) => a.family - b.family), o, Math.max(1, until - Date.now()));
    if ("got" in r) return r.got;
    try {
      at = new URL(r.redirect, u).href;
    } catch {
      throw new Refused("a bad redirect");
    }
  }
  throw new Refused("too many redirects");
}

/** A picture's type and size from its first bytes (PNG, JPEG, GIF, WebP); null for anything else. */
export function imageInfo(b: Uint8Array): { type: string; width: number; height: number } | null {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const has = (at: number, s: string): boolean => b.length >= at + s.length && [...s].every((c, i) => b[at + i] === c.charCodeAt(0));
  const ok = (type: string, width: number, height: number): { type: string; width: number; height: number } | null => (width > 0 && height > 0 && width * height <= 100_000_000 ? { type, width, height } : null);
  if (b.length >= 24 && b[0] === 0x89 && has(1, "PNG")) return ok("image/png", d.getUint32(16), d.getUint32(20));
  if (b.length >= 10 && has(0, "GIF8")) return ok("image/gif", d.getUint16(6, true), d.getUint16(8, true));
  if (b.length >= 30 && has(0, "RIFF") && has(8, "WEBP")) {
    if (has(12, "VP8X")) return ok("image/webp", 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)));
    if (has(12, "VP8 ")) return ok("image/webp", d.getUint16(26, true) & 0x3fff, d.getUint16(28, true) & 0x3fff);
    if (has(12, "VP8L")) {
      const n = d.getUint32(21, true);
      return ok("image/webp", (n & 0x3fff) + 1, ((n >>> 14) & 0x3fff) + 1);
    }
    return null;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const m = b[i + 1]!;
      if (m === 0xff) {
        i++;
        continue;
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return ok("image/jpeg", d.getUint16(i + 7), d.getUint16(i + 5));
      if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) i += 2;
      else i += 2 + d.getUint16(i + 2);
    }
  }
  return null;
}
