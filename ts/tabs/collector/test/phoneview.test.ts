// Collector's list for the phone (phoneview.ts): rows built once per lead, and only what changed since the phone's copy.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, statSync, utimesSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyDelta, PhoneViews, RowMemo, type MemoRow } from "../phoneview.ts";
import { sizedPicture } from "../sized.ts";
import type { CreatorRecord } from "../lib/types.ts";
import type { RowView } from "../view.ts";

const row = (id: string, name: string): RowView =>
  ({ id, name, avatarPath: `/pc/${id}.img`, avatarId: id, videos: [{ url: "u", title: "t", thumbPath: "/pc/t.img", thumbId: "t1" }] }) as unknown as RowView;

describe("RowMemo", () => {
  test("a row is built again only when its lead, its pictures or the hour changed; lean drops the PC's paths", () => {
    const m = new RowMemo();
    const c = { platform: "youtube", platform_id: "a", name: "A" } as unknown as CreatorRecord;
    let built = 0;
    const make = (): RowView => (built++, row("youtube:a", c.name));
    const r1 = m.get(c, "p", 0, make);
    expect(m.get(c, "p", 30_000, make)).toBe(r1);
    expect(built).toBe(1);
    c.name = "B";
    const r2 = m.get(c, "p", 30_000, make);
    expect(built).toBe(2);
    expect(r2.hash).not.toBe(r1.hash);
    m.get(c, "q", 30_000, make);
    // (what a row says of time is in days: a new minute builds nothing)
    m.get(c, "q", 61_000, make);
    expect(built).toBe(3);
    m.get(c, "q", 3_600_000, make);
    expect(built).toBe(4);
    expect(JSON.stringify(r2.lean)).not.toContain("/pc/");
    expect(r2.lean.videos[0]).toEqual({ url: "u", title: "t", thumbId: "t1" });
  });
});

describe("PhoneViews", () => {
  const memo = (rows: RowView[]): MemoRow[] => {
    const m = new RowMemo();
    return rows.map((r) => m.get({ id: r.id, name: r.name } as unknown as CreatorRecord, "", 0, () => r));
  };
  const base = { rev: 1, settings: { sort: "followers-desc" }, history: [{ day: "x" }] };

  test("whole, then same, then only what changed; an unknown tag gets the whole list", () => {
    const pv = new PhoneViews();
    const rows = memo([row("a", "A"), row("b", "B"), row("c", "C")]);
    const full = pv.answer(base, rows, "");
    expect((full.creators as unknown[]).length).toBe(3);
    const tag = full.tag as string;
    expect(pv.answer(base, rows, tag)).toEqual({ same: true, tag, rev: 1 });
    // one changed, one new on top
    const next = memo([row("d", "D"), row("a", "A"), row("b", "B2"), row("c", "C")]);
    const d = pv.answer({ ...base, rev: 2 }, next, tag);
    expect(d.base).toBe(tag);
    expect((d.rows as { id: string }[]).map((r) => r.id)).toEqual(["d", "b"]);
    expect(d.order).toEqual(["d", "a", "b", "c"]);
    expect("history" in d).toBe(false);
    const merged = applyDelta(full as never, d) as { creators: { id: string; name: string }[]; history: unknown; rev: number };
    expect(merged.creators.map((r) => `${r.id}${r.name}`)).toEqual(["dD", "aA", "bB2", "cC"]);
    expect(merged.history).toEqual(base.history);
    expect(merged.rev).toBe(2);
    // the same order: none sent
    const d2 = pv.answer({ ...base, rev: 3, history: [] }, memo([row("d", "D"), row("a", "A9"), row("b", "B2"), row("c", "C")]), d.tag as string);
    expect(d2.order).toBeUndefined();
    expect(d2.history).toEqual([]);
    expect(pv.answer(base, rows, "nope").creators).toBeDefined();
  });

  test("the window's (full): rows whole, picture paths and all; a picture that came is a changed row", () => {
    const pv = new PhoneViews();
    const full = pv.answer(base, memo([row("a", "A"), row("b", "B")]), "", true);
    expect(JSON.stringify(full.creators)).toContain("/pc/a.img");
    // only b's picture path changed: nothing the phone sees, but the window's row is new
    const b2 = { ...row("b", "B"), avatarPath: "/pc/b2.img" } as RowView;
    const d = pv.answer(base, memo([row("a", "A"), b2]), full.tag as string, true);
    expect((d.rows as RowView[]).map((r) => r.avatarPath)).toEqual(["/pc/b2.img"]);
    expect(pv.answer(base, memo([row("a", "A"), b2]), d.tag as string, true)).toMatchObject({ same: true });
    // a phone's tag isn't the window's
    expect(pv.answer(base, memo([row("a", "A"), b2]), pv.answer(base, memo([row("a", "A"), b2]), "").tag as string, true).same).toBeUndefined();
  });

  test("it remembers only the newest few", () => {
    const pv = new PhoneViews(2);
    const t1 = pv.answer({ rev: 1 }, memo([row("a", "A")]), "").tag as string;
    pv.answer({ rev: 2 }, memo([row("a", "A")]), "");
    pv.answer({ rev: 3 }, memo([row("a", "A")]), "");
    expect(pv.answer({ rev: 4 }, memo([row("a", "A")]), t1).creators).toBeDefined();
  });
});

describe("sizedPicture", () => {
  test("resized once and kept; a small one goes as it is; made again when the picture is newer", async () => {
    const sharp = (await import("sharp")).default;
    const dir = mkdtempSync(join(tmpdir(), "coll-sized-"));
    const src = join(dir, "avatars");
    const kept = join(dir, "sized");
    mkdirSync(src);
    const key = "0123456789abcdef0123";
    const big = await sharp({ create: { width: 1200, height: 900, channels: 3, background: { r: 200, g: 30, b: 30 } } }).jpeg({ quality: 95 }).toBuffer();
    writeFileSync(join(src, `${key}.img`), big);
    const a = await sizedPicture(src, kept, key, key, 256);
    expect(a?.type).toBe("image/jpeg");
    const meta = await sharp(Buffer.from(a!.data, "base64")).metadata();
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBe(256);
    expect(existsSync(join(kept, `${key}-256`))).toBe(true);
    expect((await sizedPicture(src, kept, key, key, 256))?.data).toBe(a!.data);
    // a small picture: an empty mark, the picture as it is
    const k2 = "1123456789abcdef0123";
    const small = await sharp({ create: { width: 100, height: 100, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toBuffer();
    writeFileSync(join(src, `${k2}.img`), small);
    expect((await sizedPicture(src, kept, k2, k2, 256))?.data).toBe(small.toString("base64"));
    expect(statSync(join(kept, `${k2}-256`)).size).toBe(0);
    // Update replaced the picture at its address: newer than the kept one, sized again
    writeFileSync(join(src, `${key}.img`), small);
    const later = new Date(Date.now() + 5000);
    utimesSync(join(src, `${key}.img`), later, later);
    expect((await sizedPicture(src, kept, key, key, 256))?.data).toBe(small.toString("base64"));
    expect(readFileSync(join(kept, `${key}-256`)).length).toBe(0);
    expect(await sizedPicture(src, kept, "2223456789abcdef0123", "2223456789abcdef0123", 256)).toBeNull();
  });
});
