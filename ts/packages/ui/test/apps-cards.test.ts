// The AI's other apps as Connections' cards (apps-cards.ts): which apps, what each says, what its buttons ask.
import { expect, test } from "bun:test";
import { appAct, appCards, type AppsApi, type AppsView } from "../src/logic/apps-cards.ts";

const view = (over: Partial<AppsView> = {}): AppsView => ({
  pending: () => undefined,
  signedIn: (id) => id === "github" || id === "gmail",
  expired: (id) => id === "sentry",
  account: (id) => (id === "github" ? "sam-made-up" : undefined),
  error: (id) => (id === "linear" ? "Linear refused the sign-in" : undefined),
  locals: () => [
    { id: "playwright", label: "Playwright", found: true, note: null },
    { id: "blender", label: "Blender", found: false, note: null },
  ],
  isOff: (id) => id === "playwright",
  ...over,
});

test("every app but Gmail, Discord and WhatsApp (Connections' own logins), then this PC's servers", () => {
  const cards = appCards(view({ pending: (id) => (id === "vercel" ? { code: "ABCD-1234", url: "https://example.com" } : undefined) }));
  expect(cards.map((c) => `${c.label}|${c.status}|${c.tone}`)).toEqual([
    "GitHub|Signed in as sam-made-up|",
    "Vercel|Enter the code below in your browser|busy",
    "Linear|Linear refused the sign-in|amber",
    "Sentry|Sign-in expired: sign in again|amber",
    "Supabase|Not signed in|",
    "Cloudflare|Not signed in|",
    "Context7|Not signed in|",
    "Convex|Not signed in|",
    "Playwright|Off for the AI|",
    "Blender|Not set up on this PC|amber",
  ]);
  expect(cards.find((c) => c.id === "context7")).toMatchObject({ key: true, getKey: "https://context7.com/dashboard" });
  expect(cards.find((c) => c.id === "vercel")?.pending).toEqual({ code: "ABCD-1234", url: true, note: "" });
});

test("the buttons: Sign in (a key app's is its form), Sign out, Cancel, a key saved; never Gmail, Discord or WhatsApp", () => {
  const log: string[] = [];
  const api: AppsApi = {
    signIn: (id) => void log.push(`in ${id}`),
    signOut: (id) => void log.push(`out ${id}`),
    cancel: (id) => void log.push(`cancel ${id}`),
    dismiss: (id) => void log.push(`dismiss ${id}`),
    saveKey: (id, k) => void log.push(`key ${id} ${k}`),
    toggleOff: (id) => void log.push(`toggle ${id}`),
    pendingUrl: () => undefined,
  };
  expect(appAct(api, "signin", "vercel")).toBe("");
  expect(appAct(api, "signin", "context7")).toBe("Paste its API key");
  expect(appAct(api, "save-key", "context7", " made-up-key ")).toBe("Context7 is signed in.");
  expect(appAct(api, "save-key", "vercel", "x")).toBe("Paste its API key");
  expect(appAct(api, "signout", "github")).toBe("GitHub is signed out.");
  expect(appAct(api, "cancel", "vercel")).toBe("");
  for (const id of ["gmail", "discord", "whatsapp"]) expect(appAct(api, "signout", id)).toBe("");
  expect(log).toEqual(["dismiss vercel", "in vercel", "key context7 made-up-key", "dismiss context7", "out github", "cancel vercel"]);
});
