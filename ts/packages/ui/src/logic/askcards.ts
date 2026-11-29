import { secrets } from "@harbor/store";

/** A key request's card over the composer (asks.slint `AskCard`). */
export interface AskCardData {
  id: string;
  title: string;
  reason: string;
  how: string;
  note: string;
  /** "value" (a field for the key), "use" or "env"; "" for another PC's chat, answered there. */
  kind: string;
  /** The answers offered, primary first; "" hides one. */
  go: string;
  alt: string;
  alt2: string;
  /** "Deny" while the agent waits for it, "Dismiss" once its chat moved on. */
  no: string;
  muted: boolean;
}

const MAX_REASON = 400;
const clip = (s: string): string => {
  const c = [...s];
  return c.length > MAX_REASON ? `${c.slice(0, MAX_REASON).join("")}…` : s;
};

/** The spans a card offers: how long as asked, shorter ones, and (a new key) saving it alone. */
export function askSpans(a: secrets.Ask): secrets.Span[] {
  if (a.kind === "env") return [];
  return [...secrets.spans(a.minutes), ...(a.kind === "value" ? [{ kind: "not" } as const] : [])].slice(0, 3);
}

const PASSED = "Asked earlier. The chat has moved on and doesn't wait for it.";

export function askCard(a: secrets.Ask): AskCardData {
  const label = (s: secrets.Span | undefined, primary: boolean): string => {
    if (s === undefined) return "";
    if (s.kind === "not") return "Save only";
    const t = secrets.minutesLabel(s.minutes);
    return primary ? `${a.kind === "value" ? "Save and allow" : "Allow"} ${t}` : t;
  };
  const [go, alt, alt2] = askSpans(a);
  const what =
    a.kind === "value"
      ? "Kept on this PC, never in the chat. The agent never sees it."
      : a.kind === "use"
        ? "The agent runs commands with it set, and never sees it."
        : "Hub writes it to the file. A .env file is plain text: the agent's own tools can read it.";
  return {
    id: a.id,
    title: secrets.askTitle(a),
    reason: clip(a.reason),
    how: clip(a.how_to_get),
    note: a.passed ? PASSED : what,
    kind: a.kind,
    go: a.kind === "env" ? "Write" : label(go, true),
    alt: label(alt, false),
    alt2: label(alt2, false),
    no: a.passed ? "Dismiss" : "Deny",
    muted: a.passed,
  };
}

/** The answer a card's button gives (`pick`: 0 the primary one, 1, 2; -1 Deny or Dismiss). */
export function askAnswer(a: secrets.Ask, pick: number, value: string): Record<string, unknown> {
  if (pick < 0) return { dismiss: true };
  const span = askSpans(a)[pick];
  return { ...(a.kind === "value" ? { value } : {}), ...(span === undefined ? {} : { span }) };
}

/** A copy's cards, from the `asks` its home PC sent in its status: read and dismissed here, answered on `home`. */
export function copyCards(status: unknown, home: string): AskCardData[] {
  const list = typeof status === "object" && status !== null ? (status as { asks?: unknown }).asks : null;
  if (!Array.isArray(list)) return [];
  return list.flatMap((v: unknown) => {
    const o = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.text !== "string") return [];
    const passed = o.passed === true;
    return [{ id: o.id, title: o.text, reason: clip(typeof o.reason === "string" ? o.reason : ""), how: "", note: passed ? PASSED : `Answer it in Hub on ${home}.`, kind: "", go: "", alt: "", alt2: "", no: passed ? "Dismiss" : "Deny", muted: passed }];
  });
}
