import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Collector, collectorRoute, type CollectorDeps } from "../engine.ts";
import { BIG_DOG_FOLLOWERS, isBigDog, routeBigDog, routeBigDogs, routeBigDogTo, unrouteForeignBigDogs } from "../lib/bigdogs.ts";
import { exportRecord, exportText, listOf, type CreatorRecord } from "../lib/types.ts";
import { fakePersons } from "../persons-bridge.ts";
import type { RowView } from "../view.ts";

const T0 = "2026-12-01T12:00:00.000Z";
const rec = (o: Partial<CreatorRecord> & { platform: string; platform_id: string }): CreatorRecord => ({
  name: o.platform_id,
  handle: null,
  profile_url: null,
  avatar_url: null,
  subscriber_count: 1000,
  video_count: 1,
  view_count: null,
  description: null,
  links: [],
  // Brazilian unless a test says otherwise (Big Dogs takes only pt-BR creators: lib/brazil.ts)
  country: "Brazil",
  discovered_via: "q",
  captured_at: T0,
  ...o,
});

function deps(over: Partial<CollectorDeps> = {}): CollectorDeps {
  return { offline: false, changed: () => {}, log: () => {}, persons: fakePersons(), sleep: async () => {}, fetch: async () => new Response("", { status: 404 }), ...over };
}

const caller = (c: Collector) => async (method: string, path: string, body: unknown = null) =>
  (await collectorRoute(c, { method, path: ["v1", "collector", ...path.split("/").filter(Boolean)], query: [], body, token: "", device: "", global: false } as never))! as { status: number; body: unknown };

type V = { counts: Record<string, number>; creators: RowView[] };

const sentTo = { at: T0, via: "gmail" as const, to: "x@y.com", person: null };

/** A state.json with leads in every list, some past 900k. */
function oldState(dir: string): void {
  const creators = [
    rec({ platform: "youtube", platform_id: "small", subscriber_count: 899_999 }),
    rec({ platform: "youtube", platform_id: "edge", subscriber_count: BIG_DOG_FOLLOWERS }),
    rec({ platform: "youtube", platform_id: "hidden", subscriber_count: null }),
    rec({ platform: "youtube", platform_id: "avail", subscriber_count: 900_001 }),
    rec({ platform: "tiktok", platform_id: "appr", subscriber_count: 2_000_000, approved: { at: T0, to: "list", person: null } }),
    rec({ platform: "instagram", platform_id: "noc", subscriber_count: 1_500_000, nocontact: T0 }),
    rec({ platform: "youtube", platform_id: "restr", subscriber_count: 5_000_000, restricted: true }),
    rec({ platform: "youtube", platform_id: "sent", subscriber_count: 3_000_000, contacted: sentTo }),
    rec({ platform: "youtube", platform_id: "sentrestr", subscriber_count: 3_000_000, contacted: sentTo, restricted: true }),
  ];
  writeFileSync(join(dir, "state.json"), JSON.stringify({ creators }));
}

const byId = (c: Collector, id: string) => c.data.creators.find((x) => x.platform_id === id)!;

describe("Big Dogs", () => {
  it("the line: more than 900,000 followers (900,000 itself and a hidden count aren't)", () => {
    expect([isBigDog({ subscriber_count: 900_001 }), isBigDog({ subscriber_count: 900_000 }), isBigDog({ subscriber_count: 899_999 }), isBigDog({ subscriber_count: null })]).toEqual([true, false, false, false]);
    const c = rec({ platform: "youtube", platform_id: "a", subscriber_count: 1_000_000, approved: { at: T0, to: "list", person: null } });
    expect(routeBigDog(c, T0)).toBe(true);
    expect([listOf(c), c.bigdogs, c.bigdogs_routed, c.approved]).toEqual(["bigdogs", T0, T0, undefined]);
    // once only
    expect(routeBigDog(c, T0)).toBe(false);
  });

  it("on start: every list's big leads move there, counted by where they were; Sent ones stay Sent; the rest stays", async () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-bigdogs-"));
    oldState(dir);
    const c = new Collector(dir, deps());
    expect(Object.fromEntries(c.data.creators.map((x) => [x.platform_id, listOf(x)]))).toEqual({
      small: "available",
      edge: "available",
      hidden: "available",
      avail: "bigdogs",
      appr: "bigdogs",
      noc: "bigdogs",
      restr: "bigdogs",
      sent: "sent",
      sentrestr: "restricted",
    });
    // out of the others for good: one list at a time
    expect([byId(c, "appr").approved, byId(c, "noc").nocontact, byId(c, "restr").restricted]).toEqual([undefined, undefined, undefined]);
    // Sent leads aren't marked as routed (one that's unmarked later is routed on the next start)
    expect([byId(c, "sent").bigdogs, byId(c, "sent").bigdogs_routed, byId(c, "sentrestr").bigdogs_routed]).toEqual([undefined, undefined, undefined]);
    expect(c.data.log.at(-1)?.text).toContain("4 Brazilian leads");
    // the view: its own count and rows, newest moved first comes from bigdogsAt
    const v = (await caller(c)("GET", ""))!.body as V;
    expect(v.counts).toEqual({ available: 3, approved: 0, restricted: 1, sent: 1, nocontact: 0, bigdogs: 4 });
    const row = v.creators.find((x) => x.id === "youtube:avail")!;
    expect([row.bigdogs, row.bigdogsAt > "2026", row.approved, row.nocontact, row.restricted]).toEqual([true, true, false, false, false]);
    // not in Available's export; the fields are Hub's own
    expect(exportText(c.data).split("\n").map((l) => JSON.parse(l).platform_id)).toEqual(["small", "edge", "hidden"]);
    expect(exportRecord(byId(c, "avail"))).not.toHaveProperty("bigdogs");
    expect(exportRecord(byId(c, "avail"))).not.toHaveProperty("bigdogs_routed");
    // saved, and a second start moves nothing more
    await c.flush();
    const again = new Collector(dir, deps());
    expect(again.data.creators.filter((x) => listOf(x) === "bigdogs").map((x) => x.platform_id).toSorted()).toEqual(["appr", "avail", "noc", "restr"]);
  });

  it("moved out by hand (Approve, Reject, No Contact, To Available) stays out after a restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-bigdogs-"));
    oldState(dir);
    const c = new Collector(dir, deps());
    const call = caller(c);
    expect((await call("POST", "bigdogs", { id: "nope", bigdogs: false }))!.status).toBe(404);
    let v = (await call("POST", "bigdogs", { id: "youtube:avail", bigdogs: false }))!.body as V;
    expect([v.counts.bigdogs, v.counts.available]).toEqual([3, 4]);
    v = (await call("POST", "approve", { id: "tiktok:appr", approved: true, to: "list" }))!.body as V;
    expect([v.counts.bigdogs, v.counts.approved]).toEqual([2, 1]);
    v = (await call("POST", "restrict", { id: "youtube:restr", restricted: true }))!.body as V;
    expect([v.counts.bigdogs, v.counts.restricted]).toEqual([1, 2]);
    v = (await call("POST", "nocontact", { id: "instagram:noc", nocontact: true }))!.body as V;
    expect([v.counts.bigdogs, v.counts.nocontact]).toEqual([0, 1]);
    await c.flush();
    const again = new Collector(dir, deps());
    expect(["avail", "appr", "restr", "noc"].map((id) => listOf(byId(again, id)))).toEqual(["available", "approved", "restricted", "nocontact"]);
    // and back into Big Dogs by hand: out of the others again
    v = (await caller(again)("POST", "bigdogs", { id: "tiktok:appr", bigdogs: true }))!.body as V;
    expect([v.counts.bigdogs, v.counts.approved, byId(again, "appr").approved]).toEqual([1, 0, undefined]);
  });

  it("a lead never in Big Dogs that is moved out by hand isn't routed later; a lead that grew past the line is", async () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-bigdogs-"));
    writeFileSync(join(dir, "state.json"), JSON.stringify({ creators: [rec({ platform: "youtube", platform_id: "grew", subscriber_count: 800_000 })] }));
    const c = new Collector(dir, deps());
    expect(listOf(byId(c, "grew"))).toBe("available");
    byId(c, "grew").subscriber_count = 950_000;
    await caller(c)("POST", "note", { id: "youtube:grew", note: "x" });
    await c.flush();
    expect(listOf(byId(new Collector(dir, deps()), "grew"))).toBe("bigdogs");
  });

  it("new leads past the line land in Big Dogs, not Available; never collected again", () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-bigdogs-"));
    const c = new Collector(dir, deps());
    expect(c.add(rec({ platform: "youtube", platform_id: "big", handle: "@big", subscriber_count: 1_200_000 }))).toBeNull();
    expect(c.add(rec({ platform: "youtube", platform_id: "mid", subscriber_count: 900_000 }))).toBeNull();
    expect([listOf(byId(c, "big")), listOf(byId(c, "mid"))]).toEqual(["bigdogs", "available"]);
    expect(c.isKnown(["youtube:big"])).toBe(true);
    expect(c.add(rec({ platform: "youtube", platform_id: "big", subscriber_count: 1_200_000 }))).not.toBeNull();
    expect(c.data.creators.length).toBe(2);
  });

  it("routeBigDogs counts by the list each left", () => {
    const list = [rec({ platform: "youtube", platform_id: "a", subscriber_count: 1e6 }), rec({ platform: "youtube", platform_id: "b", subscriber_count: 1e6, nocontact: T0 }), rec({ platform: "youtube", platform_id: "c", subscriber_count: 1e6, contacted: sentTo })];
    expect(routeBigDogs(list, listOf, T0)).toEqual({ bigdogs: { available: 1, nocontact: 1 }, restricted: {} });
  });

  it("only Brazilian (pt-BR) creators: a big foreign lead goes to Restricted, one whose language can't be told stays", () => {
    const en = { country: "United States", description: "Subscribe for Roblox videos every single day!" };
    const foreign = rec({ platform: "youtube", platform_id: "us", subscriber_count: 2e6, approved: { at: T0, to: "list", person: null }, ...en });
    expect(routeBigDogTo(foreign, T0)).toBe("restricted");
    expect([listOf(foreign), foreign.bigdogs, foreign.bigdogs_routed, foreign.approved]).toEqual(["restricted", undefined, T0, undefined]);
    // once: Unrestrict by hand sticks
    delete foreign.restricted;
    expect(routeBigDogTo(foreign, T0)).toBeNull();
    const unk = rec({ platform: "tiktok", platform_id: "unk", subscriber_count: 2e6, country: null, description: "x@y.gg" });
    expect([routeBigDogTo(unk, T0), listOf(unk), unk.bigdogs_routed]).toEqual([null, "available", undefined]);
    // its language known later (Update read its country): the next pass routes it
    unk.country = "BR";
    expect([routeBigDog(unk, T0), listOf(unk)]).toEqual([true, "bigdogs"]);
    const list = [rec({ platform: "youtube", platform_id: "a", subscriber_count: 1e6 }), rec({ platform: "youtube", platform_id: "b", subscriber_count: 1e6, ...en }), rec({ platform: "youtube", platform_id: "c", subscriber_count: 1e6, nocontact: T0, ...en })];
    expect(routeBigDogs(list, listOf, T0)).toEqual({ bigdogs: { available: 1 }, restricted: { available: 1, nocontact: 1 } });
  });

  it("new foreign leads past the line land in Restricted; unknown ones in Available", () => {
    const c = new Collector(mkdtempSync(join(tmpdir(), "collector-bigdogs-")), deps());
    expect(c.add(rec({ platform: "youtube", platform_id: "us", subscriber_count: 1_200_000, country: "United Kingdom" }))).toBeNull();
    expect(c.add(rec({ platform: "instagram", platform_id: "unk", subscriber_count: 1_200_000, country: null }))).toBeNull();
    expect([listOf(byId(c, "us")), listOf(byId(c, "unk"))]).toEqual(["restricted", "available"]);
  });

  it("on start, the rule's foreign Big Dogs leave for Restricted, logged once by name; hand-placed and unknown ones stay", async () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-bigdogs-"));
    const was = (o: Partial<CreatorRecord> & { platform_id: string }) => rec({ platform: "youtube", subscriber_count: 2e6, bigdogs: T0, bigdogs_routed: T0, ...o });
    const creators = [
      was({ platform_id: "br" }),
      was({ platform_id: "us", name: "Jayingee", country: "United States", description: "Hey I'm Jake! Just a guy who's a YouTuber for fun." }),
      was({ platform_id: "floriz", name: "Floriz", country: null, description: "Join my discord for inquiries! Roblox: YepImFloriz My content are scenarios" }),
      was({ platform_id: "unk", country: null }),
      // put there by hand: later than the rule's routing, or marked
      was({ platform_id: "hand", country: "United States", bigdogs: "2026-12-05T00:00:00.000Z", bigdogs_routed: "2026-12-01T00:00:00.000Z" }),
      was({ platform_id: "hand2", country: "United States", bigdogs_hand: true }),
      was({ platform_id: "under", country: "United States", subscriber_count: 500_000 }),
    ];
    writeFileSync(join(dir, "state.json"), JSON.stringify({ creators }));
    const c = new Collector(dir, deps());
    expect(Object.fromEntries(c.data.creators.map((x) => [x.platform_id, listOf(x)]))).toEqual({ br: "bigdogs", us: "restricted", floriz: "restricted", unk: "bigdogs", hand: "bigdogs", hand2: "bigdogs", under: "bigdogs" });
    expect(c.data.log.at(-1)?.text).toBe("BIG DOGS: 2 foreign leads moved from Big Dogs to Restricted (not pt-BR): Jayingee, Floriz.");
    expect(exportRecord(byId(c, "hand2"))).not.toHaveProperty("bigdogs_hand");
    // To Available by hand sticks across a restart; nothing more moves
    await caller(c)("POST", "restrict", { id: "youtube:us", restricted: false });
    await c.flush();
    const n = c.data.log.length;
    const again = new Collector(dir, deps());
    expect([listOf(byId(again, "us")), again.data.log.length]).toEqual(["available", n]);
    expect(unrouteForeignBigDogs(again.data.creators, listOf)).toEqual([]);
  });

  it("put in Big Dogs by hand: marked, so the rule never moves it out", async () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-bigdogs-"));
    writeFileSync(join(dir, "state.json"), JSON.stringify({ creators: [rec({ platform: "youtube", platform_id: "x", subscriber_count: 2e6, country: "Germany", bigdogs_routed: T0, restricted: true })] }));
    const c = new Collector(dir, deps());
    await caller(c)("POST", "bigdogs", { id: "youtube:x", bigdogs: true });
    expect(byId(c, "x").bigdogs_hand).toBe(true);
    await c.flush();
    expect(listOf(byId(new Collector(dir, deps()), "x"))).toBe("bigdogs");
    await caller(c)("POST", "bigdogs", { id: "youtube:x", bigdogs: false });
    expect(byId(c, "x").bigdogs_hand).toBeUndefined();
  });
});
