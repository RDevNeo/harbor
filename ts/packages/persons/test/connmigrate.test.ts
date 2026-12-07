import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { disk, paceFile, registerHosts, registryFile } from "@harbor/connections";
import { BACKUP, discordOwner, metasOf, openRegistry, readBackup, renameSeen } from "../src/connmigrate.ts";
import { notReady, prepare } from "../src/connprepare.ts";
import { loadConnections, saveConnections } from "../src/store.ts";
import { migrateAllSeen } from "../src/model/readState.ts";
import { neobuxShares } from "../src/model/neobux.ts";
import { personalShares } from "../src/model/personal.ts";
import type { AppData } from "../src/model/types.ts";
import { lock } from "@harbor/os";
import { notPrepared } from "@harbor/connections";
import { rollback } from "../../update/src/install.ts";
import type { UpdateConfig } from "../../update/src/config.ts";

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
    { id: "creators-gmail-1", kind: "gmail", section: "neobux" },
    { id: "wa1", kind: "whatsapp", section: "stores", also: ["personal"] },
    { id: "wa2", kind: "whatsapp", section: "neobux" },
    { id: "personal-instagram-1", kind: "instagram", section: "personal" },
    { id: "stores-gmail-1", kind: "gmail", section: "stores" },
    { id: "stores-discord-1", kind: "discord", section: "stores", also: ["personal", "neobux"] },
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
  first.removeUse({ type: "persons", id: "neobux" }, first.accountOf("wa2")!.id);
  const again = metasOf(openRegistry(dir, conns).registry);
  expect(again.find((m) => m.id === "stores-discord-1")!.also).toEqual(["neobux"]);
  expect(again.find((m) => m.id === "wa2")).toBeUndefined();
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
  // and one put back in connections.json by hand is taken out again: nothing signs it in, its chats stay
  writeFileSync(join(dir, "connections.json"), JSON.stringify({ version: 1, connections: [{ id: "x-discord-1", kind: "discord", section: "stores" }] }));
  expect(openRegistry(dir, conns).registry.runtime("x-discord-1")).toMatchObject({ type: "none", secret: null });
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

// ---------- before it's installed, and after a rollback ----------

const prep = (o: { dir: string; conns: string }, wrote?: (what: string) => void) =>
  prepare({ dir: o.dir, connections: o.conns, lockPath: join(o.conns, "..", "hub.lock"), installDir: join(o.conns, "..", "install"), ...(wrote ? { wrote } : {}) });
/** What an older Hub does with these files when it starts (its service.ts start): the connections it opens. */
function oldHubStarts(dir: string): string[] {
  const metas = loadConnections(dir);
  const shared = neobuxShares(personalShares(metas, "personal-instagram-old"));
  if (shared !== metas) saveConnections(dir, shared);
  const d = read(join(dir, "data.json")) as AppData;
  // its read marks are moved to the connections it has: Discord's stay as they are with none
  expect(migrateAllSeen(d, shared)).toBe(d);
  return shared.filter((m) => m.kind === "discord").map((m) => m.id);
}
/** Everything that must survive, however it got here: the chats, transcripts, read marks, and who's used where. */
function outcome(o: { dir: string; conns: string }) {
  const { registry: reg } = openRegistry(o.dir, o.conns);
  const c = read(join(o.dir, "discord-cache-stores-discord-1.json")).conversations;
  return {
    metas: metasOf(reg),
    alias: reg.runtime("creators-discord-1")?.id,
    chats: Object.fromEntries(Object.entries(c).map(([p, x]) => [p, (x as { messages: object[] }).messages])),
    theirs: read(join(o.dir, "discord-cache-spokpay.json")),
    audio: read(join(o.dir, "audio.json")).items,
    people: read(join(o.dir, "data.json")).people,
    paced: JSON.parse(readFileSync(paceFile(o.conns, "discord", ME), "utf8")).length,
    defaults: reg.data.uses.filter((u) => u.default).length,
  };
}
const want = (() => {
  const o = oldHub();
  return outcome(o);
})();

test("prepared first: only Discord leaves connections.json, the older Hub starts none, and the migration loses nothing", () => {
  const o = oldHub();
  const before = tree(o.dir);
  expect(notPrepared(o.dir)).toContain("still lists Discord");
  expect(prep(o)).toEqual(["spokpay", "stores-discord-1", "creators-discord-1"]);
  expect(notPrepared(o.dir)).toBeNull();
  const after = tree(o.dir);
  expect(Object.keys(after).filter((f) => after[f] !== before[f])).toEqual(["/connections.json"]);
  // (Creators' logins as Neobux's: that section is gone, store.ts loadConnections)
  expect(read(join(o.dir, "connections.json")).connections).toEqual(loadConnections(o.dir).filter((c) => c.kind !== "discord"));
  expect(read(join(o.dir, "connections.json")).connections.map((c: { id: string }) => c.id)).toEqual(JSON.parse(before["/connections.json"]!).connections.filter((c: { kind: string }) => c.kind !== "discord").map((c: { id: string }) => c.id));
  expect(JSON.stringify(tree(o.conns))).not.toContain("SECRET");
  // again, and with the older Hub running in between: nothing more to do
  expect([oldHubStarts(o.dir), prep(o), oldHubStarts(o.dir)]).toEqual([[], [], []]);
  expect(outcome(o)).toEqual(want);
});

test("preparing needs Hub stopped, and everything readable, or it changes nothing", () => {
  const o = oldHub();
  const held = lock.hold(join(o.conns, "..", "hub.lock"), false)!;
  expect(() => prep(o)).toThrow("Hub is running");
  held.release();
  mkdirSync(join(o.conns, "..", "install"));
  writeFileSync(join(o.conns, "..", "install", "starting.json"), JSON.stringify({ pid: process.pid, stage: "ok" }));
  expect(() => prep(o)).toThrow("still runs");
  // the lock was let go
  lock.hold(join(o.conns, "..", "hub.lock"), false)!.release();
  writeFileSync(join(o.conns, "..", "install", "starting.json"), JSON.stringify({ pid: 2 ** 22 + 12345, stage: "ok" }));
  writeFileSync(join(o.dir, "connections.json"), "{");
  expect(() => prep(o)).toThrow();
  expect(readFileSync(join(o.dir, "connections.json"), "utf8")).toBe("{");
  expect(existsSync(join(o.conns, BACKUP))).toBe(false);
});

test("stopped at any write, preparing or migrating: the older Hub never finds Discord once prepared, and it ends the same", () => {
  class Stop extends Error {}
  const names = (run: (o: ReturnType<typeof oldHub>, wrote: (w: string) => void) => void, first?: (o: ReturnType<typeof oldHub>) => void): string[] => {
    const o = oldHub();
    first?.(o);
    const out: string[] = [];
    run(o, (w) => void out.push(w));
    return out;
  };
  const stopAt = (n: number) => {
    let i = 0;
    return () => {
      if (i++ === n) throw new Stop();
    };
  };
  const preparing = names((o, w) => void prep(o, w));
  expect(preparing.at(-1)).toBe("connections.json without Discord");
  expect(preparing.at(-2)).toBe("backup manifest");
  for (let n = 0; n < preparing.length; n++) {
    const o = oldHub();
    const was = readFileSync(join(o.dir, "connections.json"), "utf8");
    expect(() => prep(o, stopAt(n))).toThrow(Stop);
    // not done: the file is whole as it was, and this version can't be installed; or done
    if (n < preparing.length - 1) expect([readFileSync(join(o.dir, "connections.json"), "utf8"), notPrepared(o.dir) !== null]).toEqual([was, true]);
    else expect(oldHubStarts(o.dir)).toEqual([]);
    prep(o);
    expect(oldHubStarts(o.dir)).toEqual([]);
    expect(outcome(o)).toEqual(want);
  }
  const migrating = names((o, w) => void openRegistry(o.dir, o.conns, w), (o) => void prep(o));
  expect(migrating.slice(-2)).toEqual(["registry.json", "connections.json"]);
  for (let n = 0; n < migrating.length; n++) {
    const o = oldHub();
    prep(o);
    expect(() => openRegistry(o.dir, o.conns, stopAt(n))).toThrow(Stop);
    expect([migrating[n], notPrepared(o.dir), oldHubStarts(o.dir)]).toEqual([migrating[n], null, []]);
    expect(outcome(o)).toEqual(want);
  }
});

// ---------- a power cut ----------

type Old = { dir: string; conns: string };
interface Image extends Old {
  /** What was kept and lost, for a failure's message. */
  what: string;
}

/**
 * What's on the disk for certain, as against what running programs see. A name that's new or changed stays after a power
 * cut only once its folder is synced; until then each may be there or not, whatever order they were made in. What's in a
 * file does once the file is synced; until then it may be whole, cut short or empty.
 */
class PowerCut {
  readonly log: string[] = [];
  private next = 0;
  private readonly live = new Map<string, number>();
  private readonly data = new Map<number, Buffer>();
  private readonly safeData = new Map<number, Buffer>();
  private names = new Map<string, number>();
  private folders: Set<string>;
  private pending: { folder: string; does: (names: Map<string, number>, folders: Set<string>) => void; what: string }[] = [];
  private left = Infinity;
  private cutAfter: ((call: string) => boolean) | null = null;
  off = false;
  private readonly real = { ...disk };
  readonly root: string;

  constructor(readonly o: Old) {
    this.root = join(o.dir, "..");
    const all = readdirSync(this.root, { recursive: true, withFileTypes: true }).map((f) => ({ path: join(f.parentPath, f.name), dir: f.isDirectory() }));
    this.folders = new Set([this.root, ...all.filter((f) => f.dir).map((f) => f.path)]);
    for (const { path } of all.filter((f) => !f.dir && !f.path.endsWith(".lock"))) {
      const id = this.next++;
      this.live.set(path, id);
      this.names.set(path, id);
      this.data.set(id, readFileSync(path));
      this.safeData.set(id, readFileSync(path));
    }
    const mine = (path: string): boolean => path === this.root || path.startsWith(`${this.root}/`);
    const call = (name: string, path: string, real: () => void, does: () => void): void => {
      if (!mine(path)) return name === "sync" ? undefined : real();
      if (this.off) throw new Error("the power is off");
      real();
      does();
      const said = `${name} ${path.slice(this.root.length + 1)}`;
      this.log.push(said);
      if (--this.left > 0 && !this.cutAfter?.(said)) return;
      this.off = true;
      throw new Error("the power is off");
    };
    disk.write = (file, data) =>
      call("write", file, () => this.real.write(file, data), () => {
        let id = this.live.get(file);
        if (id === undefined) {
          id = this.next++;
          this.live.set(file, id);
          this.changes(file, `new ${file}`, (n) => n.set(file, id!));
        }
        this.data.set(id, Buffer.from(data));
        this.safeData.delete(id);
      });
    disk.rename = (from, to) =>
      call("rename", to, () => this.real.rename(from, to), () => {
        const id = this.live.get(from)!;
        this.live.delete(from);
        this.live.set(to, id);
        this.changes(to, `rename to ${to}`, (n) => void (n.delete(from), n.set(to, id)));
      });
    disk.mkdir = (dir) => {
      const made: string[] = [];
      for (let d = dir; mine(d) && !existsSync(d); d = join(d, "..")) made.unshift(d);
      call("mkdir", dir, () => this.real.mkdir(dir), () => {
        for (const d of made) this.changes(d, `folder ${d}`, (_, f) => f.add(d));
      });
    };
    disk.sync = (path, dir) =>
      call(dir ? "syncdir" : "sync", path, () => void statSync(path), () => {
        if (!dir) return void this.safeData.set(this.live.get(path)!, this.data.get(this.live.get(path)!)!);
        for (const p of this.pending.filter((x) => x.folder === path)) p.does(this.names, this.folders);
        this.pending = this.pending.filter((x) => x.folder !== path);
      });
  }
  private changes(path: string, what: string, does: (names: Map<string, number>, folders: Set<string>) => void): void {
    this.pending.push({ folder: join(path, ".."), does, what: what.replace(this.root, "") });
  }
  /** Runs `fn` until its `calls`th call to the disk, or the one `cutAfter` says. True when it was cut there. */
  run(fn: () => unknown, o: { calls?: number; cutAfter?: (call: string) => boolean } = {}): boolean {
    this.left = o.calls ?? Infinity;
    this.cutAfter = o.cutAfter ?? null;
    this.off = false;
    try {
      fn();
    } catch (e) {
      if (!this.off) throw e;
    }
    return this.off;
  }
  /** Every disk there may be if the power goes now. */
  images(): Image[] {
    const out: Image[] = [];
    expect(this.pending.length).toBeLessThan(7);
    for (let set = 0; set < 1 << this.pending.length; set++) {
      const names = new Map(this.names);
      const folders = new Set(this.folders);
      const kept = this.pending.filter((_, i) => set & (1 << i));
      for (const p of kept) p.does(names, folders);
      const there = (path: string): boolean => path === this.root || (folders.has(path) && there(join(path, "..")));
      const found = [...names].filter(([path]) => there(join(path, "..")));
      const unsure = found.some(([, id]) => !this.safeData.has(id));
      for (const part of unsure ? [1, 0.5, 0] : [1]) {
        const root = mkdtempSync(join(tmpdir(), "hub-powercut-"));
        const at = (path: string): string => join(root, path.slice(this.root.length));
        for (const f of folders) if (there(f)) mkdirSync(at(f), { recursive: true });
        for (const [path, id] of found) {
          const all = this.data.get(id)!;
          writeFileSync(at(path), this.safeData.get(id) ?? all.subarray(0, Math.floor(all.length * part)));
        }
        out.push({ dir: at(this.o.dir), conns: at(this.o.conns), what: `after "${this.log.at(-1)}", kept [${kept.map((k) => k.what).join(", ")}] of ${this.pending.length}, unsynced ${part}` });
      }
    }
    return out;
  }
  end(): void {
    Object.assign(disk, this.real);
    rmSync(this.root, { recursive: true, force: true });
  }
}
/** `fn` with the disk watched, then as it was. Images are looked at after, with the disk as it was. */
function watched<T>(o: Old, fn: (p: PowerCut) => T): T {
  const p = new PowerCut(o);
  try {
    return fn(p);
  } finally {
    p.end();
  }
}
/** Nothing is lost: an older Hub started on it, then preparing (again) and migrating, end as they always do. */
function recovers(i: Image, prepared: boolean): void {
  const list = read(join(i.dir, "connections.json")).connections as { kind: string }[];
  const discord = list.some((c) => c.kind === "discord");
  // connections.json is whole, and without Discord only beside a whole backup
  expect([i.what, discord || typeof readBackup(join(i.conns, BACKUP))]).toEqual([i.what, discord ? true : "object"]);
  if (!discord) expect([i.what, oldHubStarts(i.dir)]).toEqual([i.what, []]);
  if (prepared) expect([i.what, discord, notReady(i.dir, i.conns)]).toEqual([i.what, false, null]);
  else prep(i);
  expect([i.what, notReady(i.dir, i.conns), oldHubStarts(i.dir)]).toEqual([i.what, null, []]);
  expect([i.what, outcome(i)]).toEqual([i.what, want]);
  rmSync(join(i.dir, ".."), { recursive: true, force: true });
}

test("a power cut after any call to the disk, whatever of it was kept: preparing again loses nothing", () => {
  const total = watched(oldHub(), (p) => (p.run(() => prep(p.o)), p.log.length));
  let images = 0;
  for (let calls = 1; calls <= total; calls++) {
    for (const i of watched(oldHub(), (p) => (expect(p.run(() => prep(p.o), { calls })).toBe(true), p.images()))) {
      images++;
      recovers(i, false);
    }
  }
  expect([total > 50, images > 2 * total]).toEqual([true, true]);
}, 120_000);

test("a power cut after any call to the disk while migrating: an older Hub signs in to no Discord, and nothing is lost", () => {
  const prepared = (): Old => {
    const o = oldHub();
    prep(o);
    return o;
  };
  const total = watched(prepared(), (p) => (p.run(() => openRegistry(p.o.dir, p.o.conns)), p.log.length));
  for (let calls = 1; calls <= total; calls++) {
    for (const i of watched(prepared(), (p) => (expect(p.run(() => openRegistry(p.o.dir, p.o.conns), { calls })).toBe(true), p.images()))) recovers(i, true);
  }
  expect(total).toBeGreaterThan(20);
}, 120_000);

test("stopped at any call, run again, then a power cut: what the first run left counts only once it's on disk", () => {
  const total = watched(oldHub(), (p) => (p.run(() => prep(p.o)), p.log.length));
  for (let calls = 1; calls < total; calls++) {
    const images = watched(oldHub(), (p) => {
      p.run(() => prep(p.o), { calls });
      // when Discord has just been taken out, or (it was already) at the end
      p.run(() => prep(p.o), { cutAfter: (c) => c === "rename persons/connections.json" });
      return p.images();
    });
    for (const i of images) recovers(i, false);
  }
  const prepared = (): Old => {
    const o = oldHub();
    prep(o);
    return o;
  };
  const steps = watched(prepared(), (p) => (p.run(() => openRegistry(p.o.dir, p.o.conns)), p.log.length));
  for (let calls = 1; calls < steps; calls++) {
    const images = watched(prepared(), (p) => {
      p.run(() => openRegistry(p.o.dir, p.o.conns), { calls });
      p.run(() => openRegistry(p.o.dir, p.o.conns));
      return p.images();
    });
    for (const i of images) recovers(i, true);
  }
}, 120_000);

test("the calls to the disk, in order: a file, its name, and all of the backup before connections.json changes", () => {
  const { preparing, migrating } = watched(oldHub(), (p) => {
    p.run(() => prep(p.o));
    const n = p.log.length;
    p.run(() => openRegistry(p.o.dir, p.o.conns));
    return { preparing: p.log.slice(0, n), migrating: p.log.slice(n) };
  });
  for (const log of [preparing, migrating]) {
    for (const [i, c] of log.entries()) {
      if (!c.startsWith("rename ")) continue;
      const to = c.slice("rename ".length);
      const tmp = `${to}.${process.pid}.tmp`;
      // written beside it and synced, renamed, and the folder synced
      expect(log.slice(i - 2, i + 2)).toEqual([`write ${tmp}`, `sync ${tmp}`, c, `syncdir ${join(to, "..")}`]);
    }
  }
  const backup = `connections/${BACKUP}`;
  const files = ["agent-pace.json", "audio.json", "connections.json", "data.json", "discord-cache-creators-discord-1.json", "discord-cache-spokpay.json", "discord-cache-stores-discord-1.json"];
  const renames = preparing.filter((c) => c.startsWith("rename "));
  expect(renames.slice(0, -2).sort()).toEqual(files.map((f) => `rename ${backup}/${f}`));
  expect(renames.slice(-2)).toEqual([`rename ${backup}/manifest.json`, "rename persons/connections.json"]);
  const taken = preparing.indexOf("rename persons/connections.json");
  const manifest = preparing.indexOf(`rename ${backup}/manifest.json`);
  // the new folders' names, then every file again (one may have been there), before connections.json
  for (const d of ["connections", ""]) expect(preparing.slice(0, manifest)).toContain(`syncdir ${d}`);
  for (const f of [...files, "manifest.json"]) expect(preparing.slice(manifest + 1, taken)).toContain(`sync ${backup}/${f}`);
  expect(migrating.filter((c) => c.startsWith("rename ")).slice(-1)).toEqual(["rename connections/registry.json"]);
  // stopped just before the registry, then run again with nothing else left to write: what it left is synced first
  const o = oldHub();
  prep(o);
  for (const f of ["audio.json", "data.json"]) rmSync(join(o.dir, f));
  openRegistry(o.dir, o.conns);
  rmSync(registryFile(o.conns));
  const again = watched(o, (p) => (p.run(() => openRegistry(o.dir, o.conns)), p.log));
  const chats = again.indexOf("sync persons/discord-cache-stores-discord-1.json");
  expect([chats >= 0, again[chats + 1], chats < again.indexOf("rename connections/registry.json")]).toEqual([true, "syncdir persons", true]);
  expect(again).not.toContain("rename persons/discord-cache-stores-discord-1.json");
});

test("a backup that isn't what was written is never used, or taken for ready; with nothing better, nothing changes", () => {
  const harms: [string, (f: string) => void][] = [
    ["empty", (f) => writeFileSync(f, "")],
    ["cut short", (f) => writeFileSync(f, readFileSync(f).subarray(0, Math.floor(statSync(f).size / 2)))],
    ["other text", (f) => writeFileSync(f, readFileSync(f, "utf8").replace(/\d(?=[^\d]*$)/, (d) => String((Number(d) + 1) % 10)))],
    ["gone", (f) => rmSync(f)],
  ];
  const all = (o: Old): string => JSON.stringify([tree(o.dir), tree(o.conns)]);
  const names = ((o) => (prep(o), readdirSync(join(o.conns, BACKUP))))(oldHub());
  expect(names).toHaveLength(8);
  for (const name of names) {
    for (const [how, harm] of harms) {
      const o = oldHub();
      const source = readFileSync(join(o.dir, "connections.json"));
      prep(o);
      const f = join(o.conns, BACKUP, name);
      const was = readFileSync(f);
      harm(f);
      const left = all(o);
      const at = `${name} ${how}`;
      expect([at, notReady(o.dir, o.conns) === null]).toEqual([at, false]);
      expect(() => prep(o)).toThrow("Neither connections.json nor its backup");
      expect(() => openRegistry(o.dir, o.conns)).toThrow("Neither connections.json nor its backup");
      expect([at, all(o)]).toEqual([at, left]);
      // connections.json whole again: a new backup is made from it
      const again = { dir: oldHub().dir, conns: o.conns };
      writeFileSync(join(again.dir, "connections.json"), source);
      if (at === "connections.json other text") {
        // (it names a Discord connection that isn't in it: which of the two is right can't be told)
        expect(() => prep(again)).toThrow("Neither connections.json nor its backup");
      } else {
        prep(again);
        expect([at, notReady(again.dir, again.conns), outcome(again)]).toEqual([at, null, want]);
      }
      // or the backup as it was
      const back = { dir: o.dir, conns: oldHub().conns };
      prep({ dir: oldHub().dir, conns: back.conns });
      expect([at, notReady(back.dir, back.conns), outcome(back)]).toEqual([at, null, want]);
      expect(was.length).toBeGreaterThan(0);
    }
  }
}, 60_000);

test("a good backup is never replaced: not by an empty, short or unreadable file, nor by one with less", () => {
  for (const text of ["", "{", '{"version":1}', '{"version":1,"connections":[{"id":"x"}]}']) {
    const o = oldHub();
    prep(o);
    const left = JSON.stringify(tree(o.conns));
    writeFileSync(join(o.dir, "connections.json"), text);
    expect(() => prep(o)).toThrow();
    expect(() => openRegistry(o.dir, o.conns)).toThrow();
    expect([text, readFileSync(join(o.dir, "connections.json"), "utf8"), JSON.stringify(tree(o.conns))]).toEqual([text, text, left]);
  }
  // one Discord signed in to by hand since, and the backup damaged: it isn't all there was
  const o = oldHub();
  prep(o);
  saveConnections(o.dir, [...loadConnections(o.dir), { id: "new-discord-1", kind: "discord", section: "stores" }]);
  writeFileSync(join(o.conns, BACKUP, "manifest.json"), "");
  const left = JSON.stringify([tree(o.dir), tree(o.conns)]);
  expect(() => prep(o)).toThrow("Neither connections.json nor its backup");
  expect(JSON.stringify([tree(o.dir), tree(o.conns)])).toBe(left);
  // a file that can't be read is found before anything is written
  const bad = oldHub();
  writeFileSync(join(bad.dir, "discord-cache-spokpay.json"), "{");
  const before = readFileSync(join(bad.dir, "connections.json"), "utf8");
  expect(() => prep(bad)).toThrow();
  expect([existsSync(join(bad.conns, BACKUP)), readFileSync(join(bad.dir, "connections.json"), "utf8")]).toEqual([false, before]);
});

test("a disk that keeps something else than was written: the backup is read back, and connections.json isn't changed", () => {
  const real = disk.write;
  for (const name of ["connections.json", "data.json", "discord-cache-spokpay.json", "manifest.json"]) {
    const o = oldHub();
    const before = readFileSync(join(o.dir, "connections.json"), "utf8");
    disk.write = (file, data) => real(file, file.includes(`${BACKUP}/${name}.`) ? Buffer.from(data).subarray(1) : data);
    try {
      expect(() => prep(o)).toThrow("can't be read back");
    } finally {
      disk.write = real;
    }
    expect([name, readFileSync(join(o.dir, "connections.json"), "utf8")]).toEqual([name, before]);
    prep(o);
    expect([name, outcome(o)]).toEqual([name, want]);
  }
});

test("once migrated, Hub starts whatever happened to the backup since", () => {
  const o = oldHub();
  prep(o);
  expect(outcome(o)).toEqual(want);
  writeFileSync(join(o.conns, BACKUP, "manifest.json"), "");
  expect(openRegistry(o.dir, o.conns).report.already).toBe(true);
  rmSync(join(o.conns, BACKUP), { recursive: true });
  expect([openRegistry(o.dir, o.conns).report.already, outcome(o).metas]).toEqual([true, want.metas]);
});

test("rolled back before, during or after the migration, by Hub itself or by hand: no Discord, and nothing lost going on again", () => {
  for (const when of ["before", "during", "after"] as const) {
    const o = oldHub();
    const install = join(o.conns, "..", "install");
    mkdirSync(join(install, ".previous"), { recursive: true });
    for (const [f, v] of [["VERSION", "2"], ["harbor-app.js", "new"], [".previous/VERSION", "1"], [".previous/harbor-app.js", "old"], [".previous/RUNTIME", "r"]]) writeFileSync(join(install, f!), v!);
    prep(o);
    if (when === "during") expect(() => openRegistry(o.dir, o.conns, (w) => { if (w === "data.json") throw new Error("crash"); })).toThrow("crash");
    if (when === "after") openRegistry(o.dir, o.conns);
    const files = [tree(o.dir), tree(o.conns)];
    // what the start watchdog and a crash loop both do
    rollback({ dir: install, version: "2", runtime: "r", now: () => Date.now(), log: () => {} } as unknown as UpdateConfig, "it exited while starting");
    expect(readFileSync(join(install, "harbor-app.js"), "utf8")).toBe("old");
    expect([tree(o.dir), tree(o.conns)]).toEqual(files);
    expect([when, oldHubStarts(o.dir), notPrepared(o.dir)]).toEqual([when, [], null]);
    expect(outcome(o)).toEqual(want);
  }
});

test("what an older Hub adds after a rollback is kept: a Gmail, and even a Discord someone signed in to by hand", () => {
  const o = oldHub();
  prep(o);
  const first = openRegistry(o.dir, o.conns).registry;
  const personal = { type: "persons", id: "personal" } as const;
  first.removeUse(personal, first.byIdentity("discord", ME)!.id);
  // new messages since, which the backup doesn't have
  const cache = join(o.dir, "discord-cache-stores-discord-1.json");
  const c = read(cache);
  c.conversations[P1].messages.push(msg("9", P1, false));
  writeFileSync(cache, JSON.stringify({ ...c, avatars: { [P1]: 5 } }));
  saveConnections(o.dir, [...loadConnections(o.dir), { id: "stores-gmail-new", kind: "gmail", section: "stores" }, { id: "stores-discord-new", kind: "discord", section: "stores" }]);
  writeFileSync(join(o.dir, "discord-cache-stores-discord-new.json"), JSON.stringify({ version: 1, conversations: { [P1]: { channelId: "9", messages: [msg("8", ME, true)] } } }));
  expect(notPrepared(o.dir)).toContain("still lists Discord");
  expect(prep(o)).toEqual(["stores-discord-new"]);
  expect(oldHubStarts(o.dir)).toEqual([]);
  const reg = openRegistry(o.dir, o.conns).registry;
  expect(reg.runtime("stores-gmail-new")!.id).toBe("stores-gmail-new");
  expect(reg.runtimes(reg.byIdentity("discord", ME)!.id).map((r) => [r.id, r.aliases])).toEqual([["stores-discord-1", ["creators-discord-1", "stores-discord-new"]]]);
  const now = read(cache);
  expect(now.conversations[P1].messages.map((m: { id: string }) => m.id)).toEqual(["1", "2", "3", "4", "8", "9"]);
  expect(now.avatars).toEqual({ [P1]: 5 });
  // what the user took off stays off, and it's all there is to do
  expect(reg.usesIn(personal, "discord")).toEqual([]);
  const files = [tree(o.dir), tree(o.conns)];
  expect(openRegistry(o.dir, o.conns).report.already).toBe(true);
  expect([tree(o.dir), tree(o.conns)]).toEqual(files);
});

test("the registry lost: what's newer than the backup is kept", () => {
  const o = oldHub();
  openRegistry(o.dir, o.conns);
  const cache = join(o.dir, "discord-cache-stores-discord-1.json");
  const c = read(cache);
  c.conversations[P1].messages.push(msg("9", P1, false));
  writeFileSync(cache, JSON.stringify(c));
  rmSync(registryFile(o.conns));
  openRegistry(o.dir, o.conns);
  expect(read(cache).conversations[P1].messages.map((m: { id: string }) => m.id)).toEqual(["1", "2", "3", "4", "9"]);
});
