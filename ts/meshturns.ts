import type { agent, EngineHost, Limit, SentBy } from "./packages/agents/src/index.ts";
import { workspace } from "./packages/mcp/src/index.ts";
import { adoptCtx, ctxAfterTurn, type CtxEnv, type Dest, type Guest, guestSignedIn, guestTurn, loadGuests, type Pc, peopleNote, saveGuests } from "./packages/net/src/index.ts";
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
}

export const GUEST_NOTICE =
  "A chat driven from another PC uses that PC's person's CLAUDE.md, memory and language here; memory it saves goes back there. A message written on this PC or its phones makes it this PC's again.";

const STILL = "Work from someone else's PC or phone is still going here, so this runs with their limits too. Once it ends, write again to take the chat back.";
const SEVERAL = "Several people's PCs or phones write here at once: it runs without anyone's instructions, memory or other chats until that ends";

const same = (a: Guest, who: string, peer: string): boolean => (who !== "" ? a.who === who : (a.who ?? "") === "" && a.peer === peer);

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
    this.guests = loadGuests(h.store);
  }

  /** The engine's questions about limits. */
  hooks(): Pick<EngineHost, "limitOf" | "limit" | "limitFrom" | "limitSettled" | "limitFree"> {
    return {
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

  /** Whether what `from` writes is limited here (its sign-ins are off). */
  limitsSender(from: SentBy): boolean {
    const github = typeof from.ctx === "object" && from.ctx !== null ? (from.ctx as { github?: unknown }).github : "";
    return from.phone === true || !guestSignedIn({ github: typeof github === "string" ? github : "" }, this.h.hostGithub());
  }

  /** Nobody's in particular: no instructions, memory, sign-ins or other chats. */
  private nobody(c: Chat): Guest {
    return { peer: "several", name: "several PCs", owner: "", github: "", memory_id: "", off: true, who: "", open: true, gid: c.gid };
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
    const g: Guest = readable ? { ...this.nobody(c), ...v, gid: c.gid, open: true } : this.nobody(c);
    if (!this.limited(g)) return;
    const now = this.guest(c);
    if (born) {
      // Its memory is for its own project's folder: not a new chat's.
      this.set(id, c.role === "sub" ? g : { ...g, memory_id: "" });
    } else if (now !== null && this.limited(now) && (now === by.guest || same(now, g.who ?? "", g.peer))) {
      if (this.own(c) !== now || now.open !== true) this.set(id, { ...now, gid: c.gid, open: true });
    } else this.set(id, this.nobody(c));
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

  adopt(chatId: number, from: SentBy | null): void {
    const chat = this.h.chat(chatId);
    if (!chat) return;
    if (this.guests.has(chatId) && this.own(chat) === null) this.set(chatId, null);
    const old = this.limitedOwn(chatId);
    const going = old !== null && old.open !== false;
    if (from === null || !this.limitsSender(from)) {
      // This PC's person's: theirs again, but not while a guest's work is still going.
      if (going) return this.h.notice(chatId, STILL);
      return this.take(chat, from);
    }
    const who = this.who(from);
    if (going && !same(old, who, from.peer)) {
      if (old.peer !== "several") this.h.notice(chatId, SEVERAL);
      return this.set(chatId, this.nobody(chat));
    }
    this.take(chat, from);
    const now = this.guests.get(chatId);
    // (no folder here to run in: it's limited all the same)
    this.set(chatId, { ...(now ?? this.nobody(chat)), who, open: true, gid: chat.gid });
  }

  private take(chat: Chat, from: SentBy | null): void {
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
