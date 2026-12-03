// Discord's built-in (standard) stickers by name: copies kept before stickers had their own field only say
// "[Sticker: Wave]", no id. Discord lists its standard packs publicly (GET /api/v10/sticker-packs, no sign-in): that
// list is read once, kept slim in <dir>/sticker-packs.json and read again weekly, so such a sticker is drawn as the
// sticker of that name. Custom (server) stickers can't be found by name: they stay a chip.
import { readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Sticker } from "./model/types.ts";
import { isStickerId } from "./stickers.ts";

const URL = "https://discord.com/api/v10/sticker-packs";
const MAX_AGE = 7 * 24 * 3600_000;
const RETRY_MS = 60 * 60_000;
const MAX_BYTES = 4 << 20;

type Index = Map<string, Pick<Sticker, "id" | "format">>;

/** Name (any case) → the sticker of that name. A name in several packs ("Wave" is in five) gets the first pack's,
 *  Discord's own order (Wumpus first): it's the same gesture, and the closest a name alone can come. */
export function parseStickerPacks(raw: unknown): Index {
  const out: Index = new Map();
  const packs = (raw as { sticker_packs?: unknown })?.sticker_packs;
  if (!Array.isArray(packs)) return out;
  for (const p of packs) {
    const list = (p as { stickers?: unknown })?.stickers;
    if (!Array.isArray(list)) continue;
    for (const s of list as { id?: unknown; name?: unknown; format_type?: unknown }[]) {
      const id = String(s?.id ?? "");
      const name = typeof s?.name === "string" ? s.name.trim().toLowerCase() : "";
      const format = Number(s?.format_type);
      if (!name || !isStickerId(id) || ![1, 2, 3, 4].includes(format) || out.has(name)) continue;
      out.set(name, { id, format: format as Sticker["format"] });
    }
  }
  return out;
}

export interface PacksOptions {
  offline?: boolean;
  fetch?: (url: string) => Promise<Response>;
  now?: () => number;
}

interface Slot {
  index: Index | null;
  loading: Promise<void> | null;
  failedUntil: number;
}
const slots = new Map<string, Slot>();

const fileOf = (dir: string) => join(dir, "sticker-packs.json");

/** Loads the index (disk, else Discord; again from Discord when it's a week old). Never throws. */
export function loadStickerPacks(dir: string, o: PacksOptions = {}): Promise<void> {
  const slot = slots.get(dir) ?? { index: null, loading: null, failedUntil: 0 };
  slots.set(dir, slot);
  if (slot.loading) return slot.loading;
  const now = o.now ?? Date.now;
  slot.loading = (async () => {
    const file = fileOf(dir);
    let fresh = false;
    if (!slot.index) {
      try {
        const [txt, st] = await Promise.all([readFile(file, "utf8"), stat(file)]);
        slot.index = parseStickerPacks(JSON.parse(txt));
        fresh = now() - st.mtimeMs < MAX_AGE;
      } catch {
        /* none yet */
      }
    } else {
      fresh = await stat(file).then((st) => now() - st.mtimeMs < MAX_AGE, () => false);
    }
    if (fresh || o.offline || slot.failedUntil > now()) return;
    try {
      const get = o.fetch ?? ((u: string) => fetch(u, { redirect: "error", signal: AbortSignal.timeout(15_000) }));
      const res = await get(URL);
      if (!res.ok) {
        await res.body?.cancel();
        throw new Error(`HTTP ${res.status}`);
      }
      const txt = await res.text();
      if (txt.length > MAX_BYTES) throw new Error("too large");
      const index = parseStickerPacks(JSON.parse(txt));
      if (!index.size) throw new Error("no stickers in it");
      slot.index = index;
      // kept slim, in the response's own shape (so it reads back the same way)
      const slim = { sticker_packs: [{ stickers: [...index].map(([name, s]) => ({ id: s.id, name, format_type: s.format })) }] };
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(slim), { mode: 0o600 });
      await rename(tmp, file);
    } catch (e) {
      slot.failedUntil = now() + RETRY_MS;
      console.warn(`persons: Discord's sticker packs couldn't be read: ${e instanceof Error ? e.message : String(e)}`);
    }
  })().finally(() => {
    slot.loading = null;
  });
  return slot.loading;
}

/** The standard sticker of that name, from the index loaded (null when none or not loaded yet). */
export function standardSticker(dir: string, name: string): Pick<Sticker, "id" | "format"> | null {
  return slots.get(dir)?.index?.get(name.trim().toLowerCase()) ?? null;
}

/** For the tests. */
export function forgetStickerPacks(): void {
  slots.clear();
}
