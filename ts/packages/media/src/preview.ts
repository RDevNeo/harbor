// Previews of local files that aren't plain pictures (a composer's attachments, a message's files): a video's or audio file's
// length (ffprobe), a still of a video or of a picture sharp can't read, such as BMP or HEIC (ffmpeg), and a PDF's
// first page and page count (poppler's pdftoppm / pdfinfo; without pdfinfo the page objects are counted). Stills go
// into the media cache, keyed by the file's path, size and mtime. Every answer is null when the tool isn't installed
// (Windows and macOS often lack them) or can't read the file: its type's icon is shown instead.
// The files are strangers': two tools at a time, each with a time limit, its output size capped, only ever given a full
// path (never read as an option or a URL), and ffmpeg opens nothing but files.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { cacheDir } from "./media.ts";

/** Tools running, and those that wait their turn. */
const AT_ONCE = 2;
let running = 0;
const waiting: (() => void)[] = [];

/** A tool's output (stdout) when it exits 0 within `ms`, else null (missing, failed or too slow). */
async function output(cmd: string[], ms: number): Promise<string | null> {
  if (!Bun.which(cmd[0]!)) return null;
  if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  else running++;
  try {
    return await run(cmd, ms);
  } finally {
    // The next one takes this one's place.
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

async function run(cmd: string[], ms: number): Promise<string | null> {
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
  } catch {
    return null;
  }
  const timer = setTimeout(() => proc.kill("SIGKILL"), ms);
  const text = await new Response(proc.stdout as ReadableStream).text().catch(() => "");
  const code = await proc.exited;
  clearTimeout(timer);
  return code === 0 ? text : null;
}

/** Where a still of `file` goes (null: the file isn't there). */
function stillPath(file: string, what: string): string | null {
  if (!isAbsolute(file)) return null;
  try {
    const m = statSync(file);
    if (!m.isFile()) return null;
    const key = createHash("sha256").update(`${what}|${file}|${m.size}|${Math.floor(m.mtimeMs)}`).digest("hex").slice(0, 20);
    return join(cacheDir(), "previews", `${key}.jpg`);
  } catch {
    return null;
  }
}

const nonEmpty = (f: string): boolean => {
  try {
    return statSync(f).size > 0;
  } catch {
    return false;
  }
};

/** What ffmpeg may open: a "video" that is a playlist can't make it fetch anything. */
const FILES_ONLY = "file";

/** A media file's length in seconds (ffprobe), or null. */
export async function duration(file: string): Promise<number | null> {
  if (!isAbsolute(file)) return null;
  const out = await output(["ffprobe", "-v", "error", "-protocol_whitelist", FILES_ONLY, "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", "--", file], 10_000);
  const n = Number.parseFloat(out?.trim() ?? "");
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Stills being made, by where they go: asked for twice at once, each is made once. */
const making = new Map<string, Promise<string | null>>();

function once(out: string, make: () => Promise<string | null>): Promise<string | null> {
  const going = making.get(out);
  if (going) return going;
  const p = make().finally(() => making.delete(out));
  making.set(out, p);
  return p;
}

/** A JPEG still of a video (half a second in, else its first frame) or of a picture ffmpeg reads, at most `px` wide. */
export async function still(file: string, px = 640): Promise<string | null> {
  const out = stillPath(file, `still${px}`);
  if (!out) return null;
  if (existsSync(out)) return out;
  if (!Bun.which("ffmpeg")) return null;
  return once(out, () => makeStill(file, out, px));
}

async function makeStill(file: string, out: string, px: number): Promise<string | null> {
  mkdirSync(join(cacheDir(), "previews"), { recursive: true });
  const part = out.replace(/\.jpg$/, ".part.jpg");
  for (const at of ["0.5", "0"]) {
    const ok = await output(["ffmpeg", "-v", "error", "-nostdin", "-y", "-protocol_whitelist", FILES_ONLY, "-ss", at, "-i", file, "-frames:v", "1", "-vf", `scale='min(${px},iw)':-2`, "-q:v", "4", part], 20_000);
    if (ok !== null && nonEmpty(part)) {
      renameSync(part, out);
      return out;
    }
  }
  rmSync(part, { force: true });
  return null;
}

/** A JPEG of a PDF's first page, at most `px` on its long side (pdftoppm), or null. */
export async function pdfPage(file: string, px = 480): Promise<string | null> {
  const out = stillPath(file, `pdf${px}`);
  if (!out) return null;
  if (existsSync(out)) return out;
  if (!Bun.which("pdftoppm")) return null;
  return once(out, () => makePage(file, out, px));
}

async function makePage(file: string, out: string, px: number): Promise<string | null> {
  mkdirSync(join(cacheDir(), "previews"), { recursive: true });
  const base = out.replace(/\.jpg$/, ".part");
  const ok = await output(["pdftoppm", "-f", "1", "-l", "1", "-singlefile", "-jpeg", "-scale-to", String(px), "--", file, base], 20_000);
  const made = `${base}.jpg`;
  if (ok !== null && nonEmpty(made)) {
    renameSync(made, out);
    return out;
  }
  rmSync(made, { force: true });
  return null;
}

/** The page count a PDF's text gives when nothing parses it: its `/Type /Page` objects (not `/Pages`). Compressed
 *  object streams hide them: 0 then. */
export function countPages(pdf: string): number {
  return pdf.match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0;
}

/** A PDF larger than this isn't read to count its pages. */
const COUNT_MAX = 50 * 2 ** 20;

/** A PDF's page count (pdfinfo, else its page objects counted), or null. */
export async function pdfPages(file: string): Promise<number | null> {
  if (!isAbsolute(file)) return null;
  const info = await output(["pdfinfo", "--", file], 10_000);
  const m = info?.match(/^Pages:\s+(\d+)/m);
  if (m) return Number(m[1]);
  try {
    if ((await stat(file)).size > COUNT_MAX) return null;
    const n = countPages((await readFile(file)).toString("latin1"));
    return n > 0 ? n : null;
  } catch {
    return null;
  }
}
