// Whose limits something runs with when it isn't this PC's own person's: a chat someone else's PC or phone writes to (a
// guest's, net's meshctx.ts), and what its agent left for later (wake-ups, processes, webhooks), kept in kv so it holds
// whoever has the chat by then, and over restarts.
import type { Store } from "@harbor/store";
import { parse } from "./json.ts";

/** A guest's limit. `key` is the same for chats of one person Hub could verify, "" when it couldn't (shared with nobody). */
export interface Limit {
  key: string;
  /** The host's own record of it (meshctx.ts `Guest`), given back to it as it was. */
  guest: unknown;
}

export interface Origin {
  by: Limit;
  /** The chat that made it (its permanent id). */
  chat: string;
}

type Kind = "timer" | "proc" | "hook";
const KEY = "guest_origins";
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export class Origins {
  constructor(private readonly store: Pick<Store, "get" | "set">) {}

  private all(): Record<string, unknown> {
    const v = parse(this.store.get(KEY) ?? "");
    return isObj(v) ? v : {};
  }

  /** Keeps what made row `id` (null: this PC's own). Row ids are used again, so every new row says it. */
  set(kind: Kind, id: number, o: Origin | null): void {
    const all = this.all();
    const k = `${kind}:${id}`;
    if (o === null && !(k in all)) return;
    if (o === null) delete all[k];
    else all[k] = o;
    this.store.set(KEY, JSON.stringify(all));
  }

  get(kind: Kind, id: number): Origin | null {
    const all = this.all();
    const k = `${kind}:${id}`;
    if (!(k in all)) return null;
    const v = all[k];
    const by = isObj(v) ? v.by : null;
    // One that can't be read is still someone's.
    if (!isObj(v) || !isObj(by) || typeof by.key !== "string") return { by: { key: "", guest: null }, chat: "" };
    return { by: { key: by.key, guest: by.guest ?? null }, chat: typeof v.chat === "string" ? v.chat : "" };
  }
}
