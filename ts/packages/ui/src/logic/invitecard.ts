/** An invitation to someone's PCs (a workspace, under the hood), as the account service lists it (account.ts `AccountPendingInvite`). */
export interface Invite {
  id: string;
  ws_name: string;
  inviter_name: string;
  email: string;
}

/** The main window's invitation card (top right): the first invitation not closed this run, or null. */
export interface InviteCard {
  id: string;
  title: string;
  body: string;
}

/** A workspace's name as the UI shows it: no "workspace" in the UI (2026-12-03), so "Sam's workspace" (the service's
 *  default name) is "Sam's PCs", and the word in any other name "PCs" too (the phone's Account.wsLabel). */
export function pcsLabel(name: string): string {
  return name.replace(/\bworkspace\b/gi, "PCs");
}

export function inviteCard(invites: readonly Invite[], closed: readonly string[]): InviteCard | null {
  const open = invites.filter((i) => !closed.includes(i.id));
  const inv = open[0];
  if (inv === undefined) return null;
  const more = open.length - 1;
  const title =
    inv.ws_name === ""
      ? inv.inviter_name === ""
        ? "You're invited to use someone's PCs"
        : `${inv.inviter_name} invited you to use their PCs`
      : inv.inviter_name === ""
        ? `You're invited to ${pcsLabel(inv.ws_name)}`
        : `${inv.inviter_name} invited you to ${pcsLabel(inv.ws_name)}`;
  return {
    id: inv.id,
    title,
    body: `Accept to use its PCs and see its chats on all your devices.${more > 0 ? ` ${more} more ${more === 1 ? "invitation waits" : "invitations wait"}.` : ""}`,
  };
}
