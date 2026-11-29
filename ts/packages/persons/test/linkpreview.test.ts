// Hub's own link previews: which links, what addresses may be fetched, pages read, results kept. No real network.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { decodeEntities, LinkPreviews, parsePage, previewLink, youtubeId } from "../src/linkpreview.ts";
import { checkUrl, imageInfo, isPublicIp, looksPrivate, Refused, safeGet, type GetDeps, type GetOptions, type Got } from "../src/safeget.ts";

describe("addresses", () => {
  it("public IPs only", () => {
    for (const ip of ["8.8.8.8", "172.15.0.1", "172.32.0.1", "100.63.255.255", "100.128.0.1", "2606:4700:10::6814:179a"]) expect([ip, isPublicIp(ip)]).toEqual([ip, true]);
    for (const ip of ["0.0.0.0", "10.1.2.3", "100.64.0.1", "100.127.255.255", "127.0.0.1", "127.9.9.9", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.0.1", "198.18.0.1", "224.0.0.1", "255.255.255.255", "::", "::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::7f00:1", "fc00::1", "fd7a:115c:a1e0::1", "fe80::1", "fe80::1%eth0", "ff02::1", "2002:7f00:1::", "2001:0:1::1", "2001:db8::1", "nope", ""]) expect([ip, isPublicIp(ip)]).toEqual([ip, false]);
  });
  it("http(s) to a public name, on its usual port, with no login", () => {
    expect(checkUrl("https://robuxparadise.com/seja-parceiro")?.hostname).toBe("robuxparadise.com");
    expect(checkUrl("http://a.com:80/")).not.toBeNull();
    for (const u of ["ftp://a.com", "file:///etc/passwd", "javascript:alert(1)", "https://u:p@a.com", "https://a.com:8080", "http://127.0.0.1", "http://2130706433", "http://0x7f.1", "http://[::1]/", "http://8.8.8.8/", "http://localhost", "http://localhost./", "http://router", "http://x.local", "http://pc.tail1234.ts.net", "http://a.internal", "nope", `https://a.com/${"a".repeat(2100)}`]) expect([u, checkUrl(u)]).toEqual([u, null]);
  });
  it("skips links that look single-use", () => {
    const priv = (u: string): boolean => looksPrivate(new URL(u));
    for (const u of ["https://robuxparadise.com/seja-parceiro", "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "https://github.com/a/b/pull/12", "https://loja.com/produto?id=123", "https://www.tiktok.com/@a/video/7301234567890123456"]) expect([u, priv(u)]).toEqual([u, false]);
    for (const u of ["https://a.com/unsubscribe/1", "https://a.com/verify-email", "https://a.com/x?token=1", "https://a.com/x?reset_code=1", "https://a.com/password/reset", "https://discord.gg/abc", "https://discord.com/invite/abc", "https://chat.whatsapp.com/Abc", "https://a.com/magic-link", "https://a.com/l/9f8b7c6d5e4f3a2b1c0d9e8f7a6b", "https://a.com/x?u=me@mail.com", "https://a.com/oauth/authorize", "https://click.mail.com/x", "https://a.com/d/123e4567-e89b-12d3-a456-426614174000", "https://a.com/#access_token=abc", "https://checkout.stripe.com/pay"]) expect([u, priv(u)]).toEqual([u, true]);
  });
});

describe("previewLink", () => {
  const link = (content: string, kind = "discord", over = {}): string | null => previewLink({ content, ...over }, kind);
  it("is the first plain link, on Discord and WhatsApp only", () => {
    expect(link("2 youtubers fizeram o https://robuxparadise.com/seja-parceiro\nassim que possivel")).toBe("https://robuxparadise.com/seja-parceiro");
    expect(link("(veja https://a.com/x).", "whatsapp")).toBe("https://a.com/x");
    expect(link("https://a.com", "gmail")).toBeNull();
    expect(link("https://a.com", "instagram")).toBeNull();
  });
  it("is none when the service has one, it was removed, in code or <…>, or it looks single-use", () => {
    expect(link("https://a.com", "discord", { embeds: [{ type: "link", title: "A" }] })).toBeNull();
    expect(link("https://a.com", "discord", { embedsOff: true })).toBeNull();
    expect(link("`https://a.com` <https://b.com>")).toBeNull();
    expect(link("https://a.com/reset?token=x")).toBeNull();
    expect(link("http://192.168.0.1/")).toBeNull();
  });
});

describe("safeGet", () => {
  const hosts: string[] = [];
  let server: http.Server;
  let port = 0;
  beforeAll(async () => {
    server = http.createServer((q, r) => {
      hosts.push(`${q.headers.host} ${q.headers.cookie ?? "-"} ${q.headers.authorization ?? "-"}`);
      const to = /^\/to\?(.*)$/.exec(q.url ?? "")?.[1];
      if (to) r.writeHead(302, { location: decodeURIComponent(to), "set-cookie": "a=1" }).end();
      else if (q.url === "/loop") r.writeHead(302, { location: "/loop" }).end();
      else if (q.url === "/gz") r.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }).end(gzipSync("<title>zip</title>"));
      else if (q.url === "/bomb") r.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }).end(gzipSync(Buffer.alloc(2 << 20)));
      else if (q.url === "/big") r.writeHead(200, { "content-type": "text/html" }).end("x".repeat(200_000));
      else if (q.url === "/zip") r.writeHead(200, { "content-type": "application/zip" }).end("x");
      else if (q.url === "/slow") return;
      else r.writeHead(q.url === "/404" ? 404 : 200, { "content-type": "text/html; charset=utf-8" }).end("<title>ok</title>");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });
  // the test server stands for the public internet; the rest of the rules are the real ones
  const deps: GetDeps = {
    check: (u) => {
      const x = new URL(u);
      const own = x.port === String(port);
      if (own) x.port = "";
      const good = checkUrl(x.href.replace(".fake", ".com"));
      return good && own ? new URL(u) : good;
    },
    resolve: async (h) => (h === "inside.com" ? [{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.5", family: 4 }] : h === "tail.com" ? [{ address: "100.100.1.1", family: 4 }] : [{ address: "127.0.0.1", family: 4 }]),
    publicIp: (ip) => ip === "127.0.0.1" || isPublicIp(ip),
  };
  const o = (over: Partial<GetOptions> = {}): GetOptions => ({ types: /^text\/html$/, accept: "text/html", max: () => 50_000, timeoutMs: 1500, ...over });
  const at = (p: string): string => `http://site.fake:${port}${p}`;
  const refused = async (p: Promise<unknown>): Promise<string> => p.then(() => "fetched", (e) => (e instanceof Refused ? "refused" : "error"));

  it("connects to the checked address, sends no cookies or login, and follows public redirects", async () => {
    hosts.length = 0;
    const g = await safeGet(at(`/to?${encodeURIComponent(`http://other.fake:${port}/x`)}`), o(), deps);
    expect(g.url).toBe(`http://other.fake:${port}/x`);
    expect(g.body.toString()).toBe("<title>ok</title>");
    expect(hosts).toEqual([`site.fake:${port} - -`, `other.fake:${port} - -`]);
  });
  it("stops at a private address, by name, by redirect or among several", async () => {
    expect(await refused(safeGet("https://tail.com/", o(), deps))).toBe("refused");
    expect(await refused(safeGet("https://inside.com/", o(), deps))).toBe("refused");
    for (const to of ["http://127.0.0.1/", "http://169.254.169.254/latest", "http://inside.com/", "http://tail.com/", "file:///etc/passwd", "http://localhost/"]) expect([to, await refused(safeGet(at(`/to?${encodeURIComponent(to)}`), o(), deps))]).toEqual([to, "refused"]);
  });
  it("stops at a refused hop, a loop, a wrong type and a 404", async () => {
    expect(await refused(safeGet(at(`/to?${encodeURIComponent(`http://other.fake:${port}/login`)}`), o({ refuse: looksPrivate }), deps))).toBe("refused");
    for (const p of ["/loop", "/zip", "/404"]) expect([p, await refused(safeGet(at(p), o(), deps))]).toEqual([p, "refused"]);
  });
  it("limits size (also unpacked) and time", async () => {
    expect(await refused(safeGet(at("/big"), o(), deps))).toBe("refused");
    expect((await safeGet(at("/big"), o({ cut: true }), deps)).body.length).toBe(50_000);
    expect((await safeGet(at("/gz"), o(), deps)).body.toString()).toBe("<title>zip</title>");
    expect(await refused(safeGet(at("/bomb"), o(), deps))).toBe("refused");
    expect(await refused(safeGet(at("/slow"), o({ timeoutMs: 200 }), deps))).toBe("error");
  });
});

const png = (w: number, h: number): Buffer => {
  const b = Buffer.alloc(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13]);
  b.write("IHDR", 12);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};

describe("pages", () => {
  it("reads the tags, not scripts or comments, as plain text", () => {
    const e = parsePage(
      `<html><head><!-- <meta property="og:title" content="no"> --><script>'<meta property="og:title" content="no">'</script>
       <meta content='Seja &quot;parceiro&quot; &amp; ganhe &lt;b&gt;' property="og:title"><meta name=description content="A &#x1F600; b">
       <meta property="og:image" content="/img/a.png"><meta name="theme-color" content="#FF8800"></head>`,
      "https://a.com/p",
      "https://www.a.com/final/p",
    );
    expect(e).toEqual({ type: "link", url: "https://a.com/p", title: 'Seja "parceiro" & ganhe <b>', provider: "a.com", description: "A 😀 b", color: 0xff8800, thumbnail: { url: "https://www.a.com/img/a.png" } });
    expect(parsePage("<title> Just\n a title </title>", "https://a.com/", "https://a.com/")).toMatchObject({ title: "Just a title" });
    expect(parsePage("<p>nothing</p>", "https://a.com/", "https://a.com/")).toBeNull();
    expect(parsePage('<title>x</title><meta property="og:image" content="javascript:alert(1)">', "https://a.com/", "https://a.com/")?.thumbnail).toBeUndefined();
    expect(decodeEntities("&#0;&#xD800;&bogus;")).toBe("&bogus;");
  });
  it("knows pictures by their bytes, and YouTube's addresses", () => {
    expect(imageInfo(png(1200, 630))).toEqual({ type: "image/png", width: 1200, height: 630 });
    expect(imageInfo(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0, 60, 0, 90, 3, 0, 0]))).toEqual({ type: "image/jpeg", width: 90, height: 60 });
    expect(imageInfo(Buffer.from("<svg></svg>"))).toBeNull();
    expect(imageInfo(png(90_000, 90_000))).toBeNull();
    for (const u of ["https://youtu.be/dQw4w9WgXcQ?t=1", "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1", "https://m.youtube.com/shorts/dQw4w9WgXcQ"]) expect(youtubeId(new URL(u))).toBe("dQw4w9WgXcQ");
    expect(youtubeId(new URL("https://www.youtube.com/@canal"))).toBeNull();
  });
});

describe("LinkPreviews", () => {
  const dirs: string[] = [];
  const dir = (): string => {
    const d = mkdtempSync(join(tmpdir(), "previews-"));
    dirs.push(d);
    return d;
  };
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });
  const answer = (pages: Record<string, { type: string; body: string | Buffer } | Error>, asked: string[]) => async (url: string, _o: GetOptions): Promise<Got> => {
    asked.push(url);
    const p = pages[url] ?? new Refused("404");
    if (p instanceof Error) throw p;
    return { url, type: p.type, contentType: p.type, length: null, body: Buffer.from(p.body as Buffer) };
  };

  it("asks once, with the picture and its size, and tells the chat", async () => {
    const asked: string[] = [];
    let changed = 0;
    const l = new LinkPreviews(dir(), () => changed++, { get: answer({ "https://a.com/": { type: "text/html", body: '<title>A</title><meta property="og:image" content="/i.png">' }, "https://a.com/i.png": { type: "image/png", body: png(1200, 630) } }, asked) });
    expect(l.known("https://a.com/")).toBeUndefined();
    const [x, y] = await Promise.all([l.ask("https://a.com/"), l.ask("https://a.com/")]);
    expect(x).toEqual({ type: "link", url: "https://a.com/", title: "A", provider: "a.com", thumbnail: { url: "https://a.com/i.png", width: 1200, height: 630 } });
    expect(y).toBe(x);
    expect(l.known("https://a.com/")).toBe(x);
    expect(asked).toEqual(["https://a.com/", "https://a.com/i.png"]);
    expect(changed).toBe(1);
    expect(await l.media("https://a.com/i.png", false)).toEndWith(".png");
    expect(asked).toHaveLength(2);
  });
  it("keeps that there's none: long for a refusal, shortly for a network error; private links are never asked", async () => {
    const asked: string[] = [];
    let now = 1_000_000_000;
    const l = new LinkPreviews(dir(), () => {}, { now: () => now, get: answer({ "https://down.com/": new Error("network") }, asked) });
    expect(await l.ask("https://none.com/")).toBeNull();
    expect(await l.ask("https://down.com/")).toBeNull();
    expect(await l.ask("https://a.com/reset?token=1")).toBeNull();
    expect(asked).toEqual(["https://none.com/", "https://down.com/"]);
    now += 3600_000;
    expect(l.known("https://none.com/")).toBeNull();
    expect(l.known("https://down.com/")).toBeUndefined();
  });
  it("drops a picture that isn't one, and reads YouTube's oEmbed", async () => {
    const asked: string[] = [];
    const o = "https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ";
    const l = new LinkPreviews(dir(), () => {}, { get: answer({ [o]: { type: "application/json", body: JSON.stringify({ title: "V", author_name: "C", author_url: "javascript:1", thumbnail_url: "https://i.ytimg.com/x.jpg" }) }, "https://i.ytimg.com/x.jpg": { type: "image/jpeg", body: "<html>" } }, asked) });
    expect(await l.ask("https://youtu.be/dQw4w9WgXcQ")).toEqual({ type: "video", url: "https://youtu.be/dQw4w9WgXcQ", title: "V", provider: "YouTube", author: "C" });
  });
});
