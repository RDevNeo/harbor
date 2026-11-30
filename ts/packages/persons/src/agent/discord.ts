// The agents' Discord tools on Discord Host, for one given account (index.ts picks it). Each call names its channel itself (Discord Host's open channel is never used or
// changed), everything that changes something takes its place in the account's one log, profiles are read one at a time
// up to a daily cap, and Discord's first refusal of a profile or a join ends those for a day. There's no way to sign in
// or out, to show or hide the window, to take its picture, or to name a file on either PC.
import { HostError, hostFailure, Paced, type HostClient, type PaceKind } from "@harbor/connections";
import { checkUploads, isSnowflake } from "../conn/discord-core.ts";

type Obj = Record<string, unknown>;
/** A tool's answer: an object (printed as JSON by the app), or plain text. */
export type ToolAnswer = { json: unknown } | { text: string };

export interface DiscordToolsOptions {
  /** The account's client. One account per set of tools: never looked for, never replaced by another. */
  client: HostClient;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
const clamp = (v: unknown, lo: number, hi: number, d: number): number => Math.max(lo, Math.min(hi, typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : d));
const pick = (a: Obj, keys: readonly string[]): Obj => Object.fromEntries(keys.filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));

/** Each tool's arguments: nothing else is passed on. */
const ARGS: Record<string, readonly string[]> = {
  discord_dms: ["query", "limit"],
  discord_history: ["channelId", "before", "after", "around", "since", "until", "from", "contains", "limit", "select", "resolveReplies"],
  discord_search: ["query", "channelId", "from", "mentions", "has", "before", "after", "limit"],
  discord_user_messages: ["guildId", "userId", "query", "before", "after", "offset", "limit"],
  discord_stats: ["channelId", "since", "until", "groupBy", "topN", "hardCap"],
  discord_pins: ["channelId", "select"],
  discord_threads: ["channelId", "includeArchived", "archivedLimit"],
  discord_find_user: ["query", "limit"],
  discord_member: ["userId"],
  discord_resolveMessage: ["messageId", "channelId", "depth"],
  discord_attachment: ["messageId", "channelId", "index", "maxBytes"],
  discord_emoji: ["query", "guildId", "limit"],
  discord_unread: ["includeGuilds", "mentionsOnly", "limit"],
  discord_guilds: [],
  discord_waitForMessage: ["channelId", "fromUserId", "dmsOnly", "contains", "mentionsViewer", "includeSelf", "maxMatches", "timeoutMs"],
  discord_send: ["content", "channelId", "replyToMessageId", "tts"],
  discord_edit: ["messageId", "content", "channelId"],
  discord_delete: ["messageId", "channelId"],
  discord_react: ["messageId", "emoji", "channelId", "action"],
  discord_ack: ["channelId", "messageId"],
  discord_dm_open: ["userId"],
  discord_organize: ["sidebar", "apply"],
  discord_join: ["invite", "apply"],
  discord_leave: ["guildId", "apply"],
  discord_mute_guild: ["guildId", "action", "duration", "apply"],
};
/** What each tool counts as; the ones with `apply` only count when they do something. */
const WRITES: Record<string, PaceKind> = { discord_send: "send", discord_edit: "change", discord_delete: "change", discord_react: "react", discord_ack: "change", discord_dm_open: "dm", discord_organize: "change", discord_join: "join", discord_leave: "change", discord_mute_guild: "change" };
/** The most one call may read. */
const MOST: Record<string, [string, number, number]> = { discord_history: ["limit", 500, 100], discord_stats: ["hardCap", 2000, 1000], discord_user_messages: ["limit", 100, 50], discord_search: ["limit", 100, 25] };

export class DiscordTools {
  constructor(private readonly o: DiscordToolsOptions) {}

  /** Runs a tool. A refusal, a pace or the wrong account is thrown in words, with nothing tried again. */
  async call(name: string, given: unknown): Promise<ToolAnswer> {
    const c = this.o.client;
    const raw = (given && typeof given === "object" && !Array.isArray(given) ? given : {}) as Obj;
    try {
      if (name === "discord_status") {
        const s = await c.status(true);
        return { text: s.state === "ready" ? `Signed in as ${c.me.name} (@${c.me.username}).` : s.note };
      }
      const keys = ARGS[name];
      if (!keys) throw new Error(`Hub has no tool ${name}.`);
      // (a delete on someone else's account is Persons' Delete message alone: the user's own click, never an agent's)
      if (!c.can(name) || (c.shared && name === "discord_delete")) throw new Error("This account belongs to someone else, so Hub doesn't use that tool on it.");
      const a = pick(raw, keys);
      const most = MOST[name];
      if (most) a[most[0]] = clamp(a[most[0]], 1, most[1], most[2]);
      if (name === "discord_unread") a.countTop = 0;
      const pace = WRITES[name];
      if (pace) return { json: await this.write(name, a, raw, pace) };
      if (name === "discord_member") return { json: await this.member(str(a.userId)) };
      const ms = name === "discord_waitForMessage" ? clamp(a.timeoutMs, 1000, 600_000, 60_000) : 90_000;
      const r = await c.read(name as never, a, { ms: name === "discord_waitForMessage" ? ms + 15_000 : ms });
      return { json: r.images ? { ...(r.result as Obj), images: r.images } : r.result };
    } catch (e) {
      if (e instanceof Paced) throw new Error(`${e.message} Tell the user instead of retrying.`);
      if (!(e instanceof HostError)) throw e;
      const f = hostFailure(e);
      throw new Error(`${f.error}${f.unsure ? " It may have been done: don't retry, and tell the user to check Discord." : ""}`);
    }
  }

  /** One profile: its own limits, and none for a day after Discord refuses one. */
  private async member(userId: string | undefined): Promise<unknown> {
    if (!isSnowflake(userId)) throw new Error("`userId` is required: one Discord user id.");
    await this.o.client.pace.reserve("profile");
    try {
      return (await this.o.client.read("discord_member", { userId })).result;
    } catch (e) {
      if (!hostFailure(e).state && !(e instanceof Error && e.message === `User not found: ${userId}`)) for (const k of ["profile", "avatar"] as const) this.o.client.pace.refused(k);
      throw e;
    }
  }

  private async write(name: string, a: Obj, raw: Obj, pace: PaceKind): Promise<unknown> {
    const c = this.o.client;
    if (ARGS[name]!.includes("apply") && a.apply !== true) {
      // a look at what it would do (no join, no leave)
      return c.write(name, { ...a, apply: false }, { pace: "change" });
    }
    if (name !== "discord_send") {
      let r: unknown;
      try {
        r = await c.write(name, a, { pace });
      } catch (e) {
        if (pace === "join" && !(e instanceof Paced) && !hostFailure(e).state) c.pace.refused("join");
        throw e;
      }
      const o = (r ?? {}) as { joined?: unknown; alreadyMember?: unknown; captchaRequired?: unknown };
      if (name === "discord_join" && o.joined !== true && o.alreadyMember !== true) {
        c.pace.refused("join");
        if (o.captchaRequired === true) return { ...o, note: "Discord wants a captcha, and only the user can solve it, in Discord's window on the MacBook. Don't retry." };
      }
      return r;
    }
    const given = (Array.isArray(raw.files) ? raw.files : []) as { name?: unknown; mime?: unknown; base64?: unknown }[];
    if (given.some((f) => typeof f !== "object" || f === null || typeof f.base64 !== "string")) throw new Error("A file is sent as its bytes, never as a path.");
    const files = checkUploads(given.map((f) => ({ name: String(f.name ?? "file"), type: String(f.mime ?? ""), data: new Uint8Array(Buffer.from(f.base64 as string, "base64")) })));
    if (!str(a.content)?.trim() && !files.length) throw new Error("`content` is required when no `files` are provided.");
    if ((str(a.content)?.length ?? 0) > 2000) throw new Error("Discord messages are at most 2000 characters.");
    // who it goes to: always on someone else's account, where the MacBook checks that the channel is the direct chat with them
    const to = raw.toUserId === undefined || raw.toUserId === "" ? undefined : raw.toUserId;
    if (to !== undefined && !isSnowflake(to)) throw new Error("`toUserId` is one Discord user id.");
    if (c.shared && to === undefined) throw new Error("On someone else's account a message goes only to one person in your direct chat with them: give `toUserId` (their user id) and that chat's `channelId`. Nothing was sent.");
    return c.write(name, a, { pace: files.length ? "upload" : "send", ...(to ? { to: String(to) } : {}), ...(files.length ? { files: files.map((f) => ({ name: f.name, data: f.data })) } : {}) });
  }
}
