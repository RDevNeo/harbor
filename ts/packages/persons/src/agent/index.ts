// Hub's agents' Discord. It's off, for every account, until Hub checks on each call what the user let AI do with that
// account in that place (the registry's AI grants, packages/connections). The tools are here, on Discord Host
// (discord.ts), but nothing reaches them: no setting, file or call turns them on, and no account stands in for another.
// Every way to them answers OFF: `hub app discord` (packages/mcp/src/discord.ts) and POST v1/persons/agent/discord.

export { DiscordTools, type ToolAnswer } from "./discord.ts";

/** Why, for agents and the user. (packages/mcp/src/discord.ts says the same.) */
export const OFF = "Hub's Discord tools for AI are off for now: AI can't read or send on any Discord account. Tell the user, and don't try another way.";

export interface AgentDiscordInfo {
  connection: null;
  label: null;
  status: "off";
  account: null;
  error: string;
  qr: null;
}

export class AgentDiscord {
  info(): AgentDiscordInfo {
    return { connection: null, label: null, status: "off", account: null, error: OFF, qr: null };
  }

  /** Any tool call: refused, whatever it is. */
  async run(_tool: string, _args: unknown): Promise<{ error: string }> {
    return { error: OFF };
  }
}
