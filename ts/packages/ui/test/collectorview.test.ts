import { describe, expect, it } from "bun:test";
import { viewAnswer, bioLine, changedFields, contactLine, holdOrder, updateMark, updatingAny, withUpdates, destRows, formOf, historyItems, leadsOf, runHead, runLines, pickedRunning, activeRuns, nextLead, stepLead, leadAfterSend, reviewSettled, REVIEW_SETTLE_MS, markToLine, MARK_COLOR, platformCounts, sortRows, sortShort, podium, reachState, runLine, underReview, triageCard, REVIEW_MOVES, type CollectorView, type Compose, type Row } from "../src/tabs/collector/ui.ts";
import type { DetailView } from "../../../tabs/collector/view.ts";
import { GAP_CHOICES, defaultSettings } from "../../../tabs/collector/lib/types.ts";

const row = (id: string, over: Partial<Row> = {}): Row => ({ id, name: id, handle: `@${id}`, platform: "YouTube", url: `https://y/@${id}`, short: `y/@${id}`, avatarPath: null, email: "", emailSource: "", videos: [], restricted: false, ...over });

const view = (over: Partial<CollectorView> = {}): CollectorView => ({
  rev: 1,
  settings: defaultSettings(),
  sources: [
    { value: "instagram", label: "Instagram", available: false, why: "Instagram's search only answers a signed-in account.", note: "" },
    { value: "tiktok", label: "TikTok", available: true, why: "", note: "Hashtag videos" },
    { value: "youtube", label: "YouTube", available: true, why: "", note: "Search" },
  ],
  sessions: [{ platform: "instagram", label: "Instagram", connected: false, account: null, savedAt: 0, help: "paste" }],
  canSend: false,
  gaps: GAP_CHOICES,
  run: null,
  counts: { available: 0, restricted: 0 },
  creators: [],
  ...over,
});

const run = (over: Partial<NonNullable<CollectorView["run"]>> = {}): NonNullable<CollectorView["run"]> => ({ running: false, label: "YouTube", platform: "youtube", query: "dress to impress", found: 2, target: 5, known: 0, line: "", status: "Done: 2 new leads", ids: [], elapsed: 3, ...over });

const hist = (): NonNullable<CollectorView["history"]> => [
  {
    key: "2026-11-27",
    label: "Today",
    runs: [
      { id: "run-2", time: "09:52", query: "anime", platform: "YouTube", platformKey: "youtube", line: "3 new leads · 7 already collected", note: "", tone: "done", running: false, ids: ["c", "gone", "a", "b"], found: 4 },
      { id: "run-1", time: "08:26", query: "dti", platform: "Instagram", platformKey: "instagram", line: "No new leads", note: "Stopped on an error: HTTP 429", tone: "failed", running: false, ids: [], found: 0 },
    ],
  },
  { key: "2026-11-26", label: "Yesterday", runs: [{ id: "run-0", time: "10:16", query: "old", platform: "TikTok", platformKey: "tiktok", line: "1 new lead", note: "", tone: "done", running: false, ids: ["gone"], found: 1 }] },
];

describe("Big Dogs page", () => {
  it("only its leads, in the Sort's order; out of Available and a run's leads; its own update", () => {
    const v = view({ creators: [row("a", { bigdogs: true, bigdogsAt: "2026-12-01", platformKey: "youtube", subs: 2_000_000 }), row("b", { subs: 9 }), row("c", { bigdogs: true, bigdogsAt: "2026-12-05", platformKey: "youtube", subs: 1_000_000 })], run: { running: false, label: "", platform: "youtube", query: "q", found: 3, target: 0, known: 0, line: "", status: "", ids: ["a", "b", "c"], elapsed: 0 } as never });
    expect(leadsOf(v, "bigdogs", "").rows.map((r) => r.id)).toEqual(["a", "c"]);
    v.settings.sort = "newest";
    expect(leadsOf(v, "bigdogs", "").rows.map((r) => r.id)).toEqual(["c", "a"]);
    v.settings.sort = "followers-desc";
    expect(leadsOf(v, "available", "").rows.map((r) => r.id)).toEqual(["b"]);
    expect(leadsOf(v, "collector", "").rows.map((r) => r.id)).toEqual(["b"]);
    expect(platformCounts(v, "bigdogs").youtube).toBe(2);
    // under review: the triage card with the review bar (Reject / Skip / Approve)
    expect([underReview({}, "bigdogs"), triageCard({}, "bigdogs")]).toEqual([true, true]);
    expect(leadsOf(view({ creators: [] }), "bigdogs", "")).toMatchObject({ rows: [], emptyTitle: "No big creators yet" });
  });
});

describe("collector updates in the window", () => {
  const upd = (over = {}) => ({ running: true, progress: 0.5, line: "Updating 1 of 2", detail: "YouTube 1/2", again: "", leads: { a: "updated", b: "queued" } as Record<string, string>, ...over });

  it("puts the updated leads' cards in their places; none moves until the update ends", () => {
    const held = new Map<string, number | null>();
    const v = view({ creators: [row("a", { subs: 5 }), row("b", { subs: 9 }), row("c", { subs: null })], updates: { available: upd() }, seq: 1 });
    const ids = (x: CollectorView): string[] => leadsOf(x, "available", "").rows.map((r) => r.id);
    expect(ids(v)).toEqual(["b", "a", "c"]);
    const next = withUpdates(v, { seq: 7, updates: { available: upd() }, rows: [row("a", { subs: 100, name: "New A" }), row("c", { subs: 50 }), row("gone", { subs: 1 })] }, held);
    expect([next.seq, next.creators.map((r) => [r.id, r.name, r.subs])]).toEqual([7, [["a", "New A", 100], ["b", "b", 9], ["c", "c", 50]]]);
    expect(ids(next)).toEqual(["b", "a", "c"]);
    // a whole view in the middle of it (an approval) keeps the order too
    const whole = view({ creators: [row("a", { subs: 100 }), row("b", { subs: 9 }), row("c", { subs: 50 })], updates: { sent: upd() } });
    holdOrder(whole, held);
    expect([updatingAny(whole), ids(whole)]).toEqual([true, ["b", "a", "c"]]);
    const ended = withUpdates(whole, { seq: 8, updates: { sent: upd({ running: false }) }, rows: [] }, held);
    expect([updatingAny(ended), ids(ended), held.size]).toEqual([false, ["a", "c", "b"], 0]);
  });

  it("marks a card only with its own page's update, with why it failed", () => {
    const v = view({ updates: { approved: upd({ leads: { a: "failed: Not found", b: "updating" } }) } });
    expect(updateMark(v, "approved", "a")).toEqual({ update: "failed", update_why: "Not found" });
    expect(updateMark(v, "approved", "b")).toEqual({ update: "updating", update_why: "" });
    expect([updateMark(v, "available", "a").update, updateMark(v, "approved", "z").update, updateMark(view(), "sent", "a").update]).toEqual(["", "", ""]);
  });

  it("Edit saves only what was changed", () => {
    const was = { name: "A", handle: "@a", description: "bio", links: "" };
    expect(changedFields(was, { ...was })).toEqual({});
    expect(changedFields(was, { ...was, description: "" })).toEqual({ description: "" });
  });
});

describe("collector history", () => {
  it("lays History out as the timeline: each day's head, its runs, no line under a day's last dot", () => {
    const items = historyItems(hist());
    expect(items.map((x) => [x.kind, x.kind === "day" ? x.label : x.query, x.first, x.last])).toEqual([
      ["day", "Today", true, false],
      ["run", "anime", false, false],
      ["run", "dti", false, true],
      ["day", "Yesterday", false, false],
      ["run", "old", false, true],
    ]);
    expect(items[2]).toMatchObject({ platform_key: "instagram", tone: "failed", note: "Stopped on an error: HTTP 429" });
    expect(historyItems([])).toEqual([]);
  });
  it("an opened run shows the leads it found in the order found, whatever list they're in now; its head says how it went", () => {
    const v = view({ history: hist(), creators: [row("a"), row("b", { restricted: true }), row("c", { approved: true })] });
    expect(leadsOf(v, "history", "", "run-2").rows.map((r) => r.id)).toEqual(["c", "a", "b"]);
    // The filter box belongs to the lists, not to a run.
    expect(leadsOf(v, "history", "zzz", "run-2").rows.length).toBe(3);
    expect(leadsOf(v, "history", "", "run-1")).toMatchObject({ rows: [], emptyTitle: "Nothing new this time" });
    expect(leadsOf(v, "history", "", "run-0")).toMatchObject({ rows: [], emptyTitle: "Its leads are gone" });
    expect(leadsOf(v, "history", "", "")).toMatchObject({ rows: [], emptyTitle: "" });
    expect(runHead(v, "run-2")).toEqual({ query: "anime", platformKey: "youtube", sub: "YouTube · Today 09:52 · 3 new leads · 7 already collected", note: "", tone: "done" });
    expect(runHead(v, "run-1")!.note).toBe("Stopped on an error: HTTP 429");
    expect(runHead(v, "nope")).toBeNull();
  });
});

describe("collector window", () => {
  it("names why a source can't run, and asks for Instagram's session", () => {
    expect(formOf(view()).unavailable).toBe("");
    const v = view();
    v.settings.platform = "instagram";
    expect(formOf(v)).toMatchObject({ unavailable: "Instagram's search only answers a signed-in account.", session: true });
  });
  it("says the run in one line", () => {
    expect(runLine(view())).toBe("");
    expect(runLine(view({ run: run({ running: true, found: 1, line: "Checking @ana…" }) }))).toBe("1 of 5 · Checking @ana…");
    expect(runLine(view({ run: run({ running: true, target: 0, found: 3 }) }))).toBe("3 found · Searching…");
    expect(runLine(view({ run: run() }))).toBe("Done: 2 new leads");
  });
  it("runs on several platforms at once: a line each, Stop for the picked one's, their leads together", () => {
    const yt = run({ running: true, platform: "youtube", label: "YouTube", query: "blox", found: 1, target: 20, line: "Checking @a…", ids: ["a"] });
    const tt = run({ running: true, platform: "tiktok", label: "TikTok", query: "dti", found: 2, target: 0, line: "", ids: ["b", "c"] });
    const creators = [row("c", { platform: "TikTok" }), row("b", { platform: "TikTok" }), row("a")];
    const v = view({ creators, run: tt, active: [yt, tt] });
    expect(runLines(v)).toEqual(["YouTube · “blox” · 1 of 20 · Checking @a…", "TikTok · “dti” · 2 found · Searching…"]);
    expect(leadsOf(v, "collector", "")).toMatchObject({ head: "FOUND FOR “BLOX” · “DTI”" });
    expect(leadsOf(v, "collector", "").rows.map((r) => r.id).sort()).toEqual(["a", "b", "c"]);
    v.settings.platform = "youtube";
    expect(pickedRunning(v)).toBe(true);
    v.settings.platform = "instagram";
    expect(pickedRunning(v)).toBe(false);
    // none going: the last one's outcome, as before; an older engine (no `active`): its one run
    expect(runLines(view({ run: run(), active: [] }))).toEqual(["Done: 2 new leads"]);
    expect(activeRuns(view({ run: yt }))).toEqual([yt]);
    expect(runLines(view())).toEqual([]);
  });
  it("Collector shows the run's leads, newest first; Available and Restricted split the rest, one filter for both", () => {
    const creators = [row("c", { restricted: true, email: "c@x.com" }), row("b", { platform: "TikTok" }), row("a", { email: "hello@ana.com" })];
    const v = view({ creators, run: run({ ids: ["a", "b", "c"] }) });
    expect(leadsOf(v, "collector", "").rows.map((r) => r.id)).toEqual(["b", "a"]);
    // the filter box finds a partner's name too
    const withPartner = { ...v, creators: v.creators.map((c) => (c.id === "a" ? { ...c, partners: ["Sol Store", "XBuux"] } : c)) };
    expect(leadsOf(withPartner, "available", "xbuux").rows.map((r) => r.id)).toEqual(["a"]);
    expect(leadsOf(v, "available", "xbuux").rows).toEqual([]);
    expect(leadsOf(v, "collector", "").head).toBe("FOUND FOR “DRESS TO IMPRESS”");
    expect(leadsOf(v, "available", "").rows.map((r) => r.id)).toEqual(["b", "a"]);
    expect(leadsOf(v, "available", "tiktok").rows.map((r) => r.id)).toEqual(["b"]);
    expect(leadsOf(v, "available", "ANA.COM").rows.map((r) => r.id)).toEqual(["a"]);
    expect(leadsOf(v, "available", "zzz")).toMatchObject({ rows: [], emptyTitle: "No match" });
    expect(leadsOf(v, "restricted", "").rows.map((r) => r.id)).toEqual(["c"]);
    expect(leadsOf(view(), "restricted", "").emptyTitle).toBe("Nobody restricted");
    expect(leadsOf(view(), "collector", "").emptyTitle).toBe("No search yet");
    expect(leadsOf(view({ run: run({ running: true }) }), "collector", "").emptyTitle).toBe("");
  });
  it("Approved leads leave Available and the run's list for their own view; the filter works there too", () => {
    const creators = [row("c", { approved: true, email: "c@x.com" }), row("b", { restricted: true }), row("a")];
    const v = view({ creators, run: run({ ids: ["a", "b", "c"] }) });
    expect(leadsOf(v, "available", "").rows.map((r) => r.id)).toEqual(["a"]);
    expect(leadsOf(v, "collector", "").rows.map((r) => r.id)).toEqual(["a"]);
    expect(leadsOf(v, "approved", "").rows.map((r) => r.id)).toEqual(["c"]);
    expect(leadsOf(v, "approved", "x.com").rows.map((r) => r.id)).toEqual(["c"]);
    expect(leadsOf(v, "restricted", "").rows.map((r) => r.id)).toEqual(["b"]);
    expect(leadsOf(view(), "approved", "").emptyTitle).toBe("Nobody approved");
  });
});

describe("collector lists' Sort and platforms", () => {
  const rows = [
    row("new", { platformKey: "tiktok", subs: null }),
    row("big", { name: "Zé", platformKey: "youtube", subs: 900 }),
    row("small", { name: "Ana", platformKey: "instagram", subs: 10 }),
    row("mid", { name: "Bia", platformKey: "youtube", subs: 300 }),
  ];
  it("sorts by followers, high → low (the default) or low → high; unknown last both ways", () => {
    const ids = (m: string) => sortRows(rows, m).map((r) => r.id);
    expect(ids("followers-desc")).toEqual(["big", "mid", "small", "new"]);
    expect(ids("followers-asc")).toEqual(["small", "mid", "big", "new"]);
    expect(ids("bogus")).toEqual(ids("followers-desc"));
    expect(sortShort("Followers (high → low)")).toBe("Followers ↓");
    expect(sortShort("Followers (low → high)")).toBe("Followers ↑");
  });
  it("a list shows only the platforms picked, in the Sort's order (the review bar's order too); counts per platform", () => {
    const v = view({ creators: [...rows, row("gone", { restricted: true, platformKey: "youtube", subs: 5000 })] });
    expect(leadsOf(v, "available", "").rows.map((r) => r.id)).toEqual(["big", "mid", "small", "new"]);
    v.settings.platforms = ["youtube", "tiktok"];
    expect(leadsOf(v, "available", "").rows.map((r) => r.id)).toEqual(["big", "mid", "new"]);
    v.settings.sort = "followers-asc";
    expect(leadsOf(v, "available", "").rows.map((r) => r.id)).toEqual(["mid", "big", "new"]);
    v.settings.platforms = ["instagram"];
    expect(leadsOf(v, "available", "zzz")).toMatchObject({ rows: [], emptyDesc: "Nobody matches “zzz” on Instagram." });
    expect(leadsOf(view({ creators: [row("a", { platformKey: "youtube" })], settings: { ...defaultSettings(), platforms: ["tiktok"] } }), "available", "").emptyDesc).toBe("Nobody here on TikTok.");
    expect(platformCounts(v, "available")).toEqual({ youtube: 2, tiktok: 1, instagram: 1 });
    expect(platformCounts(v, "restricted")).toEqual({ youtube: 1, tiktok: 0, instagram: 0 });
  });
  // Every list goes by the same Sort, platforms and filter (Big Dogs, Sent, No Contact, Approved, Restricted too: they
  // used to keep their own date order whatever Sort said, "Followers ↑" over 1M, 1.7M, 4M, 2.6M…).
  const lists: { page: "bigdogs" | "sent" | "restricted" | "nocontact" | "approved"; on: (at: string) => Partial<Row> }[] = [
    { page: "bigdogs", on: (at) => ({ bigdogs: true, bigdogsAt: at }) },
    { page: "sent", on: (at) => ({ sent: true, sentAt: at }) },
    { page: "restricted", on: () => ({ restricted: true }) },
    { page: "nocontact", on: (at) => ({ nocontact: true, nocontactAt: at }) },
    { page: "approved", on: () => ({ approved: true }) },
  ];
  for (const { page, on } of lists) {
    it(`${page}: Sort (both ways, followers and dates), platforms and the filter`, () => {
      // the view's order: newest collected first; listAt is when each came into the list
      const v = view({
        creators: [
          row("m1", { ...on("2026-12-03"), listAt: "2026-12-03", name: "Mia", platformKey: "youtube", subs: 1_000_000, email: "mia@x.com" }),
          row("m17", { ...on("2026-12-01"), listAt: "2026-12-01", name: "Leo", platformKey: "tiktok", subs: 1_700_000 }),
          row("m4", { ...on("2026-12-05"), listAt: "2026-12-05", name: "Ana", platformKey: "youtube", subs: 4_000_000 }),
          row("m26", { ...on("2026-12-02"), listAt: "2026-12-02", name: "Bia", platformKey: "instagram", subs: 2_600_000 }),
          row("k982", { ...on("2026-12-04"), listAt: "2026-12-04", name: "Caio", platformKey: "youtube", subs: 982_000 }),
          row("unk", { ...on(""), listAt: "", name: "Nil", platformKey: "youtube", subs: null }),
          row("other", { name: "Mia elsewhere", platformKey: "youtube", subs: 50, ...(page === "restricted" ? {} : { restricted: true }) }),
        ],
      });
      const ids = (f = ""): string[] => leadsOf(v, page, f).rows.map((r) => r.id);
      expect(ids()).toEqual(["m4", "m26", "m17", "m1", "k982", "unk"]);
      v.settings.sort = "followers-asc";
      expect(ids()).toEqual(["k982", "m1", "m17", "m26", "m4", "unk"]);
      v.settings.sort = "newest";
      expect(ids()).toEqual(["m4", "k982", "m1", "m26", "m17", "unk"]);
      v.settings.sort = "oldest";
      expect(ids()).toEqual(["m17", "m26", "m1", "k982", "m4", "unk"]);
      v.settings.sort = "followers-asc";
      v.settings.platforms = ["youtube"];
      expect(ids()).toEqual(["k982", "m1", "m4", "unk"]);
      expect(platformCounts(v, page)).toEqual({ youtube: 4, tiktok: 1, instagram: 1 });
      expect(ids("mia")).toEqual(["m1"]);
      expect(ids("MIA@X")).toEqual(["m1"]);
      v.settings.platforms = ["tiktok", "instagram"];
      expect(ids("")).toEqual(["m17", "m26"]);
      expect(ids("mia")).toEqual([]);
      expect(leadsOf(v, page, "mia").emptyTitle).toBe("No match");
    });
  }
  it("Newest / Oldest first with an older engine (no listAt): the list's own dates", () => {
    const rs = [row("a", { sent: true, sentAt: "2026-12-01" }), row("b", { sent: true, sentAt: "2026-12-09" }), row("c", { sent: true, sentAt: "2026-12-05" })];
    expect(sortRows(rs, "newest").map((r) => r.id)).toEqual(["b", "c", "a"]);
    expect(sortRows(rs, "oldest").map((r) => r.id)).toEqual(["a", "c", "b"]);
  });
});

describe("collector review bar", () => {
  it("goes on to the next lead of the list it was opened from that is still in it; null at the end", () => {
    const q = ["a", "b", "c", "d"];
    // Skip: the lead stays; the next is the one after it.
    expect(nextLead(q, "a", q)).toBe("b");
    // Reject / Approve: the lead left the list; the next is still the one after it.
    expect(nextLead(q, "b", ["a", "c", "d"])).toBe("c");
    // One after it left meanwhile (another device): passed over.
    expect(nextLead(q, "b", ["a", "d"])).toBe("d");
    expect(nextLead(q, "d", q)).toBeNull();
    expect(nextLead(q, "c", ["a", "b", "c"])).toBeNull();
    expect(nextLead(q, "zz", q)).toBeNull();
    expect(nextLead([], "a", ["a"])).toBeNull();
  });
  it("the review bar ignores a move that comes right after the next lead shows (a double click, a late key)", () => {
    expect(reviewSettled(1000, 1000)).toBe(false);
    expect(reviewSettled(1000, 1000 + REVIEW_SETTLE_MS - 1)).toBe(false);
    expect(reviewSettled(1000, 1000 + REVIEW_SETTLE_MS)).toBe(true);
    expect(reviewSettled(0, Date.now())).toBe(true);
  });
  it("← / → step through the list as it was opened, in every list (leads that left it too); null at the ends", () => {
    const q = ["a", "b", "c"];
    expect([stepLead(q, "b", -1), stepLead(q, "b", 1)]).toEqual(["a", "c"]);
    expect([stepLead(q, "a", -1), stepLead(q, "c", 1)]).toEqual([null, null]);
    // not opened from a list: nowhere to go
    expect([stepLead([], "a", 1), stepLead(q, "zz", 1), stepLead(q, "b", 0)]).toEqual([null, null, null]);
  });
  it("a send from the detail goes on to the lead that was after it, never one further; closes at the end", () => {
    // "49 of 190": 49 was sent to and left Available for Sent; the next is 50, not 51
    const q = Array.from({ length: 190 }, (_, i) => `l${i + 1}`);
    const live = q.filter((x) => x !== "l49");
    expect(leadAfterSend(q, "l49", live)).toBe("l50");
    // in Sent the lead stays in the list: still the one after it
    expect(leadAfterSend(q, "l49", q)).toBe("l50");
    // the last one: "" (the detail closes)
    expect(leadAfterSend(q, "l190", q.slice(0, 189))).toBe("");
    // a detail not opened from a list stays on the lead
    expect(leadAfterSend([], "l1", q)).toBeNull();
  });
});

describe("collector lead detail", () => {
  it("lays the newest videos out as the CRM's podium: #2, #1 (featured), #3; missing ones leave their place", () => {
    expect(podium(["a", "b", "c"])).toEqual([{ v: "b", featured: false }, { v: "a", featured: true }, { v: "c", featured: false }]);
    expect(podium(["a"])).toEqual([{ v: null, featured: false }, { v: "a", featured: true }, { v: null, featured: false }]);
    expect(podium([])).toEqual([]);
  });
  it("Reach: Save only for a valid, changed value; no help line, only the error for a bad value", () => {
    const d = { reach: "email", reachValue: "a@b.co" } as DetailView;
    expect(reachState(d, "email", "a@b.co")).toMatchObject({ error: "", canSave: false });
    expect(reachState(d, "email", "x@y.com").canSave).toBe(true);
    expect(reachState(d, "email", "nope")).toMatchObject({ error: "That isn't an email address.", canSave: false });
    expect("help" in reachState(d, "discord", "")).toBe(false);
    expect(reachState(d, "discord", "").hint).toBe("Discord user ID (17-20 digits)");
    expect(reachState(d, "discord", "123").error).toContain("17-20 digits");
  });
  it("Send message's To menu: every channel of the Persons place, who they are there, the account or why not", () => {
    const c = {
      id: "youtube:UC1",
      name: "Ana",
      templates: [],
      template: "",
      channel: "spokpay-discord",
      kind: "discord",
      to: "123456789012345678",
      subject: "",
      text: "Oi",
      guard: null,
      channels: [
        { id: "spokpay-gmail", kind: "gmail", label: "Email", account: "igor@spokpay.com", connected: true, to: "a@b.co", why: "" },
        { id: "spokpay-whatsapp", kind: "whatsapp", label: "WhatsApp", account: null, connected: true, to: "", why: "No WhatsApp number in their bio: type one." },
        { id: "spokpay-discord", kind: "discord", label: "Discord", account: "spokpay", connected: true, to: "123456789012345678", why: "" },
        { id: "none-instagram", kind: "instagram", label: "Instagram", account: null, connected: false, to: "@ana", why: "Persons › SpokPay has no Instagram: add one there (Settings › Connections)." },
      ],
    } as Compose;
    const r = destRows(c);
    expect(r.map((x) => [x.kind, x.to, x.on, x.available])).toEqual([["gmail", "a@b.co", false, true], ["whatsapp", "", false, true], ["discord", "123456789012345678", true, true], ["instagram", "@ana", false, false]]);
    expect(r.map((x) => x.via)).toEqual(["Gmail · igor@spokpay.com", "WhatsApp · none yet: type it in To", "Discord · spokpay", "Persons › SpokPay has no Instagram: add one there (Settings › Connections)."]);
  });
});

describe("review bar", () => {
  it("shows only for leads under review: not Approved ones, nor Sent's", () => {
    expect([underReview({}, "available"), underReview({}, "collector"), underReview({}, "restricted")]).toEqual([true, true, true]);
    expect([underReview({ approved: true }, "history"), underReview({}, "approved"), underReview({}, "sent")]).toEqual([false, false, false]);
  });
  it("has Reject, Skip and Approve (no Neobux); No Contact is the header's", () => {
    expect([...REVIEW_MOVES]).toEqual(["reject", "skip", "approve", "nocontact"]);
  });
});

describe("detail bio", () => {
  it("folds line breaks and blank lines into one paragraph for the clamped lines", () => {
    const bio = "Fala galera esse é o meu canal !!\n\n\n\n02/02/2022▸ CRIEI ESSE CANAL\r\n05/02/2022▸ PRIMEIRO VÍDEO\n  \n\t05/02/2022▸  1º INSCRITO  \n";
    expect(bioLine(bio)).toBe("Fala galera esse é o meu canal !! · 02/02/2022▸ CRIEI ESSE CANAL · 05/02/2022▸ PRIMEIRO VÍDEO · 05/02/2022▸ 1º INSCRITO");
    expect(bioLine(bio)).not.toMatch(/[\r\n]/);
    expect(bioLine("")).toBe("");
    expect(bioLine("\n\n")).toBe("");
    expect(bioLine("one line")).toBe("one line");
  });
});

describe("collector card's contact line", () => {
  it("shows the best one, the next three as marks, how many more", () => {
    const c = (kind: string, href = "") => ({ kind, text: kind, value: kind, source: "bio", href, tip: `${kind} · from bio` });
    const l = contactLine([c("email"), c("whatsapp", "https://wa.me/1"), c("instagram", "x"), c("discord"), c("email"), c("email")]);
    expect(l.has_contact).toBe(true);
    expect(l.contact.kind).toBe("email");
    expect(l.contact.tip).toBe("email · from bio · click to copy");
    expect(l.more.map((x) => [x.kind, x.i])).toEqual([["whatsapp", 1], ["instagram", 2], ["discord", 3]]);
    expect(l.more[0]!.tip).toEndWith("click to open");
    expect(l.more_n).toBe(2);
    expect(contactLine([]).has_contact).toBe(false);
  });
});

describe("collector detail header", () => {
  it("has no @handle, list or contact pills, nor pager: picture, name, platform, the icon buttons and × (PC and phone)", async () => {
    const slint = await Bun.file(new URL("../slint/collector.slint", import.meta.url)).text();
    for (const gone of ["d-handle", "d-has-contact", "d-position", "d-has-prev", "d-has-next", '"Has Contact"', '"No contact info"', '"Previous lead (←)"']) expect(slint).not.toContain(gone);
    // ← and → still step through the list from the keyboard
    expect(slint).toMatch(/e\.text == Key\.LeftArrow \{\s*CollectorBus\.detail-step\(-1\);/);
    const java = await Bun.file(new URL("../../../../android/src/dev/harbor/app/CollectorCreator.java", import.meta.url)).text();
    for (const gone of ['tag("Approved"', 'tag("Has contact"', 'tag("No contact info"', '"Previous lead"', '"Next lead"', "LeadNav.position"]) expect(java).not.toContain(gone);
  });
  it("has no Neobux or No Contact in the review bar; No Contact is a header action (PC and phone)", async () => {
    const slint = await Bun.file(new URL("../slint/collector.slint", import.meta.url)).text();
    expect(slint).not.toMatch(/review\("neobux"\)/);
    expect(slint.match(/ReviewCell \{/g)?.length).toBe(3);
    expect(slint).toMatch(/tip: CollectorBus\.d-nocontact \? "To Available: [^"]*" : "No Contact: /);
    const java = await Bun.file(new URL("../../../../android/src/dev/harbor/app/CollectorCreator.java", import.meta.url)).text();
    expect(java).not.toMatch(/"neobux"/);
    expect(java).toMatch(/nocontact \? "To Available" : "No Contact"/);
  });
});

describe("triage card", () => {
  it("is a lead under review (the review bar shows) that isn't Restricted; Approved, Sent and Restricted aren't", () => {
    expect([triageCard({}, "available"), triageCard({}, "collector"), triageCard({}, "nocontact"), triageCard({}, "history")]).toEqual([true, true, true, true]);
    expect([triageCard({ approved: true }, "approved"), triageCard({ sent: true }, "sent"), triageCard({ restricted: true }, "restricted"), triageCard({}, "approved")]).toEqual([false, false, false, false]);
  });
  it("has no header buttons, only × (PC) / ← (phone); the keys still work", async () => {
    const slint = await Bun.file(new URL("../slint/collector.slint", import.meta.url)).text();
    // Open channel, No Contact / To Available and Edit are each behind !d-triage; × isn't.
    expect(slint).toMatch(/if !CollectorBus\.d-triage: VerticalLayout \{\s*alignment: center;\s*if CollectorBus\.d-url != "": Btn/);
    expect(slint).toMatch(/if !CollectorBus\.d-sent && !CollectorBus\.d-triage: VerticalLayout \{\s*alignment: center;\s*Btn \{\s*icon: CollectorBus\.d-nocontact/);
    expect(slint).toMatch(/if !CollectorBus\.d-triage: VerticalLayout \{\s*alignment: center;\s*Btn \{\s*icon: Icons\.pencil;/);
    expect(slint).toMatch(/VerticalLayout \{\s*alignment: center;\s*TouchArea \{\s*width: 28px;\s*height: 28px;\s*mouse-cursor: pointer;\s*clicked => \{\s*CollectorBus\.detail-close\(\);/);
    expect(slint).toMatch(/if e\.text == "r" \|\| e\.text == "R" \{\s*CollectorBus\.review\("reject"\);/);
    const java = await Bun.file(new URL("../../../../android/src/dev/harbor/app/CollectorCreator.java", import.meta.url)).text();
    expect(java).toMatch(/boolean triage = !approved && !sent && !restricted;\s*if \(!triage\) \{\s*LinearLayout acts = Ui\.row\(a\);/);
    expect(java).toMatch(/body\.addView\(acts, [^;]*\);\s*\}/);
  });
});

describe("Mark as sent", () => {
  it("says who it'll go down as written to, or that none is known (marked all the same); every channel has a tint", () => {
    expect(markToLine("TikTok", "tiktok", "@ayloca.dti")).toBe("To @ayloca.dti");
    expect(markToLine("TikTok", "tiktok", "")).toBe("No TikTok handle known: it's marked all the same.");
    expect(markToLine("Discord", "discord", "")).toBe("No Discord known for them: it's marked all the same.");
    expect(Object.keys(MARK_COLOR).sort()).toEqual(["discord", "gmail", "instagram", "tiktok", "whatsapp"]);
  });
});

describe("viewAnswer (delta=1)", () => {
  it("a whole view, nothing changed, only what changed; anything else as it came; a change since another view: null", () => {
    const had = view({ tag: "t1", creators: [row("a"), row("b")] });
    const whole = { ...view({ creators: [row("x")] }), tag: "t0" };
    expect(viewAnswer(had, whole)).toBe(whole);
    expect(viewAnswer(had, { same: true, tag: "t1", rev: 1 })).toBe(had);
    const d = viewAnswer(had, { ...view(), creators: undefined, tag: "t2", base: "t1", rows: [row("b", { name: "B2" })], order: ["b", "a"] }) as CollectorView;
    expect([d.tag, d.creators.map((r) => `${r.id}${r.name}`)]).toEqual(["t2", ["bB2", "aa"]]);
    const detail = { id: "a", name: "A" };
    expect(viewAnswer(had, detail)).toBe(detail);
    expect(viewAnswer(had, { same: true, tag: "t9" })).toBeNull();
    expect(viewAnswer(had, { tag: "t3", base: "t0", rows: [] })).toBeNull();
    expect(viewAnswer(null, { tag: "t3", base: "t1", rows: [] })).toBeNull();
  });
});
