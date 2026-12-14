import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Collector, collectorRoute, type CollectorDeps } from "../engine.ts";
import { SMALL_FOLLOWERS, isSmall, routeSmall, routeSmalls } from "../lib/small.ts";
import { exportRecord, listOf, type CreatorRecord } from "../lib/types.ts";
import { fakePersons } from "../persons-bridge.ts";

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
  country: null,
  discovered_via: "q",
  captured_at: T0,
  ...o,
});

function deps(over: Partial<CollectorDeps> = {}): CollectorDeps {
  return { offline: false, changed: () => {}, log: () => {}, persons: fakePersons(), sleep: async () => {}, fetch: async () => new Response("", { status: 404 }), ...over };
}

const caller = (c: Collector) => async (method: string, path: string, body: unknown = null) =>
  (await collectorRoute(c, { method, path: ["v1", "collector", ...path.split("/").filter(Boolean)], query: [], body, token: "", device: "", global: false } as never))! as { status: number; body: unknown };

const sentTo = { at: T0, via: "gmail" as const, to: "x@y.com", person: null };
const byId = (c: Collector, id: string) => c.data.creators.find((x) => x.platform_id === id)!;

/** A state.json with small leads in every list. */
function oldState(dir: string): void {
  const creators = [
    rec({ platform: "youtube", platform_id: "yt", subscriber_count: 249 }),
    rec({ platform: "tiktok", platform_id: "tt", subscriber_count: 0 }),
    rec({ platform: "instagram", platform_id: "ig", subscriber_count: 12 }),
    rec({ platform: "youtube", platform_id: "edge", subscriber_count: SMALL_FOLLOWERS }),
    rec({ platform: "youtube", platform_id: "unknown", subscriber_count: null }),
    rec({ platform: "youtube", platform_id: "appr", subscriber_count: 5, approved: { at: T0, to: "list", person: null } }),
    rec({ platform: "youtube", platform_id: "sent", subscriber_count: 5, contacted: sentTo }),
    rec({ platform: "youtube", platform_id: "noc", subscriber_count: 5, nocontact: T0 }),
    rec({ platform: "youtube", platform_id: "big", subscriber_count: 5, bigdogs: T0 }),
  ];
  writeFileSync(join(dir, "state.json"), JSON.stringify({ creators }));
}

describe("small leads (fewer than 250 followers) go to Restricted", () => {
  it("isSmall: under the line, never an unknown count", () => {
    expect([isSmall({ subscriber_count: 249 }), isSmall({ subscriber_count: 0 }), isSmall({ subscriber_count: 250 }), isSmall({ subscriber_count: null })]).toEqual([true, true, false, false]);
    const c = rec({ platform: "youtube", platform_id: "a", subscriber_count: 10 });
    expect([routeSmall(c, T0), c.restricted, c.small_routed, routeSmall(c, T0)]).toEqual([true, true, T0, false]);
  });

  it("on start: only Available's small leads move (all platforms), with a log line; once", async () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-small-"));
    oldState(dir);
    const c = new Collector(dir, deps());
    expect(Object.fromEntries(c.data.creators.map((x) => [x.platform_id, listOf(x)]))).toEqual({
      yt: "restricted",
      tt: "restricted",
      ig: "restricted",
      edge: "available",
      unknown: "available",
      appr: "approved",
      sent: "sent",
      noc: "nocontact",
      big: "bigdogs",
    });
    expect(["appr", "sent", "noc", "big"].map((id) => byId(c, id).small_routed)).toEqual([undefined, undefined, undefined, undefined]);
    expect(c.data.log.at(-1)?.text).toContain("SMALL: 3 leads under 250 followers moved from Available to Restricted");
    expect(exportRecord(byId(c, "yt"))).not.toHaveProperty("small_routed");
    await c.flush();
    const logs = c.data.log.length;
    const again = new Collector(dir, deps());
    expect(again.data.log.length).toBe(logs);
    expect(again.data.creators.filter((x) => listOf(x) === "restricted").map((x) => x.platform_id).toSorted()).toEqual(["ig", "tt", "yt"]);
  });

  it("moved back by hand (Unrestrict) stays in Available after a restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-small-"));
    oldState(dir);
    const c = new Collector(dir, deps());
    expect((await caller(c)("POST", "restrict", { id: "youtube:yt", restricted: false }))!.status).toBe(200);
    expect(listOf(byId(c, "yt"))).toBe("available");
    await c.flush();
    expect(listOf(byId(new Collector(dir, deps()), "yt"))).toBe("available");
  });

  it("new leads under the line land in Restricted, not Available; unknown and 250 stay", () => {
    const c = new Collector(mkdtempSync(join(tmpdir(), "collector-small-")), deps());
    expect(c.add(rec({ platform: "tiktok", platform_id: "tiny", handle: "@tiny", subscriber_count: 30 }))).toBeNull();
    expect(c.add(rec({ platform: "instagram", platform_id: "ok", subscriber_count: 250 }))).toBeNull();
    expect(c.add(rec({ platform: "youtube", platform_id: "unk", subscriber_count: null }))).toBeNull();
    expect(c.add(rec({ platform: "youtube", platform_id: "huge", subscriber_count: 2_000_000, country: "Brazil" }))).toBeNull();
    expect(["tiny", "ok", "unk", "huge"].map((id) => listOf(byId(c, id)))).toEqual(["restricted", "available", "available", "bigdogs"]);
    expect(c.isKnown(["tiktok:tiny"])).toBe(true);
  });

  it("routeSmalls counts the moved", () => {
    const list = [rec({ platform: "youtube", platform_id: "a", subscriber_count: 1 }), rec({ platform: "youtube", platform_id: "b", subscriber_count: 1, small_routed: T0 }), rec({ platform: "youtube", platform_id: "c", subscriber_count: 1, restricted: true })];
    expect(routeSmalls(list, T0)).toBe(1);
  });
});
