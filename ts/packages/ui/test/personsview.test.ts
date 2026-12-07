import { describe, expect, test } from "bun:test";
import { type Rows, sameRow, syncRows } from "../src/modelsync.ts";
import { aiFolds, aiPreview, chatRows, srTimeline, FLAT_BARS, groupOfPerson, groupRows, imageTiles, listRows, moveSection, nextSpeed, personSections, sectionOrder, shortAgo, sideRows, type ChatJson, type PersonJson, type SrListJson, type SrRowJson, type StateJson, type UiState } from "../src/tabs/persons/view.ts";
import { fitImage } from "../src/filecards.ts";

const row = (lastAt: string | null, unread = 0) => ({ lastAt, unread, presence: null, status: null, channel: "discord", typing: null });
const person = (id: string, name: string, o: Partial<PersonJson> = {}, lastAt: string | null = null): PersonJson => ({
  id,
  name,
  initials: name.slice(0, 2).toUpperCase(),
  color: "#3b82f6",
  avatar: null,
  avatarPath: null,
  storeIds: [],
  listIds: [],
  settled: {},
  rows: { "": row(lastAt), stores: row(lastAt), spokpay: row(lastAt, 2), neobux: row(lastAt) },
  search: name.toLowerCase(),
  ...o,
});

const state = (): StateJson => ({
  rev: 1,
  unread: 0,
  connections: [{ id: "stores", kind: "discord", section: "stores", status: "connected", gateway: "up", label: "Discord", who: "igor", error: null, qr: null, contacts: null }],
  stores: [
    { id: "s2", name: "Shark Store", color: "#10b981", image: null, imagePath: null, ownerId: "o", count: 2 },
    { id: "s1", name: "Meoow Store", color: "#3b82f6", image: null, imagePath: null, ownerId: null, count: 0 },
  ],
  lists: [{ id: "spokpay", name: "SpokPay", accountId: "spokpay" }],
  people: [
    person("o", "Owner", { storeIds: ["s2"] }, "2026-11-20T10:00:00Z"),
    person("m", "Member", { storeIds: ["s2"] }, "2026-11-24T10:00:00Z"),
    person("a", "Ana", { listIds: ["spokpay"] }, "2026-11-23T10:00:00Z"),
    person("b", "Bia", { listIds: ["spokpay"] }, "2026-11-24T12:00:00Z"),
    person("z", "Zed", { listIds: ["spokpay"], settled: { spokpay: true } }),
  ],
});
const ui = (o: Partial<UiState> = {}): UiState => ({ closed: new Set(), stores: new Set(), settledOpen: new Set(), open: null, allActive: true, ...o });

describe("Persons sidebar", () => {
  test("stores sorted by name, folded until opened; an opened store lists its owner first, then members by last message", () => {
    const folded = sideRows(state(), ui()).map((r) => `${r.kind}:${r.name}`);
    expect(folded.slice(0, 4)).toEqual(["all:All people", "section:STORES", "store:Meoow Store", "store:Shark Store"]);
    // A store's lead square shows its initial when it has no picture (ds-list.slint LeadLetter).
    expect(sideRows(state(), ui()).filter((r) => r.kind === "store" && r.section === "stores").map((r) => r.initials)).toEqual(["M", "S"]);
    const open = sideRows(state(), ui({ stores: new Set(["s2"]) }));
    const shark = open.findIndex((r) => r.kind === "store" && r.id === "s2");
    expect(open.slice(shark + 1, shark + 3).map((r) => [r.name, r.owner, r.depth])).toEqual([["Owner", true, 1], ["Member", false, 1]]);
  });

  test("Neobux is a section between SpokPay and Personal, its head showing a shared Gmail's sign-in", () => {
    const s = state();
    s.lists = [...s.lists, { id: "neobux", name: "Neobux", accountId: "gmail" }, { id: "personal", name: "Personal", accountId: "personal" }];
    s.connections = [...s.connections, { id: "cg", kind: "gmail", section: "spokpay", also: ["neobux"], status: "signed-out", gateway: "down", label: "Gmail", who: "", error: null, qr: null, contacts: null }];
    s.people = [...s.people, person("n", "Neo", { listIds: ["neobux"] })];
    const rows = sideRows(s, ui());
    expect(rows.filter((r) => r.kind === "section").map((r) => r.name)).toEqual(["STORES", "SPOKPAY", "NEOBUX", "PERSONAL"]);
    const i = rows.findIndex((r) => r.kind === "section" && r.section === "neobux");
    expect(rows[i]).toMatchObject({ tone: "red" });
    expect(rows[i + 1]).toMatchObject({ kind: "person", name: "Neo", section: "neobux" });
    expect(personSections({ storeIds: ["s1"], listIds: ["creators", "neobux", "personal", "x"] })).toEqual(["stores", "neobux", "personal"]);
  });

  test("a list's people by newest message, the settled ones in a folded Settled (N)", () => {
    const rows = sideRows(state(), ui());
    const i = rows.findIndex((r) => r.kind === "section" && r.section === "spokpay");
    expect(rows[i]!.unread).toBe(4);
    // SpokPay's people sit under Clients and Leads (everyone without one is a Lead)
    expect(rows.slice(i + 1).map((r) => `${r.kind}:${r.name || r.count}`)).toEqual(["store:Clients", "empty:No one yet.", "store:Leads", "person:Bia", "person:Ana", "settled:1"]);
    const unfolded = sideRows(state(), ui({ settledOpen: new Set(["spokpay"]) }));
    expect(unfolded.at(-1)).toMatchObject({ kind: "person", name: "Zed", dim: true });
  });

  test("SpokPay: Clients, then Leads, drawn as stores (letter square, count), open until folded; the people one step in", () => {
    const s = state();
    s.people = s.people.map((p) => (p.id === "a" ? { ...p, spokpayGroup: "clients" } : p.id === "b" ? { ...p, spokpayGroup: "leads" } : p));
    s.people.push(person("n", "Nil", { listIds: ["spokpay"], spokpayGroup: null }, "2026-11-22T10:00:00Z"));
    const rows = sideRows(s, ui({ open: { id: "a", section: "spokpay", store: "" } }));
    const i = rows.findIndex((r) => r.kind === "section" && r.section === "spokpay");
    expect(rows.slice(i + 1).map((r) => [r.kind, r.name || r.count, r.depth])).toEqual([["store", "Clients", 0], ["person", "Ana", 1], ["store", "Leads", 0], ["person", "Bia", 1], ["person", "Nil", 1], ["settled", 1, 0]]);
    const heads = rows.filter((r) => r.section === "spokpay" && r.kind === "store");
    expect(heads.map((r) => [r.id, r.initials, r.count, r.expanded, r.store])).toEqual([["spokpay:clients", "C", 1, true, ""], ["spokpay:leads", "L", 2, true, ""]]);
    // the person opened from SpokPay is the active row; the section still counts every unread
    expect(rows.find((r) => r.kind === "person" && r.id === "a")!.active).toBe(true);
    expect(rows[i]!.unread).toBe(6);
    // Leads folded: its people hide and its head carries their unread
    const folded = sideRows(s, ui({ closed: new Set(["spokpay:leads"]) }));
    const j = folded.findIndex((r) => r.id === "spokpay:leads");
    expect([folded[j]!.expanded, folded[j]!.unread, folded[j + 1]!.kind]).toEqual([false, 4, "settled"]);
    expect(groupRows([], ui()).map((r) => `${r.kind}:${r.name}:${r.depth}`)).toEqual(["store:Clients:0", "empty:No one yet.:1", "store:Leads:0", "empty:No one yet.:1"]);
    expect([groupOfPerson({ spokpayGroup: "clients" }), groupOfPerson({ spokpayGroup: null }), groupOfPerson({})]).toEqual(["clients", "leads", "leads"]);
  });

  test("a folded section hides its rows; only the row the person was opened from is active", () => {
    const rows = sideRows(state(), ui({ closed: new Set(["spokpay"]), open: { id: "m", section: "stores", store: "s2" }, stores: new Set(["s2"]) }));
    expect(rows.at(-1)).toMatchObject({ kind: "section", section: "spokpay", expanded: false });
    expect(rows.filter((r) => r.active).map((r) => r.id)).toEqual(["m"]);
  });

  test("sections in the order they were dragged; new ones after, gone ones dropped", () => {
    const three = () => ({ ...state(), lists: [...state().lists, { id: "neobux", name: "Neobux", accountId: "gmail" }] });
    const heads = (o?: string[]): string[] => sideRows(three(), ui({ closed: new Set(["stores", "neobux", "spokpay"]), ...(o ? { order: o } : {}) })).filter((r) => r.kind === "section").map((r) => r.section);
    expect(heads()).toEqual(["stores", "spokpay", "neobux"]);
    expect(heads(["neobux", "stores"])).toEqual(["neobux", "stores", "spokpay"]);
    expect(heads(["gone", "spokpay"])).toEqual(["spokpay", "stores", "neobux"]);
    expect(sectionOrder(["a", "b", "c"], ["c", "c", "x"])).toEqual(["c", "a", "b"]);
    // dropped on a section: it takes that one's place (above it dragged up, below it dragged down)
    expect(moveSection(["stores", "creators", "spokpay", "personal"], "personal", "creators")).toEqual(["stores", "personal", "creators", "spokpay"]);
    expect(moveSection(["stores", "creators", "spokpay", "personal"], "stores", "spokpay")).toEqual(["creators", "spokpay", "stores", "personal"]);
    expect(moveSection(["stores", "creators"], "stores", "stores")).toBeNull();
    expect(moveSection(["stores", "creators"], "stores", "")).toBeNull();
  });

  test("All people: search over names and ids, newest first", () => {
    expect(listRows(state(), "", null).map((r) => r.name)).toEqual(["Bia", "Member", "Ana", "Owner", "Zed"]);
    expect(listRows(state(), "an", null).map((r) => r.name)).toEqual(["Ana"]);
  });
});

describe("Persons chat rows", () => {
  const msg = (id: string, at: string, fromMe = false, o: Partial<ChatJson["messages"][number]> = {}) => ({ id, fromMe, text: id, at, edited: false, subject: null, threadId: null, status: null, voice: false, embed: false, reply: null, files: [], ...o });
  const chat = (o: Partial<ChatJson> = {}): ChatJson => ({
    person: { id: "p", name: "Ana", initials: "AN", color: "#000", avatar: null, avatarPath: null, presence: null, status: null },
    account: { id: "stores", kind: "discord", section: "stores", label: "Discord", connected: true },
    accounts: [],
    peer: "1",
    typing: null,
    more: false,
    unreadFrom: null,
    messages: [],
    outgoing: [],
    ai: [],
    ...o,
  });

  test("a linked person's page: every chat in one timeline, each message marked with its channel", () => {
    const wa = { key: "wa:5511", kind: "whatsapp", label: "WhatsApp" };
    const dc = { key: "stores:678", kind: "discord", label: "Discord" };
    const c = chat({
      accounts: [{ id: wa.key, kind: "whatsapp", label: "WhatsApp · Igor" }, { id: dc.key, kind: "discord", label: "Discord · igor" }],
      messages: [msg("a", "2026-11-24T10:00:00", false, { channel: dc }), msg("b", "2026-11-24T10:01:00", false, { channel: wa })],
      outgoing: [{ key: "o1", text: "oi", status: "sending", error: null, at: "2026-11-24T10:02:00", subject: null, files: [], channel: wa }],
    });
    const rows = chatRows(c).filter((r) => r.kind === "msg" || r.kind === "out");
    expect(rows.map((r) => [r.id, r.chan])).toEqual([["a", "discord"], ["b", "whatsapp"], ["oo1", "whatsapp"]]);
    // one chat only: no marks
    expect(chatRows({ ...c, accounts: [c.accounts[0]!] }).filter((r) => r.kind === "msg").map((r) => r.chan)).toEqual(["", ""]);
    // two Discord accounts with them, one shown: its timeline is one chat, no marks (the picker has the others)
    const two = { ...c, accounts: [...c.accounts, { id: "dc2:678", kind: "discord", label: "Discord · fagner" }], shown: [dc.key], messages: [c.messages[0]!], outgoing: [] };
    expect(chatRows(two).filter((r) => r.kind === "msg").map((r) => r.chan)).toEqual([""]);
    expect(chatRows({ ...two, shown: [dc.key, wa.key] }).filter((r) => r.kind === "msg").map((r) => r.chan)).toEqual(["discord"]);
  });

  test("a GIF link (Discord's GIF picker): the GIF alone, up to 300px wide, its link hidden also while it's coming", () => {
    const link = "https://tenor.com/view/anime-black-butler-sebastian-bow-gif-11174852380199951048";
    const gif = { name: "anime-black-butler.gif", url: "/v1/persons/embed-file?u=x", raw: "https://media.tenor.com/mxUNCGs_GsgAAAAd/anime-black-butler.gif", type: null, size: null, width: 498, height: 257, kind: "image", image: true, video: false, duration: null, embed: true, gif: true };
    const r = chatRows(chat({ messages: [msg("g", "2026-11-24T10:00:00", false, { text: link, files: [gif], hideText: true })] })).find((x) => x.kind === "msg")!;
    expect(r.text).toBe("");
    expect(r.images).toEqual([{ url: gif.url, x: 0, y: 0, w: 300, h: 155, embed: true, gif: true }]);
    expect([r.imgW, r.imgH]).toEqual([300, 155]);
    // its preview is being made: no link for a moment first
    const p = chatRows(chat({ messages: [msg("g", "2026-11-24T10:00:00", false, { text: link, hideText: true, preview: true })] })).find((x) => x.kind === "msg")!;
    expect(p.text).toBe("");
    // none could be made: the link
    const n = chatRows(chat({ messages: [msg("g", "2026-11-24T10:00:00", false, { text: link, hideText: false })] })).find((x) => x.kind === "msg")!;
    expect(n.text).toBe(link);
  });

  test("a voice message is a player (bars, length, played, transcript), not a file row", () => {
    const voice = { name: "voice-ABC.ogg", url: "/v1/persons/file?account=wa1&url=chwa%3A%2F%2Fwa1%2FABC&name=voice-ABC.ogg", raw: "chwa://wa1/ABC", type: "audio/ogg; codecs=opus", size: 9000, width: null, height: null, kind: "audio", image: false, duration: 20, audio: "wa1:ABC:0", bars: [0.2, 1], played: false, transcript: "Oi, tudo bem?" };
    const { audio: _a, bars: _b, played: _p, transcript: _t, ...plain } = voice;
    const doc = { ...plain, name: "a.pdf", kind: "file", type: "application/pdf", size: 2048 };
    const r = chatRows(chat({ messages: [msg("ABC", "2026-11-24T10:00:00", false, { voice: true, text: "", files: [voice, doc] })] })).find((x) => x.kind === "msg")!;
    expect(r.audio).toEqual({ key: "wa1:ABC:0", account: "wa1", raw: "chwa://wa1/ABC", name: "voice-ABC.ogg", duration: 20, bars: [0.2, 1], played: false, transcript: "Oi, tudo bem?", transcribing: false, failed: false, voice: true });
    expect(r.files).toEqual([{ url: doc.url, name: "a.pdf", type: "application/pdf", size: 2048 }]);
    // an audio file without a waveform: flat bars
    const mp3 = { ...voice, name: "song.mp3", type: "audio/mpeg", bars: null, played: true, transcript: null };
    const r2 = chatRows(chat({ messages: [msg("m", "2026-11-24T10:00:00", true, { files: [mp3] })] })).find((x) => x.kind === "msg")!;
    expect(r2.audio?.bars).toEqual(FLAT_BARS);
    expect(r2.audio?.voice).toBe(false);
    expect([nextSpeed(1), nextSpeed(1.5), nextSpeed(2)]).toEqual([1.5, 2, 1]);
  });

  test("day separators, the unread line, groups by side and time, AI bubbles by time", () => {
    const now = Date.parse("2026-11-25T12:00:00");
    const rows = chatRows(chat({
      messages: [msg("a", "2026-11-24T10:00:00"), msg("b", "2026-11-24T10:02:00"), msg("c", "2026-11-25T09:00:00", true), msg("d", "2026-11-25T09:30:00")],
      unreadFrom: "d",
      ai: [{ id: "1", role: "assistant", text: "draft", at: "2026-11-25T09:40:00" }],
    }), now);
    expect(rows.map((r) => (r.kind === "msg" ? `${r.id}${r.first ? "*" : ""}` : r.kind === "day" ? r.text : r.kind))).toEqual(["Yesterday", "a*", "b", "Today", "c*", "unread", "d*", "ai"]);
  });

  test("email subjects start a thread; pictures fit the bubble; failed sends are marked", () => {
    const rows = chatRows(chat({
      messages: [msg("e1", "2026-11-25T09:00:00Z", false, { subject: "Parceria", threadId: "t1", files: [{ name: "a.png", url: "/f", raw: "x", type: "image/png", size: 1, width: 1000, height: 500, kind: "image", image: true, duration: null }] })],
      outgoing: [{ key: "k", text: "oi", status: "failed", error: "paced", at: "2026-11-25T09:10:00Z", subject: null, files: [] }],
    }));
    expect(rows.map((r) => r.kind)).toEqual(["day", "subject", "msg", "out"]);
    expect([rows[2]!.imgW, rows[2]!.imgH]).toEqual([280, 140]);
    expect(rows[3]).toMatchObject({ failed: true, meta: "paced" });
    expect(fitImage(null, null)).toEqual([280, 185]);
  });

  test("every picture of a message is in the bubble, never also a file row below it", () => {
    const pic = (name: string) => ({ name, url: `/f/${name}`, raw: name, type: "image/jpeg", size: 782263, width: 1080, height: 2340, kind: "image", image: true, duration: null });
    const doc = { ...pic("a.pdf"), type: "application/pdf", size: 2048, width: null, height: null, kind: "file", image: false };
    // two screenshots sent together (the second one used to show as "📄 … · 764 KB")
    const two = chatRows(chat({ messages: [msg("m", "2026-11-24T10:00:00", true, { files: [pic("s1.jpg"), pic("s2.jpg")] })] })).find((x) => x.kind === "msg")!;
    expect(two.files).toEqual([]);
    expect(two.images.map((t) => [t.url, t.x, t.y, t.w, t.h])).toEqual([["/f/s1.jpg", 0, 0, 137, 180], ["/f/s2.jpg", 143, 0, 137, 180]]);
    expect([two.imgW, two.imgH]).toEqual([280, 180]);
    // three: the odd last one takes the width; other files still listed
    const three = chatRows(chat({ messages: [msg("m", "2026-11-24T10:00:00", false, { files: [pic("a.jpg"), doc, pic("b.jpg"), pic("c.jpg")] })] })).find((x) => x.kind === "msg")!;
    expect(three.files.map((f) => [f.name, f.size])).toEqual([["a.pdf", 2048]]);
    expect(three.images.map((t) => [t.x, t.y, t.w])).toEqual([[0, 0, 137], [143, 0, 137], [0, 186, 280]]);
    expect(three.imgH).toBe(366);
    // one keeps its ratio; none: no box
    expect(imageTiles([{ url: "u", width: 1080, height: 2340 }])).toEqual({ tiles: [{ url: "u", x: 0, y: 0, w: 148, h: 320 }], w: 148, h: 320 });
    expect(imageTiles([])).toEqual({ tiles: [], w: 0, h: 0 });
  });

  test("a chat full of pictures (Must's: screenshots two by two, replies to them) redraws in no time: pixels never serialised", () => {
    // Must's chat froze the window: the rows' comparator JSON.stringified each decoded picture (≈8 MB, ≈0.4 s each),
    // on every redraw (each picture decoded, each download, each presence change)
    const pic = (id: string, name: string, w: number, h: number) => ({ name, url: `/v1/persons/file?account=spokpay&url=${id}&name=${name}`, raw: id, type: "image/jpeg", size: 600000, width: w, height: h, kind: "image", image: true, duration: null });
    const messages = [
      msg("p1", "2026-11-10T19:54:55Z", false, { text: "", files: [pic("1", "image.png", 1317, 829)] }),
      msg("p2", "2026-11-10T21:18:44Z", true, { text: "", files: [pic("2", "image.png", 1109, 966)] }),
      msg("p3", "2026-11-10T21:33:09Z", true, { text: "", files: [pic("3", "image.png", 1166, 968)] }),
      msg("r1", "2026-11-10T23:31:19Z", false, { text: "agr simmm", reply: { id: "p3", fromMe: true, text: "" } }),
      msg("p4", "2026-11-11T01:26:20Z", true, { text: "Dá uma olhada là", files: [pic("4", "Screenshot_222458_Chrome.jpg", 1080, 2340), pic("5", "Screenshot_222446_Chrome.jpg", 1080, 2340)] }),
      msg("r2", "2026-11-11T02:20:40Z", false, { text: "agr sim", reply: { id: "p4", fromMe: true, text: "Dá uma olhada là" } }),
    ];
    const rows = chatRows(chat({ messages }));
    expect(rows.find((r) => r.id === "p4")!.images.map((t) => [t.w, t.h])).toEqual([[137, 180], [137, 180]]);
    // the window's rows (PersonsTab.msgJs): each picture as its decoded pixels, shared by every redraw
    const decoded = new Map<string, { width: number; height: number; data: Uint8ClampedArray }>();
    const px = (url: string) => decoded.get(url) ?? decoded.set(url, { width: 296, height: 640, data: new Uint8ClampedArray(296 * 640 * 4) }).get(url)!;
    const js = () => rows.map((r) => ({ ...r, images: r.images.map((t) => ({ image: px(t.url), x: t.x, y: t.y, w: t.w, h: t.h })) }));
    const held: Record<string, unknown>[] = [];
    const sets: number[] = [];
    const model: Rows<Record<string, unknown>> = {
      get length() {
        return held.length;
      },
      rowData: (i) => held[i],
      setRowData: (i, v) => {
        held[i] = v;
        sets.push(i);
      },
      remove: (i, n) => void held.splice(i, n),
      splice: (i, del, ...add) => void held.splice(i, del, ...add),
    };
    syncRows(model, js(), sameRow);
    const t0 = performance.now();
    for (let k = 0; k < 50; k++) syncRows(model, js(), sameRow);
    expect(performance.now() - t0).toBeLessThan(250);
    expect(sets).toEqual([]);
    // a picture decoded later (new pixels) is a change: that row alone is set again
    decoded.set(rows.find((r) => r.id === "p4")!.images[1]!.url, { width: 296, height: 640, data: new Uint8ClampedArray(296 * 640 * 4) });
    syncRows(model, js(), sameRow);
    expect(sets).toEqual([rows.findIndex((r) => r.id === "p4")]);
  });

  test("shortAgo", () => {
    const now = Date.parse("2026-11-25T12:00:00Z");
    expect(shortAgo("2026-11-25T11:59:30Z", now)).toBe("now");
    expect(shortAgo("2026-11-25T11:00:00Z", now)).toBe("1h ago");
    expect(shortAgo("2026-11-22T12:00:00Z", now)).toBe("3d ago");
  });
});

describe("the Person AI's answer", () => {
  test("its markdown becomes Projects' blocks and its ```reply drafts cards, in order", async () => {
    const { aiSlintParts, DRAFT_GAP } = await import("../src/tabs/persons/aiparts.ts");
    // as the engine splits it (persons aiparts.ts, tested there)
    const parts = aiSlintParts([
      { type: "text", text: "The payment side is fixed.\n\n- **#28853 is paid.** Approved at 00:29.\n- Deliver to `Rafarib113`.\n\nHere's an update:" },
      { type: "draft", text: "Opa Yagas, verifiquei aqui." },
      { type: "text", text: "Anything else?" },
    ]);
    expect(parts.map((p) => (p.draft ? `draft:${p.text}` : p.block.kind))).toEqual(["p", "li", "li", "p", "draft:Opa Yagas, verifiquei aqui.", "p"]);
    // no literal markers left: bold and inline code are styling, the bullet is the list's
    expect(parts[1]?.block.plain).toBe("#28853 is paid. Approved at 00:29.");
    expect(parts[2]?.block.plain).toBe("Deliver to Rafarib113.");
    const { blocks } = await import("../src/markdown.ts");
    expect(blocks("**#28853 is paid.** Approved", true)[0]).toMatchObject({ text: "**\\#28853 is paid\\.** Approved" });
    expect(parts.every((p) => !p.block.plain.includes("**") && !p.block.plain.includes("```"))).toBe(true);
    // a bubble's spacing: half of Projects' blank row, and a gap around the draft
    expect(parts.map((p) => p.block.gap)).toEqual([0, 11, 0, 11, 0, 0]);
    expect(parts.map((p) => p.gap)).toEqual([0, 0, 0, 0, DRAFT_GAP, DRAFT_GAP]);
  });

  test("its pictures and videos are tiles where they were, at their own shape, numbered for the viewer", async () => {
    const { aiMedia, aiSlintParts, PIC_W, PIC_H } = await import("../src/tabs/persons/aiparts.ts");
    const card = { name: "card.png", caption: "Cartão", kind: "image" as const, url: "/v1/image?path=x", path: "/up/card.png", w: 1080, h: 1350 };
    const clip = { name: "clip.mp4", caption: "", kind: "video" as const, url: "/v1/media?path=y", path: "/up/clip.mp4" };
    const ps = [
      { type: "text" as const, text: "Here it is:" },
      { type: "media" as const, text: "![Cartão](/up/card.png)", media: [card, clip] },
      { type: "draft" as const, text: "Me chama lá" },
    ];
    const parts = aiSlintParts(ps);
    expect(parts.map((p) => (p.has_pic ? `pic:${p.pic.at}:${p.caption}` : p.draft ? "draft" : p.block.kind))).toEqual(["p", "pic:0:Cartão", "pic:1:", "draft"]);
    // portrait 1080×1350 fits PIC_H; a video of unknown size is 16:9
    expect([parts[1]?.pic.w, parts[1]?.pic.h]).toEqual([Math.round((1080 * PIC_H) / 1350), PIC_H]);
    expect([parts[2]?.pic.w, parts[2]?.pic.h, parts[2]?.pic.video]).toEqual([PIC_W, Math.round((PIC_W * 9) / 16), true]);
    expect(aiMedia(ps).map((m) => m.path)).toEqual(["/up/card.png", "/up/clip.mp4"]);
    // a folded answer's preview is its text only
    expect(aiPreview(ps)).toBe("Here it is:");
  });

  test("the files it attached are the main chat's cards with Download, numbered for the answer", async () => {
    const { aiFiles, aiSlintParts } = await import("../src/tabs/persons/aiparts.ts");
    const pdf = { name: "proposta.pdf", path: "/up/1277/files/0123456789abcdef0123/proposta.pdf", size: 65536, url: "/v1/file?path=x" };
    const zip = { name: "kit.zip", path: "/up/1277/files/abcdefabcdefabcdef01/kit.zip", url: "/v1/file?path=y" };
    const ps = [
      { type: "text" as const, text: "The proposal:" },
      { type: "file" as const, text: "[proposta.pdf](x)", files: [pdf] },
      { type: "file" as const, text: "[kit.zip](y)", files: [zip] },
    ];
    const parts = aiSlintParts(ps);
    expect(parts.map((p) => (p.has_file ? `file:${p.pic.at}:${p.file.name}:${p.file.download}` : p.block.kind))).toEqual(["p", "file:0:proposta.pdf:true", "file:1:kit.zip:true"]);
    expect(parts[1]?.file.path).toBe(pdf.path);
    expect(aiFiles(ps).map((f) => f.name)).toEqual(["proposta.pdf", "kit.zip"]);
    expect(aiPreview(ps)).toBe("The proposal:");
  });

  test("chat rows carry the parts; an answer without them is all markdown; a question is to the AI", () => {
    const c: ChatJson = { person: { id: "p", name: "Ana", initials: "AN", color: "#000", avatar: null, avatarPath: null, presence: null, status: null }, account: null, accounts: [], peer: null, typing: null, more: false, unreadFrom: null, messages: [], outgoing: [], ai: [
      { id: "q", role: "user", text: "Has it been resolved?", at: "2026-11-25T10:33:00" },
      { id: "a", role: "assistant", text: "**Yes.**", at: "2026-11-25T10:35:00" },
    ] };
    const rows = chatRows(c, Date.parse("2026-11-25T12:00:00")).filter((r) => r.kind !== "day");
    expect(rows.map((r) => [r.kind, r.toAi, r.meta, r.parts])).toEqual([
      ["out", true, "", []],
      ["ai", false, "", [{ type: "text", text: "**Yes.**" }]],
    ]);
  });

  test("older answers start folded, the newest one open; the user's toggle wins; one being written never folds", () => {
    const c: ChatJson = { person: { id: "p", name: "Ana", initials: "AN", color: "#000", avatar: null, avatarPath: null, presence: null, status: null }, account: null, accounts: [], peer: null, typing: null, more: false, unreadFrom: null, messages: [], outgoing: [], ai: [
      { id: "1", role: "assistant", text: "old", at: "2026-11-24T10:00:00", parts: [{ type: "text", text: "First **answer**." }, { type: "draft", text: "Opa Ana" }] },
      { id: "2", role: "assistant", text: "mid", at: "2026-11-25T09:00:00" },
      { id: "q", role: "user", text: "And now?", at: "2026-11-25T10:00:00" },
      { id: "3", role: "assistant", text: "new", at: "2026-11-25T10:01:00" },
    ] };
    const folds = (toggled = new Map<string, boolean>(), cc = c) => aiFolds(chatRows(cc), toggled).filter((r) => r.kind === "ai").map((r) => `${r.id}:${r.folded ? "folded" : "open"}`);
    expect(folds()).toEqual(["ai1:folded", "ai2:folded", "ai3:open"]);
    // the user opened an old one and folded the newest: kept, also once a newer answer comes
    const t = new Map([["ai1", false], ["ai3", true]]);
    expect(folds(t)).toEqual(["ai1:open", "ai2:folded", "ai3:folded"]);
    const more = { ...c, ai: [...c.ai, { id: "4", role: "assistant" as const, text: "", at: "2026-11-25T10:05:00", streaming: true }] };
    expect(folds(t, more)).toEqual(["ai1:open", "ai2:folded", "ai3:folded", "ai4:open"]);
    // a folded answer keeps its first draft and a plain preview
    const r = chatRows(c).find((x) => x.id === "ai1")!;
    expect([r.preview, r.draft]).toEqual(["First answer.", "Opa Ana"]);
  });

  test("a folded answer's preview is one plain paragraph", () => {
    expect(aiPreview([{ type: "text", text: "The payment is fixed.\n\n- **#28853 is paid.** See [the order](https://x.y/1).\n- Deliver to `Rafarib113`.\n\n```\ncode\n```" }, { type: "draft", text: "Opa" }])).toBe("The payment is fixed. #28853 is paid. See the order. Deliver to Rafarib113. code");
    expect(aiPreview([{ type: "text", text: "x".repeat(500) }]).length).toBe(400);
  });
});

describe("SpokPay › Site requests (Headquarters' Home list)", () => {
  const sr = (o: Partial<SrRowJson> = {}): SrRowJson => ({ ref: "SR-1", subject: "Banner", store: "Loja Nebulosa", storeSlug: "nebulosa", initials: "LN", line: "No messages yet", waiting: true, unread: false, at: 10, side: { text: "Store waiting", tone: "warning" }, iconPath: null, icon: null, url: "https://spokpay.com/admin/requests?thread=SR-1", ...o });
  const withSr = (list: SrListJson | null): StateJson => ({ ...state(), siteRequests: list });

  test("sit at the top of the SpokPay section, above its people", () => {
    const rows = sideRows(withSr({ waits: true, notices: [], rows: [sr(), sr({ ref: "SR-2", subject: "", side: null, waiting: false })] }), ui());
    const kinds = rows.map((r) => `${r.kind}:${r.name}`);
    const at = kinds.indexOf("section:SPOKPAY");
    expect(kinds.slice(at, at + 6)).toEqual(["section:SPOKPAY", "sr-head:Site requests", "sr:Banner", "sr:SR-2", "sr-gap:", "store:Clients"]);
    const head = rows.find((r) => r.kind === "sr-head")!;
    expect([head.count, head.tone, head.expanded]).toEqual([2, "needs", true]);
    const [a, b] = rows.filter((r) => r.kind === "sr");
    expect([a!.status, a!.tone, a!.time, a!.initials, a!.tip]).toEqual(["Store waiting", "warning", "SR-1", "LN", "No messages yet"]);
    expect([b!.status, b!.tone]).toEqual(["Nothing new", ""]);
  });

  test("notices, the empty line, folding, the current row; none without SpokPay", () => {
    const empty = sideRows(withSr({ waits: false, notices: [{ title: "SpokPay is not connected", text: "…" }], rows: [] }), ui());
    expect(empty.filter((r) => r.kind.startsWith("sr")).map((r) => r.kind)).toEqual(["sr-head", "sr-notice", "sr-empty", "sr-gap"]);
    expect(empty.find((r) => r.kind === "sr-head")!.tone).toBe("");
    const folded = sideRows(withSr({ waits: true, notices: [], rows: [sr()] }), ui({ closed: new Set(["sr"]) }));
    expect(folded.filter((r) => r.kind.startsWith("sr")).map((r) => r.kind)).toEqual(["sr-head", "sr-gap"]);
    expect(sideRows(withSr({ waits: false, notices: [], rows: [sr()] }), ui({ srOpen: "SR-1" })).find((r) => r.kind === "sr")!.active).toBe(true);
    expect(sideRows(withSr(null), ui()).some((r) => r.kind.startsWith("sr"))).toBe(false);
  });
});

describe("a site request's timeline with its AI turns", () => {
  const T = Date.UTC(2026, 10, 26, 12);
  const items = [
    { kind: "event" as const, id: "e0", text: "Sent to SpokPay · 14 h ago", at: T - 50_000 },
    { kind: "msg" as const, id: "m1", mine: false, side: "store", author: "Luma", head: "Luma · 1 h ago", text: "oi", files: [], joinsPrev: false, joinsNext: false, at: T - 30_000 },
    { kind: "event" as const, id: "e1", text: "Work started · 36 min ago", at: T - 10_000 },
  ];
  const ai = [
    { id: "c:h1", role: "user" as const, text: "what should I say?", at: new Date(T - 20_000).toISOString() },
    { id: "c:h2", role: "assistant" as const, text: "Say hi\n\n```reply\nOi!\n```", at: new Date(T - 19_000).toISOString(), parts: [{ type: "text" as const, text: "Say hi" }, { type: "draft" as const, text: "Oi!" }] },
    { id: "c:h3", role: "user" as const, text: "and now?", at: new Date(T - 5_000).toISOString() },
    { id: "c:h-wait", role: "assistant" as const, text: "", at: new Date(T - 5_000).toISOString(), streaming: true },
  ];

  test("puts each note and answer where it was sent, as person chats draw them", () => {
    const lines = srTimeline(items, ai, new Map());
    expect(lines.map((l) => (l.kind === "sr" ? l.item.id : `${l.row.kind}:${l.row.id}`))).toEqual(["e0", "m1", "out:aic:h1", "ai:aic:h2", "e1", "out:aic:h3", "ai:aic:h-wait"]);
    const answer = lines[3]!;
    expect(answer.kind === "ai" && answer.row).toMatchObject({ draft: "Oi!", toAi: false, streaming: false });
    const note = lines[2]!;
    expect(note.kind === "ai" && note.row).toMatchObject({ mine: true, toAi: true, text: "what should I say?" });
    // the newest answer stays open, an older one folds (the user's own toggle wins)
    expect(answer.kind === "ai" && answer.row.folded).toBe(true);
    const open = srTimeline(items, ai, new Map([["aic:h2", false]]))[3]!;
    expect(open.kind === "ai" && open.row.folded).toBe(false);
  });

  test("is the request alone when no note was sent from it", () => {
    expect(srTimeline(items, [], new Map()).map((l) => l.kind)).toEqual(["sr", "sr", "sr"]);
  });
});

test("a video's tile: its ratio (16:9 when unknown), its poster route and its length", () => {
  const one = imageTiles([{ url: "/f?v", width: null, height: null, video: true, poster: "/p?v", duration: 17, size: 3_000_000 }]);
  expect([one.w, one.h]).toEqual([280, 158]);
  expect(one.tiles[0]).toMatchObject({ video: true, poster: "/p?v", dur: "0:17", size: 3_000_000 });
  const tall = imageTiles([{ url: "/f?v", width: 720, height: 1280, video: true, poster: "/p?v", duration: 65 }]);
  expect(tall.h).toBe(320);
  expect(tall.tiles[0]!.dur).toBe("1:05");
  const pic = imageTiles([{ url: "/f?i", width: 100, height: 100 }]);
  expect(pic.tiles[0]!.video).toBeUndefined();
});
