// Settings › Connections on this PC: every account Hub has and where it's used (Persons' sections and stores, Collector,
// projects, the Coach), over the registry Persons holds (its one writer). The PC's page, the phone's screen and
// `/v1/connections` are this; the rules are @harbor/connections' center.ts. Only this PC's owner calls it (guest.ts
// `ownersOnly`). Nothing here signs in or out, and no chat gets an account's tools from it.
import { type Account, Center, type CenterFacts, type CenterPlace, type CenterView, ConnectionError, type Kind, type Place, placeOfId, type Registry, removalPlan } from "./packages/connections/src/index.ts";
import { type Call, err, type Json, ok, type Reply } from "./packages/net/src/index.ts";

const ALL: readonly Kind[] = ["discord", "gmail", "whatsapp", "instagram"];
/** What a chat could use one day (Instagram has no tools). */
const CHATS: readonly Kind[] = ["discord", "gmail", "whatsapp"];
const ID = /^[\w-]{1,60}$/;

/** Persons' side, as connections.ts needs it (PersonsService). */
export interface ConnectionsPersons {
  registry: Registry;
  sections(): { id: string; name: string }[];
  stores(): { id: string; name: string }[];
  status(a: Account): Promise<{ ready: boolean; note: string }>;
  change(fn: (r: Registry) => void): Promise<void>;
}

export interface ConnectionsDeps {
  /** Null while Persons hasn't started (or doesn't run here). */
  persons(): ConnectionsPersons | null;
  /** This PC's projects. */
  projects(): { id: number; name: string }[];
  collector: boolean;
  coach: boolean;
  pcName(id: string): string;
}

export const projectPlace = (repo: number): Place => ({ type: "project", id: String(repo) });

export class Connections {
  /** How each account was when last asked (its sign-in may be on another PC): the page draws from it at once. */
  private statuses = new Map<string, { ready: boolean; note: string }>();
  private listeners = new Set<() => void>();
  private asking: Promise<void> | null = null;
  private asked = 0;

  constructor(private readonly d: ConnectionsDeps) {}

  /** The page redraws when the registry or an account's status changed. */
  onChange(f: () => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  private told(): void {
    for (const f of [...this.listeners]) f();
  }

  places(): CenterPlace[] {
    const p = this.d.persons();
    if (!p) return [];
    const out: CenterPlace[] = p.sections().map((s) => ({ place: { type: "persons", id: s.id }, name: s.name, group: "Persons", kinds: ALL }));
    for (const s of p.stores()) if (ID.test(s.id)) out.push({ place: { type: "store", id: s.id }, name: s.name, group: "Stores", kinds: ALL });
    if (this.d.collector) out.push({ place: { type: "collector", id: "main" }, name: "Collector", group: "Collector", kinds: ALL });
    for (const r of this.d.projects()) out.push({ place: projectPlace(r.id), name: r.name, group: "Projects", kinds: CHATS });
    if (this.d.coach) out.push({ place: { type: "coach", id: "main" }, name: "Coach", group: "Coach", kinds: CHATS });
    return out;
  }

  private facts(): CenterFacts {
    return { places: this.places(), status: (a) => this.statuses.get(a.id) ?? { ready: false, note: "Checking…" }, pcName: (id) => this.d.pcName(id) };
  }

  private center(): Center | null {
    const p = this.d.persons();
    if (!p) return null;
    return new Center(() => p.registry, () => this.facts(), async (fn) => {
      await p.change(fn);
      this.told();
    });
  }

  /** Asks how each account is now, in the background (at most every 10 s unless `now`); the page redraws once the
   *  answers changed something. */
  refresh(now = false): Promise<void> {
    const p = this.d.persons();
    if (!p) return Promise.resolve();
    if (!now && !this.asking && Date.now() - this.asked < 10_000) return Promise.resolve();
    this.asked = Date.now();
    this.asking ??= (async () => {
      let changed = false;
      for (const a of p.registry.accounts()) {
        const s = await p.status(a).catch((e: unknown) => ({ ready: false, note: e instanceof Error ? e.message : String(e) }));
        const was = this.statuses.get(a.id);
        if (was?.ready !== s.ready || was.note !== s.note) changed = true;
        this.statuses.set(a.id, s);
      }
      if (changed) this.told();
    })().finally(() => (this.asking = null));
    return this.asking;
  }

  /** The accounts as they were last asked; null while Persons hasn't started. */
  view(): CenterView | null {
    const p = this.d.persons();
    return p ? new Center(() => p.registry, () => this.facts(), async () => {}).view() : null;
  }

  private need(): Center {
    const c = this.center();
    if (!c) throw new ConnectionError("Persons hasn't started yet: try again in a moment");
    return c;
  }

  rename(id: string, label: string): Promise<void> {
    return this.need().rename(id, label);
  }

  setUses(id: string, wanted: Record<string, boolean>): Promise<string[]> {
    return this.need().setUses(id, wanted);
  }

  setDefault(id: string, place: Place): Promise<void> {
    return this.need().setDefault(id, place);
  }

  removal(id: string): ReturnType<typeof removalPlan> {
    const p = this.d.persons();
    if (!p) throw new ConnectionError("Persons hasn't started yet: try again in a moment");
    return removalPlan(p.registry, id, this.facts());
  }

  remove(id: string, expect: string): ReturnType<Center["remove"]> {
    return this.need().remove(id, expect);
  }

  restore(id: string): Promise<void> {
    return this.need().restore(id);
  }

  /** A project is gone: so are its uses (its row id may be another project's one day). */
  async projectGone(repo: number): Promise<void> {
    const p = this.d.persons();
    const place = projectPlace(repo);
    if (!p || !p.registry.usesIn(place).length) return;
    await p.change((r) => {
      for (const u of r.usesIn(place)) r.removeUse(place, u.account);
    });
    this.told();
  }

  /**
   * `/v1/connections` (PROTOCOL.md "Connections"): `GET` the accounts; `POST {id}/rename {label}`,
   * `{id}/uses {uses: {"<type>:<id>": bool}}`, `{id}/default {place}`, `GET {id}/removal`, `POST {id}/remove {expect}`
   * (409 with the list again when it changed) and `{id}/restore`.
   */
  async route(call: Call): Promise<Reply | null> {
    const p = call.path;
    if (p[0] !== "v1" || p[1] !== "connections") return null;
    const b = typeof call.body === "object" && call.body !== null && !Array.isArray(call.body) ? (call.body as Record<string, unknown>) : {};
    const json = (v: unknown): Json => JSON.parse(JSON.stringify(v)) as Json;
    try {
      if (p.length === 2 && call.method === "GET") {
        await Promise.race([this.refresh(true), new Promise((r) => setTimeout(r, 2000))]);
        const v = this.view();
        return v ? ok(json(v)) : err(503, "Persons hasn't started yet: try again in a moment");
      }
      const id = decodeURIComponent(p[2] ?? "");
      const what = p[3] ?? "";
      if (p.length !== 4 || !id) return err(404, "no such call");
      if (call.method === "GET" && what === "removal") return ok(json(this.removal(id)));
      if (call.method !== "POST") return err(405, "GET or POST");
      if (what === "rename") await this.rename(id, typeof b.label === "string" ? b.label : "");
      else if (what === "uses") {
        const u = typeof b.uses === "object" && b.uses !== null && !Array.isArray(b.uses) ? (b.uses as Record<string, unknown>) : null;
        if (!u) return err(400, 'uses: {"<type>:<id>": true|false}');
        const wanted = Object.fromEntries(Object.entries(u).filter(([k, v]) => typeof v === "boolean" && placeOfId(k) !== null)) as Record<string, boolean>;
        return ok({ ok: true, refused: await this.setUses(id, wanted) });
      } else if (what === "default") {
        const place = typeof b.place === "string" ? placeOfId(b.place) : null;
        if (!place) return err(400, 'place: "<type>:<id>"');
        await this.setDefault(id, place);
      } else if (what === "remove") {
        const r = await this.remove(id, typeof b.expect === "string" ? b.expect : "");
        if (!r.ok) return { status: 409, body: json({ error: "Where it's used changed since it was shown: look again, then confirm", plan: r.plan }) };
      } else if (what === "restore") await this.restore(id);
      else return err(404, "no such call");
      return ok({ ok: true });
    } catch (e) {
      if (e instanceof ConnectionError || e instanceof Error) return err(409, e.message);
      throw e;
    }
  }
}
