import type { ChannelKind } from "./types.ts";

/** "everyone": gone from the chat on both sides; "me": only from this account's copy (WhatsApp's Delete for me);
 *  "trash": into this mailbox's Trash, the recipient keeps theirs (Gmail can't unsend). */
export type DeleteMode = "everyone" | "me" | "trash";

/** WhatsApp takes a message back for everyone up to about two and a half days after it went; later only for me. */
export const WA_REVOKE_MS = 60 * 3600_000;

/**
 * How a message of a person chat can be deleted on its platform, or null when it can't (the message menu then has no
 * Delete). Discord: your own messages only (Persons' Discord chats are DMs, where nobody may delete another's message).
 * WhatsApp (one-to-one chats only): your own for everyone while WhatsApp allows it, else and theirs for me. Gmail: the
 * emails you sent, into your Trash. Instagram: never. Nothing while the account isn't connected.
 */
export function deleteMode(o: { kind: ChannelKind; fromMe: boolean; at: string; connected: boolean; now?: number }): DeleteMode | null {
  if (!o.connected) return null;
  if (o.kind === "discord") return o.fromMe ? "everyone" : null;
  if (o.kind === "gmail") return o.fromMe ? "trash" : null;
  if (o.kind !== "whatsapp") return null;
  if (!o.fromMe) return "me";
  const t = Date.parse(o.at);
  return Number.isFinite(t) && (o.now ?? Date.now()) - t < WA_REVOKE_MS ? "everyone" : "me";
}

