// A file a reply attached (`[name](path)`, media's files.ts): the phone's card for it and `GET /v1/file`, by Range.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { files, media } from "../packages/media/src/index.ts";
import { Api, attachments, cardJson, Hub, ok, project } from "../packages/net/src/index.ts";

const root = mkdtempSync(join(tmpdir(), "hts-file-serve-"));
const was = process.env.XDG_DATA_HOME;
/** The files chat 5's messages were sent with. */
const sent: string[] = [];
let api: Api;
let port = 0;

beforeAll(async () => {
  process.env.XDG_DATA_HOME = join(root, "data");
  const hub = new Hub(["tok", "guest"].map((token) => ({ token, name: "", created: 0, group: "", fp: "", account: "", account_name: "" })), 0);
  api = new Api({
    hub,
    id: () => null,
    uploadsDir: join(root, "uploads"),
    route: async () => ok({}),
    account: null,
    appInfo: () => ({ version_code: 0, url: "/app.apk", hub: null }),
    apk: () => null,
    mesh: async () => ({ status: 404, body: { error: "no such call" } }),
    meshAdmitted: () => false,
    relay: async () => {},
    hubs: () => ({ hubs: [] }),
    // What hub.ts gives it.
    owners: (call) => call.token === "tok",
    fileCheck: async (path, chat, owner) => {
      if (files.servable(path)) return (await files.fileWait(path)) ? null : "it's gone from this PC";
      return files.sentWhy(path, chat === 5 && sent.includes(path), owner);
    },
  });
  hub.enabled = true;
  hub.port = 0;
  await api.listen(["127.0.0.1"]);
  port = api.port();
});

afterAll(() => {
  api.close();
  if (was === undefined) delete process.env.XDG_DATA_HOME;
  else process.env.XDG_DATA_HOME = was;
  rmSync(root, { recursive: true, force: true });
});

function get(path: string, extra = "", token = "tok"): Promise<[string, Buffer]> {
  return new Promise((resolve, reject) => {
    const c = connect(port, "127.0.0.1", () => c.write(`GET ${path} HTTP/1.1\r\nAuthorization: Bearer ${token}\r\n${extra}Connection: close\r\n\r\n`));
    let out = Buffer.alloc(0);
    c.on("data", (d: Buffer) => (out = Buffer.concat([out, d])));
    c.on("error", reject);
    c.on("close", () => {
      const i = out.indexOf("\r\n\r\n");
      resolve([out.subarray(0, i).toString(), out.subarray(i + 4)]);
    });
  });
}

test("an attached file is served whole and in parts, then the phone's card names it", async () => {
  const apk = Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 7) & 0xff));
  writeFileSync(join(root, "app-debug.apk"), apk);
  const text = files.adoptFiles(`Built:\n\n[app-debug.apk](${join(root, "app-debug.apk")})`, null, 5);
  const [att] = attachments(text);
  expect(att?.size).toBe(3000);
  const path = att?.path ?? "";
  const shown = project([{ kind: "text", text, at: 1 }], false, [])[0];
  if (!shown) throw new Error("no card");
  const card = cardJson(shown, 1, (t) => media.find(t, null), "g5", undefined, { strip: (md) => media.stripRefs(md), parts: (md) => media.parts(md) });
  const url = `/v1/file?path=${encodeURIComponent(path)}&chat=g5`;
  // Drawn after the one block before it ("Built:"), where its link was.
  expect(card.files).toEqual([{ name: "app-debug.apk", kind: "APK", meta: "APK · 3 KB", glyph: expect.any(String), url, size: 3000, after: 1 }]);
  // The paragraph of the link alone is its card: the text keeps "Built:".
  expect(JSON.stringify(card.blocks)).not.toContain("app-debug");

  let [head, body] = await get(url);
  expect(head).toStartWith("HTTP/1.1 200");
  expect(head).toContain("Accept-Ranges: bytes");
  expect(Buffer.compare(body, apk)).toBe(0);
  [head, body] = await get(url, "Range: bytes=1000-\r\n");
  expect(head).toStartWith("HTTP/1.1 206");
  expect(head).toContain("Content-Range: bytes 1000-2999/3000");
  expect(Buffer.compare(body, apk.subarray(1000))).toBe(0);
  [head] = await get(url, "Range: bytes=5000-\r\n");
  expect(head).toStartWith("HTTP/1.1 416");
  // Without the token: refused.
  [head] = await get(url, "", "nope");
  expect(head).toStartWith("HTTP/1.1 401");
});

test("only kept copies of attached files are served", async () => {
  writeFileSync(join(root, "secret.txt"), "no");
  for (const p of [join(root, "secret.txt"), "/etc/passwd", join(media.uploadsDir(), "5", "files", "0123456789abcdef0123", "gone.zip")]) {
    const [head] = await get(`/v1/file?path=${encodeURIComponent(p)}`);
    expect(head).toStartWith("HTTP/1.1 404");
  }
});

test("a file a message was sent with: only for its chat, its owner or from Hub's uploads, never a private one", async () => {
  const doc = join(root, "contract.pdf");
  writeFileSync(doc, "%PDF");
  const up = join(media.uploadsDir(), "5", "1764600000000-notes.docx");
  mkdirSync(join(media.uploadsDir(), "5"), { recursive: true });
  writeFileSync(up, "docx");
  mkdirSync(join(root, ".ssh"));
  writeFileSync(join(root, ".ssh", "id"), "key");
  const link = join(root, "link.txt");
  symlinkSync(join(root, ".ssh", "id"), link);
  sent.push(doc, up, join(root, ".ssh", "id"), link, root, `${root}/x/../contract.pdf`);
  const status = async (path: string, chat = "5", token = "tok"): Promise<string> => (await get(`/v1/file?path=${encodeURIComponent(path)}&chat=${chat}`, "", token))[0].slice(9, 12);
  expect(await status(doc)).toBe("200");
  expect(await status(up)).toBe("200");
  // Another chat, none, a file no message names.
  expect(await status(doc, "6")).toBe("404");
  expect(await status(doc, "")).toBe("404");
  expect(await status(join(root, "secret.txt"))).toBe("404");
  // Someone else's phone: what's in the uploads only.
  expect(await status(doc, "5", "guest")).toBe("404");
  expect(await status(up, "5", "guest")).toBe("200");
  // Private, a link to one, a folder, a path with "..".
  for (const p of sent.slice(2)) expect(await status(p)).toBe("404");
});

test("a sent message's files come as cards, a video with its player; older apps keep their names", () => {
  const facts = { size: (p: string) => (p.endsWith(".pdf") ? 66_560 : null), dims: (): [number, number] => [1080, 2340] };
  const [shown] = project([{ kind: "user", text: "", files: ["/u/a.pdf", "/u/b c.mp4", "/u/d.png"], at: 1, mentions: [], sender: "", intent: "" }], false, []);
  if (!shown) throw new Error("no card");
  const card = cardJson(shown, 1, (t) => media.find(t, null), "g5", undefined, null, null, null, null, facts);
  expect(card.files).toEqual(["a.pdf", "b c.mp4"]);
  expect(card.images).toEqual([{ name: "d.png", url: "/v1/image?path=%2Fu%2Fd.png&max=512&chat=g5", w: 1080, h: 2340 }]);
  expect(card.sent).toMatchObject([
    { name: "a.pdf", meta: "PDF · 65 KB", size: 66_560, url: "/v1/file?path=%2Fu%2Fa.pdf&chat=g5" },
    { name: "b c.mp4", meta: "MP4", play: "/v1/media?path=%2Fu%2Fb%20c.mp4&chat=g5", poster: "/v1/image?path=%2Fu%2Fb%20c.mp4&max=512&chat=g5" },
  ]);
});

test("a file of another PC is fetched once, in parts, under its own name", async () => {
  const whole = Buffer.from("0123456789");
  let asks = 0;
  const part = async (from: number) => {
    asks++;
    return { body: whole.subarray(from, from + 4), total: whole.length };
  };
  const to = await files.fetched("g1:/x/re port.pdf", "re port.pdf", part);
  expect(to).toBe(files.fetchedPath("g1:/x/re port.pdf", "re port.pdf"));
  expect(to.endsWith("/re port.pdf")).toBe(true);
  expect(readFileSync(to, "utf8")).toBe("0123456789");
  expect(asks).toBe(3);
  await files.fetched("g1:/x/re port.pdf", "re port.pdf", part);
  expect(asks).toBe(3);
  await expect(files.fetched("g1:/y", "y", async () => null)).rejects.toThrow("didn't send it");
});
