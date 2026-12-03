import { describe, expect, test } from "bun:test";
import { addr, eventSocket, focusEvent, ownership, watch } from "../src/winfocus.ts";

describe("winFocus", () => {
  test("Hyprland's focus events: the window's address, empty for none; other events aren't", () => {
    expect(focusEvent("activewindowv2>>55d1c0a2b3f0")).toBe("55d1c0a2b3f0");
    expect(focusEvent("activewindowv2>>,")).toBe("");
    expect(focusEvent("activewindowv2>>")).toBe("");
    expect(focusEvent("activewindow>>hub,Hub")).toBeNull();
    expect(focusEvent("openwindow>>55d1,1,hub,Hub")).toBeNull();
    expect(focusEvent("garbage")).toBeNull();
  });

  test("hyprctl's addresses and the events' are one form; this process's windows by pid", () => {
    expect(addr("0x55D1C0A2B3F0")).toBe("55d1c0a2b3f0");
    const m = ownership([
      { address: "0x55d1", pid: 42 },
      { address: "0x77aa", pid: 7 },
    ], 42);
    expect(m.get("55d1")).toBe(true);
    expect(m.get("77aa")).toBe(false);
    expect(m.get("99")).toBeUndefined();
  });

  test("off Hyprland: no socket, and the watch never calls", () => {
    expect(eventSocket({})).toBeNull();
    expect(eventSocket({ HYPRLAND_INSTANCE_SIGNATURE: "../x", XDG_RUNTIME_DIR: "/run/user/1" })).toBeNull();
    let called = false;
    watch(() => (called = true), {}).stop();
    expect(called).toBe(false);
  });
});
