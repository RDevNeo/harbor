// A reply of mine that reaches Hub from the platform (the phone's TikTok app, here) means what it answered was seen: the
// chat isn't unread in Hub, and stays read across reads, edits and restarts. A message read again that changed (a
// placeholder that became a picture) never makes a chat unread. Stand-in connections: nothing goes to any platform.
import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConnContext, Connection } from "../src/conn/types.ts";
import { ownReplyMark } from "../src/model/readState.ts";
import type { ConnState, Conversation, Message } from "../src/model/types.ts";
import { PersonsService } from "../src/service.ts";

const READ_SINCE = "2026-11-24T17:35:49.497Z";
const PEER = "jvzim112";
const CONN = "creators-tiktok-1";
const m = (id: string, timestamp: string, o: Partial<Message> = {}): Message => ({ id, channelId: "c", authorId: o.fromMe ? "me" : PEER, fromMe: false, content: id, timestamp, ...o });
const conv = (...messages: Message[]): Conversation => ({ channelId: "c", messages });
// the Jvzim chat: my question, their two answers overnight, my picture from the phone at 10:21 (13:21 UTC)
const ASK = m("7715821307351320072", "2026-12-05T14:07:21.000Z", { fromMe: true });
const OPA = m("7716011001359943174", "2026-12-06T02:23:27.000Z");
const WHAT = m("7716011034938852884", "2026-12-06T02:23:35.000Z");
const PIC = m("7716180558711801396", "2026-12-06T13:21:26.000Z", { fromMe: true, content: "🖼 Image" });

describe("ownReplyMark", () => {
  it("a new reply of mine past the mark moves it; an old one, a changed one or theirs don't", () => {
    const before = conv(ASK, OPA, WHAT);
    expect(ownReplyMark(before, [PIC], undefined, READ_SINCE)).toBe(PIC.timestamp);
    expect(ownReplyMark(before, [PIC], "2026-12-06T02:00:00.000Z", READ_SINCE)).toBe(PIC.timestamp);
    // already seen past it
    expect(ownReplyMark(before, [PIC], "2026-12-06T14:00:00.000Z", READ_SINCE)).toBeNull();
    // the same message read again (now with its picture): it was in the chat, so it moves nothing
    expect(ownReplyMark(conv(ASK, OPA, WHAT, PIC), [{ ...PIC, content: "", attachments: [{ name: "image.jpg", url: "chtt://x/1/image.jpg" }] }], undefined, READ_SINCE)).toBeNull();
    // theirs never
    expect(ownReplyMark(before, [m("n", "2026-12-06T15:00:00.000Z")], undefined, READ_SINCE)).toBeNull();
    // history older than readSince (a chat never opened here) doesn't take its place: older messages stay as they were
    expect(ownReplyMark(undefined, [m("old", "2026-10-01T00:00:00.000Z", { fromMe: true })], undefined, READ_SINCE)).toBeNull();
  });
});

const dirs: string[] = [];
const services: PersonsService[] = [];
afterEach(async () => {
  for (const s of services.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tick = () => new Promise((r) => setTimeout(r, 20));

async function start(dir: string, cached: Conversation) {
  let emit: ConnContext["emit"] = () => {};
  const fake = (ctx: ConnContext): Connection => {
    emit = ctx.emit;
    const state = (): ConnState => ({ status: "connected", me: null, gateway: "up" });
    return {
      id: ctx.id, kind: ctx.kind, section: ctx.section, state,
      start: async () => ctx.emit({ type: "state", state: state() }),
      connect: async () => state(), disconnect: async () => state(),
      track: async () => ({ [PEER]: cached }),
      lookup: async () => ({ matches: [] }), user: async () => null,
      history: async () => cached,
      send: async () => ({ ok: false, error: "never in tests" }), stop: async () => {},
      markRead: async () => {},
    };
  };
  const s = new PersonsService({ dir, factories: { tiktok: fake } });
  services.push(s);
  await s.start();
  await tick();
  const unread = () => s.rowInfo(s.person("jv")!, "neobux").unread;
  return { s, unread, emit: (msgs: Message[]) => emit({ type: "messages", peerId: PEER, messages: msgs }) };
}

function setupDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "hub-own-reply-"));
  dirs.push(dir);
  writeFileSync(join(dir, "data.json"), JSON.stringify({ version: 8, updatedAt: READ_SINCE, readSince: READ_SINCE, stores: [], lists: [{ id: "neobux", name: "Neobux" }], people: [{ id: "jv", name: "Jvzim", discordId: "", storeIds: [], listIds: ["neobux"], socials: [`https://www.tiktok.com/@${PEER}`], createdAt: READ_SINCE, updatedAt: READ_SINCE }] }));
  writeFileSync(join(dir, "connections.json"), JSON.stringify({ version: 1, connections: [{ id: CONN, kind: "tiktok", section: "neobux" }] }));
  return dir;
}

describe("a TikTok chat answered from the phone", () => {
  it("isn't unread in Hub, and a picture read again doesn't make it unread", async () => {
    const dir = setupDir();
    const { s, unread, emit } = await start(dir, conv(ASK, OPA, WHAT));
    expect(unread()).toBe(2);
    // my picture from the phone comes in (a placeholder first), then read again with the picture: read, both times
    emit([PIC]);
    expect(unread()).toBe(0);
    emit([{ ...PIC, content: "", attachments: [{ name: "image.jpg", url: `chtt://${CONN}/${PIC.id}/image.jpg` }] }]);
    expect(unread()).toBe(0);
    // their message read again with a change (a placeholder that became a picture): still read
    emit([{ ...WHAT, content: "", attachments: [{ name: "image.jpg", url: `chtt://${CONN}/${WHAT.id}/image.jpg` }] }]);
    expect(unread()).toBe(0);
    // they write again: that one is unread
    emit([m("7716190000000000000", "2026-12-06T13:30:00.000Z")]);
    expect(unread()).toBe(1);
    s.markSeen("jv", CONN);
    expect(unread()).toBe(0);
    await s.stop();
    services.splice(0);
    expect(JSON.parse(readFileSync(join(dir, "data.json"), "utf8")).people[0].seen).toEqual({ [`${CONN}:${PEER}`]: "2026-12-06T13:30:00.000Z" });
  });

  it("marked unread by hand stays unread when my older message is read again", async () => {
    const dir = setupDir();
    const { s, unread, emit } = await start(dir, conv(ASK, OPA, WHAT, PIC));
    s.markSeen("jv", CONN);
    expect(unread()).toBe(0);
    s.markUnread("jv", CONN, OPA);
    expect(unread()).toBe(2);
    emit([{ ...PIC, content: "", attachments: [{ name: "image.jpg", url: `chtt://${CONN}/${PIC.id}/image.jpg` }] }]);
    expect(unread()).toBe(2);
  });

  it("read in Hub stays read after a restart and the next look", async () => {
    const dir = setupDir();
    const first = await start(dir, conv(ASK, OPA, WHAT, PIC));
    expect(first.unread()).toBe(2);
    first.s.markSeen("jv", CONN);
    expect(first.unread()).toBe(0);
    await first.s.stop();
    services.splice(0);
    const again = await start(dir, conv(ASK, OPA, WHAT, PIC));
    expect(again.unread()).toBe(0);
    // the next look reads the chat again: the same messages, nothing new
    again.emit([OPA, WHAT, { ...PIC, content: "", attachments: [{ name: "image.jpg", url: `chtt://${CONN}/${PIC.id}/image.jpg` }] }]);
    expect(again.unread()).toBe(0);
  });
});

describe("a chat marked done", () => {
  it("comes back when they write after the mark (and only then), as rowInfo's newest message says", async () => {
    const dir = setupDir();
    const d = JSON.parse(readFileSync(join(dir, "data.json"), "utf8"));
    d.people[0].settled = { neobux: "2026-12-06T03:00:00.000Z" };
    writeFileSync(join(dir, "data.json"), JSON.stringify(d));
    const { s, emit } = await start(dir, conv(ASK, OPA, WHAT));
    // the chat's newest (02:23) is before the mark: still done
    expect(s.person("jv")!.settled?.neobux).toBe("2026-12-06T03:00:00.000Z");
    emit([m("later", "2026-12-06T04:00:00.000Z")]);
    await tick();
    expect(s.person("jv")!.settled?.neobux).toBeUndefined();
    expect(s.rowInfo(s.person("jv")!, "neobux").lastAt).toBe("2026-12-06T04:00:00.000Z");
  });
});
