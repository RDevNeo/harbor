// The `gmail` app on Persons' Gmail logins too (Settings › Connections): its own sign-ins first and as they were, then
// the addresses the running Hub's Persons has, whose tokens come from Persons (a stand-in here). Made-up sign-ins in a
// temp folder; nothing reaches Google.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harborAuth, type HubGmail } from "../src/gmail.ts";
import * as apps from "../src/apps.ts";

const saved = { ...process.env };
let root = "";
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "gmail-hub-"));
  Object.assign(process.env, { HOME: join(root, "home"), XDG_DATA_HOME: join(root, "data"), XDG_STATE_HOME: join(root, "state") });
});
afterAll(() => {
  process.env = { ...saved };
  rmSync(root, { recursive: true, force: true });
});

test("own sign-ins first and through their own token; Persons' others through Hub; one in both stays the app's own", async () => {
  apps.writePrivate(apps.accountPath("gmail", "me@example.com"), JSON.stringify(apps.blankCred({ access_token: "own-token", account: "me@example.com" })));
  const asked: string[] = [];
  const hub: HubGmail = {
    accounts: async () => ["me@example.com", "creators@example.com"],
    token: async (e) => (asked.push(e), e.toLowerCase() === "creators@example.com" ? "persons-token" : undefined),
  };
  const auth = harborAuth(hub);
  expect(await auth.accounts()).toEqual(["me@example.com", "creators@example.com"]);
  expect(await auth.token("me@example.com", false)).toBe("own-token");
  expect(await auth.token("Creators@example.com", false)).toBe("persons-token");
  expect(asked).toEqual(["Creators@example.com"]);
  // Hub not running: the app's own, as before
  const down = harborAuth({ accounts: () => Promise.reject(new Error("no Hub")), token: async () => undefined });
  expect(await down.accounts()).toEqual(["me@example.com"]);
});

test("turns get the app for Persons' logins alone, only while Hub says it has some", async () => {
  apps.signOutAccount("gmail", "me@example.com");
  const was = apps.integrations.gmailHub;
  try {
    apps.integrations.gmailHub = () => false;
    expect(await apps.token("gmail")).toBeUndefined();
    apps.integrations.gmailHub = () => true;
    expect(await apps.token("gmail")).toBe("");
  } finally {
    if (was) apps.integrations.gmailHub = was;
    else delete apps.integrations.gmailHub;
  }
});
