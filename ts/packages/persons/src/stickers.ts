// Discord's Lottie stickers (format 3) as pictures: their animation's JSON (public, on Discord's CDN) is downloaded
// once and drawn as a still PNG (lottie.ts), kept in <dir>/stickers/<id>.png for good. The chat (and the phone, as a
// sticker file) asks the `sticker` route for it; when it can't be had the chat keeps the sticker's name chip.
import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** A sticker id as Discord makes them (a snowflake): nothing else reaches a path or a URL. */
export const isStickerId = (id: string): boolean => /^\d{5,25}$/.test(id);

/** The route a Lottie sticker's picture is asked from (the engine's `GET sticker`). */
export const lottieStickerRoute = (id: string, name: string): string => `/v1/persons/sticker?id=${encodeURIComponent(id)}&name=${encodeURIComponent(name)}`;

/** The JSON's largest size taken (Discord's are 50-500 KB). */
const MAX_JSON = 4 << 20;
/** How long a sticker that couldn't be had isn't asked for again (a network that was down comes back). */
const RETRY_MS = 10 * 60_000;

export interface StickerOptions {
  /** No network (the screenshot rigs): only pictures already drawn. */
  offline?: boolean;
  /** For the tests. */
  fetch?: (url: string) => Promise<Response>;
  render?: (json: string) => Promise<Uint8Array | null>;
}

const pending = new Map<string, Promise<string | null>>();
const failed = new Map<string, number>();

/** A Lottie sticker's picture on disk (drawn the first time it's asked for); null when it can't be had. */
export function lottieStickerFile(dir: string, id: string, o: StickerOptions = {}): Promise<string | null> {
  if (!isStickerId(id)) return Promise.resolve(null);
  const file = join(dir, "stickers", `${id}.png`);
  if (existsSync(file)) return Promise.resolve(file);
  const key = `${dir}\0${id}`;
  if (o.offline || (failed.get(key) ?? 0) > Date.now()) return Promise.resolve(null);
  let p = pending.get(key);
  if (!p) {
    p = draw(file, id, o)
      .catch((e: unknown) => {
        console.warn(`persons: sticker ${id} couldn't be drawn: ${e instanceof Error ? e.message : String(e)}`);
        return null;
      })
      .then((f) => {
        if (!f) failed.set(key, Date.now() + RETRY_MS);
        return f;
      })
      .finally(() => pending.delete(key));
    pending.set(key, p);
  }
  return p;
}

async function draw(file: string, id: string, o: StickerOptions): Promise<string | null> {
  const get = o.fetch ?? ((u: string) => fetch(u, { redirect: "error", signal: AbortSignal.timeout(30_000) }));
  const res = await get(`https://cdn.discordapp.com/stickers/${id}.json`);
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`HTTP ${res.status}`);
  }
  if (Number(res.headers.get("content-length") ?? 0) > MAX_JSON) throw new Error("too large");
  const json = await res.text();
  if (json.length > MAX_JSON) throw new Error("too large");
  const png = await (o.render ?? (async (j: string) => (await import("./lottie.ts")).lottiePng(j)))(json);
  if (!png) return null;
  await mkdir(join(file, ".."), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, png, { mode: 0o600 });
  await rename(tmp, file);
  return file;
}
