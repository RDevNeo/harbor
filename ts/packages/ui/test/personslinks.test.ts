import { describe, expect, test } from "bun:test";
import * as slint from "slint-ui";
import { linkedMarkdown, messageLinks, styledMarkdown, trimUrl, urlLinks } from "../src/tabs/persons/links.ts";

const HQ = "https://dwdt3bzbd477.fagner-hq.site/__hq/enter?t=abc123&to=%2Fpreview%2F1";
const at = (text: string, url: string): number => Buffer.byteLength(text.slice(0, text.indexOf(url)));

describe("urlLinks", () => {
  test("the whole address, query included", () => {
    const text = `Abre aqui: ${HQ}`;
    expect(urlLinks(text)).toEqual([{ from: at(text, HQ), to: at(text, HQ) + HQ.length, url: HQ }]);
  });

  test("punctuation after it is the sentence's", () => {
    expect(urlLinks("see https://a.b/c.").map((l) => l.url)).toEqual(["https://a.b/c"]);
    expect(urlLinks("(see https://a.b/c), ok?").map((l) => l.url)).toEqual(["https://a.b/c"]);
    expect(urlLinks("é https://a.b/c!?").map((l) => l.url)).toEqual(["https://a.b/c"]);
    expect(urlLinks("wiki https://en.wikipedia.org/wiki/Foo_(bar).").map((l) => l.url)).toEqual(["https://en.wikipedia.org/wiki/Foo_(bar)"]);
  });

  test("several, http and https, byte offsets past non-ASCII text", () => {
    const text = "olá 👋 http://x.io/a\nhttps://y.io/b?c=1";
    const ls = urlLinks(text);
    expect(ls.map((l) => l.url)).toEqual(["http://x.io/a", "https://y.io/b?c=1"]);
    const bytes = Buffer.from(text);
    for (const l of ls) expect(bytes.subarray(l.from, l.to).toString()).toBe(l.url);
  });

  test("no address, or nothing after the scheme", () => {
    expect(urlLinks("no links here, www.example.com")).toEqual([]);
    expect(urlLinks("https:// nope")).toEqual([]);
  });

  test("trimUrl keeps a balanced bracket", () => {
    expect(trimUrl("https://a.b/(x)")).toBe("https://a.b/(x)");
    expect(trimUrl("https://a.b/x)")).toBe("https://a.b/x");
  });
});

describe("messageLinks", () => {
  test("words of the address, for the link layer", () => {
    const m = messageLinks(`go ${HQ}`);
    expect(m.links).toHaveLength(1);
    expect(m.links[0]).toMatchObject({ link: 0, url: HQ, from: 3, to: 3 + HQ.length });
  });

  test("none without an address", () => {
    expect(messageLinks("hello")).toEqual({ links: [], markdown: "" });
  });

  test("markdown keeps the text literal and its line breaks", () => {
    const text = "*not bold* & 1. x\nnext https://a.b/c_d";
    const md = linkedMarkdown(text, urlLinks(text));
    expect(md).toBe("\\*not bold\\* \\& 1\\. x\\\nnext [https://a\\.b/c\\_d](<https://a.b/c_d>)");
  });
});

describe("styledMarkdown (Discord's markdown in a bubble)", () => {
  const b = (s: string, sub: string): { from: number; to: number } => {
    const from = Buffer.byteLength(s.slice(0, s.indexOf(sub)));
    return { from, to: from + Buffer.byteLength(sub) };
  };

  test("draws bold labels in a list", () => {
    const text = "• Fundo da página: Substituir\n• IDÉIA; Caso";
    const md = styledMarkdown(text, [{ ...b(text, "Fundo da página:"), k: "b" }, { ...b(text, "IDÉIA;"), k: "b" }]);
    expect(md).toBe("• **Fundo da página:** Substituir\\\n• **IDÉIA\;** Caso");
    expect(() => slint.StyledText.fromMarkdown(md)).not.toThrow();
  });

  test("keeps spaces and line breaks outside the marks, and splits styles that cross", () => {
    expect(styledMarkdown("a bold b", [{ from: 1, to: 7, k: "b" }])).toBe("a **bold** b");
    expect(styledMarkdown("ab cd ef", [{ from: 0, to: 4, k: "b" }, { from: 3, to: 8, k: "i" }])).toBe("**ab *c***\u200b*d ef*");
    expect(styledMarkdown("ab", [{ from: 0, to: 2, k: "h1" }, { from: 0, to: 1, k: "b" }])).toBe("**ab**");
  });

  test("draws underline, subtext, code and links whole", () => {
    expect(styledMarkdown("u", [{ from: 0, to: 1, k: "u" }])).toBe("<u>u</u>");
    expect(styledMarkdown("small", [{ from: 0, to: 5, k: "sub" }])).toBe('<font color="#8b8f98">small</font>');
    expect(styledMarkdown("x a*b\ny", [{ from: 2, to: 7, k: "pre" }])).toBe("x `a*b`\\\n`y`");
    expect(styledMarkdown("see docs", [{ from: 4, to: 8, k: "link", url: "https://a.dev" }])).toBe("see [docs](<https://a.dev>)");
  });

  test("makes masked links clickable and leaves addresses in code alone", () => {
    const m = messageLinks("docs and `https://a.dev`", [], [{ from: 0, to: 4, k: "link", url: "https://b.dev" }, { from: 9, to: 24, k: "code" }]);
    expect(m.links.map((l) => l.url)).toEqual(["https://b.dev"]);
    expect(() => slint.StyledText.fromMarkdown(m.markdown)).not.toThrow();
  });
});
