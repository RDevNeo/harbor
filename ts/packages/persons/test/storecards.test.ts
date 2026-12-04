// The panel's STORES (storecards.ts): the notes' exact shape, the merge, deleted stores, and the kept answers.
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Person, Store } from "../src/model/types.ts";
import { SpokpayError, storesOfDiscord, tiesOfDiscord, type OwnerStore, type SpStore } from "../src/spokpay-core.ts";
import { resolveStore } from "../src/spokpay-view.ts";
import { noteSlugs, PersonStores, storeCards, storeSlugs } from "../src/storecards.ts";

const person = (over: Partial<Person> = {}): Person => ({ id: "p1", name: "Ana", listIds: ["spokpay"], storeIds: [], spokpayGroup: "clients", discordUsername: "ana", ...over }) as Person;
const tie = (slug: string, state: OwnerStore["state"] = "open", name = slug.toUpperCase()): OwnerStore => ({ slug, name, state, role: "owner", contact: "C-1" });
const none = { people: {}, stores: {} };
const data = { stores: [] as Store[] };

describe("noteSlugs", () => {
  it("reads the imported line, one slug or many, any client status", () => {
    expect(noteSlugs("C-118 · central-robux · active")).toEqual(["central-robux"]);
    expect(noteSlugs("C-30 · 918, candy-shop, 918 · churned")).toEqual(["918", "candy-shop"]);
    expect(noteSlugs("C-4 · a · at_risk")).toEqual(["a"]);
    expect(noteSlugs("C-4 · a · onboarding")).toEqual(["a"]);
    expect(noteSlugs("likes cats\r\nC-4 · a · active\r\ncall on Monday")).toEqual(["a"]);
  });
  it("takes nothing from any other text", () => {
    for (const n of [undefined, "", "banana-buxx", "C-7 · a", "C-7 · a · paused", "C-7 - a - active", "C-x · a · active", "see C-7 · a · active", "C-7 · a · active (old)", "C-7 · A Store · active", "C-7 · a, B! · active", "C-7 · a,b · active", "C-7 ·  · active", "C-7 · a · b · active", "C-7 · https://x.com · active"]) expect(noteSlugs(n)).toEqual([]);
  });
});

describe("storeSlugs and storeCards", () => {
  const p = person({ notes: "C-7 · b, c · active" });
  it("merges every source, one per slug, the CRM's own last", () => {
    const stores = [{ id: "s1", name: "Mine", ownerId: "p1" }] as Store[];
    expect(storeSlugs(p, { stores }, { people: { p1: "a" }, stores: { s1: "b", other: "z" } }, [tie("d"), tie("c"), tie("a")])).toEqual(["a", "b", "c", "d"]);
  });
  it("a deleted store doesn't come back through the notes or a link", () => {
    expect(storeSlugs(p, data, { people: { p1: "a" }, stores: {} }, [tie("a", "deleted"), tie("b", "deleted")])).toEqual(["c"]);
  });
  it("drops bad slugs, and is empty outside SpokPay; Leads count", () => {
    expect(storeSlugs(person(), data, { people: { p1: "../x" }, stores: {} }, [])).toEqual([]);
    expect(storeSlugs(person({ listIds: ["creators"], notes: p.notes! }), data, none, [tie("a")])).toEqual([]);
    expect(storeSlugs(person({ spokpayGroup: "leads" }), data, none, [tie("a")])).toEqual(["a"]);
  });
  it("names, states and logos; the CRM's state wins; the notes' status is no badge", () => {
    const info = { b: { name: "Bee", iconUrl: "https://x/b.png", frozen: true }, c: { name: "Old C", iconUrl: null, frozen: true } } as Record<string, { name: string; iconUrl: string | null; frozen: boolean }>;
    const cards = storeCards(["a", "b", "c", "d"], [tie("c", "open", "Cee"), tie("d", "closed")], (s) => info[s] ?? null);
    expect(cards.map((c) => [c.name, c.state, c.iconUrl])).toEqual([["a", "", null], ["Bee", "frozen", "https://x/b.png"], ["Cee", "", null], ["D", "closed", null]]);
    expect(cards[0]).toMatchObject({ url: "https://spokpay.com/a", sub: "spokpay.com/a" });
  });
});

describe("CRM ties", () => {
  const contacts = [{ ref: "C-1", discord: "@Ana", stores: [tie("a"), tie("x", "deleted")] }, { ref: "C-2", discord: "anab", stores: [tie("no")] }];
  it("keeps deleted stores; storesOfDiscord and resolveStore still don't use them", () => {
    expect(tiesOfDiscord(contacts, ["ana"]).map((s) => s.slug)).toEqual(["a", "x"]);
    expect(storesOfDiscord(contacts, ["ana"]).map((s) => s.slug)).toEqual(["a"]);
    expect(resolveStore(person(), data, none, storesOfDiscord(contacts, ["ana"])).slug).toBe("a");
  });
});

describe("PersonStores", () => {
  let dir = "";
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "storecards-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const p = person({ notes: "C-7 · a · active" });

  function fake(o: { connected?: boolean; perms?: Record<string, boolean>; ties?: () => OwnerStore[]; stores?: (q: string) => SpStore[] } = {}) {
    const calls: string[] = [];
    const sp = {
      status: () => ({ connected: o.connected ?? true, permissions: o.perms ?? {} }),
      links: () => ({ version: 1, people: {}, stores: {}, refs: {} }),
      ownerTies: async (names: string[]) => (calls.push(`crm ${names.join()}`), o.ties?.() ?? []),
      stores: async (q: string) => (calls.push(`stores ${q}`), o.stores?.(q) ?? [{ name: `Store ${q}`, slug: q, ownerEmail: "", iconUrl: null, frozenAt: null }]),
    };
    return { calls, sp: sp as unknown as ConstructorParameters<typeof PersonStores>[0] };
  }

  it("shows the notes' stores without a call, then SpokPay's; kept answers (also on disk) aren't asked again", async () => {
    let t = 1_000;
    const f = fake({ ties: () => [tie("b")] });
    const s = new PersonStores(f.sp, dir, { now: () => t });
    expect(s.now(p, data).map((c) => c.name)).toEqual(["a"]);
    expect(f.calls).toEqual([]);
    const [one, two] = await Promise.all([s.read(p, data), s.read(p, data)]);
    expect(one.map((c) => c.name)).toEqual(["Store a", "B"]);
    expect(two).toEqual(one);
    expect(f.calls.sort()).toEqual(["crm ana", "stores a", "stores b"]);
    await s.read(p, data);
    expect(f.calls).toHaveLength(3);
    await s.saved();
    const again = fake();
    expect(new PersonStores(again.sp, dir).now(p, data)).toEqual(one);
    expect(again.calls).toEqual([]);
    t += 11 * 60_000; // only the CRM's answer is old
    await s.read(p, data);
    expect(f.calls.slice(3)).toEqual(["crm ana"]);
  });

  it("a deleted store leaves once the CRM answers, and isn't looked up", async () => {
    const f = fake({ ties: () => [tie("a", "deleted")] });
    const s = new PersonStores(f.sp, dir);
    expect(await s.read(p, data)).toEqual([]);
    expect(f.calls).toEqual(["crm ana"]);
  });

  it("no key, missing permissions or offline: the notes' cards and no call", async () => {
    for (const [f, offline] of [[fake({ connected: false }), false], [fake({ perms: { "crm:read": false, "stores:read": false } }), false], [fake(), true]] as const) {
      expect((await new PersonStores(f.sp, dir, { offline }).read(p, data)).map((c) => c.slug)).toEqual(["a"]);
      expect(f.calls).toEqual([]);
    }
  });

  it("rate limited: keeps the cards, and waits as long as SpokPay says before asking again", async () => {
    let t = 1_000;
    let limited = true;
    const f = fake({ ties: () => { if (limited) throw new SpokpayError(429, "LIMIT_REACHED", "slow down", "120"); return [tie("b")]; } });
    const s = new PersonStores(f.sp, dir, { now: () => t });
    expect((await s.read(p, data)).map((c) => c.slug)).toEqual(["a"]);
    expect(f.calls).toEqual(["crm ana"]);
    t += 90_000;
    await s.read(p, data);
    expect(f.calls).toHaveLength(1);
    t += 31_000;
    limited = false;
    expect((await s.read(p, data)).map((c) => c.slug)).toEqual(["a", "b"]);
  });

  it("without crm:read (refused now), names still come from the store list; many stores all finish", async () => {
    const many = person({ notes: `C-30 · ${Array.from({ length: 13 }, (_, i) => `s-${i}`).join(", ")} · churned` });
    const f = fake({ ties: () => { throw new SpokpayError(403, "NOT_AUTHORIZED", "no"); } });
    const cards = await new PersonStores(f.sp, dir).read(many, data);
    expect(cards).toHaveLength(13);
    expect(cards.every((c) => c.name === `Store ${c.slug}`)).toBe(true);
  });

  it("a store set by its site is found by its domain name once, kept on disk; none found: the domain's card", async () => {
    const f = fake({ stores: (q) => (q === "claraboustore" ? [{ name: "Clara Bou Store", slug: "claraboustore", ownerEmail: "", iconUrl: "https://x/c.png", frozenAt: null }] : []) });
    const q = person({ spokpayStores: ["https://claraboustore.com/", "https://nothere.com/"] });
    const s = new PersonStores(f.sp, dir);
    expect(s.now(q, data).map((c) => c.name)).toEqual(["claraboustore.com", "nothere.com"]);
    // no slug yet: the store chat's owner can't be told from a site alone
    expect(s.slugsOf(q, data)).toEqual([]);
    expect(s.unknownSites(q, data)).toBe(true);
    const cards = await s.read(q, data);
    // once found, the site is its store (whose SpokPay chat is theirs); the other site is still unknown
    expect(s.slugsOf(q, data)).toEqual(["claraboustore"]);
    expect(cards).toMatchObject([
      { slug: "claraboustore", name: "Clara Bou Store", url: "https://claraboustore.com/", sub: "claraboustore.com", iconUrl: "https://x/c.png" },
      { slug: "", name: "nothere.com", url: "https://nothere.com/", iconUrl: null },
    ]);
    expect(f.calls.filter((c) => c.startsWith("stores")).sort()).toEqual(["stores claraboustore", "stores nothere"]);
    await s.read(q, data);
    expect(f.calls.filter((c) => c.startsWith("stores"))).toHaveLength(2);
    await s.saved();
    expect(new PersonStores(fake().sp, dir).now(q, data)).toEqual(cards);
  });

  describe("a site whose domain isn't its store's name (sharkrobux.com → shark-store)", () => {
    const SHARK = '<html><head><title>Shark Store — Robux e gamepasses de Roblox no PIX</title><meta property="og:site_name" content="Shark Store"/><meta property="og:image" content="https://sharkrobux.com/brand/share-image.jpg"/><link rel="icon" href="/icon.png?icon.0od.png" sizes="256x256" type="image/png"/><link rel="icon" href="/favicon.ico"/></head><body>…</body></html>';
    const shark: SpStore = { name: "Shark Store", slug: "shark-store", ownerEmail: "", iconUrl: "https://x/shark.png", frozenAt: null };
    const twin: SpStore = { name: "Shark Store", slug: "shark-store-2", ownerEmail: "", iconUrl: null, frozenAt: null };
    function web(o: { page?: () => Promise<{ html: string; url: string } | null>; homes?: Record<string, string> } = {}) {
      const asked: string[] = [];
      return {
        asked,
        web: {
          page: async (url: string) => (asked.push(`page ${url}`), o.page ? o.page() : { html: SHARK, url }),
          home: async (slug: string) => (asked.push(`home ${slug}`), (o.homes ?? { "shark-store": "sharkrobux.com", "shark-store-2": "other.com" })[slug] ?? null),
          invite: async () => null,
        },
      };
    }
    const q = person({ spokpayStores: ["https://sharkrobux.com/"] });

    it("reads the page's name, searches it, and takes the store whose spokpay.com address leads to the site; kept", async () => {
      const f = fake({ stores: (n) => (n === "Shark Store" ? [twin, shark] : []) });
      const w = web();
      const s = new PersonStores(f.sp, dir, { web: w.web });
      expect(s.now(q, data)[0]).toMatchObject({ slug: "", name: "sharkrobux.com" });
      const cards = await s.read(q, data);
      expect(cards).toEqual([{ kind: "spokpay", slug: "shark-store", name: "Shark Store", url: "https://sharkrobux.com/", sub: "sharkrobux.com", state: "", iconUrl: "https://x/shark.png" }]);
      expect(w.asked).toEqual(["page https://sharkrobux.com/", "home shark-store-2", "home shark-store"]);
      await s.read(q, data);
      expect(w.asked).toHaveLength(3);
      await s.saved();
      expect(new PersonStores(fake().sp, dir).now(q, data)).toEqual(cards);
    });

    it("a store of theirs in the CRM counts too, once its address leads to the site", async () => {
      const f = fake({ ties: () => [tie("shark-store", "open", "Shark Store")], stores: (n) => (n === "shark-store" ? [shark] : []) });
      const w = web({ page: async () => null });
      expect(await new PersonStores(f.sp, dir, { web: w.web }).read(q, data)).toMatchObject([{ slug: "shark-store", name: "Shark Store", iconUrl: "https://x/shark.png" }]);
    });

    it("no store leads there: the page's own name and icon; never a store by name alone", async () => {
      const f = fake({ stores: (n) => (n === "Shark Store" ? [shark] : []) });
      const w = web({ homes: {} });
      const s = new PersonStores(f.sp, dir, { web: w.web });
      expect(await s.read(q, data)).toMatchObject([{ slug: "", name: "Shark Store", url: "https://sharkrobux.com/", iconUrl: "https://sharkrobux.com/icon.png?icon.0od.png" }]);
      await s.saved();
      expect(new PersonStores(fake().sp, dir).now(q, data)[0]).toMatchObject({ name: "Shark Store", iconUrl: "https://sharkrobux.com/icon.png?icon.0od.png" });
    });

    it("the site unreachable: nothing kept, asked again next time; no web: by name only", async () => {
      const f = fake({ stores: () => [] });
      const w = web({ page: async () => Promise.reject(new Error("offline")) });
      const s = new PersonStores(f.sp, dir, { web: w.web });
      expect(await s.read(q, data)).toMatchObject([{ slug: "", name: "sharkrobux.com", iconUrl: null }]);
      await s.read(q, data);
      expect(w.asked.filter((a) => a.startsWith("page"))).toHaveLength(2);
      const g = fake({ stores: (n) => (n === "Shark Store" ? [shark] : []) });
      expect(await new PersonStores(g.sp, mkdtempSync(join(tmpdir(), "storecards-"))).read(q, data)).toMatchObject([{ slug: "", name: "sharkrobux.com" }]);
    });
  });

  it("only the very same slug counts in a search", async () => {
    const f = fake({ stores: () => [{ name: "Other", slug: "a-2", ownerEmail: "", iconUrl: "https://x/i.png", frozenAt: 1 }] });
    expect(await new PersonStores(f.sp, dir).read(p, data)).toMatchObject([{ slug: "a", name: "a", state: "", iconUrl: null }]);
  });
});

describe("Edit person's store fields", () => {
  it("reads a SpokPay store typed any way", async () => {
    const { storeField, storeSlugOf, storeFieldText } = await import("../src/storefields.ts");
    for (const t of ["blxstore", "spokpay.com/blxstore", "https://www.spokpay.com/blxstore/", "BLXSTORE.spokpay.com", "spokpay.com/blxstore?x=1"]) expect(storeSlugOf(t)).toBe("blxstore");
    for (const t of ["", "spokpay.com/", "a b", "https://x.com/a/b", "../x"]) expect(storeSlugOf(t)).toBe(null);
    expect(storeField("spokpay.com/a, b a")).toEqual({ stores: ["a", "b"], error: null });
    expect(storeField("  ")).toEqual({ stores: [], error: null });
    expect(storeField("a, not/a/store").error).toContain("not/a/store");
    expect(storeField("a, spokpay.com/").error).toContain("spokpay.com/");
    expect(storeFieldText(["a", "b"])).toBe("spokpay.com/a, spokpay.com/b");
  });
  it("takes a store's own site (custom domain) as its https URL", async () => {
    const { storeEntryOf, storeField, storeFieldText, isStoreEntry, storeList } = await import("../src/storefields.ts");
    for (const t of ["https://claraboustore.com/", "claraboustore.com", "http://claraboustore.com", " CLARABOUSTORE.com/ "]) expect(storeEntryOf(t)).toBe("https://claraboustore.com/");
    expect(storeEntryOf("www.claraboustore.com/loja?x=1")).toBe("https://www.claraboustore.com/loja?x=1");
    expect(storeEntryOf("x.com/a/b")).toBe("https://x.com/a/b");
    for (const t of ["", "a b", "javascript:alert(1)", "spokpay.com", "https://www.spokpay.com/", "../x"]) expect(storeEntryOf(t)).toBe(null);
    expect(storeField("https://claraboustore.com/, spokpay.com/b, claraboustore.com")).toEqual({ stores: ["https://claraboustore.com/", "b"], error: null });
    expect(storeFieldText(["https://claraboustore.com/", "b"])).toBe("claraboustore.com, spokpay.com/b");
    expect(storeField(storeFieldText(["https://claraboustore.com/", "b"])).stores).toEqual(["https://claraboustore.com/", "b"]);
    expect(["b", "https://claraboustore.com/", "claraboustore.com", "http://x.com/", "../x"].map(isStoreEntry)).toEqual([true, true, false, false, false]);
    expect(storeList(["claraboustore.com", 3, "b", "https://claraboustore.com"])).toEqual(["https://claraboustore.com/", "b"]);
  });
  it("a site's card: the store whose slug or name is its domain name, else the domain; opens the site", async () => {
    const { siteStore, siteName } = await import("../src/storecards.ts");
    const url = "https://www.claraboustore.com/";
    expect(siteName(url)).toBe("claraboustore");
    expect(siteStore(url, [{ slug: "x", name: "X" }, { slug: "claraboustore", name: "Clara" }])?.slug).toBe("claraboustore");
    expect(siteStore(url, [{ slug: "cbs", name: "Clara Bou Store" }])?.slug).toBe("cbs");
    expect(siteStore(url, [{ slug: "clara", name: "Clara" }])).toBe(undefined);
    const info = (s: string) => (s === "claraboustore" ? { name: "Clara Bou Store", iconUrl: "https://i/x.png", frozen: false } : null);
    expect(storeCards([url], [], info, (u) => (siteName(u) === "claraboustore" ? "claraboustore" : null))).toEqual([{ kind: "spokpay", slug: "claraboustore", name: "Clara Bou Store", url, sub: "www.claraboustore.com", state: "", iconUrl: "https://i/x.png" }]);
    expect(storeCards(["https://other.com/"], [], () => null)).toEqual([{ kind: "spokpay", slug: "", name: "other.com", url: "https://other.com/", sub: "other.com", state: "", iconUrl: null }]);
    expect(storeCards(["https://bananabuxx.com/"], [tie("banana-buxx", "closed", "Banana Buxx")], () => null)[0]).toMatchObject({ slug: "banana-buxx", name: "Banana Buxx", url: "https://bananabuxx.com/", state: "closed" });
    expect(storeSlugs(person({ spokpayStores: ["https://claraboustore.com/", "b", "bad entry"] }), data, none, [])).toEqual(["https://claraboustore.com/", "b"]);
  });
  it("keeps a Blox Survivors link as https, shown without it", async () => {
    const { bloxUrl, bloxSub } = await import("../src/storefields.ts");
    expect(bloxUrl("bloxsurvivors.com/p/ana")).toBe("https://bloxsurvivors.com/p/ana");
    expect(bloxUrl("http://bloxsurvivors.com")).toBe("https://bloxsurvivors.com/");
    for (const t of ["", "not a link", "javascript:alert(1)", "localhost"]) expect(bloxUrl(t)).toBe("");
    expect(bloxSub("https://bloxsurvivors.com/")).toBe("bloxsurvivors.com");
    expect(bloxSub("https://bloxsurvivors.com/p/ana")).toBe("bloxsurvivors.com/p/ana");
  });
  it("the stores set replace the found ones ([] = none), also outside SpokPay", () => {
    const links = { people: { p1: "a" }, stores: {} };
    expect(storeSlugs(person({ spokpayStores: ["x"] }), data, links, [tie("d")])).toEqual(["x"]);
    expect(storeSlugs(person({ spokpayStores: [] }), data, links, [tie("d")])).toEqual([]);
    expect(storeSlugs(person({ listIds: ["creators"], spokpayStores: ["x"] }), data, none, [])).toEqual(["x"]);
  });
  it("a Blox Survivors card after the SpokPay ones; none without a link", async () => {
    const { bloxCard } = await import("../src/storecards.ts");
    expect(bloxCard(person())).toEqual([]);
    expect(bloxCard(person({ bloxSurvivors: "https://bloxsurvivors.com/p/ana" }))).toEqual([{ kind: "blox", slug: "", name: "Blox Survivors", url: "https://bloxsurvivors.com/p/ana", sub: "bloxsurvivors.com/p/ana", state: "", iconUrl: null }]);
  });
  it("Blox Survivors and Discord apart from the stores (not counted as one), in that order", async () => {
    const { splitCards } = await import("../src/storecards.ts");
    const a = { kind: "spokpay" as const, slug: "a" };
    const x = { kind: "blox" as const, slug: "" };
    const d = { kind: "discord" as const, slug: "" };
    expect(splitCards([d, a, x])).toEqual({ stores: [a], tabs: [x, d] });
    expect(splitCards([a, d])).toEqual({ stores: [a], tabs: [d] });
    expect(splitCards([x])).toEqual({ stores: [], tabs: [x] });
    const old: { kind?: string; slug: string } = { slug: "old" };
    expect(splitCards([old])).toEqual({ stores: [old], tabs: [] });
  });
});

describe("storesite", () => {
  it("a page's name and icon", async () => {
    const { sitePage, titleName, locationHost } = await import("../src/storesite.ts");
    expect(sitePage('<title>Bibi Shop | Robux e gamepasses no PIX</title><link rel="apple-touch-icon" href="/apple-icon.png"><link rel="icon" href="/icon.png" sizes="64x64">', "https://lojadabibi.com/")).toEqual({ name: "Bibi Shop", iconUrl: "https://lojadabibi.com/apple-icon.png" });
    expect(sitePage('<meta property="og:title" content="Clara &amp; Bou"><meta property="og:image" content="/brand/share.png">', "https://claraboustore.com/x")).toEqual({ name: "Clara & Bou", iconUrl: "https://claraboustore.com/brand/share.png" });
    expect(sitePage('<link rel="icon" href="http://x.com/i.png" sizes="512x512"><meta property="og:site_name" content="X">', "https://x.com/")).toEqual({ name: "X", iconUrl: null });
    expect(sitePage("<p>no head</p>", "https://x.com/")).toBe(null);
    expect(titleName("Shark Store — Robux")).toBe("Shark Store");
    expect(titleName("Loja-Top")).toBe("Loja-Top");
    expect(locationHost("https://www.sharkrobux.com/?utm_source=spokpay", "https://www.spokpay.com/shark-store")).toBe("sharkrobux.com");
    expect(locationHost(null, "https://www.spokpay.com/a")).toBe(null);
  });
});
