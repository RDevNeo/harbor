import { describe, expect, test } from "bun:test";
import { defaultSettings, normalizeSettings } from "../../persons/src/spokenvios-core.ts";
import type { EnviosView } from "../../persons/src/spokenvios.ts";
import { fit, known, PRIMS, PRIMS_V1 } from "../src/logic/phoneui.ts";
import { enviosBlocks, enviosChange, enviosPhoneDo, enviosPhoneSections, enviosTab, keyLine, pickStore, storesFromChecks, storesText, type EnviosHost } from "../src/logic/settings-spokenvios.ts";

const KEY = `dk_live_${"cd34".repeat(16)}`;

function fakeHost(connected = true): EnviosHost & { v: EnviosView; keys: string[] } {
  const h = {
    keys: [] as string[],
    v: {
      status: { connected, keyHint: connected ? "dk_live_…cd34" : "", savedAt: 1, checkedAt: 1_000, error: "", waiting: 3, late: 1, base: "x" },
      settings: defaultSettings(),
      stores: [
        { id: "a", name: "Alpha", waiting: 2 },
        { id: "b", name: "Beta", waiting: 1 },
        { id: "c", name: "Gamma", waiting: 0 },
      ],
    } as EnviosView,
    view: () => h.v,
    setKey: async (raw: string) => {
      if (raw !== KEY) throw new Error("The SpokEnvios key is invalid, revoked or replaced (one live key per company).");
      h.keys.push(raw);
      h.v = { ...h.v, status: { ...h.v.status, connected: true, keyHint: "dk_live_…cd34" } };
    },
    clearKey: () => {
      h.v = { ...h.v, status: { ...h.v.status, connected: false, keyHint: "" } };
    },
    setSettings: (patch: unknown) => {
      h.v = { ...h.v, settings: normalizeSettings(patch, h.v.settings) };
    },
    tick: async () => {},
  };
  return h;
}

describe("store pickers", () => {
  const known = ["a", "b", "c"];
  test("every store, one off, back to every store", () => {
    expect(pickStore(null, known, "b", true)).toBeNull();
    const one = pickStore(null, known, "b", false);
    expect(one).toEqual(["a", "c"]);
    expect(pickStore(one, known, "b", true)).toBeNull();
    expect(pickStore(["a"], known, "c", true)).toEqual(["a", "c"]);
    expect(pickStore(["a"], known, "a", false)).toEqual([]);
  });
  test("the phone's checklist", () => {
    expect(storesFromChecks({ all: true, "s:a": false }, known)).toBeNull();
    expect(storesFromChecks({ all: false, "s:a": true, "s:c": true }, known)).toEqual(["a", "c"]);
    expect(storesFromChecks({ all: false, "s:a": true, "s:b": true, "s:c": true }, known)).toBeNull();
    expect(storesFromChecks({ all: false }, known)).toEqual([]);
  });
  test("words", () => {
    const v = fakeHost().v;
    expect(storesText(null, v)).toBe("All stores");
    expect(storesText([], v)).toBe("No store");
    expect(storesText(["b"], v)).toBe("Beta");
    expect(storesText(["a", "c"], v)).toBe("2 stores: Alpha, Gamma");
    expect(keyLine(v, 61_000)).toBe("dk_live_…cd34 · checked 1 min ago · 3 awaiting delivery, 1 late");
  });
});

describe("the PC's tab", () => {
  test("no key: a form; a wrong one is refused before any call", async () => {
    const h = fakeHost(false);
    let drawn = 0;
    const tab = enviosTab(h, () => drawn++, () => 2_000);
    expect(tab.blocks().some((b) => b.kind === "form" && b.key === "envios_key" && b.fields[0]?.password === true)).toBe(true);
    expect(tab.submitted("envios_key", ["dk_live_short"])).toMatch(/not a SpokEnvios key/);
    expect(h.keys).toEqual([]);
    expect(tab.submitted("envios_key", [KEY])).toBe("");
    await new Promise((r) => setTimeout(r, 0));
    expect(h.keys).toEqual([KEY]);
    expect(drawn).toBe(1);
    expect(JSON.stringify(tab.blocks())).not.toContain(KEY);
  });
  test("toggles and choices change the settings", () => {
    const h = fakeHost();
    const tab = enviosTab(h, () => {});
    tab.toggled("late_on", false);
    expect(h.v.settings.late.on).toBe(false);
    tab.pressed("late_min:90");
    expect(h.v.settings.late.minutes).toBe(90);
    tab.pressed("late_remind:0");
    expect(h.v.settings.late.remindMinutes).toBe(0);
    tab.toggled("msg_store:b", false);
    expect(h.v.settings.messages.stores).toEqual(["a", "c"]);
    tab.toggled("msg_all", true);
    expect(h.v.settings.messages.stores).toBeNull();
    tab.toggled("late_all", false);
    expect(h.v.settings.late.stores).toEqual(["a", "b", "c"]);
    expect(enviosChange(h.v, "nope", true)).toBeNull();
    const rows = enviosBlocks(h, { busy: false, error: "", now: 0 }).flatMap((b) => b.rows);
    const cols = rows.flatMap((r) => r.cols);
    expect(cols.find((c) => c.key === "msg_store:b")?.on).toBe(true);
    expect(rows.find((r) => r.key === "late_on")?.on).toBe(false);
    // late is off: its column is dimmed, messages' isn't
    expect(cols.find((c) => c.key === "late_store:a")?.enabled).toBe(false);
    expect(cols.find((c) => c.key === "msg_store:a")?.enabled).toBe(true);
    tab.pressed("envios_remove");
    expect(h.v.status.connected).toBe(false);
  });
  test("one Stores card: a row per store with a toggle per alert, under both sections", () => {
    const h = fakeHost();
    h.setSettings({ late: { stores: ["a"] } });
    const blocks = enviosBlocks(h, { busy: false, error: "", now: 0 });
    const cards = blocks.filter((b) => b.rows.some((r) => r.control === "cols"));
    expect(cards.length).toBe(1);
    const card = cards[0]!;
    const at = blocks.indexOf(card);
    expect(blocks.findIndex((b) => b.rows.some((r) => r.key === "msg_on"))).toBeLessThan(at);
    expect(blocks[at - 1]?.title).toBe("Stores");
    expect(blocks[at + 1]?.text).toBe("These are your own stores on SpokEnvios: only their orders and messages notify you.");
    const [head, all, ...stores] = card.rows;
    expect(head?.control).toBe("cols-head");
    expect(head?.cols.map((c) => c.label)).toEqual(["Late", "Messages"]);
    expect(all?.title).toBe("All my stores");
    expect(all?.cols.map((c) => [c.key, c.on])).toEqual([["late_all", false], ["msg_all", true]]);
    expect(stores.map((r) => [r.title, r.desc, r.cols.map((c) => c.on)])).toEqual([
      ["Alpha", "2 awaiting delivery", [true, true]],
      ["Beta", "1 awaiting delivery", [false, true]],
      ["Gamma", "Nothing awaiting delivery", [false, true]],
    ]);
    // no other store toggles anywhere
    expect(blocks.flatMap((b) => b.rows).filter((r) => r.control === "toggle").map((r) => r.key)).toEqual(["late_on", "msg_on"]);
  });
  test("without Persons it says so", () => {
    const blocks = enviosBlocks({ view: () => null, setKey: async () => {}, clearKey: () => {}, setSettings: () => {}, tick: async () => {} }, { busy: false, error: "", now: 0 });
    expect(blocks.map((b) => b.text).join(" ")).toMatch(/Persons isn't running/);
  });
});

describe("the phone's section", () => {
  test("rows, and a phone without the form gets the PC's way", () => {
    const h = fakeHost(false);
    const [s, stores] = enviosPhoneSections(h, 0);
    expect(s?.rows.map((r) => r.id)).toEqual(["envios_key", "envios_late_on", "envios_late_min", "envios_late_remind", "envios_msg_on"]);
    expect(stores?.rows.map((r) => r.id)).toEqual(["envios_all", "envios_store:a", "envios_store:b", "envios_store:c", "envios_stores_note"]);
    expect(stores?.rows.at(-1)?.title).toBe("These are your own stores on SpokEnvios: only their orders and messages notify you.");
    const key = s?.rows[0];
    expect(key?.tap?.kind).toBe("form");
    const old = fit({ v: 1, sections: [s!, stores!] }, known([...PRIMS_V1]));
    expect(old.sections[0]?.rows[0]?.id).toBe("envios_key_pc");
    expect(old.sections[1]?.rows.length).toBe(5);
    const now = fit({ v: 1, sections: [s!] }, known([...PRIMS]));
    expect(now.sections[0]?.rows[0]?.id).toBe("envios_key");
    expect(enviosPhoneSections({ ...h, view: () => null })).toEqual([]);
  });
  test("a store's row: its line and a checklist of the alerts that are on", () => {
    const h = fakeHost();
    h.setSettings({ messages: { stores: ["b"] } });
    const row = (id: string) => enviosPhoneSections(h, 0)[1]?.rows.find((r) => r.id === id);
    expect(row("envios_store:a")?.sub).toBe("2 awaiting delivery · Late only");
    expect(row("envios_store:b")?.sub).toBe("1 awaiting delivery · Late and messages");
    expect(row("envios_all")?.sub).toBe("Late only");
    const tap = row("envios_store:a")?.tap;
    expect(tap?.kind === "multi" ? tap.items.map((i) => [i.key, i.on]) : null).toEqual([["late", true], ["messages", false]]);
    h.setSettings({ late: { on: false } });
    const off = row("envios_store:a");
    expect(off?.sub).toBe("2 awaiting delivery · No alerts (late is off)");
    expect(off?.tap?.kind === "multi" ? off.tap.items.map((i) => i.key) : null).toEqual(["messages"]);
    h.setSettings({ messages: { on: false } });
    expect(row("envios_store:a")?.tap).toBeNull();
  });
  test("acts", async () => {
    const h = fakeHost(false);
    expect(await enviosPhoneDo(h, "envios_key", { value: "nope" })).toMatch(/not a SpokEnvios key/);
    expect(await enviosPhoneDo(h, "envios_key", { value: `dk_live_${"0".repeat(64)}` })).toMatch(/invalid, revoked/);
    expect(await enviosPhoneDo(h, "envios_key", { value: ` ${KEY} ` })).toBe("SpokEnvios key saved");
    expect(await enviosPhoneDo(h, "envios_late_min", { value: "60" })).toBe("");
    expect(h.v.settings.late.minutes).toBe(60);
    expect(await enviosPhoneDo(h, "envios_late_remind", { value: "240" })).toBe("");
    expect(h.v.settings.late.remindMinutes).toBe(240);
    // a store's checklist: each column on its own; an untouched one stays as it was
    expect(await enviosPhoneDo(h, "envios_store:b", { values: { late: false, messages: true } })).toBe("");
    expect(h.v.settings.late.stores).toEqual(["a", "c"]);
    expect(h.v.settings.messages.stores).toBeNull();
    expect(await enviosPhoneDo(h, "envios_store:b", { values: { late: true } })).toBe("");
    expect(h.v.settings.late.stores).toBeNull();
    // every partner store: only a column that changed
    await enviosPhoneDo(h, "envios_store:a", { values: { messages: false } });
    expect(await enviosPhoneDo(h, "envios_all", { values: { late: false, messages: false } })).toBe("");
    expect(h.v.settings.late.stores).toEqual(["a", "b", "c"]);
    expect(h.v.settings.messages.stores).toEqual(["b", "c"]);
    expect(await enviosPhoneDo(h, "envios_all", { values: { late: true, messages: true } })).toBe("");
    expect(h.v.settings.late.stores).toBeNull();
    expect(h.v.settings.messages.stores).toBeNull();
    expect(await enviosPhoneDo(h, "envios_store:a", {})).toBeNull();
    // the lists an older Hub drew still work
    expect(await enviosPhoneDo(h, "envios_late_stores", { values: { all: false, "s:a": true } })).toBe("");
    expect(h.v.settings.late.stores).toEqual(["a"]);
    expect(await enviosPhoneDo(h, "envios_msg_on", { value: false })).toBe("");
    expect(h.v.settings.messages.on).toBe(false);
    expect(await enviosPhoneDo(h, "envios_late_stores", {})).toBeNull();
    expect(await enviosPhoneDo(h, "envios_nope", {})).toBeNull();
    expect(await enviosPhoneDo(h, "envios_key_remove", {})).toBe("SpokEnvios key removed");
    expect(h.v.status.connected).toBe(false);
  });
});
