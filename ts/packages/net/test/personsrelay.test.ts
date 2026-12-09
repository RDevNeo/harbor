// A phone signed in with the account lands on any PC of the workspace; Persons is only one PC's. A PC with no people
// passes its owner's phones' Persons calls to the owner's PC that has them; that PC takes them from its owner's PCs only.
import { expect, test } from "bun:test";
import type { Call } from "../src/api.ts";
import { err, ok, type Reply } from "../src/http.ts";
import { PersonsRelay, personsRelayed, type RelayPeer } from "../src/personsrelay.ts";

const phone = (path: string, over: Partial<Call> = {}): Call => ({ method: "GET", path: path.split("/"), query: [], body: null, token: "t", device: "", global: true, ...over });

function rig(o: { local?: number; people?: Record<string, number>; reply?: (p: RelayPeer, path: string[]) => Reply } = {}) {
  const peers: RelayPeer[] = [
    { id: "ts:mac", name: "mac", online: true },
    { id: "ts:desk", name: "desk", online: true },
    { id: "ts:off", name: "off", online: false },
  ];
  const sent: { to: string; method: string; path: string; body: unknown; query: [string, string][]; acct: string }[] = [];
  let t = 1_000;
  const relay = new PersonsRelay({
    peers: () => peers,
    localPeople: async () => o.local ?? 0,
    forward: async (p, method, path, body, query, acct) => {
      sent.push({ to: p.id, method, path: path.join("/"), body, query, acct });
      if (path.join("/") === "v1/persons/unread") {
        const n = o.people?.[p.id];
        return n === undefined ? err(403, "older Hub") : ok({ rev: 1, unread: 0, people: n });
      }
      return o.reply ? o.reply(p, path) : ok({ people: [{ id: "p1" }], from: p.id });
    },
    upload: async (p, id) => `${p.id}/${id}`,
    now: () => t,
  });
  return { relay, sent, peers, wait: (ms: number) => (t += ms) };
}

test("a PC with no people passes Persons calls to the owner's PC that has them, with the query and the phone's account", async () => {
  const r = rig({ people: { "ts:mac": 0, "ts:desk": 120 } });
  const got = await r.relay.route(phone("v1/persons/state", { query: [["rev", "7"]] }), "u_me");
  expect(got?.status).toBe(200);
  expect((got?.body as { from: string }).from).toBe("ts:desk");
  const call = r.sent.find((s) => s.path === "v1/persons/state");
  expect(call).toEqual({ to: "ts:desk", method: "GET", path: "v1/persons/state", body: null, query: [["rev", "7"]], acct: "u_me" });
  // The off PC isn't asked.
  expect(r.sent.some((s) => s.to === "ts:off")).toBe(false);
});

test("a PC with people of its own answers itself; so does one whose PCs have none", async () => {
  expect(await rig({ local: 3, people: { "ts:desk": 120 } }).relay.route(phone("v1/persons/state"), "u_me")).toBeNull();
  expect(await rig({ people: { "ts:mac": 0, "ts:desk": 0 } }).relay.route(phone("v1/persons/state"), "u_me")).toBeNull();
  // An older Hub (no `people`, or refusing forwarded Persons calls) is no target.
  expect(await rig({}).relay.route(phone("v1/persons/state"), "u_me")).toBeNull();
});

test("the PC found is kept a minute, then asked again", async () => {
  const r = rig({ people: { "ts:desk": 5 } });
  await r.relay.route(phone("v1/persons/state"), "u_me");
  await r.relay.route(phone("v1/persons/unread"), "u_me");
  expect(r.sent.filter((s) => s.path === "v1/persons/unread" && s.to === "ts:mac").length).toBe(1);
  r.wait(61_000);
  await r.relay.route(phone("v1/persons/state"), "u_me");
  expect(r.sent.filter((s) => s.path === "v1/persons/unread" && s.to === "ts:mac").length).toBe(2);
});

test("not relayed: the agent's tools, another PC's forwarded call, other routes, no account", async () => {
  const r = rig({ people: { "ts:desk": 5 } });
  expect(await r.relay.route(phone("v1/persons/agent/discord", { method: "POST" }), "u_me")).toBeNull();
  expect(await r.relay.route(phone("v1/persons/state", { from: { peer: "ts:mac", fp: "k", name: "mac", ctx: null, sender: "", device: "", who: "", dev: "", acct: "u_me", via: "phone" } }), "u_me")).toBeNull();
  expect(await r.relay.route(phone("v1/state"), "u_me")).toBeNull();
  expect(await r.relay.route(phone("v1/persons/state"), "")).toBeNull();
  expect(r.sent.length).toBe(0);
});

test("a file the phone sent ahead goes ahead to the PC with the people", async () => {
  const r = rig({ people: { "ts:desk": 5 } });
  await r.relay.route(phone("v1/persons/chat/p1/send", { method: "POST", body: { text: "hi", files: [{ name: "a.mp4", type: "video/mp4", upload: "ab/c1" }] } }), "u_me");
  const send = r.sent.find((s) => s.path === "v1/persons/chat/p1/send");
  expect(send?.body).toEqual({ text: "hi", files: [{ name: "a.mp4", type: "video/mp4", upload: "ts:desk/ab/c1" }] });
});

test("a PC that stops taking them (403) is dropped and this PC answers; one out of reach says so", async () => {
  const r = rig({ people: { "ts:desk": 5 }, reply: () => err(403, "no") });
  expect(await r.relay.route(phone("v1/persons/state"), "u_me")).toBeNull();
  const off = rig({ people: { "ts:desk": 5 }, reply: () => err(503, "desk is off") });
  expect((await off.relay.route(phone("v1/persons/state"), "u_me"))?.status).toBe(503);
});

test("the PC with the people takes a forwarded Persons call only from its owner's own PC, for its owner's phone", () => {
  const from = (o: { peer?: string; acct?: string; via?: "phone" | "pc" | null }) => ({ peer: o.peer ?? "ts:mac", fp: "k", name: "", ctx: null, sender: "", device: "", who: "", dev: "", acct: o.acct ?? "u_me", via: o.via === undefined ? ("phone" as const) : o.via });
  const own = { me: "u_me", ownPc: (peer: string, fp: string) => peer === "ts:mac" && fp === "k" };
  const at = (p: string) => p.split("/");
  expect(personsRelayed({ path: at("v1/persons/state"), from: from({}) }, own)).toBe(true);
  expect(personsRelayed({ path: at("v1/persons/state"), from: from({ peer: "ts:guest" }) }, own)).toBe(false);
  expect(personsRelayed({ path: at("v1/persons/state"), from: from({ acct: "u_other" }) }, own)).toBe(false);
  expect(personsRelayed({ path: at("v1/persons/state"), from: from({ via: "pc" }) }, own)).toBe(false);
  expect(personsRelayed({ path: at("v1/persons/agent/discord"), from: from({}) }, own)).toBe(false);
  expect(personsRelayed({ path: at("v1/routine/pending"), from: from({}) }, own)).toBe(false);
  expect(personsRelayed({ path: at("v1/persons/state") }, own)).toBe(false);
  expect(personsRelayed({ path: at("v1/persons/state"), from: from({}) }, { ...own, me: "" })).toBe(false);
});
