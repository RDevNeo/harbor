// The setup script for a new Discord Host instance (macsetup.ts), on a made-up Mac (fakemac.ts): what it makes, what it
// refuses, and that a failure at any step leaves the Mac exactly as it was, the other instances never asked anything.
import { afterAll, expect, test } from "bun:test";
import { chmodSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { KNOWN_PORTS, runSetup, SETUP_SCRIPT, setupRemote, setupSsh } from "../src/macsetup.ts";
import { fakeMac, type FakeMac, type FakeMacOptions } from "./fakemac.ts";

const made: FakeMac[] = [];
afterAll(() => {
  for (const m of made) {
    chmodSync(join(m.home, "Library/LaunchAgents"), 0o755);
    rmSync(m.root, { recursive: true, force: true });
  }
});
function mac(o: FakeMacOptions = {}): FakeMac {
  const m = fakeMac(o);
  made.push(m);
  return m;
}
/** As ssh runs it there: the remote command in a shell, the script on stdin. */
const run = (m: FakeMac, verb: "create" | "remove", name: string) => runSetup(["sh", "-c", setupRemote(verb, name)], { env: m.env(), ms: 30_000 });
const untouched = (m: FakeMac): void => {
  expect(m.asked().filter((p) => KNOWN_PORTS.includes(p))).toEqual([]);
  expect(m.looked().filter((p) => KNOWN_PORTS.includes(p))).toEqual([]);
};

test("a new instance like the others: its label, folders, port, quiet, token folder 700, and only its own port asked", async () => {
  const m = mac();
  const before = m.tree();
  const r = await run(m, "create", "ana");
  expect(r).toEqual({ ok: true, label: "ink.fagner.discord-host-ana", port: 8800, tokenFile: ".config/discord-host-ana/token" });
  const plist = readFileSync(join(m.home, "Library/LaunchAgents/ink.fagner.discord-host-ana.plist"), "utf8");
  for (const line of [
    "<key>Label</key><string>ink.fagner.discord-host-ana</string>",
    `<string>${m.root}/Cellar/bun/1.3.14/bin/bun</string>`,
    `<string>${m.home}/work/discord-host/scripts/start.ts</string>`,
    "<key>DISCORD_HOST_PORT</key><string>8800</string>",
    "<key>DISCORD_HOST_QUIET</key><string>1</string>",
    `<key>DISCORD_HOST_DATA</key><string>${m.home}/Library/Application Support/Discord Host Ana</string>`,
    `<key>DISCORD_HOST_CONFIG</key><string>${m.home}/.config/discord-host-ana</string>`,
    `<key>StandardOutPath</key><string>${m.home}/Library/Logs/Discord Host Ana/discord-host.log</string>`,
    "<key>SuccessfulExit</key><false/>",
    "<key>ProcessType</key><string>Interactive</string>",
  ])
    expect(plist).toContain(line);
  expect(statSync(join(m.home, ".config/discord-host-ana")).mode & 0o777).toBe(0o700);
  expect(statSync(join(m.home, ".config/discord-host-ana/token")).mode & 0o777).toBe(0o600);
  expect(m.loaded()).toContain("ink.fagner.discord-host-ana");
  expect(m.asked()).toEqual([8800]);
  untouched(m);
  // the instances already there are as they were, file for file
  const after = m.tree();
  for (const [k, v] of Object.entries(before)) expect(after[k]).toBe(v);
  // nothing said the token
  expect(JSON.stringify(r)).not.toContain("new-instance-token");
  expect(m.calls().join("\n")).not.toContain("new-instance-token");
});

test("a port that's taken, by an agent's file or by something listening, is skipped", async () => {
  const m = mac({ listening: [8800, 8801] });
  expect(await run(m, "create", "ana")).toMatchObject({ ok: true, port: 8802 });
  untouched(m);
  const n = mac({ listening: Array.from({ length: 100 }, (_, i) => 8800 + i) });
  expect(await run(n, "create", "ana")).toMatchObject({ ok: false, step: "port" });
});

test("a name, label or folder in use is refused, with nothing made", async () => {
  for (const name of ["igor", "filipe", "fagner"]) {
    const m = mac();
    const before = m.tree();
    expect(await run(m, "create", name)).toMatchObject({ ok: false, step: "check" });
    expect(m.tree()).toEqual(before);
  }
  const m = mac();
  await run(m, "create", "ana");
  const before = m.tree();
  // the same one again: its label is loaded and its folders are there
  expect(await run(m, "create", "ana")).toMatchObject({ ok: false, step: "check", error: "The label ink.fagner.discord-host-ana is in use." });
  expect(m.tree()).toEqual(before);
  // a folder alone left by someone
  const n = mac();
  await Bun.write(join(n.home, "Library/Logs/Discord Host Bia/x"), "");
  const was = n.tree();
  expect(await run(n, "create", "bia")).toMatchObject({ ok: false, step: "check" });
  expect(n.tree()).toEqual(was);
  // names that aren't one
  expect(() => setupRemote("create", "Ana")).toThrow();
  expect(() => setupRemote("create", "a; rm -rf ~")).toThrow();
  expect(() => setupRemote("create", "a")).toThrow();
});

test("too little free memory: nothing made, and the dialog's words say how much there is", async () => {
  // 16 KiB pages: 40000 + 40000 = 1.2 GB
  const m = mac({ freePages: 40000, inactivePages: 40000 });
  const before = m.tree();
  const r = await run(m, "create", "ana");
  expect(r).toEqual({ ok: false, step: "memory", error: "The MacBook has 1.2 GB free; a new Discord needs 1.5 GB (it uses about 0.7 GB)." });
  expect(m.tree()).toEqual(before);
  expect(m.calls().some((c) => c.startsWith("launchctl bootstrap"))).toBe(false);
});

for (const fail of ["mkdir:Discord Host Ana", "mkdir:Logs/Discord Host Ana", "plist", "bootstrap", "token", "answer"])
  test(`a failure at "${fail}" removes what it made, and only that`, async () => {
    const m = mac({ fail });
    const before = m.tree();
    const r = await run(m, "create", "ana");
    expect(r.ok).toBe(false);
    expect(m.tree()).toEqual(before);
    expect(m.loaded()).not.toContain("ink.fagner.discord-host-ana");
    // the others are still loaded
    for (const l of ["ink.fagner.discord-host", "ink.fagner.discord-host-filipe", "ink.fagner.discord-host-igor"]) expect(m.loaded()).toContain(l);
    untouched(m);
  });

test("remove takes off only an instance it made", async () => {
  const m = mac();
  await run(m, "create", "ana");
  const before = m.tree();
  for (const name of ["igor", "filipe"]) expect(await run(m, "remove", name)).toMatchObject({ ok: false, step: "check" });
  expect(m.tree()).toEqual(before);
  expect(await run(m, "remove", "ana")).toEqual({ ok: true, removed: "ink.fagner.discord-host-ana" });
  expect(Object.keys(m.tree()).filter((k) => /[Aa]na/.test(k))).toEqual([]);
  expect(m.loaded()).not.toContain("ink.fagner.discord-host-ana");
  // a folder of that name it didn't make (no marker) stays
  const n = mac();
  await Bun.write(join(n.home, "Library/Application Support/Discord Host Bia/keep"), "x");
  expect(await run(n, "remove", "bia")).toMatchObject({ ok: false });
  expect(Bun.file(join(n.home, "Library/Application Support/Discord Host Bia/keep")).size).toBe(1);
});

test("ssh runs the one constant command: no forwards, known host keys only; the script is the same text each time", () => {
  const cmd = setupSsh({ user: "test", hosts: ["100.64.0.9"] }, "100.64.0.9", setupRemote("create", "ana"));
  expect(cmd.at(-1)).toBe("/bin/bash -s -- create ana");
  expect(cmd).toContain("StrictHostKeyChecking=yes");
  expect(cmd).toContain("ClearAllForwardings=yes");
  expect(cmd.join(" ")).not.toContain("-L ");
  expect(SETUP_SCRIPT).not.toMatch(/\b(8790|8795|8797)\b.*curl/);
});
