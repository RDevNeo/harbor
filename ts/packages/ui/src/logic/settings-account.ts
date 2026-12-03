import type { AccountDirectory, AccountPc, AccountPendingInvite, AccountStatus, AccountUser } from "@harbor/net";
import { badge, btn, copy, gap, list, row, rows, status, title, type Block, type BlockImage, type BlockTab } from "./settings-blocks.ts";
import { devicesPressed, devicesSubmitted, newDevicesState, ownDeviceRows, renameForm, thisPcRow, type DevicesHost, type DevicesState } from "./settings-devices.ts";

/** The part of `AccountService` this tab reads and presses. */
export interface AccountPort {
  status(): AccountStatus;
  account(): AccountUser | null;
  invites(): AccountPendingInvite[];
  workspace(): string;
  directory(): AccountDirectory;
  configured(): boolean;
  signIn(): Promise<void>;
  cancelSignIn(): void;
  signOut(): void;
  chooseWorkspace(ws: string): Promise<void>;
  invite(ws: string, email: string): Promise<void>;
  acceptInvite(id: string): Promise<void>;
  declineInvite(id: string): Promise<void>;
  cancelInvite(ws: string, id: string): Promise<void>;
  removeMember(ws: string, user: string): Promise<void>;
}

export interface AccountHost {
  account: AccountPort;
  /** This PC's TLS key. */
  myFp(): string;
  /** Keys of the workspace's PCs this PC is linked to now. */
  onlineFps(): ReadonlySet<string>;
  openUrl(url: string): void;
  /** Unix seconds. */
  now(): number;
  /** The machines shown under each person (this PC, the peer PCs, the phones); none in a bare rig. */
  devices?: DevicesHost;
  /** A person's photo by its URL, round (null until it's here, or none): in their row's icon place. */
  photo?: (url: string) => BlockImage | null;
}

/** This PC (with its SSH devices, `known` PCs aside), then (while it's renamed) the rename form. */
function thisPc(d: DevicesHost | undefined, ds: DevicesState, known: readonly AccountPc[] = []): Block[] {
  if (!d) return [];
  return [title("This PC"), list([thisPcRow(d, ds), ...ownDeviceRows(d, known)], ""), ...(ds.renaming ? [renameForm(d)] : [])];
}

/**
 * The This PC page (slug `account`, once Settings › Workspace): this PC's name and key, and the machines it added over
 * SSH. No workspace, people, invitations, PCs list or Sign out since 2026-12-03: the account's sign-in and the
 * workspace stay under the hood (the mesh, the backup PCs, the phones' failover; `hub account`, `hub mesh` on the
 * command line), so the page only asks for a sign-in when there is none or it ran out.
 */
export function accountBlocks(host: AccountHost, ds: DevicesState = newDevicesState()): Block[] {
  const d = host.devices;
  const acc = host.account;
  const st = acc.status();
  const out: Block[] = banners(st, acc.account() !== null);
  const me = acc.account();
  if (!me) {
    out.push(
      rows([
        row("Sign in with Google", {
          desc: "Your PCs and phones find each other through your account: the phone moves to another of your PCs when this one is off.",
          buttons: [st.signingIn ? btn("cancel", "Cancel") : btn("signin", "Sign in", { variant: "primary" })],
        }),
      ]),
    );
    if (st.signingIn && st.url !== "") out.push(status(badge(""), "Waiting for the browser.", { before: 14, buttons: [btn("open_page", "Open the page again")] }));
    if (!acc.configured()) out.push(copy("This build of Hub has no account service set up (a development build).", 12, { before: 14 }));
    if (out.length > 0) out.push(gap(14));
  } else if (st.signingIn && st.url !== "") {
    out.push(status(badge(""), "Waiting for the browser.", { buttons: [btn("open_page", "Open the page again"), btn("cancel", "Cancel")] }), gap(14));
  }
  // The other PCs' own SSH machines are theirs, and a machine named like one of them is that PC.
  const peers = d && me ? d.peers().filter((p) => p.fp !== host.myFp()) : [];
  out.push(...thisPc(d, ds, peers));
  return out;
}

/** Sign-in ran out, the service can't be reached, an error: above the page. */
function banners(st: AccountStatus, signedIn: boolean): Block[] {
  const out: Block[] = [];
  const before = () => ({ before: out.length > 0 ? 8 : 0 });
  if (st.expired && signedIn) {
    out.push(status(badge("Sign in again", "amber"), "Your sign-in ran out. Everything keeps working here; sign in again so your phones and other PCs keep finding this one.", { buttons: st.signingIn ? [] : [btn("signin", "Sign in", { variant: "primary" })] }));
  }
  if (st.error !== "") out.push(status(badge("Account", "red"), st.error, before()));
  if (out.length > 0) out.push(gap(10));
  return out;
}

/** The tab's controls over `host`. */
export function accountTab(host: AccountHost): BlockTab {
  const acc = host.account;
  const ds = newDevicesState();
  const press = (key: string): void => {
    if (host.devices && devicesPressed(host.devices, ds, key)) return;
    if (key === "signin") void acc.signIn();
    else if (key === "cancel") acc.cancelSignIn();
    else if (key === "open_page") host.openUrl(acc.status().url);
  };
  return {
    blocks: () => accountBlocks(host, ds),
    pressed: press,
    toggled: () => {},
    edited: () => {},
    submitted(key, values) {
      if (host.devices) devicesSubmitted(host.devices, ds, key, values);
      return "";
    },
  };
}
