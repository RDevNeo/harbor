import { describe, expect, it } from "bun:test";
import { typingSeen } from "../src/conn/discord-core.ts";
import { applyTyping, DISCORD_TYPING_MS, expireTyping, typingAfterMessages, typingLine, typingNow, type TypingState } from "../src/model/typing.ts";

const NOW = 1_800_000_000_000;
const ANA = "111111111111111111";
const BOB = "222222222222222222";
const ME = "999999999999999999";
const DM = "333333333333333333";

describe("typing state", () => {
  it("starts, refreshes, switches kind and stops", () => {
    const a = applyTyping({}, "ana", "typing", NOW + 10_000, NOW);
    expect(a).toEqual({ ana: { kind: "typing", until: NOW + 10_000 } });
    // the same event again keeps the object (nothing to redraw)
    expect(applyTyping(a, "ana", "typing", NOW + 10_000, NOW)).toBe(a);
    const b = applyTyping(a, "ana", "recording", NOW + 25_000, NOW);
    expect(b.ana).toEqual({ kind: "recording", until: NOW + 25_000 });
    // a stop (0) or a time already past removes it; one that isn't there keeps the object
    expect(applyTyping(b, "ana", "typing", 0, NOW)).toEqual({});
    expect(applyTyping(b, "ana", "typing", NOW - 1, NOW)).toEqual({});
    expect(applyTyping(a, "bob", "typing", 0, NOW)).toBe(a);
  });

  it("a timer ends only the entry it was set for", () => {
    let s: TypingState = applyTyping({}, "ana", "typing", NOW + 10_000, NOW);
    const first = NOW + 10_000;
    s = applyTyping(s, "ana", "typing", NOW + 18_000, NOW + 8_000);
    // the first timer fires: Ana typed again since, so she still types
    expect(expireTyping(s, "ana", first)).toBe(s);
    expect(expireTyping(s, "ana", NOW + 18_000)).toEqual({});
  });

  it("their message ends it, ours doesn't", () => {
    const s = applyTyping(applyTyping({}, "ana", "typing", NOW + 10_000, NOW), "bob", "typing", NOW + 10_000, NOW);
    expect(typingAfterMessages(s, "ana", [{ fromMe: true }])).toBe(s);
    expect(typingAfterMessages(s, "ana", [{ fromMe: true }, { fromMe: false }])).toEqual({ bob: { kind: "typing", until: NOW + 10_000 } });
    expect(typingAfterMessages(s, "carl", [{}])).toBe(s);
  });

  it("is read with the time", () => {
    const s = applyTyping({}, "ana", "recording", NOW + 10_000, NOW);
    expect(typingNow(s, "ana", NOW + 9_999)).toBe("recording");
    expect(typingNow(s, "ana", NOW + 10_000)).toBeUndefined();
    expect(typingNow(s, "bob", NOW)).toBeUndefined();
  });

  it("says who, by first name", () => {
    expect(typingLine("Ana Souza", "typing")).toBe("Ana is typing…");
    expect(typingLine("  Ana  ", "recording")).toBe("Ana is recording audio…");
    expect(typingLine("", "typing")).toBe("Someone is typing…");
    expect(typingLine("Ana", null)).toBe("");
  });
});

describe("Discord's typing events", () => {
  const ev = (o: Record<string, unknown>) => ({ channelId: DM, guildId: null, userId: ANA, typing: true, at: NOW, ...o });

  it("a start lasts Discord's 10 s, a stop ends it, the last word per person wins", () => {
    const got = typingSeen({ timedOut: false, events: [ev({}), ev({ userId: BOB }), ev({ userId: BOB, typing: false })] }, ME, NOW, DISCORD_TYPING_MS);
    expect(got).toEqual([
      { peer: ANA, until: NOW + DISCORD_TYPING_MS },
      { peer: BOB, until: 0 },
    ]);
  });

  it("leaves out servers, the account's own typing and what isn't an id", () => {
    const got = typingSeen({ events: [ev({ guildId: "444444444444444444" }), ev({ userId: ME }), ev({ userId: "ana" }), ev({ channelId: "" }), null, "x"] }, ME, NOW, DISCORD_TYPING_MS);
    expect(got).toEqual([]);
    expect(typingSeen(null, ME, NOW, DISCORD_TYPING_MS)).toEqual([]);
    expect(typingSeen({ timedOut: true, events: [] }, ME, NOW, DISCORD_TYPING_MS)).toEqual([]);
  });
});
