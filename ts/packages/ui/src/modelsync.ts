/** What `syncRows` changes: slint-ui's ArrayModel. */
export interface Rows<T> {
  readonly length: number;
  rowData(i: number): T | undefined;
  setRowData(i: number, v: T): void;
  remove(i: number, n: number): void;
  splice(i: number, del: number, ...add: T[]): void;
}

/**
 * Keeps a model's rows equal to `next`, touching only what changed: the rows both start with and end with stay as
 * they are, and only the ones between are set, put in or taken out. Rows that come in above the others (a page of
 * earlier cards, the rest of a chat's page after its first frame, a chat new in the sidebar) are put in, so the
 * window keeps the rows below as they are drawn instead of filling each of them anew.
 */
export function syncRows<T>(model: Rows<T>, next: readonly T[], same: (a: T, b: T) => boolean = (a, b) => a === b): void {
  const old = model.length;
  const n = next.length;
  const eq = (i: number, j: number): boolean => {
    const a = model.rowData(i);
    return a !== undefined && same(a, next[j] as T);
  };
  let pre = 0;
  while (pre < old && pre < n && eq(pre, pre)) pre++;
  let suf = 0;
  while (suf < old - pre && suf < n - pre && eq(old - 1 - suf, n - 1 - suf)) suf++;
  const from = old - pre - suf;
  const to = n - pre - suf;
  const both = Math.min(from, to);
  for (let i = pre; i < pre + both; i++) if (!eq(i, i)) model.setRowData(i, next[i] as T);
  if (from > to) model.remove(pre + both, from - to);
  else if (to > from) model.splice(pre + both, 0, ...next.slice(pre + both, pre + to));
}

/** The positions (in `seq`) of a longest rising run of its numbers; those under 0 are left out. */
function rising(seq: readonly number[]): Set<number> {
  const ends: number[] = []; // the position each run of that length ends at, its number the lowest possible
  const from = new Array<number>(seq.length).fill(-1);
  seq.forEach((v, i) => {
    if (v < 0) return;
    let lo = 0;
    let hi = ends.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((seq[ends[mid]!] as number) < v) lo = mid + 1;
      else hi = mid;
    }
    from[i] = lo > 0 ? ends[lo - 1]! : -1;
    ends[lo] = i;
  });
  const out = new Set<number>();
  for (let i = ends.at(-1) ?? -1; i >= 0; i = from[i]!) out.add(i);
  return out;
}

/**
 * `syncRows` by each row's key: a row that's still there keeps its place in the window (set only when it changed),
 * wherever others come in or go. `syncRows` goes by place: with a row gone at the top and one new at the end, every
 * row drawn becomes the next one. `keys` are the model's as this left them ([] for an empty model), kept by the caller.
 */
export function syncKeyed<T>(model: Rows<T>, keys: string[], next: readonly T[], nextKeys: readonly string[], same: (a: T, b: T) => boolean = (a, b) => a === b): void {
  // a key that comes twice: the second is its own
  const times = new Map<string, number>();
  const want = nextKeys.map((k) => {
    const n = times.get(k) ?? 0;
    times.set(k, n + 1);
    return n ? `${k}\0${n}` : k;
  });
  const place = new Map(want.map((k, i) => [k, i]));
  const stay = rising(keys.map((k) => place.get(k) ?? -1));
  for (let i = keys.length - 1; i >= 0; i--) {
    if (stay.has(i)) continue;
    let from = i;
    while (from > 0 && !stay.has(from - 1)) from--;
    model.remove(from, i - from + 1);
    keys.splice(from, i - from + 1);
    i = from;
  }
  for (let i = 0; i < want.length; i++) {
    if (keys[i] === want[i]) {
      const row = model.rowData(i);
      if (row === undefined || !same(row, next[i] as T)) model.setRowData(i, next[i] as T);
      continue;
    }
    let to = i + 1;
    while (to < want.length && want[to] !== keys[i]) to++;
    model.splice(i, 0, ...next.slice(i, to));
    keys.splice(i, 0, ...want.slice(i, to));
    i = to - 1;
  }
}

/**
 * Two model rows hold the same values: plain data compared field by field, and pixel buffers (a decoded picture's
 * `data`, any typed array or ArrayBuffer) by identity only. Never serialises a row: a `JSON.stringify` of a row
 * that holds a decoded picture writes every byte of it as text (≈8 MB and half a second for one 296×640
 * screenshot), so a chat with a few pictures froze the window for good, each redraw taking seconds.
 */
export function sameRow(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b) || a instanceof ArrayBuffer || b instanceof ArrayBuffer) return false;
  if (depth > 32) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const y = b as unknown[];
    if (a.length !== y.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameRow(a[i], y[i], depth + 1)) return false;
    return true;
  }
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  if (keys.length !== Object.keys(y).length) return false;
  for (const k of keys) if (!Object.hasOwn(y, k) || !sameRow(x[k], y[k], depth + 1)) return false;
  return true;
}
