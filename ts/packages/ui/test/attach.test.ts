import { expect, test } from "bun:test";
import { addFiles, type Limits } from "../src/attach.ts";

const limits: Limits = { max: 3, full: "Up to 3 files a message", bytes: 10 << 20 };
const small = (): number => 1000;

test("each file joins once, in order; Projects has no limits and doesn't look at the files", () => {
  const look = (): number => {
    throw new Error("looked");
  };
  expect(addFiles(["/a"], ["/b", "/a", "/c", "/b"], undefined, look)).toEqual({ files: ["/a", "/b", "/c"], said: "" });
  expect(addFiles(["/p/x.png"], ["/p/x.png", "/p/y.jpg"], limits, small)).toEqual({ files: ["/p/x.png", "/p/y.jpg"], said: "" });
});

test("what doesn't fit is said, never dropped in silence", () => {
  expect(addFiles(["/a", "/b"], ["/c", "/d", "/a", "/e"], limits, small)).toEqual({ files: ["/a", "/b", "/c"], said: "Up to 3 files a message: 2 not attached" });
  const size = (p: string): number | null => (p === "/gone.png" ? null : p === "/big.png" ? 11 << 20 : 10);
  const r = addFiles([], ["/gone.png", "/big.png", "/n.txt", "/ok.png"], { ...limits, picture: (p) => p.endsWith(".png") }, size);
  expect(r).toEqual({ files: ["/ok.png"], said: "gone.png can't be read; big.png is over 10 MB; n.txt is not a picture" });
});
