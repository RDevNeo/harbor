// data.json and connections.json in <hub data>/persons. Atomic 0600 writes; edits made elsewhere (the
// migration, a hand edit) are picked up by a watcher, keeping read marks made here (mergeSeen).
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { join } from "node:path";
import { writeDurable } from "@harbor/connections";
import { dataDir } from "@harbor/store";
import { emptyData, normalizeData } from "./model/data.ts";
import { mergeSeen } from "./model/readState.ts";
import { DATA_VERSION, type AppData, type ChannelKind, type SectionId } from "./model/types.ts";
import type { ConnMeta } from "./conn/types.ts";
import type { Outgoing } from "./service.ts";

/** ~/.local/share/hub/persons (HUB_PERSONS_DIR overrides, for the screenshot rig and tests). */
export function personsDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.HUB_PERSONS_DIR || join(dataDir(env), "persons");
}

export function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, file);
}

const KINDS: ChannelKind[] = ["discord", "gmail", "whatsapp", "instagram", "tiktok"];
const SECTIONS: SectionId[] = ["stores", "spokpay", "neobux", "personal"];
/** Creators (gone since data version 9): its logins are Neobux's, which wrote through them (model/neobux.ts). */
const sectionOf = (s: unknown): unknown => (s === "creators" ? "neobux" : s);

export function loadConnections(dir: string): ConnMeta[] {
  try {
    const raw = JSON.parse(readFileSync(join(dir, "connections.json"), "utf8")) as { connections?: unknown };
    const list = Array.isArray(raw.connections) ? raw.connections : [];
    const out: ConnMeta[] = [];
    for (const x of list) {
      if (!x || typeof x !== "object") continue;
      const { id, kind, section: was, also: wasAlso } = x as Record<string, unknown>;
      const section = sectionOf(was);
      const also = Array.isArray(wasAlso) ? wasAlso.map(sectionOf) : wasAlso;
      if (typeof id !== "string" || !/^[\w-]{1,60}$/.test(id)) continue;
      if (!KINDS.includes(kind as ChannelKind) || !SECTIONS.includes(section as SectionId)) continue;
      if (out.some((c) => c.id === id)) continue;
      const more = Array.isArray(also) ? [...new Set(also.filter((s): s is SectionId => SECTIONS.includes(s as SectionId) && s !== section))] : [];
      out.push(more.length ? { id, kind: kind as ChannelKind, section: section as SectionId, also: more } : { id, kind: kind as ChannelKind, section: section as SectionId });
    }
    return out;
  } catch {
    return [];
  }
}

export function saveConnections(dir: string, list: ConnMeta[]): void {
  mkdirSync(dir, { recursive: true });
  writeDurable(join(dir, "connections.json"), `${JSON.stringify({ version: 1, connections: list }, null, 2)}\n`);
}

/** Said of a message Hub was restarted on: nobody knows whether it went. */
export const CUT = "Hub restarted while this was being sent, so it may have gone: check the chat before sending it again.";

/** The messages that hadn't gone, by connection and chat, all as failed: nothing is ever sent again by itself. */
export function loadOutgoing(dir: string): Record<string, Record<string, Outgoing[]>> {
  const out: Record<string, Record<string, Outgoing[]>> = {};
  try {
    const raw = JSON.parse(readFileSync(join(dir, "outgoing.json"), "utf8")) as { outgoing?: Record<string, Record<string, unknown>> };
    for (const [conn, chats] of Object.entries(raw.outgoing ?? {}))
      for (const [peer, list] of Object.entries(chats ?? {})) {
        const ok = (Array.isArray(list) ? (list as Outgoing[]) : []).filter((x) => x && typeof x.key === "string" && typeof x.text === "string" && typeof x.at === "string" && !x.files);
        if (ok.length) (out[conn] ??= {})[peer] = ok.map((x): Outgoing => (x.status === "failed" ? x : { ...x, status: "failed", unsure: true, error: CUT }));
      }
  } catch {
    // none
  }
  return out;
}

export function saveOutgoing(dir: string, outgoing: Record<string, Record<string, Outgoing[]>>): void {
  mkdirSync(dir, { recursive: true });
  writeAtomic(join(dir, "outgoing.json"), `${JSON.stringify({ version: 1, outgoing })}\n`);
}

export class DataFile {
  readonly file: string;
  /** The document as last read from or written to disk (the merge base). */
  private base: AppData | null = null;
  private lastText = "";
  private watcher: FSWatcher | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(readonly dir: string) {
    this.file = join(dir, "data.json");
  }

  load(): AppData {
    mkdirSync(this.dir, { recursive: true });
    let d: AppData;
    if (existsSync(this.file)) {
      const text = readFileSync(this.file, "utf8");
      this.lastText = text;
      let raw: unknown;
      try {
        raw = JSON.parse(text);
        d = normalizeData(raw);
      } catch {
        return (this.base = emptyData());
      }
      // an older version (normalizeData migrated it): the file as it was is kept beside it, then the new one is written,
      // so the migration runs once (a version 7 file → data.before-v8.json; SpokPay's people became its Clients)
      const was = (raw as { version?: unknown } | null)?.version;
      if (typeof was === "number" && was < DATA_VERSION) {
        const backup = join(this.dir, `data.before-v${DATA_VERSION}.json`);
        if (!existsSync(backup)) writeAtomic(backup, text);
        this.base = d;
        this.save(d);
        return d;
      }
    } else d = emptyData();
    this.base = d;
    return d;
  }

  save(d: AppData): void {
    const text = `${JSON.stringify(d, null, 2)}\n`;
    if (text === this.lastText) return;
    mkdirSync(this.dir, { recursive: true });
    writeAtomic(this.file, text);
    this.lastText = text;
    this.base = d;
  }

  /** Calls `onExternal(merged)` when someone else rewrites the file. `current` = the document here now. */
  watch(current: () => AppData | null, onExternal: (d: AppData) => void): void {
    try {
      this.watcher = watch(this.dir, (_ev, name) => {
        if (name !== "data.json") return;
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          let text = "";
          try {
            if (!statSync(this.file).isFile()) return;
            text = readFileSync(this.file, "utf8");
          } catch {
            return;
          }
          if (text === this.lastText) return;
          let remote: AppData;
          try {
            remote = normalizeData(JSON.parse(text));
          } catch {
            return;
          }
          this.lastText = text;
          const here = current();
          const merged = here ? mergeSeen(remote, this.base, here, remote) : remote;
          this.base = remote;
          onExternal(merged);
        }, 150);
      });
    } catch {
      // no watcher (folder missing): edits from elsewhere show after a restart
    }
  }

  close(): void {
    this.watcher?.close();
    this.watcher = null;
    if (this.timer) clearTimeout(this.timer);
  }
}
