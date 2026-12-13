// Settings › SpokEnvios: the delivery key and the alerts' settings (persons/src/spokenvios.ts), as the PC's blocks
// (a BlockTab) and as the phone's Settings section (phoneui.ts: no new APK). Both drive the same object in the hub.
import type { EnviosView } from "../../../persons/src/spokenvios.ts";
import { LATE_CHOICES, REMIND_CHOICES, storeAllowed, waitText, type EnviosSettings } from "../../../persons/src/spokenvios-core.ts";
import { ICONS } from "../icons.ts";
import { btn, buttons, copy, field, form, list, row, rows, status, title, badge, type Block, type BlockTab } from "./settings-blocks.ts";
import { row as prow, type Check, type Row as PRow, type Section, type Tap } from "./phoneui.ts";

/** What the settings need of SpokEnvios (the hub's object; null while Persons isn't up). */
export interface EnviosHost {
  view(): EnviosView | null;
  setKey(raw: string): Promise<unknown>;
  clearKey(): unknown;
  setSettings(patch: unknown): unknown;
  tick(): Promise<void>;
}

type Part = "late" | "messages";

/**
 * A store ticked on or off in a picker (`current`: null is every store). Turning one off out of "every store" keeps the
 * others seen so far (stores seen later then stay off); ticking every known store on goes back to null.
 */
export function pickStore(current: readonly string[] | null, known: readonly string[], id: string, on: boolean): string[] | null {
  if (current === null && on) return null;
  const now = new Set(current ?? known);
  if (on) now.add(id);
  else now.delete(id);
  if (current !== null && on && known.length > 0 && known.every((k) => now.has(k))) return null;
  return [...now];
}

/** The phone's checklist (`all` plus a key per store) as a picker's value. */
export function storesFromChecks(values: Record<string, unknown>, known: readonly string[]): string[] | null {
  if (values.all === true) return null;
  const picked = known.filter((id) => values[`s:${id}`] === true);
  return picked.length === known.length && known.length > 0 ? null : picked;
}

/** "All stores", "None", "Meoow Store", "2 stores: A, B". */
export function storesText(stores: readonly string[] | null, v: EnviosView): string {
  if (stores === null) return "All stores";
  if (stores.length === 0) return "No store";
  const names = stores.map((id) => v.stores.find((s) => s.id === id)?.name ?? id);
  return names.length === 1 ? (names[0] ?? "") : `${names.length} stores: ${names.slice(0, 3).join(", ")}${names.length > 3 ? "…" : ""}`;
}

const ago = (ms: number | null, now: number): string => {
  if (ms === null) return "not yet";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`;
};

const minutesText = (m: number): string => (m % 60 === 0 ? `${m / 60} h` : waitText(m));

/** The key's line: its hint and what the last look found. */
export function keyLine(v: EnviosView, now: number): string {
  const s = v.status;
  if (!s.connected) return "No key yet";
  const found = s.checkedAt === null ? "" : ` · ${s.waiting} awaiting delivery${s.late ? `, ${s.late} late` : ""}`;
  return `${s.keyHint} · checked ${ago(s.checkedAt, now)}${found}`;
}

const ABOUT =
  "Hub reads SpokEnvios' delivery API every minute with your company's key: a paid order of a partner store that waits longer than you pick, and a customer writing in an order's chat, notify this PC and your phones (Settings › Notifications › SpokEnvios). Tapping one opens the order on SpokPay.";

// ---------- the PC ----------

export function enviosBlocks(host: EnviosHost, ui: { busy: boolean; error: string; now: number }): Block[] {
  const v = host.view();
  if (v === null) return [copy("Persons isn't running on this PC, and SpokEnvios' alerts run with it.", 13)];
  const s = v.settings;
  const st = v.status;
  const out: Block[] = [copy(ABOUT, 13), title("Delivery key", 18)];
  if (!st.connected) {
    out.push(form("envios_key", [field("key", "dk_live_…", { password: true, mono: true, min: 8 })], btn("envios_save", ui.busy ? "Checking…" : "Save", { variant: "primary", enabled: !ui.busy })));
    out.push(copy("SpokPay › your delivery company › API: the key starts with dk_live_. Kept only on this PC (only you can read the file) and sent only to SpokPay.", 12, { before: 8 }));
  } else {
    out.push(
      list(
        [
          row("SpokEnvios", {
            icon: ICONS.SEND,
            desc: keyLine(v, ui.now),
            buttons: [btn("envios_check", ui.busy ? "Looking…" : "Look now", { variant: "ghost", enabled: !ui.busy }), btn("envios_remove", "Remove", { variant: "destructive" })],
          }),
        ],
        "",
      ),
    );
  }
  const err = ui.error || st.error;
  if (err) out.push(status(badge("Error", "red"), err, { before: 8 }));

  out.push(title("Late deliveries"));
  out.push(rows([row("Alert when a paid order isn't delivered in time", { key: "late_on", icon: ICONS.ALARM, desc: "Once per order, and once more at the reminder.", control: "toggle", on: s.late.on })]));
  out.push(copy("Late after", 12, { before: 12 }));
  out.push(buttons(LATE_CHOICES.map((m) => btn(`late_min:${m}`, minutesText(m), { on: s.late.minutes === m, variant: s.late.minutes === m ? "primary" : "outline", enabled: s.late.on })), { before: 6 }));
  out.push(copy("Remind once more", 12, { before: 12 }));
  out.push(buttons(REMIND_CHOICES.filter((m) => m === 0 || m > s.late.minutes).map((m) => btn(`late_remind:${m}`, m === 0 ? "No reminder" : `At ${minutesText(m)}`, { on: s.late.remindMinutes === m, variant: s.late.remindMinutes === m ? "primary" : "outline", enabled: s.late.on })), { before: 6 }));

  out.push(title("Customer messages"));
  out.push(rows([row("Alert when a customer writes in an order's chat", { key: "msg_on", icon: ICONS.MESSAGE, desc: "Not SpokPay's own lines, the stores' staff, bots or your own.", control: "toggle", on: s.messages.on })]));

  out.push(title("Stores"));
  out.push(...storeBlocks(v));
  return out;
}

/** A store's short line: its orders awaiting delivery at the last look. */
export const storeSub = (waiting: number): string => (waiting ? `${waiting} awaiting delivery` : "Nothing awaiting delivery");

export const STORES_NOTE = "Only stores that partner with SpokEnvios appear here.";

/** One card for both alerts: a column each (Late, Messages), a row per store, and "Every partner store" first. */
function storeBlocks(v: EnviosView): Block[] {
  const s = v.settings;
  const late = s.late.stores;
  const msg = s.messages.stores;
  const col = (key: string, label: string, on: boolean, enabled: boolean, tip: string) => btn(key, label, { on, enabled, tip });
  const head = row("Store", { control: "cols-head", cols: [col("", "Late", false, s.late.on, ""), col("", "Messages", false, s.messages.on, "")] });
  const all = row("Every partner store", {
    key: "envios_all",
    desc: late === null && msg === null ? "Stores seen later are included too." : "Stores seen later are included where it's on.",
    control: "cols",
    cols: [col("late_all", "Late", late === null, s.late.on, "Late deliveries"), col("msg_all", "Messages", msg === null, s.messages.on, "Customer messages")],
  });
  const each = v.stores.map((x) =>
    row(x.name, {
      key: `envios_store:${x.id}`,
      desc: storeSub(x.waiting),
      control: "cols",
      cols: [col(`late_store:${x.id}`, "Late", storeAllowed(late, x.id), s.late.on, "Late deliveries"), col(`msg_store:${x.id}`, "Messages", storeAllowed(msg, x.id), s.messages.on, "Customer messages")],
    }),
  );
  return [
    rows([head, all, ...each], { before: 6 }),
    copy(v.stores.length === 0 ? `${STORES_NOTE} They show once one of their orders or messages has been seen.` : STORES_NOTE, 12, { before: 6 }),
  ];
}

/** The settings change a toggle or a choice makes; null for a key that isn't one. */
export function enviosChange(v: EnviosView, key: string, on: boolean | null): Partial<Record<Part, Partial<EnviosSettings[Part]>>> | null {
  const s = v.settings;
  const known = v.stores.map((x) => x.id);
  const [verb = "", arg = ""] = key.split(/:(.*)/s);
  if (verb === "late_on" && on !== null) return { late: { on } };
  if (verb === "msg_on" && on !== null) return { messages: { on } };
  if (verb === "late_min") return { late: { minutes: Number(arg) } };
  if (verb === "late_remind") return { late: { remindMinutes: Number(arg) } };
  if ((verb === "late_all" || verb === "msg_all") && on !== null) {
    const part: Part = verb === "late_all" ? "late" : "messages";
    return { [part]: { stores: on ? null : known } };
  }
  if ((verb === "late_store" || verb === "msg_store") && on !== null) {
    const part: Part = verb === "late_store" ? "late" : "messages";
    return { [part]: { stores: pickStore(s[part].stores, known, arg, on) } };
  }
  return null;
}

/** The tab: `refresh` draws it again (an answer came back). */
export function enviosTab(host: EnviosHost, refresh: () => void, now: () => number = Date.now): BlockTab {
  const ui = { busy: false, error: "", now: 0 };
  const run = (p: Promise<unknown>): void => {
    ui.busy = true;
    ui.error = "";
    p.then(
      () => {},
      (e: unknown) => {
        ui.error = e instanceof Error ? e.message : String(e);
      },
    ).finally(() => {
      ui.busy = false;
      refresh();
    });
  };
  const apply = (key: string, on: boolean | null): void => {
    const v = host.view();
    const change = v && enviosChange(v, key, on);
    if (change) host.setSettings(change);
  };
  return {
    blocks: () => enviosBlocks(host, { ...ui, now: now() }),
    pressed(key) {
      if (key === "envios_check") run(host.tick());
      else if (key === "envios_remove") {
        ui.error = "";
        host.clearKey();
      } else apply(key, null);
    },
    toggled(key, on) {
      apply(key, on);
    },
    edited: () => {},
    submitted(key, values) {
      if (key !== "envios_key" || ui.busy) return "";
      const raw = (values[0] ?? "").trim();
      if (!/^dk_live_[0-9a-f]{64}$/.test(raw)) return "That is not a SpokEnvios key (dk_live_ and 64 characters)";
      run(host.setKey(raw));
      return "";
    },
  };
}

// ---------- the phone ----------

/** Settings › SpokEnvios on the phone (the owner's): the same settings as rows, and the Stores card as its own section. */
export function enviosPhoneSections(host: EnviosHost, now: number = Date.now()): Section[] {
  const v = host.view();
  if (v === null) return [];
  const s = v.settings;
  const st = v.status;
  // an older phone (no `form`): the key's line alone, added or removed on the PC
  const desk: PRow = prow({ id: "envios_key_pc", glyph: ICONS.LOCK, title: "Delivery key", sub: st.connected ? keyLine(v, now) : "Add it in Hub on the PC: Settings › SpokEnvios", lines: 2 });
  const key: PRow = st.connected
    ? prow({ id: "envios_key", glyph: ICONS.LOCK, title: "Delivery key", sub: keyLine(v, now), lines: 2, tone: st.error ? "red" : "", chevron: true, tap: { kind: "do", act: "envios_key_remove", confirm: { title: "Remove the SpokEnvios key?", text: "Alerts stop until a key is added again.", ok: "Remove" } }, alt: desk })
    : prow({ id: "envios_key", glyph: ICONS.LOCK, title: "Delivery key", sub: "Tap to paste your company's dk_live_ key", chevron: true, tap: { kind: "form", act: "envios_key", title: "SpokEnvios key", text: "", hint: "dk_live_…", ok: "Save", secret: true }, alt: desk });
  const rowsOut: PRow[] = [key];
  if (st.error) rowsOut.push(prow({ id: "envios_error", glyph: ICONS.ALERT, title: "Can't read SpokEnvios", sub: st.error, lines: 3, tone: "red" }));
  rowsOut.push(
    prow({ id: "envios_late_on", glyph: ICONS.ALARM, title: "Late deliveries", sub: s.late.on ? `On · after ${minutesText(s.late.minutes)}${s.late.remindMinutes ? `, again at ${minutesText(s.late.remindMinutes)}` : ""}` : "Off", tap: { kind: "do", act: "envios_late_on", value: !s.late.on } }),
    prow({
      id: "envios_late_min",
      glyph: ICONS.CLOCK,
      title: "Late after",
      sub: minutesText(s.late.minutes),
      chevron: true,
      tap: { kind: "pick", act: "envios_late_min", title: "Late after", options: LATE_CHOICES.map((m) => ({ id: String(m), label: minutesText(m) })), selected: String(s.late.minutes) },
    }),
    prow({
      id: "envios_late_remind",
      glyph: ICONS.BELL,
      title: "Remind again",
      sub: s.late.remindMinutes ? `At ${minutesText(s.late.remindMinutes)}` : "No reminder",
      chevron: true,
      tap: { kind: "pick", act: "envios_late_remind", title: "Remind again", note: "One more alert for an order still waiting then.", options: REMIND_CHOICES.filter((m) => m === 0 || m > s.late.minutes).map((m) => ({ id: String(m), label: m === 0 ? "No reminder" : `At ${minutesText(m)}` })), selected: String(s.late.remindMinutes) },
    }),
    prow({ id: "envios_msg_on", glyph: ICONS.MESSAGE, title: "Customer messages", sub: s.messages.on ? "On" : "Off", tap: { kind: "do", act: "envios_msg_on", value: !s.messages.on } }),
  );
  return [{ id: "spokenvios", title: "SpokEnvios", rows: rowsOut }, enviosPhoneStores(v)];
}

/** Which alerts a store row (or "Every partner store") has on, in words: "Late and messages", "Messages only (late is off)". */
function alertsText(late: boolean, msg: boolean, lateOn: boolean, msgOn: boolean): string {
  const l = late && lateOn;
  const m = msg && msgOn;
  const words = l && m ? "Late and messages" : l ? "Late only" : m ? "Messages only" : "No alerts";
  const off = !lateOn && !msgOn ? " (both are off)" : !lateOn ? " (late is off)" : !msgOn ? " (messages are off)" : "";
  return words + off;
}

/**
 * The PC's Stores card on the phone: the phone has no row with two switches, so each store (and "Every partner store")
 * is a row whose tap opens a two-item checklist, Late and Messages, holding only the alerts that are on.
 */
function enviosPhoneStores(v: EnviosView): Section {
  const s = v.settings;
  const checks = (late: boolean, msg: boolean): Check[] => [
    ...(s.late.on ? [{ key: "late", label: "Late deliveries", on: late }] : []),
    ...(s.messages.on ? [{ key: "messages", label: "Customer messages", on: msg }] : []),
  ];
  // both alerts off: nothing to pick (the row says so)
  const tap = (act: string, title: string, late: boolean, msg: boolean): Tap | null => (s.late.on || s.messages.on ? { kind: "multi", act, title, items: checks(late, msg) } : null);
  const all = (() => {
    const late = s.late.stores === null;
    const msg = s.messages.stores === null;
    return prow({ id: "envios_all", title: "Every partner store", sub: `${alertsText(late, msg, s.late.on, s.messages.on)} · stores seen later are included`, lines: 2, chevron: s.late.on || s.messages.on, tap: tap("envios_all", "Every partner store", late, msg) });
  })();
  const each = v.stores.map((x) => {
    const late = storeAllowed(s.late.stores, x.id);
    const msg = storeAllowed(s.messages.stores, x.id);
    return prow({ id: `envios_store:${x.id}`, title: x.name, sub: `${storeSub(x.waiting)} · ${alertsText(late, msg, s.late.on, s.messages.on)}`, lines: 2, chevron: s.late.on || s.messages.on, tap: tap(`envios_store:${x.id}`, x.name, late, msg) });
  });
  const note = prow({ id: "envios_stores_note", title: STORES_NOTE, tone: "muted", lines: 2, ...(v.stores.length === 0 ? { sub: "They show once one of their orders or messages has been seen.", lines: 2 } : {}) });
  return { id: "spokenvios_stores", title: "SpokEnvios stores", rows: [all, ...each, note] };
}

/** One of the section's acts: what to toast ("" none), or null when it isn't one of its. */
export async function enviosPhoneDo(host: EnviosHost, act: string, b: { value?: unknown; values?: unknown }): Promise<string | null> {
  const v = host.view();
  if (v === null || !act.startsWith("envios_")) return null;
  const known = v.stores.map((x) => x.id);
  const values = typeof b.values === "object" && b.values !== null && !Array.isArray(b.values) ? (b.values as Record<string, unknown>) : null;
  switch (act) {
    case "envios_key": {
      const raw = typeof b.value === "string" ? b.value.trim() : "";
      if (!/^dk_live_[0-9a-f]{64}$/.test(raw)) return "That is not a SpokEnvios key (dk_live_ and 64 characters)";
      try {
        await host.setKey(raw);
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
      return "SpokEnvios key saved";
    }
    case "envios_key_remove":
      host.clearKey();
      return "SpokEnvios key removed";
    case "envios_late_on":
      host.setSettings({ late: { on: b.value === true } });
      return "";
    case "envios_msg_on":
      host.setSettings({ messages: { on: b.value === true } });
      return "";
    case "envios_late_min":
      host.setSettings({ late: { minutes: Number(b.value) } });
      return "";
    case "envios_late_remind":
      host.setSettings({ late: { remindMinutes: Number(b.value) } });
      return "";
    case "envios_all": {
      // only the columns the checklist held, and only when they changed: OK on an untouched list keeps a store pick
      if (!values) return null;
      const patch: Partial<Record<Part, { stores: string[] | null }>> = {};
      for (const part of ["late", "messages"] as const) {
        const on = values[part];
        if (typeof on === "boolean" && on !== (v.settings[part].stores === null)) patch[part] = { stores: on ? null : known };
      }
      if (Object.keys(patch).length) host.setSettings(patch);
      return "";
    }
    // the lists before the Stores card (a screen the phone drew from an older Hub)
    case "envios_late_stores":
    case "envios_msg_stores":
      if (!values) return null;
      host.setSettings({ [act === "envios_late_stores" ? "late" : "messages"]: { stores: storesFromChecks(values, known) } });
      return "";
  }
  if (act.startsWith("envios_store:")) {
    if (!values) return null;
    const id = act.slice("envios_store:".length);
    const patch: Partial<Record<Part, { stores: string[] | null }>> = {};
    for (const part of ["late", "messages"] as const) {
      const on = values[part];
      const cur = v.settings[part].stores;
      if (typeof on === "boolean" && on !== storeAllowed(cur, id)) patch[part] = { stores: pickStore(cur, known, id, on) };
    }
    if (Object.keys(patch).length) host.setSettings(patch);
    return "";
  }
  return null;
}
