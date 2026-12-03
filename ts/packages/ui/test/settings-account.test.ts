import { describe, expect, test } from "bun:test";
import { newHost, newPeer, type AccountDir, type AccountDirectory, type AccountPendingInvite, type AccountStatus, type AccountUser } from "@harbor/net";
import { accountBlocks, accountTab, type AccountHost, type AccountPort } from "../src/logic/settings-account.ts";
import type { Block } from "../src/logic/settings-blocks.ts";
import type { DevicesHost } from "../src/logic/settings-devices.ts";

const NOW = 1_000_000;
const MINE = "a".repeat(64);
const OTHER = "b".repeat(64);

const quiet = (): AccountStatus => ({ signingIn: false, url: "", error: "", expired: false, offlineSince: 0, pick: false, syncedAt: 0, busy: false, notice: "" });
const ws = (id: string, name: string, role: "owner" | "member", personal = false) => ({ id, name, role, personal });

class Fake implements AccountPort {
  calls: string[] = [];
  st = quiet();
  user: AccountUser | null = null;
  pending: AccountPendingInvite[] = [];
  ws = "";
  dir: AccountDirectory = { at: 0, peers: [], workspaces: [] };
  isConfigured = true;
  status() {
    return this.st;
  }
  account() {
    return this.user;
  }
  invites() {
    return this.pending;
  }
  workspace() {
    return this.ws;
  }
  directory() {
    return this.dir;
  }
  configured() {
    return this.isConfigured;
  }
  async signIn() {
    this.calls.push("signIn");
  }
  cancelSignIn() {
    this.calls.push("cancelSignIn");
  }
  signOut() {
    this.calls.push("signOut");
  }
  async chooseWorkspace(w: string) {
    this.calls.push(`choose ${w}`);
  }
  async invite(w: string, email: string) {
    this.calls.push(`invite ${w} ${email}`);
  }
  async acceptInvite(id: string) {
    this.calls.push(`accept ${id}`);
  }
  async declineInvite(id: string) {
    this.calls.push(`decline ${id}`);
  }
  async cancelInvite(w: string, id: string) {
    this.calls.push(`cancelInvite ${w} ${id}`);
  }
  async removeMember(w: string, u: string) {
    this.calls.push(`remove ${w} ${u}`);
  }
}

const host = (account: Fake, online: string[] = []): AccountHost => ({ account, myFp: () => MINE, onlineFps: () => new Set(online), openUrl: (u) => account.calls.push(`open ${u}`), now: () => NOW });

const dirOf = (role: "owner" | "member"): AccountDir => ({
  ...ws("w1", "Home", role),
  members: [
    { id: "u1", name: "Ana", email: "ana@example.com", role },
    { id: "u2", name: "", email: "leo@example.com", role: "member" },
  ],
  pcs: [
    { fp: MINE, id: "pc:a", name: "desk", addrs: [], owner: "u1", owner_name: "Ana", seen: NOW - 120, version: "0.1.0" },
    { fp: OTHER, id: "pc:b", name: "laptop", addrs: [], owner: "", owner_name: "", seen: NOW - 7200, version: "" },
  ],
  devices: [],
  invites: [{ id: "i1", email: "mia@example.com", at: NOW - 3600, no_account: false, near: "" }],
});

function signedIn(role: "owner" | "member"): Fake {
  const f = new Fake();
  f.user = { id: "u1", email: "ana@example.com", name: "Ana", image: "", workspaces: [ws("w1", "Home", role), ws("w2", "Studio", "member"), ws("w3", "Mine", "owner", true)] };
  f.ws = "w1";
  f.dir = { at: 0, peers: [], workspaces: [dirOf(role), { ...dirOf("member"), ...ws("w2", "Studio", "member"), members: [], pcs: [] }, { ...dirOf("owner"), ...ws("w3", "Mine", "owner", true) }] };
  return f;
}

const kinds = (b: Block[]) => b.map((x) => x.kind);
const titles = (b: Block[]) => b.filter((x) => x.kind === "title").map((x) => x.title);
const buttonKeys = (b: Block[]) => b.flatMap((x) => [...x.buttons, ...x.rows.flatMap((r) => r.buttons)]).map((x) => x.key);

describe("Settings › This PC (once Workspace): no workspace, people, invitations, PCs or Sign out", () => {
  const pc = (fp: string, name: string, owner: string, owner_name: string, via: string[], seen = NOW - 60) => ({ fp, id: `pc:${name}`, name, addrs: [], owner, owner_name, seen, version: "0.131.0", via });
  function devicesOf(calls: string[]): DevicesHost {
    return {
      now: () => NOW,
      me: () => ({ id: "pc:a", name: "desk" }),
      myFp: () => MINE,
      versionLabel: () => "0.132.0",
      peers: () => [pc(OTHER, "laptop", "u2", "Leo", ["Home"]), pc("c".repeat(64), "render", "u9", "Kai", ["Studio"], NOW - 5)],
      meshPeers: () => [
        newPeer({ id: "pc:laptop", fp: OTHER, online: true, version: "0.109.0.ts", update: { build: "0.171.4+0d56ad0" }, devices: [{ id: "ssh:1", name: "Mac", os: "macOS" }, { id: "ssh:2", name: "render", os: "linux" }] }),
        newPeer({ id: "pc:render", fp: "c".repeat(64), devices: [{ id: "ssh:4", name: "nas", os: "linux" }] }),
      ],
      rename: (n) => calls.push(`rename ${n}`),
      copy: (t) => calls.push(`copy ${t.slice(0, 4)}`),
      phones: () => [
        { fp: "d".repeat(64), name: "Pixel", account: "u1", accountName: "Ana" },
        { fp: "e".repeat(64), name: "", account: "u2", accountName: "Leo" },
      ],
      signOutPhone: (fp) => calls.push(`signout ${fp.slice(0, 4)}`),
      ssh: { devices: () => [[newHost({ id: "ssh:1", name: "Build PC", host: "10.0.0.3" }), false]], remove: (id) => calls.push(`ssh ${id}`) },
    };
  }


  test("signed out, it offers the sign-in (the mesh and the phones' failover need it), then this PC", () => {
    const f = new Fake();
    const b = accountBlocks({ ...host(f), devices: devicesOf([]) });
    expect(b[0]?.rows[0]?.title).toBe("Sign in with Google");
    expect(b[0]?.rows[0]?.buttons.map((x) => [x.key, x.label, x.variant])).toEqual([["signin", "Sign in", "primary"]]);
    expect(titles(b)).toEqual(["This PC"]);
    const pcList = b[b.findIndex((x) => x.title === "This PC") + 1];
    expect(pcList?.rows.map((r) => r.title)).toEqual(["desk", "Build PC"]);
  });

  test("waiting for the browser can be cancelled", () => {
    const f = new Fake();
    f.st = { ...quiet(), signingIn: true, url: "http://127.0.0.1:1/x" };
    const b = accountBlocks(host(f));
    expect(b[0]?.rows[0]?.buttons.map((x) => x.key)).toEqual(["cancel"]);
    expect(b[1]?.text).toBe("Waiting for the browser.");
    const tab = accountTab(host(f));
    tab.pressed("open_page");
    tab.pressed("cancel");
    expect(f.calls).toEqual(["open http://127.0.0.1:1/x", "cancelSignIn"]);
  });

  test("a build without a service says so", () => {
    const f = new Fake();
    f.isConfigured = false;
    expect(accountBlocks(host(f)).some((x) => x.text.includes("a development build"))).toBe(true);
  });

  test("a sign-in that ran out and an error sit above the page; no Offline or Synced lines", () => {
    const f = signedIn("owner");
    f.st = { ...quiet(), expired: true, offlineSince: NOW - 600, error: "boom", syncedAt: NOW - 30 };
    const b = accountBlocks(host(f));
    expect(b.slice(0, 2).map((x) => x.badge.text)).toEqual(["Sign in again", "Account"]);
    expect(b[2]?.kind).toBe("gap");
    expect(b.some((x) => x.text.startsWith("Synced") || x.badge.text === "Offline")).toBe(false);
  });

  test("signed in: only this PC and its SSH machines, nothing about the workspace", () => {
    const f = signedIn("owner");
    f.pending = [{ id: "x1", ws: "w9", ws_name: "Other", email: "ana@example.com", inviter_name: "Kai", at: NOW - 60 }];
    const b = accountBlocks({ ...host(f), devices: devicesOf([]) });
    expect(titles(b)).toEqual(["This PC"]);
    expect(kinds(b)).toEqual(["title", "list"]);
    expect(b[1]?.rows.map((r) => [r.title, r.badges.map((x) => x.text), r.line])).toEqual([
      ["desk", ["This PC"], "Hub 0.132.0 · key aaaa aaaa aaaa aaaa"],
      ["Build PC", [], "SSH · offline"],
    ]);
    expect(buttonKeys(b)).toEqual(["rename", "copy_key", "ssh_remove:ssh:1"]);
    expect(JSON.stringify(b)).not.toMatch(/Home|Leo|leo@|Pixel|Invite|Sign out|workspace/i);
  });

  test("Rename opens its form under this PC; the device buttons reach the host; the old workspace keys do nothing", () => {
    const calls: string[] = [];
    const f = signedIn("owner");
    const tab = accountTab({ ...host(f), devices: devicesOf(calls) });
    tab.pressed("rename");
    const b = tab.blocks();
    const at = b.findIndex((x) => x.key === "rename");
    expect(b[at - 1]?.rows[0]?.title).toBe("desk");
    expect(b[at]?.fields[0]?.text).toBe("desk");
    tab.submitted("rename", ["Studio PC"]);
    expect(tab.blocks().some((x) => x.key === "rename")).toBe(false);
    tab.pressed("copy_key");
    tab.pressed("ssh_remove:ssh:1");
    for (const k of ["signout", "remove:u2", "leave:w2", "accept:i1", "decline:i1", "use:w2", "cancel_invite:i1"]) tab.pressed(k);
    tab.submitted("invite", ["new@example.com"]);
    expect(calls).toEqual(["rename Studio PC", "copy aaaa", "ssh ssh:1"]);
    expect(f.calls).toEqual([]);
  });
});
