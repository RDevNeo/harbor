// What a Persons chat offers on a right-click (long-press on the phone, PersonsChat.java keeps the same rules): Person
// Hub's message menu (src/views/Chat.tsx MessageMenu), in its order and with its icons, drawn with Hub's MenuPanel /
// MenuItem / MenuSeparator. Pure, so it is unit tested.
import type { GlyphName } from "@harbor/net";

export type MsgAction = "reply" | "quote" | "forward" | "owner" | "project" | "site-request" | "copy" | "open-file" | "unread" | "delete";

export interface MenuEntry {
  action?: MsgAction;
  label: string;
  /** A Lucide glyph (net's glyphs.ts); none on a separator. */
  icon?: GlyphName;
  /** A shortcut on the right ("Alt+Click"). */
  hint?: string;
  sep?: boolean;
  /** Destructive (red): a message's Delete. */
  danger?: boolean;
}

export interface MsgMenuIn {
  fromMe: boolean;
  hasText: boolean;
  hasFiles: boolean;
  /** The chat's account is connected and the person has an id on it (Reply). */
  canSend: boolean;
  /** The person's AI is there (Forward to AI). */
  aiOn: boolean;
  /** The person panel has SpokPay site requests here (spokpay-view.ts offersSiteRequests). */
  siteRequests: boolean;
  /** A site request is already being drafted from this message. */
  proposing?: boolean;
  /**
   * A site request's message (its pane): SpokPay's admin API has no reply to a message, so Reply is Quote (the words
   * into the composer as "> …"), and nothing is marked unread there (the open pane reads the request again).
   */
  siteRequest?: boolean;
  /**
   * A site request's store owner as linked in Persons (the composer's "To <name>"): Forward to <name> opens their own
   * chat with the message's words and pictures in its composer, for the user to send. None (no linked person): no entry.
   */
  forwardTo?: string;
  /** How it can be deleted on its platform (the engine's model/deleteMsg.ts, the message's `del`); none: no Delete. */
  del?: DeleteMode | null;
  /** Its chat's kind ("whatsapp", "discord"): Delete's words. */
  kind?: string;
}

/** "everyone": gone on both sides; "me": WhatsApp's Delete for me. */
export type DeleteMode = "everyone" | "me";

/** Delete's entry and its confirm dialog, for each way it can go. */
export function deleteWords(kind: string, mode: DeleteMode): { label: string; title: string; text: string; ok: string } {
  const app = kind === "whatsapp" ? "WhatsApp" : "Discord";
  if (mode === "me") return { label: "Delete for me", title: "Delete this message for you?", text: `It goes from this chat in ${app} on all your devices. They still have it.`, ok: "Delete for me" };
  return {
    label: "Delete message",
    title: "Delete this message?",
    text: kind === "whatsapp" ? "It's deleted for everyone in WhatsApp: they see “This message was deleted”." : "It's deleted in Discord for both of you. This can't be undone.",
    ok: "Delete",
  };
}

/**
 * Reply · Forward to AI · Forward to Projects · Open Site Request | Copy text · Open attachment | Mark as unread (their
 * messages; Alt+Click) | Delete message / Delete for me (red; only when its platform can). A site request's message:
 * Quote · Forward to AI · Forward to <owner> · Forward to Projects | Copy text · Open attachment (Forward to <owner>: the
 * store has a linked person and the composer can write to them).
 * Forward to Projects (a new chat in a project, about this message) whenever it has words or files.
 * Each group only when it has entries, a separator between groups.
 */
export function messageMenu(m: MsgMenuIn): MenuEntry[] {
  const groups: MenuEntry[][] = [
    [
      ...(m.canSend && !m.siteRequest ? [{ action: "reply" as const, label: "Reply", icon: "REPLY" as const }] : []),
      ...(m.canSend && m.siteRequest && m.hasText ? [{ action: "quote" as const, label: "Quote", icon: "REPLY" as const }] : []),
      ...(m.aiOn ? [{ action: "forward" as const, label: "Forward to AI", icon: "SPARKLES" as const }] : []),
      ...(m.siteRequest && m.forwardTo && m.canSend && (m.hasText || m.hasFiles) ? [{ action: "owner" as const, label: `Forward to ${m.forwardTo}`, icon: "FORWARD" as const }] : []),
      ...(m.hasText || m.hasFiles ? [{ action: "project" as const, label: "Forward to Projects", icon: "FOLDER_INPUT" as const }] : []),
      ...(m.siteRequests && !m.proposing ? [{ action: "site-request" as const, label: "Open Site Request", icon: "FILE_PLUS" as const }] : []),
    ],
    [
      ...(m.hasText ? [{ action: "copy" as const, label: "Copy text", icon: "COPY" as const }] : []),
      ...(m.hasFiles ? [{ action: "open-file" as const, label: "Open attachment", icon: "EXTERNAL" as const }] : []),
    ],
    [...(!m.fromMe && !m.siteRequest ? [{ action: "unread" as const, label: "Mark as unread", icon: "MAIL_WARNING" as const, hint: "Alt+Click" }] : [])],
    [...(m.del && !m.siteRequest ? [{ action: "delete" as const, label: deleteWords(m.kind ?? "", m.del).label, icon: "TRASH" as const, danger: true }] : [])],
  ];
  const out: MenuEntry[] = [];
  for (const g of groups) {
    if (!g.length) continue;
    if (out.length) out.push({ label: "", sep: true });
    out.push(...g);
  }
  return out;
}

/**
 * Forward to <owner>: the composer's words with the forwarded text under them (a blank line between), or just the
 * text; unchanged when the draft already ends with it (forwarded twice).
 */
export function forwardInto(draft: string, text: string): string {
  const t = text.trim();
  const d = draft.replace(/\s+$/, "");
  if (!t) return draft;
  if (!d) return t;
  return d.endsWith(t) ? d : `${d}\n\n${t}`;
}

/**
 * Where Forward to <owner> opens the person's chat, as their row in the list does: a store's people under the store they
 * own (else their first), everyone else under no store.
 */
export function chatPlace(
  s: { stores: readonly { id: string; ownerId: string | null }[]; people: readonly { id: string; storeIds: readonly string[] }[] } | null,
  id: string,
  section: string,
): { id: string; section: string; store: string } {
  if (section !== "stores" || !s) return { id, section, store: "" };
  const store = s.stores.find((st) => st.ownerId === id)?.id ?? s.people.find((p) => p.id === id)?.storeIds[0] ?? "";
  return { id, section, store };
}

/** A forwarded picture's file name without its extension, the same for the same picture: forwarded twice, it's attached once. */
export function forwardedStem(src: string): string {
  // two 32-bit FNV-1a hashes of the route (different offsets): 64 bits
  let a = 0x811c9dc5;
  let b = 0x050c5d1f;
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x01000193) >>> 0;
  }
  return `forwarded-${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}`;
}

/** A forwarded picture's file extension, from its bytes (PNG, JPEG, GIF, WebP), else its name's; null: not a picture SpokPay takes. */
export function pictureExt(head: Uint8Array, name: string): string | null {
  const b = (i: number): number => head[i] ?? -1;
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) return "png";
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "jpg";
  if (b(0) === 0x47 && b(1) === 0x49 && b(2) === 0x46) return "gif";
  if (b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46 && b(8) === 0x57 && b(9) === 0x45 && b(10) === 0x42 && b(11) === 0x50) return "webp";
  const ext = name.toLowerCase().split(".").pop() ?? "";
  return ext === "jpeg" ? "jpg" : ["png", "jpg", "gif", "webp"].includes(ext) && name.includes(".") ? ext : null;
}

/** The menu of an AI answer: its ```reply drafts (or the whole answer) into the composer, and Copy. */
export function aiMenu(o: { drafts: string[]; text: string; canSend: boolean }): (MenuEntry & { use?: string })[] {
  const uses = o.drafts.length ? o.drafts.map((d, i) => ({ label: o.drafts.length > 1 ? `Use reply ${i + 1}` : "Use as reply", icon: "CORNER_UP_RIGHT" as const, use: d })) : [{ label: "Use as reply", icon: "CORNER_UP_RIGHT" as const, use: o.text }];
  return [...(o.canSend ? uses : []), ...(o.canSend && o.text ? [{ label: "", sep: true }] : []), ...(o.text ? [{ action: "copy" as const, label: "Copy text", icon: "COPY" as const }] : [])];
}

/** A message that didn't go: Retry, Dismiss. */
export function failedMenu(): MenuEntry[] {
  return [
    { label: "Retry", icon: "ROTATE_CW" },
    { label: "Dismiss", icon: "X" },
  ];
}

/** Personal › Add contact: the one field's label and hint for each platform. */
export const CONTACT_FIELD: Record<string, { label: string; hint: string }> = {
  discord: { label: "Discord username", hint: "@username (or their user id)" },
  whatsapp: { label: "WhatsApp number", hint: "+55 11 91234-5678" },
  instagram: { label: "Instagram username", hint: "@username" },
};

/** What the composer's text field says (Person Hub's placeholders). */
export function composerHint(o: { toAi: boolean; forwarded: boolean; name: string; kind: string; me: string }): string {
  if (o.toAi) return o.forwarded ? "Ask about this message (empty: “What should I reply to this?”)" : `Tell the AI what to do about ${o.name}`;
  if (o.kind === "gmail") return `Email ${o.name}${o.me ? ` as ${o.me}` : ""}…`;
  const on = o.kind ? ` on ${o.kind === "whatsapp" ? "WhatsApp" : o.kind === "instagram" ? "Instagram" : o.kind === "tiktok" ? "TikTok" : o.kind === "spokpay" ? "SpokPay" : "Discord"}` : "";
  // the account it goes from, whatever the kind (SpokPay's is the store's own)
  return `Message ${o.name}${on}${o.me && o.kind !== "spokpay" ? ` as ${o.me}` : ""}`;
}

/** Their Discord username's id isn't known (the chat's `noDiscord`): `owner` = who in Persons already is that account. */
export interface NoDiscord {
  username: string;
  owner: string | null;
  /** The Discord accounts of their sections it was looked for on ("Ana · @ana"). */
  accounts?: string[];
}

/** Why there's no chat with them here: the empty chat's text and the composer's (the phone's PersonsChat.noChannel says the same). */
export function noChannelNote(d: NoDiscord | null | undefined): string {
  if (!d) return "No channel to talk to them here: choose a Discord, Gmail, WhatsApp, Instagram or TikTok account in the section’s +, and give them that identifier (Edit, or their Instagram or TikTok profile among their socials).";
  if (d.owner) return `@${d.username} is already ${d.owner} in Persons. Link them, or change the Discord username in Edit.`;
  const on = d.accounts?.length ? d.accounts.join(" or ") : "this section’s Discord";
  return `@${d.username} isn’t among the friends, DMs or servers of ${on}. They need to be a friend of that account, message it, or share a server with it: then this chat links by itself. Check the username’s spelling in Edit.`;
}

/** Why the composer can't write to the person (null: it can), Person Hub's notes. */
export function blockedNote(o: { noDiscord?: NoDiscord | null | undefined; hasAccount: boolean; hasPeer: boolean; connected: boolean; kind: string; error?: string | null | undefined }): string | null {
  const what = o.kind === "gmail" ? "email address" : o.kind === "whatsapp" ? "WhatsApp number" : o.kind === "instagram" ? "Instagram account" : "Discord account";
  const app = o.kind === "gmail" ? "Gmail" : o.kind === "whatsapp" ? "WhatsApp" : o.kind === "instagram" ? "Instagram" : o.kind === "tiktok" ? "TikTok" : "Discord";
  if (!o.hasAccount) return noChannelNote(o.noDiscord);
  if (o.kind === "spokpay") return !o.hasPeer ? "Set their SpokPay store (Edit) to write to it as Headquarters." : !o.connected ? `${o.error || "SpokPay's API isn't connected"}. You can still read this chat.` : null;
  if (!o.hasPeer) return o.kind === "tiktok" ? "Add their TikTok profile (tiktok.com/@name) to their socials (Edit) to message them here." : o.kind === "instagram" ? "Add their Instagram profile (instagram.com/name) to their socials (Edit) to message them here." : `Add their ${what} (Edit) to message them here.`;
  if (!o.connected && o.kind === "discord") return `${o.error || "Discord isn’t connected"}. You can still read this chat.`;
  if (!o.connected && o.kind === "instagram") return `${o.error || "Instagram isn’t connected"}. Settings › Connections › Instagram has its Import again.`;
  if (!o.connected) return `Sign in to ${app} (the section’s + menu › Connections) to message.`;
  return null;
}

/** Move to…'s entries in a person's menu (the phone's PersonsUi.moveMenu keeps the same rules). */
export interface MoveEntry {
  /** "spokpay", "creators", "neobux", "personal", "stores" (opens the stores), "store:<id>", "new-store". */
  to: string;
  label: string;
  /** Where they are now: a check, and it can't be picked. */
  here?: boolean;
  /** The stores (Stores' submenu): each store, a separator, New store…. */
  sub?: MoveEntry[];
  sep?: boolean;
}

/**
 * SpokPay · Creators · Stores › (every store, then New store…) · Neobux · Personal. `places` = where the person is ("spokpay", "creators",
 * "store:<id>"); `from` = the place the menu was opened in ("" = All people: every place they're in counts as here).
 */
export function moveEntries(o: { places: string[]; from: string; stores: { id: string; name: string }[] }): MoveEntry[] {
  const here = (to: string): boolean => (o.from ? o.from === to : o.places.includes(to));
  const stores: MoveEntry[] = [...o.stores].sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({ to: `store:${s.id}`, label: s.name, ...(here(`store:${s.id}`) ? { here: true } : {}) }));
  return [
    { to: "spokpay", label: "SpokPay", ...(here("spokpay") ? { here: true } : {}) },
    { to: "creators", label: "Creators", ...(here("creators") ? { here: true } : {}) },
    { to: "stores", label: "Stores", sub: [...stores, ...(stores.length ? [{ to: "", label: "", sep: true }] : []), { to: "new-store", label: "New store…" }] },
    { to: "neobux", label: "Neobux", ...(here("neobux") ? { here: true } : {}) },
    { to: "personal", label: "Personal", ...(here("personal") ? { here: true } : {}) },
  ];
}

/** The place a sidebar row stands for: "store:<id>" in a store, its section's list, "" in All people. */
export const placeOfRow = (section: string, store: string): string => (store ? `store:${store}` : ["creators", "spokpay", "neobux", "personal"].includes(section) ? section : "");

/** Quote: the message's words as "> " lines, then an empty line, ahead of what the composer already holds. */
export function quoteInto(draft: string, text: string): string {
  const t = text.trim();
  if (!t) return draft;
  const q = t
    .split("\n")
    .map((l) => `> ${l}`.trimEnd())
    .join("\n");
  return `${q}\n\n${draft.replace(/^\s+/, "")}`;
}

/** Add / Edit person shows the SpokPay store, Blox Survivors and Discord server fields only when opened from the SpokPay section
 *  (whatever sections the person is in); from Stores, Creators, All people… they're hidden and kept as they are. */
export const spokpayFields = (section: string | null | undefined): boolean => section === "spokpay";

/** SpokPay's Clients / Leads move in a person's menu and panel (the phone's PersonsUi keeps the same rule): a Lead can be
 *  moved to Clients, a Client to Leads; null outside SpokPay. */
export function groupMove(p: { listIds: string[]; spokpayGroup?: string | null }): { to: "clients" | "leads"; label: string } | null {
  if (!p.listIds.includes("spokpay")) return null;
  return p.spokpayGroup === "clients" ? { to: "leads", label: "Move to Leads" } : { to: "clients", label: "Move to Clients" };
}
