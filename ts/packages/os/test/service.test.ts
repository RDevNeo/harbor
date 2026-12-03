import { expect, test } from "bun:test";
import { claim, handedOff, managed, successorEnv, UNIT_ENV } from "../src/service.ts";

test("a process not started for the unit isn't under it, and what it starts doesn't inherit the unit's variables", () => {
  const env: Record<string, string | undefined> = { [UNIT_ENV]: "hub.service", NOTIFY_SOCKET: "/run/x/notify", HOME: "/home/sam" };
  // This test's own cgroup isn't hub.service: nothing is claimed.
  expect(claim(env)).toBe(false);
  expect(managed()).toBe(false);
  expect(claim({ [UNIT_ENV]: "../etc/passwd" })).toBe(false);
  expect(claim({})).toBe(false);
});

test("not under the unit: a restart's environment is the same, and there is nothing to wait for", async () => {
  const env = { A: "1" };
  expect(successorEnv(env)).toBe(env);
  expect(await handedOff(10)).toBe(true);
});
