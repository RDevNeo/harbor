// A person's partnership (Person.partnership): what they get from working with the user, kept as a reminder in the
// panel's PARTNERSHIP section. Nothing is computed from it (no sales, earnings, videos or dates). Money is Brazilian
// reais, typed and shown the Brazilian way ("R$ 1.500,50"). Pure, no imports: the model, the engine and the tab use it.

export type PartnershipEvery = "week" | "month";

/** A commission (% of their sales), a fixed amount every week or month, or a price per video (R$). */
export type Partnership =
  | { kind: "commission"; percent: number }
  | { kind: "fixed"; amount: number; every: PartnershipEvery }
  | { kind: "video"; amount: number };

export type PartnershipKind = Partnership["kind"];

/** The most an amount may be (R$): far above any deal, it only keeps a typo of extra digits out. */
const MAX_AMOUNT = 1e9;

const cents = (n: number): number => Math.round(n * 100) / 100;
const okAmount = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0 && n < MAX_AMOUNT;
const okPercent = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0 && n <= 100;

/** A kept or sent partnership, checked (amounts to the cent); anything else undefined. */
export function normPartnership(v: unknown): Partnership | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (o.kind === "commission" && okPercent(o.percent)) return { kind: "commission", percent: cents(o.percent) };
  if (o.kind === "fixed" && okAmount(o.amount) && (o.every === "week" || o.every === "month")) return { kind: "fixed", amount: cents(o.amount), every: o.every };
  if (o.kind === "video" && okAmount(o.amount)) return { kind: "video", amount: cents(o.amount) };
  return undefined;
}

/** A typed number the Brazilian way: "500", "500,00", "1.500,50", "1500,5"; a dot with one or two digits after it and
 *  no comma is a decimal point ("500.50"). null when it isn't a number. */
function parseNumber(text: string): number | null {
  const s = text.trim();
  if (!s) return null;
  let whole: string;
  let frac = "";
  const comma = s.indexOf(",");
  if (comma >= 0) {
    whole = s.slice(0, comma);
    frac = s.slice(comma + 1);
    if (!/^\d{1,2}$/.test(frac)) return null;
  } else if (/^\d+\.\d{1,2}$/.test(s)) {
    [whole, frac] = s.split(".") as [string, string];
  } else whole = s;
  // thousands: "1.500" and "1.500.000" (groups of three), or digits alone
  if (whole.includes(".")) {
    if (!/^\d{1,3}(\.\d{3})+$/.test(whole)) return null;
    whole = whole.replaceAll(".", "");
  }
  if (!/^\d+$/.test(whole)) return null;
  return Number(`${whole}.${frac || "0"}`);
}

/** An amount typed in reais ("500", "R$ 500,00", "1.500,50"): to the cent, over 0; else null. */
export function parseMoney(text: string): number | null {
  const n = parseNumber(text.replace(/^\s*R\$\s*/i, ""));
  return n !== null && okAmount(cents(n)) ? cents(n) : null;
}

/** A commission typed as "12", "12,5" or "12%": over 0 and at most 100; else null. */
export function parsePercent(text: string): number | null {
  const n = parseNumber(text.replace(/\s*%\s*$/, ""));
  return n !== null && okPercent(cents(n)) ? cents(n) : null;
}

/** "1.500,50": dots between thousands, a comma and two decimals. */
export function formatAmount(n: number): string {
  const [whole, frac] = cents(n).toFixed(2).split(".") as [string, string];
  return `${whole.replace(/\B(?=(\d{3})+$)/g, ".")},${frac}`;
}

/** "R$ 1.500,50". */
export function formatBRL(n: number): string {
  return `R$ ${formatAmount(n)}`;
}

/** "12" or "12,5" (no "%"): the commission as typed back into its field. */
export function formatPercentNumber(n: number): string {
  return String(cents(n)).replace(".", ",");
}

/** The panel card's two lines: "12%" · "Commission", "R$ 500,00 / week" · "Fixed · weekly", "R$ 200,00 / video" ·
 *  "Per video". */
export function partnershipLines(p: Partnership): { title: string; sub: string } {
  if (p.kind === "commission") return { title: `${formatPercentNumber(p.percent)}%`, sub: "Commission" };
  if (p.kind === "fixed") return { title: `${formatBRL(p.amount)} / ${p.every}`, sub: `Fixed · ${p.every === "week" ? "weekly" : "monthly"}` };
  return { title: `${formatBRL(p.amount)} / video`, sub: "Per video" };
}

/** The editor's fields for a deal (or for none): the type picked, its number as typed back, how often. Each type keeps
 *  its own number, so switching types in the editor doesn't lose what was typed. */
export interface PartnershipForm {
  kind: PartnershipKind;
  percent: string;
  fixed: string;
  every: PartnershipEvery;
  video: string;
}

export function partnershipForm(p: Partnership | undefined): PartnershipForm {
  const f: PartnershipForm = { kind: p?.kind ?? "commission", percent: "", fixed: "", every: "month", video: "" };
  if (p?.kind === "commission") f.percent = formatPercentNumber(p.percent);
  if (p?.kind === "fixed") Object.assign(f, { fixed: formatAmount(p.amount), every: p.every });
  if (p?.kind === "video") f.video = formatAmount(p.amount);
  return f;
}

/** The deal the editor's fields make, or null while the picked type's number isn't valid (Save stays off). */
export function partnershipOfForm(f: PartnershipForm): Partnership | null {
  if (f.kind === "commission") {
    const percent = parsePercent(f.percent);
    return percent === null ? null : { kind: "commission", percent };
  }
  const amount = parseMoney(f.kind === "fixed" ? f.fixed : f.video);
  if (amount === null) return null;
  return f.kind === "fixed" ? { kind: "fixed", amount, every: f.every } : { kind: "video", amount };
}
