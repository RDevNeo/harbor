// Message tokens as people read them (richtext.ts), their names (discord-core), and what the composer writes.
import { describe, expect, it } from "bun:test";
import * as core from "../src/conn/discord-core.ts";
import { slimWa } from "../src/conn/whatsapp-core.ts";
import { forwardedBlock } from "../src/forward.ts";
import { preview } from "../src/model/conversation.ts";
import { cleanName, formatStamp, mentionLabel, messageText, plainText, richText, withMentions } from "../src/model/richtext.ts";
import type { MentionRef } from "../src/model/types.ts";

const ME = "266027924501692416";
const ANA = "111111111111111111";
const refs: MentionRef[] = [
  { kind: "user", id: ME, name: "Igor", me: true },
  { kind: "user", id: ANA, name: "Ana Paula" },
  { kind: "channel", id: "222222222222222222", name: "geral" },
  { kind: "role", id: "333333333333333333", name: "Staff" },
];

describe("richText", () => {
  it("reads mentions as names, says where they are, and marks the account's own", () => {
    const r = richText(`<@${ME}> ? é <@!${ANA}> in <#222222222222222222> <@&333333333333333333>`, refs);
    expect(r.text).toBe("@Igor ? é @Ana Paula in #geral @Staff");
    expect(r.marks.map((m) => [r.text.slice(m.from, m.to), m.kind, !!m.me])).toEqual([
      ["@Igor", "user", true],
      ["@Ana Paula", "user", false],
      ["#geral", "channel", false],
      ["@Staff", "role", false],
    ]);
  });

  it("never shows a raw token for someone unknown", () => {
    expect(plainText({ content: `<@${ANA}> <#222222222222222222> <@&333333333333333333> </kick:444444444444444444> <id:guide>` })).toBe("@unknown-user #unknown-channel @unknown-role /kick Server Guide");
  });

  it("leaves code, ordinary text and other angle brackets alone", () => {
    const t = `\`<@${ME}>\` \`\`\`\n<@${ME}> <t:1:R>\n\`\`\` a <b> 1 < 2 <@12> x@everyone.com`;
    expect(richText(t, refs)).toEqual({ text: t, marks: [] });
  });

  it("marks @everyone and @here, keeps custom emoji for the bubble and names them in plain text", () => {
    const r = richText("@everyone oi <:pog:123456789012345678> @here", undefined);
    expect(r.text).toBe("@everyone oi <:pog:123456789012345678> @here");
    expect(r.marks.map((m) => m.kind)).toEqual(["all", "all"]);
    expect(plainText({ content: "<a:pog:123456789012345678>!" })).toBe(":pog:!");
  });

  it("reads timestamps", () => {
    const now = 1_700_000_000_000;
    expect(formatStamp(1_700_000_000 + 7200, "R", now)).toBe("in 2 hours");
    expect(formatStamp(1_700_000_000 - 86_400, "R", now)).toBe("yesterday");
    expect(formatStamp(1_618_953_630, "t")).toMatch(/^\d\d:\d\d$/);
    expect(formatStamp(1_618_953_630)).toMatch(/April 2021 \d\d:\d\d$/);
    expect(formatStamp(9e15, "f")).toBe("Invalid date");
    expect(richText("<t:1618953630:D>", undefined).text).toContain("April 2021");
  });

  it("makes names safe", () => {
    expect(cleanName("a\u202eb\n<@1> `x`")).toBe("ab @1 x");
  });

  it("is what notifications, the AI and forwards show", () => {
    const m = { id: "1", channelId: "2", authorId: ANA, fromMe: false, content: `<@${ME}> ?`, timestamp: "2026-11-28T12:58:50Z", mentions: refs };
    expect(preview(m)).toBe("@Igor ?");
    expect(forwardedBlock({ message: m, from: "Ana" })).toContain("@Igor ?");
    expect(messageText({ content: "", embeds: [{ type: "rich", title: "Sale", description: `by <@${ANA}>` }], mentions: refs })).toBe("Sale: by @Ana Paula");
  });
});

describe("mention names", () => {
  const raw = (content: string, over: Partial<core.RawMessage> = {}): core.RawMessage => ({ id: "1580000000000000000", channel_id: "5", author: { id: ANA }, content, ...over });

  it("come from the message first (a server nickname too), then what's known", () => {
    const m = core.slimMessage(raw(`<@${ME}> <@${ANA}> <#222222222222222222>`, { mentions: [{ id: ME, username: "igor", global_name: "Igor", member: { nick: "Chefe" } }] }), ME, (kind) => (kind === "channel" ? "geral" : "Known"));
    expect(m.mentions).toEqual([
      { kind: "user", id: ME, name: "Chefe", me: true },
      { kind: "user", id: ANA, name: "Known" },
      { kind: "channel", id: "222222222222222222", name: "geral" },
    ]);
  });

  it("are found for a message kept before, and stay once found", () => {
    const old = { id: "1", channelId: "5", authorId: ANA, fromMe: false, content: `<@${ME}> ?`, timestamp: "" };
    const named = core.renamed(old, ME, () => "Igor");
    expect(plainText(named)).toBe("@Igor ?");
    // the next start: not signed in yet, nobody known
    expect(core.renamed(JSON.parse(JSON.stringify(named)), null, () => undefined)).toEqual(named);
    expect(core.renamed(named, ME, () => "Igor")).toBe(named);
  });

  it("are the quote's too, which is never cut inside a token", () => {
    const long = `${"a".repeat(295)}<@${ME}> tail`;
    const m = core.slimMessage(raw("ok", { type: 19, message_reference: { message_id: "9" }, referenced_message: raw(`<@${ME}> oi`, { id: "9", mentions: [{ id: ME, username: "igor" }] }) }), ME);
    expect(plainText(m.reply!)).toBe("@igor oi");
    expect(core.slimReply("9", raw(long), ME).content).toBe("a".repeat(295));
  });
});

describe("writing a mention", () => {
  const people = [
    { id: ANA, name: "Ana Paula", username: "ana.p" },
    { id: ME, name: "Igor", username: "igor" },
  ];
  it("turns names and usernames into the token, whole words only, never in code or links", () => {
    expect(withMentions("@Ana Paula e @igor, oi (@ana.p)", people)).toBe(`<@${ANA}> e <@${ME}>, oi (<@${ANA}>)`);
    expect(withMentions("@Ana Paulas a@igor.com @igor.dev `@igor` https://x.com/@igor", people)).toBe("@Ana Paulas a@igor.com @igor.dev `@igor` https://x.com/@igor");
    expect(withMentions(`<@${ME}> @Igor.`, people)).toBe(`<@${ME}> <@${ME}>.`);
  });
  it("round-trips, and uses the username when two share a name", () => {
    const sent = withMentions("@Igor ?", people);
    expect(richText(sent, refs).text).toBe("@Igor ?");
    const same = [{ id: "1", name: "Igor", username: "a" }, { id: "2", name: "Igor", username: "b" }];
    expect(mentionLabel(same[1]!, same)).toBe("b");
    expect(withMentions("@Igor @b", same)).toBe("@Igor <@2>");
  });
});

describe("WhatsApp mentions and link previews", () => {
  const raw = (ext: Record<string, unknown>): unknown => ({ key: { id: "A1", fromMe: false }, messageTimestamp: 1, message: { extendedTextMessage: ext } });
  it("name only the numbers the message mentions", () => {
    const m = slimWa(raw({ text: "@5511999998888 @123456789 @99999999999", contextInfo: { mentionedJid: ["5511999998888@s.whatsapp.net", "123456789@lid"] } }), "x", "c", (jid) => (jid.startsWith("5511") ? { name: "Igor", me: true } : undefined))!;
    expect(richText(m.content, m.mentions).text).toBe("@Igor @unknown-user @99999999999");
    expect(richText(m.content, m.mentions).marks[0]).toEqual({ from: 0, to: 5, kind: "user", me: true });
  });
  it("keep the preview that came in the message", () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13]), Buffer.from("IHDR"), Buffer.from([0, 0, 0, 90, 0, 0, 0, 60])]);
    const m = slimWa(raw({ text: "https://a.com/x", matchedText: "https://a.com/x", title: "A\u202e page", description: "About", jpegThumbnail: { $b: png.toString("base64") } }), "x", "c")!;
    expect(m.embeds).toEqual([{ type: "link", url: "https://a.com/x", title: "A page", description: "About", provider: "a.com", thumbnail: { url: "https://a.com/x", width: 90, height: 60, data: png.toString("base64") } }]);
    expect(slimWa(raw({ text: "x", matchedText: "javascript:alert(1)", title: "T" }), "x", "c")!.embeds).toBeUndefined();
  });
});
