// Ported from Person Hub's src/lib/discord-core.test.ts (shell/discord-core.cjs), plus the file rules
// (shell/files.cjs) and the session helper's answer.
import { describe, expect, it } from "bun:test";
import * as core from "../src/conn/discord-core.ts";
import type { Message } from "../src/model/types.ts";
import { preview, stickerText } from "../src/model/conversation.ts";

describe("Discord helpers", () => {
  it("builds avatar URLs, with Discord’s default avatar as fallback", () => {
    expect(core.avatarUrl({ id: "581633588764606504", avatar: "abc" }, 64)).toBe("https://cdn.discordapp.com/avatars/581633588764606504/abc.png?size=64");
    expect(core.avatarUrl({ id: "1", avatar: "a_anim" })).toContain(".gif");
    const def = core.avatarUrl({ id: "581633588764606504", avatar: null });
    expect(def).toMatch(/^https:\/\/cdn\.discordapp\.com\/embed\/avatars\/[0-5]\.png$/);
    expect(def).toBe(`https://cdn.discordapp.com/embed/avatars/${Number((581633588764606504n >> 22n) % 6n)}.png`);
    expect(core.defaultAvatarUrl("1", "1234")).toBe("https://cdn.discordapp.com/embed/avatars/4.png");
  });

  it("slims users and messages", () => {
    const raw = { id: "1", username: "ana", global_name: "Ana", avatar: "h", discriminator: "0", email: "x" };
    expect(core.slimUser(raw)).toEqual({ id: "1", username: "ana", globalName: "Ana", avatar: "h" });
    expect(core.slimUser({ id: "2", username: "old", discriminator: "1234", bot: true })).toEqual({ id: "2", username: "old", globalName: null, avatar: null, discriminator: "1234", bot: true });
    expect(core.slimUser(null)).toBeNull();
    const m = core.slimMessage({ id: "10", channel_id: "5", author: { id: "me" }, content: "hi", timestamp: "t", attachments: [{ filename: "a.png", url: "u" }] }, "me");
    expect(m).toEqual({ id: "10", channelId: "5", authorId: "me", fromMe: true, content: "hi", timestamp: "t", attachments: [{ name: "a.png", url: "u" }] });
    expect(core.slimMessage({ id: "11", channel_id: "5", author: { id: "u" }, content: "", embeds: [{}], edited_timestamp: "x" }, "me")).toMatchObject({ embed: true, edited: true, fromMe: false });
  });

  it("shows forwards (their snapshot) and stickers instead of an empty bubble", () => {
    const fwd = core.slimMessage({ id: "12", channel_id: "5", author: { id: "u" }, content: "", message_snapshots: [{ message: { content: "look", attachments: [{ filename: "s.jpg", url: "v" }] } }] }, "me");
    expect(fwd).toMatchObject({ forwarded: true, content: "look", attachments: [{ name: "s.jpg", url: "v" }] });
    const st = core.slimMessage({ id: "13", channel_id: "5", author: { id: "u" }, content: "", sticker_items: [{ id: "99", name: "wave", format_type: 1 }, { id: "98", name: "dance", format_type: 3 }] }, "me");
    expect(st.attachments).toBeUndefined();
    expect(st.content).toBe("");
    expect(st.stickers).toEqual([{ id: "99", name: "wave", format: 1 }, { id: "98", name: "dance", format: 3 }]);
  });

  it("gives stickers their picture (none for Lottie), quotes and previews them", () => {
    expect(core.stickerUrl({ id: "1", format: 1 })).toBe("https://media.discordapp.net/stickers/1.png?size=160");
    expect(core.stickerUrl({ id: "2", format: 2 })).toBe("https://media.discordapp.net/stickers/2.png?size=160");
    expect(core.stickerUrl({ id: "3", format: 3 })).toBeNull();
    expect(core.stickerUrl({ id: "4", format: 4 })).toBe("https://media.discordapp.net/stickers/4.gif?size=160");
    expect(core.slimSticker({ id: "5", name: "", format_type: 9 })).toEqual({ id: "5", name: "sticker", format: 1 });
    expect(core.slimSticker({ name: "x" })).toBeNull();
    const r = core.slimMessage({ id: "30", channel_id: "5", author: { id: "u" }, content: "lol", type: 19, message_reference: { message_id: "13" }, referenced_message: { id: "13", author: { id: "me" }, content: "", sticker_items: [{ id: "99", name: "Wave", format_type: 3 }] } }, "me");
    expect(r.reply).toMatchObject({ id: "13", content: "", sticker: "Wave" });
    const base = { id: "1", channelId: "5", authorId: "u", fromMe: false, timestamp: "t" };
    expect(preview({ ...base, content: "", stickers: [{ id: "9", name: "Wave", format: 3 }] })).toBe("Sticker: Wave");
    expect(preview({ ...base, content: "hi", stickers: [{ id: "9", name: "Wave", format: 1 }] })).toBe("hi");
    expect(preview({ ...base, content: "[Sticker: Wave]" })).toBe("Sticker: Wave");
    expect(stickerText({ content: "x" })).toBe("");
  });

  it("reads stickers of copies kept before they had their own field", () => {
    const old = core.stickersOf({ content: "", attachments: [{ name: "a.jpg", url: "https://cdn.discordapp.com/attachments/1/2/a.jpg" }, { name: "wave.png", url: "https://media.discordapp.net/stickers/99.png?size=160" }, { name: "dance.gif", url: "https://media.discordapp.net/stickers/98.gif?size=160" }] });
    expect(old.stickers).toEqual([{ id: "99", name: "wave", format: 1 }, { id: "98", name: "dance", format: 4 }]);
    expect(old.attachments.map((a) => a.name)).toEqual(["a.jpg"]);
    expect(core.stickersOf({ content: "[Sticker: dance]" })).toEqual({ stickers: [{ id: "", name: "dance", format: 3 }], attachments: [], content: "" });
    expect(core.stickersOf({ content: "hello" }).content).toBe("hello");
  });

  it("keeps replies (quoted message) and voice waveforms", () => {
    const m = core.slimMessage({ id: "20", channel_id: "5", author: { id: "u" }, content: "yes", type: 19, message_reference: { message_id: "10" }, referenced_message: { id: "10", author: { id: "me" }, content: "question?" } }, "me");
    expect(m.reply).toEqual({ id: "10", authorId: "me", fromMe: true, content: "question?" });
    expect(core.slimMessage({ id: "21", channel_id: "5", author: { id: "u" }, content: "x", type: 19, message_reference: { message_id: "9" }, referenced_message: null }, "me").reply).toEqual({ id: "9", deleted: true });
    expect(core.slimAttachment({ filename: "voice-message.ogg", url: "u", duration_secs: 3, waveform: "AAEC" })).toMatchObject({ duration: 3, waveform: "AAEC" });
    const v = core.slimMessage(
      {
        id: "22",
        channel_id: "5",
        author: { id: "me" },
        content: "ok",
        type: 19,
        message_reference: { message_id: "11" },
        referenced_message: { id: "11", author: { id: "u" }, content: "", flags: 8192, attachments: [{ filename: "voice-message.ogg", url: "u", duration_secs: 47 }] },
      },
      "me",
    );
    expect(v.reply).toMatchObject({ id: "11", voice: true, attachments: 1, attachment: { name: "voice-message.ogg", duration: 47 } });
  });

  it("ranks username matches: exact username, display name, prefix, contains", () => {
    const users = [
      { id: "1", username: "yagasnask_alt", globalName: null },
      { id: "2", username: "someone", globalName: "yagasnask" },
      { id: "3", username: "yagasnask", globalName: "Yagas" },
      { id: "4", username: "xyagasnask", globalName: null },
      { id: "5", username: "other", globalName: "Other" },
    ];
    expect(core.rankUsers(users, "@YagasNask").map((u) => u.id)).toEqual(["3", "2", "1", "4"]);
    expect(core.rankUsers(users, "name#1234")).toEqual([]);
    expect(core.rankUsers(users, "")).toEqual([]);
  });

  it("merges conversations by peer without duplicates, in snowflake order", () => {
    const c = core.createConversations(3);
    const msg = (id: string, content = id): Message => ({ id, channelId: "c1", authorId: "u", fromMe: false, content, timestamp: "" });
    expect(c.merge("u", [msg("9"), msg("10")])).toBe(true);
    expect(c.merge("u", [msg("10")])).toBe(false);
    expect(c.peerOf("c1")).toBe("u");
    c.merge("u", [msg("8"), msg("11"), msg("10", "edited")]);
    expect(c.get("u")?.messages.map((m) => m.id)).toEqual(["9", "10", "11"]);
    expect(c.get("u")?.messages[1]?.content).toBe("edited");
    expect(c.remove("c1", "10")).toBe("u");
    expect(c.remove("c1", "10")).toBeNull();
    expect(c.lastId("u")).toBe("11");
    const copy = core.createConversations();
    copy.load(JSON.parse(JSON.stringify(c.toJSON())));
    expect(copy.channelOf("u")).toBe("c1");
    expect(copy.get("u")?.messages.map((m) => m.id)).toEqual(["9", "11"]);
    copy.load({ bad: null, worse: { messages: "x" }, ok: { channelId: "c2", messages: [null, { id: "1" }] } });
    expect(copy.get("ok")?.messages).toHaveLength(1);
    expect(copy.peerOf("c2")).toBe("ok");
  });

  it("compares snowflakes and reads their time", () => {
    expect(core.cmpId("9", "10")).toBe(-1);
    expect(core.cmpId("10", "10")).toBe(0);
    expect(core.isSnowflake("581633588764606504")).toBe(true);
    expect(core.isSnowflake("12")).toBe(false);
    expect(core.snowflakeTime("0")).toBe("2015-01-01T00:00:00.000Z");
  });
});

describe("files", () => {
  it("makes safe file names", () => {
    expect(core.safeFileName("../a/b\\c.txt")).toBe("_a_b_c.txt");
    expect(core.safeFileName("\u0001")).toBe("file");
    expect(core.safeFileName(".hidden", "x")).toBe("hidden");
  });

  it("checks uploads: count, size, type, voice", () => {
    const data = new Uint8Array([1, 2, 3]);
    expect(core.checkUploads(undefined)).toEqual([]);
    expect(core.checkUploads([{ name: "a.png", type: "image/png", data }])).toEqual([{ name: "a.png", type: "image/png", data }]);
    expect(core.checkUploads([{ name: "x", type: "bad type", data }])[0]?.type).toBe("application/octet-stream");
    expect(() => core.checkUploads([{ name: "e", type: "text/plain", data: new Uint8Array() }])).toThrow("e is empty");
    expect(() => core.checkUploads(Array.from({ length: 11 }, () => ({ name: "a", type: "text/plain", data })))).toThrow("At most 10");
    expect(() => core.checkUploads([{ name: "big", type: "text/plain", data: new Uint8Array(core.MAX_UPLOAD + 1) }])).toThrow("10 MB");
    const v = core.checkUploads([{ name: "voice-message.ogg", type: "audio/ogg", data, voice: { duration: 3.14159, waveform: "AAEC" } }]);
    expect(v[0]?.voice).toEqual({ duration: 3.14, waveform: "AAEC" });
    expect(() => core.checkUploads([{ name: "v", type: "audio/ogg", data, voice: { duration: 0, waveform: "" } }])).toThrow("Invalid voice message");
  });

  it("downloads Discord's CDN only, under a stable name", () => {
    expect(core.isAttachmentUrl("https://cdn.discordapp.com/attachments/1/2/a.png")).toBe(true);
    expect(core.isAttachmentUrl("https://media.discordapp.net/attachments/1/2/a.png")).toBe(true);
    expect(core.isAttachmentUrl("http://cdn.discordapp.com/a")).toBe(false);
    expect(core.isAttachmentUrl("https://evil.example/a")).toBe(false);
    expect(core.isAttachmentUrl("http://127.0.0.1:9/a")).toBe(false);
    expect(core.isAttachmentUrl("not a url")).toBe(false);
    expect(core.attachmentFileName("https://cdn.discordapp.com/attachments/1/222/photo.png?ex=1", null)).toBe("222-photo.png");
    expect(core.attachmentFileName("https://cdn.discordapp.com/attachments/1/222/photo.png", "My file.png")).toBe("222-My file.png");
  });
});

it("keeps the caches' names", () => {
  expect(["stores", "spokpay", "x1"].map(core.discordCacheFile)).toEqual(["discord-cache.json", "discord-cache-spokpay.json", "discord-cache-x1.json"]);
});
