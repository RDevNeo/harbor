// The AI's other apps in Settings › Connections (PC and phone), under the messaging kinds: GitHub, Vercel, Linear,
// Sentry, Supabase, Cloudflare, Context7, Convex, then this PC's own MCP servers (Playwright, Blender…). One simple card
// each: its logo, who's signed in (or why not), and Sign in / Sign out (a server: Turn on / Turn off for the AI). Gmail,
// Discord and WhatsApp aren't here: their logins are Connections' own cards.
import { mcp } from "@harbor/mcp";

/** The apps that are Connections' messaging kinds, not cards here. */
export const MESSAGING_APPS: readonly string[] = ["gmail", "discord", "whatsapp"];

export interface AppCard {
  id: string;
  label: string;
  /** "app": signs in; "local": an MCP server of this PC, on or off for the AI. */
  kind: "app" | "local";
  /** Who's signed in, or why not. */
  status: string;
  /** "": as it is; "busy": a sign-in under way; "amber": trouble. */
  tone: "" | "busy" | "amber";
  signedIn: boolean;
  /** A sign-in under way: the code to type in the browser, its page, what to do. */
  pending: { code: string; url: boolean; note: string } | null;
  /** Signs in with a pasted API key; `getKey` is where to get one. */
  key: boolean;
  getKey: string;
  /** A server: set up here, and turned off for the AI. */
  found: boolean;
  off: boolean;
}

/** What the cards read of the apps; `mcp` answers it for real, a test with canned values. */
export interface AppsView {
  pending(id: string): mcp.Pending | undefined;
  signedIn(id: string): boolean;
  /** An OAuth sign-in that ran out with nothing to renew it (apps.ts `expired`): signed out, said so. */
  expired(id: string): boolean;
  account(id: string): string | undefined;
  error(id: string): string | undefined;
  /** `note`: why one that isn't found isn't set up yet (Playwright: Node.js being installed, or why that failed). */
  locals(): { id: string; label: string; found: boolean; note?: string | null }[];
  isOff(id: string): boolean;
}

/** The sign-in side of `mcp`, as the cards' buttons use it. */
export interface AppsApi {
  signIn(id: string, changed: () => void): void;
  signOut(id: string): void;
  cancel(id: string): void;
  dismiss(id: string): void;
  saveKey(id: string, key: string): void;
  toggleOff(id: string): void;
  pendingUrl(id: string): string | undefined;
}

export function appCards(view: AppsView): AppCard[] {
  const out: AppCard[] = [];
  for (const a of mcp.APPS) {
    if (MESSAGING_APPS.includes(a.id)) continue;
    const p = view.pending(a.id);
    const signed = view.signedIn(a.id);
    const err = view.error(a.id);
    const who = view.account(a.id);
    let status = "Not signed in";
    let tone: AppCard["tone"] = "";
    if (p) [status, tone] = [p.note ?? (p.code !== undefined ? "Enter the code below in your browser" : "Finish in your browser…"), "busy"];
    else if (err !== undefined) [status, tone] = [err, "amber"];
    else if (signed) status = who !== undefined ? `Signed in as ${who}` : "Signed in";
    else if (view.expired(a.id)) [status, tone] = ["Sign-in expired: sign in again", "amber"];
    out.push({
      id: a.id,
      label: a.label,
      kind: "app",
      status,
      tone,
      signedIn: signed,
      pending: p ? { code: p.code ?? "", url: p.url !== undefined, note: p.note ?? "" } : null,
      key: a.auth.kind === "key",
      getKey: a.auth.kind === "key" ? a.auth.get : "",
      found: true,
      off: false,
    });
  }
  for (const l of view.locals()) {
    const off = view.isOff(l.id);
    const note = l.note ?? null;
    const status = !l.found ? (note ?? "Not set up on this PC") : (off ? "Off for the AI" : "On for the AI") + (note === null ? "" : ` · ${note}`);
    out.push({ id: l.id, label: l.label, kind: "local", status, tone: l.found ? "" : "amber", signedIn: false, pending: null, key: false, getKey: "", found: l.found, off });
  }
  return out;
}

/** The apps as `mcp` has them. */
export function realView(): AppsView {
  return {
    pending: mcp.pending,
    signedIn: mcp.signedIn,
    expired: mcp.expired,
    account: mcp.account,
    error: mcp.error,
    // A local server that Hub has its own app for (Discord) isn't a card: the app is it.
    locals: () =>
      mcp
        .locals()
        .filter((l) => mcp.app(l.local.id) === undefined)
        .map((l) => ({ id: l.local.id, label: l.local.label, found: l.def !== undefined, note: mcp.localNote(l.local.id) })),
    isOff: mcp.isOff,
  };
}

export function realApi(): AppsApi {
  return { ...mcp, pendingUrl: (id) => mcp.pending(id)?.url };
}

/** Screenshots and tests with every app signed in, as made-up people (HARBOR_FAKE_APPS=signed). */
export function signedView(real: AppsView): AppsView {
  const who: Record<string, string> = { github: "sam-rivera-dev" };
  return { ...real, pending: () => undefined, signedIn: () => true, expired: () => false, account: (id) => who[id], error: () => undefined };
}

/** A card's button: `signin`, `signout`, `cancel`, `save-key` (`value` the key), `toggle` (a server), `dismiss`.
 *  Returns what to say ("" nothing). A key app's Sign in is its form, which the page opens itself. */
export function appAct(api: AppsApi, what: string, id: string, value = "", changed: () => void = () => {}): string {
  const app = mcp.app(id);
  if (app && MESSAGING_APPS.includes(app.id)) return "";
  switch (what) {
    case "signin":
      if (!app) return "";
      if (app.auth.kind === "key") return "Paste its API key";
      api.dismiss(id);
      api.signIn(id, changed);
      return "";
    case "signout":
      if (!app) return "";
      api.signOut(id);
      return `${app.label} is signed out.`;
    case "cancel":
      api.cancel(id);
      return "";
    case "dismiss":
      api.dismiss(id);
      return "";
    case "save-key":
      if (!app || app.auth.kind !== "key" || value.trim() === "") return "Paste its API key";
      api.saveKey(id, value.trim());
      api.dismiss(id);
      return `${app.label} is signed in.`;
    case "toggle":
      if (mcp.locals().some((l) => l.local.id === id && l.def !== undefined)) api.toggleOff(id);
      return "";
    default:
      return "";
  }
}
