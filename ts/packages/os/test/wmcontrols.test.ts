import { describe, expect, test } from "bun:test";
import { controlsEnd, ownWindow, parseState, slintPx, statePath, watch } from "../src/wmcontrols.ts";

// as ~/.config/hypr/macos-bars.lua writes it
const FILE = JSON.stringify({
  version: 1,
  active: true,
  mode: "overlay",
  padding: 13,
  center: 19,
  size: 12,
  spacing: 8,
  count: 3,
  apps: [
    { class: "com.mitchellh.ghostty", prefix: false, mode: "overlay", offset: [13, 22] },
    { class: "org.omarchy.", prefix: true, mode: "inset" },
    { class: "helium", prefix: false, mode: "inset" },
    { class: "hub", prefix: false, mode: "overlay", offset: [20, 25] },
  ],
});

describe("wmControls", () => {
  test("where the dots end, per app", () => {
    const s = parseState(FILE);
    expect(s).not.toBeNull();
    expect(controlsEnd(s, "hub", 0)).toBe(20 + 3 * 12 + 2 * 8); // its own offset
    expect(controlsEnd(s, "zed", 0)).toBe(13 + 52); // the default look
    expect(controlsEnd(s, "helium", 0)).toBe(0); // a strip above it: nothing over the window
    expect(controlsEnd(s, "org.omarchy.btop", 0)).toBe(0); // prefix entry
  });

  test("none in real full screen, kept when maximized", () => {
    const s = parseState(FILE);
    expect(controlsEnd(s, "hub", 2)).toBe(0);
    expect(controlsEnd(s, "hub", 1)).toBe(72);
  });

  test("none when the session's plugin doesn't draw them, or the file is something else", () => {
    expect(controlsEnd(parseState(FILE.replace('"active":true', '"active":false')), "hub", 0)).toBe(0);
    expect(controlsEnd(parseState(FILE.replace('"mode":"overlay","padding"', '"mode":"bar","padding"')), "zed", 0)).toBe(0);
    expect(parseState("{")).toBeNull();
    expect(parseState(JSON.stringify({ version: 2 }))).toBeNull();
    expect(parseState(FILE.replace('"padding":13', '"padding":"13"'))).toBeNull();
    expect(controlsEnd(null, "hub", 0)).toBe(0);
  });

  test("this process's window and its monitor's scale", () => {
    const clients = [
      { pid: 7, class: "hub", fullscreen: 0, monitor: 1, size: [400, 300] as [number, number] },
      { pid: 7, class: "hub", fullscreen: 2, monitor: 0, size: [1534, 808] as [number, number] },
      { pid: 8, class: "zen", fullscreen: 0, monitor: 0, size: [2000, 2000] as [number, number] },
    ];
    const monitors = [
      { id: 0, scale: 1.25 },
      { id: 1, scale: 2 },
    ];
    expect(ownWindow(clients, monitors, 7)).toEqual({ cls: "hub", fullscreen: 2, scale: 1.25 });
    expect(ownWindow(clients, monitors, 9)).toBeNull();
  });

  test("in the window's own px, with the app's zoom", () => {
    // 65 compositor px at a 1.25 screen, Hub drawn at 1.35 physical px per px (8% zoom): 61 px
    expect(slintPx({ end: 65, scale: 1.25 }, 1.35)).toBe(61);
    expect(slintPx({ end: 65, scale: 1 }, 1)).toBe(65);
    expect(slintPx({ end: 0, scale: 1.25 }, 1.25)).toBe(0);
  });

  test("off Hyprland there is nothing to watch", () => {
    expect(statePath({ XDG_RUNTIME_DIR: "/run/user/1" })).toBeNull();
    expect(statePath({ HYPRLAND_INSTANCE_SIGNATURE: "../x", XDG_RUNTIME_DIR: "/run/user/1" })).toBeNull();
    let called = false;
    watch(() => (called = true), {}).stop();
    expect(called).toBe(false);
  });
});
