// Settings › Connections on this PC: every account Hub has and where it's used (Persons' sections and stores, Collector,
// projects, the Coach), over the registry Persons holds (its one writer). The PC's page, the phone's screen and
// `/v1/connections` are this; the rules are @harbor/connections' center.ts. Only this PC's owner calls it (guest.ts
// `ownersOnly`). Nothing here signs out; a card's action (Discord's sign-in picture, Connect again, Instagram's session)
// goes to Persons, which runs the sign-ins. Hub's AI may use every account: nothing here turns that on or off.
import { type Account, type CardAction, cardOf, cardRemoval, Center, type CenterFacts, type CenterPlace, type CenterView, ConnectionError, isMine, type Kind, type Place, placeOfId, type Registry, removalPlan } from "./packages/connections/src/index.ts";
import { type Call, err, GLYPHS, type Json, ok, type Reply } from "./packages/net/src/index.ts";
import { row, type Row, type Section } from "./packages/ui/src/logic/phoneui.ts";
import type { AddState, DiscordSignIn } from "./packages/persons/src/service.ts";

const ALL: readonly Kind[] = ["discord", "gmail", "whatsapp", "instagram"];
/** What a chat could use one day (Instagram has no tools). */
const CHATS: readonly Kind[] = ["discord", "gmail", "whatsapp"];
const ID = /^[\w-]{1,60}$/;

/** Persons' side, as connections.ts needs it (PersonsService). */
export interface ConnectionsPersons {
  registry: Registry;
  sections(): { id: string; name: string }[];
  stores(): { id: string; name: string }[];
  status(a: Account): Promise<{ ready: boolean; note: string; host?: string; live?: boolean }>;
  change(fn: (r: Registry) => void): Promise<void>;
  /** Discord's sign-in page as a picture (your own account, at its sign-in page only). */
  signInPicture(account: string): Promise<{ data: string; mime: string }>;
  /** Connects that sign-in again (Gmail, WhatsApp). */
  connect(connection: string): void;
  /** Instagram's session, pasted from a browser: checked before it's kept. */
  setSession(connection: string, cookie: string): Promise<unknown>;
  /** One sign-in signed out with its provider and forgotten here, its chats kept (not Discord). */
  signOut(connection: string): Promise<void>;
  /** A new Gmail, WhatsApp or Instagram sign-in that no section uses yet: its id (Persons runs it as a spare). */
  addAccount(kind: "gmail" | "whatsapp" | "instagram"): Promise<string>;
  addState(id: string): AddState;
  cancelAdd(id: string): Promise<void>;
  /** A new Discord Host instance on the MacBook (the setup script): its account, nobody signed in yet. */
  addDiscord(name?: string): Promise<string>;
  discordSignIn(account: string): Promise<DiscordSignIn>;
  discordShow(account: string): Promise<void>;
  discordHide(account: string): Promise<void>;
  removeNewDiscord(account: string): Promise<void>;
}

/** What a card offers for how its account is: only what can work from here. */
export function actionFor(a: Account, s: { ready: boolean; host?: string; live?: boolean }): CardAction {
  // (a Discord Hub just made has nobody signed in yet: its own sign-in page too)
  if (s.ready) return "";
  if (a.kind === "discord") return s.host === "login" && isMine(a) ? "signin" : "";
  if (!s.live) return "";
  return a.kind === "instagram" ? "session" : "reconnect";
}

export interface ConnectionsDeps {
  /** Null while Persons hasn't started (or doesn't run here). */
  persons(): ConnectionsPersons | null;
  /** This PC's projects. */
  projects(): { id: number; name: string }[];
  collector: boolean;
  coach: boolean;
  pcName(id: string): string;
  /** Whether the AI's own Gmail has that address on the same Google client as Persons' (one sign-out ends both). */
  aiGmail?(address: string): boolean;
  /** The AI's own Gmail sign-in of that address taken off (its token is revoked with Persons'). */
  aiGmailSignOut?(address: string): void;
}

export const projectPlace = (repo: number): Place => ({ type: "project", id: String(repo) });

export class Connections {
  /** How each account was when last asked (its sign-in may be on another PC): the page draws from it at once. */
  private statuses = new Map<string, { ready: boolean; note: string; action: CardAction }>();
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
    return { places: this.places(), status: (a) => this.statuses.get(a.id) ?? { ready: false, note: "Checking…", action: "" }, pcName: (id) => this.d.pcName(id), aiGmail: (x) => this.d.aiGmail?.(x) ?? false };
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
        const got = await p.status(a).catch((e: unknown) => ({ ready: false, note: e instanceof Error ? e.message : String(e) }));
        const s = { ready: got.ready, note: got.note, action: actionFor(a, got) };
        const was = this.statuses.get(a.id);
        if (was?.ready !== s.ready || was.note !== s.note || was.action !== s.action) changed = true;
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

  /** A card's Remove (the PC's page): its one question, saying what will happen, and the sum the server checks again. */
  cardRemoval(key: string): { expect: string; text: string } {
    const p = this.d.persons();
    if (!p) throw new ConnectionError("Persons hasn't started yet: try again in a moment");
    const { expect, text } = cardRemoval(p.registry, key, this.facts());
    return { expect, text };
  }

  /** Its sign-ins here signed out (Gmail, WhatsApp, Instagram; the AI's Gmail of that address too when it shares the
   *  Google client), then off Hub's list with all its uses. Discord: off Hub only. Chats stay. */
  async removeCard(key: string, expect: string): Promise<{ ok: true; said: string } | { ok: false; plan: { expect: string; text: string } }> {
    const p = this.d.persons();
    const login = p ? cardOf(p.registry, key, this.facts()).login : "";
    const r = await this.need().removeCard(key, expect, (runtime) => p!.signOut(runtime));
    if (!r.ok) return { ok: false, plan: { expect: r.plan.expect, text: r.plan.text } };
    if (p && key.startsWith("gmail:") && this.d.aiGmail?.(login)) this.d.aiGmailSignOut?.(login);
    return r;
  }

  private card(key: string): { card: ReturnType<typeof cardOf>; p: ConnectionsPersons } {
    const p = this.d.persons();
    if (!p) throw new ConnectionError("Persons hasn't started yet: try again in a moment");
    return { card: cardOf(p.registry, key, this.facts()), p };
  }

  /** The sign-ins Persons runs here for a card's accounts. */
  private localRuntimes(key: string): { ids: string[]; p: ConnectionsPersons; kind: Kind } {
    const { card, p } = this.card(key);
    return { ids: card.ids.flatMap((id) => p.registry.runtimes(id).filter((r) => r.type === "local").map((r) => r.id)), p, kind: card.kind };
  }

  /** Your own Discord account (owner "me"), on Hub's list: anyone else's is refused here, and again by Persons. */
  private ownDiscord(account: string): ConnectionsPersons {
    const p = this.d.persons();
    if (!p) throw new ConnectionError("Persons hasn't started yet: try again in a moment");
    const a = p.registry.account(account);
    if (!a || a.removed || a.kind !== "discord" || !isMine(a)) throw new ConnectionError("Only your own Discord account is signed in from Hub");
    return p;
  }

  /** That Discord account's sign-in page cropped to its QR code (your own account only; Persons refuses any other). */
  async signInPicture(account: string): Promise<{ data: string; mime: string }> {
    return this.ownDiscord(account).signInPicture(account);
  }

  /** How its sign-in goes: its /status, and done once it's the one expected (a new one: pinned then, unless it's an
   *  account Hub has already). */
  async discordSignIn(account: string): Promise<DiscordSignIn> {
    return this.ownDiscord(account).discordSignIn(account).finally(() => void this.refresh(true));
  }

  /** Discord's window on the MacBook for a captcha: that account's own instance only, on the user's tap. */
  async discordShow(account: string): Promise<void> {
    return this.ownDiscord(account).discordShow(account);
  }

  async discordHide(account: string): Promise<void> {
    return this.ownDiscord(account).discordHide(account);
  }

  /** A new Discord of yours: a new Discord Host instance on the MacBook, then its sign-in. */
  async addDiscord(name?: string): Promise<string> {
    const p = this.d.persons();
    if (!p) throw new ConnectionError("Persons hasn't started yet: try again in a moment");
    const account = await p.addDiscord(name);
    this.told();
    return account;
  }

  /** One Hub made that nobody signed in to: taken off the MacBook and off Hub. */
  async removeNewDiscord(account: string): Promise<void> {
    await this.ownDiscord(account).removeNewDiscord(account);
    this.told();
  }

  /** A new Gmail or WhatsApp: Persons' own sign-in (Google's page in the browser, or WhatsApp's code). */
  async add(kind: "gmail" | "whatsapp"): Promise<string> {
    const p = this.d.persons();
    if (!p) throw new ConnectionError("Persons hasn't started yet: try again in a moment");
    if (kind !== "gmail" && kind !== "whatsapp") throw new ConnectionError("Gmail or WhatsApp");
    const id = await p.addAccount(kind);
    this.told();
    return id;
  }

  addState(id: string): AddState {
    const p = this.d.persons();
    if (!p) return { status: "gone", qr: null, error: "Persons stopped", login: "" };
    const st = p.addState(id);
    if (st.status === "connected" || st.status === "refused") void this.refresh(true);
    return st;
  }

  async cancelAdd(id: string): Promise<void> {
    await this.d.persons()?.cancelAdd(id);
    this.told();
  }

  /** A new Instagram from its pasted session (checked with Instagram first): who it is. Nothing stays when it fails. */
  async addInstagram(cookie: string): Promise<string> {
    const p = this.d.persons();
    if (!p) throw new ConnectionError("Persons hasn't started yet: try again in a moment");
    const id = await p.addAccount("instagram");
    try {
      await p.setSession(id, cookie);
    } catch (e) {
      await p.cancelAdd(id).catch(() => {});
      this.told();
      throw e;
    }
    const st = p.addState(id);
    if (st.status === "refused") throw new ConnectionError(st.error);
    if (st.status !== "connected") {
      await p.cancelAdd(id).catch(() => {});
      this.told();
      throw new ConnectionError(st.error || "Instagram didn't take that session");
    }
    await this.refresh(true);
    return st.login;
  }

  /** Connect again (Gmail, WhatsApp): each of its sign-ins here. */
  reconnect(key: string): void {
    const { ids, p, kind } = this.localRuntimes(key);
    if (kind !== "gmail" && kind !== "whatsapp") throw new ConnectionError("That account connects another way");
    if (!ids.length) throw new ConnectionError("It isn't used in any Persons section, so it doesn't run here");
    for (const id of ids) p.connect(id);
    void this.refresh(true);
  }

  /** Instagram's session for the card's sign-in. */
  async session(key: string, cookie: string): Promise<void> {
    const { ids, p, kind } = this.localRuntimes(key);
    if (kind !== "instagram" || !ids[0]) throw new ConnectionError("Only an Instagram used in a Persons section takes a session");
    await p.setSession(ids[0], cookie);
    await this.refresh(true);
  }

  /**
   * The phone's Connections (`/v1/ui/settings`, phoneui.ts): each account with how it is and where it's used, its
   * Use in… as a checklist, Remove with every use said and checked again, the defaults where a place has more than
   * one. Renaming needs a text field the phone can't draw yet: the PC does it.
   */
  phoneSection(): Section | null {
    const v = this.view();
    if (!v) return null;
    const rows: Row[] = [];
    const places = this.places();
    for (const k of v.kinds)
      for (const a of k.accounts) {
        const used = a.uses.length ? a.uses.map((u) => (u.default ? `${u.name} (default)` : u.name)).join(", ") : "not used anywhere";
        const items = [...a.uses.map((u) => ({ key: `${u.place.type}:${u.place.id}`, label: `${u.group === "Persons" ? "" : `${u.group} · `}${u.name}`, on: true })), ...a.can.filter((c) => c.why === null).map((c) => ({ key: `${c.place.type}:${c.place.id}`, label: `${c.group === "Persons" ? "" : `${c.group} · `}${c.name}`, on: false }))];
        rows.push(
          row({
            id: `conn:${a.id}`,
            glyph: GLYPHS.LINK,
            title: `${k.title} · ${a.name}`,
            sub: `${a.ready ? "Ready" : a.status} · ${a.owner} · ${a.where}\nUsed in: ${used}`,
            lines: 3,
            tone: a.ready ? "" : "amber",
            chevron: true,
            tap: { kind: "multi", act: `conn_uses:${a.id}`, title: `Use ${a.name} in…`, items },
          }),
        );
        let plan: ReturnType<typeof removalPlan> | null = null;
        try {
          plan = this.removal(a.id);
        } catch {
          plan = null;
        }
        if (plan)
          rows.push(
            row({
              id: `conn_remove:${a.id}`,
              glyph: GLYPHS.TRASH,
              title: `Remove ${a.name} from Hub…`,
              sub: "Off Hub's list: nothing is signed out",
              tone: "red",
              tap: { kind: "do", act: `conn_remove:${a.id}`, value: plan.expect, confirm: { title: `Remove ${a.name}?`, text: plan.text, ok: "Remove from Hub" } },
            }),
          );
      }
    // A default where a place uses more than one account of a kind.
    for (const p of places)
      for (const k of v.kinds) {
        const here = k.accounts.filter((a) => a.uses.some((u) => u.place.type === p.place.type && u.place.id === p.place.id));
        if (here.length < 2) continue;
        const def = here.find((a) => a.uses.some((u) => u.place.type === p.place.type && u.place.id === p.place.id && u.default));
        rows.push(
          row({
            id: `conn_default:${p.place.type}:${p.place.id}:${k.kind}`,
            glyph: GLYPHS.CHECK,
            title: `${p.name}: ${k.title} account`,
            sub: def ? `${def.name} unless you pick another` : "None: you're asked each time",
            chevron: true,
            tap: { kind: "pick", act: `conn_default:${p.place.type}:${p.place.id}`, title: `${p.name}'s ${k.title} account`, note: "The one used when you don't pick. Chats already on another account stay on it.", options: here.map((a) => ({ id: a.id, label: a.name, sub: a.ready ? "Ready" : a.status })), selected: def?.id ?? "" },
          }),
        );
      }
    if (!rows.length) rows.push(row({ id: "conn_none", glyph: GLYPHS.LINK, title: "No accounts yet", sub: "Add one in a Persons section's + menu", lines: 2 }));
    rows.push(row({ id: "conn_add", glyph: GLYPHS.PLUS, title: "Adding an account", sub: "Gmail, WhatsApp or Instagram: Add in the + menu of the Persons section that will use it. Discord: ask the lead, it's set up on the MacBook.", lines: 4 }));
    return { id: "connections", title: "Connections", rows };
  }

  /** A tap of the phone's Connections: what to say, or null for an act that isn't one of them. */
  async phoneDo(act: string, b: { value?: unknown; values?: unknown }): Promise<string | null> {
    const [verb = "", id = "", ...rest] = act.split(":");
    try {
      if (verb === "conn_uses") {
        const v = b.values;
        if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
        const wanted = Object.fromEntries(Object.entries(v).filter(([k, on]) => typeof on === "boolean" && placeOfId(k) !== null)) as Record<string, boolean>;
        const refused = await this.setUses(id, wanted);
        return refused.length ? refused.join(" · ") : "Saved.";
      }
      if (verb === "conn_remove") {
        const r = await this.remove(id, typeof b.value === "string" ? b.value : "");
        return r.ok ? "Off Hub's list. Nothing was signed out." : "Where it's used changed since it was shown: look again, then confirm.";
      }
      if (verb === "conn_default") {
        const place = placeOfId([id, ...rest].join(":"));
        if (!place || typeof b.value !== "string") return null;
        await this.setDefault(b.value, place);
        return "Default changed. Chats already on another account stay on it.";
      }
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
    return null;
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
