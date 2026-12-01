import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { aiMenu, blockedNote, chatPlace, composerHint, deleteWords, forwardedStem, forwardInto, groupMove, messageMenu, moveEntries, pictureExt, placeOfRow, quoteInto, spokpayFields, type MsgMenuIn } from "../src/tabs/persons/menus.ts";
import { chatRows, proposalCard, type ChatJson, type ProposalJson } from "../src/tabs/persons/view.ts";

const base: MsgMenuIn = { fromMe: false, hasText: true, hasFiles: false, canSend: true, aiOn: true, siteRequests: false };
const labels = (m: Partial<MsgMenuIn>): string[] => messageMenu({ ...base, ...m }).map((e) => (e.sep ? "|" : e.label));

describe("a site request message's menu (the same menu, as far as SpokPay's admin API goes)", () => {
  test("the store's message: Quote, Forward to AI, Forward to Projects | Copy text, Open attachment; no Reply, Open Site Request or Mark as unread", () => {
    expect(labels({ siteRequest: true, hasFiles: true })).toEqual(["Quote", "Forward to AI", "Forward to Projects", "|", "Copy text", "Open attachment"]);
    expect(labels({ siteRequest: true, fromMe: true })).toEqual(["Quote", "Forward to AI", "Forward to Projects", "|", "Copy text"]);
  });
  test("a picture alone has nothing to quote; a finished or unwritable request only copies and opens", () => {
    expect(labels({ siteRequest: true, hasText: false, hasFiles: true })).toEqual(["Forward to AI", "Forward to Projects", "|", "Open attachment"]);
    expect(labels({ siteRequest: true, canSend: false, aiOn: false })).toEqual(["Forward to Projects", "|", "Copy text"]);
  });
  test("a store with a linked person: Forward to <their name> after Forward to AI, on words or pictures, while the composer can write", () => {
    expect(labels({ siteRequest: true, fromMe: true, hasFiles: true, forwardTo: "Yagas" })).toEqual(["Quote", "Forward to AI", "Forward to Yagas", "Forward to Projects", "|", "Copy text", "Open attachment"]);
    expect(labels({ siteRequest: true, hasText: false, hasFiles: true, forwardTo: "Yagas" })).toEqual(["Forward to AI", "Forward to Yagas", "Forward to Projects", "|", "Open attachment"]);
    expect(messageMenu({ ...base, siteRequest: true, forwardTo: "Yagas" }).find((e) => e.action === "owner")?.icon).toBe("FORWARD");
  });
  test("no Forward to <owner> without a linked person, on a request the composer can't write to, or outside site requests", () => {
    expect(labels({ siteRequest: true, forwardTo: "" })).not.toContain("Forward to ");
    expect(labels({ siteRequest: true, forwardTo: "Yagas", canSend: false })).not.toContain("Forward to Yagas");
    expect(labels({ siteRequest: true, forwardTo: "Yagas", hasText: false, hasFiles: false })).not.toContain("Forward to Yagas");
    expect(labels({ forwardTo: "Yagas" })).not.toContain("Forward to Yagas");
  });
  test("Forward to <owner> puts the words under the draft, once", () => {
    expect(forwardInto("", "  Segue o print do site  ")).toBe("Segue o print do site");
    expect(forwardInto("Oi Yagas,  \n", "Segue o print")).toBe("Oi Yagas,\n\nSegue o print");
    expect(forwardInto("Oi\n\nSegue o print", "Segue o print")).toBe("Oi\n\nSegue o print");
    expect(forwardInto("Oi", " ")).toBe("Oi");
  });
  test("Forward to <owner> opens the chat their row opens: a store's people under their store, others under none", () => {
    const s = { stores: [{ id: "st1", ownerId: "luma" }, { id: "st2", ownerId: null }], people: [{ id: "luma", storeIds: ["st2"] }, { id: "ana", storeIds: ["st2"] }] };
    expect(chatPlace(s, "luma", "spokpay")).toEqual({ id: "luma", section: "spokpay", store: "" });
    expect(chatPlace(s, "luma", "stores")).toEqual({ id: "luma", section: "stores", store: "st1" });
    expect(chatPlace(s, "ana", "stores")).toEqual({ id: "ana", section: "stores", store: "st2" });
    expect(chatPlace(s, "nobody", "stores")).toEqual({ id: "nobody", section: "stores", store: "" });
    expect(chatPlace(null, "luma", "stores")).toEqual({ id: "luma", section: "stores", store: "" });
  });
  test("a forwarded picture keeps one name, and is attached once however often it's forwarded", () => {
    const a = forwardedStem("v1/persons/sr/file?ref=SR-1&i=0");
    expect(a).toBe(forwardedStem("v1/persons/sr/file?ref=SR-1&i=0"));
    expect(a).not.toBe(forwardedStem("v1/persons/sr/file?ref=SR-1&i=1"));
    expect(a).toMatch(/^forwarded-[0-9a-f]{16}$/);
  });
  test("a forwarded picture's type comes from its bytes, else its name; anything else isn't one", () => {
    const bytes = (...b: number[]): Uint8Array => new Uint8Array(b);
    expect(pictureExt(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d), "file")).toBe("png");
    expect(pictureExt(bytes(0xff, 0xd8, 0xff, 0xe0), "x.png")).toBe("jpg");
    expect(pictureExt(bytes(0x47, 0x49, 0x46, 0x38), "")).toBe("gif");
    expect(pictureExt(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50), "")).toBe("webp");
    expect(pictureExt(bytes(1, 2, 3), "Site.JPEG")).toBe("jpg");
    expect(pictureExt(bytes(1, 2, 3), "png")).toBeNull();
    expect(pictureExt(bytes(0x25, 0x50, 0x44, 0x46), "brief.pdf")).toBeNull();
  });
  test("Quote puts the words as > lines ahead of the draft", () => {
    expect(quoteInto("", "Boa noite!\nObtiveram progresso?")).toBe("> Boa noite!\n> Obtiveram progresso?\n\n");
    expect(quoteInto("  já vejo", "sim")).toBe("> sim\n\njá vejo");
    expect(quoteInto("x", "  ")).toBe("x");
  });
});

describe("a message's Delete (its `del`, from the engine's model/deleteMsg.ts)", () => {
  test("last, alone in its group, red with the trash icon; none without `del`", () => {
    expect(labels({ fromMe: true, del: "everyone", kind: "discord" })).toEqual(["Reply", "Forward to AI", "Forward to Projects", "|", "Copy text", "|", "Delete message"]);
    expect(labels({ del: "me", kind: "whatsapp" })).toEqual(["Reply", "Forward to AI", "Forward to Projects", "|", "Copy text", "|", "Mark as unread", "|", "Delete for me"]);
    const del = messageMenu({ ...base, del: "me", kind: "whatsapp" }).at(-1);
    expect(del).toMatchObject({ action: "delete", icon: "TRASH", danger: true });
    expect(labels({ del: null })).not.toContain("Delete message");
    expect(messageMenu({ ...base, del: "everyone", siteRequest: true }).some((e) => e.action === "delete")).toBe(false);
  });
  test("the confirm says what happens on that platform", () => {
    expect(deleteWords("whatsapp", "everyone")).toMatchObject({ title: "Delete this message?", ok: "Delete" });
    expect(deleteWords("whatsapp", "everyone").text).toContain("for everyone");
    expect(deleteWords("whatsapp", "me")).toMatchObject({ label: "Delete for me", ok: "Delete for me" });
    expect(deleteWords("discord", "everyone").text).toContain("Discord");
    expect([deleteWords("discord", "everyone").done, deleteWords("whatsapp", "me").done]).toEqual(["Message deleted", "Deleted for you"]);
  });
  test("a sent email: Delete message, last and red; its words say Trash and that the recipient still has it", () => {
    expect(labels({ fromMe: true, del: "trash", kind: "gmail" }).slice(-2)).toEqual(["|", "Delete message"]);
    expect(messageMenu({ ...base, fromMe: true, del: "trash", kind: "gmail" }).at(-1)).toMatchObject({ action: "delete", icon: "TRASH", danger: true });
    const w = deleteWords("gmail", "trash");
    expect(w.text).toContain("30 days");
    for (const t of [w.text, w.done]) {
      expect(t).toContain("Gmail Trash");
      expect(t).toContain("recipient still has it");
    }
    expect(Object.values(w).join(" ")).not.toMatch(/everyone|Discord|WhatsApp/);
    // the phone's are the same
    const java = readFileSync(join(import.meta.dir, "../../../../android/src/dev/harbor/app/PersonsChat.java"), "utf8");
    for (const t of [w.title, w.text, w.ok, w.done]) expect(java).toContain(`"${t}"`);
  });
});

describe("a message's menu (Person Hub's MessageMenu)", () => {
  test("their message in a chat without site requests: Reply, Forward to AI, Forward to Projects | Copy text | Mark as unread", () => {
    expect(labels({})).toEqual(["Reply", "Forward to AI", "Forward to Projects", "|", "Copy text", "|", "Mark as unread"]);
  });
  test("SpokPay people and store owners: Open Site Request after Forward to Projects", () => {
    expect(labels({ siteRequests: true })).toEqual(["Reply", "Forward to AI", "Forward to Projects", "Open Site Request", "|", "Copy text", "|", "Mark as unread"]);
  });
  test("my own message: no Mark as unread (Open Site Request still, as Person Hub)", () => {
    expect(labels({ fromMe: true, siteRequests: true })).toEqual(["Reply", "Forward to AI", "Forward to Projects", "Open Site Request", "|", "Copy text"]);
  });
  test("no text: no Copy; a file: Open attachment", () => {
    expect(labels({ hasText: false, hasFiles: true })).toEqual(["Reply", "Forward to AI", "Forward to Projects", "|", "Open attachment", "|", "Mark as unread"]);
  });
  test("signed out and no AI: no Reply, no Forward to AI, no leading separator", () => {
    expect(labels({ canSend: false, aiOn: false })).toEqual(["Forward to Projects", "|", "Copy text", "|", "Mark as unread"]);
  });
  test("Forward to Projects right under Forward to AI, only for a message with words or files", () => {
    const l = labels({ siteRequests: true });
    expect(l.indexOf("Forward to Projects")).toBe(l.indexOf("Forward to AI") + 1);
    expect(labels({ hasText: false, hasFiles: false })).not.toContain("Forward to Projects");
    expect(labels({ siteRequest: true, hasText: false, hasFiles: false })).not.toContain("Forward to Projects");
  });
  test("a site request already drafting from it: not offered again", () => {
    expect(labels({ siteRequests: true, proposing: true })).not.toContain("Open Site Request");
  });
  test("icons where Person Hub had them, the shortcut on Mark as unread, nothing red", () => {
    const m = messageMenu({ ...base, siteRequests: true, hasFiles: true });
    expect(m.filter((e) => !e.sep).map((e) => e.icon)).toEqual(["REPLY", "SPARKLES", "FOLDER_INPUT", "FILE_PLUS", "COPY", "EXTERNAL", "MAIL_WARNING"]);
    expect(m.find((e) => e.action === "unread")?.hint).toBe("Alt+Click");
    expect(m.some((e) => e.danger)).toBe(false);
  });
});

describe("an AI answer's menu", () => {
  test("each ```reply draft, then Copy", () => {
    const m = aiMenu({ drafts: ["Oi!", "Olá"], text: "x", canSend: true });
    expect(m.map((e) => (e.sep ? "|" : e.label))).toEqual(["Use reply 1", "Use reply 2", "|", "Copy text"]);
    expect(m[1]?.use).toBe("Olá");
  });
  test("no channel: Copy only", () => {
    expect(aiMenu({ drafts: [], text: "x", canSend: false }).map((e) => e.label)).toEqual(["Copy text"]);
  });
});

describe("the composer's words", () => {
  test("placeholders", () => {
    expect(composerHint({ toAi: false, forwarded: false, name: "Lua", kind: "discord", me: "" })).toBe("Message Lua on Discord");
    expect(composerHint({ toAi: false, forwarded: false, name: "Truth", kind: "spokpay", me: "" })).toBe("Message Truth on SpokPay");
    expect(composerHint({ toAi: false, forwarded: false, name: "Lua", kind: "gmail", me: "igor" })).toBe("Email Lua as igor…");
    // the sending account on every kind
    expect(composerHint({ toAi: false, forwarded: false, name: "Lua", kind: "whatsapp", me: "+55 21 90000-0000" })).toBe("Message Lua on WhatsApp as +55 21 90000-0000");
    expect(composerHint({ toAi: false, forwarded: false, name: "Lua", kind: "instagram", me: "made.up" })).toBe("Message Lua on Instagram as made.up");
    expect(composerHint({ toAi: false, forwarded: false, name: "Truth", kind: "spokpay", me: "x" })).toBe("Message Truth on SpokPay");
    expect(composerHint({ toAi: true, forwarded: false, name: "Lua", kind: "discord", me: "" })).toBe("Tell the AI what to do about Lua");
    expect(composerHint({ toAi: true, forwarded: true, name: "Lua", kind: "discord", me: "" })).toContain("What should I reply to this?");
  });
  test("why it can't write", () => {
    expect(blockedNote({ hasAccount: true, hasPeer: true, connected: true, kind: "discord" })).toBeNull();
    expect(blockedNote({ hasAccount: true, hasPeer: false, connected: true, kind: "gmail" })).toBe("Add their email address (Edit) to message them here.");
    expect(blockedNote({ hasAccount: true, hasPeer: true, connected: false, kind: "whatsapp" })).toContain("Sign in to WhatsApp");
    expect(blockedNote({ hasAccount: false, hasPeer: false, connected: false, kind: "" })).toContain("No channel");
    const none = { hasAccount: false, hasPeer: false, connected: false, kind: "" };
    expect(blockedNote({ ...none, noDiscord: { username: ".gota", owner: null, accounts: ["Fagner · @fagnersales"] } })).toBe("@.gota isn’t among the friends, DMs or servers of Fagner · @fagnersales. They need to be a friend of that account, message it, or share a server with it: then this chat links by itself. Check the username’s spelling in Edit.");
    expect(blockedNote({ ...none, noDiscord: { username: ".gota", owner: null } })).toContain("of this section’s Discord");
    expect(blockedNote({ ...none, noDiscord: { username: ".gota", owner: null } })).not.toContain("ID");
    expect(blockedNote({ ...none, noDiscord: { username: ".gota", owner: "Bia" } })).toContain("@.gota is already Bia in Persons");
  });
});

const proposal = (o: Partial<ProposalJson> = {}): ProposalJson => ({ id: "x1", at: "2026-11-25T10:00:00.000Z", messageId: "m1", store: { slug: "shark", name: "Shark Store" }, category: "website", subject: "Trocar banner", details: "Novo banner", brief: {}, why: "they asked", from: "SpokPay agent", chat: "12", images: 2, state: { kind: "waiting" }, ...o });

describe("site request cards", () => {
  test("a waiting proposal", () => {
    expect(proposalCard(proposal())).toEqual({ title: "Trocar banner", sub: "Shark Store · Website · 2 images", state: "waiting", note: "", why: "SpokPay agent: they asked", chat: true });
  });
  test("no store: asks to pick it; opened and failed say so", () => {
    expect(proposalCard(proposal({ store: null })).note).toBe("Pick the store (Edit) before opening it.");
    expect(proposalCard(proposal({ state: { kind: "opened", at: 1, ref: "SR-7" } })).note).toBe("Opened as SR-7");
    expect(proposalCard(proposal({ state: { kind: "failed", at: 1, reason: "no key", fix: "none" } })).note).toBe("Not opened: no key");
  });
  const chat = (o: Partial<ChatJson>): ChatJson => ({ person: { id: "p", name: "Lua", initials: "LU", color: "#000", avatar: null, avatarPath: null, presence: null, status: null }, account: null, accounts: [], peer: null, typing: null, more: false, unreadFrom: null, messages: [], outgoing: [], ai: [], ...o });
  test("proposals and drafting ones sit in the chat by time", () => {
    const rows = chatRows(chat({ proposals: [proposal()], proposing: [{ personId: "p", messageId: "m2", at: "2026-11-25T10:05:00.000Z", chat: null, error: null }] }), Date.parse("2026-11-25T12:00:00Z"));
    expect(rows.map((r) => r.kind)).toEqual(["day", "proposal", "proposing"]);
    expect(rows[2]?.card.state).toBe("drafting");
  });
  test("a forwarded note shows the quote and the question", () => {
    const rows = chatRows(chat({ ai: [{ id: "h1", role: "user", text: "", at: "2026-11-25T10:00:00.000Z", forwarded: { from: "Lua", text: "Oi" } }] }), Date.parse("2026-11-25T12:00:00Z"));
    expect(rows[1]).toMatchObject({ kind: "out", toAi: true, reply: "Lua: Oi", text: "What should I reply to this?" });
  });
});

describe("moveEntries", () => {
  const stores = [{ id: "b", name: "Beta" }, { id: "a", name: "Alfa" }];
  test("SpokPay, Creators, Stores › stores then New store…, Neobux, Personal; the current place checked", () => {
    const m = moveEntries({ places: ["store:a"], from: "store:a", stores });
    expect(m.map((e) => [e.to, !!e.here])).toEqual([["spokpay", false], ["creators", false], ["stores", false], ["neobux", false], ["personal", false]]);
    expect(moveEntries({ places: ["neobux"], from: "neobux", stores: [] })[3]!.here).toBe(true);
    expect(moveEntries({ places: ["personal"], from: "personal", stores: [] })[4]!.here).toBe(true);
    expect(m[2]!.sub!.map((e) => (e.sep ? "-" : `${e.label}${e.here ? " ✓" : ""}`))).toEqual(["Alfa ✓", "Beta", "-", "New store…"]);
    expect(moveEntries({ places: ["spokpay"], from: "spokpay", stores: [] })[0]!.here).toBe(true);
    expect(moveEntries({ places: [], from: "", stores: [] })[2]!.sub!.map((e) => e.to)).toEqual(["new-store"]);
  });
  test("All people: every place they're in is checked", () => {
    const m = moveEntries({ places: ["creators", "store:b"], from: "", stores });
    expect(m[1]!.here).toBe(true);
    expect(m[2]!.sub!.find((e) => e.to === "store:b")!.here).toBe(true);
    expect(placeOfRow("stores", "b")).toBe("store:b");
    expect(placeOfRow("", "")).toBe("");
    expect(placeOfRow("neobux", "")).toBe("neobux");
  });
});

describe("groupMove (SpokPay › Clients / Leads)", () => {
  test("a Lead moves to Clients, a Client to Leads, nothing outside SpokPay", () => {
    expect(groupMove({ listIds: ["spokpay"], spokpayGroup: "leads" })).toEqual({ to: "clients", label: "Move to Clients" });
    expect(groupMove({ listIds: ["spokpay"] })).toEqual({ to: "clients", label: "Move to Clients" });
    expect(groupMove({ listIds: ["creators", "spokpay"], spokpayGroup: "clients" })).toEqual({ to: "leads", label: "Move to Leads" });
    expect(groupMove({ listIds: ["creators"], spokpayGroup: "clients" })).toBeNull();
  });
});

describe("spokpayFields (Add / Edit person's SpokPay store and Blox Survivors)", () => {
  test("shows them only when the dialog is opened from the SpokPay section", () => {
    expect(spokpayFields("spokpay")).toBe(true);
    // Stores (even under a store group, for someone who is also in SpokPay), Creators, other lists, All people: hidden
    for (const s of ["stores", "creators", "neobux", "personal", "", null, undefined]) expect(spokpayFields(s)).toBe(false);
  });
});
