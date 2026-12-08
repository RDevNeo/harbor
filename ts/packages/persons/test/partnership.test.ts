// A person's partnership (the panel's PARTNERSHIP): money and percent typed and shown the Brazilian way, the deal
// checked as it's kept, and saved over the API into data.json so it is there after a restart. Nothing goes to any
// platform: no connection is set up.
import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeData } from "../src/model/data.ts";
import { formatAmount, formatBRL, formatPercentNumber, normPartnership, parseMoney, parsePercent, partnershipForm, partnershipLines, partnershipOfForm } from "../src/partnership.ts";
import { PersonsRoutes } from "../src/routes.ts";
import { PersonsService } from "../src/service.ts";

describe("money and percent", () => {
  it("reads reais typed the Brazilian way, to the cent", () => {
    expect(parseMoney("500")).toBe(500);
    expect(parseMoney("500,00")).toBe(500);
    expect(parseMoney("1.500,50")).toBe(1500.5);
    expect(parseMoney("1500,5")).toBe(1500.5);
    expect(parseMoney("1.500")).toBe(1500);
    expect(parseMoney("1.234.567,89")).toBe(1234567.89);
    expect(parseMoney(" R$ 200,00 ")).toBe(200);
    expect(parseMoney("R$200")).toBe(200);
    expect(parseMoney("0,5")).toBe(0.5);
    // a dot with one or two digits and no comma is a decimal point
    expect(parseMoney("500.50")).toBe(500.5);
  });

  it("refuses what isn't an amount over zero", () => {
    for (const bad of ["", " ", "0", "0,00", "-5", "abc", "5,", "5,123", "1.50.0", "1,500.50", "12.34.5", "1 500", "R$", "500 reais", "1e3", "9999999999"]) expect(parseMoney(bad)).toBeNull();
  });

  it("reads a commission from over 0 to 100", () => {
    expect(parsePercent("12")).toBe(12);
    expect(parsePercent("12,5")).toBe(12.5);
    expect(parsePercent("12.5")).toBe(12.5);
    expect(parsePercent("12%")).toBe(12);
    expect(parsePercent(" 7 % ")).toBe(7);
    expect(parsePercent("100")).toBe(100);
    for (const bad of ["", "0", "0,00", "100,01", "101", "-3", "abc", "12,345"]) expect(parsePercent(bad)).toBeNull();
  });

  it("shows reais with dots between thousands and a comma before the cents", () => {
    expect(formatBRL(500)).toBe("R$ 500,00");
    expect(formatBRL(1240)).toBe("R$ 1.240,00");
    expect(formatBRL(1500.5)).toBe("R$ 1.500,50");
    expect(formatBRL(1234567.891)).toBe("R$ 1.234.567,89");
    expect(formatBRL(0.5)).toBe("R$ 0,50");
    expect(formatAmount(999.999)).toBe("1.000,00");
    expect(formatPercentNumber(12)).toBe("12");
    expect(formatPercentNumber(12.5)).toBe("12,5");
  });
});

describe("the deal", () => {
  it("is one of three kinds, checked; anything else is no deal", () => {
    expect(normPartnership({ kind: "commission", percent: 12 })).toEqual({ kind: "commission", percent: 12 });
    expect(normPartnership({ kind: "fixed", amount: 500.004, every: "week" })).toEqual({ kind: "fixed", amount: 500, every: "week" });
    expect(normPartnership({ kind: "video", amount: 200, extra: 1 })).toEqual({ kind: "video", amount: 200 });
    for (const bad of [null, undefined, "x", [], {}, { kind: "commission", percent: 0 }, { kind: "commission", percent: 101 }, { kind: "commission", percent: "12" }, { kind: "fixed", amount: 500 }, { kind: "fixed", amount: 500, every: "day" }, { kind: "fixed", amount: -1, every: "month" }, { kind: "video", amount: Number.NaN }, { kind: "bonus", amount: 5 }]) {
      expect(normPartnership(bad)).toBeUndefined();
    }
  });

  it("reads in the panel as its amount and its kind", () => {
    expect(partnershipLines({ kind: "commission", percent: 12 })).toEqual({ title: "12%", sub: "Commission" });
    expect(partnershipLines({ kind: "fixed", amount: 500, every: "week" })).toEqual({ title: "R$ 500,00 / week", sub: "Fixed · weekly" });
    expect(partnershipLines({ kind: "fixed", amount: 1500.5, every: "month" })).toEqual({ title: "R$ 1.500,50 / month", sub: "Fixed · monthly" });
    expect(partnershipLines({ kind: "video", amount: 200, }).title).toBe("R$ 200,00 / video");
    expect(partnershipLines({ kind: "video", amount: 200 }).sub).toBe("Per video");
  });

  it("goes into the editor's fields and back; Save only while the picked type's number is valid", () => {
    expect(partnershipForm(undefined)).toEqual({ kind: "commission", percent: "", fixed: "", every: "month", video: "" });
    expect(partnershipForm({ kind: "fixed", amount: 1500.5, every: "week" })).toMatchObject({ kind: "fixed", fixed: "1.500,50", every: "week" });
    for (const p of [{ kind: "commission", percent: 12.5 }, { kind: "fixed", amount: 1500.5, every: "week" }, { kind: "video", amount: 200 }] as const) {
      expect(partnershipOfForm(partnershipForm(p))).toEqual(p);
    }
    const f = partnershipForm(undefined);
    expect(partnershipOfForm(f)).toBeNull();
    // another type picked: its own number counts, the others' are kept but ignored
    expect(partnershipOfForm({ ...f, percent: "12", kind: "video" })).toBeNull();
    expect(partnershipOfForm({ ...f, percent: "12", video: "1.500,50", kind: "video" })).toEqual({ kind: "video", amount: 1500.5 });
    expect(partnershipOfForm({ ...f, kind: "fixed", fixed: "500", every: "week" })).toEqual({ kind: "fixed", amount: 500, every: "week" });
    expect(partnershipOfForm({ ...f, kind: "commission", percent: "120" })).toBeNull();
  });

  it("is kept by data.json's normalization; a broken one is dropped", () => {
    const base = { id: "p1", name: "Chico", discordId: "", storeIds: [], listIds: [], createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" };
    const d = normalizeData({ version: 9, updatedAt: base.updatedAt, stores: [], lists: [], people: [{ ...base, partnership: { kind: "fixed", amount: 500, every: "week" } }, { ...base, id: "p2", partnership: { kind: "fixed", amount: 500 } }] });
    expect(d.people.find((p) => p.id === "p1")!.partnership).toEqual({ kind: "fixed", amount: 500, every: "week" });
    expect("partnership" in d.people.find((p) => p.id === "p2")!).toBe(false);
  });
});

describe("over the API", () => {
  const T0 = "2026-12-01T10:00:00.000Z";
  const dirs: string[] = [];
  const services: PersonsService[] = [];
  afterEach(async () => {
    for (const s of services.splice(0)) await s.stop();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  async function open(dir: string) {
    const s = new PersonsService({ dir, factories: {} });
    services.push(s);
    await s.start();
    const r = new PersonsRoutes(s);
    const call = async (method: string, path: string, body: unknown = null) => (await r.route({ method, path: ["v1", "persons", ...path.split("/")], query: [], body }))!;
    return { s, call };
  }

  it("PATCH sets, changes and removes it; it is in data.json and there after a restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hub-partnership-"));
    dirs.push(dir);
    writeFileSync(join(dir, "data.json"), JSON.stringify({ version: 9, updatedAt: T0, readSince: T0, stores: [], lists: [], people: [{ id: "pc", name: "Chico_PL", discordId: "", storeIds: [], listIds: ["personal"], createdAt: T0, updatedAt: T0 }] }));
    writeFileSync(join(dir, "connections.json"), JSON.stringify({ version: 1, connections: [] }));
    const a = await open(dir);

    const set = await a.call("PATCH", "person/pc", { partnership: { kind: "commission", percent: 12 } });
    expect(set.status).toBe(200);
    expect((set.body as { person: { partnership: unknown } }).person.partnership).toEqual({ kind: "commission", percent: 12 });
    const got = (await a.call("GET", "person/pc")).body as { person: { partnership?: unknown } };
    expect(got.person.partnership).toEqual({ kind: "commission", percent: 12 });

    // a bad one changes nothing, not even the other fields sent with it
    const bad = await a.call("PATCH", "person/pc", { partnership: { kind: "fixed", amount: 0, every: "week" }, notes: "x" });
    expect(bad.status).toBe(400);
    expect(a.s.person("pc")!.partnership).toEqual({ kind: "commission", percent: 12 });
    expect(a.s.person("pc")!.notes).toBeUndefined();

    // another kind replaces it; other edits leave it alone
    await a.call("PATCH", "person/pc", { partnership: { kind: "fixed", amount: 500, every: "week" } });
    await a.call("PATCH", "person/pc", { notes: "pays on Fridays" });
    expect(a.s.person("pc")!.partnership).toEqual({ kind: "fixed", amount: 500, every: "week" });
    await a.s.stop();
    services.splice(0);
    const saved = JSON.parse(readFileSync(join(dir, "data.json"), "utf8")) as { people: { id: string; partnership?: unknown }[] };
    expect(saved.people.find((p) => p.id === "pc")!.partnership).toEqual({ kind: "fixed", amount: 500, every: "week" });

    // after a restart it's there; null removes it, also from the file
    const b = await open(dir);
    expect(b.s.person("pc")!.partnership).toEqual({ kind: "fixed", amount: 500, every: "week" });
    expect((await b.call("PATCH", "person/pc", { partnership: null })).status).toBe(200);
    expect(b.s.person("pc")!.partnership).toBeUndefined();
    await b.s.stop();
    services.splice(0);
    const after = JSON.parse(readFileSync(join(dir, "data.json"), "utf8")) as { people: { id: string; partnership?: unknown }[] };
    expect("partnership" in after.people.find((p) => p.id === "pc")!).toBe(false);
  });
});
