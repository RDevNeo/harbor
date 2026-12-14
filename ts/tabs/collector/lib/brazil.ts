// Whether a lead is a Brazilian (pt-BR) creator, from what Collector already keeps of them (no request): the channel's
// country (YouTube's About "Brazil", TikTok's region "BR", the CRM's), a .br address in their links, email or bio, and
// which language their bio and recent video titles read (`langScores`: Portuguese words and spellings against English
// and Spanish ones, over all of it at once: a lead keeps only its 3 newest titles, often short).
// Three answers: "br"; "foreign" (evidence they aren't: another country and nothing Portuguese, Portugal, or no country
// and what they write reads English, Spanish or another script); "unknown" (too little to tell). Used by Big Dogs
// (lib/bigdogs.ts): only Brazilian big creators go there.
import type { CreatorRecord } from "./types.ts";

export type Nationality = "br" | "foreign" | "unknown";

type Lead = Pick<CreatorRecord, "country" | "description" | "links"> & Partial<Pick<CreatorRecord, "recent_videos" | "email" | "contacts">>;

const BR = new Set(["br", "bra", "brazil", "brasil"]);
const PT = new Set(["pt", "prt", "portugal"]);
const norm = (s: string | null | undefined): string => (s ?? "").trim().toLowerCase();

/** A .br address (a site, a link or an email under .br). */
const BR_DOMAIN = /(?:^|[\s/@.(<"'])(?:[a-z0-9-]+\.)+br(?=$|[\s/:?#)>"',;!])/i;

const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean));
/** Only Portuguese (2 points). */
const PT_STRONG = set(`você vocês voce voces vc vcs não nao tô tá né também tambem então entao obrigado obrigada brasil brasileiro
  brasileira brasileiros brasileiras fypbrasil viralbrasil foryoubrasil paravoce pravoce olá oi eu vídeo vídeos inscreva inscrevase
  inscreva-se sininho joguei jogando jogo jogos jogar historinhas historinha muito muita muitos muitas uma umas`);
/** Common Portuguese, rare in English and Spanish (1 point). */
const PT_WEAK = set(`pra pro gente agora isso isto esse essa esses essas com meu minha meus minhas sou estou quero já vou vamos ficou
  fiz nós hoje ontem melhor pior coisa coisas tudo quando onde quem bem foi fui fazer olha nossa nosso demais sempre novo nova do da
  dos das na nas um uns sem mais seu sua ele ela eles elas ao aos é são está estão ainda depois pouco apenas escolha sair cair
  comida canal gostem espero aleatórios oficial cortes todos dias contato contatos parceria parcerias publi`);
/** English (1 point). */
const EN = set(`the and you your my is are of to in with for this it but what how was were i i'm im don't can't now join our
  us got every so that when just they he she his her who why we have has be not if like will can get out new about all`);
/** Spanish (1 point). */
const ES = set(`el los las y es con por muy pero qué cómo yo del lo su mi tu eres soy hola gracias canal suscríbete juego
  juegos jugando nuevo nueva hoy aquí ahora cuando también`);

/** Letters only Vietnamese uses among the Latin ones. */
const VI = /[ạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹđơư]/u;

/** Points for Portuguese, English, Spanish, and words in a non-Latin script, over every text given (links and emails
 *  left out). A word may count for two languages (canal, agora…): it doesn't tip one over the other. */
export function langScores(texts: string[]): { pt: number; en: number; es: number; other: number } {
  const s = { pt: 0, en: 0, es: 0, other: 0 };
  for (const t of texts) {
    const clean = t.normalize("NFKC").toLowerCase().replace(/https?:\/\/\S+|\S+@\S+|\S+\.(com|net|org|gg|br|tv)\S*/g, " ");
    for (const w of clean.split(/[^\p{L}\p{N}'’-]+/u)) {
      const word = w.replace(/^['’-]+|['’-]+$/g, "").replace(/’/g, "'");
      if (!/\p{L}/u.test(word)) continue;
      // another script, or Vietnamese (its Latin letters with ã and õ among them)
      if (/[^\p{Script=Latin}\p{N}'-]/u.test(word) || VI.test(word)) {
        s.other++;
        continue;
      }
      if (/[ãõ]|^k{3,}$|^(rs){2,}$/.test(word) || PT_STRONG.has(word)) s.pt += 2;
      else if (PT_WEAK.has(word) || /ç|.[nl]h./.test(word) || /^\p{L}{3,}(ei|ou)$/u.test(word)) s.pt += 1;
      if (EN.has(word)) s.en += 1;
      if (ES.has(word) || word.includes("ñ")) s.es += 1;
    }
  }
  return s;
}

export function nationality(c: Lead): Nationality {
  const country = norm(c.country);
  if (BR.has(country)) return "br";
  const addrs = [...(c.links ?? []).map((l) => l.url), c.email ?? "", ...(c.contacts ?? []).map((x) => x.value), c.description ?? ""];
  if (addrs.some((a) => BR_DOMAIN.test(a))) return "br";
  // Portuguese over the bio and titles together, or over the titles alone (a Brazilian's bio is often in English: the
  // titles are what their audience reads)
  const titles = (c.recent_videos ?? []).map((v) => v.title ?? "");
  const s = langScores([c.description ?? "", ...titles]);
  const reads = (x: ReturnType<typeof langScores>) => x.pt >= 3 && x.pt > x.en && x.pt > x.es && x.pt * 2 >= x.other;
  const portuguese = reads(s) || reads(langScores(titles));
  if (portuguese) return PT.has(country) ? "foreign" : "br";
  if (country) return "foreign";
  // no country: foreign only on another language's own evidence
  const rest = Math.max(s.en, s.es, s.other);
  return rest >= 3 && rest > s.pt ? "foreign" : "unknown";
}

export const isBrazilian = (c: Lead): boolean => nationality(c) === "br";
