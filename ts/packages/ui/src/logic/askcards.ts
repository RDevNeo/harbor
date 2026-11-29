import { secrets } from "@harbor/store";

/** A key request's card over the composer (asks.slint `AskCard`). */
export interface AskCardData {
  id: string;
  title: string;
  reason: string;
  how: string;
  /** What went wrong with the last answer; the key typed stays. */
  error: string;
  /** The .env file a new key can go in, "" for none. */
  env: string;
  note: string;
  /** "value" (a field for the key), "use" or "env"; "" for another PC's chat, answered there. */
  kind: string;
  /** The answers offered, primary first; "" hides one. */
  go: string;
  alt: string;
  alt2: string;
  alt3: string;
  /** "Deny" while the agent waits for it, "Dismiss" once its chat moved on. */
  no: string;
  muted: boolean;
}

const MAX_REASON = 400;
const MAX_HOW = 1500;
const clip = (s: string, max = MAX_REASON): string => {
  const c = [...s];
  return c.length > max ? `${c.slice(0, max).join("")}…` : s;
};

/** The spans a card offers: how long as asked, shorter ones, and (a new key) saving it alone. */
export function askSpans(a: secrets.Ask): secrets.Span[] {
  if (a.kind === "env") return [];
  return [...secrets.spans(a.minutes), ...(a.kind === "value" ? [{ kind: "not" } as const] : [])];
}

const PASSED = "Asked earlier. The chat has moved on and doesn't wait for it.";

export function askCard(a: secrets.Ask, error = ""): AskCardData {
  const label = (s: secrets.Span | undefined, primary: boolean): string => {
    if (s === undefined) return "";
    if (s.kind === "not") return "Save only";
    const t = secrets.minutesLabel(s.minutes);
    return primary ? `${a.kind === "value" ? "Save and allow" : "Allow"} ${t}` : t;
  };
  const [go, alt, alt2, alt3] = askSpans(a);
  const what =
    a.kind === "value"
      ? "Saved with your Hub keys, which your signed-in PCs share encrypted; never in the chat."
      : a.kind === "use"
        ? "The agent runs commands with it set, and never sees it."
        : "Hub writes it to the file. A .env file is plain text: the agent's own tools can read it.";
  return {
    id: a.id,
    title: secrets.askTitle(a),
    reason: clip(a.reason),
    how: clip(a.how_to_get, MAX_HOW),
    error,
    env: a.kind === "value" ? a.env_file : "",
    note: a.passed ? `${PASSED} ${a.kind === "value" ? "You can still enter it." : "You can still answer."}` : what,
    kind: a.kind,
    go: a.kind === "env" ? "Write" : label(go, true),
    alt: label(alt, false),
    alt2: label(alt2, false),
    alt3: label(alt3, false),
    no: a.passed ? "Dismiss" : "Deny",
    muted: a.passed,
  };
}

/** The answer a card's button gives (`pick`: 0 the primary one, 1 to 3 the others; -1 Deny or Dismiss), a new key kept in
 *  Hub ("hub"), only the .env file ("env") or "both". */
export function askAnswer(a: secrets.Ask, pick: number, value: string, keep = "hub"): Record<string, unknown> {
  if (pick < 0) return { dismiss: true };
  if (a.kind === "value" && keep === "env") return { value, keep };
  const span = askSpans(a)[pick];
  return { ...(a.kind === "value" ? { value, keep } : {}), ...(span === undefined ? {} : { span }) };
}

/** A copy's cards, from the `asks` its home PC sent in its status: read and dismissed here, answered on `home`. */
export function copyCards(status: unknown, home: string): AskCardData[] {
  const list = typeof status === "object" && status !== null ? (status as { asks?: unknown }).asks : null;
  if (!Array.isArray(list)) return [];
  return list.flatMap((v: unknown) => {
    const o = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.text !== "string") return [];
    const passed = o.passed === true;
    return [{ id: o.id, title: o.text, reason: clip(typeof o.reason === "string" ? o.reason : ""), how: "", error: "", env: "", note: passed ? PASSED : `${o.kind === "value" ? "Enter the key" : "Answer it"} in Hub on ${home}.`, kind: "", go: "", alt: "", alt2: "", alt3: "", no: passed ? "Dismiss" : "Deny", muted: passed }];
  });
}
