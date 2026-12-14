// The Collector list as the phone reads it, cheap on the PC and on 3G/4G.
//
// - Rows are built once per lead and kept until that lead (or its pictures on disk, or the hour) changes: building
//   1000 rows each time took ~150 ms of Hub's main thread, on every GET and every change's answer.
// - The phone asks with `lean=1` (no PC file paths: it loads pictures by id) and `have=<tag>`, the tag of the view it
//   already has (on its disk). The answer is then {same} when nothing changed, else only the rows that changed (and the
//   order when it moved, History when it changed): one review is a few KB instead of the whole list (2 MB, 350 KB
//   gzipped). A tag the PC no longer remembers (a restart) gets the whole list. Without lean=1 (an old phone, `hub api`)
//   everything is as it was.
// - The PC's window asks the same way with `delta=1` (and `have`): its rows whole (with the picture paths on this PC).
//   The engine runs on a thread of its own, and everything it answers is copied to the window's thread: the whole
//   list each second of a run was ~30 ms of that thread each time.
import type { CreatorRecord } from "./lib/types.ts";
import type { RowView } from "./view.ts";

export interface MemoRow {
  row: RowView;
  /** The row without the PC's file paths (the phone's). */
  lean: Omit<RowView, "avatarPath" | "videos"> & { videos: { url: string; title: string; thumbId: string | null }[] };
  /** Hash of the lean row. */
  hash: string;
  /** Hash of the whole row (the PC window's, picture paths and all). */
  fullHash: string;
}

const h36 = (s: string): string => Bun.hash(s).toString(36);

/** Rows by lead, kept while what they're made of is the same. */
export class RowMemo {
  private readonly memo = new WeakMap<CreatorRecord, { key: string; m: MemoRow }>();

  /** The row of c; `make` builds it when c, its pictures (`pics`) or the hour changed (what a row says of time is in days). */
  get(c: CreatorRecord, pics: string, now: number, make: () => RowView): MemoRow {
    const key = `${Math.floor(now / 3_600_000)}\n${pics}\n${JSON.stringify(c)}`;
    const was = this.memo.get(c);
    if (was && was.key === key) return was.m;
    const row = make();
    const { avatarPath: _a, videos, ...rest } = row;
    const lean = { ...rest, videos: videos.map((v) => ({ url: v.url, title: v.title, thumbId: v.thumbId })) };
    const m = { row, lean, hash: h36(JSON.stringify(lean)), fullHash: h36(JSON.stringify(row)) };
    this.memo.set(c, { key, m });
    return m;
  }
}

interface Sent {
  ids: string[];
  hashes: Map<string, string>;
  history: string;
}

/** Views the phone was given lately, by tag (the newest few: a phone has one at a time, a few phones a few). */
export class PhoneViews {
  private readonly sent = new Map<string, Sent>();
  constructor(private readonly keep = 24) {}

  /**
   * The answer to a phone that has `have` ("" none): `view` is the whole view without its creators, `rows` the lean
   * rows in order. {same, tag} when it has this one; {…view, tag, base, rows: changed, order?, history?} when its tag is
   * remembered; else {…view, tag, creators}.
   */
  answer(view: Record<string, unknown>, rows: MemoRow[], have: string, full = false): Record<string, unknown> {
    const { history, ...rest } = view;
    const historyJson = JSON.stringify(history ?? null);
    const ids = rows.map((r) => r.lean.id);
    const restJson = JSON.stringify(rest);
    const hashOf = (r: MemoRow): string => (full ? r.fullHash : r.hash);
    const rowOf = (r: MemoRow): unknown => (full ? r.row : r.lean);
    const tag = h36(`${full ? "full\n" : ""}${restJson}\n${h36(historyJson)}\n${rows.map((r) => `${r.lean.id} ${hashOf(r)}`).join("\n")}`);
    const fresh: Sent = { ids, hashes: new Map(rows.map((r) => [r.lean.id, hashOf(r)])), history: h36(historyJson) };
    this.remember(tag, fresh);
    if (have && have === tag) return { same: true, tag, rev: view.rev };
    const base = have ? this.sent.get(have) : undefined;
    if (!base) return { ...rest, history, tag, creators: rows.map(rowOf) };
    const changed = rows.filter((r) => base.hashes.get(r.lean.id) !== hashOf(r)).map(rowOf);
    const sameOrder = base.ids.length === ids.length && base.ids.every((x, i) => x === ids[i]);
    return {
      ...rest,
      ...(base.history === fresh.history ? {} : { history }),
      tag,
      base: have,
      rows: changed,
      ...(sameOrder ? {} : { order: ids }),
    };
  }

  private remember(tag: string, s: Sent): void {
    this.sent.delete(tag);
    this.sent.set(tag, s);
    while (this.sent.size > this.keep) {
      const first = this.sent.keys().next().value;
      if (first === undefined) break;
      this.sent.delete(first);
    }
  }
}

/** The whole view again from a phone's copy and a delta answer (what the phone does, for tests). */
export function applyDelta(had: Record<string, unknown> & { creators: { id: string }[] }, d: Record<string, unknown>): Record<string, unknown> {
  if (d.same) return had;
  if (Array.isArray(d.creators)) return d;
  const byId = new Map(had.creators.map((r) => [r.id, r]));
  for (const r of d.rows as { id: string }[]) byId.set(r.id, r);
  const order = (d.order as string[] | undefined) ?? had.creators.map((r) => r.id);
  const { rows: _r, order: _o, base: _b, ...rest } = d;
  return { ...rest, history: "history" in d ? d.history : had.history, creators: order.map((id) => byId.get(id)).filter(Boolean) as { id: string }[] };
}
