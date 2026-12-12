// The phone's long-poll on the state (`?tag=`): `rev` moves on things no list shows (a presence of someone not in
// Persons, a message seen again), and each such move used to send the phone every person again. With the tag it answers
// only when the state's content changed, else `{same: true}` once the wait is over. The PC's tab (`?rev=` only) still
// hears every move of `rev`. Stand-in connections: nothing goes to any platform.
import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConnContext, Connection } from "../src/conn/types.ts";
import type { ConnState, Message } from "../src/model/types.ts";
import { PersonsRoutes } from "../src/routes.ts";
import { PersonsService } from "../src/service.ts";

const T0 = "2026-11-20T10:00:00.000Z";
const ANA = "123456789012345678";
const dirs: string[] = [];
const services: PersonsService[] = [];
afterEach(async () => {
  for (const s of services.splice(0)) await s.stop();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const tick = () => new Promise((r) => setTimeout(r, 20));
type State = { rev: number; tag?: string; same?: boolean; people?: { rows: Record<string, { lastAt: string | null; presence: string | null }> }[] };

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "hub-state-tag-"));
  dirs.push(dir);
  writeFileSync(join(dir, "data.json"), JSON.stringify({ version: 7, updatedAt: T0, readSince: T0, stores: [{ id: "s1", name: "Loja" }], lists: [], people: [{ id: "ana", name: "Ana Souza", discordId: ANA, storeIds: ["s1"], listIds: [], createdAt: T0, updatedAt: T0 }] }));
  writeFileSync(join(dir, "connections.json"), JSON.stringify({ version: 1, connections: [{ id: "stores", kind: "discord", section: "stores" }] }));
  let emit: ConnContext["emit"] | null = null;
  const old: Message = { id: "c1", channelId: "dm", authorId: ANA, fromMe: false, content: "cached", timestamp: T0 };
  const fake = (ctx: ConnContext): Connection => {
    emit ??= ctx.emit; // the section's (a spare sign-in made after it hears only its state)
    const state = (): ConnState => ({ status: "connected", me: null, gateway: "up" });
    return {
      id: ctx.id, kind: ctx.kind, section: ctx.section, state,
      start: async () => ctx.emit({ type: "state", state: state() }),
      connect: async () => state(), disconnect: async () => state(),
      track: async () => ({ [ANA]: { channelId: "dm", messages: [old] } }),
      lookup: async () => ({ matches: [] }), user: async () => null,
      history: async () => ({ channelId: "dm", messages: [] }),
      send: async () => ({ ok: false, error: "never in tests" }), stop: async () => {},
    };
  };
  const s = new PersonsService({ dir, factories: { discord: fake } });
  services.push(s);
  await s.start();
  // (the start's changes heard: a wait begun now isn't woken by them)
  await new Promise((r) => setTimeout(r, 100));
  const r = new PersonsRoutes(s);
  const get = async (query: [string, string][]): Promise<State> => (await r.route({ method: "GET", path: ["v1", "persons", "state"], query, body: null }))!.body as State;
  return { s, r, get, emit: (ev: Parameters<ConnContext["emit"]>[0]) => emit!(ev), old };
}

describe("the state's long-poll by content", () => {
  it("doesn't answer the phone for a rev that changed nothing shown, and does at once for a message", async () => {
    const { s, get, emit, old } = await setup();
    const first = await get([]);
    expect(typeof first.tag).toBe("string");
    expect(first.people?.length).toBe(1);

    // moves that show nowhere: a presence of someone not in Persons, a message seen again
    const rev0 = s.rev;
    const waiting = get([["rev", String(first.rev)], ["tag", first.tag!], ["wait", "400"]]);
    await tick();
    emit({ type: "presence", presence: { "999999999999999999": "online" } });
    await tick();
    emit({ type: "messages", peerId: ANA, messages: [old] });
    const quiet = await waiting;
    expect(s.rev).toBeGreaterThan(rev0);
    expect(quiet).toEqual({ rev: expect.any(Number), tag: first.tag!, same: true });

    // a new message changes Ana's row: answered with the whole state and a new tag, well before the wait ends
    const t = Date.now();
    const next = get([["rev", String(quiet.rev)], ["tag", first.tag!], ["wait", "5000"]]);
    await tick();
    emit({ type: "messages", peerId: ANA, messages: [{ ...old, id: "n1", content: "oi", timestamp: new Date().toISOString() }] });
    const got = await next;
    expect(Date.now() - t).toBeLessThan(2000);
    expect(got.same).toBeUndefined();
    expect(got.tag).not.toBe(first.tag);
    expect(got.people?.[0]?.rows[""]?.lastAt).not.toBe(first.people?.[0]?.rows[""]?.lastAt);
    expect(got.rev).toBeGreaterThanOrEqual(quiet.rev);
  });

  it("answers the PC's tab on every rev (its open chat reloads on each), and counts the causes", async () => {
    const { s, r, get, emit } = await setup();
    const first = await get([]);
    const waiting = get([["rev", String(s.rev)], ["wait", "5000"]]);
    await tick();
    emit({ type: "presence", presence: { "999999999999999999": "online" } });
    const got = await waiting;
    expect(got.rev).toBeGreaterThan(first.rev);
    expect(got.people?.length).toBe(1);
    const revs = (await r.route({ method: "GET", path: ["v1", "persons", "revs"], query: [], body: null }))!.body as { by: Record<string, number> };
    expect(revs.by["discord.presence"]).toBe(1);
  });
});
