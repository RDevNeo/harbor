import { describe, expect, test } from "bun:test";
import { deleteMode, WA_REVOKE_MS } from "../src/model/deleteMsg.ts";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const ago = (ms: number): string => new Date(NOW - ms).toISOString();
const mode = (o: Partial<Parameters<typeof deleteMode>[0]>) => deleteMode({ kind: "whatsapp", fromMe: true, at: ago(60_000), connected: true, now: NOW, ...o });

describe("how a person chat's message can be deleted (the message menu's Delete)", () => {
  test("Discord: your own for everyone; theirs never (a DM)", () => {
    expect(mode({ kind: "discord" })).toBe("everyone");
    expect(mode({ kind: "discord", at: ago(400 * 24 * 3600_000) })).toBe("everyone");
    expect(mode({ kind: "discord", fromMe: false })).toBeNull();
  });
  test("WhatsApp: your own for everyone while WhatsApp takes it back, then for me; theirs for me", () => {
    expect(mode({})).toBe("everyone");
    expect(mode({ at: ago(WA_REVOKE_MS - 60_000) })).toBe("everyone");
    expect(mode({ at: ago(WA_REVOKE_MS + 1) })).toBe("me");
    expect(mode({ at: "not a time" })).toBe("me");
    expect(mode({ fromMe: false })).toBe("me");
  });
  test("Gmail: the emails you sent, into your Trash (never for everyone); theirs never", () => {
    expect(mode({ kind: "gmail", at: ago(400 * 24 * 3600_000) })).toBe("trash");
    expect(mode({ kind: "gmail", fromMe: false })).toBeNull();
    expect(mode({ kind: "gmail", connected: false })).toBeNull();
  });
  test("nothing while signed out, nor in Instagram", () => {
    expect(mode({ connected: false })).toBeNull();
    expect(mode({ kind: "discord", connected: false })).toBeNull();
    expect(mode({ kind: "instagram", fromMe: false })).toBeNull();
  });
});
