#!/usr/bin/env bun
// Run ONCE, with Hub fully stopped, BEFORE the version whose Discord runs on the MacBook is installed (its README:
// packages/connections/README.md "Going live"). It backs up Persons' connections and Discord chats, then takes only the
// Discord connections out of connections.json. The older Hub then runs without Discord, so whenever a new version is
// rolled back, however early it failed, there's no Discord for it to sign in to. Nothing is signed out, no login is read
// or deleted, and the chats stay. Safe to run again. Prints connection ids only.
//   bun ts/packages/persons/scripts/connections-prepare.ts [--check]
import { dirname } from "node:path";
import { connectionsDir } from "@harbor/connections";
import { paths } from "@harbor/os";
import { single } from "@harbor/store";
import { join } from "node:path";
import { notReady, prepare } from "../src/connprepare.ts";
import { personsDir } from "../src/store.ts";

const dir = personsDir();
if (process.argv.includes("--check")) {
  const why = notReady(dir, connectionsDir());
  console.log(why ?? "Ready: connections.json lists no Discord, and all of it can be recovered.");
  process.exit(why ? 1 : 0);
}
try {
  // beside this PC's data unless said (HUB_INSTALL_DIR)
  const installDir = process.env.HUB_INSTALL_DIR ?? join(dirname(paths.dataHome()), "lib", "hub");
  const taken = prepare({ dir, connections: connectionsDir(), lockPath: single.lockPath(), installDir });
  console.log(taken.length ? `Done. Taken out, with their chats backed up: ${taken.join(", ")}` : "Already done: connections.json lists no Discord.");
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
