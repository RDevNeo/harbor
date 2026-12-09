// Persons, Collector and Routine are one PC's own (Persons' accounts, people and chats; Collector's creators and runs;
// Routine's log): the owner's other PCs have an empty one. A phone signed in with the account calls whichever PC of
// the workspace answers (its first one, or another while that one restarts), so on those PCs these tabs were empty
// (and what the phone logged there landed on the wrong PC). Here a PC whose tab has no data of its own passes its
// owner's phones' calls of that tab to the owner's PC that has it, and that PC takes them from its owner's own PCs
// only (`tabRelayed`).
import type { Call } from "./api.ts";
import type { Reply } from "./http.ts";
import type { Json } from "./wire.ts";

/** A PC of the mesh as the relay needs it. */
export interface RelayPeer {
  id: string;
  name: string;
  online: boolean;
}

/** A tab whose data is one PC's: `GET v1/<id>/<probe>` answers how much it has in `field` (a light call). */
export interface RelayTab {
  id: string;
  probe: string;
  field: string;
}

export const RELAY_TABS: readonly RelayTab[] = [
  { id: "persons", probe: "unread", field: "people" },
  { id: "collector", probe: "unread", field: "creators" },
  { id: "routine", probe: "pending", field: "logged" },
];

export interface TabRelayDeps {
  /** The owner's own PCs of the mesh (ownPc), this one not among them. */
  peers(): RelayPeer[];
  /** One of this PC's own routes, as a call from this PC (its tab's count). */
  here(method: string, path: string): Promise<Reply>;
  /** A call to `peer`'s routes as this PC forwards a phone's (via "phone", the phone's account): its reply. */
  forward(peer: RelayPeer, method: string, path: string[], body: unknown, query: [string, string][], acct: string): Promise<Reply>;
  /** A file the phone sent ahead here (`POST /v1/upload`) sent ahead to `peer` too: its id there, null when it fails. */
  upload?(peer: RelayPeer, id: string): Promise<string | null>;
  now?(): number;
}

/** How long the PC found with the data is kept (asked again after). */
const KEEP_MS = 60_000;
/** How long "no PC has it" is kept, so a call doesn't ask every PC each time. */
const NONE_MS = 20_000;
/** How long this PC's own count is kept (each phone call would read it). */
const LOCAL_MS = 5_000;

/** The relayed tab a call is of (not Persons' agent tools, which are this PC's own chats'); null: none. */
export function relayTab(path: readonly string[]): RelayTab | null {
  if (path[0] !== "v1") return null;
  if (path[1] === "persons" && path[2] === "agent") return null;
  return RELAY_TABS.find((t) => t.id === path[1]) ?? null;
}

/** How much a tab's count answer says it has (0: none, or an older Hub that doesn't say). */
export function countOf(r: Reply | null, field: string): number {
  const n = r !== null && r.status === 200 && typeof r.body === "object" && r.body !== null && !Array.isArray(r.body) ? (r.body as Record<string, Json>)[field] : null;
  return typeof n === "number" ? n : 0;
}

/**
 * Whether a call another PC forwarded may use this PC's tab: a relayed tab's call (not Persons' agent tools) from a
 * phone signed in to this PC's account, through a PC of this PC's owner (`ownPc`: its key and GitHub name). That PC
 * checked the phone's token, as this one would.
 */
export function tabRelayed(call: Pick<Call, "path" | "from">, o: { me: string; ownPc: (peer: string, fp: string) => boolean }): boolean {
  const f = call.from;
  if (f === undefined || relayTab(call.path) === null) return false;
  return f.via === "phone" && o.me !== "" && f.acct === o.me && o.ownPc(f.peer, f.fp ?? "");
}

/** Files a phone sent ahead (`{upload: id}` anywhere in a body), sent ahead to the PC the call goes to. */
async function reupload(v: unknown, to: (id: string) => Promise<string | null>): Promise<unknown> {
  if (Array.isArray(v)) return Promise.all(v.map((x) => reupload(x, to)));
  if (typeof v !== "object" || v === null) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (k === "upload" && typeof x === "string" && x !== "") out[k] = (await to(x)) ?? x;
    else out[k] = await reupload(x, to);
  }
  return out;
}

export class TabRelay {
  private at = new Map<string, { peer: string | null; until: number }>();
  private finding = new Map<string, Promise<RelayPeer | null>>();
  private own = new Map<string, { n: number; until: number }>();

  constructor(private readonly d: TabRelayDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  private async localCount(tab: RelayTab): Promise<number> {
    const t = this.now();
    const was = this.own.get(tab.id);
    if (was !== undefined && was.until > t) return was.n;
    const n = countOf(await this.d.here("GET", `v1/${tab.id}/${tab.probe}`).catch(() => null), tab.field);
    this.own.set(tab.id, { n, until: t + LOCAL_MS });
    return n;
  }

  /** The owner's PC whose `tab` has data (the most), when this one has none; null: none, or this one's. */
  async target(tab: RelayTab, acct: string): Promise<RelayPeer | null> {
    const t = this.now();
    const at = this.at.get(tab.id);
    if (at !== undefined && at.until > t) {
      if (at.peer === null) return null;
      const p = this.d.peers().find((x) => x.id === at.peer && x.online);
      if (p) return p;
    }
    let f = this.finding.get(tab.id);
    if (f === undefined) {
      f = this.find(tab, acct).finally(() => this.finding.delete(tab.id));
      this.finding.set(tab.id, f);
    }
    return f;
  }

  private async find(tab: RelayTab, acct: string): Promise<RelayPeer | null> {
    let best: RelayPeer | null = null;
    let most = 0;
    const asked = await Promise.all(
      this.d.peers().filter((p) => p.online).map(async (p) => {
        try {
          return [p, countOf(await this.d.forward(p, "GET", ["v1", tab.id, tab.probe], null, [], acct), tab.field)] as const;
        } catch {
          return [p, 0] as const;
        }
      }),
    );
    for (const [p, n] of asked)
      if (n > most) {
        best = p;
        most = n;
      }
    this.at.set(tab.id, { peer: best?.id ?? null, until: this.now() + (best ? KEEP_MS : NONE_MS) });
    return best;
  }

  /** A phone's call of a relayed tab (already checked as the owner's, `ownersCall`), answered by the PC with that tab's
   *  data when this one has none; null: this PC answers it. */
  async route(call: Call, acct: string): Promise<Reply | null> {
    const tab = relayTab(call.path);
    if (tab === null || call.from !== undefined || acct === "") return null;
    if ((await this.localCount(tab)) > 0) return null;
    const p = await this.target(tab, acct);
    if (p === null) return null;
    const up = this.d.upload;
    const body = up ? await reupload(call.body, (id) => up(p, id)) : call.body;
    const r = await this.d.forward(p, call.method, call.path, body, call.query, acct);
    // It doesn't take them (an older Hub) or is gone: asked again next time; meanwhile this PC answers. (A 404 is the
    // tab's own answer: no such creator, no picture.)
    if (r.status === 403 || r.status === 503) {
      this.at.delete(tab.id);
      if (r.status === 403) return null;
    }
    return r;
  }
}
