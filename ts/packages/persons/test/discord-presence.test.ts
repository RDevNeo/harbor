// Discord presence from Discord Host's discord_waitForPresence: what the wait is given and what its answer changes.
import { expect, test } from "bun:test";
import { PRESENCE_MAX, presenceKnown, presenceSeen } from "../src/conn/discord-core.ts";
import { rowStatus } from "../src/model/presence.ts";
import type { PresenceStatus } from "../src/model/types.ts";

const A = "100000000000000001";
const B = "200000000000000002";
const C = "300000000000000003";
const ME = "900000000000000009";

test("the wait is given every tracked person with what Persons has, never the account itself or a non-id", () => {
  const have = new Map<string, PresenceStatus>([[A, "online"]]);
  expect(presenceKnown([A, B, ME, "pat.test", ""], have, ME)).toEqual({ [A]: "online", [B]: null });
  expect(presenceKnown([], have)).toEqual({});
});

test("at most Discord Host's limit of people are asked about", () => {
  const ids = Array.from({ length: PRESENCE_MAX + 5 }, (_, i) => String(100000000000000000n + BigInt(i)));
  expect(Object.keys(presenceKnown(ids, new Map())).length).toBe(PRESENCE_MAX);
});

test("an answer changes only people asked about, and only where it differs", () => {
  const known = { [A]: "online", [B]: null, [C]: "idle" } as const;
  const r = { timedOut: false, presences: { [A]: "online", [B]: "dnd", [C]: null, "400000000000000004": "online" } };
  expect(presenceSeen(r, known)).toEqual({ [B]: "dnd", [C]: null });
});

test("offline and invisible are offline; a status Persons doesn't know is not known (no dot)", () => {
  const known = { [A]: null, [B]: "online", [C]: "online" } as const;
  expect(presenceSeen({ presences: { [A]: "invisible", [B]: "offline", [C]: "streaming" } }, known)).toEqual({ [A]: "offline", [B]: "offline", [C]: null });
  // unknown → unknown is no change
  expect(presenceSeen({ presences: { [A]: "unknown" } }, { [A]: null })).toEqual({});
});

test("a timed out or malformed answer changes nothing", () => {
  const known = { [A]: "online" } as const;
  for (const r of [{ timedOut: true, presences: {} }, null, undefined, "x", { presences: [] }, { presences: "online" }, {}]) expect(presenceSeen(r, known)).toEqual({});
});

test("a Discord status is the row's dot and its words", () => {
  expect(rowStatus(["dnd"], [])).toEqual({ dot: "dnd", text: "Do not disturb", tone: "dnd" });
  expect(rowStatus(["offline", "idle"], [])).toEqual({ dot: "idle", text: "Idle", tone: "idle" });
  // nothing known: no dot, no line
  expect(rowStatus([undefined], [])).toBeUndefined();
});
