// Runs on different platforms at once (one per platform at most): each keeps its own counts, ids and line; POST start's
// body is that run's own; stop stops one platform or every run; no lead is kept twice; a restart cuts each one.
import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Collector, collectorRoute, type CollectorDeps } from "../engine.ts";
import { fakePersons } from "../persons-bridge.ts";
import type { Profile, SocialClient } from "../lib/social.ts";
import type { RunState } from "../lib/types.ts";

const DAY = 86_400_000;

/** A promise to let go of by hand. */
function gate(): { wait: Promise<void>; open: () => void } {
  let open = (): void => {};
  const wait = new Promise<void>((res) => (open = res));
  return { wait, open };
}

/** YouTube's search: one page of these channels (their About as given), after `hold`. */
function fakeYt(channels: Record<string, { subscribers?: number; country?: string; links?: { label: string; url: string }[] }>, hold: Promise<void>) {
  const ids = Object.keys(channels);
  return {
    search: async (_q: string, sp: { type?: number }) => {
      await hold;
      return sp.type === undefined ? { contents: ids.map((id) => ({ videoRenderer: { videoId: `v-${id}`, ownerText: { runs: [{ text: id, navigationEndpoint: { browseEndpoint: { browseId: id } } }] } } })) } : {};
    },
    continuation: async () => ({}),
    feed: async () => ({ newest: Date.now() - DAY, videos: [{ video_id: "v", title: "t", url: "u", thumbnail_url: null, published_at: new Date(Date.now() - DAY).toISOString(), view_count: 1, is_short: false }] }),
    about: async (id: string) => ({ name: `N ${id}`, handle: `@${id}`, profileUrl: `https://www.youtube.com/channel/${id}`, avatarUrl: null, subscribers: channels[id]?.subscribers ?? 1000, videos: 2, views: 3, description: null, country: channels[id]?.country ?? null, links: channels[id]?.links ?? [] }),
  };
}

/** TikTok: these accounts, found after `hold`, each read after `each` (when given). */
function fakeTt(accounts: Record<string, Partial<Profile>>, hold: Promise<void>, each?: () => Promise<void>): SocialClient & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    async profile(h) {
      reads.push(h);
      await each?.();
      const a = accounts[h];
      if (!a) throw new Error("not found");
      return { platform: "tiktok", platform_id: `id-${h}`, name: h, handle: `@${h}`, profile_url: `https://www.tiktok.com/@${h}`, avatar_url: null, followers: 1000, posts: 5, likes: 9, bio: null, links: [], email: null, country: null, last_post_at: new Date(Date.now() - DAY).toISOString(), recent: [], private: false, precision: "exact", ...a };
    },
    async *discover() {
      await hold;
      yield Object.keys(accounts).map((handle) => ({ handle }));
    },
  };
}

function deps(over: Partial<CollectorDeps> = {}): CollectorDeps {
  return { offline: false, changed: () => {}, log: () => {}, persons: fakePersons(), sleep: async () => {}, fetch: async () => new Response("", { status: 404 }), ...over };
}

const caller = (c: Collector) => (method: string, path: string, body: unknown = null) =>
  collectorRoute(c, { method, path: ["v1", "collector", ...path.split("/").filter(Boolean)], query: [], body, token: "", device: "", global: false } as never);

type RunV = { id: string; running: boolean; platform: string; query: string; found: number; target: number; status: string; line: string; ids: string[] };
type View = { run: RunV | null; active: RunV[]; settings: { platform: string; query: string; target: number }; history: { runs: { id: string; running: boolean }[] }[] };

/** Until `ok` holds (the runs go on between two looks). */
async function until(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !ok(); i++) await Bun.sleep(2);
  expect(ok()).toBe(true);
}

describe("runs at once, one per platform", () => {
  it("a YouTube and a TikTok run go together, each with its own term, target, counts and leads; the rules hold for each", async () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-par-"));
    const yg = gate();
    const tg = gate();
    const yt = fakeYt({ UCa: {}, UCbig: { subscribers: 1_500_000, country: "Brazil" } }, yg.wait);
    const tt = fakeTt({ ana: {}, tiny: { followers: 40 }, bia: {} }, tg.wait);
    const notes: string[] = [];
    const c = new Collector(dir, deps({ youtube: yt as never, tiktok: tt, notify: (_k, t) => void notes.push(t) }));
    const call = caller(c);
    await call("POST", "settings", { platform: "instagram", query: "the user's own term", target: 5 });
    expect((await call("POST", "start", { platform: "youtube", query: "blox", target: 0, gapDays: 14 }))!.status).toBe(200);
    expect((await call("POST", "start", { platform: "tiktok", query: "dti", target: 2, gapDays: 7 }))!.status).toBe(200);
    let v = (await call("GET", ""))!.body as unknown as View;
    // the settings are the user's still; both runs are listed, oldest first; `run` is the newest
    expect([v.settings.platform, v.settings.query, v.settings.target]).toEqual(["instagram", "the user's own term", 5]);
    expect(v.active.map((r) => [r.platform, r.query, r.target, r.running])).toEqual([["youtube", "blox", 0, true], ["tiktok", "dti", 2, true]]);
    expect(v.active[0]!.id).not.toBe(v.active[1]!.id);
    expect(v.run?.platform).toBe("tiktok");
    expect(v.history[0]!.runs.filter((r) => r.running).length).toBe(2);
    expect([c.isRunning(), c.isRunning("youtube"), c.isRunning("tiktok"), c.isRunning("instagram")]).toEqual([true, true, true, false]);
    // TikTok goes first and ends on its own target (2: its own leads, whatever YouTube keeps meanwhile)
    tg.open();
    await until(() => !c.isRunning("tiktok"));
    expect(c.isRunning("youtube")).toBe(true);
    v = (await call("GET", ""))!.body as unknown as View;
    expect(v.active.map((r) => r.platform)).toEqual(["youtube"]);
    // `run` follows the one still going
    expect(v.run?.platform).toBe("youtube");
    yg.open();
    await c.settled();
    v = (await call("GET", ""))!.body as unknown as View;
    expect(v.active).toEqual([]);
    expect(c.data.active).toBeUndefined();
    const [ytRun, ttRun] = [c.data.runs.find((r) => r.platform === "youtube")!, c.data.runs.find((r) => r.platform === "tiktok")!];
    expect([ytRun.query, ytRun.gapDays, ytRun.ids, ytRun.outcome]).toEqual(["blox", 14, ["youtube:UCa", "youtube:UCbig"], "exhausted"]);
    expect([ttRun.query, ttRun.gapDays, ttRun.ids.length, ttRun.outcome]).toEqual(["dti", 7, 2, "done"]);
    expect(ttRun.ids.every((id) => id.startsWith("tiktok:"))).toBe(true);
    // each run counts one and notifies once
    expect([c.data.unseen, notes.length]).toEqual([2, 2]);
    // Big Dogs and the under-250 rule held in both
    const by = (h: string) => c.data.creators.find((x) => x.handle === h);
    expect(by("@UCbig")?.bigdogs).toBeTruthy();
    expect(by("@tiny")?.restricted).toBe(true);
    expect(by("@UCa")?.restricted ?? false).toBe(false);
  });

  it("409 only for a platform that has a run going; settings' start and a bad body", async () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-par-"));
    const yg = gate();
    const tg = gate();
    const c = new Collector(dir, deps({ youtube: fakeYt({ UCa: {} }, yg.wait) as never, tiktok: fakeTt({ ana: {} }, tg.wait) }));
    const call = caller(c);
    expect((await call("POST", "start", { platform: "youtube", query: "a" }))!.status).toBe(200);
    const again = (await call("POST", "start", { platform: "youtube", query: "b" }))!;
    expect([again.status, (again.body as { error: string }).error]).toEqual([409, "A YouTube run is already going."]);
    // the window's Collect: the settings' platform (YouTube here) is busy
    await call("POST", "settings", { platform: "youtube" });
    expect((await call("POST", "start", { query: "c" }))!.status).toBe(409);
    // …TikTok is free
    await call("POST", "settings", { platform: "tiktok" });
    expect((await call("POST", "start", { query: "c", target: 3 }))!.status).toBe(200);
    expect([c.data.active?.tiktok?.query, c.data.settings.query, c.data.settings.target]).toEqual(["c", "c", 3]);
    expect((await call("POST", "start", { platform: "tiktok", query: "d" }))!.status).toBe(409);
    expect((await call("POST", "start", { platform: "myspace", query: "d" }))!.status).toBe(400);
    expect((await call("POST", "start", { platform: "instagram", query: "d", gapDays: 3 }))!.status).toBe(400);
    expect((await call("POST", "stop", { platform: "myspace" }))!.status).toBe(400);
    yg.open();
    tg.open();
    await c.settled();
    expect((await call("POST", "start", { platform: "youtube", query: "b" }))!.status).toBe(200);
    await c.settled();
  });

  it("stop {platform} stops that run only; stop without one stops every run", async () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-par-"));
    const never = gate().wait;
    const yt = fakeYt({ UCa: {} }, never);
    const tt = fakeTt({ ana: {} }, never);
    const c = new Collector(dir, deps({ youtube: yt as never, tiktok: tt }));
    const call = caller(c);
    // nothing comes back from either search until it's stopped: the runs only end by a stop
    yt.search = async () => {
      while (c.isRunning("youtube") && !stopped.has("youtube")) await Bun.sleep(2);
      return {};
    };
    tt.discover = async function* () {
      while (!stopped.has("tiktok")) await Bun.sleep(2);
      yield [];
    };
    const stopped = new Set<string>();
    const stop = async (body: unknown, platforms: string[]) => {
      for (const p of platforms) stopped.add(p);
      return (await call("POST", "stop", body))!;
    };
    await call("POST", "start", { platform: "youtube", query: "a" });
    await call("POST", "start", { platform: "tiktok", query: "b" });
    const r = await stop({ platform: "youtube" }, ["youtube"]);
    expect(r.status).toBe(200);
    const v = r.body as unknown as View;
    expect(v.active.map((x) => x.platform)).toEqual(["tiktok"]);
    expect([c.isRunning("youtube"), c.isRunning("tiktok")]).toEqual([false, true]);
    expect(c.data.runs.map((x) => [x.platform, x.outcome])).toEqual([["youtube", "stopped"]]);
    // started again while TikTok's goes on
    stopped.delete("youtube");
    await call("POST", "start", { platform: "youtube", query: "a2" });
    expect(c.isRunning("youtube")).toBe(true);
    await stop(null, ["youtube", "tiktok"]);
    expect(c.isRunning()).toBe(false);
    expect(c.data.runs.map((x) => [x.platform, x.query, x.outcome])).toEqual([["youtube", "a", "stopped"], ["tiktok", "b", "stopped"], ["youtube", "a2", "stopped"]]);
    expect(c.data.run?.status.startsWith("Stopped")).toBe(true);
  });

  it("two runs never keep the same person twice (found on both platforms at once)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-par-"));
    const yg = gate();
    const tg = gate();
    // YouTube's UCdup links TikTok @dup; TikTok's @dup links that channel back; @solo is TikTok's only
    const yt = fakeYt({ UCdup: { links: [{ label: "TikTok", url: "https://www.tiktok.com/@dup" }] }, UCyt: {} }, yg.wait);
    // TikTok's reads interleave with YouTube's: each one lets the other side go a step
    const tt = fakeTt({ dup: { links: [{ label: "YouTube", url: "https://www.youtube.com/channel/UCdup" }] }, solo: {} }, tg.wait, () => Bun.sleep(1));
    const c = new Collector(dir, deps({ youtube: yt as never, tiktok: tt }));
    const call = caller(c);
    await call("POST", "start", { platform: "tiktok", query: "q", target: 0 });
    await call("POST", "start", { platform: "youtube", query: "q", target: 0, gapDays: 0 });
    tg.open();
    yg.open();
    await c.settled();
    const ids = c.data.creators.map((x) => `${x.platform}:${x.platform_id}`);
    expect(new Set(ids).size).toBe(ids.length);
    // @dup and UCdup are one person: kept once (on whichever platform got there first), linked to the other
    const dup = c.data.creators.filter((x) => x.platform_id === "UCdup" || x.platform_id === "id-dup");
    expect(dup.length).toBe(1);
    expect(c.data.creators.length).toBe(3);
    // every lead kept is in exactly one run
    const inRuns = c.data.runs.flatMap((r) => r.ids);
    expect(inRuns.sort()).toEqual([...ids].sort());
  });

  it("a restart cuts every run going (each one Interrupted, in History); an older file loads as it did", () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-par-"));
    const r = (platform: "youtube" | "tiktok", startedAt: number): RunState => ({ running: true, label: platform === "youtube" ? "YouTube" : "TikTok", platform, query: `q-${platform}`, startedAt, endedAt: 0, status: "Running…", found: 1, target: 20, considered: 2, dropped: 0, known: 0, ids: [`${platform}:x`], line: "Checking…", gapDays: 14 });
    const yt = r("youtube", 1_000);
    const tt = r("tiktok", 2_000);
    writeFileSync(join(dir, "state.json"), JSON.stringify({ v: 2, settings: {}, creators: [], seen: [], run: tt, active: { youtube: yt, tiktok: tt }, log: [], unseen: 0, runs: [] }));
    const c = new Collector(dir, deps());
    expect(c.data.active).toBeUndefined();
    expect([c.data.run?.running, c.data.run?.status]).toEqual([false, "Interrupted: Hub restarted."]);
    expect(c.data.runs.map((x) => [x.platform, x.outcome, x.ids])).toEqual([["youtube", "interrupted", ["youtube:x"]], ["tiktok", "interrupted", ["tiktok:x"]]]);
    expect(c.isRunning()).toBe(false);
    // a file from before runs went at once: its one run, as before
    const old = mkdtempSync(join(tmpdir(), "collector-par-"));
    writeFileSync(join(old, "state.json"), JSON.stringify({ v: 2, settings: {}, creators: [], seen: [], run: yt, log: [], unseen: 0, runs: [] }));
    const o = new Collector(old, deps());
    expect([o.data.active, o.data.run?.status, o.data.runs.map((x) => x.outcome)]).toEqual([undefined, "Interrupted: Hub restarted.", ["interrupted"]]);
    // offline (the rig): both are kept as they were, and shown
    const shot = mkdtempSync(join(tmpdir(), "collector-par-"));
    writeFileSync(join(shot, "state.json"), JSON.stringify({ v: 2, settings: {}, creators: [], seen: [], run: tt, active: { youtube: yt, tiktok: tt }, log: [], unseen: 0, runs: [] }));
    const rig = new Collector(shot, deps({ offline: true }));
    expect((rig.view() as View).active.map((x) => [x.platform, x.running])).toEqual([["youtube", true], ["tiktok", true]]);
    expect(rig.data.active?.tiktok).toBe(rig.data.run!);
  });
});
