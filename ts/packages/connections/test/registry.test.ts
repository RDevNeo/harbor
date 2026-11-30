import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkRegistry, emptyRegistry, readRegistry, Registry, registerHosts, registryFile, type Kind, type Place, type RegistryData } from "../src/index.ts";

const stores: Place = { type: "persons", id: "stores" };
const creators: Place = { type: "persons", id: "creators" };
const shop: Place = { type: "store", id: "g_1" };
const local = (id: string, kind: Kind) => ({ id, kind, type: "local" as const, host: "", instance: null, secret: `persons/${id}` });
const host = (port: number, id: string, username: string) => ({ port, tokenFile: `.config/h${port}/token`, user: { id, username }, name: username, owner: { who: "me" as const } });

function two(): { reg: Registry; a: string; b: string } {
  const reg = new Registry(null);
  registerHosts(reg, { machine: "Mac", hosts: [host(9001, "100000000000000001", "ana"), host(9002, "200000000000000002", "bob")] });
  return { reg, a: reg.byIdentity("discord", "100000000000000001")!.id, b: reg.byIdentity("discord", "200000000000000002")!.id };
}

test("ids are opaque and stable, and registering the hosts again changes nothing", () => {
  const { reg, a } = two();
  expect(a).toMatch(/^acc_[0-9a-f]{16}$/);
  const before = JSON.stringify(reg.data);
  registerHosts(reg, { machine: "Mac", hosts: [host(9001, "100000000000000001", "ana"), host(9002, "200000000000000002", "bob")] });
  expect(JSON.stringify(reg.data)).toBe(before);
  // an unlisted one isn't used any more; its account and ids stay
  registerHosts(reg, { machine: "Mac", hosts: [host(9002, "200000000000000002", "bob")] });
  expect(reg.runtimes(a)[0]).toMatchObject({ type: "none", secret: null, instance: null });
});

test("resolve gives exactly the account, or an error, never another one", () => {
  const { reg, a, b } = two();
  expect(() => reg.resolve(stores, "discord")).toThrow("No Discord account is used here");
  reg.addUse(stores, a);
  expect(reg.resolve(stores, "discord").account.id).toBe(a);
  expect(() => reg.resolve(stores, "discord", b)).toThrow("isn't used here");
  expect(() => reg.resolve(creators, "discord")).toThrow();
  expect(() => reg.resolve(stores, "gmail")).toThrow();
  reg.addUse(stores, b);
  expect(reg.resolve(stores, "discord").account.id).toBe(a);
  expect(reg.resolve(stores, "discord", b).account.id).toBe(b);
  reg.setDefault(stores, b);
  expect(reg.resolve(stores, "discord").account.id).toBe(b);
  // three here and the default removed: nobody takes its place by itself
  reg.addRuntime(local("x-discord", "discord"));
  reg.addUse(stores, reg.accountOf("x-discord")!.id);
  reg.removeUse(stores, b);
  expect(() => reg.resolve(stores, "discord")).toThrow("More than one account");
});

test("a store's own account wins over Stores', for that kind only", () => {
  const { reg, a, b } = two();
  reg.addUse(stores, a);
  expect(reg.resolve(shop, "discord").account.id).toBe(a);
  reg.addUse(shop, b);
  expect(reg.resolve(shop, "discord").account.id).toBe(b);
  expect(() => reg.resolve(shop, "discord", a)).toThrow("isn't used here");
  expect(reg.resolve({ type: "store", id: "g_2" }, "discord").account.id).toBe(a);
});

test("change and remove touch only that place; nothing is signed out", () => {
  const { reg, a, b } = two();
  reg.addUse(stores, a);
  reg.addUse(creators, a);
  reg.addUse(stores, b, { instead: a });
  expect(reg.usesIn(stores).map((u) => [u.account, u.default])).toEqual([[b, true]]);
  expect(reg.usesIn(creators).map((u) => u.account)).toEqual([a]);
  expect(() => reg.addUse(stores, a, { instead: a === b ? "" : "acc_none" })).toThrow("to change");
  const runtimes = JSON.stringify(reg.runtimes());
  reg.removeUse(creators, a);
  expect(reg.usesOf(a)).toEqual([]);
  expect(reg.accounts("discord").map((x) => x.id)).toContain(a);
  expect(JSON.stringify(reg.runtimes())).toBe(runtimes);
});

test("changing to an account already there keeps one use of it, with the default", () => {
  const { reg, a, b } = two();
  reg.addUse(stores, a);
  reg.addUse(stores, b);
  reg.addUse(stores, b, { instead: a });
  expect(reg.usesIn(stores).map((u) => [u.account, u.default])).toEqual([[b, true]]);
});

test("removing an account keeps its ids and sign-ins, and adding it again gives it back unused", () => {
  const { reg, a } = two();
  reg.addUse(stores, a);
  reg.setAiAccess(stores, a, "read");
  const rt = reg.runtimes(a)[0]!.id;
  reg.removeAccount(a);
  expect(reg.accounts("discord").some((x) => x.id === a)).toBe(false);
  expect(() => reg.addUse(stores, a)).toThrow("No such account");
  registerHosts(reg, { machine: "Mac", hosts: [host(9001, "100000000000000001", "ana")] });
  expect(reg.account(a)?.removed).toBe(true);
  reg.restoreAccount(a);
  expect([reg.usesOf(a), reg.runtimes(a)[0]!.id, reg.aiAccess(stores, a)]).toEqual([[], rt, null]);
});

test("AI gets nothing by a use: only the user's choice, for that place, gone with the use", () => {
  const { reg, a, b } = two();
  reg.addUse(stores, a);
  reg.addUse(creators, a);
  expect(reg.aiAccess(stores, a)).toBeNull();
  expect(() => reg.setAiAccess(stores, b, "read")).toThrow("isn't used here");
  reg.setAiAccess(stores, a, "read_send");
  expect([reg.aiAccess(stores, a), reg.aiAccess(creators, a)]).toEqual(["read_send", null]);
  reg.addUse(stores, b, { instead: a });
  expect([reg.aiAccess(stores, a), reg.aiAccess(stores, b)]).toEqual([null, null]);
});

test("the first identity is pinned; someone else later is refused, a new username isn't", () => {
  const reg = new Registry(null);
  reg.addRuntime(local("wa1", "whatsapp"));
  expect(reg.sawIdentity("wa1", { value: "5511900000001" })).toBe(true);
  expect(reg.sawIdentity("wa1", { value: "5511900000002" })).toBe(false);
  expect(reg.accountOf("wa1")!.identity!.value).toBe("5511900000001");
  expect(reg.sawIdentity("wa1", { value: "5511900000001", username: "+55 11" })).toBe(true);
  expect(reg.accountOf("wa1")!.identity!.username).toBe("+55 11");
  expect(reg.sawIdentity("nobody", { value: "1" })).toBe(false);
});

test("one WhatsApp number is one account with its sign-ins apart; a Gmail address is only a suggestion", () => {
  const reg = new Registry(null);
  for (const [id, kind] of [["wa1", "whatsapp"], ["wa2", "whatsapp"], ["g1", "gmail"], ["g2", "gmail"]] as const) {
    reg.addRuntime(local(id, kind));
    reg.addUse(id.endsWith("1") ? stores : creators, reg.accountOf(id)!.id);
  }
  reg.setAiAccess(creators, reg.accountOf("wa2")!.id, "read");
  for (const id of ["wa1", "wa2"]) expect(reg.sawIdentity(id, { value: "5511900000001" })).toBe(true);
  for (const id of ["g1", "g2"]) expect(reg.sawIdentity(id, { value: "a@example.com" })).toBe(true);
  const wa = reg.accountOf("wa1")!;
  expect(reg.accountOf("wa2")!.id).toBe(wa.id);
  expect(reg.runtimes(wa.id).map((r) => r.id)).toEqual(["wa1", "wa2"]);
  expect(reg.resolve(stores, "whatsapp").runtime.id).toBe("wa1");
  expect(reg.resolve(creators, "whatsapp").runtime.id).toBe("wa2");
  expect(reg.aiAccess(creators, wa.id)).toBeNull();
  expect(reg.accountOf("g1")!.id).not.toBe(reg.accountOf("g2")!.id);
  expect(reg.sameAddress(reg.accountOf("g1")!.id).map((x) => x.id)).toEqual([reg.accountOf("g2")!.id]);
  // two sign-ins: which one must be said
  expect(() => reg.addUse(shop, wa.id)).toThrow("which of the account's sign-ins");
});

test("every change is saved whole, with revisions and one event; a damaged file is never used nor written over", () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-registry-"));
  const reg = new Registry(dir);
  const seen: number[] = [];
  reg.onChange((c) => seen.push(c.rev));
  const a = reg.addRuntime(local("g1", "gmail")).id;
  reg.addUse(stores, a);
  reg.addUse(stores, a);
  expect(seen).toEqual([1, 2]);
  expect([reg.account(a)!.rev, reg.usesOf(a)[0]!.rev, reg.rev]).toEqual([1, 2, 2]);
  expect(readRegistry(dir)).toEqual(reg.data as RegistryData);
  expect(statSync(registryFile(dir)).mode & 0o777).toBe(0o600);
  expect(() => reg.update((d) => ({ ...d, uses: [...d.uses, ...d.uses] }))).toThrow("damaged");
  expect(readRegistry(dir)).toEqual(reg.data as RegistryData);
  for (const text of ["{", "{}", JSON.stringify({ ...emptyRegistry(), version: 2 })]) {
    writeFileSync(registryFile(dir), text);
    expect(() => readRegistry(dir)).toThrow();
    expect(readFileSync(registryFile(dir), "utf8")).toBe(text);
  }
});

test("the refused port can't be in the registry", () => {
  const { reg } = two();
  const d = structuredClone(reg.data) as RegistryData;
  d.runtimes[0]!.instance = { port: 8795 };
  expect(() => checkRegistry(d)).toThrow("port");
  expect(() => registerHosts(reg, { machine: "Mac", hosts: [host(8795, "300000000000000003", "x")] })).toThrow("port");
});
