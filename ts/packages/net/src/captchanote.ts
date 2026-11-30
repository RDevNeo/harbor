import type { Item } from "@harbor/store";

/** A Discord captcha notice's detail: which captcha, and where it stands. */
export interface CaptchaNote {
  captcha: string;
  state: "pending" | "joined" | "closed" | "timeout" | "stopped" | "expired";
  guild: string | null;
}

const STATES = new Set(["pending", "joined", "closed", "timeout", "stopped", "expired"]);

/** The JSON a `captcha` notice carries in its detail; null: not one. */
export function captchaNote(detail: string): CaptchaNote | null {
  let v: unknown;
  try {
    v = JSON.parse(detail);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.captcha !== "string" || o.captcha === "" || typeof o.state !== "string" || !STATES.has(o.state)) return null;
  return { captcha: o.captcha, state: o.state as CaptchaNote["state"], guild: typeof o.guild === "string" && o.guild !== "" ? o.guild : null };
}

/** A captcha notice from another PC, with nothing but which captcha and where it stands: no frame, tap or answer is ever
 *  kept. Any other item, and a notice with only that, is the same object (its hash is its home PC's). */
export function withoutCaptcha(it: Item): Item {
  if (it.kind !== "notice" || it.icon !== "captcha") return it;
  const note = captchaNote(it.detail);
  const keys = note ? Object.keys(JSON.parse(it.detail) as object) : [];
  if (note && keys.every((k) => k === "captcha" || k === "state" || k === "guild")) return it;
  return { ...it, detail: note ? JSON.stringify(note) : "" };
}

/** What there is to say about one: Hub never shows, solves or passes it on. */
export const SOLVE_CAPTCHA = "Solve it in Discord on the MacBook";

/** How a captcha notice draws: one plain line, or nothing (a pending one that has ended since). Hub never shows a
 *  captcha: a person solves it in Discord itself. */
export type CaptchaRole = { role: "outcome" | "none"; note: CaptchaNote };

/** The captcha notices of a transcript, by seq. A pending one with a later notice of the same captcha is
 * superseded (nothing); every other one is its line. */
export function captchaRoles(items: readonly Item[]): Map<number, CaptchaRole> {
  const out = new Map<number, CaptchaRole>();
  const last = new Map<string, number>();
  items.forEach((it, i) => {
    if (it.kind !== "notice" || it.icon !== "captcha") return;
    const note = captchaNote(it.detail);
    if (note === null) return;
    out.set(i, { role: "outcome", note });
    last.set(note.captcha, i);
  });
  for (const [i, r] of out) if (r.note.state === "pending" && (last.get(r.note.captcha) ?? i) > i) r.role = "none";
  return out;
}
