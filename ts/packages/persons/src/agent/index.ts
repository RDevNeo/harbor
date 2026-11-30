// Hub's agents' Discord: every Discord account in the registry, through Discord Host (discord.ts), with no setting to
// turn it on or off (the user's choice: Hub's AI may use every account). The account is picked on every call and never
// replaced by another: the one whose owner is "me" unless the call names one (`account`: a username or user id), and
// another person's only when named. One that isn't signed in is said, never worked around. Every answer says which
// account it was. Reached from `hub app discord` (packages/mcp/src/discord.ts) over POST v1/persons/agent/discord.
import { type Account, type HostClient, hostFailure, isMine } from "@harbor/connections";
import { DiscordTools, type ToolAnswer } from "./discord.ts";

export { DiscordTools, type ToolAnswer } from "./discord.ts";

/** What the agents' Discord needs of Persons: the accounts as the registry has them now, and each one's one client
 *  (the one Persons uses too, so the pace log is shared). */
export interface AgentDiscordDeps {
  accounts(): Account[];
  client(account: string): HostClient | null;
}

export interface AgentDiscordInfo {
  accounts: { account: string; whose: string; default: boolean }[];
}

/** "@ana (yours)", "@fagner (Fagner's)". */
export function whoIs(a: Account): string {
  const name = a.identity?.username ? `@${a.identity.username}` : (a.label ?? a.id);
  return `${name} (${isMine(a) ? "yours" : a.owner.who === "person" ? `${a.owner.name}'s` : "someone else's"})`;
}

const norm = (s: string): string => s.trim().replace(/^@/, "").toLowerCase();

export class AgentDiscord {
  private readonly tools = new Map<HostClient, DiscordTools>();

  constructor(private readonly d: AgentDiscordDeps) {}

  private live(): Account[] {
    return this.d.accounts().filter((a) => a.kind === "discord" && !a.removed && !!a.identity);
  }

  /** The default: the one account that's yours. */
  private mine(): Account | string {
    const mine = this.live().filter(isMine);
    if (mine.length === 1) return mine[0]!;
    const all = this.live().map(whoIs).join(", ");
    return mine.length ? `More than one Discord account is yours (${all}): name one with \`account\`.` : `None of Hub's Discord accounts is yours${all ? ` (${all})` : ""}: name one with \`account\` only if the user asked for it.`;
  }

  /** Exactly the account named, or yours; why not, in words, otherwise. Never another one. */
  pick(named: unknown): Account | string {
    if (named === undefined || named === null || named === "") return this.mine();
    if (typeof named !== "string") return "`account` is a Discord username (or user id).";
    const want = norm(named);
    const found = this.live().filter((a) => norm(a.identity?.username ?? "") === want || a.identity?.value === want);
    if (found.length === 1) return found[0]!;
    return `Hub has no Discord account ${named}. Its accounts: ${this.live().map(whoIs).join(", ") || "none"}.`;
  }

  info(): AgentDiscordInfo {
    const def = this.mine();
    return { accounts: this.live().map((a) => ({ account: whoIs(a), whose: isMine(a) ? "yours" : a.owner.who === "person" ? a.owner.name : "unknown", default: typeof def !== "string" && def.id === a.id })) };
  }

  private toolsOf(c: HostClient): DiscordTools {
    let t = this.tools.get(c);
    if (!t) this.tools.set(c, (t = new DiscordTools({ client: c })));
    return t;
  }

  /** One tool call, on the account it names or yours. The answer says which account it was. */
  async run(tool: string, given: unknown): Promise<(ToolAnswer & { account: string }) | { error: string }> {
    const args = (given && typeof given === "object" && !Array.isArray(given) ? given : {}) as Record<string, unknown>;
    if (tool === "discord_status" && (args.account === undefined || args.account === "")) return { text: await this.statusAll(), account: "" };
    const a = this.pick(args.account);
    if (typeof a === "string") return { error: a };
    const who = whoIs(a);
    const c = this.d.client(a.id);
    if (!c) return { error: `${who} isn't set up on Discord Host here, so nothing was done. No other account was used.` };
    // how it is now (Discord Host's GET /status alone): one that isn't signed in is said, never replaced
    const s = await c.status(tool === "discord_status");
    if (tool === "discord_status") return { text: s.state === "ready" ? `${who}: signed in.` : `${who}: ${s.note}`, account: who };
    if (s.state !== "ready") return { error: `${who} can't be used now: ${s.note}. Nothing was done, and no other account was used. Tell the user.` };
    try {
      return { ...(await this.toolsOf(c).call(tool, args)), account: who };
    } catch (e) {
      return { error: `${who}: ${hostFailure(e).error}` };
    }
  }

  /** Every account and how it is, the default said. */
  private async statusAll(): Promise<string> {
    const def = this.mine();
    const lines = await Promise.all(
      this.live().map(async (a) => {
        const c = this.d.client(a.id);
        const s = c ? await c.status(true) : null;
        const how = !s ? "not set up on Discord Host here" : s.state === "ready" ? "signed in" : s.note;
        return `${whoIs(a)}${typeof def !== "string" && def.id === a.id ? ", the default" : ""}: ${how}`;
      }),
    );
    if (!lines.length) return "Hub has no Discord account.";
    return `${lines.join("\n")}\n${typeof def === "string" ? def : `Tools use ${whoIs(def)} unless a call names another account (\`account\`: its username). Use someone else's account only when the user asked for it.`}`;
  }
}
