// What makes this PC ready for Discord through the MacBook, run by scripts/connections-prepare.ts with Hub stopped and
// before the new version is installed: connmigrate.ts takeDiscord, with nothing else able to start Hub meanwhile.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { notPrepared } from "@harbor/connections";
import { lock, proc } from "@harbor/os";
import { takeDiscord, type Wrote } from "./connmigrate.ts";

export interface PrepareOptions {
  /** <hub data>/persons and <hub data>/connections. */
  dir: string;
  connections: string;
  /** Hub's one-per-session lock (@harbor/store single.lockPath): held all along, so Hub can't start. */
  lockPath: string;
  /** Where Hub is installed: its starting.json names the process that runs it. */
  installDir: string;
  wrote?: Wrote;
}

/** The process that last started Hub, when it still runs: the lock could be another session's. */
function runningHub(installDir: string): number | null {
  const file = join(installDir, "starting.json");
  if (!existsSync(file)) return null;
  const pid = (JSON.parse(readFileSync(file, "utf8")) as { pid?: unknown }).pid;
  return typeof pid === "number" && pid > 1 && proc.running(pid) ? pid : null;
}

/** The Discord connections taken out ([] when that was done already). Throws, with nothing changed, when Hub isn't stopped. */
export function prepare(o: PrepareOptions): string[] {
  if (!existsSync(join(o.dir, "connections.json"))) throw new Error("There's no connections.json there: is that Hub's data?");
  const held = lock.hold(o.lockPath, false);
  if (held === null) throw new Error("Hub is running: quit it first. Nothing was changed.");
  if (held === undefined) throw new Error("Hub's lock can't be taken here, so Hub can't be kept from starting. Nothing was changed.");
  try {
    const pid = runningHub(o.installDir);
    if (pid !== null) throw new Error(`Hub still runs (process ${pid}): quit it first. Nothing was changed.`);
    const taken = takeDiscord(o.dir, o.connections, o.wrote).map((m) => m.id);
    const why = notPrepared(o.dir);
    if (why) throw new Error(why);
    return taken;
  } finally {
    held.release();
  }
}
