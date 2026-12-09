// Persons is one PC's own (its accounts, people and chats): the owner's other PCs have an empty one. A phone signed in
// with the account calls whichever PC of the workspace answers (its first one, or another while that one restarts), so
// on those PCs the Persons tab was empty. Here a PC with no people of its own passes its owner's phones' Persons calls
// to the owner's PC that has them, and that PC takes them from its owner's own PCs only (`personsRelayed`).
import type { Call } from "./api.ts";
import type { Reply } from "./http.ts";
import type { Json } from "./wire.ts";

/** A PC of the mesh as the relay needs it. */
export interface RelayPeer {
  id: string;
  name: string;
  online: boolean;
}

export interface PersonsRelayDeps {
  /** The owner's own PCs of the mesh (ownPc), this one not among them. */
  peers(): RelayPeer[];
  /** People in this PC's own Persons. */
  localPeople(): Promise<number>;
  /** A call to `peer`'s routes as this PC forwards a phone's (via "phone", the phone's account): its reply. */
  forward(peer: RelayPeer, method: string, path: string[], body: unknown, query: [string, string][], acct: string): Promise<Reply>;
  /** A file the phone sent ahead here (`POST /v1/upload`) sent ahead to `peer` too: its id there, null when it fails. */
  upload?(peer: RelayPeer, id: string): Promise<string | null>;
  now?(): number;
}

/** How long the PC found with the people is kept (asked again after). */
const KEEP_MS = 60_000;
/** How long "no PC has them" is kept, so a call doesn't ask every PC each time. */
const NONE_MS = 20_000;

const isPersons = (path: readonly string[]): boolean => path[0] === "v1" && path[1] === "persons" && path[2] !== "agent";

/**
 * Whether a call another PC forwarded may use this PC's Persons: a Persons call (not its agent tools) from a phone
 * signed in to this PC's account, through a PC of this PC's owner (`ownPc`: its key and GitHub name). That PC checked
 * the phone's token, as this one would.
 */
export function personsRelayed(call: Pick<Call, "path" | "from">, o: { me: string; ownPc: (peer: string, fp: string) => boolean }): boolean {
  const f = call.from;
  if (f === undefined || !isPersons(call.path)) return false;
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

export class PersonsRelay {
  private at: { peer: string | null; until: number } | null = null;
  private finding: Promise<RelayPeer | null> | null = null;

  constructor(private readonly d: PersonsRelayDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  /** The owner's PC with people in its Persons (the most), when this one has none; null: none, or this one's. */
  async target(acct: string): Promise<RelayPeer | null> {
    const t = this.now();
    if (this.at !== null && this.at.until > t) {
      if (this.at.peer === null) return null;
      const p = this.d.peers().find((x) => x.id === this.at?.peer && x.online);
      if (p) return p;
    }
    this.finding ??= this.find(acct).finally(() => (this.finding = null));
    return this.finding;
  }

  private async find(acct: string): Promise<RelayPeer | null> {
    let best: RelayPeer | null = null;
    let most = 0;
    const asked = await Promise.all(
      this.d.peers().filter((p) => p.online).map(async (p) => {
        try {
          const r = await this.d.forward(p, "GET", ["v1", "persons", "unread"], null, [], acct);
          const n = r.status === 200 && typeof r.body === "object" && r.body !== null && !Array.isArray(r.body) ? (r.body as Record<string, Json>).people : null;
          return [p, typeof n === "number" ? n : 0] as const;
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
    this.at = { peer: best?.id ?? null, until: this.now() + (best ? KEEP_MS : NONE_MS) };
    return best;
  }

  /** A phone's Persons call (already checked as the owner's, `ownersCall`), answered by the PC with the people when
   *  this one has none; null: this PC answers it. */
  async route(call: Call, acct: string): Promise<Reply | null> {
    if (!isPersons(call.path) || call.from !== undefined || acct === "") return null;
    if ((await this.d.localPeople()) > 0) return null;
    const p = await this.target(acct);
    if (p === null) return null;
    const up = this.d.upload;
    const body = up ? await reupload(call.body, (id) => up(p, id)) : call.body;
    const r = await this.d.forward(p, call.method, call.path, body, call.query, acct);
    // It doesn't take them (an older Hub) or is gone: asked again next time; meanwhile this PC answers.
    if (r.status === 403 || r.status === 404 || r.status === 503) {
      this.at = null;
      if (r.status === 403) return null;
    }
    return r;
  }
}
