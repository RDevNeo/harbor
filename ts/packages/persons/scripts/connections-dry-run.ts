#!/usr/bin/env bun
// What moving Persons' connections to Hub's registry (src/connmigrate.ts) would do, on a copy: the real data is only
// read, and the copy is deleted. Prints ids and counts only: never an address, number, name, message or secret.
//   bun ts/packages/persons/scripts/connections-dry-run.ts [--from <persons dir>] [--hosts <discord-hosts.json>]
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseHosts, registerHosts } from "@harbor/connections";
import { BACKUP, metasOf, openRegistry } from "../src/connmigrate.ts";
import { personsDir } from "../src/store.ts";

const opt = (f: string): string | undefined => (process.argv.includes(f) ? process.argv[process.argv.indexOf(f) + 1] : undefined);
const from = opt("--from") ?? personsDir();
const read = (f: string): any => JSON.parse(readFileSync(f, "utf8"));
const root = mkdtempSync(join(tmpdir(), "hub-connections-dry-"));
try {
  const dir = join(root, "persons");
  const conns = join(root, "connections");
  mkdirSync(join(dir, "discord"), { recursive: true });
  const names = readdirSync(from);
  for (const n of names) if (["connections.json", "data.json", "audio.json", "agents.json"].includes(n) || /^discord-cache[\w-]*\.json$/.test(n)) copyFileSync(join(from, n), join(dir, n));
  if (existsSync(join(from, "discord/agent-pace.json"))) copyFileSync(join(from, "discord/agent-pace.json"), join(dir, "discord/agent-pace.json"));
  // who each Gmail and WhatsApp sign-in is, and nothing else of their files
  for (const n of names) {
    if (/^gmail-account[\w-]*\.json$/.test(n)) writeFileSync(join(dir, n), JSON.stringify({ account: read(join(from, n)).account }), { mode: 0o600 });
    const creds = join(from, n, "auth", "creds.json");
    if (n.startsWith("whatsapp-") && existsSync(creds)) {
      mkdirSync(join(dir, n, "auth"), { recursive: true });
      writeFileSync(join(dir, n, "auth", "creds.json"), JSON.stringify({ me: { id: read(creds).me?.id } }), { mode: 0o600 });
    }
  }
  const { registry: reg, report } = openRegistry(dir, conns);
  if (opt("--hosts")) registerHosts(reg, parseHosts(readFileSync(opt("--hosts")!, "utf8")));
  const no = new Map(reg.accounts().map((a, i) => [a.id, `account ${i + 1}`]));
  console.log("Connections now → after:");
  for (const c of report.connections) {
    const a = reg.account(c.account)!;
    const r = reg.runtime(c.runtime)!;
    console.log(`  ${c.id} (${c.kind}: ${c.sections.join(", ")}) → ${c.runtime === c.id ? "same id" : `an alias of ${c.runtime}`}, ${no.get(c.account)}, ${c.verified ? "verified" : "not verified"}, ${r.type}, owner ${a.owner.who}`);
  }
  console.log("Sections after:");
  for (const m of metasOf(reg)) console.log(`  ${m.id}: ${[m.section, ...(m.also ?? [])].join(", ")}`);
  const bk = join(conns, BACKUP);
  console.log("Discord chats (messages), by person and message id:");
  for (const r of reg.runtimes().filter((x) => x.kind === "discord")) {
    const of = (d: string, ids: string[]): Set<string> => new Set(ids.map((id) => join(d, `discord-cache-${id}.json`)).filter((f) => existsSync(f)).flatMap((f) => Object.entries(read(f).conversations as Record<string, { messages: { id: string }[] }>).flatMap(([p, c]) => [`${p}:`, ...c.messages.map((m) => `${p}:${m.id}`)])));
    const before = of(bk, [r.id, ...r.aliases]);
    const after = of(dir, [r.id]);
    const n = (s: Set<string>): string => `${[...s].filter((x) => x.endsWith(":")).length} (${[...s].filter((x) => !x.endsWith(":")).length})`;
    console.log(`  ${r.id}${r.aliases.length ? ` + ${r.aliases.join(" + ")}` : ""}: ${n(before)} → ${n(after)}, lost: ${[...before].filter((x) => !after.has(x)).length}, extra: ${[...after].filter((x) => !before.has(x)).length}`);
  }
  const marks = (d: string): number => {
    const one = (p: any): number => Object.keys(p.seen ?? {}).length + (p.links ?? []).reduce((n: number, l: any) => n + one(l.person), 0);
    return existsSync(join(d, "data.json")) ? read(join(d, "data.json")).people.reduce((n: number, p: any) => n + one(p), 0) : 0;
  };
  const scripts = (d: string): number => (existsSync(join(d, "audio.json")) ? new Set(Object.entries(read(join(d, "audio.json")).items).filter(([, v]: any) => v.transcript !== undefined).map(([k, v]: any) => `${k.slice(k.indexOf(":"))}${v.transcript}`)).size : 0);
  console.log(`Read marks (one person's two for a merged chat become the later one): ${marks(bk)} → ${marks(dir)}`);
  console.log(`Different transcripts: ${scripts(bk)} → ${scripts(dir)}`);
  console.log(`connections.json for an older Hub: ${read(join(dir, "connections.json")).connections.map((c: any) => c.kind).join(", ")}`);
  console.log(`AI grants: ${reg.data.ai.length}`);
  const before = [readFileSync(join(conns, "registry.json"), "utf8"), readFileSync(join(dir, "data.json"), "utf8")].join();
  openRegistry(dir, conns);
  console.log(`Run again: ${before === [readFileSync(join(conns, "registry.json"), "utf8"), readFileSync(join(dir, "data.json"), "utf8")].join() ? "nothing changes" : "IT CHANGED SOMETHING"}`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
