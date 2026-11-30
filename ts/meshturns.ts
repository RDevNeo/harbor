import { hostname } from "node:os";
import type { agent, EngineHost, Limit, SentBy } from "./packages/agents/src/index.ts";
import { workspace } from "./packages/mcp/src/index.ts";
import { adoptCtx, ctxAfterTurn, type CtxEnv, type Dest, type Guest, guestSignedIn, guestTurn, loadGuests, type Pc, peopleNote, saveGuests, type LimitedBy, sendersAccess, senderOf, unreadGuest } from "./packages/net/src/index.ts";
import type { Chat, Store } from "./packages/store/src/index.ts";

export interface MeshTurnsHost {
  store: Store;
  env: Pick<CtxEnv, "dataDir">;
  /** meshctx's `meshPcs`: this PC first. */
  pcs(): Pc[];
  hostGithub(): string;
  chat(id: number): Chat | undefined;
  projectName(c: Chat): string;
  cwd(c: Chat): string | null;
  peer(id: string): { online: boolean; dest: Dest } | null;
  notice(id: number, text: string): void;
  /** The account of the PC with this TLS key, as the account service lists it ("" not known). */
  accountOf?(fp: string): string;
  /** The level of what this sender sends (guest.ts `senderLevel`); null: not known. */
  levelOf(by: LimitedBy | null): string;
  /** This PC's owner's name, for why a turn doesn't run. */
  owner?(): string;
}

export const GUEST_NOTICE =
  "A chat driven from another PC uses that PC's person's CLAUDE.md, memory and language here; memory it saves goes back there. A message written on this PC or its phones makes it this PC's again.";

const STILL = "Work from someone else's PC or phone is still going here, so this runs with their limits too. Once it ends, write again to take the chat back.";
const UNREAD = "Hub couldn't read whose chat this is, so this runs with a guest's limits. Once it ends, write again to take the chat back.";
const SEVERAL = "Several people's PCs or phones write here at once: it runs without anyone's instructions, memory or other chats until that ends";

/** The `peer` of a chat that came here (`arrived`) and nobody wrote in since. */
const MOVED = "moved";

const same = (a: Guest, who: string, peer: string): boolean => (who !== "" ? a.who === who : (a.who ?? "") === "" && a.peer === peer);

/** Whose work is in two that come together; not known in one of them: not known. */
function all(a: Pick<Guest, "by">, b: Pick<Guest, "by">): LimitedBy[] {
  if ((a.by?.length ?? 0) === 0 || (b.by?.length ?? 0) === 0) return [];
  const out = new Map([...(a.by ?? []), ...(b.by ?? [])].map((x) => [JSON.stringify(x), x]));
  // (more than any chat has: not known)
  return out.size > 50 ? [] : [...out.values()];
}

/**
 * meshctx.rs on the app: whose context each turn runs with, and the `machines` grant while the mesh has other PCs.
 *
 * A chat someone else's PC or phone writes to is theirs (a guest's) until this PC's person writes there. One whose
 * sign-ins are off here (`limited`) is also limited in what its agent reaches, and so is all it starts or wakes
 * (origins.ts): the limit is on the chat, saved, from before anything of theirs goes in, whichever way its turn then
 * comes about. It ends only when this PC's person writes there after all of it is done (`open` false).
 */
export class MeshTurns {
  readonly guests: Map<number, Guest>;

  constructor(private readonly h: MeshTurnsHost) {
    const { guests, lost } = loadGuests(h.store);
    this.guests = guests;
    // Some can't be read: any of this PC's chats may have been a guest's.
    if (lost) {
      console.error("hub: the saved guests' limits can't be read: every chat is limited until this PC's person has it back");
      for (const c of h.store.chats()) if (c.home === "" && !guests.has(c.id)) guests.set(c.id, { ...unreadGuest(), gid: c.gid });
      saveGuests(h.store, guests);
    }
  }

  /** The engine's questions about limits. */
  hooks(): Pick<EngineHost, "limitOf" | "limit" | "limitFrom" | "limitSettled" | "limitFree" | "limitAccess"> {
    return {
      limitAccess: (c, choices) => this.access(c, choices),
      limitOf: (c) => this.limitOf(c),
      limit: (id, by, born) => this.limit(id, by, born),
      limitFrom: (id, from) => this.limitFrom(id, from),
      limitSettled: (id) => {
        const g = this.limitedOwn(id);
        if (g && g.open !== false) this.set(id, { ...g, open: false });
      },
      limitFree: (id) => {
        if (this.limitedOwn(id)?.open === false) this.set(id, null);
      },
    };
  }

  private limited(g: Guest): boolean {
    return !guestSignedIn(g, this.h.hostGithub());
  }

  private set(id: number, g: Guest | null): void {
    if (g === null) this.guests.delete(id);
    else this.guests.set(id, g);
    saveGuests(this.h.store, this.guests);
  }

  /** The chat's own guest; none for one kept for an earlier chat with its row id. */
  private own(c: Pick<Chat, "id" | "gid">): Guest | null {
    const g = this.guests.get(c.id);
    return g === undefined || (g.gid !== undefined && g.gid !== "" && c.gid !== "" && g.gid !== c.gid) ? null : g;
  }

  private limitedOwn(id: number): Guest | null {
    const c = this.h.chat(id);
    const g = c ? this.own(c) : null;
    return g !== null && this.limited(g) ? g : null;
  }

  /** Whose a chat is now: its own guest or its lead's, a limited one first. */
  private guest(c: Pick<Chat, "id" | "gid" | "parent">): Guest | null {
    const own = this.own(c);
    const up = c.parent === null ? undefined : this.h.chat(c.parent);
    const leads = up ? this.own(up) : null;
    return own !== null && leads !== null && !this.limited(own) && this.limited(leads) ? leads : (own ?? leads);
  }

  /** Who wrote, as far as this PC can check: the account its sign-in (a phone's) or the account service (a PC's key)
   *  says, else the key itself; "" when there's neither. Never a name or an id it gives itself. */
  private who(from: SentBy): string {
    if (from.phone === true) return from.acct ? `a:${from.acct}` : "";
    const fp = from.fp ?? "";
    const account = fp === "" ? "" : (this.h.accountOf?.(fp) ?? "");
    return account !== "" ? `a:${account}` : fp !== "" ? `k:${fp}` : "";
  }

  private sender(from: SentBy): LimitedBy {
    return from.phone === true ? { phone: from.acct ?? "" } : { fp: from.fp ?? "" };
  }

  /** What chat `c`'s turn may do now at most, by the levels of all whose work is in it; null: not limited. */
  private access(c: Chat, choices: readonly string[]): { access: string } | { why: string } | null {
    const g = this.guest(c);
    if (g === null || !this.limited(g)) return null;
    const by: (LimitedBy | null)[] = g.by !== undefined && g.by.length > 0 ? g.by : [null];
    const me = this.h.pcs()[0]?.name ?? "";
    return sendersAccess(by.map((x) => this.h.levelOf(x)), c.access, choices, { me: me === "" ? hostname() : me, owner: this.h.owner?.() ?? "" });
  }

  /** `from` just made chat `id`: its model and effort are theirs to set while it's theirs. */
  made(id: number, from: SentBy): void {
    const c = this.h.chat(id);
    if (!c) return;
    this.adopt(id, from);
    const g = this.own(c);
    const who = this.who(from);
    // (nothing of theirs runs or waits yet)
    if (g !== null) this.set(id, { ...g, who, made: who !== "", open: false, gid: c.gid, by: [this.sender(from)] });
  }

  /** Whether `from` may set chat `c`'s model and effort: they made it, and nobody else has had it since. */
  tunes(c: Chat, from: SentBy): boolean {
    const g = this.guest(c);
    return g?.made === true && (g.who ?? "") !== "" && g.who === this.who(from);
  }

  /** Whether what `from` writes is limited here (its sign-ins are off). */
  limitsSender(from: SentBy): boolean {
    const github = typeof from.ctx === "object" && from.ctx !== null ? (from.ctx as { github?: unknown }).github : "";
    return from.phone === true || !guestSignedIn({ github: typeof github === "string" ? github : "" }, this.h.hostGithub());
  }

  /** Nobody's in particular: no instructions, memory, sign-ins or other chats. */
  private nobody(c: Chat, by: LimitedBy[] = []): Guest {
    return { peer: "several", name: "several PCs", owner: "", github: "", memory_id: "", off: true, who: "", open: true, gid: c.gid, by };
  }

  limitOf(c: Chat): Limit | null {
    const g = this.guest(c);
    return g !== null && this.limited(g) ? { key: g.who ?? "", guest: g } : null;
  }

  private limit(id: number, by: Limit, born: boolean): void {
    const c = this.h.chat(id);
    if (!c) return;
    // Kept with what it came from (origins.ts); one that can't be read is nobody's.
    const v = (typeof by.guest === "object" && by.guest !== null ? by.guest : {}) as Partial<Guest>;
    const readable = typeof v.peer === "string" && typeof v.name === "string" && typeof v.github === "string";
    const g: Guest = readable ? { ...this.nobody(c), ...v, gid: c.gid, open: true, by: Array.isArray(v.by) ? v.by.map(senderOf) : [] } : this.nobody(c);
    if (!this.limited(g)) return;
    const now = this.guest(c);
    if (born) {
      // Its memory is for its own project's folder: not a new chat's.
      this.set(id, c.role === "sub" ? g : { ...g, memory_id: "" });
    } else if (now !== null && this.limited(now) && (now === by.guest || same(now, g.who ?? "", g.peer))) {
      const by = all(now, g);
      if (this.own(c) !== now || now.open !== true || by.length !== now.by?.length) this.set(id, { ...now, gid: c.gid, open: true, by });
    } else this.set(id, this.nobody(c, now !== null && this.limited(now) ? all(now, g) : g.by));
  }

  private limitFrom(id: number, from: SentBy): boolean {
    if (!this.limitsSender(from)) return false;
    this.adopt(id, from);
    return true;
  }

  context(chat: Chat, remote: boolean): agent.Context {
    const pcs = this.h.pcs();
    const c: agent.Context = { overlay: null, guest: false, signedIn: false, note: peopleNote(pcs), machines: null };
    const guest = this.guest(chat);
    if (pcs.length > 1) {
      c.machines = {
        chat: chat.gid,
        project: this.h.projectName(chat),
        tools: workspace.forAccess(chat.access, chat.role === "lead"),
        commander: guest?.peer ?? "",
        memory_id: guest?.memory_id ?? "",
      };
    }
    if (guest) Object.assign(c, guestTurn({ env: this.h.env, guest, me: pcs[0]?.name ?? "", hostGithub: this.h.hostGithub(), remote, note: c.note }));
    return c;
  }

  /** Chat `c` of PC `from` is about to become this PC's: limited until this PC's person writes there. What it says of
   *  itself doesn't change that, nor a limit it has here. */
  arrived(c: Chat, from: { peer: string; fp: string; name?: string }): void {
    const old = this.own(c);
    const by: LimitedBy[] = from.fp === "" ? [] : [{ fp: from.fp }];
    if (old !== null && this.limited(old)) return this.set(c.id, { ...old, gid: c.gid, by: all(old, { by }) });
    this.set(c.id, { ...this.nobody(c, by), peer: MOVED, name: from.name ?? "another PC", open: false });
  }

  /** `set` gives chat `c` another permanent id: its limit goes along. Any id fits until the next change of it, so it
   *  holds whichever the store has should Hub stop now. */
  regid(c: Pick<Chat, "id" | "gid">, set: () => void): void {
    const g = this.own(c);
    if (g !== null) this.set(c.id, { ...g, gid: "" });
    set();
  }

  adopt(chatId: number, from: SentBy | null): void {
    const chat = this.h.chat(chatId);
    if (!chat) return;
    if (this.guests.has(chatId) && this.own(chat) === null) this.set(chatId, null);
    const old = this.limitedOwn(chatId);
    const going = old !== null && old.open !== false;
    if (from === null || !this.limitsSender(from)) {
      // This PC's person's: theirs again, but not while a guest's work is still going.
      if (going) return this.h.notice(chatId, old.peer === unreadGuest().peer ? UNREAD : STILL);
      const mine = from !== null && this.tunes(chat, from);
      this.take(chat, from);
      const now = this.guests.get(chatId);
      if (mine && now) this.set(chatId, { ...now, who: this.who(from), made: true, gid: chat.gid });
      return;
    }
    const who = this.who(from);
    const mine = this.tunes(chat, from);
    if (going && !same(old, who, from.peer)) {
      if (old.peer !== "several") this.h.notice(chatId, SEVERAL);
      return this.set(chatId, this.nobody(chat, all(old, { by: [this.sender(from)] })));
    }
    this.take(chat, from);
    const now = this.guests.get(chatId);
    // (no folder here to run in: it's limited all the same)
    const g: Guest = { ...(now ?? this.nobody(chat)), who, open: true, gid: chat.gid, by: going ? all(old, { by: [this.sender(from)] }) : [this.sender(from)] };
    this.set(chatId, mine ? { ...g, made: true } : g);
  }

  private take(chat: Chat, from: SentBy | null): void {
    // It only came here: nobody else's instructions or memory to come back from.
    if (from === null && this.own(chat)?.peer === MOVED) return this.set(chat.id, null);
    const said = adoptCtx({ kv: this.h.store, env: this.h.env, guests: this.guests, chatId: chat.id, cwd: this.h.cwd(chat), call: from, me: this.h.pcs()[0]?.name ?? "" });
    if (said !== null) this.h.notice(chat.id, said);
  }

  async afterTurn(chatId: number): Promise<void> {
    const chat = this.h.chat(chatId);
    const cwd = chat ? this.h.cwd(chat) : null;
    if (!chat || cwd === null) return;
    await ctxAfterTurn({ env: this.h.env, guest: this.guest(chat), device: chat.device, peer: (id) => this.h.peer(id), cwd });
  }
}
