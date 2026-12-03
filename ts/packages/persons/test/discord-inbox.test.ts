// Headquarters' rules for what's read (its tests, on Hub's port of them), and how a message is kept. Invented ids.
import { describe, expect, test } from "bun:test";
import * as inbox from "../src/conn/discord-inbox.ts";
import type { Message } from "../src/model/types.ts";

const ME = "100000000000000001";
const user = (id: string) => ({ id, username: "u", globalName: null, avatar: null });
const dm = (channelId: string, last?: string): inbox.ListedDm => ({ channelId, user: user(`u${channelId}`), ...(last ? { last } : {}) });
const conv = { channelId: "9", meId: ME, nameOf: () => undefined };

test("the numbers are Headquarters'", () => {
  expect([inbox.POLL_MS, inbox.DMS_READ, inbox.FIRST_MESSAGES, inbox.NEW_MESSAGES, inbox.ALWAYS_READ, inbox.RECENT_MESSAGES, inbox.QUOTE_READS, inbox.LISTEN_MS, inbox.LISTEN_RETRY_MS, inbox.AVATARS_PER_POLL, inbox.LINK_READS]).toEqual([45_000, 30, 50, 100, 2, 30, 3, 120_000, 5000, 4, 2]);
});

describe("which DMs a poll reads", () => {
  const [one, two, three, four] = [dm("1"), dm("2"), dm("3"), dm("4")] as const;
  const dms = [one, two, three, four];
  const known = new Map([["1", "100"], ["2", "90"], ["3", "80"]]);

  test("the top two again for their edits, with nothing new there", () => {
    expect(inbox.pickDmsToRead(dms, known, new Map())).toEqual([{ kind: "recent", dm: one, stored: "100" }, { kind: "recent", dm: two, stored: "90" }, { kind: "first", dm: four }]);
  });
  test("what came since, where Discord has something newer", () => {
    expect(inbox.pickDmsToRead(dms, known, new Map([["1", { last: "120" }], ["3", { last: "85" }]]))).toEqual([{ kind: "since", dm: one, after: "100" }, { kind: "recent", dm: two, stored: "90" }, { kind: "since", dm: three, after: "80" }, { kind: "first", dm: four }]);
  });
  test("one's own message from another device, low in the list, with nothing unread", () => {
    const behind = dm("3", "95");
    expect(inbox.pickDmsToRead([one, dm("2", "90"), behind, four], known, new Map())[2]).toEqual({ kind: "since", dm: behind, after: "80" });
  });
  test("a DM the listener heard", () => {
    expect(inbox.heardRead(three, known)).toEqual({ kind: "since", dm: three, after: "80" });
    expect(inbox.heardRead(four, known)).toEqual({ kind: "first", dm: four });
    expect(inbox.historyArgs({ kind: "since", dm: three, after: "80" })).toEqual({ channelId: "3", select: inbox.SELECT, after: "80", limit: 100 });
  });
  test("a gap is read only when the newest don't reach the stored ones; reads are told apart by ids and edits, not links", () => {
    expect([inbox.leavesGap(["12", "13"], "10", 2), inbox.leavesGap(["10", "13"], "10", 2), inbox.leavesGap(["12"], "10", 2)]).toEqual([true, false, false]);
    expect(inbox.readMark([{ id: "1", attachments: [{ url: "a?1" }] }])).toBe(inbox.readMark([{ id: "1", attachments: [{ url: "a?2" }] }]));
    expect(inbox.readMark([{ id: "1" }])).not.toBe(inbox.readMark([{ id: "1", edited: "t" }]));
  });
  test("groups, bots and anything odd are left out of the list", () => {
    const ok = { channelId: "110000000000000001", kind: "dm", recipients: [{ id: "120000000000000001", username: "a" }], lastMessageId: null };
    expect(inbox.readDms({ dms: [ok, { ...ok, kind: "group" }, { ...ok, recipients: [{ id: "120000000000000001", bot: true }] }, { ...ok, channelId: "x" }, null] })).toHaveLength(1);
    expect(() => inbox.readDms({})).toThrow();
  });
  test("pictures: a few, never read first, then the oldest past a week", () => {
    const now = 100 * 24 * 3600_000;
    const at = new Map([["a", now], ["b", now - 8 * 24 * 3600_000], ["c", now - 9 * 24 * 3600_000]]);
    expect(inbox.pickAvatars(["a", "b", "c", "d"], at, now)).toEqual(["d", "c", "b"]);
    expect(inbox.pickAvatars(["1", "2", "3", "4", "5"], new Map(), now)).toHaveLength(4);
  });
});

describe("a message as it's kept", () => {
  const raw = { id: "10", content: "hi <@5>", timestamp: "2026-11-13T12:00:00.000Z", author: { id: ME, username: "me" } };

  test("its files, stickers, a voice message, a forward and who it mentions", () => {
    expect(inbox.toMessage({ ...raw, mentions: [{ id: "5", name: "Five" }], edited: "t" }, conv)).toMatchObject({ fromMe: true, edited: true, channelId: "9" });
    expect(inbox.toMessage({ ...raw, attachments: [{ name: "v.ogg", url: "https://x/v", contentType: "audio/ogg", duration: 3.2 }] }, conv)).toMatchObject({ voice: true, attachments: [{ name: "v.ogg", duration: 3.2 }] });
    expect(inbox.toMessage({ ...raw, stickers: [{ id: "7", name: "wow", format: "gif" }] }, conv).stickers).toEqual([{ id: "7", name: "wow", format: 4 }]);
    expect(inbox.toMessage({ ...raw, content: "", forwarded: { content: "fwd", attachments: [{ name: "a.png", url: "https://x/a" }] } }, conv)).toMatchObject({ forwarded: true, content: "fwd", attachments: [{ name: "a.png" }] });
  });
  test("a reply is to this channel's message; a forward's reference isn't one; unknown ones are asked for once, newest first", () => {
    expect(inbox.repliesTo({ replyTo: { id: "3", channelId: "9" } }, "9")).toBe("3");
    expect(inbox.repliesTo({ replyTo: { id: "3", channelId: "77" } }, "9")).toBe("");
    const r = (id: string, to?: string) => ({ id, ...(to ? { replyTo: { id: to, channelId: "9" } } : {}) });
    expect(inbox.answeredOutside([r("10"), r("11", "10"), r("12", "3"), r("13", "4"), r("14", "3"), r("15", "8")], "9", (id) => id === "8")).toEqual(["3", "4"]);
  });
  test("read again, it keeps what this read can't say", () => {
    const prev: Message = { id: "10", channelId: "9", authorId: "5", fromMe: false, content: "see", timestamp: "t", unread: true, voice: true, embeds: [{ type: "link", title: "A" }], reply: { id: "1", content: "q" }, attachments: [{ name: "v", url: "https://x/v?old", waveform: "AAA" }] };
    const next: Message = { id: "10", channelId: "9", authorId: "5", fromMe: false, content: "see", timestamp: "t", attachments: [{ name: "v", url: "https://x/v?new" }] };
    expect(inbox.carryOver(prev, next)).toEqual({ ...prev, attachments: [{ name: "v", url: "https://x/v?new", waveform: "AAA" }] });
    expect(inbox.carryOver(prev, { ...next, content: "edited" }).embeds).toBeUndefined();
  });
  test("the message a send made: ours, new, the same text and files, made since", () => {
    const t = Date.parse("2026-11-13T12:00:00Z");
    const m = (id: string, o: Partial<Message> = {}): Message => ({ id, channelId: "9", authorId: ME, fromMe: true, content: "hi", timestamp: new Date(t + 1000).toISOString(), ...o });
    const find = (l: Message[], had: string[] = []) => inbox.findSent(l, { text: "hi", files: 0, after: t, had: (id) => had.includes(id) })?.id;
    expect(find([m("1"), m("2")])).toBe("2");
    expect(find([m("1"), m("2")], ["2"])).toBe("1");
    expect([find([m("1", { fromMe: false })]), find([m("1", { content: "hi!" })]), find([m("1", { timestamp: new Date(t - 60_000).toISOString() })]), find([m("1", { attachments: [{ name: "a", url: "b" }] })])]).toEqual([undefined, undefined, undefined, undefined]);
  });
});
