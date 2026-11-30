import { describe, expect, test } from "bun:test";
import { guestAccess, guestJson, guestLevel, senderLevel, sendersAccess, ownersCall } from "../src/guest.ts";

const pcs = [
  { id: "ts:igor-win", owner: "u_igor" },
  { id: "ts:igor-linux", owner: "u_igor" },
  { id: "ts:mac", owner: "u_fagner" },
];

describe("guest: someone else's phone on this PC", () => {
  test("the owner's phones (and phones from before accounts) have no limit", () => {
    expect(guestLevel("u_fagner", "u_fagner", pcs, () => "off")).toBeNull();
    expect(guestLevel("", "u_fagner", pcs, () => "off")).toBeNull();
  });

  test("another member's phone gets the most any of their PCs gets here, full when none is set", () => {
    const levels = new Map([["ts:igor-win", "read"]]);
    const of = (pc: string) => levels.get(pc) ?? "full";
    // Only one of Igor's PCs was limited: the other still gets the default.
    expect(guestLevel("u_igor", "u_fagner", pcs, of)).toBe("full");
    levels.set("ts:igor-linux", "edit");
    expect(guestLevel("u_igor", "u_fagner", pcs, of)).toBe("edit");
    levels.set("ts:igor-linux", "off");
    levels.set("ts:igor-win", "off");
    expect(guestLevel("u_igor", "u_fagner", pcs, of)).toBe("off");
    // No PC of theirs in the directory: the levels' default.
    expect(guestLevel("u_sam", "u_fagner", pcs, () => "off")).toBe("full");
    // A level this build doesn't know is skipped.
    expect(guestLevel("u_igor", "u_fagner", pcs, () => "weird")).toBe("full");
  });

  test("whether it may start chats: within the level, with an account that runs there", () => {
    const claude = { kind: "Claude", access: ["plan", "edits", "full"] };
    const opencode = { kind: "OpenCode", access: ["full"] };
    expect(guestJson("full", "Fagner", "mac", [claude])).toEqual({ level: "full", start: true, why: null });
    expect(guestJson("read", "Fagner", "mac", [claude, opencode]).start).toBe(true);
    expect(guestJson("read", "Fagner", "mac", [opencode])).toEqual({ level: "read", start: false, why: "Fagner lets your chats only read on mac, and its accounts run with full access only" });
    expect(guestJson("off", "Fagner", "mac", [claude])).toEqual({ level: "off", start: false, why: "Fagner doesn't let your PCs' chats use mac" });
    expect(guestJson("off", "", "mac", [claude]).why).toBe("mac's owner doesn't let your PCs' chats use mac");
    expect(guestJson("full", "Fagner", "mac", [])).toEqual({ level: "full", start: false, why: "mac has no agent account signed in" });
  });

  test("a chat it starts runs at most at its level", () => {
    const all = ["plan", "edits", "full"];
    const who = { me: "mac", owner: "Fagner" };
    expect(guestAccess("full", "full", all, who)).toEqual({ access: "full" });
    expect(guestAccess("edit", "full", all, who)).toEqual({ access: "edits" });
    expect(guestAccess("read", "edits", all, who)).toEqual({ access: "plan" });
    expect(guestAccess("edit", "plan", all, who)).toEqual({ access: "plan" });
    expect(guestAccess("read", "full", ["full"], who)).toEqual({ why: "Fagner lets your chats only read on mac, and this account runs with full access only" });
    expect("why" in guestAccess("off", "plan", all, who)).toBe(true);
  });
});

describe("whose a call is (the tabs' routes)", () => {
  const tokens = [
    { token: "owner", fp: "f1", account: "u_owner" },
    { token: "mate", fp: "f2", account: "u_mate" },
    { token: "paired", fp: "f3", account: "hub:f3" },
    { token: "posing", fp: "f4", account: "hub:f3" },
    { token: "old", fp: "", account: "" },
  ];
  const mine = (token: string, over: { me?: string; paired?: string[]; from?: unknown; local?: true } = {}): boolean =>
    ownersCall({ token, ...(over.local ? { local: over.local } : {}), ...("from" in over ? { from: over.from } : {}) }, { tokens, me: over.me ?? "u_owner", paired: (fp) => (over.paired ?? ["f3"]).includes(fp) });

  test("this PC's own, its account's phones, and phones paired with it", () => {
    expect(mine("", { local: true })).toBe(true);
    for (const t of ["owner", "paired", "old"]) expect([t, mine(t)]).toEqual([t, true]);
  });

  test("nobody else's, nor what can't be told", () => {
    for (const t of ["", "mate", "posing", "unknown"]) expect([t, mine(t)]).toEqual([t, false]);
    expect(mine("paired", { paired: [] })).toBe(false);
    expect(mine("owner", { me: "" })).toBe(false);
    expect(mine("mate", { me: "" })).toBe(false);
  });

  test("never one another PC forwards, with or without a token", () => {
    for (const t of ["", "owner", "paired"]) for (const from of [{ peer: "pc:b" }, null]) {
      expect(mine(t, { from })).toBe(false);
      expect(mine(t, { from, local: true })).toBe(false);
    }
  });
});

test("a sender's level: a PC's is its key's, never one it says; not known, the lowest set here", () => {
  const pcs = [{ id: "pc:a", owner: "u_a", fp: "ka" }, { id: "pc:b", owner: "u_b", fp: "kb" }, { id: "pc:b2", owner: "u_b", fp: "kb2" }, { id: "pc:twice", owner: "u_b", fp: "ka" }];
  const levels: Record<string, string> = { "pc:a": "full", "pc:b": "read", "pc:b2": "edit", "pc:twice": "edit" };
  const at = (by: Parameters<typeof senderLevel>[0], set = Object.values(levels)) => senderLevel(by, { me: "u_me", pcs, levelOf: (pc) => levels[pc] ?? "full", set });
  expect([at({ fp: "kb" }), at({ fp: "kb2" })]).toEqual(["read", "edit"]);
  expect(at({ fp: "ka" })).toBe("edit");
  // A phone's: the most any of that person's PCs gets.
  expect([at({ phone: "u_b" }), at({ phone: "u_none" })]).toEqual(["edit", "full"]);
  for (const by of [null, { fp: "" }, { fp: "not listed" }, { phone: "" }]) expect([at(by), at(by, []), at(by, ["full", "off"])]).toEqual(["read", "full", "off"]);
  const choices = ["full", "edits", "plan"];
  const access = (l: string[], asked: string, c = choices) => sendersAccess(l, asked, c, { me: "pc", owner: "Ana" });
  expect([access(["full", "edit"], "full"), access(["full", "edit"], "plan"), access(["full"], "full")]).toEqual([{ access: "edits" }, { access: "plan" }, { access: "full" }]);
  for (const r of [access(["full", "off"], "plan"), access([], "plan"), access(["made up"], "plan"), access(["read"], "full", ["full"])]) expect(r).toHaveProperty("why");
});
