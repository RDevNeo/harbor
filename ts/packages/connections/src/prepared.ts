// Whether this PC can take this version: its connections.json must list no Discord. An older Hub signs in to the ones it
// finds there, and one is put back by itself when a new version doesn't start, before any of the new one's code can run.
// So the running Hub's check of a new build (it loads it once, `smoke-bundle`, before installing it) fails until
// scripts/connections-prepare.ts has been run with Hub stopped. Read only, and loads nothing else.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Why this version can't be installed here, null when it can. A file an older Hub can't read gives it no Discord. */
export function notPrepared(personsDir: string): string | null {
  const file = join(personsDir, "connections.json");
  if (!existsSync(file)) return null;
  let list: unknown;
  try {
    list = (JSON.parse(readFileSync(file, "utf8")) as { connections?: unknown } | null)?.connections;
  } catch {
    return null;
  }
  const left = Array.isArray(list) && list.some((c) => (c as { kind?: unknown } | null)?.kind === "discord");
  return left ? "connections.json still lists Discord: quit Hub and run packages/persons/scripts/connections-prepare.ts first (packages/connections/README.md)" : null;
}
