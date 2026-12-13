import { describe, expect, test } from "bun:test";
import { defaultSettings, normalizeSettings } from "../../persons/src/spokenvios-core.ts";
import type { EnviosView } from "../../persons/src/spokenvios.ts";
import { fit, known, PRIMS, PRIMS_V1 } from "../src/logic/phoneui.ts";
import { enviosBlocks, enviosChange, enviosPhoneDo, enviosPhoneSection, enviosTab, keyLine, pickStore, storesFromChecks, storesText, type EnviosHost } from "../src/logic/settings-spokenvios.ts";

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
    expect(rows.find((r) => r.key === "msg_store:b")?.on).toBe(true);
    expect(rows.find((r) => r.key === "late_on")?.on).toBe(false);
    tab.pressed("envios_remove");
    expect(h.v.status.connected).toBe(false);
  });
  test("without Persons it says so", () => {
    const blocks = enviosBlocks({ view: () => null, setKey: async () => {}, clearKey: () => {}, setSettings: () => {}, tick: async () => {} }, { busy: false, error: "", now: 0 });
    expect(blocks.map((b) => b.text).join(" ")).toMatch(/Persons isn't running/);
  });
});

describe("the phone's section", () => {
  test("rows, and a phone without the form gets the PC's way", () => {
    const h = fakeHost(false);
    const s = enviosPhoneSection(h, 0);
    expect(s?.rows.map((r) => r.id)).toEqual(["envios_key", "envios_late_on", "envios_late_min", "envios_late_remind", "envios_late_stores", "envios_msg_on", "envios_msg_stores"]);
    const key = s?.rows[0];
    expect(key?.tap?.kind).toBe("form");
    const old = fit({ v: 1, sections: [s!] }, known([...PRIMS_V1]));
    expect(old.sections[0]?.rows[0]?.id).toBe("envios_key_pc");
    const now = fit({ v: 1, sections: [s!] }, known([...PRIMS]));
    expect(now.sections[0]?.rows[0]?.id).toBe("envios_key");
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
    expect(await enviosPhoneDo(h, "envios_msg_on", { value: false })).toBe("");
    expect(h.v.settings.messages.on).toBe(false);
    expect(await enviosPhoneDo(h, "envios_late_stores", { values: { all: false, "s:a": true } })).toBe("");
    expect(h.v.settings.late.stores).toEqual(["a"]);
    expect(await enviosPhoneDo(h, "envios_msg_stores", { values: { all: true } })).toBe("");
    expect(h.v.settings.messages.stores).toBeNull();
    expect(await enviosPhoneDo(h, "envios_late_stores", {})).toBeNull();
    expect(await enviosPhoneDo(h, "envios_nope", {})).toBeNull();
    expect(await enviosPhoneDo(h, "envios_key_remove", {})).toBe("SpokEnvios key removed");
    expect(h.v.status.connected).toBe(false);
  });
});
