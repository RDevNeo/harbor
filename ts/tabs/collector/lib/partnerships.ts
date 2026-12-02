// Whether a creator promotes a store or a brand right now, and which: explicit rules over what they publish (the live
// bio, their labelled links, the links of their link-in-bio pages, their newest videos' descriptions or captions). Pure:
// nothing is fetched here (engine.ts reads, COLLECTOR.md "Partnerships" lists the rules). Every partner keeps the words
// it was found in. A name is only ever one that is written there, else the link's domain, else "Unknown store".
//   sure (Found):  a coupon code; a referral link to a store; "Robux barato" (or a Robux store's name) with a store's
//                  name or link; "patrocinado por X"; "parceria com X" when X is a store or comes with a code or link
//   weak (Possible): their own shop, a store link with nothing that shows a deal, "parceria com X" when X may be another
//                  creator, their page on a creators' site (bloxcreator, rocute), an official influencer's role, a paid-ad hashtag that names nobody, cheap Robux that names nobody
//   never:         "contato para parcerias", "não divulgo loja…", star / creator codes, game codes, Roblox's own links,
//                  marketplaces' and course sites' affiliate links, donations, agencies' emails
import { hostOf, isLinkInBio, kindLabel, kindOf, normalizeUrl, type LinkKind } from "./links.ts";
import type { CreatorLink } from "./types.ts";

/** A video counts as current for this many days after it was posted. */
export const PARTNERSHIP_DAYS = 60;
/** A check is due again after this many days; until then "none found" is still said, with its date. */
export const CHECK_STALE_DAYS = 14;
/** Raised when the rules change: leads checked with older rules are checked again (the background check). */
export const PARTNERSHIP_RULES = 3;
export const UNKNOWN_STORE = "Unknown store";
const EVIDENCE_MAX = 5;
const DAY = 86_400_000;

/** A video's words, as a read gave them (never kept in the record, so never exported). */
export interface VideoText {
  url: string;
  title: string;
  text: string;
  published_at: string | null;
}

export interface PartnerEvidence {
  where: "bio" | "link" | "page" | "video";
  /** "YouTube About", "their links", "linktr.ee/x", a video's title. */
  source: string;
  /** The video or the link page (never the store's link). */
  url?: string;
  /** When the video was posted. */
  date?: string;
  /** The words it was found in. */
  text: string;
}

export interface Partner {
  name: string;
  coupon?: string;
  ref?: string;
  sure: boolean;
  /** Why it's only possible. */
  why?: string;
  evidence: PartnerEvidence[];
}

export type PartnershipResult = "found" | "possible" | "none" | "partial";

export interface PartnershipCheck {
  /** "none" only when everything was read; "partial": nothing found, but something couldn't be read. */
  result: PartnershipResult;
  at: string;
  rules: number;
  partners: Partner[];
  /** "bio", "links", "videos" and link pages ("linktr.ee/x"): what was read, and what couldn't be. */
  read: string[];
  missed: string[];
  /** How many videos of the last PARTNERSHIP_DAYS were read. */
  videos: number;
}

/** A lead's partnership: the last check worth keeping, what the user set (it wins, no check touches it), the last try. */
export interface Partnership {
  auto?: PartnershipCheck;
  manual?: { value: "yes" | "none"; name?: string; at: string };
  tried_at?: string;
  tried_rules?: number;
  /** What the last try couldn't read ("" or absent when it all worked). */
  tried_error?: string;
}

/** What a read gave: null = couldn't be read (never "nothing there"). */
export interface LiveText {
  name: string;
  handle: string | null;
  bio: string | null;
  bioRead: boolean;
  bioSource: string;
  /** The platform's links, the bio's and the link pages'. */
  links: CreatorLink[];
  linksRead: boolean;
  /** Link-in-bio pages read / not read ("linktr.ee/x"). */
  pages: string[];
  missedPages: string[];
  videos: VideoText[] | null;
}

// ---------- words ----------

/** Letters and digits only, lowercase, no accents or fancy fonts: "NOIR Ronin" → "noirronin". */
export const foldKey = (s: string): string =>
  s
    .normalize("NFKC")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

const words = (s: string): Set<string> => new Set(s.split(" "));
/** Words that aren't a store's name by themselves. */
const GENERIC = words(
  "robux rbx barato barata baratos baratas baratinho baratinhos barats gamepass gamepasses game pass passes e o a os as ou de da do das dos na no nas nos em com mais para pra por loja lojas lojinha store shop site sites link links aqui abaixo discord servidor server grupo comunidade compre comprem comprar compra cupom cupons codigo code desconto descontos off melhor melhores oficial official meu minha nossa nosso seu seus sua parceria parcerias parceiro parceira parceiros publi publicidade use usem cheap best buy free gratis roblox website instagram tiktok youtube whatsapp telegram twitter facebook novo nova brasil confira acesse clique bio descricao video canal um uma the my our and for get this here entre entrem preco precos frete seguro segura confiavel itens item contas conta jogos jogo produtos produto blox fruits fruit",
);
/** Where a store's name ends. */
const NAME_END = words("e para pra com por que usando use usem usa garanta garantam ganhe ganhem e/ou ou mas pois porque agora hoje aqui tem tenha and with for to get use is na no em the cupom coupon codigo link site por ate so via onde quem da-me compre comprem");
/** Never a store or a brand by this name: platforms, and what "parceria comercial" and "parceria paga" say. */
const NOT_A_NAME = words(
  "roblox youtube tiktok twitch kick instagram discord epicgames epic fortnite google facebook kwai whatsapp comercial comerciais publicidade publicidades contato contatos empresa empresas empresarial paga pago voce voces vcs meu minha ele ela eles elas marca marcas loja lojas canal canais amigos amigo inscritos todos quem patrocinio divulgacao propostas email",
);
const CODE_STOP = words(
  "de do da dos das no na nos nas para pra com e ou o a os as um uma eh meu minha nosso nossa aqui ai abaixo off desconto descontos gratis exclusivo exclusiva link site loja valido valida ativo ativa novo nova hoje que por em use usem usa robux gamepass discord the for my code oficial tem ganhe garanta especial cupom cupons acima seu sua the to and in at on is primeira compra descricao",
);

const URL_IN = /(?:https?:\/\/[^\s<>"'`)\]]+|(?<![\p{L}\p{N}@._/-])(?:[a-z0-9-]+\.)+(?:com\.br|com|gg|net|store|shop|cc|site|io|app|xyz|me|org|ee|br)(?:\/[^\s<>"'`)\]]*)?(?![\p{L}\p{N}@]))/giu;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/;

/** A link as Collector keeps it, plus its "#…" when that carries parameters ("ugphone.com/…/#/r?invitation_code=x"). */
function withHash(raw: string): string | null {
  const u = normalizeUrl(raw);
  const hash = raw.match(/#[^\s#]*\?[^\s#]*=[\w-]*/)?.[0];
  return u && hash ? u + hash : u;
}

/** The URLs written in a line, bare domains too ("roxstore.cc/?ref=x"); never an email's domain. */
export function urlsIn(line: string): string[] {
  const out: string[] = [];
  for (const m of line.replace(new RegExp(EMAIL.source, "g"), " ").matchAll(URL_IN)) {
    const u = withHash(m[0]);
    if (u && !out.includes(u)) out.push(u);
  }
  return out;
}

const ROBUX_NAME = /robux|bux+x?|buux|rbx|gamepass|bloxx$|blox(?:store|shop)/;
const STORE_NAME = /store|shop|loja/;
const storeLike = (name: string): boolean => ROBUX_NAME.test(foldKey(name)) || STORE_NAME.test(foldKey(name));

/** A name as written, cleaned: no emoji or label around it, cut at the first separator; null when nothing in it names
 *  anyone ("Robux barato aqui"). */
export function cleanName(raw: string): string | null {
  let s = raw
    .normalize("NFKC")
    .replace(new RegExp(URL_IN.source, "giu"), " ")
    .replace(/^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}\s*/, "")
    .replace(/[\p{Extended_Pictographic}‍️⃣]/gu, " ")
    .trim()
    .replace(/^[^\p{L}\p{N}@]+/u, "");
  s = s.split(/\s[-–—|•·:]\s|[(){}[\]|•:;,!?“”"]|\s[-–—]|…|→|➜|\n/u)[0]!.trim();
  let toks = s.split(/\s+/).filter(Boolean);
  // "Absolut Store a melhor lojinha do Brasil": the name ends with its Store / Shop
  const shop = toks.findIndex((t, i) => i > 0 && /^(?:store|shop)$/i.test(t));
  if (shop > 0) toks = toks.slice(0, shop + 1);
  while (toks.length > 1 && /^(?:parceria|parceiro|parceira|loja|lojinha|site|discord|servidor|compre|comprar|cupom|use|meu|minha|da|do|na|no|a|o)$/i.test(toks[0]!)) toks.shift();
  const name = toks
    .join(" ")
    .replace(/[^\p{L}\p{N}]+$/u, "")
    .trim();
  if (!name || name.length > 32 || toks.length > 4) return null;
  const keys = toks.map(foldKey).filter(Boolean);
  if (!keys.length || keys.every((k) => GENERIC.has(k) || /^\d+$/.test(k)) || NOT_A_NAME.has(foldKey(name))) return null;
  if (foldKey(name).length < 3) return null;
  return name;
}

/** The name some words start with ("Scar Shop e garanta desconto" → "Scar Shop"): capitalised words up to the first
 *  joining word or punctuation; an @handle on its own. */
export function takeName(rest: string): string | null {
  const out: string[] = [];
  const toks = rest
    .normalize("NFKC")
    .replace(/[\p{Extended_Pictographic}‍️]/gu, " ")
    .trim()
    .replace(/^[^\p{L}\p{N}@]+/u, "")
    .split(/\s+/);
  if (/^@[\w.]{3,30}/.test(toks[0] ?? "")) return toks[0]!.match(/^@[\w.]*\w/)![0];
  for (const t of toks) {
    if (out.length >= 4 || /^https?:|^[^\p{L}\p{N}]/iu.test(t) || /\.(?:com|gg|net|br|cc)\b/i.test(t)) break;
    const bare = t.replace(/[^\p{L}\p{N}&'’]+$/u, "");
    if (!bare || NAME_END.has(foldKey(bare)) || !/^[\p{Lu}\p{N}]/u.test(bare)) break;
    out.push(bare);
    if (bare !== t) break;
  }
  return out.length ? cleanName(out.join(" ")) : null;
}

// ---------- links ----------

/** Donations, link tools, games and big platforms: a link there is no store's. */
const NEUTRAL =
  /(^|\.)(google\.com|goo\.gl|apple\.com|microsoft\.com|spotify\.com|deezer\.com|soundcloud\.com|steampowered\.com|steamcommunity\.com|epicgames\.com|playstation\.com|xbox\.com|nintendo\.com|roblox\.com|ro\.blox\.com|livepix\.gg|pixgg\.com|streamlabs\.com|streamelements\.com|apoia\.se|ko-fi\.com|patreon\.com|paypal\.com|paypal\.me|picpay\.me|nubank\.com\.br|bio\.site|sandwiche\.me|parkvoice\.com|zyo\.se|bsky\.app|reddit\.com|github\.com|medal\.tv|wikipedia\.org|fandom\.com|gmail\.com|hotmail\.com|outlook\.com|mediafire\.com|mega\.nz|capcut\.com|canva\.com|pinterest\.com|snapchat\.com|trovo\.live|change\.org|forms\.gle)$/i;
/** Marketplaces and course sites: their affiliate links and coupons aren't a deal with a store. */
const MARKET =
  /(^|\.)(amazon\.[a-z.]+|amzn\.to|a\.co|mercadolivre\.com(\.br)?|mercadolibre\.com|meli\.la|aliexpress\.[a-z.]+|shopee\.com(\.br)?|shope\.ee|shein\.[a-z.]+|temu\.com|magazineluiza\.com\.br|magazinevoce\.com\.br|magalu\.com|hotmart\.(com|host)|hotm\.art|kiwify\.(com\.br|app|com)|eduzz\.com|monetizze\.com\.br|braip\.com|cakto\.com\.br|kirvano\.com|ticto\.app|perfectpay\.com\.br)$/i;
const MARKET_WORD = /\b(?:shopee|ali\s?express|amazon|mercado\s?livre|magalu|shein|temu|hotmart|kiwify)\b/i;
/** Companies that give a creator a page of theirs to send their audience to ("monetizamos sua audiência"): somebody the
 *  creator promotes, but a page there alone shows no deal. */
const PROGRAMME = /(^|\.)(rocute\.com\.br|bloxcreator\.com)$/i;
/** Where a short link goes isn't known (and isn't followed: it may be a referral). */
const SHORT = /(^|\.)(bit\.ly|tinyurl\.com|cutt\.ly|encurtador\.com\.br|is\.gd|dis\.gd|dsc\.gg|t\.co|rb\.gy|shorturl\.at|abre\.ai|encr\.pw|l1nk\.dev)$/i;

const REF_PARAM = /^(?:ref|refer|referral|ref_?code|ref_?id|aff|aff_?id|affiliate|afiliad[oa]|indicacao|indica|cupom|coupon|discount|promo|parceir[oa]|partner|via|youtuber|tiktoker|streamer|influencer|influenciador[a]?|creator|criador[a]?|partner_?id|invitation_?code|invite_?code|inviter|channel_?code)$/i;
/** Any other parameter is a referral when its value has the creator's name ("?pid=zeca"), but not these: a search, a
 *  profile page. */
const NOT_REF_PARAM = /^(?:q|s|query|search|busca|keyword|user|user_?name|name|profile|handle|channel|lang|hl)$/i;
/** An id nobody types: a referral, but no code to show. */
const OPAQUE = /^[0-9a-f-]{20,}$/i;
/** Short names too, only on a Robux store's domain. */
const REF_PARAM_SHORT = /^(?:r|f|a|c|u|code|invite)$/i;
const REF_VALUE = /^[\p{L}\p{N}_.-]{2,40}$/u;

const SLD = /^(?:com|net|org|co|ind|art|blog|app|dev)$/;
/** A domain's name: "noirronin.com.br" → "noirronin"; a shop builder's subdomain is the shop. */
export function domainCore(host: string): string {
  const p = host.toLowerCase().replace(/^www\./, "").split(".");
  if (/(^|\.)(myshopify\.com|lojavirtualnuvem\.com\.br|nuvemshop\.com\.br|mercadoshops\.com\.br|yampi\.com\.br|cartpanda\.com|go\.link|onelink\.me|app\.link|page\.link|netlify\.app|vercel\.app)$/.test(host) && p.length > 2) return foldKey(p[0]!);
  if (p.length > 2 && SLD.test(p[p.length - 2]!)) return foldKey(p[p.length - 3]!);
  return foldKey(p[p.length - 2] ?? p[0]!);
}

/** A referral in a link to a store: its code ("" when it has none), or null when it isn't one. `who`: the creator (a
 *  value with their name in it is one, whatever the parameter). */
export function refOf(url: string, who?: { name: string; handle: string | null }): string | null {
  let u: URL;
  try {
    u = new URL(withHash(url) ?? url);
  } catch {
    return null;
  }
  const host = hostOf(u.toString()) ?? "";
  if (!isStoreHost(u.toString())) return null;
  const robux = ROBUX_NAME.test(domainCore(host));
  const params = [...u.searchParams, ...new URLSearchParams(u.hash.split("?")[1] ?? "")];
  const codes = params.filter(([k, v]) => REF_VALUE.test(v) && (REF_PARAM.test(k) || (robux && REF_PARAM_SHORT.test(k)) || (!!who && !NOT_REF_PARAM.test(k) && /\p{L}/u.test(v) && ownShop(v, who)))).map(([, v]) => v);
  if (codes.length) return codes.find((v) => !OPAQUE.test(v)) ?? "";
  const m = u.pathname.match(/\/(?:r|ref|aff|afiliad[oa]|parceir[oa]|cupom|coupon)(?:\/([^/]{2,40}))?\/?$/i);
  return m ? (m[1] && REF_VALUE.test(m[1]) ? m[1] : "") : /\/promotion\/?$/i.test(u.pathname) ? "" : null;
}

/** A site that could be a store's: not a social network, a link page, a short link, a marketplace or a known platform. */
function isStoreHost(url: string): boolean {
  const h = hostOf(url) ?? "";
  return !!h && kindOf(url) === "website" && !isLinkInBio(url) && !NEUTRAL.test(h) && !MARKET.test(h) && !SHORT.test(h) && !PROGRAMME.test(h);
}

/** A link Collector must not open looking for an email: a referral, or one that may be (a short link, a marketplace's, a
 *  Robux store's, one labelled with a coupon): a visit could count as a click of theirs. Their own site isn't one. */
export function referralLink(url: string, label: string | null = null): boolean {
  const h = hostOf(normalizeUrl(url) ?? url) ?? "";
  if (SHORT.test(h) || MARKET.test(h) || PROGRAMME.test(h)) return true;
  return refOf(url) !== null || (isStoreHost(url) && (ROBUX_NAME.test(domainCore(h)) || PROMO.test(label ?? "") || COUPON.test(label ?? "")));
}

// ---------- rules ----------

const COUPON = /\b(?:cupo[mn]|cupons|coupon|c[oó]digo\s+(?:de\s+desconto|promocional|de\s+parceir[oa])|promo\s?code|discount\s+code)\b/iu;
const PLAIN_CODE = /\bc[oó]digo\b/iu;
const OFF = /desconto|\d+\s*%|\boff\b/iu;
/** A platform's creator programme, not a store's deal. */
const CREATOR_CODE = /\bstar\s?-?codes?\b|\bcreator\s?codes?\b|c[oó]digo\s+d[eo]\s+(?:criador|apoio|apoiador)|support[\s-]a[\s-]creator|\bepic\s+games\b|loja\s+de\s+itens/iu;
const PROMO = /\b(?:robux|rbx|game\s?pass(?:es)?)\b[^\n]{0,30}(?:\bbarat\p{L}*|\bdescontos?\b|\bmais em conta\b|\bacess[ií]ve(?:l|is)\b|\bcheap\b)|\b(?:barat\p{L}+|cheap)\b[^\n]{0,15}\brobux\b|\bloj(?:a|inha)\s+d[eo]s?\s+robux\b/iu;
const BUY = /\b(?:compre|comprem|garanta|buy)\b[^\n]{0,25}\b(?:robux|game\s?pass(?:es)?)\b/iu;
const SHOP_WORD = /\b(?:lojas?|lojinhas?|store|shop|merch|camisetas|moletons|produtos)\b/iu;
const PAID_TAG = /(?:^|\s)#(?:publi|publicidade|ad|ads|sponsored|parceriapaga|patrocinado)(?![\p{L}\p{N}_])/iu;
/** A video's chapter that is an ad: "01:39 - 02:12 Publi". */
const AD_CHAPTER = /^\W*(?:\d{1,2}:)?\d{1,2}:\d{2}\b[\d:\s–—-]*(?:publi|publicidade|an[uú]ncio|patrocinador)\s*$/iu;
/** "Contato para parcerias", "aberto a propostas": wants partners, says nothing about having one. */
const WANTS = /\b(?:contatos?|contact|comercia(?:l|is)|profissional|e-?mail|assessoria|propostas?|interessad[oa]s?|fechar|abert[oa]s?|aceito|aceitamos|busco|buscamos|procuro|procurando|quer(?:o|em)?\s+(?:ser|fazer|uma?)|chama|business|inquir\w+|para\s+parcerias?|for\s+partnerships?)\b/iu;
const NEG = [
  /\bn[ãa]o\s+(?:\p{L}+\s+){0,2}(?:divulg|promov|vend[oe]|recomend|indic|trabalh)\p{L}*/iu,
  /\b(?:n[ãa]o|nunca|jamais|sem)\s+(?!esque|perc|deix|fi(?:que|car)|demor|vacil|perde)(?:\p{L}+\s+){0,3}(?:parceri|parceir|patroc|publi(?:cidade)?\b|cupo[mn]|afiliad|propaganda)\p{L}*/iu,
  /\b(?:not|no|never|don['’]?t|isn['’]?t)\s+(?:\p{L}+\s+){0,3}(?:sponsor|partner|promot|affiliat|coupon)\p{L}*/iu,
];

/** The line says they don't promote or partner (it's left out whole). */
export const negated = (line: string): boolean => NEG.some((r) => r.test(line));

/** The code a coupon line gives ("CUPOM 5% OFF: POLHO5", "cupom (Chaves)", "Cupom: ''VOLK5''"), or null. */
export function couponCode(line: string): string | null {
  const s = line.normalize("NFKC");
  if (CREATOR_CODE.test(s)) return null;
  const rev = s.match(/\b(?:use|usem|usa|digite|coloque)\s+["'“‘({[]*([\p{L}\p{N}_]{3,20})["'”’)}\]]*\s+(?:no|como|de)\s+cupom/iu);
  if (rev && !CODE_STOP.has(foldKey(rev[1]!))) return rev[1]!;
  const at = s.match(COUPON) ?? (OFF.test(s) ? s.match(PLAIN_CODE) : null);
  if (!at) return null;
  const rest = s
    .slice(at.index! + at[0].length)
    .replace(new RegExp(URL_IN.source, "giu"), " ")
    .replace(/(?:\bde\s+)?\d+\s*%(?:\s*(?:off|de\s+descontos?))?/giu, " ")
    .replace(/^\s*(?:s\b\s*)?(?:de\s+descontos?|exclusiv[oa]|promocional|é|eh|do\s+canal|off)?\s*(?:é|eh)?(?=[\s:="“”'‘({[*])/iu, "");
  const m = rest.match(/^([\s:：=*~_\-–—>→➜👉"“”'‘’`´«»()[\]{}<]*)([\p{L}\p{N}][\p{L}\p{N}_]{1,19})(?![\p{L}\p{N}])/u);
  if (!m) return null;
  const code = m[2]!;
  const marked = /[:：="“”'‘’`´«»([{<>→➜👉]/u.test(m[1]!);
  if (CODE_STOP.has(foldKey(code))) return null;
  return marked || /\p{Lu}|\d/u.test(code) ? code : null;
}

interface Signal {
  name: string | null;
  host: string | null;
  coupon?: string;
  ref?: string;
  sure: boolean;
  why?: string;
  store: boolean;
  /** The link's label or address has the creator's own name (a merch page of theirs). */
  own?: boolean;
  ev: PartnerEvidence;
}

type Src = Omit<PartnerEvidence, "text">;

/** The way `host` is written somewhere in their words ("Noir Ronin" for noirronin.com.br), else the domain. */
function nameFor(host: string, corpus: string): string {
  const core = domainCore(host);
  let caps: string | null = null;
  if (core.length >= 4)
    for (const line of corpus.split("\n")) {
      const toks = line
        .normalize("NFKC")
        .replace(new RegExp(URL_IN.source, "giu"), " ")
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean);
      for (let i = 0; i < toks.length; i++)
        for (let n = 1; n <= 4 && i + n <= toks.length; n++) {
          const s = toks.slice(i, i + n).join(" ");
          if (foldKey(s) !== core) continue;
          if (s !== s.toUpperCase() && s !== s.toLowerCase()) return s;
          if (s === s.toUpperCase()) caps ??= s;
        }
    }
  return caps ?? host;
}

const quote = (line: string): string => {
  const s = line.replace(/\s+/g, " ").trim();
  return s.length > 160 ? `${s.slice(0, 159)}…` : s;
};

const DEFAULT_LABELS = new Set((["youtube", "instagram", "tiktok", "twitter", "twitch", "kick", "discord", "facebook", "kwai", "whatsapp", "telegram", "threads", "roblox", "linkinbio", "email", "website"] as LinkKind[]).map((k) => kindLabel(k)));

/** What an explicit "parceria com X" / "patrocinado por X" names, and whether it's surely a deal. */
function explicitName(line: string, backed: boolean): { name: string; sure: boolean; why?: string } | null {
  if (EMAIL.test(line) || WANTS.test(line)) return null;
  const s = line.normalize("NFKC");
  const by = s.match(/\b(?:patrocinad[oa]s?\s+(?:por|pel[ao]s?)|sponsored\s+by|patrocinador(?:a|es)?(?:\s+oficial)?\s*[:–-])\s*(.+)/iu);
  const n1 = by ? takeName(by[1]!) : null;
  if (n1) return { name: n1, sure: true };
  // "Influencer oficial do Adopt Me!": a role with a brand or a game; nothing says it's paid.
  const role = s.match(/\b(?:(?:influencer|influenciador[a]?|criador[a]?)\s+oficial|embaixador[a]?|ambassador)\s+(?:oficial\s+)?(?:verificad[oa]\s+)?(?:d[aeo]s?|pel[ao]s?|of|for)\s+(.+)/iu);
  const n0 = role ? takeName(role[1]!) : null;
  if (n0) return { name: n0, sure: backed, why: "an official influencer, no sign it's paid" };
  const rules: RegExp[] = [
    /\bparceria\s+(?:paga\s+)?com\s+(?:(?:[ao]s?|loja)\s+)*(.+)/iu,
    /\bparceir[oa]s?\s+(?:oficia(?:l|is)\s+)?d[aeo]s?\s+(.+)/iu,
    /\bparceir[oa]s?(?:\s+oficia(?:l|is))?\s*[:：–-]\s*(.+)/iu,
  ];
  for (const r of rules) {
    const m = s.match(r);
    const n = m ? takeName(m[1]!) : null;
    if (n && !NOT_A_NAME.has(foldKey(n))) return { name: n, sure: backed || storeLike(n) || /parceria\s+paga|parceir[oa]s?\s+oficia/iu.test(s) };
  }
  // "PARCERIA IBUUX (CUPOM: KAP)": only with a code or a link beside it
  const direct = backed ? s.match(/\bparceria\s+([\p{Lu}@].*)/iu) : null;
  const n2 = direct ? takeName(direct[1]!) : null;
  return n2 ? { name: n2, sure: true } : null;
}

/** One text's signals. `label` lines (a link's label and its URL) stand alone; a bio's and a video's lines read the
 *  links and names up to two lines away (not over a blank line). */
function scan(text: string, src: Src, corpus: string, who: { name: string; handle: string | null }, isLink = false): Signal[] {
  const out: Signal[] = [];
  const lines = text.split(/\r\n|\r|\n/);
  const info = lines.map((raw) => {
    const s = raw.normalize("NFKC");
    const off = negated(s);
    const urls = off ? [] : urlsIn(s);
    const isCode = !off && !CREATOR_CODE.test(s) && (COUPON.test(s) || (OFF.test(s) && PLAIN_CODE.test(s) && urls.some((u) => refOf(u) !== null)));
    // A bare "Código: zeca1" is mostly a game's: it's theirs when it has their name in it, beside a link out.
    const plain = !off && !isCode && !CREATOR_CODE.test(s) && urls.some((u) => isStoreHost(u) || SHORT.test(hostOf(u) ?? "")) ? (s.match(/\bc[oó]digo\s*[:：=]\s*["'“”]?([\p{L}\p{N}_]{3,20})/iu)?.[1] ?? null) : null;
    return { raw, s, off, urls, code: isCode ? couponCode(s) : plain && ownShop(plain, who) ? plain : null, coupon: !off && !CREATOR_CODE.test(s) && COUPON.test(s), promo: !off && !CREATOR_CODE.test(s) && PROMO.test(s), buy: !off && !CREATOR_CODE.test(s) && BUY.test(s) };
  });
  const store = (i: number): string | null => info[i]?.urls.find(isStoreHost) ?? null;
  /** The lines near `i`, nearest first (after before before), up to a blank line. */
  const near = (i: number): number[] => {
    const down: number[] = [];
    const up: number[] = [];
    for (let k = 1; k <= 2 && lines[i + k]?.trim(); k++) down.push(i + k);
    // "… cupom X ⬇️", a blank line, then the store
    if (!down.length && /(?:[⬇👇⤵↓]\ufe0f?|[:：])\s*$/u.test(lines[i]!.trim())) {
      const next = lines.findIndex((x, k) => k > i && x.trim());
      if (next > 0 && next <= i + 3) down.push(next);
    }
    for (let k = 1; k <= 2 && lines[i - k]?.trim(); k++) up.push(i - k);
    return [down[0], up[0], down[1], up[1]].filter((x): x is number => x !== undefined);
  };
  /** `from`: the line beside it that names the partner, quoted too. */
  const add = (i: number, x: Omit<Signal, "ev">, from = -1): void => {
    out.push({ ...x, ev: { ...src, text: quote(lines[i]!) + (from >= 0 ? ` / ${quote(lines[from]!)}` : "") } });
  };
  /** A name a promo or coupon line gives: "… na Scar Shop", "Noir Ronin (Cupom …". */
  const nameIn = (s: string): string | null => {
    for (const m of s.matchAll(/(?:^|[\s)])(?:na|no|da|do|at|from)\s+(?:loja\s+|site\s+)?(?=[\p{Lu}\p{N}@])/giu)) {
      const n = takeName(s.slice(m.index! + m[0].length));
      if (n) return n;
    }
    const at = s.match(COUPON);
    const pre = at ? s.slice(0, at.index!) : "";
    if (/[([|:–—-]\s*$/u.test(pre)) return cleanName(pre.replace(/[([|:–—\s-]+$/u, ""));
    // "Ugphone 4hrs Teste (Código: zeca1)": the name ends at the offer
    const offer = s.match(/^(.*?)\(\s*c[oó]digo\b/iu);
    if (offer) return cleanName(offer[1]!.replace(/\s+\d.*$/u, ""));
    // "AnomalyaBuxx (só os robux baratão):", its link under it
    const before = s.match(/^([^(]+)\((?=[^)]*\brobux\b)/iu);
    const n = before ? cleanName(before[1]!) : null;
    if (n && storeLike(n)) return n;
    return null;
  };

  info.forEach((l, i) => {
    if (l.off || !l.s.trim()) return;
    const market = MARKET_WORD.test(l.s) || l.urls.some((u) => MARKET.test(hostOf(u) ?? ""));
    // Referral links, wherever they are.
    for (const u of l.urls) {
      const at = hostOf(u)!;
      if (PROGRAMME.test(at) && new URL(u).pathname.length > 1) add(i, { name: nameFor(at, corpus), host: at, sure: false, why: "their page on a creators' site, no sign of a deal", store: false });
      const ref = refOf(u, who);
      if (ref === null) continue;
      const host = hostOf(u)!;
      // a line that's only the link: the one above it says what it is ("Baixe agora … -")
      const above = !isLink && i > 0 && !lines[i - 1]!.match(/https?:/) && lines[i - 1]!.trim() && /^\S*$/.test(l.s.trim()) ? i - 1 : -1;
      add(i, { name: nameFor(host, corpus), host, ...(ref ? { ref } : {}), sure: true, store: true }, above);
    }
    const url = store(i);
    const explicit = explicitName(l.s, !!l.code || !!url);
    if (explicit) add(i, { name: explicit.name, host: null, ...(l.code ? { coupon: l.code } : {}), sure: explicit.sure, ...(explicit.sure ? {} : { why: explicit.why ?? "may be another creator" }), store: explicit.sure });
    if (l.coupon || l.code) {
      if (market) return;
      let name = explicit?.name ?? (isLink ? cleanName(l.s.slice(0, l.s.match(COUPON)?.index ?? 0)) : null) ?? nameIn(l.s);
      let host = url ? hostOf(url) : null;
      let from = -1;
      if (!name && !host && !isLink)
        for (const k of near(i)) {
          const n = info[k]!;
          if (n.off || MARKET_WORD.test(n.s)) continue;
          // another coupon's line has its own store
          if (n.code && n.code !== l.code) continue;
          const u = store(k);
          if (u && !(n.coupon && n.code !== l.code)) host = hostOf(u);
          else if (n.promo || n.buy) name = nameIn(n.s);
          else if (n.urls.some((x) => kindOf(x) === "discord")) {
            // "🟣 Saturn Store: discord.gg/x"
            const label = cleanName(n.s);
            if (label && storeLike(label)) name = label;
          }
          if (name || host) {
            from = k;
            break;
          }
        }
      if (!name && host) name = nameFor(host, corpus);
      // A coupon with no code and no store says too little in a video; in a bio it may be one.
      if (l.code) add(i, { name, host, coupon: l.code, sure: true, store: true }, from);
      else if (name || host) add(i, { name, host, sure: true, store: true }, from);
      else if (src.where !== "video") add(i, { name: null, host: null, sure: false, why: "a coupon, no code or store", store: true });
      return;
    }
    if (l.promo || l.buy) {
      if (market) return;
      const name = nameIn(l.s);
      let host = url ? hostOf(url) : null;
      const next = !isLink && !host && lines[i + 1]?.trim() && !info[i + 1]!.off && !info[i + 1]!.coupon ? store(i + 1) : null;
      if (next) host = hostOf(next);
      if (host) add(i, { name: nameFor(host, corpus), host, sure: true, store: true }, next ? i + 1 : -1);
      else if (name && (l.promo || storeLike(name))) add(i, { name, host: null, sure: true, store: true });
      else if (l.promo && !isLink && (src.where !== "video" || l.urls.some((u) => kindOf(u) === "discord" || SHORT.test(hostOf(u) ?? "")))) add(i, { name: null, host: null, sure: false, why: "cheap Robux, no store named", store: true });
    }
    if (PAID_TAG.test(l.s) || AD_CHAPTER.test(l.s)) {
      const at = [...l.s.matchAll(/@[\w.]*\w/g)].map((m) => m[0]);
      add(i, { name: at.length === 1 ? at[0]! : null, host: null, sure: false, why: "marked as an ad", store: false });
    }
  });
  return out;
}

/** What a link itself says, past its label's words: a Robux store's or another store's site, or a labelled Discord. */
function scanLink(l: CreatorLink, src: Src, corpus: string, who: { name: string; handle: string | null }): Signal[] {
  const url = normalizeUrl(l.url);
  if (!url || /^mailto:/i.test(l.url) || (EMAIL.test(l.url) && !/^https?:/i.test(l.url))) return [];
  const label = l.label && !DEFAULT_LABELS.has(l.label) && !urlsIn(l.label).length ? l.label.normalize("NFKC") : "";
  if (negated(label) || CREATOR_CODE.test(label)) return [];
  const line = `${label} ${l.url}`.trim();
  const out = scan(line, src, corpus, who, true);
  if (out.length || MARKET_WORD.test(label)) return out;
  const host = hostOf(url)!;
  const ev: PartnerEvidence = { ...src, text: quote(line) };
  const name = label ? cleanName(label) : null;
  const promo = PROMO.test(label);
  if (kindOf(url) === "discord" || SHORT.test(host)) {
    const robux = !!name && ROBUX_NAME.test(foldKey(name));
    if (name && (promo || robux)) return [{ name, host: null, sure: true, store: true, ev }];
    if (promo) return [{ name: null, host: null, sure: false, why: "cheap Robux, no store named", store: true, ev }];
    if (name && STORE_NAME.test(foldKey(name))) return [{ name, host: null, sure: false, why: "a store's link, no sign of a deal", store: true, ev }];
    return [];
  }
  if (!isStoreHost(url)) return [];
  const site = nameFor(host, corpus);
  if (promo || ROBUX_NAME.test(domainCore(host))) return [{ name: site, host, sure: true, store: true, ev }];
  if (SHOP_WORD.test(label) || STORE_NAME.test(domainCore(host))) return [{ name: site, host, sure: false, why: "a store's link, no sign of a deal", store: true, own: ownShop(`${label} ${new URL(url).pathname}`, who), ev }];
  return [];
}

/** Whether a store's name or domain is the creator's own ("LOJA RREZE" → rreze.com.br). */
export function ownShop(nameOrCore: string, who: { name: string; handle: string | null }): boolean {
  const k = foldKey(nameOrCore);
  const full = [foldKey(who.name), foldKey(who.handle ?? "")].filter((x) => x.length >= 4);
  if (full.some((x) => k.includes(x) || (k.length >= 5 && x.includes(k)))) return true;
  const toks = who.name
    .normalize("NFKC")
    .split(/[^\p{L}\p{N}]+/u)
    .map(foldKey)
    .filter((x) => x.length >= 3 && !GENERIC.has(x) && !/^(?:games?|gamer|gaming|play|player|oficial|ofc|canal|city|blox|rblx|rbx|tv|yt|star|the|super|mega|king|pro|dragon|scar|shadow|dark)$/.test(x));
  return toks.some((t, i) => (t.length >= 5 && k.includes(t)) || (i === 0 && k.startsWith(t)));
}

const isCurrent = (date: string | null | undefined, now: number): boolean => {
  const t = date ? Date.parse(date) : NaN;
  return Number.isFinite(t) && now - t <= PARTNERSHIP_DAYS * DAY;
};

/** Signals about the same partner become one: the same name or domain, or the same coupon. */
function merge(signals: Signal[], who: { name: string; handle: string | null }, links: CreatorLink[]): Partner[] {
  interface Group {
    keys: Set<string>;
    sigs: Signal[];
  }
  const keysOf = (s: Signal): string[] => [...(s.name ? [foldKey(s.name.includes(".") && hostOf(`https://${s.name}`) ? domainCore(s.name) : s.name)] : []), ...(s.host ? [domainCore(s.host)] : [])].filter(Boolean);
  const groups: Group[] = [];
  const join = (s: Signal, keys: string[]): void => {
    const hits = groups.filter((g) => keys.some((k) => g.keys.has(k)));
    const g = hits[0] ?? { keys: new Set<string>(), sigs: [] };
    if (!hits.length) groups.push(g);
    for (const o of hits.slice(1)) {
      g.sigs.push(...o.sigs);
      for (const k of o.keys) g.keys.add(k);
      groups.splice(groups.indexOf(o), 1);
    }
    g.sigs.push(s);
    for (const k of keys) g.keys.add(k);
  };
  const unnamed: Signal[] = [];
  for (const s of signals) {
    const keys = keysOf(s);
    if (keys.length) join(s, keys);
    else unnamed.push(s);
  }
  // "Eclipse" and eclipsebuxx.com in the same video are one: a name the other starts with, found together.
  for (let i = 0; i < groups.length; i++)
    for (let j = groups.length - 1; j > i; j--) {
      const a = groups[i]!;
      const b = groups[j]!;
      const alike = [...a.keys].some((x) => [...b.keys].some((y) => x !== y && Math.min(x.length, y.length) >= 5 && (x.startsWith(y) || y.startsWith(x))));
      const together = a.sigs.some((x) => x.ev.where === "video" && b.sigs.some((y) => y.ev.url === x.ev.url));
      if (!alike || !together || !a.sigs.some((x) => x.sure) || !b.sigs.some((x) => x.sure)) continue;
      a.sigs.push(...b.sigs);
      for (const k of b.keys) a.keys.add(k);
      groups.splice(j, 1);
    }
  const couponOf = (g: Group): string[] => g.sigs.flatMap((s) => [s.coupon, s.ref]).filter((x): x is string => !!x).map(foldKey);
  const bare: Signal[] = [];
  for (const s of unnamed) {
    const same = s.coupon ? groups.find((g) => couponOf(g).includes(foldKey(s.coupon!))) : undefined;
    const stores = groups.filter((g) => g.sigs.some((x) => x.store));
    // A code in the bio or links goes with the one store they link, when that store has no code of its own there.
    const only = s.ev.where !== "video" && stores.length === 1 && !stores[0]!.sigs.some((x) => x.coupon) && stores[0]!.sigs.some((x) => x.ev.where !== "video") ? stores[0] : undefined;
    const g = same ?? (s.coupon ? only : s.store && stores.length ? null : undefined);
    if (g === null) continue; // "Robux barato aqui": a named store says it better
    if (g) g.sigs.push(s);
    else bare.push(s);
  }
  // A paid-ad tag says nothing new beside a partner named in the same video.
  const named = new Set(groups.flatMap((g) => g.sigs.map((s) => s.ev.url).filter(Boolean)));
  const rest = bare.filter((s) => s.store || !named.has(s.ev.url));
  const byCode = new Map<string, Signal[]>();
  for (const s of rest) {
    const k = s.coupon ? foldKey(s.coupon) : s.store ? "-" : "ad";
    byCode.set(k, [...(byCode.get(k) ?? []), s]);
  }
  // …and an unnamed store without a code nothing beside one with a code.
  if ([...byCode.keys()].some((k) => k !== "-" && k !== "ad")) byCode.delete("-");
  const ownLinks = links.some((l) => /\b(?:minha|nossa|my|our)\s+(?:loj|store|shop)/iu.test(l.label ?? ""));
  const toPartner = (sigs: Signal[], keys: Set<string>, fallback: string): Partner => {
    const sure = sigs.filter((s) => s.sure);
    const names = [...sure, ...sigs].map((s) => s.name).filter((n): n is string => !!n);
    const name = names.find((n) => !n.includes(".") && n !== n.toUpperCase()) ?? names.find((n) => !n.includes(".")) ?? names[0] ?? sigs.find((s) => s.host)?.host ?? fallback;
    const own = [...keys].some((k) => ownShop(k, who)) || sigs.some((s) => s.own) || (ownLinks && sigs.every((s) => /\b(?:minha|nossa|my|our)\s/iu.test(s.ev.text)));
    const coupon = sigs.find((s) => s.coupon)?.coupon;
    const ref = sigs.find((s) => s.ref)?.ref;
    const ok = sure.length > 0 && !own;
    const why = ok ? undefined : own ? "may be their own shop" : sigs.find((s) => s.why)?.why;
    const order = { bio: 0, link: 1, page: 2, video: 3 } as const;
    const seen = new Set<string>();
    const evidence = (ok ? [...sure, ...sigs.filter((s) => !s.sure)] : sigs)
      .map((s) => s.ev)
      .sort((a, b) => order[a.where] - order[b.where] || (b.date ?? "").localeCompare(a.date ?? ""))
      .filter((e) => {
        const k = `${e.where}|${e.url ?? e.source}|${e.where === "video" ? "" : e.text}`;
        return !seen.has(k) && !!seen.add(k);
      })
      .slice(0, EVIDENCE_MAX);
    return { name, ...(coupon ? { coupon } : {}), ...(ref ? { ref } : {}), sure: ok, ...(why ? { why } : {}), evidence };
  };
  const out = groups.map((g) => toPartner(g.sigs, g.keys, UNKNOWN_STORE));
  for (const [k, sigs] of byCode) out.push(toPartner(sigs, new Set(), k === "ad" ? "Unknown brand" : UNKNOWN_STORE));
  return out.sort((a, b) => Number(b.sure) - Number(a.sure) || b.evidence.length - a.evidence.length);
}

/** Checks what a read gave. Older videos don't count; anything that couldn't be read keeps "none" from being said. */
export function checkPartnership(t: LiveText, now = Date.now()): PartnershipCheck {
  const videos = (t.videos ?? []).filter((v) => isCurrent(v.published_at, now));
  const bio = t.bioRead ? (t.bio ?? "") : "";
  const links = t.links.filter((l) => l.source !== "same person" && l.source !== "SpokPay CRM");
  const corpus = [bio, ...links.map((l) => l.label ?? ""), ...videos.flatMap((v) => [v.title, v.text])].join("\n");
  const signals: Signal[] = [];
  if (bio) signals.push(...scan(bio, { where: "bio", source: t.bioSource }, corpus, t));
  const inBio = new Set(urlsIn(bio).map((u) => normalizeUrl(u) ?? u));
  for (const l of links) {
    const page = l.source && t.pages.includes(l.source) ? l.source : null;
    // the bio's own links were read with the words around them
    if (!page && inBio.has(normalizeUrl(l.url) ?? l.url) && (!l.label || DEFAULT_LABELS.has(l.label))) continue;
    signals.push(...scanLink(l, page ? { where: "page", source: page, url: `https://${page}` } : { where: "link", source: "their links" }, corpus, t));
  }
  for (const v of videos) {
    const src: Src = { where: "video", source: v.title || "a video", url: v.url, ...(v.published_at ? { date: v.published_at } : {}) };
    signals.push(...scan(v.title && !v.text.startsWith(v.title) ? `${v.title}\n\n${v.text}` : v.text, src, corpus, t));
  }
  const partners = merge(signals, t, links);
  const missed = [...(t.bioRead ? [] : ["bio"]), ...(t.linksRead ? [] : ["links"]), ...t.missedPages, ...(t.videos ? [] : ["videos"])];
  const read = [...(t.bioRead ? ["bio"] : []), ...(t.linksRead ? ["links"] : []), ...t.pages, ...(t.videos ? ["videos"] : [])];
  const result: PartnershipResult = partners.some((p) => p.sure) ? "found" : partners.length ? "possible" : missed.length ? "partial" : "none";
  return { result, at: new Date(now).toISOString(), rules: PARTNERSHIP_RULES, partners, read, missed, videos: videos.length };
}

// ---------- keeping and showing it ----------

const RANK: Record<PartnershipResult, number> = { partial: 0, none: 1, possible: 2, found: 3 };

/** Keeps a check (or only that it was tried, when it read nothing): what the user set stays, and a check that couldn't
 *  read everything never replaces one that knew more (its date says how old that one is). */
export function keepCheck(old: Partnership | undefined, check: PartnershipCheck | null, error = "", now = Date.now()): Partnership {
  const p: Partnership = { ...(old ?? {}), tried_at: new Date(now).toISOString(), tried_rules: PARTNERSHIP_RULES };
  delete p.tried_error;
  if (!check || !check.read.length) return { ...p, tried_error: error || "nothing could be read" };
  if (check.missed.length) p.tried_error = `couldn't read ${check.missed.join(", ")}`;
  const before = old?.auto && old.auto.rules === check.rules ? effective(old.auto, now) : undefined;
  if (!check.missed.length || !before || RANK[check.result] >= RANK[before.result]) p.auto = check;
  return p;
}

/** A kept check as of `now`: evidence from a video that is no longer recent doesn't count. One left with nothing isn't
 *  "none found" (that wasn't checked): it's to be checked again. */
export function effective(c: PartnershipCheck, now = Date.now()): PartnershipCheck {
  if (!c.partners.length) return c;
  const partners = c.partners.map((p) => ({ ...p, evidence: p.evidence.filter((e) => e.where !== "video" || isCurrent(e.date, now)) })).filter((p) => p.evidence.length);
  return { ...c, partners, result: partners.some((p) => p.sure) ? "found" : partners.length ? "possible" : "partial" };
}

export interface PartnershipView {
  /** "found", "possible", "none", "partial" (not fully checked) or "unchecked". */
  state: PartnershipResult | "unchecked";
  /** "Partner: Rox Store · coupon SMURF", "Possible: rreze.com.br", "None found", "Not checked". */
  line: string;
  /** "in a video, 21 Nov 2026 · checked 29 Nov 2026", "set by you". */
  sub: string;
  /** What the user set ("" automatic) and the name typed. */
  manual: "" | "yes" | "none";
  manualName: string;
  /** The card's mark ("" none): "Partner: Rox Store +1", "Possible partner: …". */
  mark: string;
  names: string[];
  /** The partners' own links, all the card shows: "bloxcreator.com/x" opening https://bloxcreator.com/x; with no URL
   *  found, the partner's domain (or name, with no url). */
  links: { text: string; url: string }[];
  evidence: { head: string; text: string; url: string }[];
}

/** A partner's link as found (the store's URL in their bio, links or a video), else its domain, else its name alone. */
export function partnerLink(p: Partner): { text: string; url: string } {
  const key = foldKey(p.name);
  const found = p.evidence.flatMap((e) => urlsIn(e.text).filter((u) => u !== e.url).map((u) => ({ u, video: e.where === "video" })));
  const theirs = (u: string): boolean => {
    const h = hostOf(u);
    if (!h || !key) return false;
    const core = domainCore(h);
    return foldKey(h).includes(key) || (core.length >= 3 && key.includes(core));
  };
  const url = (found.find((x) => theirs(x.u)) ?? found.find((x) => !x.video) ?? found[0])?.u;
  const show = (u: string): string => u.replace(/^https?:\/\//i, "");
  if (url) return { text: show(url), url };
  const dom = normalizeUrl(p.name);
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(p.name) && dom) return { text: p.name, url: dom };
  return { text: p.name, url: "" };
}

const day = (iso: string): string => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const listed = (xs: string[]): string => xs.map((x) => (x === "bio" || x === "links" || x === "videos" ? `their ${x}` : x)).join(", ");
const whereOf = (e: PartnerEvidence): string => (e.where === "bio" ? "in their bio" : e.where === "link" ? "in their links" : e.where === "page" ? `on ${e.source}` : `in a video${e.date ? `, ${day(e.date)}` : ""}`);
const codeOf = (p: Partner): string => (p.coupon ? `coupon ${p.coupon}` : p.ref ? `ref ${p.ref}` : "");

export function partnershipView(p: Partnership | undefined, now = Date.now()): PartnershipView {
  const a = p?.auto ? effective(p.auto, now) : null;
  const evidence = (a?.partners ?? []).flatMap((x) =>
    x.evidence.map((e) => ({
      head: [x.sure ? x.name : `${x.name} (possible${x.why ? `: ${x.why}` : ""})`, codeOf(x), e.where === "video" ? `video${e.date ? `, ${day(e.date)}` : ""}: ${e.source}` : e.where === "page" ? e.source : whereOf(e)].filter(Boolean).join(" · "),
      text: e.text,
      url: e.url ?? "",
    })),
  );
  const base = { manual: p?.manual?.value ?? ("" as const), manualName: p?.manual?.name ?? "", evidence, links: [] as { text: string; url: string }[] };
  if (p?.manual) {
    const yes = p.manual.value === "yes";
    const name = p.manual.name ?? "";
    // the name typed, as a link when a check found that partner's
    const same = name ? a?.partners.find((x) => foldKey(x.name) === foldKey(name)) : undefined;
    const links = !yes ? [] : [same ? partnerLink(same) : { text: name || "Has a partner", url: "" }];
    return { ...base, links, state: yes ? "found" : "none", line: yes ? (name ? `Partner: ${name}` : "Has a partner") : "No partner", sub: `set by you, ${day(p.manual.at)}`, mark: yes ? (name ? `Partner: ${name}` : "Has a partner") : "", names: yes && name ? [name] : [] };
  }
  const tried = p?.tried_at ? day(p.tried_at) : "";
  if (!a) return { ...base, state: "unchecked", line: "Not checked", sub: tried ? `couldn't be read on ${tried}` : "", mark: "", names: [] };
  const checked = `checked ${day(a.at)}`;
  // a later try that couldn't read everything: what's shown is older than that
  const later = p?.tried_at && p.tried_error && p.tried_at.slice(0, 16) > a.at.slice(0, 16) ? `, not fully read since (tried ${tried})` : "";
  // An old "none" (or one from older rules) isn't said any more: the check that's due may be held back (a platform
  // left alone), and what it would find isn't known.
  if (a.result === "none" && (a.rules < PARTNERSHIP_RULES || now - Date.parse(a.at) > CHECK_STALE_DAYS * DAY)) return { ...base, state: "unchecked", line: "Not checked", sub: `not since ${day(a.at)}`, mark: "", names: [] };
  if (a.result === "none") return { ...base, state: "none", line: "None found", sub: `bio, links${a.read.some((r) => r.includes(".")) ? ", link pages" : ""} and ${a.videos} video${a.videos === 1 ? "" : "s"} of the last ${PARTNERSHIP_DAYS} days · ${checked}${later}`, mark: "", names: [] };
  if (a.result === "partial")
    return { ...base, state: "partial", line: "Not fully checked", sub: `${a.missed.length ? `nothing found, but couldn't read ${listed(a.missed)}` : `the videos it was found in are over ${PARTNERSHIP_DAYS} days old`} · ${checked}${later}`, mark: "", names: [] };
  const shown = a.partners.filter((x) => x.sure === (a.result === "found"));
  const first = shown[0]!;
  const names = shown.map((x) => x.name);
  const head = a.result === "found" ? "Partner" : "Possible partner";
  const each = shown.slice(0, 3).map((x) => (codeOf(x) ? `${x.name} (${codeOf(x)})` : x.name));
  const why = a.result === "possible" && first.why ? `${first.why} · ` : "";
  const part = a.missed.length ? `, couldn't read ${listed(a.missed)}` : "";
  return {
    ...base,
    links: shown.slice(0, 3).map(partnerLink),
    state: a.result,
    line: `${head}: ${each.join(", ")}${shown.length > 3 ? ` +${shown.length - 3}` : ""}`,
    sub: `${why}${whereOf(first.evidence[0]!)} · ${checked}${part}${later}`,
    mark: `${head}: ${first.name}${shown.length > 1 ? ` +${shown.length - 1}` : ""}`,
    names,
  };
}

/** What the user sets: "yes" (with a name or not), "none", or "auto" (back to the checks). Null when it isn't one. */
export function setManual(old: Partnership | undefined, value: string, name: string, now = Date.now()): Partnership | null {
  const p: Partnership = { ...(old ?? {}) };
  delete p.manual;
  if (value === "auto") return p;
  if (value !== "yes" && value !== "none") return null;
  const n = name.replace(/\s+/g, " ").trim().slice(0, 80);
  return { ...p, manual: { value, ...(value === "yes" && n ? { name: n } : {}), at: new Date(now).toISOString() } };
}

/** A saved one as this version understands it (bad parts dropped), undefined when nothing's left. */
export function parsePartnership(raw: unknown): Partnership | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
  const iso = (v: unknown): string | undefined => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : undefined);
  const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const out: Partnership = {};
  const a = r.auto as Record<string, unknown> | undefined;
  if (a && typeof a === "object" && ["found", "possible", "none", "partial"].includes(String(a.result)) && iso(a.at)) {
    const partners = (Array.isArray(a.partners) ? (a.partners as Record<string, unknown>[]) : []).flatMap((p): Partner[] => {
      if (!p || typeof p !== "object" || !str(p.name)) return [];
      const evidence = (Array.isArray(p.evidence) ? (p.evidence as Record<string, unknown>[]) : []).filter((e) => e && typeof e === "object" && ["bio", "link", "page", "video"].includes(String(e.where)) && typeof e.text === "string" && typeof e.source === "string") as unknown as PartnerEvidence[];
      if (!evidence.length) return [];
      return [{ name: str(p.name)!, ...(str(p.coupon) ? { coupon: str(p.coupon)! } : {}), ...(str(p.ref) ? { ref: str(p.ref)! } : {}), sure: p.sure === true, ...(str(p.why) ? { why: str(p.why)! } : {}), evidence }];
    });
    const result = a.result as PartnershipResult;
    // found or possible with nothing to show for it isn't a result
    if (partners.length || result === "none" || result === "partial") out.auto = { result, at: String(a.at), rules: Number(a.rules) || 0, partners, read: strs(a.read), missed: strs(a.missed), videos: Number(a.videos) || 0 };
  }
  const m = r.manual as Record<string, unknown> | undefined;
  if (m && typeof m === "object" && (m.value === "yes" || m.value === "none") && iso(m.at)) out.manual = { value: m.value, ...(str(m.name) ? { name: str(m.name)! } : {}), at: String(m.at) };
  if (iso(r.tried_at)) out.tried_at = String(r.tried_at);
  if (typeof r.tried_rules === "number") out.tried_rules = r.tried_rules;
  if (str(r.tried_error)) out.tried_error = str(r.tried_error)!;
  return Object.keys(out).length ? out : undefined;
}
