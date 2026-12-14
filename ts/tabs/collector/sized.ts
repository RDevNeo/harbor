// Collector's pictures for the phone at the size it shows them (GET v1/collector/avatar?id=…&max=N): a lead's picture
// or a video thumbnail, at most N px on its longer side (persons' shrink: JPEG, WebP with transparency). On 3G/4G a
// list of leads asked for each picture whole (median 25 KB, a tenth over 190 KB, some 4 MB, in base64). Each size is
// resized once and kept in `avatars-sized/` (an empty file: the picture is already that small, it goes as it is), made
// again when the picture is newer; the folder is kept under MAX_BYTES, the least recently written going first.
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { maxPx, shrink, sniff } from "../../packages/persons/src/avatars.ts";
import { err, ok, type Reply } from "../../packages/net/src/http.ts";

export const MAX_BYTES = 200 << 20;
let writes = 0;

type Pic = { type: string; data: string };

const asPic = (b: Buffer): Pic => ({ type: sniff(b), data: b.toString("base64") });

/** The picture `key` (in `src`, `<key>.img`) at most `max` px, kept in `dir` as `<id>-<max>`; null: there's none. */
export async function sizedPicture(src: string, dir: string, id: string, key: string, max: number): Promise<Pic | null> {
  const from = join(src, `${key}.img`);
  const kept = join(dir, `${id}-${max}`);
  const [o, k] = await Promise.all([stat(from).catch(() => null), stat(kept).catch(() => null)]);
  if (!o) return null;
  if (k && k.mtimeMs >= o.mtimeMs) {
    try {
      return asPic(await readFile(k.size > 0 ? kept : from));
    } catch {
      // gone meanwhile: made again below
    }
  }
  let b: Buffer;
  try {
    b = await readFile(from);
  } catch {
    return null;
  }
  const out = await shrink(b, max);
  const bytes = out ? Buffer.from(out.data, "base64") : Buffer.alloc(0);
  try {
    await mkdir(dir, { recursive: true });
    const tmp = `${kept}.${process.pid}.tmp`;
    await writeFile(tmp, bytes);
    await rename(tmp, kept);
    if (++writes % 100 === 1) void trim(dir, MAX_BYTES);
  } catch {
    // not kept (read-only data, a full disk): still answered
  }
  return out ?? asPic(b);
}

/** `dir` over `max` back to three quarters of it, the oldest first. */
export async function trim(dir: string, max: number): Promise<void> {
  try {
    const names = await readdir(dir);
    const fs = (await Promise.all(names.map(async (n) => ({ f: join(dir, n), s: await stat(join(dir, n)).catch(() => null) })))).filter((x) => x.s?.isFile());
    let total = fs.reduce((t, x) => t + (x.s?.size ?? 0), 0);
    if (total <= max) return;
    fs.sort((a, b) => (a.s?.mtimeMs ?? 0) - (b.s?.mtimeMs ?? 0));
    for (const x of fs) {
      if (total <= (max * 3) / 4) break;
      total -= x.s?.size ?? 0;
      await unlink(x.f).catch(() => {});
    }
  } catch {
    // no folder yet
  }
}

/** GET v1/collector/avatar?id=<key>[-<rev>][&max=N]: a lead's picture from the cache (`avatars`), whole or at most N px
 *  (kept in `sized`). Answered on Hub's main thread when the engine runs on its own (host.ts): resizing uses sharp. */
export async function avatarReply(avatars: string, sized: string, id: string, maxQ: string): Promise<Reply> {
  // (a picture replaced at its address has when after its key: the phone keeps pictures by id)
  const key = id.match(/^([0-9a-f]{20})(?:-[0-9a-z]+)?$/)?.[1];
  if (!key) return err(400, "bad id");
  // max=: at most that many px on its longer side (the phone's lists and detail), resized once and kept
  const max = maxPx(maxQ);
  if (max !== null) {
    const r = await sizedPicture(avatars, sized, id, key, max);
    return r ? ok(r) : err(404, "no picture");
  }
  try {
    const bytes = await readFile(join(avatars, `${key}.img`));
    return ok({ type: sniff(bytes), data: bytes.toString("base64") });
  } catch {
    return err(404, "no picture");
  }
}
