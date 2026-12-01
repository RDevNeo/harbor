// The store's Discord server (storediscord.ts, storecards.ts): the link, the page's invite, Discord's answer, what is kept.
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { normalizeData } from "../src/model/data.ts";
import type { Person, Store } from "../src/model/types.ts";
import { readCrmPage, tiesOfDiscord, type OwnerStore } from "../src/spokpay-core.ts";
import { ownCards, PersonStores } from "../src/storecards.ts";
import { inviteLook, SPOKPAY_SERVER, storeInvite, type DiscordLook } from "../src/storediscord.ts";
import { discordCode, discordUrl } from "../src/storefields.ts";

const ID = "1184587474144600124";
const HASH = "e61451351e25e00f3ffee09f31aa0b5d";

describe("a Discord invite as typed", () => {
  it("is kept as https://discord.gg/CODE, its case too", () => {
    for (const t of ["discord.gg/Gy5k6jf7XT", "https://discord.gg/Gy5k6jf7XT", " http://www.discord.gg/Gy5k6jf7XT/ ", "discord.com/invite/Gy5k6jf7XT?event=1", "HTTPS://DISCORDAPP.COM/invite/Gy5k6jf7XT#x"]) expect(discordUrl(t)).toBe("https://discord.gg/Gy5k6jf7XT");
    expect(discordCode("discord.gg/my-shop")).toBe("my-shop");
  });
  it("is nothing else", () => {
    for (const t of ["", "Gy5k6jf7XT", "discord.gg/", "discord.com/Gy5k6jf7XT", "discord.com/channels/1/2", "discord.gg/a/b", "discord.gg/a b", "discord.gg/../x", "discord.gg/-ab", "evil.com/discord.gg/abc", "discord.gg.evil.com/abc", "https://u@discord.gg/abc", "javascript:discord.gg/abc"]) expect(discordUrl(t)).toBe("");
  });
  it("is cleaned when a person is loaded, and is a card without any lookup", () => {
    const load = (discordServer: string) => normalizeData({ version: 8, people: [{ id: "p", name: "Ana", listIds: [], storeIds: [], discordServer }], stores: [], lists: [] }).people[0];
    expect(load("discord.com/invite/AbC")).toMatchObject({ name: "Ana", discordServer: "https://discord.gg/AbC" });
    expect(load("https://x.com/")).not.toHaveProperty("discordServer");
    expect(ownCards({ discordServer: "https://discord.gg/AbC", bloxSurvivors: "https://b.com/" }).map((c) => [c.kind, c.name, c.sub])).toEqual([["blox", "Blox Survivors", "b.com"], ["discord", "Discord", "discord.gg/AbC"]]);
  });
});

describe("storeInvite", () => {
  it("reads links and every escaped form, scripts too", () => {
    const forms = ['<a href="https://discord.gg/AbC1">', '<script>"https://discord.gg/AbC1\\",x</script>', '\\"https://discord.gg/AbC1\\\\\\"', '"https:\\/\\/discord.gg\\/AbC1"', '"https:\\\\/\\\\/discord.gg\\\\/AbC1"', '"https:\\u002F\\u002Fdiscord.gg\\u002FAbC1"', "?to=https%3A%2F%2Fdiscord.gg%2FAbC1&x", '"www.discord.com/invite/AbC1?x=1"', '"Entre:\\ndiscordapp.com/invite/AbC1"'];
    for (const f of forms) expect([f, storeInvite(f)]).toEqual([f, "AbC1"]);
  });
  it("takes the most frequent, the first of equals; codes differ by case", () => {
    expect(storeInvite('"discord.gg/one" "discord.gg/two" "discord.gg/two"')).toBe("two");
    expect(storeInvite('"discord.gg/one" "discord.gg/two"')).toBe("one");
    expect(storeInvite('"discord.gg/abc" "discord.gg/ABC" "discord.gg/ABC"')).toBe("ABC");
  });
  it("never SpokPay's or Roblox's, another host's, a placeholder or a code cut at the end", () => {
    expect(storeInvite('"discord.gg/AmhHnRryF6" "discord.gg/AmhHnRryF6" "discord.gg/roblox" "discord.gg/mine" ')).toBe("mine");
    for (const t of ['"discord.gg/AmhHnRryF6"', '"notdiscord.gg/abc"', '"x.discord.gg/abc"', '"discord.gg/…"', '"discord.gg/${code}"', '"discord.com/channels/1"', "discord.gg/cutof"]) expect(storeInvite(t)).toBe(null);
  });
});

describe("inviteLook", () => {
  it("reads the server's name and icon", () => {
    expect(inviteLook({ code: "x", guild: { id: ID, name: " Meoow  STR. ", icon: HASH } })).toEqual({ id: ID, name: "Meoow STR.", iconUrl: `https://cdn.discordapp.com/icons/${ID}/${HASH}.png?size=128` });
    expect(inviteLook({ code: "x", guild: { id: ID, name: "M", icon: "../x" } })?.iconUrl).toBe(null);
  });
  it("a group chat isn't a server; anything else isn't an answer", () => {
    expect(inviteLook({ code: "x", channel: { name: "g" } })).toBe(null);
    expect(() => inviteLook("<html>")).toThrow();
  });
});

describe("the CRM's server", () => {
  const contact = (stores: unknown[], discordServer = "AbC") => readCrmPage({ page: [{ ref: "C-1", kind: "store_owner", name: "A", channels: { discord: "ana", discordServer }, stores }] });
  const store = (slug: string, state = "open") => ({ slug, name: slug, state, role: "owner" });
  it("is the store's only when it is their one store", () => {
    expect(tiesOfDiscord(contact([store("a"), store("old", "deleted")]), ["ana"])[0]).toMatchObject({ slug: "a", server: "AbC" });
    expect(tiesOfDiscord(contact([store("a"), store("b")]), ["ana"])[0]).not.toHaveProperty("server");
    expect(tiesOfDiscord(contact([store("a")], "not a code"), ["ana"])[0]).not.toHaveProperty("server");
  });
});

describe("PersonStores: the Discord server", () => {
  let dir = "";
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "storediscord-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const data = { stores: [] as Store[] };
  const person = (over: Partial<Person> = {}): Person => ({ id: "p1", name: "Ana", discordId: "", listIds: [], storeIds: [], spokpayStores: ["a", "b"], createdAt: "", updatedAt: "", ...over });
  const look = (name: string, id = ID): DiscordLook => ({ id, name, iconUrl: `https://cdn.discordapp.com/icons/${id}/ab.png` });

  function rig(o: { page?: (url: string) => Promise<{ html: string; url: string } | null>; invite?: (code: string) => Promise<DiscordLook | null>; connected?: boolean; ties?: OwnerStore[]; offline?: boolean; stores?: () => Promise<never> } = {}) {
    const asked: string[] = [];
    const sp = {
      status: () => ({ connected: o.connected ?? false, permissions: {} }),
      links: () => ({ version: 1, people: {}, stores: {}, refs: {} }),
      ownerTies: async () => o.ties ?? [],
      stores: async () => (asked.push("spokpay"), o.stores ? o.stores() : []),
    } as unknown as ConstructorParameters<typeof PersonStores>[0];
    const web = {
      page: async (url: string) => (asked.push(`page ${url}`), o.page ? o.page(url) : { html: '<a href="https://discord.gg/AbC">', url }),
      home: async () => null,
      invite: async (code: string) => (asked.push(`invite ${code}`), o.invite ? o.invite(code) : look(`Server ${code}`)),
    };
    const clock = { t: 1_000 };
    const make = () => new PersonStores(sp, dir, { web, now: () => clock.t, ...(o.offline ? { offline: true } : {}) });
    return { asked, clock, make, s: make() };
  }
  const discord = (cards: { kind: string; name: string; sub: string; iconUrl: string | null }[]) => cards.filter((c) => c.kind === "discord").map((c) => [c.name, c.sub, !!c.iconUrl]);
  const HOUR = 3_600_000;

  it("finds the first store's without a SpokPay key, once (asked twice at once, kept on disk), and again after 6 h", async () => {
    const r = rig();
    expect(discord(r.s.now(person(), data))).toEqual([]);
    expect(r.asked).toEqual([]);
    const [cards] = await Promise.all([r.s.read(person({ bloxSurvivors: "https://b.com/" }), data), r.s.read(person(), data)]);
    expect(cards.map((c) => c.kind)).toEqual(["spokpay", "spokpay", "blox", "discord"]);
    expect(discord(cards)).toEqual([["Server AbC", "discord.gg/AbC", true]]);
    expect(r.asked).toEqual(["page https://spokpay.com/a", "invite AbC"]);
    await r.s.saved();
    const again = r.make();
    expect(discord(again.now(person(), data))).toEqual(discord(cards));
    await again.read(person(), data);
    expect(r.asked).toHaveLength(2);
    r.clock.t += 6 * HOUR;
    await again.read(person(), data);
    expect(r.asked).toHaveLength(4);
  });

  it("no link on the site, and an invite that doesn't exist: no row, both kept", async () => {
    const none = rig({ page: async (url) => ({ html: "<p>", url }) });
    expect(discord(await none.s.read(person(), data))).toEqual([]);
    await none.s.read(person(), data);
    expect(none.asked).toEqual(["page https://spokpay.com/a"]);
    const gone = rig({ invite: async () => null });
    const s = gone.make();
    expect(discord(await s.read(person({ spokpayStores: ["c"] }), data))).toEqual([]);
    await s.read(person({ spokpayStores: ["c"] }), data);
    expect(gone.asked).toEqual(["page https://spokpay.com/c", "invite AbC"]);
    await s.saved();
    expect(discord(gone.make().now(person({ spokpayStores: ["c"] }), data))).toEqual([]);
  });

  it("the one set by hand wins, with no store too, and stays (as Discord) when it expired", async () => {
    const r = rig({ invite: async (c) => (c === "gone" ? null : look("Mine")) });
    expect(discord(await r.s.read(person({ discordServer: "https://discord.gg/hand" }), data))).toEqual([["Mine", "discord.gg/hand", true]]);
    expect(r.asked).toEqual(["invite hand"]);
    const alone = person({ discordServer: "https://discord.gg/gone" });
    delete alone.spokpayStores;
    const cards = await r.s.read(alone, data);
    expect(cards).toHaveLength(1);
    expect(discord(cards)).toEqual([["Discord", "discord.gg/gone", false]]);
  });

  it("never SpokPay's own server when found, whatever the invite; by hand it may be", async () => {
    const r = rig({ invite: async () => look("SpokPay", SPOKPAY_SERVER) });
    expect(discord(await r.s.read(person(), data))).toEqual([]);
    expect(discord(await r.s.read(person({ discordServer: "https://discord.gg/AbC" }), data))).toEqual([["SpokPay", "discord.gg/AbC", true]]);
  });

  it("offline: no call; a kept answer still shows", async () => {
    const r = rig();
    await r.s.read(person(), data);
    await r.s.saved();
    const off = rig({ offline: true });
    off.clock.t += 100 * HOUR;
    expect(discord(await off.s.read(person(), data))).toEqual([["Server AbC", "discord.gg/AbC", true]]);
    expect(off.asked).toEqual([]);
  });

  it("rate limited: the bare address, then what was known; waits as long as Discord says, and SpokPay is still read", async () => {
    let limited = true;
    const r = rig({
      connected: true,
      invite: async () => {
        if (limited) throw Object.assign(new Error("HTTP 429"), { retryAfter: "120" });
        return look("Back");
      },
    });
    expect(discord(await r.s.read(person(), data))).toEqual([["Discord", "discord.gg/AbC", false]]);
    r.clock.t += 90_000;
    r.asked.length = 0;
    await r.s.read(person({ spokpayStores: ["a", "new"] }), data);
    expect(r.asked).toContain("spokpay");
    expect(r.asked.filter((a) => a !== "spokpay")).toEqual([]);
    r.clock.t += 31_000;
    limited = false;
    expect(discord(await r.s.read(person(), data))).toEqual([["Back", "discord.gg/AbC", true]]);
    limited = true;
    r.clock.t += 7 * HOUR;
    expect(discord(await r.s.read(person(), data))).toEqual([["Back", "discord.gg/AbC", true]]);
  });

  it("a site that can't be reached keeps its known invite, and holds back neither other sites nor Discord", async () => {
    let down = false;
    const r = rig({ page: async (url) => { if (down && url.endsWith("/a")) throw new Error("timed out"); return { html: '"discord.gg/AbC"', url }; } });
    await r.s.read(person(), data);
    down = true;
    r.clock.t += 7 * HOUR;
    r.asked.length = 0;
    expect(discord(await r.s.read(person(), data))).toEqual([["Server AbC", "discord.gg/AbC", true]]);
    await r.s.read(person(), data);
    await r.s.read(person({ spokpayStores: ["b"] }), data);
    expect(r.asked).toEqual(["page https://spokpay.com/a", "invite AbC", "page https://spokpay.com/b"]);
  });

  it("SpokPay failing (and paused) doesn't stop it", async () => {
    const r = rig({ connected: true, stores: async () => Promise.reject(new Error("offline")) });
    expect(discord(await r.s.read(person(), data))).toHaveLength(1);
    expect(discord(await r.s.read(person({ spokpayStores: ["z"], discordServer: "https://discord.gg/hand" }), data))).toEqual([["Server hand", "discord.gg/hand", true]]);
  });

  it("the CRM's server comes before the site's, unless it expired", async () => {
    const ties: OwnerStore[] = [{ slug: "a", name: "A", state: "open", role: "owner", contact: "C-1", server: "Crm" }];
    const p = person({ listIds: ["spokpay"], spokpayGroup: "clients", discordUsername: "ana" });
    const r = rig({ connected: true, ties });
    expect(discord(await r.s.read(p, data))).toEqual([["Server Crm", "discord.gg/Crm", true]]);
    expect(r.asked.filter((a) => a !== "spokpay")).toEqual(["invite Crm"]);
    await r.s.saved();
    rmSync(join(dir, "spokpay-stores.json"));
    const gone = rig({ connected: true, ties, invite: async (c) => (c === "Crm" ? null : look("Site")) });
    expect(discord(await gone.s.read(p, data))).toEqual([["Site", "discord.gg/AbC", true]]);
  });

  it("a slow site doesn't hold the cards: its answer is there the next time", async () => {
    let open = (): void => {};
    const slow = new Promise<void>((r) => (open = r));
    const r = rig({ page: async (url) => (await slow, { html: '"discord.gg/AbC"', url }) });
    const at = Date.now();
    expect(discord(await r.s.read(person(), data))).toEqual([]);
    expect(Date.now() - at).toBeLessThan(4_500);
    open();
    expect(discord(await r.s.read(person(), data))).toEqual([["Server AbC", "discord.gg/AbC", true]]);
    expect(r.asked).toEqual(["page https://spokpay.com/a", "invite AbC"]);
  }, 10_000);

  it("an older kept file, or a broken entry, loads", () => {
    writeFileSync(join(dir, "spokpay-stores.json"), JSON.stringify({ crm: {}, info: { a: { at: 1, v: { name: "Kept A", iconUrl: null, frozen: false } } }, sites: {} }));
    expect(rig().s.now(person(), data)[0]?.name).toBe("Kept A");
    writeFileSync(join(dir, "spokpay-stores.json"), JSON.stringify({ codes: { "https://spokpay.com/a": { at: 1, v: "../x" } }, invites: { AbC: { at: 1, v: 3 } } }));
    expect(discord(rig().s.now(person(), data))).toEqual([]);
  });
});
