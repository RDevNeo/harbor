// Collector's engine on its own thread (host.ts, worker.ts): the same answers as on Hub's main thread, Persons answered
// from the main thread, and the main thread free while the engine builds views of thousands of leads and saves them.
import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startCollectorHost, type CollectorHost } from "../host.ts";
import { fakePersons, type PersonsBridge, type SentEvent } from "../persons-bridge.ts";
import type { CreatorRecord } from "../lib/types.ts";
import type { RouteCall } from "../thread.ts";

const T0 = "2026-12-01T12:00:00.000Z";
const DAY = 86_400_000;

/** A lead as runs keep them: a bio, links, 3 videos, a partnership check with evidence (what the view reads). */
function lead(i: number): CreatorRecord {
  const at = new Date(Date.parse(T0) - (i % 30) * DAY).toISOString();
  return {
    platform: (["youtube", "tiktok", "instagram"] as const)[i % 3],
    platform_id: `id${i}`,
    name: `Creator ${i} ${"x".repeat(i % 17)}`,
    handle: `@creator${i}`,
    profile_url: `https://www.youtube.com/@creator${i}`,
    avatar_url: `https://img.example/a${i}.jpg`,
    subscriber_count: 300 + i * 37,
    video_count: 10 + (i % 50),
    view_count: 1000 * i,
    description: `Roblox videos every day! Contato: creator${i}@mail.com · discord.gg/c${i} · wa.me/55119${String(i).padStart(8, "0")} ${"lorem ipsum ".repeat(20)}`,
    links: [
      { url: `https://linktr.ee/creator${i}`, title: "Linktree" },
      { url: `https://discord.gg/c${i}`, title: "Discord" },
      { url: `https://instagram.com/creator${i}`, title: "Instagram" },
    ],
    country: "BR",
    discovered_via: "roblox",
    captured_at: at,
    email: `creator${i}@mail.com`,
    email_source: "YouTube About",
    recent_videos: [0, 1, 2].map((v) => ({ url: `https://youtu.be/v${i}-${v}`, title: `Video ${v} of ${i} ${"roblox ".repeat(8)}`, thumbnail_url: `https://img.example/t${i}-${v}.jpg`, published_at: at, view_count: 100 * v, is_short: v === 1 })),
    partnership: { auto: { at, rules: 99, result: "found", videos: 3, read: ["bio", "links"], missed: [], partners: [{ name: `Store ${i % 40}`, sure: true, coupon: `C${i}`, evidence: [{ where: "bio", source: "bio", text: `use o cupom C${i}` }, { where: "video", source: `Video 0 of ${i}`, date: at, text: `link na descrição ${i}` }] }] } },
  } as unknown as CreatorRecord;
}

/** A data folder with `n` leads (a state.json of a few MB with 2,000). */
function dataDir(n: number): string {
  const dir = mkdtempSync(join(tmpdir(), "coll-thread-"));
  writeFileSync(join(dir, "state.json"), JSON.stringify({ v: 2, creators: Array.from({ length: n }, (_, i) => lead(i)), runs: [] }));
  return dir;
}

const get = (h: CollectorHost, path: string, query: [string, string][] = []): Promise<{ status: number; body: Record<string, unknown> }> =>
  h.route({ method: "GET", path: ["v1", "collector", ...path.split("/").filter(Boolean)], query, body: null } satisfies RouteCall) as never;
const post = (h: CollectorHost, path: string, body: unknown, query: [string, string][] = []): Promise<{ status: number; body: Record<string, unknown> }> =>
  h.route({ method: "POST", path: ["v1", "collector", ...path.split("/").filter(Boolean)], query, body } satisfies RouteCall) as never;

/** How late the main thread's timers ran (ms, the worst) while `f` went: a busy thread runs them late. */
async function lagDuring(f: () => Promise<void>): Promise<number> {
  let worst = 0;
  let last = performance.now();
  const t = setInterval(() => {
    const now = performance.now();
    worst = Math.max(worst, now - last - 5);
    last = now;
  }, 5);
  try {
    await f();
  } finally {
    clearInterval(t);
  }
  return worst;
}

const hosts: CollectorHost[] = [];
afterAll(async () => {
  for (const h of hosts) await h.stop();
});

describe("Collector on its own thread", () => {
  it("answers as on the main thread: the view, a change, Persons asked from the main thread, a message Persons sent", async () => {
    const dir = dataDir(3);
    const asked: string[] = [];
    let sent: ((e: SentEvent) => void) | null = null;
    const fake = fakePersons({ channels: [{ id: "g1", kind: "gmail", label: "Gmail", account: "me@x.com", connected: true }] });
    // every call counted, on this (the main) thread
    const persons = new Proxy(fake, {
      get: (t, k: string) => {
        if (k === "onSent") return (cb: (e: SentEvent) => void) => ((sent = cb), () => (sent = null));
        const v = (t as unknown as Record<string, unknown>)[k];
        return typeof v === "function" ? (...a: unknown[]) => (asked.push(k), (v as (...x: unknown[]) => unknown).apply(t, a)) : v;
      },
    }) as PersonsBridge;
    const changes: number[] = [];
    const h = startCollectorHost({ dir, offline: true, persons, changed: () => changes.push(Date.now()), log: () => {} });
    hosts.push(h);
    await h.ready;
    expect(h.where()).toBe("thread");
    const v = (await get(h, "")).body;
    expect((v.creators as unknown[]).length).toBe(3);
    // canSend: Persons' connections, asked synchronously from the worker
    expect(v.canSend).toBe(true);
    expect(asked).toContain("channels");
    const s = await post(h, "settings", { query: "anime" });
    expect((s.body.settings as { query: string }).query).toBe("anime");
    expect(((await get(h, "")).body.settings as { query: string }).query).toBe("anime");
    // a message Persons sent: the lead moves to Sent there, and the change comes here
    sent!({ kind: "gmail", peer: "creator1@mail.com", at: T0, person: null, socials: [], emails: [], place: "spokpay", placeLabel: "SpokPay" });
    await Bun.sleep(400);
    const after = (await get(h, "")).body;
    expect((after.creators as { id: string; sent: boolean }[]).find((r) => r.id.endsWith(":id1"))?.sent).toBe(true);
    expect(changes.length).toBeGreaterThan(0);
    // a route it doesn't have, as before
    expect((await get(h, "nope")).status).toBe(404);
    // stopping writes what wasn't on disk yet
    await h.stop();
    expect(JSON.parse(readFileSync(join(dir, "state.json"), "utf8")).settings.query).toBe("anime");
  });

  it("the window's delta=1: the whole view once, then only what changed, then nothing", async () => {
    const h = startCollectorHost({ dir: dataDir(50), offline: true, persons: "fake", changed: () => {}, log: () => {} });
    hosts.push(h);
    const full = (await get(h, "", [["delta", "1"]])).body;
    expect((full.creators as unknown[]).length).toBe(50);
    const d = (await post(h, "restrict", { id: "youtube:id0", restricted: true }, [["delta", "1"], ["have", full.tag as string]])).body;
    expect(d.base).toBe(full.tag);
    expect((d.rows as { id: string; restricted: boolean }[]).map((r) => [r.id, r.restricted])).toEqual([["youtube:id0", true]]);
    expect((await get(h, "", [["delta", "1"], ["have", d.tag as string]])).body).toMatchObject({ same: true });
  });

  it("keeps Hub's main thread free while it builds views of 2,000 leads and saves them (on the main thread it doesn't)", async () => {
    const work = async (h: CollectorHost): Promise<void> => {
      await h.ready;
      // the window's first look, then a change and a look, again and again (each change: every row checked, a save)
      let tag = "";
      for (let i = 0; i < 6; i++) {
        const v = (await get(h, "", [["delta", "1"], ["have", tag]])).body;
        tag = v.tag as string;
        await post(h, "settings", { query: `term ${i}` }, [["delta", "1"], ["have", tag]]);
        await post(h, "restrict", { id: `youtube:id${i * 3}`, restricted: true });
        await Bun.sleep(1);
      }
    };
    const there = startCollectorHost({ dir: dataDir(2000), offline: true, persons: "fake", changed: () => {}, log: () => {} });
    hosts.push(there);
    const onThread = await lagDuring(() => work(there));
    const here = startCollectorHost({ dir: dataDir(2000), offline: true, persons: "fake", changed: () => {}, log: () => {}, thread: false });
    hosts.push(here);
    const onMain = await lagDuring(() => work(here));
    console.log(`main thread's worst delay: ${onThread.toFixed(0)} ms with the engine on its thread, ${onMain.toFixed(0)} ms with it on the main thread`);
    expect(there.where()).toBe("thread");
    expect(onThread).toBeLessThan(150);
    expect(onThread * 3).toBeLessThan(onMain);
  }, 60_000);
});
