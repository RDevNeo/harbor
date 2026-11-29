import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reachState } from "../../../packages/ui/src/tabs/collector/ui.ts";
import { Collector, collectorRoute, type CollectorDeps } from "../engine.ts";
import { refreshContacts } from "../lib/contacts.ts";
import { importedUsername, knownUsername, usernameOf, type DiscordNamesRun } from "../lib/discord-names.ts";
import { exportText, migrate, type CreatorRecord } from "../lib/types.ts";
import { fakePersons, livePersons, lookupConn, type DiscordUser, type PersonsBridge, type SendInput } from "../persons-bridge.ts";
import type { DetailView, RowView } from "../view.ts";

const id = (n: number): string => String(100000000000000000n + BigInt(n));
const A = id(1);
const B = id(2);

const lead = (n: number, over: Partial<CreatorRecord> = {}): CreatorRecord => ({
  platform: "youtube",
  platform_id: `UC${n}`,
  name: `Lead ${n}`,
  handle: `@lead${n}`,
  profile_url: null,
  avatar_url: null,
  subscriber_count: null,
  video_count: null,
  view_count: null,
  description: null,
  links: [],
  country: null,
  discovered_via: "roblox",
  captured_at: "2026-11-25T12:00:00Z",
  contacts: [],
  reach: { kind: "discord", value: id(n) },
  ...over,
});

function make(leads: CreatorRecord[], answer: (x: string) => DiscordUser | null = () => null, over: Partial<PersonsBridge> = {}, sent: SendInput[] = []) {
  const dir = mkdtempSync(join(tmpdir(), "collector-names-"));
  const asked: [string, string][] = [];
  const sleeps: number[] = [];
  const persons = fakePersons({
    sent,
    discord: {
      discordLookup: () => ({ id: "stores-d", label: "Stores Discord" }),
      discordUser: async (conn, x, before) => {
        await before();
        asked.push([conn, x]);
        return answer(x);
      },
      ...over,
    },
  });
  const deps: CollectorDeps = { offline: false, changed: () => {}, log: () => {}, persons, sleep: async (ms) => void sleeps.push(ms), fetch: async () => new Response("", { status: 404 }) };
  const c = new Collector(dir, deps);
  c.data.creators.push(...leads);
  const call = async (method: string, path: string, body: unknown = null, query: [string, string][] = []) => (await collectorRoute(c, { method, path: ["v1", "collector", path], query, body } as never))!;
  const run = async (): Promise<DiscordNamesRun> => {
    expect((await call("POST", "discord-names")).status).toBe(200);
    await c.named();
    return ((await call("GET", "discord-names")).body as unknown as { run: DiscordNamesRun }).run;
  };
  const row = (n: number): RowView => (c.view() as { creators: RowView[] }).creators.find((r) => r.id === `youtube:UC${n}`)!;
  return { dir, deps, c, call, run, row, asked, sleeps };
}

describe("Discord usernames: kept beside the ID", () => {
  it("survives load, a contacts refresh and Edit; bad entries go; the export is the same without it", () => {
    const plain = lead(1, { description: `Discord: ${A}` });
    const c = lead(1, { description: `Discord: ${A}`, discord_names: { [A]: "ana.b", bad: "x", [B]: "" } });
    const d = migrate(JSON.parse(JSON.stringify({ creators: [c] })));
    expect(d.creators[0]!.discord_names).toEqual({ [A]: "ana.b" });
    refreshContacts(d.creators[0]!);
    expect(d.creators[0]).toMatchObject({ discord_names: { [A]: "ana.b" }, reach: { kind: "discord", value: A }, contacts: [{ kind: "discord", value: A }] });
    const was = exportText({ ...d, creators: [plain] });
    expect(exportText({ ...d, creators: [{ ...plain, discord_names: { [A]: "ana.b" } }] })).toBe(was);
    expect(JSON.parse(was)).toMatchObject({ reach_kind: "discord", reach_value: A });
  });

  it("shows and copies the username everywhere; Reach saved and sent to as shown keeps the ID", async () => {
    const sent: SendInput[] = [];
    const { c, call, row } = make([lead(1, { discord_names: { [A]: "ana.b" }, contacts: [{ kind: "discord", value: "ana.b", source: "YouTube About" }] }), lead(2)], undefined, {}, sent);
    // shown once, and copied (no href) as any username
    expect(row(1).contacts.map((x) => [x.text, x.value, x.href])).toEqual([["ana.b", "ana.b", ""]]);
    expect(row(1).reachValue).toBe("ana.b");
    expect(row(2).contacts[0]).toMatchObject({ text: B, href: `https://discord.com/users/${B}` });
    const d = c.detail("youtube:UC1") as DetailView;
    expect([d.drafts.discord, d.discordNames]).toEqual(["ana.b", ["ana.b"]]);
    expect(reachState(d, "discord", "ana.b")).toMatchObject({ error: "", canSave: false });
    expect(reachState(d, "discord", "someone")).toMatchObject({ canSave: false });
    expect((await call("POST", "reach", { id: "youtube:UC1", kind: "discord", value: "@Ana.B" })).status).toBe(200);
    expect(c.data.creators[0]!.reach).toEqual({ kind: "discord", value: A });
    expect((await call("POST", "reach", { id: "youtube:UC1", kind: "discord", value: "someone" })).status).toBe(400);
    const m = (await call("GET", "compose", null, [["id", "youtube:UC1"], ["kind", "discord"]])).body as unknown as { to: string; channel: string; channels: { kind: string; to: string }[] };
    expect([m.to, m.channels.find((x) => x.kind === "discord")!.to]).toEqual(["ana.b", "ana.b"]);
    for (const to of ["ana.b", "other.user", B]) await call("POST", "send", { id: "youtube:UC1", channel: m.channel, to, text: "Oi", place: "creators" });
    expect(sent.map((x) => x.to)).toEqual([A, "other.user", B]);
    c.data.creators[0]!.contacted!.to = A;
    expect((c.detail("youtube:UC1") as DetailView).contacted).toContain("to ana.b");
  });

  it("a changed or cleared Reach doesn't show the old username, nor does it stand for the old ID", async () => {
    const { c, call, row } = make([lead(1, { discord_names: { [A]: "ana.b" } })]);
    await call("POST", "reach", { id: "youtube:UC1", kind: "discord", value: B });
    expect([row(1).reachValue, row(1).contacts.map((x) => x.text)]).toEqual([B, [B]]);
    expect((await call("POST", "reach", { id: "youtube:UC1", kind: "discord", value: "ana.b" })).status).toBe(400);
    await call("POST", "reach", { id: "youtube:UC1", kind: "discord", value: "" });
    expect([row(1).contacts, (c.detail("youtube:UC1") as DetailView).drafts.discord]).toEqual([[], ""]);
  });

  it("takes usernames as Discord has them, never a deleted account's", () => {
    expect(usernameOf({ username: "ana.b", discriminator: "0" }).name).toBe("ana.b");
    expect(usernameOf({ username: "Ana B", discriminator: "0420" }).name).toBe("Ana B#0420");
    expect(usernameOf({ username: "x", discriminator: "0000" }).name).toBe("x");
    expect(usernameOf({ username: "deleted_user_1a2b" })).toEqual({ name: "", why: "the account was deleted" });
    expect(usernameOf({ username: A }).name).toBe("");
    expect([knownUsername("spectrier_"), knownUsername("Ana B"), knownUsername("deleted_user_1"), knownUsername("")]).toEqual(["spectrier_", "", "", ""]);
  });
});

describe("Discord usernames: the run", () => {
  it("Persons' first, the rest once each, 5 s apart, saved; resolved ones are skipped; not twice at once; never by itself", async () => {
    const leads = [lead(1), lead(2), lead(3), lead(4), lead(5, { reach: { kind: "email", value: "a@b.co" }, contacts: [{ kind: "discord", value: id(3), source: "SpokPay CRM" }] }), lead(6, { discord_names: { [id(6)]: "six" } })];
    const answers: Record<string, DiscordUser> = { [B]: { id: B, username: "bea" }, [id(3)]: { id: id(3), username: "Cy", discriminator: "1234" }, [id(4)]: { id: B, username: "wrong" } };
    const t = make(leads, (x) => answers[x] ?? null, { discordKnown: (x) => (x === A ? "ana.b" : "") });
    expect([t.asked, t.c.discordNamesRun()]).toEqual([[], null]);
    expect((await t.call("POST", "discord-names")).status).toBe(200);
    expect((await t.call("POST", "discord-names")).status).toBe(409);
    await t.c.named();
    const r = t.c.discordNamesRun()!;
    expect(r).toMatchObject({ running: false, stopped: "", lookups: 3, requests: 3, connection: "Stores Discord (stores-d)" });
    expect(r.results.map((x) => [x.id, x.state, x.username, x.from])).toEqual([[A, "resolved", "ana.b", "persons"], [B, "resolved", "bea", "discord"], [id(3), "resolved", "Cy#1234", "discord"], [id(4), "unresolved", "", ""]]);
    expect(r.results[2]!.who).toBe("@lead3, @lead5");
    expect(t.asked).toEqual([["stores-d", B], ["stores-d", id(3)], ["stores-d", id(4)]]);
    expect(t.sleeps).toEqual([5000, 5000]);
    expect(t.row(5).contacts.map((x) => x.text)).toEqual(["a@b.co", "Cy#1234"]);
    const again = new Collector(t.dir, t.deps);
    expect(again.data.creators.map((c) => c.discord_names)).toEqual([{ [A]: "ana.b" }, { [B]: "bea" }, { [id(3)]: "Cy#1234" }, undefined, { [id(3)]: "Cy#1234" }, { [id(6)]: "six" }] as never);
    expect(again.data.creators[0]!.reach).toEqual({ kind: "discord", value: A });
    expect(again.discordNamesRun()).toMatchObject({ running: false, lookups: 3 });
    expect(t.asked.length).toBe(3);
  });

  it("the first refusal ends the whole run, with what was found kept", async () => {
    for (const e of [{ status: 401 }, { status: 403, code: 20001 }, { status: 429 }, { status: 400, captcha: true }, { status: 403, code: 40002 }, { status: 0 }, {}]) {
      const t = make([lead(1), lead(2), lead(3)], (x) => {
        if (x === B) throw Object.assign(new Error("No."), e);
        return { id: x, username: "ana.b" };
      });
      const r = await t.run();
      expect(t.asked.map((x) => x[1])).toEqual([A, B]);
      expect(r.results.map((x) => x.state)).toEqual(["resolved", "failed", "not attempted"]);
      expect(r.stopped).toContain("No.");
      if (e.status) expect(r.stopped).toContain(`HTTP ${e.status}`);
      if ("captcha" in e) expect(r.stopped).toContain("captcha");
      const saved = JSON.parse(readFileSync(join(t.dir, "state.json"), "utf8")) as { creators: CreatorRecord[] };
      expect(saved.creators[0]!.discord_names).toEqual({ [A]: "ana.b" });
    }
  });

  it("stops after 5 not found in a row, not 5 in all", async () => {
    const t = make([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => lead(n)), (x) => (x === id(5) ? { id: x, username: "five" } : null));
    const r = await t.run();
    expect(r.results.map((x) => x.state).join()).toBe([...Array(4).fill("unresolved"), "resolved", ...Array(5).fill("unresolved"), "not attempted"].join());
    expect(r.stopped).toContain("5 IDs in a row");
  });

  it("a run cut by a restart is interrupted and isn't started again", async () => {
    const t = make([lead(1)], () => ({ id: A, username: "ana.b" }));
    await t.run();
    t.c.data.discordNames!.running = true;
    await t.c.flush();
    expect(new Collector(t.dir, t.deps).discordNamesRun()).toMatchObject({ running: false, stopped: "Interrupted: Hub restarted." });
    expect(t.asked.length).toBe(1);
  });

  it("only a connected Stores or Creators Discord, never SpokPay's (nor its account elsewhere); none: it doesn't start", async () => {
    const v = (x: string, section: string, over = {}) => ({ id: x, kind: "discord", section, connected: true, label: x, state: { me: { id: `me-${x}` } }, ...over }) as never as Parameters<typeof lookupConn>[0][number];
    const spok = v("spokpay", "spokpay");
    expect(lookupConn([spok, v("c", "creators"), v("s", "stores")])?.id).toBe("s");
    expect(lookupConn([spok, v("s", "stores", { connected: false }), v("c", "creators")])?.id).toBe("c");
    expect(lookupConn([spok, v("g", "stores", { kind: "gmail" }), v("n", "neobux")])).toBeNull();
    expect(lookupConn([v("spokpay", "stores"), v("x", "spokpay", { also: ["stores"] }), v("y", "stores", { also: ["spokpay"] })])).toBeNull();
    expect(lookupConn([spok, v("s", "stores", { state: { me: { id: "me-spokpay" } } })])).toBeNull();
    const t = make([lead(1)], undefined, { discordLookup: () => null });
    expect((await t.call("POST", "discord-names")).status).toBe(409);
    expect([t.asked, t.c.discordNamesRun()]).toEqual([[], null]);
    // asked for SpokPay's, or one that went away between two requests: nothing is asked of another
    const views = [spok, v("s", "stores")] as unknown as { id: string; connected: boolean }[];
    const asked: string[] = [];
    const svc = { views: () => views, view: (x: string) => views.find((y) => y.id === x), userOnce: async (c: string, x: string, before: () => Promise<void>) => (await before(), asked.push(c), { id: x, username: "ana" }) };
    const b = livePersons(() => svc as never);
    await expect(b.discordUser("spokpay", A, async () => {})).rejects.toThrow("isn't connected");
    expect(await b.discordUser("s", A, async () => {})).toEqual({ id: A, username: "ana" });
    await expect(b.discordUser("s", A, async () => void (views[1]!.connected = false))).rejects.toThrow("isn't connected");
    expect(asked).toEqual(["s"]);
  });
});

describe("Discord usernames: import", () => {
  const post = (t: ReturnType<typeof make>, names: unknown) => collectorRoute(t.c, { method: "POST", path: ["v1", "collector", "discord-names", "import"], query: [], body: { names } } as never);
  const file = (t: ReturnType<typeof make>) => JSON.parse(readFileSync(join(t.dir, "state.json"), "utf8")) as { creators: CreatorRecord[] };

  it("saves at once for every lead with the ID, asks nobody, changes nothing else; again: no change", async () => {
    const t = make([lead(1), lead(2, { reach: { kind: "email", value: "a@b.co" }, contacts: [{ kind: "discord", value: A, source: "SpokPay CRM" }] }), lead(3, { discord_names: { [id(3)]: "spectrier_" } }), lead(4), lead(5)], undefined, {
      discordLookup: () => { throw new Error("asked"); },
      discordKnown: () => { throw new Error("asked"); },
    });
    t.c.data.discordNames = { running: false, startedAt: "s", endedAt: "e", connection: "Stores Discord", lookups: 1, requests: 2, stopped: "HTTP 403, code 40333: internal network error", results: [{ id: A, leads: [], who: "@lead1", state: "failed", username: "", from: "", why: "HTTP 403" }] };
    const history = JSON.stringify(t.c.data.discordNames);
    const rest = () => JSON.stringify(t.c.data.creators.map(({ discord_names: _, ...c }) => c));
    const [was, exported, rev] = [rest(), exportText(t.c.data), t.c.rev];
    const names = { [A]: "ana.b", [id(3)]: "someone", [id(4)]: "Ana B#0420", [id(5)]: "deleted_user_1a2b", [id(9)]: "nobody", "12": "short" };
    const r = (await post(t, names))!;
    expect(r.status).toBe(200);
    expect(r.body as unknown).toEqual({
      saved: [{ id: A, username: "ana.b", who: "@lead1, @lead2" }, { id: id(4), username: "Ana B#0420", who: "@lead4" }],
      unchanged: [],
      skipped: expect.arrayContaining([{ id: id(5), why: "the account was deleted" }, { id: id(9), why: "no lead has this ID" }, { id: "12", why: "not a Discord user ID (17-20 digits)" }]),
      conflicts: [{ id: id(3), username: "someone", saved: "spectrier_", who: "@lead3" }],
    });
    expect(file(t).creators.map((c) => c.discord_names)).toEqual([{ [A]: "ana.b" }, { [A]: "ana.b" }, { [id(3)]: "spectrier_" }, { [id(4)]: "Ana B#0420" }, undefined] as never);
    // what the card, the filter box and Reach read; the window takes it on the new rev
    expect(t.c.rev).toBeGreaterThan(rev);
    expect(t.row(1).contacts.map((x) => [x.text, x.value, x.href])).toEqual([["ana.b", "ana.b", ""]]);
    expect((t.c.detail("youtube:UC4") as DetailView).drafts.discord).toBe("Ana B#0420");
    expect([rest(), exportText(t.c.data), JSON.stringify(t.c.discordNamesRun()), t.asked]).toEqual([was, exported, history, []]);
    const [saved, rev2] = [readFileSync(join(t.dir, "state.json"), "utf8"), t.c.rev];
    const again = (await post(t, names))!.body as unknown as { saved: unknown[]; unchanged: { id: string }[] };
    expect([again.saved, again.unchanged.map((x) => x.id).sort()]).toEqual([[], [A, id(4)].sort()]);
    expect([readFileSync(join(t.dir, "state.json"), "utf8"), t.c.rev]).toEqual([saved, rev2]);
    expect(new Collector(t.dir, t.deps).data.creators[3]!.discord_names).toEqual({ [id(4)]: "Ana B#0420" });
  });

  it("one lead's different username keeps the ID's other leads as they are", async () => {
    const t = make([lead(1), lead(1, { platform_id: "UCx", discord_names: { [A]: "old" } })]);
    expect((await post(t, { [A]: "new" }))!.body as unknown).toMatchObject({ saved: [], conflicts: [{ id: A, saved: "old" }] });
    expect(t.c.data.creators.map((c) => c.discord_names)).toEqual([undefined, { [A]: "old" }]);
  });

  it("takes only usernames as Discord has them", () => {
    const name = (x: unknown) => importedUsername(x).name;
    expect([name("ana.b"), name(" ana_1 "), name("Ana B#0420"), name("ana#0"), name("João#1234")]).toEqual(["ana.b", "ana_1", "Ana B#0420", "ana", "João#1234"]);
    for (const bad of ["", "a", "Ana B", "Ana", "@ana", "x".repeat(33), "ana#12", "ana#0000#1", "Ana#0000", "a\nb#1234", "deleted_user_1", "Deleted User 1a#1234", A, 5, null, {}]) expect(importedUsername(bad)).toMatchObject({ name: "", why: expect.stringMatching(/./) });
  });

  it("refuses a bad body, and while a lookup run goes (409) without changing anything", async () => {
    let go = (): void => {};
    const wait = new Promise<void>((r) => (go = r));
    const t = make([lead(1), lead(2)], undefined, { discordUser: async () => (await wait, null) });
    for (const bad of [undefined, null, "x", [A]]) expect((await post(t, bad))!.status).toBe(400);
    expect((await t.call("POST", "discord-names")).status).toBe(200);
    expect((await post(t, { [A]: "ana.b" }))!.status).toBe(409);
    expect(t.c.data.creators[0]!.discord_names).toBeUndefined();
    go();
    await t.c.named();
    expect((await post(t, { [A]: "ana.b" }))!.status).toBe(200);
  });

  it("says so when it can't be saved, and takes it back", async () => {
    const t = make([lead(1, { discord_names: { [B]: "bea" } })]);
    const f = join(t.dir, "state.json");
    rmSync(f, { force: true });
    mkdirSync(join(f, "x"), { recursive: true }); // the rename onto it fails
    expect((await post(t, { [A]: "ana.b" }))!.status).toBe(500);
    expect(t.c.data.creators[0]!.discord_names).toEqual({ [B]: "bea" });
  });
});
