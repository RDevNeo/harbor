import { describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Collector, collectorRoute, type CollectorDeps } from "../engine.ts";
import { markStart, markTo, markVia } from "../lib/marksent.ts";
import { listOf, type CreatorRecord } from "../lib/types.ts";
import { fakePersons, livePersons, markedPeer, type SendInput, type SendKind } from "../persons-bridge.ts";
import type { DetailView, RowView } from "../view.ts";

const T0 = "2026-12-01T12:00:00.000Z";
const rec = (o: Partial<CreatorRecord> & { platform: string; platform_id: string }): CreatorRecord => ({
  name: o.platform_id,
  handle: null,
  profile_url: null,
  avatar_url: null,
  subscriber_count: 1000,
  video_count: 1,
  view_count: null,
  description: null,
  links: [],
  country: null,
  discovered_via: "q",
  captured_at: T0,
  ...o,
});

function deps(over: Partial<CollectorDeps> = {}): CollectorDeps {
  return { offline: false, changed: () => {}, log: () => {}, persons: fakePersons(), sleep: async () => {}, fetch: async () => new Response("", { status: 404 }), ...over };
}

const caller = (c: Collector) => async (method: string, path: string, body: unknown = null, query: [string, string][] = []) =>
  (await collectorRoute(c, { method, path: ["v1", "collector", ...path.split("/").filter(Boolean)], query, body, token: "", device: "", global: false } as never))! as { status: number; body: unknown };

type V = { counts: Record<string, number>; creators: RowView[] };

describe("Mark as sent", () => {
  it("channels, the default To and the channel it opens on", () => {
    expect([markVia("email"), markVia("TikTok"), markVia("discord"), markVia("sms"), markVia(undefined)]).toEqual(["gmail", "tiktok", "discord", null, null]);
    const tt = rec({ platform: "tiktok", platform_id: "1", handle: "@ayloca.dti" });
    expect(markTo(tt, "tiktok")).toBe("@ayloca.dti");
    expect(markTo(tt, "discord")).toBe("");
    expect(markStart(tt)).toBe("tiktok");
    const dc = rec({ platform: "tiktok", platform_id: "2", handle: "vh.dti", reach: { kind: "discord", value: "1273793135419457721" }, email: "vh@x.com" });
    expect([markTo(dc, "discord"), markTo(dc, "gmail"), markStart(dc)]).toEqual(["1273793135419457721", "vh@x.com", "discord"]);
    expect(markStart(rec({ platform: "youtube", platform_id: "3", reach: { kind: "email", value: "a@b.com" } }))).toBe("gmail");
    // a YouTube lead has no TikTok handle to give
    expect(markTo(rec({ platform: "youtube", platform_id: "4", handle: "@yt" }), "tiktok")).toBe("");
  });

  it("puts an Approved lead in Sent with nothing sent, adds them to the place, and Unmark takes it back to Approved", async () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-"));
    const sent: SendInput[] = [];
    const addedTo: string[] = [];
    const addedVia: ({ kind: SendKind; to: string } | null)[] = [];
    const c = new Collector(dir, deps({ persons: fakePersons({ sent, addedTo, addedVia }) }));
    c.data.creators.push(
      rec({ platform: "tiktok", platform_id: "7584", name: "Ayloca", handle: "@ayloca.dti", approved: { at: T0, to: "persons", person: "p_a" } }),
      rec({ platform: "tiktok", platform_id: "7165", name: "Vilgoth", handle: "@rotikemoon", reach: { kind: "discord", value: "516018941873618946" }, approved: { at: T0, to: "persons", person: "p_b" } }),
    );
    const call = caller(c);
    expect((await call("POST", "sent", { id: "nope", via: "tiktok" })).status).toBe(404);
    expect((await call("POST", "sent", { id: "tiktok:7584", via: "carrier-pigeon" })).status).toBe(409);
    // TikTok: to their handle, into Persons › Neobux by their profiles
    let r = await call("POST", "sent", { id: "tiktok:7584", via: "tiktok", place: "neobux" });
    expect(r.status).toBe(200);
    let v = r.body as V;
    expect(v.counts).toMatchObject({ approved: 1, sent: 1 });
    const a = c.data.creators[0]!;
    expect(a.contacted).toMatchObject({ via: "tiktok", to: "@ayloca.dti", person: "p_added1", place: "neobux", placeLabel: "Neobux", manual: true });
    expect(a.contacted!.before).toBeUndefined();
    expect(listOf(a)).toBe("sent");
    expect(a.approved).toBeTruthy();
    expect([addedTo, addedVia]).toEqual([["neobux"], [null]]);
    const row = v.creators.find((x) => x.id === "tiktok:7584")!;
    expect([row.sent, row.sentVia, row.sentFailed]).toEqual([true, "tiktok", false]);
    expect(row.sentLine).toMatch(/^TikTok · \d+ \w{3} 2026$/);
    // Discord: to the Reach's ID, found in Persons by it
    v = (await call("POST", "sent", { id: "tiktok:7165", via: "discord", place: "neobux" })).body as V;
    expect(c.data.creators[1]!.contacted).toMatchObject({ via: "discord", to: "516018941873618946", manual: true, place: "neobux" });
    expect(addedVia[1]).toEqual({ kind: "discord", to: "516018941873618946" });
    expect(v.counts).toMatchObject({ approved: 0, sent: 2 });
    expect(sent).toEqual([]);
    // the detail: Unmark instead of Mark, the line says it was by hand
    let d = (await call("GET", "creator", null, [["id", "tiktok:7165"]])).body as DetailView;
    expect([d.canMark, d.marked, d.markVia, (d as DetailView & { markPlace: string }).markPlace]).toEqual([false, true, "discord", "neobux"]);
    expect(d.contacted).toMatch(/^Marked as sent: Discord on .* to 516018941873618946, written to outside Hub \(Persons › Neobux\)$/);
    expect(d.markChannels.map((x) => x.label)).toEqual(["TikTok", "Discord", "Email", "WhatsApp", "Instagram"]);
    expect(d.markChannels.map((x) => x.to)).toEqual(["@rotikemoon", "516018941873618946", "", "", ""]);
    // survives a restart
    await c.flush();
    const again = new Collector(dir, deps());
    expect(again.data.creators.map((x) => [listOf(x), x.contacted?.via, x.contacted?.manual])).toEqual([["sent", "tiktok", true], ["sent", "discord", true]]);
    // Unmark: back to the list it was in (Approved); Persons keeps them
    v = (await call("POST", "sent", { id: "tiktok:7165", undo: true })).body as V;
    expect(v.counts).toMatchObject({ approved: 1, sent: 1 });
    expect(c.data.creators[1]!.contacted).toBeUndefined();
    d = (await call("GET", "creator", null, [["id", "tiktok:7165"]])).body as DetailView;
    expect([d.canMark, d.marked, d.approved]).toEqual([true, false, true]);
    expect((await call("POST", "sent", { id: "tiktok:7165", undo: true })).status).toBe(409);
  });

  it("opens on the place picked last time (Don't add too), kept across a reload; Neobux when none or it's gone", async () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-"));
    const places = [{ value: "store:robux", label: "Robux Paradise", section: "stores" }, { value: "neobux", label: "Neobux", section: "neobux" }];
    const c = new Collector(dir, deps({ persons: fakePersons({ places }) }));
    c.data.creators.push(
      rec({ platform: "tiktok", platform_id: "1", approved: { at: T0, to: "persons", person: "p_a" } }),
      rec({ platform: "tiktok", platform_id: "2", approved: { at: T0, to: "persons", person: "p_b" } }),
      rec({ platform: "tiktok", platform_id: "3", approved: { at: T0, to: "persons", person: "p_c" } }),
    );
    const call = caller(c);
    const opensOn = async (id: string) => ((await call("GET", "creator", null, [["id", id]])).body as { markPlace: string }).markPlace;
    expect(await opensOn("tiktok:2")).toBe("neobux");
    expect((await call("POST", "sent", { id: "tiktok:1", via: "tiktok", place: "store:robux" })).status).toBe(200);
    expect(await opensOn("tiktok:2")).toBe("store:robux");
    // a restart reads it back from the saved file
    await c.flush();
    const again = new Collector(dir, deps({ persons: fakePersons({ places }) }));
    expect(again.data.settings.lastMarkPlace).toBe("store:robux");
    expect((await call("POST", "sent", { id: "tiktok:2", via: "tiktok" })).status).toBe(200);
    expect(await opensOn("tiktok:3")).toBe("");
    // the saved place left Persons: Neobux again
    c.data.settings.lastMarkPlace = "store:gone";
    expect(await opensOn("tiktok:3")).toBe("neobux");
  });

  it("never over a message that went; over a failed try (kept for Unmark); a Restricted lead comes back Restricted", async () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-"));
    const c = new Collector(dir, deps());
    const failed = { at: T0, via: "discord", to: "516018941873618946", person: "p1", error: "Paced." };
    c.data.creators.push(
      rec({ platform: "youtube", platform_id: "UC1", email: "a@b.com", contacted: { at: T0, via: "gmail", to: "a@b.com", person: "p1" } }),
      rec({ platform: "youtube", platform_id: "UC2", contacted: failed }),
      rec({ platform: "tiktok", platform_id: "9", handle: "@r", restricted: true }),
    );
    const call = caller(c);
    expect((await call("POST", "sent", { id: "youtube:UC1", via: "gmail" })).status).toBe(409);
    expect((await call("POST", "sent", { id: "youtube:UC1", undo: true })).status).toBe(409);
    expect(c.data.creators[0]!.contacted?.manual).toBeUndefined();
    // a failed try: the mark takes its place, Unmark puts it back
    await call("POST", "sent", { id: "youtube:UC2", via: "email", to: "x@y.com" });
    expect(c.data.creators[1]!.contacted).toMatchObject({ via: "gmail", to: "x@y.com", manual: true, before: { contacted: failed } });
    expect(c.data.creators[1]!.contacted!.error).toBeUndefined();
    // a second mark (another channel) keeps what the first replaced
    await call("POST", "sent", { id: "youtube:UC2", via: "whatsapp", to: "+55 21 97570-9440" });
    expect(c.data.creators[1]!.contacted).toMatchObject({ via: "whatsapp", before: { contacted: failed } });
    await call("POST", "sent", { id: "youtube:UC2", undo: true });
    expect(c.data.creators[1]!.contacted).toEqual(failed);
    // a To that doesn't fit the channel changes nothing
    expect((await call("POST", "sent", { id: "youtube:UC2", via: "gmail", to: "nope" })).status).toBe(409);
    expect(c.data.creators[1]!.contacted).toEqual(failed);
    // Restricted: into Sent, and back to Restricted
    await call("POST", "sent", { id: "tiktok:9", via: "tiktok" });
    expect(listOf(c.data.creators[2]!)).toBe("sent");
    await call("POST", "sent", { id: "tiktok:9", undo: true });
    expect(listOf(c.data.creators[2]!)).toBe("restricted");
    // a place Persons doesn't have: nothing changes
    expect((await call("POST", "sent", { id: "tiktok:9", via: "tiktok", place: "store:gone" })).status).toBe(409);
    expect(listOf(c.data.creators[2]!)).toBe("restricted");
  });

  it("a message that goes later from Persons replaces the mark", () => {
    const c = new Collector(mkdtempSync(join(tmpdir(), "collector-")), deps());
    c.data.creators.push(rec({ platform: "tiktok", platform_id: "5", reach: { kind: "discord", value: "516018941873618946" }, contacted: { at: T0, via: "tiktok", to: "@x", person: null, manual: true } }));
    const n = c.sentFromPersons({ kind: "discord", peer: "516018941873618946", at: "2026-12-02T10:00:00.000Z", person: "p9", socials: [], emails: [], place: "neobux", placeLabel: "Neobux" });
    expect(n).toBe(1);
    expect(c.data.creators[0]!.contacted).toMatchObject({ via: "discord", person: "p9" });
    expect(c.data.creators[0]!.contacted!.manual).toBeUndefined();
  });

  it("Persons: joins whoever has that Discord ID (or makes them with it, the email too), into the place; notes untouched", () => {
    type P = { id: string; name: string; discordId: string; discordUsername?: string; email?: string; listIds: string[]; storeIds: string[]; socials?: string[]; notes?: string };
    type L = { id: string; name: string };
    let people: P[] = [{ id: "p1", name: "Vilgoth (Discord)", discordId: "516018941873618946", listIds: ["creators"], storeIds: [], notes: "Mine" }];
    let lists: L[] = [{ id: "creators", name: "Creators" }];
    let n = 0;
    const svc = {
      get data() {
        return { people, lists };
      },
      newId: () => `p_new${++n}`,
      update: (f: (d: { people: P[]; lists: L[] }) => { people: P[]; lists: L[] }) => {
        const d = f({ people, lists });
        people = d.people;
        lists = d.lists;
      },
      updatePerson: (id: string, f: (p: P) => P) => void (people = people.map((p) => (p.id === id ? f(p) : p))),
    };
    const bridge = livePersons(() => svc as never);
    const lead = rec({ platform: "tiktok", platform_id: "7165", name: "Vilgoth", profile_url: "https://www.tiktok.com/@rotikemoon" });
    expect(bridge.add(lead, "neobux", { kind: "discord", to: "516018941873618946" })).toMatchObject({ ok: true, person: "p1", created: false });
    expect(people[0]).toMatchObject({ listIds: ["creators", "neobux"], notes: "Mine" });
    expect(lists.map((l) => l.id)).toEqual(["creators", "neobux"]);
    // nobody with that ID: a new person with it, their email and profiles
    const vh = rec({ platform: "tiktok", platform_id: "7565", name: "VH", email: "vh@x.com", profile_url: "https://www.tiktok.com/@vh.dti" });
    expect(bridge.add(vh, "neobux", { kind: "discord", to: "1273793135419457721" })).toMatchObject({ ok: true, person: "p_new1", created: true });
    expect(people[1]).toMatchObject({ name: "VH", discordId: "1273793135419457721", email: "vh@x.com", listIds: ["neobux"], notes: "" });
    expect(people[1]!.socials?.length).toBe(1);
    // the same TikTok profile again (TikTok's DMs: no id to go by): the same person
    expect(bridge.add(vh, "neobux")).toMatchObject({ person: "p_new1", created: false });
    expect(people.length).toBe(2);
  });

  it("who they are on the channel, as Persons keeps them (no network)", () => {
    const lead = rec({ platform: "instagram", platform_id: "123456", handle: "@ana" });
    expect(markedPeer(lead, { kind: "gmail", to: "Ana@X.com" }, [])).toEqual({ to: "ana@x.com", username: "" });
    expect(markedPeer(lead, { kind: "gmail", to: "nope" }, [])).toBeNull();
    expect(markedPeer(lead, { kind: "whatsapp", to: "+55 21 97570-9440" }, [])?.to).toBe("5521975709440");
    expect(markedPeer(lead, { kind: "discord", to: "@ana.b" }, [])).toEqual({ to: "", username: "ana.b" });
    expect(markedPeer(lead, { kind: "instagram", to: "@ana" }, [])).toEqual({ to: "123456", username: "ana" });
    expect(markedPeer(lead, { kind: "discord", to: "" }, [])).toBeNull();
  });
});
