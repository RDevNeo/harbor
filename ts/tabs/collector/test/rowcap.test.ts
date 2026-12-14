// The lists' rows are capped (ROWS_MAX), but never at the cost of a lead that isn't Restricted, and the counts are over every lead.
import { describe, expect, test } from "bun:test";
import { defaultData, listOf, type CreatorRecord } from "../lib/types.ts";
import { buildView, listedCreators } from "../view.ts";

const lead = (i: number, extra: Partial<CreatorRecord> = {}): CreatorRecord =>
  ({ platform: "youtube", platform_id: `c${i}`, name: `C${i}`, url: `https://youtube.com/channel/c${i}`, ...extra }) as unknown as CreatorRecord;

describe("listedCreators / counts with more leads than the cap", () => {
  // 2,500 leads, oldest first: 400 old ones in Sent / No Contact / Big Dogs / Approved / Available, then 2,100 Restricted.
  const d = defaultData();
  const at = "2026-11-01T00:00:00.000Z";
  for (let i = 0; i < 400; i++) {
    const kind = i % 5;
    d.creators.push(
      lead(i, kind === 0 ? { contacted: { at, via: "gmail" } } : kind === 1 ? { nocontact: at } : kind === 2 ? { bigdogs: at } : kind === 3 ? { approved: { at, to: "list", person: null } } : {}) as CreatorRecord,
    );
  }
  for (let i = 400; i < 2500; i++) d.creators.push(lead(i, { restricted: true }));

  test("counts match the data; every lead that isn't Restricted is a row; newest first", () => {
    const v = buildView(d, 1, { sources: [], sessions: [], canSend: false, updates: {}, seq: 0 }, () => null, Date.parse("2026-12-14T00:00:00Z")) as {
      counts: Record<string, number>;
      creators: { id: string; restricted: boolean }[];
    };
    expect(v.counts).toEqual({ sent: 80, nocontact: 80, bigdogs: 80, approved: 80, available: 80, restricted: 2100 });
    const ids = new Set(v.creators.map((r) => r.id));
    for (const c of d.creators) if (listOf(c) !== "restricted") expect(ids.has(`youtube:${c.platform_id}`)).toBe(true);
    expect(v.creators.length).toBe(2000);
    expect(v.creators.filter((r) => r.restricted).length).toBe(1600);
    // the same set and order as listedCreators (engine.ts's rows, windowView / phone deltas), newest first
    const listed = listedCreators(d);
    expect(v.creators.map((r) => r.id)).toEqual(listed.map((c) => `youtube:${c.platform_id}`));
    expect(listed[0]!.platform_id).toBe("c2499");
    expect(listed.at(-1)!.platform_id).toBe("c0");
    // the Restricted kept are the newest ones
    expect(listed.some((c) => c.platform_id === "c900")).toBe(true);
    expect(listed.some((c) => c.platform_id === "c899")).toBe(false);
  });

  test("more non-Restricted leads than the cap: all of them, no Restricted", () => {
    const e = defaultData();
    for (let i = 0; i < 2100; i++) e.creators.push(lead(i));
    for (let i = 2100; i < 2200; i++) e.creators.push(lead(i, { restricted: true }));
    const listed = listedCreators(e);
    expect(listed.length).toBe(2100);
    expect(listed.every((c) => !c.restricted)).toBe(true);
  });
});
