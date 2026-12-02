import { describe, expect, test } from "bun:test";
import { nextAudio } from "../src/tabs/persons/view.ts";

const m = (at: string, ...keys: string[]) => ({ at: `2026-12-02T10:${at}:00Z`, keys });

describe("nextAudio (consecutive audios play in a row)", () => {
  test("the next message, when it is an audio", () => {
    const msgs = [m("00", "a"), m("01", "b"), m("02", "c")];
    expect(nextAudio(msgs, "a")).toBe("b");
    expect(nextAudio(msgs, "b")).toBe("c");
  });
  test("the last of the chat ends the run", () => {
    expect(nextAudio([m("00", "a"), m("01", "b")], "b")).toBeNull();
  });
  test("a text or picture in between ends the run", () => {
    expect(nextAudio([m("00", "a"), m("01"), m("02", "b")], "a")).toBeNull();
  });
  test("in time order, whatever order the messages came in", () => {
    expect(nextAudio([m("02", "c"), m("00", "a"), m("01", "b")], "a")).toBe("b");
    expect(nextAudio([m("02", "c"), m("00", "a"), m("01", "b")], "b")).toBe("c");
  });
  test("same time: the order they came in", () => {
    expect(nextAudio([m("00", "a"), m("00", "b")], "a")).toBe("b");
  });
  test("several audios in one message, then the next message", () => {
    const msgs = [m("00", "a1", "a2"), m("01", "b")];
    expect(nextAudio(msgs, "a1")).toBe("a2");
    expect(nextAudio(msgs, "a2")).toBe("b");
  });
  test("an unknown key: nothing", () => {
    expect(nextAudio([m("00", "a"), m("01", "b")], "zz")).toBeNull();
  });
});
