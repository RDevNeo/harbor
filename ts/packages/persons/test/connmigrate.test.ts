import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { paceFile, registerHosts, registryFile } from "@harbor/connections";
import { BACKUP, discordOwner, metasOf, openRegistry, renameSeen } from "../src/connmigrate.ts";

const ME = "100000000000000001";
const THEIRS = "200000000000000002";
const P1 = "300000000000000003";
const P2 = "400000000000000004";
const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const msg = (id: string, authorId: string, fromMe: boolean, more: object = {}) => ({ id, channelId: "9", authorId, fromMe, content: `m${id}`, timestamp: "2026-11-01T10:00:00.000Z", ...more });

/** A data folder as the old Hub left it: two sign-ins of one account, another person's account, and the rest. */
function oldHub(): { dir: string; conns: string } {
  const root = mkdtempSync(join(tmpdir(), "hub-connmigrate-"));
  const dir = join(root, "persons");
  const conns = join(root, "connections");
  mkdirSync(join(dir, "whatsapp-wa1", "auth"), { recursive: true });
  mkdirSync(join(dir, "whatsapp-wa2", "auth"), { recursive: true });
  mkdirSync(join(dir, "discord"), { recursive: true });
  const put = (name: string, v: unknown) => writeFileSync(join(dir, name), typeof v === "string" ? v : JSON.stringify(v));
  put("connections.json", {
    version: 1,
    connections: [
      { id: "spokpay", kind: "discord", section: "spokpay" },
      { id: "creators-gmail-1", kind: "gmail", section: "creators", also: ["neobux"] },
      { id: "wa1", kind: "whatsapp", section: "stores", also: ["personal"] },
      { id: "wa2", kind: "whatsapp", section: "creators", also: ["neobux"] },
      { id: "personal-instagram-1", kind: "instagram", section: "personal" },
      { id: "stores-gmail-1", kind: "gmail", section: "stores" },
      { id: "stores-discord-1", kind: "discord", section: "stores", also: ["personal"] },
      { id: "creators-discord-1", kind: "discord", section: "creators", also: ["neobux"] },
    ],
  });
  put("discord-cache-spokpay.json", { version: 1, conversations: { [P1]: { channelId: "8", messages: [msg("1", THEIRS, true)] } } });
  put("discord-cache-stores-discord-1.json", {
    version: 1,
    conversations: { [P1]: { channelId: "9", messages: [msg("1", ME, true), msg("2", P1, false, { unread: true, embeds: [{ type: "link", title: "kept" }] }), msg("3", P1, false)] } },
  });
  put("discord-cache-creators-discord-1.json", {
    version: 1,
    conversations: { [P1]: { channelId: "9", messages: [msg("1", ME, true), msg("2", P1, false), msg("4", P1, false, { unread: true })] }, [P2]: { channelId: "7", messages: [msg("5", ME, true)] } },
  });
  put("gmail-account-creators-gmail-1.json", { version: 1, account: "Same@Example.com", refresh_token: "SECRET-REFRESH" });
  put("gmail-account-stores-gmail-1.json", { version: 1, account: "same@example.com", refresh_token: "SECRET-REFRESH-2" });
  for (const id of ["wa1", "wa2"]) put(`whatsapp-${id}/auth/creds.json`, { me: { id: "5511900000001:12@s.whatsapp.net" }, noiseKey: "SECRET-KEY" });
  put("audio.json", { version: 1, items: { "stores-discord-1:2:0": { transcript: "hello" }, "creators-discord-1:2:0": { failed: "x", attempts: 2, played: "2026" }, "creators-discord-1:4:0": { transcript: "only here" } } });
  put("data.json", {
    version: 8,
    people: [
      {
        id: "p1",
        seen: { "stores-discord-1:3": "2026-11-01T10:00:00Z", "creators-discord-1:3": "2026-11-02T10:00:00Z", "creators-discord-1:7": "2026-10-01T00:00:00Z", "creators-gmail-1:a@b.c": "x" },
        links: [{ person: { id: "p2", seen: { "creators-discord-1:8": "2026-09-01T00:00:00Z" } } }],
      },
    ],
    kept: { anything: true },
  });
  put("discord/agent-pace.json", [["send", Math.floor(Date.now() / 1000) - 60]]);
  return { dir, conns };
}
const tree = (d: string): Record<string, string> => Object.fromEntries(readdirSync(d, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && !f.name.endsWith(".lock")).map((f) => [join(f.parentPath, f.name).slice(d.length), readFileSync(join(f.parentPath, f.name), "utf8")]));

test("one account's two Discord sign-ins become one, in all their sections; nothing else is merged", () => {
  const { dir, conns } = oldHub();
  const { registry: reg, report } = openRegistry(dir, conns);
  expect(metasOf(reg)).toEqual([
    { id: "spokpay", kind: "discord", section: "spokpay" },
    { id: "creators-gmail-1", kind: "gmail", section: "creators", also: ["neobux"] },
    { id: "wa1", kind: "whatsapp", section: "stores", also: ["personal"] },
    { id: "wa2", kind: "whatsapp", section: "creators", also: ["neobux"] },
    { id: "personal-instagram-1", kind: "instagram", section: "personal" },
    { id: "stores-gmail-1", kind: "gmail", section: "stores" },
    { id: "stores-discord-1", kind: "discord", section: "stores", also: ["personal", "creators", "neobux"] },
  ]);
  const mine = reg.byIdentity("discord", ME)!;
  expect(reg.accountOf("creators-discord-1")!.id).toBe(mine.id);
  expect(reg.runtimes(mine.id)).toMatchObject([{ id: "stores-discord-1", aliases: ["creators-discord-1"], type: "none", secret: null }]);
  expect(reg.accountOf("spokpay")!.identity!.value).toBe(THEIRS);
  // one WhatsApp number: one account, two sign-ins; one Gmail address: two accounts, and a suggestion
  expect(reg.accountOf("wa1")!.id).toBe(reg.accountOf("wa2")!.id);
  expect(reg.runtimes(reg.accountOf("wa1")!.id).map((r) => r.id)).toEqual(["wa1", "wa2"]);
  const gmail = reg.accountOf("creators-gmail-1")!;
  expect(reg.sameAddress(gmail.id).map((a) => a.id)).toEqual([reg.accountOf("stores-gmail-1")!.id]);
  expect(reg.data.ai).toEqual([]);
  expect(reg.accounts().every((a) => a.owner.who === "unknown")).toBe(true);
  expect(report.connections).toHaveLength(8);
});

test("no chat, message, transcript or read mark is lost or doubled", () => {
  const { dir, conns } = oldHub();
  openRegistry(dir, conns);
  const c = read(join(dir, "discord-cache-stores-discord-1.json")).conversations;
  expect(Object.keys(c)).toEqual([P1, P2]);
  expect(c[P1].messages.map((m: { id: string }) => m.id)).toEqual(["1", "2", "3", "4"]);
  // what one copy knew is kept; read in either is read
  expect(c[P1].messages[1]).toMatchObject({ embeds: [{ title: "kept" }] });
  expect(c[P1].messages.map((m: { unread?: boolean }) => !!m.unread)).toEqual([false, false, false, true]);
  expect(read(join(dir, "audio.json")).items).toEqual({ "stores-discord-1:2:0": { transcript: "hello", played: "2026" }, "stores-discord-1:4:0": { transcript: "only here" } });
  const d = read(join(dir, "data.json"));
  expect(d.people[0].seen).toEqual({ "stores-discord-1:3": "2026-11-02T10:00:00Z", "stores-discord-1:7": "2026-10-01T00:00:00Z", "creators-gmail-1:a@b.c": "x" });
  expect(d.people[0].links[0].person.seen).toEqual({ "stores-discord-1:8": "2026-09-01T00:00:00Z" });
  expect(d.kept).toEqual({ anything: true });
  expect(JSON.parse(readFileSync(paceFile(conns, "discord", ME), "utf8"))).toHaveLength(1);
  // both caches, as they were, are in the backup
  expect(readdirSync(join(conns, BACKUP)).sort()).toEqual(["agent-pace.json", "audio.json", "connections.json", "data.json", "discord-cache-creators-discord-1.json", "discord-cache-spokpay.json", "discord-cache-stores-discord-1.json", "manifest.json"]);
});

test("run again, it changes nothing; a section the user took it off stays off", () => {
  const { dir, conns } = oldHub();
  const first = openRegistry(dir, conns).registry;
  const before = [tree(dir), tree(conns)];
  expect(openRegistry(dir, conns).report.already).toBe(true);
  expect([tree(dir), tree(conns)]).toEqual(before);
  first.removeUse({ type: "persons", id: "personal" }, first.byIdentity("discord", ME)!.id);
  first.removeUse({ type: "persons", id: "neobux" }, first.accountOf("creators-gmail-1")!.id);
  const again = metasOf(openRegistry(dir, conns).registry);
  expect(again.find((m) => m.id === "stores-discord-1")!.also).toEqual(["creators", "neobux"]);
  expect(again.find((m) => m.id === "creators-gmail-1")!.also).toBeUndefined();
});

test("stopped at any point, the next start does it all", () => {
  const whole = oldHub();
  openRegistry(whole.dir, whole.conns);
  const want = tree(whole.dir);
  const { dir, conns } = oldHub();
  openRegistry(dir, conns);
  // everything but the registry was written: run again over it
  rmSync(registryFile(conns));
  expect(metasOf(openRegistry(dir, conns).registry).filter((m) => m.kind === "discord")).toHaveLength(2);
  expect(tree(dir)).toEqual(want);
  // the backup was cut short: it's made again before anything changes
  const cut = oldHub();
  mkdirSync(join(cut.conns, BACKUP), { recursive: true });
  writeFileSync(join(cut.conns, BACKUP, "connections.json"), "{}");
  openRegistry(cut.dir, cut.conns);
  expect(tree(cut.dir)).toEqual(want);
});

test("an older Hub put back finds no Discord to sign in to, and no session was moved", () => {
  const { dir, conns } = oldHub();
  const sessions = Object.entries(tree(dir)).filter(([f]) => /gmail-account|creds/.test(f));
  openRegistry(dir, conns);
  expect(read(join(dir, "connections.json")).connections.map((c: { kind: string }) => c.kind)).not.toContain("discord");
  expect(Object.entries(tree(dir)).filter(([f]) => /gmail-account|creds/.test(f))).toEqual(sessions);
  // nothing secret is copied anywhere
  expect(JSON.stringify(tree(conns))).not.toContain("SECRET");
  // and a Discord put back in connections.json by hand isn't taken in either
  writeFileSync(join(dir, "connections.json"), JSON.stringify({ version: 1, connections: [{ id: "x-discord-1", kind: "discord", section: "stores" }] }));
  expect(openRegistry(dir, conns).registry.runtime("x-discord-1")).toBeUndefined();
  expect(readFileSync(join(dir, "connections.json"), "utf8")).not.toContain("x-discord-1");
});

test("accounts are told apart by their ids alone; unsure ones stay apart", () => {
  expect(discordOwner({ a: { messages: [msg("1", ME, true), msg("2", P1, false)] } })).toBe(ME);
  expect(discordOwner({ a: { messages: [msg("1", ME, true), msg("2", THEIRS, true)] } })).toBeNull();
  expect(discordOwner({ a: { messages: [msg("2", P1, false)] } })).toBeNull();
  const { dir, conns } = oldHub();
  rmSync(join(dir, "discord-cache-creators-discord-1.json"));
  const reg = openRegistry(dir, conns).registry;
  expect(reg.accountOf("creators-discord-1")!.id).not.toBe(reg.accountOf("stores-discord-1")!.id);
  expect(metasOf(reg).map((m) => m.id)).toContain("creators-discord-1");
});

test("the hosts file says who owns each and where it runs, on the ids already here", () => {
  const { dir, conns } = oldHub();
  const reg = openRegistry(dir, conns).registry;
  registerHosts(reg, {
    machine: "Mac",
    hosts: [
      { port: 9001, tokenFile: ".config/a/token", user: { id: ME, username: "me.test" }, name: "Me", owner: { who: "me" } },
      { port: 9002, tokenFile: ".config/b/token", user: { id: THEIRS, username: "they.test" }, name: "They", owner: { who: "person", name: "They" } },
    ],
  });
  expect(reg.runtime("creators-discord-1")).toMatchObject({ id: "stores-discord-1", type: "discord-host", instance: { port: 9001 } });
  expect(reg.accountOf("spokpay")).toMatchObject({ owner: { who: "person", name: "They" }, identity: { value: THEIRS, username: "they.test" } });
  expect(reg.accounts("discord")).toHaveLength(2);
});

test("what can't be read stops it, with everything as it was", () => {
  for (const text of ["{", JSON.stringify({ connections: [{ id: "x", kind: "new-kind", section: "stores" }] })]) {
    const { dir, conns } = oldHub();
    writeFileSync(join(dir, "connections.json"), text);
    const before = tree(dir);
    expect(() => openRegistry(dir, conns)).toThrow();
    expect(tree(dir)).toEqual(before);
    expect(existsSync(registryFile(conns))).toBe(false);
  }
  const none = { people: [] };
  expect(renameSeen(none, (x) => x)).toBe(none);
});

test("a new Hub with nothing", () => {
  const root = mkdtempSync(join(tmpdir(), "hub-connmigrate-"));
  mkdirSync(join(root, "persons"));
  const { registry } = openRegistry(join(root, "persons"), join(root, "connections"));
  expect(metasOf(registry).map((m) => m.kind)).toEqual(["instagram"]);
});
