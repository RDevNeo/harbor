// Discord's markdown as a bubble draws it (model/discordmd.ts).
import { describe, expect, it } from "bun:test";
import { discordMarkdown, type DiscordMd } from "../src/model/discordmd.ts";
import type { Mark } from "../src/model/richtext.ts";

/** The styles as "k:drawn text" for easy reading. */
function shown(md: DiscordMd | null): string[] {
  return (md?.styles ?? []).map((s) => `${s.k}:${md!.text.slice(s.from, s.to)}${s.url ? `→${s.url}` : ""}`);
}

describe("discordMarkdown", () => {
  it("leaves text without markdown alone", () => {
    expect(discordMarkdown("oi, tudo bem?")).toBeNull();
    expect(discordMarkdown("R$ 10.50 - ok")).toBeNull();
    expect(discordMarkdown("snake_case_name here")).toBeNull();
  });

  it("draws a list with bold labels (the SpokPay message)", () => {
    const md = discordMarkdown("- Em vez de clicar em Comprar ...\n\n- **Fundo da página:** Substituir o fundo ...\n\n- **IDÉIA;** Caso alguém ...");
    expect(md?.text).toBe("• Em vez de clicar em Comprar ...\n\n• Fundo da página: Substituir o fundo ...\n\n• IDÉIA; Caso alguém ...");
    expect(shown(md)).toEqual(["b:Fundo da página:", "b:IDÉIA;"]);
  });

  it("reads Discord's inline styles", () => {
    expect(shown(discordMarkdown("**b** *i* _j_ __u__ ~~s~~ `c`"))).toEqual(["b:b", "i:i", "i:j", "u:u", "s:s", "code:c"]);
    const md = discordMarkdown("***both*** and **a *b* c**");
    expect(md?.text).toBe("both and a b c");
    expect(shown(md)).toEqual(["b:both", "i:both", "b:a b c", "i:b"]);
    expect(shown(discordMarkdown("__**x**__"))).toEqual(["u:x", "b:x"]);
  });

  it("lets bold run over lines of a paragraph", () => {
    const md = discordMarkdown("**one\ntwo**");
    expect(md?.text).toBe("one\ntwo");
    expect(shown(md)).toEqual(["b:one\ntwo"]);
  });

  it("keeps what isn't markup", () => {
    expect(discordMarkdown("2 * 3 * 4")).toBeNull();
    expect(discordMarkdown("a ** b")).toBeNull();
    expect(discordMarkdown("\\*not italic\\*")?.text).toBe("*not italic*");
    expect(discordMarkdown("`code with **stars**`")?.styles).toEqual([{ from: 0, to: 19, k: "code" }]);
  });

  it("draws headings, subtext and quotes", () => {
    const md = discordMarkdown("# Big\n## Mid\n### Small\n-# tiny\n> quoted **x**\nplain");
    expect(md?.text).toBe("Big\nMid\nSmall\ntiny\n▎ quoted x\nplain");
    expect(shown(md)).toEqual(["h1:Big", "h2:Mid", "h3:Small", "sub:tiny", "bar:▎", "b:x"]);
    const all = discordMarkdown("before\n>>> one\ntwo");
    expect(all?.text).toBe("before\n▎ one\n▎ two");
  });

  it("numbers and nests lists", () => {
    const md = discordMarkdown("1. first\n2. second\n  - inner\n* star");
    expect(md?.text).toBe("1. first\n2. second\n   ◦ inner\n• star");
  });

  it("draws code blocks without their fences and language", () => {
    const md = discordMarkdown("look:\n```js\nconst a = **1**;\n```\nafter");
    expect(md?.text).toBe("look:\nconst a = **1**;\nafter");
    expect(shown(md)).toEqual(["pre:const a = **1**;"]);
    expect(discordMarkdown("```one line```")?.text).toBe("one line");
  });

  it("never reads markup inside addresses, custom emoji or mentions", () => {
    const url = "https://x.com/a_b_c/*d*";
    expect(discordMarkdown(`see ${url}`)).toBeNull();
    expect(discordMarkdown("<:pepe_hi_there:123456789012345678> ok")).toBeNull();
    const marks: Mark[] = [{ from: 3, to: 15, kind: "user" }];
    const md = discordMarkdown("hi @some_user_x **bold** _a_", marks);
    expect(md?.text).toBe("hi @some_user_x bold a");
    expect(md?.marks).toEqual(marks);
  });

  it("moves mentions with the text around them", () => {
    const md = discordMarkdown("- **hey** @Ana", [{ from: 10, to: 14, kind: "user", me: true }]);
    expect(md?.text).toBe("• hey @Ana");
    expect(md?.marks).toEqual([{ from: 6, to: 10, kind: "user", me: true }]);
  });

  it("draws masked links and bare <links>", () => {
    const md = discordMarkdown("[the docs](https://a.dev/x) and <https://b.dev>");
    expect(md?.text).toBe("the docs and https://b.dev");
    expect(shown(md)).toEqual(["link:the docs→https://a.dev/x"]);
  });
});
