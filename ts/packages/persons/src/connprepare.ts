// What makes this PC ready for Discord through the MacBook, run by scripts/connections-prepare.ts with Hub stopped and
// before the new version is installed: connmigrate.ts takeDiscord, with nothing else able to start Hub meanwhile.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { notPrepared, registryFile } from "@harbor/connections";
import { lock, proc } from "@harbor/os";
import { discordCacheFile, type StoredConversation } from "./conn/discord-core.ts";
import { BACKUP, openRegistry, readBackup, takeDiscord, type Wrote } from "./connmigrate.ts";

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

const messagesIn = (file: string): string[] =>
  existsSync(file)
    ? Object.entries((JSON.parse(readFileSync(file, "utf8")) as { conversations: Record<string, StoredConversation> }).conversations).flatMap(([peer, c]) => c.messages.map((m) => `${peer}:${m.id}`))
    : [];

/**
 * Why this PC isn't ready for the new version, null when it is: connections.json lists no Discord, the backup is whole,
 * and the migration, run on a copy that's deleted after, gives back every Discord connection and message in it.
 */
export function notReady(dir: string, connections: string): string | null {
  const why = notPrepared(dir);
  if (why) return why;
  const backup = join(connections, BACKUP);
  const was = readBackup(backup);
  if (was === null) return "There's no backup of the connections: run connections-prepare.ts with Hub stopped first";
  if (was === "damaged") return "The backup of the connections isn't what was written. Don't change anything: look at it first";
  const root = mkdtempSync(join(tmpdir(), "hub-connections-check-"));
  try {
    const at = { dir: join(root, "persons"), connections: join(root, "connections") };
    mkdirSync(at.dir);
    mkdirSync(join(at.connections, BACKUP), { recursive: true });
    const copy = (from: string, to: string, names: (n: string) => boolean): void => {
      for (const f of readdirSync(from, { withFileTypes: true })) if (f.isFile() && names(f.name)) copyFileSync(join(from, f.name), join(to, f.name));
    };
    copy(dir, at.dir, (n) => ["connections.json", "data.json", "audio.json", "agents.json"].includes(n) || n.startsWith("discord-cache"));
    copy(backup, join(at.connections, BACKUP), () => true);
    // (once migrated, chats go on changing: then it's only whether each connection is there)
    const done = existsSync(registryFile(connections));
    if (done) copyFileSync(registryFile(connections), registryFile(at.connections));
    const { registry } = openRegistry(at.dir, at.connections);
    for (const m of was.connections.filter((x) => x.kind === "discord")) {
      const r = registry.runtime(m.id);
      if (!r) return `The Discord connection ${m.id} wouldn't come back`;
      if (done) continue;
      const have = new Set(messagesIn(join(at.dir, discordCacheFile(r.id))));
      if (messagesIn(join(backup, discordCacheFile(m.id))).some((x) => !have.has(x))) return `Chats of the Discord connection ${m.id} wouldn't all come back`;
    }
    return null;
  } catch (e) {
    return `The migration couldn't be done from here: ${e instanceof Error ? e.message : String(e)}`;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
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
    const why = notReady(o.dir, o.connections);
    if (why) throw new Error(why);
    return taken;
  } finally {
    held.release();
  }
}
