// Files that a power cut can't leave empty, short or undone: what's in one is on disk before its name is, and its name
// before anything that counts on it changes. Used where one file is changed only because another is safe.
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { platform } from "@harbor/os";

/** Everything here that changes the disk (tests look at each call, and cut the power at any of them). */
export const disk = {
  write: (file: string, data: string | Uint8Array): void => writeFileSync(file, data, { mode: 0o600 }),
  rename: (from: string, to: string): void => renameSync(from, to),
  mkdir: (dir: string): void => void mkdirSync(dir, { recursive: true, mode: 0o700 }),
  sync: (path: string, dir: boolean): void => {
    const fd = openSync(path, dir ? "r" : "r+");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  },
};

/** A folder's names. (Windows has no such call; a few file systems refuse it for folders.) */
function syncDir(dir: string): void {
  if (platform() === "win32") return;
  try {
    disk.sync(dir, true);
  } catch (e) {
    if (!["EINVAL", "ENOTSUP"].includes((e as { code?: string }).code ?? "")) throw e;
  }
}

/** The folder, there for good: its name and its parent's too, also when a run that was stopped made them. */
export function durableDir(dir: string): void {
  disk.mkdir(dir);
  for (const d of [dirname(dir), dirname(dirname(dir))]) syncDir(d);
}

export function writeDurable(file: string, data: string | Uint8Array): void {
  const tmp = `${file}.${process.pid}.tmp`;
  disk.write(tmp, data);
  disk.sync(tmp, false);
  disk.rename(tmp, file);
  syncDir(dirname(file));
}

/** A file that's there, on disk as it is: a run that was stopped may have written it. */
export function makeDurable(file: string): void {
  disk.sync(file, false);
  syncDir(dirname(file));
}

/** `file` has `text`, on disk: written only when it doesn't have it yet. */
export function keepDurable(file: string, text: string): void {
  if (existsSync(file) && readFileSync(file, "utf8") === text) makeDurable(file);
  else writeDurable(file, text);
}
