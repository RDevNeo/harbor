import { expect, test } from "bun:test";
import { accountActions, accountsToAdd, type AccountJson } from "../src/tabs/persons/accounts.ts";
import { blockedNote, composerHint } from "../src/tabs/persons/menus.ts";
import { friendButton } from "../src/tabs/persons/view.ts";

const acc = (id: string, o: Partial<AccountJson> = {}): AccountJson => ({ id, kind: "discord", label: `${id} · @${id}`, ready: true, note: "", used: false, default: false, sections: [], runtimes: [`r-${id}`], canSignIn: false, ...o });

test("the accounts to choose, with how each is; choosing only uses it", () => {
  const list = [acc("a", { used: true, default: true }), acc("b", { ready: false, note: "The MacBook is offline" })];
  expect(accountsToAdd(list)).toEqual([{ label: "b · @b", sub: "The MacBook is offline", do: { act: "use", account: "b" } }]);
  // two sign-ins of one account: which one is the user's choice
  expect(accountsToAdd([acc("w", { runtimes: ["w1", "w2"] })]).map((e) => e.do)).toEqual([{ act: "use", account: "w", runtime: "w1" }, { act: "use", account: "w", runtime: "w2" }]);
});

test("an account the section uses: change it, make it the default, remove it; nothing signs out", () => {
  const list = [acc("a", { used: true, default: true }), acc("b")];
  expect(accountActions(list, "a", "Stores")).toEqual([
    { label: "Change to b · @b", sub: "Connected", do: { act: "use", account: "b", instead: "a" } },
    { label: "Remove from Stores", sub: "It stays signed in", do: { act: "unuse", account: "a" } },
  ]);
  const both = [acc("a", { used: true, default: true }), acc("b", { used: true, canSignIn: true })];
  expect(accountActions(both, "b", "Stores").map((e) => e.do.act)).toEqual(["sign-in", "default", "unuse"]);
  expect(accountActions(list, "b", "Stores")).toEqual([]);
});

test("the composer says whose account it's from, or why it can't send; Add friend only before they write", () => {
  expect(composerHint({ toAi: false, forwarded: false, name: "Lua", kind: "discord", me: "Ana · @ana" })).toBe("Message Lua on Discord as Ana · @ana");
  expect(blockedNote({ hasAccount: true, hasPeer: true, connected: false, kind: "discord", error: "The MacBook is offline" })).toBe("The MacBook is offline. You can still read this chat.");
  expect([friendButton("none"), friendButton(null)]).toEqual(["add", ""]);
});
