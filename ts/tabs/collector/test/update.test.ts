import { describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { avatarKey } from "../avatar-key.ts";
import { Collector, collectorRoute, type CollectorDeps } from "../engine.ts";
import { Instagram } from "../lib/instagram.ts";
import { newestVideos } from "../lib/refresh.ts";
import type { Profile, SocialClient } from "../lib/social.ts";
import { PROFILE_DELAY_MS } from "../lib/social.ts";
import { TikTok } from "../lib/tiktok.ts";
import { exportText, listOf, type CreatorRecord, type RecentVideo } from "../lib/types.ts";
import { READ_AT_ONCE, READ_POOL, UPDATE_LISTS, type UpdateJob, type UpdateList, type UpdateView } from "../lib/update.ts";
import { fakePersons } from "../persons-bridge.ts";

const OLD = "2026-10-01T00:00:00Z";
const NEW = "2026-11-30T00:00:00Z";

const rec = (platform: string, n: string, o: Partial<CreatorRecord> = {}): CreatorRecord => ({
  platform,
  platform_id: platform === "youtube" ? `UC${n}` : n,
  name: `Old ${n}`,
  handle: `@old${n}`,
  profile_url: platform === "youtube" ? `https://www.youtube.com/@old${n}` : `https://www.${platform}.com/@old${n}`,
  avatar_url: null,
  subscriber_count: 1000,
  video_count: 1,
  view_count: 5,
  description: "old bio",
  links: [],
  country: null,
  discovered_via: "q",
  captured_at: OLD,
  contacts: [],
  ...o,
});
const video = (id: string, at: string, o: Partial<RecentVideo> = {}): RecentVideo => ({ video_id: id, title: id, url: `https://v/${id}`, thumbnail_url: null, published_at: at, view_count: 1, is_short: false, ...o });

const inList: Record<UpdateList, Partial<CreatorRecord>> = {
  available: {},
  approved: { approved: { at: OLD, to: "list", person: null } },
  sent: { contacted: { at: OLD, via: "gmail", to: "a@b.com", person: null } },
  nocontact: { nocontact: OLD },
  bigdogs: { bigdogs: OLD, bigdogs_routed: OLD },
  restricted: { restricted: true },
};

/** Reads that wait until they're let go (`open`: they don't), and how many went at once. */
class Reads {
  open = true;
  readonly log: string[] = [];
  readonly on = new Map<string, number>();
  readonly most = new Map<string, number>();
  /** "<platform>:<strict>" of each social read. */
  readonly strict: string[] = [];
  private waiting: { id: string; go: () => void }[] = [];
  async at(platform: string, id: string): Promise<void> {
    this.log.push(`${platform}:${id}`);
    const n = (this.on.get(platform) ?? 0) + 1;
    this.on.set(platform, n);
    this.most.set(platform, Math.max(n, this.most.get(platform) ?? 0));
    if (!this.open) await new Promise<void>((go) => this.waiting.push({ id: `${platform}:${id}`, go }));
    this.on.set(platform, this.on.get(platform)! - 1);
  }
  letGo(id?: string): void {
    const go = this.waiting.filter((w) => !id || w.id === id);
    this.waiting = this.waiting.filter((w) => !go.includes(w));
    for (const w of go) w.go();
  }
  release(): void {
    this.open = true;
    this.letGo();
  }
}

type About = Record<string, unknown>;
function world(o: { about?: (id: string) => About; feed?: (id: string) => RecentVideo[]; profile?: (h: string, platform: string) => Partial<Profile> } = {}): { reads: Reads; deps: Partial<CollectorDeps> } {
  const reads = new Reads();
  const social = (platform: "tiktok" | "instagram"): SocialClient => ({
    async profile(h, opts) {
      reads.strict.push(`${platform}:${opts?.strict === true}`);
      await reads.at(platform, h);
      return { platform, platform_id: "", name: `New ${h}`, handle: `@${h}`, profile_url: "", avatar_url: null, followers: 99, posts: 5, likes: 9, bio: "new bio", links: [], email: null, country: null, last_post_at: NEW, recent: [video(`v-${h}`, NEW)], private: false, precision: "exact", ...(o.profile?.(h, platform) ?? {}) };
    },
    async *discover() {},
  });
  const youtube = {
    search: async () => ({}),
    continuation: async () => null,
    feed: async (id: string) => {
      await reads.at("youtube", id);
      const videos = o.feed?.(id) ?? [video(`v-${id}`, NEW)];
      return { newest: Date.parse(NEW), videos, texts: [] };
    },
    about: async (id: string) => ({ name: `New ${id}`, handle: `@new${id}`, profileUrl: `https://www.youtube.com/@new${id}`, avatarUrl: null, subscribers: 99, videos: 7, views: 70, description: "new bio", country: "Brazil", links: [], ...(o.about?.(id) ?? {}) }),
  };
  return { reads, deps: { youtube: youtube as never, tiktok: social("tiktok"), instagram: () => social("instagram") as never } };
}

function make(creators: CreatorRecord[], over: Partial<CollectorDeps> = {}, state: Record<string, unknown> = {}, at = mkdtempSync(join(tmpdir(), "collector-update-"))): { c: Collector; dir: string; call: (m: string, p: string, b?: unknown, q?: [string, string][]) => Promise<{ status: number; body: never }> } {
  writeFileSync(join(at, "state.json"), JSON.stringify({ v: 2, creators, runs: [], ...state }));
  writeFileSync(join(at, "sessions.json"), JSON.stringify({ instagram: { cookie: "sessionid=x; ds_user_id=1", savedAt: 1, account: "x" } }));
  const c = new Collector(at, { offline: false, changed: () => {}, log: () => {}, persons: fakePersons(), sleep: async () => {}, fetch: async () => new Response("", { status: 404 }), ...over });
  const call = async (method: string, path: string, body: unknown = null, query: [string, string][] = []): Promise<{ status: number; body: never }> =>
    (await collectorRoute(c, { method, path: ["v1", "collector", ...path.split("/").filter(Boolean)], query, body, token: "", device: "", global: false } as never)) as never;
  return { c, dir: at, call };
}
const tick = (ms = 5): Promise<void> => Bun.sleep(ms);
const until = async (f: () => boolean): Promise<void> => {
  for (let i = 0; i < 400 && !f(); i++) await tick();
  expect(f()).toBe(true);
};
const look = async (call: ReturnType<typeof make>["call"], list: UpdateList, since = ""): Promise<UpdateView> => ((await call("GET", "updates", null, since ? [["since", since]] : [])).body as { updates: Record<string, UpdateView> }).updates[list]!;
const many = (platform: string, n: number, from = 0, o: Partial<CreatorRecord> = {}): CreatorRecord[] => Array.from({ length: n }, (_, i) => rec(platform, String(i + 1 + from), o));
const lead = (c: Collector, id: string): CreatorRecord => c.data.creators.find((x) => `${x.platform}:${x.platform_id}` === id)!;

describe("update: which leads", () => {
  for (const list of UPDATE_LISTS)
    it(`${list}: that page's leads, all of them, and nobody else's`, async () => {
      const w = world();
      const all = UPDATE_LISTS.flatMap((l, i) => many("youtube", 2, i * 10, inList[l]));
      const { c, call } = make(all, w.deps);
      await call("POST", "settings", { platforms: ["tiktok"] }); // what the filter shows doesn't matter
      expect((await call("POST", "update", { list })).status).toBe(200);
      await c.updates.settled();
      expect(w.reads.log.toSorted()).toEqual(all.filter((x) => listOf(x) === list).map((x) => `youtube:${x.platform_id}`).toSorted());
      expect((await look(call, list)).line).toStartWith("Updated 2 of 2 · ");
      // nobody changed list
      expect(c.data.creators.map(listOf)).toEqual(all.map(listOf));
    });

  it("an empty list, another page and a second click are refused, each with why", async () => {
    const w = world();
    w.reads.open = false;
    const { c, call } = make(many("youtube", 1), w.deps);
    expect((await call("POST", "update", { list: "sent" })) as unknown).toMatchObject({ status: 409, body: { error: "There are no leads here." } });
    expect((await call("POST", "update", { list: "history" })).status).toBe(400);
    expect((await call("POST", "update", { list: "available" })).status).toBe(200);
    expect((await call("POST", "update", { list: "available" })) as unknown).toMatchObject({ status: 409, body: { error: "It's updating already." } });
    await until(() => w.reads.log.length === 1);
    w.reads.release();
    await c.updates.settled();
    expect(w.reads.log.length).toBe(1);
  });
});

describe("update: at once", () => {
  it("platforms side by side, pools shared by the pages, TikTok and Instagram read one at a time", async () => {
    const w = world();
    w.reads.open = false;
    const all = (["available", "approved"] as const).flatMap((l, i) => ["youtube", "tiktok", "instagram"].flatMap((p) => many(p, 8, i * 100, inList[l])));
    const { c, call } = make(all, w.deps);
    await call("POST", "update", { list: "available" });
    await call("POST", "update", { list: "approved" });
    await until(() => w.reads.on.get("youtube") === READ_POOL.youtube && w.reads.on.get("tiktok") === 1 && w.reads.on.get("instagram") === 1);
    // both pages go on (they take turns), and each says so
    expect([(await look(call, "available")).running, (await look(call, "approved")).running]).toEqual([true, true]);
    expect((await look(call, "available")).detail).toBe("YouTube 0/8 · TikTok 0/8 · Instagram 0/8");
    const updating = async (l: UpdateList): Promise<number> => Object.values((await look(call, l)).leads).filter((x) => x === "updating").length;
    // TikTok's second lead waits for the first's read (its turn in the pool)
    expect(await updating("available")).toBe(8);
    expect(w.reads.log.length).toBe(READ_POOL.youtube + 1 + 1);
    w.reads.letGo();
    await until(() => w.reads.log.length === 14);
    expect([(await updating("available")) > 0, (await updating("approved")) > 0]).toEqual([true, true]);
    for (let i = 0; i < 60 && c.updates.active(); i++) {
      w.reads.letGo();
      await tick();
    }
    w.reads.release();
    await c.updates.settled();
    expect(Object.fromEntries(w.reads.most)).toEqual({ youtube: READ_POOL.youtube, tiktok: READ_AT_ONCE.tiktok, instagram: 1 });
    expect(new Set(w.reads.log).size).toBe(48);
    expect(w.reads.log.length).toBe(48);
  });

  it("a CRM import's fill takes its turn in the same pool, as the update's reads do", async () => {
    const w = world();
    w.reads.open = false;
    const { c, call } = make([...many("youtube", 6), rec("youtube", "77", { ...inList.restricted, description: null })], w.deps);
    await call("POST", "update", { list: "available" });
    await until(() => w.reads.on.get("youtube") === READ_POOL.youtube);
    const filled = c.fill("youtube:UC77");
    await tick(20);
    expect(w.reads.on.get("youtube")).toBe(READ_POOL.youtube);
    w.reads.letGo(w.reads.log[0]);
    await until(() => w.reads.log.length === READ_POOL.youtube + 1);
    expect(w.reads.log.at(-1)).toBe("youtube:UC77");
    w.reads.release();
    expect(await filled).toBe(true);
    await c.updates.settled();
    expect(w.reads.most.get("youtube")).toBe(READ_POOL.youtube);
  });

  it("TikTok: one read at a time, as a run reads (not strict), a run's pause after each", async () => {
    const w = world();
    w.reads.open = false;
    const slept: number[] = [];
    const { c, call } = make(many("tiktok", 4), { ...w.deps, sleep: async (ms) => void slept.push(ms) });
    await call("POST", "update", { list: "available" });
    await until(() => w.reads.on.get("tiktok") === 1);
    // two leads in the update's pool, one reading
    expect(Object.values((await look(call, "available")).leads).filter((x) => x === "updating").length).toBe(READ_POOL.tiktok);
    w.reads.release();
    await c.updates.settled();
    expect(w.reads.most.get("tiktok")).toBe(1);
    expect(w.reads.log.length).toBe(4);
    expect(w.reads.strict.filter((x) => x.startsWith("tiktok")).every((x) => x === "tiktok:false")).toBe(true);
    expect(slept.filter((ms) => ms > 1000 && ms <= PROFILE_DELAY_MS).length).toBeGreaterThanOrEqual(3);
  });

  it("a lead in two pages' updates is read once, and counts in both", async () => {
    const w = world();
    w.reads.open = false;
    const { c, call } = make([rec("youtube", "1"), rec("youtube", "2", inList.approved)], w.deps);
    await call("POST", "update", { list: "available" });
    await until(() => w.reads.log.length === 1);
    await call("POST", "approve", { id: "youtube:UC1", approved: true, to: "list" });
    await call("POST", "update", { list: "approved" });
    await until(() => w.reads.log.length === 2);
    w.reads.release();
    await c.updates.settled();
    expect(w.reads.log.toSorted()).toEqual(["youtube:UC1", "youtube:UC2"]);
    expect([(await look(call, "available")).line, (await look(call, "approved")).line].map((x) => x.split(" · ")[0])).toEqual(["Updated 1 of 1", "Updated 2 of 2"]);
  });

  it("a search on a platform goes first: that platform waits for it, the others go on", async () => {
    const w = world();
    let found: () => void = () => {};
    const search = new Promise<object>((r) => (found = () => r({})));
    const { c, call } = make([...many("youtube", 2), ...many("tiktok", 2)], { ...w.deps, youtube: { ...(w.deps.youtube as object), search: () => search } as never });
    await call("POST", "start", { platform: "youtube", query: "q", target: 1 });
    await call("POST", "update", { list: "available" });
    await until(() => w.reads.log.filter((x) => x.startsWith("tiktok")).length === 2);
    await tick(20);
    expect(w.reads.log.some((x) => x.startsWith("youtube"))).toBe(false);
    expect((await look(call, "available")).detail).toBe("YouTube 0/2 (waiting for the search) · TikTok 2/2");
    found();
    await c.updates.settled();
    expect(w.reads.log.filter((x) => x.startsWith("youtube")).length).toBe(2);
  });

  it("a search begun during an update waits for the reads going on there", async () => {
    const w = world();
    w.reads.open = false;
    let searched = 0;
    const { c, call } = make(many("youtube", 9), { ...w.deps, youtube: { ...(w.deps.youtube as object), search: async () => (searched++, {}) } as never });
    await call("POST", "update", { list: "available" });
    await until(() => w.reads.on.get("youtube") === 5);
    await call("POST", "start", { platform: "youtube", query: "q", target: 1 });
    await tick(80);
    expect([searched, w.reads.log.length]).toEqual([0, 5]);
    w.reads.release();
    await c.settled();
    expect(searched).toBeGreaterThan(0);
    await c.updates.settled();
    expect(w.reads.log.length).toBe(9);
  });

});

describe("the daily update", () => {
  const DAY = 86_400_000;
  const everyPage = (): CreatorRecord[] => UPDATE_LISTS.map((l, i) => rec("youtube", String(i + 1), inList[l]));

  it("every page's Update at once, once a day: a restart doesn't begin it again, a day later it does", async () => {
    const w = world();
    const { c, dir } = make(everyPage(), w.deps);
    c.dailyUpdate();
    await c.updates.settled();
    expect(w.reads.log.toSorted()).toEqual(UPDATE_LISTS.map((_, i) => `youtube:UC${i + 1}`).toSorted());
    for (const l of UPDATE_LISTS) expect(c.data.updates?.[l]).toMatchObject({ end: "done", done: { [`youtube:UC${UPDATE_LISTS.indexOf(l) + 1}`]: "" } });
    const at = Date.parse(c.data.dailyUpdateAt!);
    expect(Math.abs(at - Date.now())).toBeLessThan(5_000);
    expect(c.data.log.find((l) => l.text.startsWith("Daily update"))?.text).toStartWith("Daily update: updating Available, Approved,");
    // again the same day: nothing
    c.dailyUpdate();
    await c.updates.settled();
    expect(w.reads.log.length).toBe(UPDATE_LISTS.length);
    await c.flush();
    c.dispose();
    // after a restart, within the day: nothing; past it: all again
    const reopen = (): Collector => new Collector(dir, { offline: false, changed: () => {}, log: () => {}, persons: fakePersons(), sleep: async () => {}, fetch: async () => new Response("", { status: 404 }), ...w.deps });
    const again = reopen();
    expect(again.data.dailyUpdateAt).toBe(c.data.dailyUpdateAt!);
    again.dailyUpdate(at + DAY - 60_000);
    await again.updates.settled();
    expect(w.reads.log.length).toBe(UPDATE_LISTS.length);
    again.dailyUpdate(at + DAY + 1);
    await again.updates.settled();
    expect(w.reads.log.length).toBe(2 * UPDATE_LISTS.length);
    again.dispose();
  });

  it("a page updating already is left as it is; offline, nothing", async () => {
    const w = world();
    w.reads.open = false;
    const { c, call } = make(everyPage(), w.deps);
    await call("POST", "update", { list: "available" });
    await until(() => w.reads.log.length === 1);
    const started = c.data.updates!.available!.startedAt;
    c.dailyUpdate();
    expect(c.data.updates!.available!.startedAt).toBe(started);
    expect(c.data.log.find((l) => l.text.startsWith("Daily update"))?.text).not.toContain("Available");
    w.reads.release();
    await c.updates.settled();
    expect(w.reads.log.length).toBe(UPDATE_LISTS.length);
    c.dispose();
    const off = make(everyPage(), { ...w.deps, offline: true }).c;
    off.dailyUpdate();
    expect([off.data.dailyUpdateAt, off.data.updates]).toEqual([undefined, undefined]);
  });
});

describe("update: what's kept", () => {
  it("refreshes everything, and keeps who they were for never-twice", async () => {
    const w = world({ about: () => ({ links: [{ label: "Discord", url: "https://discord.gg/new" }], description: "new bio contato@new.com" }) });
    const p = { auto: undefined, manual: { value: "yes" as const, name: "Rox", at: OLD } };
    const { c, call } = make([rec("youtube", "1", { recent_videos: [video("old", OLD)], last_upload_at: OLD, note: "n", partnership: p as never })], w.deps);
    const before = JSON.stringify(lead(c, "youtube:UC1").partnership);
    const since = String(((await call("GET", "")).body as { seq: number }).seq);
    await call("POST", "update", { list: "available" });
    await c.updates.settled();
    const x = lead(c, "youtube:UC1");
    expect(x).toMatchObject({ name: "New UC1", handle: "@newUC1", profile_url: "https://www.youtube.com/@newUC1", description: "new bio contato@new.com", subscriber_count: 99, video_count: 7, view_count: 70, country: "Brazil", email: "contato@new.com", last_upload_at: NEW, note: "n" });
    expect(x.recent_videos!.map((v) => v.video_id)).toEqual(["v-UC1", "old"]);
    expect(x.links.map((l) => l.url)).toContain("https://discord.gg/new");
    expect(x.contacts!.map((k) => k.value)).toEqual(expect.arrayContaining(["contato@new.com", "discord.gg/new"]));
    expect(JSON.stringify(x.partnership)).toBe(before);
    expect([c.isKnown(["youtube:@old1"]), c.isKnown(["youtube:@newuc1"])]).toEqual([true, true]);
    // the progress answer brings the lead's new card, once
    const got = (await call("GET", "updates", null, [["since", since]])).body as { seq: number; rows: { id: string; name: string }[] };
    expect(got.rows.map((r) => [r.id, r.name])).toEqual([["youtube:UC1", "New UC1"]]);
    expect(((await call("GET", "updates", null, [["since", String(got.seq)]])).body as { rows: unknown[] }).rows).toEqual([]);
    // the old handle is remembered after a restart too
    await c.flush();
    const again = new Collector(c.dir, { offline: true, changed: () => {}, log: () => {}, persons: fakePersons() });
    expect(again.isKnown(["youtube:@old1"])).toBe(true);
  });

  it("never replaces what was typed, also when it's typed during the read", async () => {
    const w = world({ about: () => ({ description: "found@new.com wa.me/5511911112222", links: [{ label: "x", url: "https://x.com/new" }] }) });
    w.reads.open = false;
    const { c, call } = make([rec("youtube", "1")], w.deps);
    await call("POST", "contact", { id: "youtube:UC1", kind: "email", value: "mine@typed.com" });
    await call("POST", "reach", { id: "youtube:UC1", kind: "whatsapp", value: "+55 11 98765-4321" });
    await call("POST", "contact", { id: "youtube:UC1", kind: "discord", value: "typed.user" });
    await call("POST", "update", { list: "available" });
    await until(() => w.reads.log.length === 1);
    expect((await call("POST", "edit", { id: "youtube:UC1", name: "Mine", handle: "mine", description: "my bio", links: "Shop https://shop.mine" })).status).toBe(200);
    w.reads.release();
    await c.updates.settled();
    expect((await look(call, "available")).leads).toEqual({ "youtube:UC1": "updated" });
    const x = lead(c, "youtube:UC1");
    expect([x.name, x.handle, x.description, x.links.map((l) => l.url)]).toEqual(["Mine", "@mine", "my bio", ["https://shop.mine"]]);
    expect([x.email, x.email_manual, x.whatsapp, x.reach?.kind]).toEqual(["mine@typed.com", true, "5511987654321", "whatsapp"]);
    expect(x.contacts!.filter((k) => k.manual).map((k) => k.value)).toEqual(["typed.user"]);
    expect(x.subscriber_count).toBe(99);
  });

  it("an empty, partial, failed, dead, private or someone else's read wipes nothing", async () => {
    const full = { description: "old bio", links: [{ label: "L", url: "https://old.link" }], email: "old@a.com", email_source: "bio", recent_videos: [video("a", OLD)], last_upload_at: OLD, country: "Brazil", contacts: [{ kind: "discord" as const, value: "discord.gg/old", source: "bio" }] };
    const w = world({
      about: (id) => {
        if (id === "UC1") return { name: "Same", handle: null, profileUrl: null, subscribers: null, videos: null, views: null, description: "", country: null, links: [] };
        if (id === "UC2") throw new Error("could not read channel data");
        if (id === "UC3") return { name: null, subscribers: null };
        return {};
      },
      feed: (id) => {
        if (id === "UC3" || id === "UC4") throw new Error("feed HTTP 404");
        return [];
      },
      profile: (h) => {
        if (h === "old11") throw new Error("not found");
        if (h === "old12") return { private: true, name: "old12", followers: null };
        if (h === "old13") return { platform_id: "999", name: "Somebody else" };
        return {};
      },
    });
    const { c, call } = make([...many("youtube", 4, 0, full), ...many("tiktok", 3, 10, full)], w.deps);
    const before = new Map(c.data.creators.map((x) => [x.platform_id, JSON.stringify(x)]));
    await call("POST", "update", { list: "available" });
    await c.updates.settled();
    const v = await look(call, "available");
    expect(v.leads).toEqual({
      "youtube:UC1": "updated",
      "youtube:UC2": "failed: Only its videos were read",
      "youtube:UC3": "failed: Not found",
      "youtube:UC4": "failed: Its videos couldn't be read (the rest is updated)",
      "tiktok:11": "failed: Not found",
      "tiktok:12": "failed: Private",
      "tiktok:13": "failed: Their handle is another account now",
    });
    expect([v.line.split(" · ").slice(0, 2).join(" · "), v.again]).toEqual(["Updated 1 of 7 · 6 failed", "Retry failed"]);
    const x = lead(c, "youtube:UC1");
    expect(x).toMatchObject({ ...full, name: "Same", handle: "@old1", subscriber_count: 1000, video_count: 1, view_count: 5 });
    for (const id of ["UC3", "11", "12", "13"]) expect(JSON.stringify(c.data.creators.find((y) => y.platform_id === id))).toBe(before.get(id)!);
    expect(lead(c, "youtube:UC4")).toMatchObject({ name: "New UC4", recent_videos: full.recent_videos });
  });

  it("a found email no longer shown makes way but stays a contact, unless a message went to it", async () => {
    const w = world({ about: () => ({ description: "now: new@a.com" }) });
    const had = { email: "old@a.com", email_source: "bio", contacts: [{ kind: "email" as const, value: "old@a.com", source: "bio" }] };
    const { c, call } = make([rec("youtube", "1", had), rec("youtube", "2", { ...had, contacted: { at: OLD, via: "gmail", to: "old@a.com", person: null } })], w.deps);
    await call("POST", "update", { list: "available" });
    await call("POST", "update", { list: "sent" });
    await c.updates.settled();
    expect([lead(c, "youtube:UC1").email, lead(c, "youtube:UC2").email]).toEqual(["new@a.com", "old@a.com"]);
    for (const id of ["youtube:UC1", "youtube:UC2"]) expect(lead(c, id).contacts!.map((x) => x.value).toSorted()).toEqual(["new@a.com", "old@a.com"]);
    expect(c.isKnown(["email:old@a.com"])).toBe(true);
  });

  it("goes into the lead as it is by then: approved, restricted and sent stay, a removed one doesn't come back", async () => {
    const w = world();
    w.reads.open = false;
    const { c, call } = make(many("youtube", 4), w.deps);
    await call("POST", "update", { list: "available" });
    await until(() => w.reads.log.length === 4);
    await call("POST", "approve", { id: "youtube:UC1", approved: true, to: "list" });
    await call("POST", "restrict", { id: "youtube:UC2", restricted: true });
    await call("POST", "remove", { id: "youtube:UC3" });
    lead(c, "youtube:UC4").contacted = { at: NEW, via: "discord", to: "x", person: "p" };
    w.reads.release();
    await c.updates.settled();
    expect(c.data.creators.map((x) => [x.platform_id, listOf(x), x.name])).toEqual([["UC1", "approved", "New UC1"], ["UC2", "restricted", "New UC2"], ["UC4", "sent", "New UC4"]]);
    expect((await look(call, "available")).line).toStartWith("Updated 3 of 3 · ");
  });

  it("the newest three videos: the read's, what it misses of one kept, fewer than three filled up", () => {
    const kept = [video("a", "2026-11-03T00:00:00Z", { view_count: 7, thumbnail_url: "t" }), video("b", "2026-11-02T00:00:00Z")];
    expect(newestVideos(kept, [])).toBe(kept);
    const got = newestVideos(kept, [video("n", "2026-11-05T00:00:00Z"), video("a", "2026-11-03T00:00:00Z", { view_count: null })]);
    expect(got.map((v) => [v.video_id, v.view_count, v.thumbnail_url])).toEqual([["n", 1, null], ["a", 7, "t"], ["b", 1, null]]);
    expect(newestVideos(kept, ["x", "y", "z"].map((v) => video(v, "2026-11-09T00:00:00Z"))).map((v) => v.video_id)).toEqual(["x", "y", "z"]);
  });
});

describe("update: pictures", () => {
  const png = (n: number): Uint8Array => new Uint8Array([0x89, 0x50, n]);
  const setup = (o: { next: string; serve: (url: string) => Response }) => {
    const w = world({ about: () => ({ avatarUrl: o.next }) });
    const made = make([rec("youtube", "1", { avatar_url: "https://p/old" })], { ...w.deps, fetch: async (url) => o.serve(url) });
    const file = (url: string): string => join(made.c.avatars, `${avatarKey(url)}.img`);
    writeFileSync(file("https://p/old"), png(1));
    const row = async (): Promise<{ avatarPath: string; avatarId: string }> => ((await made.call("GET", "")).body as { creators: never[] }).creators[0]!;
    return { ...made, file, row };
  };

  it("a new address: the new picture takes its place, the old file goes once that's saved", async () => {
    const t = setup({ next: "https://p/new", serve: () => new Response(png(2)) });
    const before = await t.row();
    await t.call("POST", "update", { list: "available" });
    await t.c.updates.settled();
    const after = await t.row();
    expect(after.avatarId).not.toBe(before.avatarId);
    expect([...readFileSync(after.avatarPath)]).toEqual([...png(2)]);
    await t.c.flush();
    expect([existsSync(t.file("https://p/old")), existsSync(t.file("https://p/new"))]).toEqual([false, true]);
  });

  it("the same address with another picture: replaced, with another id for the phone; the same picture keeps its id", async () => {
    let pic = png(1);
    const t = setup({ next: "https://p/old", serve: () => new Response(pic) });
    const before = await t.row();
    await t.call("POST", "update", { list: "available" });
    await t.c.updates.settled();
    expect((await t.row()).avatarId).toBe(before.avatarId);
    pic = png(3);
    await t.call("POST", "update", { list: "available" });
    await t.c.updates.settled();
    const after = await t.row();
    expect(after.avatarId).toStartWith(`${before.avatarId}-`);
    const got = (await t.call("GET", "avatar", null, [["id", after.avatarId]])).body as { data: string };
    expect([...Buffer.from(got.data, "base64")]).toEqual([...png(3)]);
    expect((await t.call("GET", "avatar", null, [["id", "../x"]])).status).toBe(400);
    expect(exportText(t.c.data)).not.toContain("avatar_rev");
  });

  it("a picture that can't be had (or is a page) leaves the old one", async () => {
    for (const serve of [() => new Response("", { status: 403 }), () => new Response("<html>no</html>")]) {
      const t = setup({ next: "https://p/new", serve });
      await t.call("POST", "update", { list: "available" });
      await t.c.updates.settled();
      await t.c.flush();
      expect(lead(t.c, "youtube:UC1").avatar_url).toBe("https://p/old");
      expect([...readFileSync(t.file("https://p/old"))]).toEqual([...png(1)]);
    }
  });
});

describe("update: stopping", () => {
  it("Stop ends that page's only, drops its reads going on, and Continue goes on with the rest", async () => {
    const w = world();
    w.reads.open = false;
    const { c, call } = make([...many("youtube", 12), ...many("youtube", 2, 50, inList.approved)], w.deps);
    await call("POST", "update", { list: "available" });
    await until(() => w.reads.on.get("youtube") === 5);
    const first = w.reads.log[0]!;
    w.reads.letGo(first);
    await until(() => Object.values(c.data.updates!.available!.done).length === 1);
    await call("POST", "update", { list: "approved" });
    await call("POST", "update-stop", { list: "available" });
    const v = await look(call, "available");
    expect([v.running, v.line.split(" · ")[0], v.again]).toEqual([false, "Stopped at 1 of 12", "Continue"]);
    expect(Object.values(v.leads)).toEqual(["updated"]);
    w.reads.release();
    await c.updates.settled();
    expect((await look(call, "approved")).line).toStartWith("Updated 2 of 2");
    expect(c.data.creators.filter((x) => listOf(x) === "available" && x.name.startsWith("New")).length).toBe(1);
    const n = w.reads.log.length;
    await call("POST", "update", { list: "available", again: true });
    await c.updates.settled();
    expect((await look(call, "available")).line).toStartWith("Updated 12 of 12");
    expect(w.reads.log.slice(n)).not.toContain(first);
    await call("POST", "update-dismiss", { list: "available" });
    expect(await look(call, "available")).toBeUndefined();
  });

  it("a platform that refuses is left alone and rests; the others go on, and Update says until when", async () => {
    const w = world({ about: () => { throw new Error("YouTube HTTP 403"); } });
    const { c, call } = make([...many("youtube", 10), ...many("tiktok", 6), ...many("instagram", 3)], w.deps);
    await call("POST", "update", { list: "available" });
    await c.updates.settled();
    const yt = w.reads.log.filter((x) => x.startsWith("youtube")).length;
    expect(yt).toBeLessThanOrEqual(READ_POOL.youtube);
    const v = await look(call, "available");
    expect(v.line).toStartWith("Updated 9 of 19 · 10 not reached · ");
    expect(v.detail).toMatch(/^YouTube stopped: it refused a read \(HTTP 403\), resting until tomorrow \d\d:\d\d$/);
    expect(v.again).toBe("Continue");
    await call("POST", "update", { list: "available", again: true });
    await c.updates.settled();
    expect(w.reads.log.filter((x) => x.startsWith("youtube")).length).toBe(yt);
    expect((await look(call, "available")).detail).toMatch(/^YouTube resting until tomorrow \d\d:\d\d$/);
  });

  it("TikTok, as a run: a refusal is one failed read, 5 in a row stop it with no rest; a rest already on doesn't stop it", async () => {
    let n = 0;
    const w = world({ profile: (_h, p) => (p === "tiktok" && n++ !== 1 ? (() => { throw new Error("TikTok challenge not accepted"); })() : {}) });
    const rest = { tiktok: { until: new Date(Date.now() + 3_600_000).toISOString(), times: 1, why: "TikTok HTTP 403" } };
    // (the pause after each read lets the update see the 5th refusal before the next read would begin)
    const { c, call } = make([...many("youtube", 2), ...many("tiktok", 9)], { ...w.deps, sleep: () => tick(1) }, { partnershipSweep: { rest } });
    await call("POST", "update", { list: "available" });
    await c.updates.settled();
    // refused, read, then 5 refused in a row
    expect(w.reads.log.filter((x) => x.startsWith("tiktok")).length).toBe(7);
    const v = await look(call, "available");
    expect([v.line.split(" · ").slice(0, 3).join(" · "), v.detail]).toEqual(["Updated 3 of 11 · 6 failed · 2 not reached", "TikTok stopped: 5 reads in a row failed (TikTok challenge not accepted)"]);
    expect(v.leads["tiktok:9"]).toBe("failed: TikTok challenge not accepted");
    expect(c.data.partnershipSweep?.rest).toEqual(rest);
  });

  it("five failed reads in a row stop that platform, with no rest", async () => {
    const w = world({ profile: (_h, p) => (p === "instagram" ? (() => { throw new Error("The operation timed out"); })() : {}) });
    const { c, call } = make([...many("youtube", 2), ...many("instagram", 9)], w.deps);
    await call("POST", "update", { list: "available" });
    await c.updates.settled();
    expect(w.reads.log.filter((x) => x.startsWith("instagram")).length).toBe(5);
    const v = await look(call, "available");
    expect([v.line.split(" · ").slice(0, 3).join(" · "), v.detail]).toEqual(["Updated 2 of 11 · 5 failed · 4 not reached", "Instagram stopped: 5 reads in a row failed (Timed out)"]);
    expect(c.data.partnershipSweep?.rest).toBeUndefined();
  });

  it("Instagram: 'slow down' is waited out once (60 s), then only Instagram stops; no session, none is read", async () => {
    let slept = 0;
    let n = 0;
    const w = world({ profile: (_h, p) => (p === "instagram" && n++ !== 1 ? (() => { throw new Error("Instagram refused (HTTP 429)"); })() : {}) });
    const { c, call } = make([...many("youtube", 2), ...many("instagram", 4)], { ...w.deps, sleep: async (ms) => void (slept += ms) });
    await call("POST", "update", { list: "available" });
    await c.updates.settled();
    expect(w.reads.log.filter((x) => x.startsWith("instagram")).length).toBe(3); // refused, waited, read; refused again
    expect(slept).toBeGreaterThanOrEqual(59_000);
    const v = await look(call, "available");
    expect([v.line.split(" · ")[0], v.detail]).toEqual(["Updated 3 of 6", "Instagram stopped: refused (HTTP 429)"]);
    await call("POST", "session-clear", { platform: "instagram" });
    await call("POST", "update", { list: "available", again: true });
    await c.updates.settled();
    expect(w.reads.log.filter((x) => x.startsWith("instagram")).length).toBe(3);
    expect((await look(call, "available")).detail).toBe("Instagram needs a sign-in (Settings › Connections › Instagram, or a session in Collector › Instagram)");
  });
});

describe("update: a strict read hides no refusal", () => {
  const ig = (answers: [number, unknown][]) => {
    const urls: string[] = [];
    const client = new Instagram(async (url) => (urls.push(url), ((s, b) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } }))(...answers.shift()!)), { cookie: "sessionid=1%3Ax; ds_user_id=1" }, { gapMs: 0 });
    return { urls, client };
  };
  const user = { user: { username: "ana", pk: "5", full_name: "Ana", media_count: 3, follower_count: 4, biography: "oi" }, status: "ok" };

  it("Instagram: either call refused throws, and the crawler page isn't asked", async () => {
    const a = ig([[429, { status: "fail" }]]);
    expect(a.client.profile("ana", { strict: true })).rejects.toThrow("HTTP 429");
    const b = ig([[200, user], [429, { status: "fail" }]]);
    await expect(b.client.profile("ana", { strict: true })).rejects.toThrow("HTTP 429");
    expect([...a.urls, ...b.urls].every((u) => u.startsWith("https://i.instagram.com/"))).toBe(true);
    await expect(ig([[404, { status: "fail" }]]).client.profile("ana", { strict: true })).rejects.toThrow("not found");
  });

  it("TikTok: a refused embed page throws (a plain read, Update's and a run's, stands without its videos)", async () => {
    const page = `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({ __DEFAULT_SCOPE__: { "webapp.user-detail": { statusCode: 0, userInfo: { user: { id: "1", uniqueId: "ana", nickname: "Ana" }, stats: { followerCount: 3, videoCount: 2 } } } } })}</script>`;
    const tt = (): TikTok => new TikTok(async (url) => (url.includes("/embed/") ? new Response("", { status: 429 }) : new Response(page)));
    expect((await tt().profile("ana")).name).toBe("Ana");
    await expect(tt().profile("ana", { strict: true })).rejects.toThrow("429");
  });
});

describe("update: Hub restarts", () => {
  const job = (o: Partial<UpdateJob> = {}): UpdateJob => ({ ids: ["youtube:UC1", "youtube:UC2", "youtube:UC3"], done: { "youtube:UC1": "" }, left: {}, startedAt: 1, endedAt: 0, end: "", resumes: 0, ...o });

  it("goes on with the leads left, by itself; nothing starts before that", async () => {
    const w = world();
    w.reads.open = false;
    const { c, call, dir } = make(many("youtube", 8), w.deps);
    await call("POST", "update", { list: "available" });
    await until(() => w.reads.on.get("youtube") === 5);
    const first = w.reads.log[0]!;
    w.reads.letGo(first);
    await until(() => Object.values(c.data.updates!.available!.done).length === 1);
    c.dispose();
    w.reads.release();
    await c.stop();
    await tick(20);
    await c.flush();
    const saved = JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
    // what's marked done is what's saved
    expect([Object.keys(saved.updates.available.done), saved.creators.filter((x: CreatorRecord) => x.name.startsWith("New")).length]).toEqual([[first], 1]);

    const w2 = world();
    const next = make(saved.creators, w2.deps, saved, dir);
    await tick(10);
    expect(w2.reads.log).toEqual([]);
    expect((await look(next.call, "available")).line).toBe("Updating 1 of 8");
    next.c.resumeUpdates();
    await next.c.updates.settled();
    expect([w2.reads.log.length, w2.reads.log.includes(first)]).toEqual([7, false]);
    expect((await look(next.call, "available")).line).toStartWith("Updated 8 of 8");
  });

  it("gives up after 3 restarts with nothing done, says so, and can be continued", async () => {
    const w = world();
    const { c, call } = make(many("youtube", 3), w.deps, { updates: { available: job({ resumes: 3 }) } });
    c.resumeUpdates();
    const v = await look(call, "available");
    expect([v.running, v.line.split(" · ")[0], v.again]).toEqual([false, "Stopped at 1 of 3: Hub restarted", "Continue"]);
    expect(w.reads.log).toEqual([]);
    await call("POST", "update", { list: "available", again: true });
    await c.updates.settled();
    expect((await look(call, "available")).line).toStartWith("Updated 3 of 3");
  });

  it("a stop before it goes on holds, and a bad saved job is dropped", async () => {
    const w = world();
    const { c, call } = make(many("youtube", 3), w.deps, { updates: { available: job(), sent: { ids: "x" }, other: job() } });
    expect(Object.keys(c.data.updates!)).toEqual(["available"]);
    await call("POST", "update-stop", { list: "available" });
    c.resumeUpdates();
    await tick(10);
    expect([w.reads.log, (await look(call, "available")).running]).toEqual([[], false]);
  });
});
