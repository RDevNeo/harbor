// Data version 9 took the Creators list away (model/data.ts retireCreators) and its connections' uses with it
// (connmigrate.ts retireCreatorUses). Made-up people in temp dirs: the user's data is never read.
import { describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Registry } from "@harbor/connections";
import { localRuntime, metasOf, retireCreatorUses } from "../src/connmigrate.ts";
import { normalizeData, retireCreators } from "../src/model/data.ts";
import type { Person } from "../src/model/types.ts";
import { DataFile } from "../src/store.ts";

const T0 = "2026-11-24T10:00:00.000Z";
/** A person as an older data.json has them (Creators still a section there). */
const person = (id: string, x: Record<string, unknown> = {}): Person => ({ id, name: id, discordId: "", storeIds: [], listIds: [], createdAt: T0, updatedAt: T0, ...x }) as Person;
const LISTS = [
  { id: "creators", name: "Creators", accountId: "gmail" },
  { id: "spokpay", name: "SpokPay", accountId: "spokpay" },
  { id: "neobux", name: "Neobux", accountId: "gmail" },
  { id: "personal", name: "Personal", accountId: "personal" },
];
const v8 = (people: Person[]) => ({ version: 8, readSince: T0, updatedAt: T0, stores: [{ id: "s1", name: "Shark Store", ownerId: "owner" }], lists: LISTS, people });

describe("version 9: no Creators list", () => {
  const d = normalizeData(
    v8([
      // in Creators alone: SpokPay's Leads, their Creators identity and Settled with them
      person("alone", { email: "a@x.com", listIds: ["creators"], settled: { creators: T0 }, identities: [{ kind: "gmail", value: "alt@x.com", section: "creators" }], seen: { "creators-gmail-1:a@x.com": T0 } }),
      // also in Neobux: they only leave Creators (Settled there goes; an identity of a kind Neobux lacks is copied)
      person("neo", { listIds: ["creators", "neobux"], settled: { creators: T0 }, identities: [{ kind: "gmail", value: "n@x.com", section: "creators" }, { kind: "whatsapp", value: "5521999990000", section: "creators" }, { kind: "whatsapp", value: "5521988880000", section: "neobux" }] }),
      // also in a store: they stay there
      person("shop", { listIds: ["creators"], storeIds: ["s1"] }),
      // owns a store (not in it): Stores is their place
      person("owner", { listIds: ["creators"] }),
      // moved out of Creators before: the carried chats of a section that's gone go
      person("moved", { listIds: ["spokpay"], carried: ["creators", "stores"], spokpayGroup: "clients" }),
      // linked: the person inside is retired too, and what the link added has no Creators
      person("linked", {
        listIds: ["neobux"],
        links: [{ person: person("inner", { listIds: ["creators"], email: "i@x.com" }), at: T0, added: { fields: {}, identities: [], storeIds: [], listIds: ["creators"], socials: [], notes: "", owned: [], unsettled: { creators: T0 } } }],
      }),
    ]),
  );
  const p = (id: string) => d.people.find((x) => x.id === id)!;

  it("drops the list and keeps everyone", () => {
    expect(d.version).toBe(9);
    expect(d.lists.map((l) => l.id)).toEqual(["spokpay", "neobux", "personal"]);
    expect(d.people.map((x) => x.id)).toEqual(["alone", "neo", "shop", "owner", "moved", "linked"]);
    expect(JSON.stringify(d)).not.toContain('"creators"');
  });

  it("someone in Creators alone joins SpokPay as a Lead, with their identity, Settled and read marks", () => {
    expect(p("alone")).toMatchObject({ listIds: ["spokpay"], settled: { spokpay: T0 }, identities: [{ kind: "gmail", value: "alt@x.com", section: "spokpay" }], seen: { "creators-gmail-1:a@x.com": T0 } });
    expect(p("alone").spokpayGroup).toBeUndefined();
  });

  it("someone also elsewhere only leaves Creators", () => {
    expect(p("neo")).toMatchObject({ listIds: ["neobux"], identities: [{ kind: "whatsapp", value: "5521988880000", section: "neobux" }, { kind: "gmail", value: "n@x.com", section: "neobux" }] });
    expect(p("neo").settled).toBeUndefined();
    expect(p("shop")).toMatchObject({ listIds: [], storeIds: ["s1"] });
    expect(p("owner")).toMatchObject({ listIds: [], storeIds: [] });
    expect(p("moved")).toMatchObject({ listIds: ["spokpay"], carried: ["stores"], spokpayGroup: "clients" });
  });

  it("linked people are retired too", () => {
    const l = p("linked").links![0]!;
    expect(l.person.listIds).toEqual(["spokpay"]);
    expect(l.added.listIds).toEqual([]);
    expect(l.added.unsettled).toBeUndefined();
  });

  it("runs once: loaded again nothing changes, and someone untouched is the same object", () => {
    expect(normalizeData(JSON.parse(JSON.stringify(d)))).toEqual(d);
    const x = person("x", { listIds: ["spokpay"] });
    expect(retireCreators(x)).toBe(x);
  });

  it("the SpokPay list comes back for those who go there when it was removed", () => {
    const d2 = normalizeData({ ...v8([person("a", { listIds: ["creators"] })]), lists: [LISTS[0], LISTS[3]] });
    expect(d2.lists.map((l) => l.id)).toEqual(["spokpay", "neobux", "personal"]);
    expect(d2.people[0]!.listIds).toEqual(["spokpay"]);
  });

  it("DataFile keeps the version 8 file beside it once and writes version 9", () => {
    const dir = mkdtempSync(join(tmpdir(), "hub-retire-creators-"));
    const text = JSON.stringify(v8([person("a", { listIds: ["creators"] })]));
    writeFileSync(join(dir, "data.json"), text);
    new DataFile(dir).load();
    expect(readFileSync(join(dir, "data.before-v9.json"), "utf8")).toBe(text);
    const saved = JSON.parse(readFileSync(join(dir, "data.json"), "utf8"));
    expect([saved.version, saved.people[0].listIds, saved.lists.map((l: { id: string }) => l.id)]).toEqual([9, ["spokpay"], ["spokpay", "neobux", "personal"]]);
    new DataFile(dir).load();
    expect(readFileSync(join(dir, "data.before-v9.json"), "utf8")).toBe(text);
    expect(existsSync(join(dir, "data.before-v10.json"))).toBe(false);
  });
});

describe("retireCreatorUses", () => {
  const persons = (id: string) => ({ type: "persons" as const, id });
  function reg(): Registry {
    const r = new Registry(null);
    for (const [id, kind] of [["cg1", "gmail"], ["cg2", "gmail"], ["cw", "whatsapp"], ["ct", "tiktok"], ["sd", "discord"]] as const) r.addRuntime(localRuntime(kind, id));
    const acc = (id: string) => r.accountOf(id)!.id;
    // as on the user's PC: Creators' logins shared with Neobux, the Stores Discord with Creators too
    r.addUse(persons("creators"), acc("cg1"));
    r.addUse(persons("neobux"), acc("cg1"));
    r.addUse(persons("creators"), acc("cw"));
    r.addUse(persons("stores"), acc("cw"));
    r.addUse(persons("stores"), acc("sd"));
    r.addUse(persons("creators"), acc("sd"));
    // only in Creators
    r.addUse(persons("creators"), acc("cg2"));
    r.addUse(persons("creators"), acc("ct"));
    return r;
  }

  it("takes Creators' uses away; a login only there serves Neobux (its default when Neobux has none of that kind)", () => {
    const r = reg();
    expect(metasOf(r).find((m) => m.id === "ct")).toEqual({ id: "ct", kind: "tiktok", section: "neobux" });
    expect(retireCreatorUses(r).sort()).toEqual(["cg1", "cg2", "ct", "cw", "sd"]);
    expect(r.data.uses.some((u) => u.place.id === "creators")).toBe(false);
    expect(metasOf(r)).toEqual([
      { id: "cg1", kind: "gmail", section: "neobux" },
      { id: "cw", kind: "whatsapp", section: "stores" },
      { id: "sd", kind: "discord", section: "stores" },
      { id: "cg2", kind: "gmail", section: "neobux" },
      { id: "ct", kind: "tiktok", section: "neobux" },
    ]);
    const def = (id: string) => r.data.uses.find((u) => u.runtime === id && u.place.id === "neobux")!.default;
    expect([def("cg1"), def("cg2"), def("ct")]).toEqual([true, false, true]);
    // nothing left: a second start changes nothing
    const rev = r.rev;
    expect(retireCreatorUses(r)).toEqual([]);
    expect(r.rev).toBe(rev);
  });
});
