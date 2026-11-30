import { expect, test } from "bun:test";
import { preferredRuntime } from "../src/service.ts";

test("an account with two sign-ins is offered with the one its sections use most", () => {
  const rs = [{ id: "a" }, { id: "b" }];
  expect(preferredRuntime(rs, [{ runtime: "b" }, { runtime: "b" }, { runtime: "a" }])).toEqual(["b"]);
  expect(preferredRuntime(rs, [])).toEqual(["a"]);
  expect(preferredRuntime([], [])).toEqual([]);
});
