import { ICONS } from "../icons.ts";

export type Tab = "account" | "general" | "notifications" | "keybindings" | "voice" | "providers" | "connections" | "secrets" | "spokenvios";

interface TabInfo {
  label: string;
  icon: string;
  /** What the settings search matches besides the name. */
  keywords: string;
}

/** Settings' tabs in the sidebar's order (pages.rs `Tab::ALL`); the key is the slug in snapshots and HARBOR_VIEW. */
export const TABS: Record<Tab, TabInfo> = {
  account: { label: "This PC", icon: ICONS.MONITOR, keywords: "this pc computer name rename key devices machines ssh remove account google sign in login" },
  general: { label: "General", icon: ICONS.SLIDERS, keywords: "auto fix merge background autostart login startup updates version administrator admin elevated uac" },
  notifications: { label: "Notifications", icon: ICONS.BELL, keywords: "notify notifications alerts popups desktop finished needs input ci checks limit offline" },
  keybindings: { label: "Keybindings", icon: ICONS.KEYBOARD, keywords: "shortcuts keyboard keys hotkeys cheat sheet" },
  voice: { label: "Voice", icon: ICONS.MIC, keywords: "voice dictation speech microphone mic input device test parakeet transcribe dictionary model" },
  providers: { label: "Providers", icon: ICONS.BOT, keywords: "accounts claude codex cursor gemini sign in login models default" },
  connections: { label: "Connections", icon: ICONS.LINK, keywords: "accounts apps integrations discord gmail whatsapp instagram tiktok github vercel linear sentry supabase cloudflare context7 convex mcp servers sign in sign out tools persons collector stores coach remove" },
  secrets: { label: "Secrets", icon: ICONS.LOCK, keywords: "keys api keys tokens passwords environment variables env credentials" },
  spokenvios: { label: "SpokEnvios", icon: ICONS.SEND, keywords: "spokenvios spokpay delivery deliveries orders late customer messages stores alerts dk_live key" },
};

export const TAB_ORDER: readonly Tab[] = ["general", "account", "notifications", "keybindings", "voice", "providers", "connections", "secrets", "spokenvios"];

/** Pages that were folded into others: their old slugs still open where the content went. */
// Appearance went in 0.150: light or dark is the sidebar's button beside your photo. Integrations (the phone's Apps)
// went into Connections.
const MOVED: Record<string, Tab> = { devices: "account", phones: "account", webhooks: "general", appearance: "general", integrations: "connections", apps: "connections" };

export function tabFromSlug(s: string): Tab | null {
  return TAB_ORDER.find((t) => t === s) ?? (Object.hasOwn(MOVED, s) ? (MOVED[s] ?? null) : null);
}

/** The tabs a settings search keeps: the query in the name or the keywords, case aside (sidebar.rs `settings_nav`). */
export function searchTabs(q: string): Tab[] {
  const w = q.trim().toLowerCase();
  return TAB_ORDER.filter((t) => TABS[t].label.toLowerCase().includes(w) || TABS[t].keywords.includes(w));
}
