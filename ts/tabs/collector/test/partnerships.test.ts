// Partnerships: the rules (made-up creators shaped like real ones), what's kept, and the engine's checks. Nothing here
// goes online.
import { describe, expect, it, spyOn } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkDue, Collector, collectorRoute, type CollectorDeps } from "../engine.ts";
import { enrich, readLinkPages } from "../lib/enrich.ts";
import { checkPartnership, couponCode, effective, keepCheck, negated, parsePartnership, partnerLink, partnershipView, PARTNERSHIP_DAYS, PARTNERSHIP_RULES, refOf, referralLink, setManual, type LiveText, type Partnership, type VideoText } from "../lib/partnerships.ts";
import { seenOf, type Profile } from "../lib/social.ts";
import { exportRecord, exportText, migrate, type CreatorRecord } from "../lib/types.ts";
import { ytParseFeed } from "../lib/youtube.ts";
import { fakePersons } from "../persons-bridge.ts";
import { creatorDetail, creatorRow } from "../view.ts";

const NOW = Date.parse("2026-11-29T12:00:00Z");
const DAY = 86_400_000;
const ago = (d: number): string => new Date(NOW - d * DAY).toISOString();
const live = (o: Partial<LiveText> = {}): LiveText => ({ name: "Zeca Souza", handle: "@zecaplays", bio: "", bioRead: true, bioSource: "YouTube About", links: [], linksRead: true, pages: [], missedPages: [], videos: [], ...o });
const check = (o: Partial<LiveText>) => checkPartnership(live(o), NOW);
const bio = (t: string) => check({ bio: t });
const video = (text: string, days = 3, n = 1): VideoText => ({ url: `https://www.youtube.com/watch?v=v${n}`, title: `Video ${n}`, text, published_at: ago(days) });
const brief = (c: ReturnType<typeof check>) => [c.result, ...c.partners.map((p) => [p.name, p.coupon ?? "", p.ref ?? "", p.sure])];

describe("what is a partnership", () => {
  it("coupons: the code as written, the partner named beside it, else an unknown store", () => {
    expect(brief(bio("Usem meu cupom (Pipoca) abaixo para desconto na compra dos robux!!"))).toEqual(["found", ["Unknown store", "Pipoca", "", true]]);
    expect(brief(bio("Cupom: ZECA (5% OFF)\nRobux barato aqui👇"))).toEqual(["found", ["Unknown store", "ZECA", "", true]]);
    expect(brief(bio("🎫 (CUPOM: {ZECA} 5% OFF)"))).toEqual(["found", ["Unknown store", "ZECA", "", true]]);
    expect(brief(bio("🌴 Blox Paradise — Cupom ZEC = 5% OFF"))).toEqual(["found", ["Blox Paradise", "ZEC", "", true]]);
    expect(brief(check({ bio: "Cupom: ''ZECA5''", links: [{ label: "ROBUX PLANET", url: "https://discord.gg/abc" }] }))).toEqual(["found", ["ROBUX PLANET", "ZECA5", "", true]]);
    expect(["CUPOM 5% OFF: ZECA10", "cupom de 10% de desconto: ABC", "use ZECA5 no cupom", "código de desconto: XYZ", "Cupom ZECA PARA DESCONTOS"].map(couponCode)).toEqual(["ZECA10", "ABC", "ZECA5", "XYZ", "ZECA"]);
    expect(["cupom de desconto aqui", "cupom exclusivo no site", "resgate o código: 10KLIKES"].map(couponCode)).toEqual([null, null, null]);
  });

  it("referral links: the name as they write it, else the domain (never one made up)", () => {
    expect(brief(check({ links: [{ label: "ROBUX BARATO", url: "https://lojax.cc/robux/?ref=ZECA" }] }))).toEqual(["found", ["lojax.cc", "", "ZECA", true]]);
    expect(brief(bio("ROBUX BARATOS lojax.gg/?ref=zeca"))).toEqual(["found", ["lojax.gg", "", "zeca", true]]);
    expect(brief(check({ links: [{ label: "Sol Ronin (Cupom zec10)", url: "https://solronin.com.br/?ref=ZecaS" }] }))).toEqual(["found", ["Sol Ronin", "zec10", "ZecaS", true]]);
    expect(refOf("https://xbuux.gg/?f=zeca")).toBe("zeca");
    expect(refOf("https://somesite.com/?f=zeca")).toBeNull();
    expect(refOf("https://xbuxx.com/r/zeca")).toBe("zeca");
    expect(refOf("https://somephone.com/ref")).toBe("");
    expect(brief(check({ videos: [video("o link do jogo está aqui pra vocês\n\nhttps://some-game.com/refreg?youtuber=zeca")] }))).toEqual(["found", ["some-game.com", "", "zeca", true]]);
  });

  it("robux stores without a code: a site, or a Discord by its label", () => {
    expect(brief(check({ bio: "⬇️LINK ABAIXO PARA: Robux e Gamepass Barato 💫", links: [{ label: "CometaBuxx", url: "https://discord.gg/abc" }] }))).toEqual(["found", ["CometaBuxx", "", "", true]]);
    expect(brief(check({ links: [{ label: "XBuux (robux barato)", url: "https://discord.gg/abc" }] }))).toEqual(["found", ["XBuux", "", "", true]]);
    expect(brief(check({ links: [{ label: "Nuvem Store — sua loja de robux", url: "https://nuvemstore.com", source: "linktr.ee/z" }], pages: ["linktr.ee/z"] }))).toEqual(["found", ["Nuvem Store", "", "", true]]);
    expect(check({ links: [{ label: "Nuvem Store — sua loja de robux", url: "https://nuvemstore.com", source: "linktr.ee/z" }], pages: ["linktr.ee/z"] }).partners[0]!.evidence[0]).toMatchObject({ where: "page", source: "linktr.ee/z", url: "https://linktr.ee/z" });
  });

  it("videos: the partner, the code, the video's address and date", () => {
    const c = check({ videos: [video("💎 USE o cupom zeca5 na Mar Shop e garanta desconto em Robux!", 2)] });
    expect(brief(c)).toEqual(["found", ["Mar Shop", "zeca5", "", true]]);
    expect(c.partners[0]!.evidence[0]).toMatchObject({ where: "video", url: "https://www.youtube.com/watch?v=v1", date: ago(2), source: "Video 1" });
    expect(brief(check({ videos: [video("07:09 PARCERIA XBUUX (CUPOM: ZEC)")] }))).toEqual(["found", ["XBUUX", "ZEC", "", true]]);
    expect(brief(check({ videos: [video("💎COMPRE ROBUX MAIS BARATO NA SOLXS")] }))).toEqual(["found", ["SOLXS", "", "", true]]);
    expect(brief(check({ videos: [video("Este vídeo é patrocinado por Nave Games")] }))).toEqual(["found", ["Nave Games", "", "", true]]);
    expect(brief(check({ videos: [video("🔥 CUPOM 5% OFF: ZECA5\n🔗 https://solronin.com.br/?ref=Zeca")] }))).toEqual(["found", ["solronin.com.br", "ZECA5", "Zeca", true]]);
  });

  it("referrals after the #, an id with no code to show, and a promotion page (a link page's links lose their #)", () => {
    const u = "https://www.cloudphone.com/toc-page/promotion/#/r?partner_id=0d184caf-f12a-92b1-4bb5-bc0f0b11eead&invitation_code=zeca01";
    expect(refOf(u)).toBe("zeca01");
    expect(refOf("https://cloudphone.com/x/#/r?partner_id=0d184caf-f12a-92b1-4bb5-bc0f0b11eead")).toBe("");
    expect(refOf("https://cloudphone.com/toc-page/promotion")).toBe("");
    expect(refOf("https://www.roblox.com/communities/1/Zeca#!/store")).toBeNull();
    expect(refOf("https://zecasite.com/about#team")).toBeNull();
    expect(brief(check({ videos: [video(`🔥 Link CloudPhone: ${u}`)] }))).toEqual(["found", ["CloudPhone", "", "zeca01", true]]);
  });

  it("a value with the creator's name is a referral whatever the parameter, but not a search or a profile", () => {
    const who = { name: "Zeca Souza", handle: "@zecaplays" };
    expect(refOf("https://lojax.com.br/?pid=zecaplays", who)).toBe("zecaplays");
    expect(refOf("https://gamex.go.link/?adj_t=256af2su&adj_campaign=brzecaplays", who)).toBe("brzecaplays");
    expect(refOf("https://cloudx.net/app/sign-in?channelCode=kolsu&utm_medium=kol", who)).toBe("kolsu");
    for (const u of ["https://lolja.com.br/busca?q=zecaplays", "https://site.com/?user=zecaplays", "https://site.com/?pid=12345", "https://site.com/?pid=zecaplays&x=1".replace("pid", "name"), "https://www.youtube.com/watch?v=zecaplays"]) expect([u, refOf(u, who)]).toEqual([u, null]);
    expect(refOf("https://lojax.com.br/?pid=zecaplays")).toBeNull();
    const c = check({ videos: [video("Baixe agora GAMEX -\nhttps://gamex.go.link/?adj_campaign=brzecaplays")] });
    expect(brief(c)).toEqual(["found", ["GAMEX", "", "brzecaplays", true]]);
    expect(c.partners[0]!.evidence[0]!.text).toContain("/ Baixe agora GAMEX -");
    // two brands on the same link service are two
    expect(check({ videos: [video("https://aaa.go.link/?ref=z1\n\nhttps://bbb.go.link/?ref=z2")] }).partners).toHaveLength(2);
  });

  it("a Robux store named before its brackets, its link under it; an ad chapter is possible", () => {
    expect(brief(check({ videos: [video("CometaBuxx (só os robux baratão):\nhttps://discord.gg/abc")] }))).toEqual(["found", ["CometaBuxx", "", "", true]]);
    expect(brief(check({ videos: [video("00:00 - 01:39 Recado\n01:39 - 02:12 Publi\n02:12 - 02:44 Método")] }))).toEqual(["possible", ["Unknown brand", "", "", false]]);
    expect(check({ videos: [video("01:39 Publiquei um mapa novo")] }).result).toBe("none");
  });

  it("a bare código counts only with their name in it, beside a link out", () => {
    expect(brief(check({ videos: [video("▸  Cloudphone 4hrs Teste (Código: zeca1): https://bit.ly/4abc")] }))).toEqual(["found", ["Cloudphone", "zeca1", "", true]]);
    for (const t of ["Código: UPDATE5 https://bit.ly/4abc", "Código: zeca1", "Código: 10KLIKES https://www.roblox.com/games/1", "Epic Games: use o código ZECA https://bit.ly/4abc"]) expect([t, check({ videos: [video(t)] }).result]).toEqual([t, "none"]);
  });

  it("the store after a blank line when the coupon points down; the line that names it is quoted", () => {
    const c = check({ videos: [video('COMPRE GAMEPASS USANDO O CUPOM "Zeca" PARA GANHAR DESCONTO ⬇️\n\n🟣 Lua Store: https://discord.gg/abc')] });
    expect(brief(c)).toEqual(["found", ["Lua Store", "Zeca", "", true]]);
    expect(c.partners[0]!.evidence[0]!.text).toContain("/ 🟣 Lua Store: https://discord.gg/abc");
    const m = check({ videos: [video("Link do site da SolBucks: https://www.solbucks.com.br\nCupom: ZECA")] });
    expect(brief(m)).toEqual(["found", ["SolBucks", "ZECA", "", true]]);
    expect(m.partners[0]!.evidence[0]!.text).toBe("Cupom: ZECA / Link do site da SolBucks: https://www.solbucks.com.br");
    // a coupon that doesn't point down isn't the next paragraph's
    expect(brief(check({ videos: [video("Meu cupom: ZECA5\n\n🟣 Lua Store: https://discord.gg/abc")] }))[1]).toEqual(["Unknown store", "ZECA5", "", true]);
  });

  it("an official influencer's role is possible; Roblox's own isn't a brand", () => {
    expect(brief(bio("⭐Influencer oficial do Pet City! Roblox⭐"))).toEqual(["possible", ["Pet City", "", "", false]]);
    expect(check({ videos: [video("Sou influencer oficial verificada pelo @PlayPetCity")] }).partners[0]).toMatchObject({ name: "@PlayPetCity", why: "an official influencer, no sign it's paid" });
    expect(bio("Embaixadora da Nave Games").result).toBe("possible");
    for (const t of ["Criador oficial do Roblox", "Bem-vindos ao meu canal oficial"]) expect([t, bio(t).result]).toEqual([t, "none"]);
  });

  it("cheap Robux at a Discord nobody names is possible, in a video too", () => {
    expect(brief(check({ videos: [video("Robux acessível só aqui: https://discord.com/invite/abc")] }))).toEqual(["possible", ["Unknown store", "", "", false]]);
    expect(check({ videos: [video("nesse jogo dá pra ganhar robux barato")] }).result).toBe("none");
  });

  it("a short name and its domain in the same video are one partner; apart, or only alike, they aren't", () => {
    const v = "Compre robux na Cometa, barato!\nCUPOM: ZECA\nLink: https://cometabuxx.com/r/zeca";
    const one = check({ links: [{ label: "ROBUX BARATO", url: "https://cometabuxx.com/r/zeca" }], videos: [video(v)] });
    expect(one.partners).toHaveLength(1);
    expect(one.partners[0]).toMatchObject({ name: "Cometa", coupon: "ZECA", ref: "zeca" });
    expect(check({ videos: [video("COMPRE ROBUX BARATO NA LUNAR", 2, 1), video("cupom ZECA5 na Lunartec Store", 3, 2)] }).partners).toHaveLength(2);
  });

  it("possible: their own shop, a store with no sign of a deal, another creator, an ad that names nobody", () => {
    expect(check({ links: [{ label: "LOJA ZECA", url: "zecasouza.com.br" }] }).partners[0]).toMatchObject({ sure: false, why: "may be their own shop" });
    expect(check({ links: [{ label: "CAMISETAS", url: "https://www.merchhost.com.br/creators/zecaplays/" }, { label: "Merch", url: "https://shopx.com/zecaplays" }] }).result).toBe("possible");
    expect(check({ links: [{ label: "SOL STORE A MELHOR LOJINHA DO BRASIL", url: "https://discord.gg/abc" }] }).partners[0]).toMatchObject({ name: "SOL STORE", sure: false });
    expect(brief(check({ videos: [video("Vídeo em parceria com Bia Joga")] }))).toEqual(["possible", ["Bia Joga", "", "", false]]);
    expect(brief(check({ videos: [video("#robloxbr #publi")] }))).toEqual(["possible", ["Unknown brand", "", "", false]]);
    expect(brief(bio("Robux barato aqui👇"))).toEqual(["possible", ["Unknown store", "", "", false]]);
  });

  it("possible: their own page on a creators' site, in a link, the bio or a video; not its home page", () => {
    expect(brief(check({ links: [{ label: "✨ ROBUX de GRAÇA", url: "https://bloxcreator.com/Zeca" }], videos: [video("✨ BloxCreator: https://bloxcreator.com/Zeca")] }))).toEqual(["possible", ["BloxCreator", "", "", false]]);
    expect(brief(check({ links: [{ label: "Website", url: "https://rocute.com.br/Zeca" }] }))).toEqual(["possible", ["rocute.com.br", "", "", false]]);
    expect(check({ links: [{ label: "x", url: "https://bloxcreator.com" }] }).result).toBe("none");
    expect(referralLink("https://rocute.com.br/Zeca")).toBe(true);
  });
});

describe("what isn't one", () => {
  it("wanting partners, denials, creator codes, game codes", () => {
    for (const t of [
      "Contato para parcerias: zeca@mail.com",
      "parcerias: parceria.zeca@mail.com",
      "📩 publi.zeca@mail.com",
      "🤝 Parcerias: 👇",
      "Contato comercial: zeca@agenciax.com.br",
      "・ALERTA: Eu NÃO divulgo nenhum tipo de loja de robux ou coisa do tipo.",
      "Não tenho parceria com nenhuma loja",
      "This video is not sponsored by Acme",
      "Usem o star code “ZECAGAMER” quando forem comprar robux!",
      "StarCode → Zeca na compra de ROBUX OU PREMIUM!",
      "Use meu creator code ZECA na loja de itens",
      "✅ Segredos, bugs e códigos escondidos",
      "NOVOS CÓDIGOS: 10KLIKES, UPDATE5",
      "eu comprei a coroa e gastei robux para comprar essa coroa",
      "Inscreva-se no canal para ganhar Robux!",
    ])
      expect([t, bio(t).result]).toEqual([t, "none"]);
    expect(negated("Não esqueça de usar o cupom ZECA")).toBe(false);
    expect(bio("Não esqueça de usar o cupom ZECA!").partners[0]).toMatchObject({ coupon: "ZECA", sure: true });
  });

  it("Roblox's own links, marketplaces and courses, donations, link tools, agencies", () => {
    const links = [
      ["Meu perfil", "https://www.roblox.com/share?code=abc123&type=Profile"],
      ["Loja Roblox", "https://www.roblox.com/groups/1/Zeca#!/store"],
      ["Meu setup", "https://amzn.to/abc?ref=zeca"],
      ["Cupom Shopee: ZECA", "https://shopee.com.br/x?ref=zeca"],
      ["Meu curso", "https://pay.kiwify.com.br/abc?ref=zeca"],
      ["E-book", "https://zeca.hotmart.host/x"],
      ["Doe", "https://livepix.gg/zeca"],
      ["CONTATO", "zeca@agenciax.com.br"],
      ["Discord", "https://discord.gg/abc"],
      ["Blog", "https://blogdozeca.com.br"],
    ].map(([label, url]) => ({ label: label!, url: url! }));
    expect(brief(check({ links }))).toEqual(["none"]);
  });
});

describe("recency, merging, failed reads", () => {
  it(`only videos of the last ${PARTNERSHIP_DAYS} days count; kept evidence stops counting when it gets older`, () => {
    const line = "Cupom ZECA5 na Mar Shop";
    expect(check({ videos: [video(line, PARTNERSHIP_DAYS + 1)] })).toMatchObject({ result: "none", videos: 0 });
    expect(check({ videos: [{ ...video(line), published_at: null }] }).result).toBe("none");
    const c = check({ videos: [video(line, 10)] });
    expect(c.result).toBe("found");
    const later = NOW + PARTNERSHIP_DAYS * DAY;
    expect(effective(c, later)).toMatchObject({ result: "partial", partners: [] });
    expect(partnershipView({ auto: c }, later)).toMatchObject({ state: "partial", line: "Not fully checked", mark: "" });
    // the live bio's stays
    expect(effective(bio(line), later).result).toBe("found");
  });

  it("the same partner is one, with each place it was found", () => {
    const c = check({
      bio: "Cupom ZECA5 na Mar Shop",
      links: [{ label: "Robux barato", url: "https://marshop.gg/?ref=zeca" }],
      videos: [video("Cupom ZECA5 na Mar Shop", 2, 1), video("COMPRE ROBUX BARATO NA MAR SHOP", 5, 2), video("cupom OUTRO1 na Lua Store", 4, 3)],
    });
    expect(brief(c)).toEqual(["found", ["Mar Shop", "ZECA5", "zeca", true], ["Lua Store", "OUTRO1", "", true]]);
    expect(c.partners[0]!.evidence.map((e) => e.where)).toEqual(["bio", "link", "video", "video"]);
  });

  it("a read that failed is never 'none found'", () => {
    expect(check({ videos: null })).toMatchObject({ result: "partial", missed: ["videos"] });
    expect(check({ linksRead: false }).result).toBe("partial");
    expect(check({ bioRead: false, bio: null }).result).toBe("partial");
    expect(check({ missedPages: ["linktr.ee/z"] })).toMatchObject({ result: "partial", missed: ["linktr.ee/z"] });
    expect(check({ bio: "Cupom: ZECA5", videos: null })).toMatchObject({ result: "found", missed: ["videos"] });
    const none = keepCheck(undefined, null, "HTTP 429", NOW);
    expect(none.auto).toBeUndefined();
    expect(partnershipView(none, NOW)).toMatchObject({ state: "unchecked", line: "Not checked", mark: "" });
    expect(partnershipView(undefined, NOW)).toMatchObject({ state: "unchecked", sub: "" });
    expect(partnershipView({ auto: check({ videos: null }) }, NOW).sub).toContain("couldn't read their videos");
    const ok = partnershipView({ auto: check({ videos: [video("oi")] }) }, NOW);
    expect([ok.state, ok.line]).toEqual(["none", "None found"]);
    expect(ok.sub).toContain("1 video of the last 60 days · checked 29 Nov 2026");
  });

  it("a partial check doesn't replace one that knew more; a full one does", () => {
    const found = keepCheck(undefined, bio("Cupom: ZECA5"), "", NOW);
    const partial = keepCheck(found, checkPartnership(live({ videos: null }), NOW + DAY), "", NOW + DAY);
    expect(partial.auto).toEqual(found.auto!);
    expect(partial.tried_error).toBe("couldn't read videos");
    expect(partnershipView(partial, NOW + DAY).sub).toContain("not fully read since (tried 30 Nov 2026)");
    expect(keepCheck(partial, checkPartnership(live(), NOW + 2 * DAY), "", NOW + 2 * DAY)).toMatchObject({ auto: { result: "none" } });
  });

  it("link pages: refused, empty or too many are missed, and a host that refused isn't asked again", async () => {
    const asked: string[] = [];
    const refused = new Set<string>();
    const f = async (u: string) => {
      asked.push(u);
      return u.includes("beacons") ? new Response("no", { status: 429 }) : new Response(u.includes("empty") ? "<html></html>" : '<a href="https://lojax.gg/?ref=zeca">x</a>', { headers: { "content-type": "text/html" } });
    };
    const ctx = { fetch: f, sleep: async () => {}, refused };
    const l = (url: string) => ({ label: null, url });
    const r = await readLinkPages(ctx, [l("https://linktr.ee/z"), l("https://beacons.ai/z"), l("https://linktr.ee/empty"), l("https://solo.to/z")]);
    expect([r.pages, r.missedPages.sort()]).toEqual([["linktr.ee/z"], ["beacons.ai/z", "linktr.ee/empty", "solo.to/z"]]);
    expect([...refused]).toEqual(["beacons.ai"]);
    await readLinkPages(ctx, [l("https://beacons.ai/other")]);
    expect(asked.filter((u) => u.includes("beacons"))).toHaveLength(1);
    // what it linked was never opened
    expect(asked.some((u) => u.includes("lojax"))).toBe(false);
  });

  it("looking for an email never opens a referral", async () => {
    const asked: string[] = [];
    await enrich({ fetch: async (u) => (asked.push(u), new Response("", { status: 404 })), sleep: async () => {} }, { links: [{ label: "ROBUX BARATO", url: "https://lojax.cc/?ref=zeca" }, { label: "Site", url: "https://zeca.com.br" }], bio: null, bioSource: "x" });
    expect(asked).toEqual(["https://zeca.com.br/"].map((u) => u.replace(/\/$/, "")));
    expect([referralLink("https://bit.ly/x"), referralLink("https://amzn.to/x"), referralLink("https://lojadozeca.com.br", "Loja")]).toEqual([true, true, false]);
  });

  it("each platform's words: YouTube's feed descriptions, TikTok's captions, Instagram's as read", () => {
    const f = ytParseFeed("<feed><entry><yt:videoId>abc</yt:videoId><title>Oi</title><published>2026-11-20T00:00:00Z</published><media:description>Cupom ZECA5 &amp; mais</media:description></entry></feed>");
    expect(f.texts).toEqual([{ url: "https://www.youtube.com/watch?v=abc", title: "Oi", text: "Cupom ZECA5 & mais", published_at: "2026-11-20T00:00:00Z" }]);
    expect(f.videos[0]).not.toHaveProperty("text");
    const p = { platform: "tiktok", recent: [] } as unknown as Profile;
    expect(seenOf(p)).toEqual({ texts: null, linksRead: true });
    expect(seenOf({ ...p, texts: [], linksRead: false })).toEqual({ texts: [], linksRead: false });
    expect(seenOf({ ...p, platform: "instagram", recent: [{ video_id: "1", title: "Cupom: Z5", url: "u", thumbnail_url: null, published_at: null, view_count: null, is_short: true }] }).texts).toHaveLength(1);
  });
});

const lead = (id: string, over: Partial<CreatorRecord> = {}): CreatorRecord => ({
  platform: "youtube", platform_id: id, name: `Lead ${id}`, handle: `@${id}`, profile_url: `https://www.youtube.com/@${id}`, avatar_url: null,
  subscriber_count: 1000, video_count: 1, view_count: 5, description: "oi", links: [], country: "Brazil", discovered_via: "q", captured_at: "2026-11-01T00:00:00Z",
  recent_videos: [{ video_id: "v", title: "t", url: "u", thumbnail_url: null, published_at: "2026-11-01T00:00:00Z", view_count: 1, is_short: false }],
  note: `note ${id}`, contacts: [], ...over,
});
/** A fake YouTube: every channel's feed has one video now, with `text`; `fail` may throw. */
const fakeYt = (text: string, calls: string[], fail?: (id: string, what: string) => void) => ({
  search: async () => ({}),
  continuation: async () => null,
  feed: async (id: string) => {
    calls.push(`feed ${id}`);
    fail?.(id, "feed");
    return { newest: Date.now(), videos: [], texts: [{ url: "https://www.youtube.com/watch?v=x", title: "X", text, published_at: new Date().toISOString() }] };
  },
  about: async (id: string) => {
    calls.push(`about ${id}`);
    fail?.(id, "about");
    return { name: "New name", handle: "@new", profileUrl: null, avatarUrl: null, subscribers: 999, videos: 9, views: 9, description: "live bio", country: null, links: [] };
  },
});
function open(creators: CreatorRecord[], over: Partial<CollectorDeps>, dir = mkdtempSync(join(tmpdir(), "partnerships-"))): { c: Collector; dir: string } {
  if (creators.length) writeFileSync(join(dir, "state.json"), JSON.stringify({ v: 2, settings: {}, creators, seen: [], run: null, log: [], runs: [] }));
  return { dir, c: new Collector(dir, { offline: false, changed: () => {}, log: () => {}, persons: fakePersons(), sleep: async () => {}, fetch: async () => new Response("", { status: 404 }), ...over }) };
}
const of = (c: Collector, id: string): CreatorRecord => c.data.creators.find((x) => x.platform_id === id)!;

describe("the engine's checks", () => {
  it("the background check reads Available, Sent and Approved once each, only their partnership; a restart continues it", async () => {
    const calls: string[] = [];
    const leads = [lead("app", { approved: { at: "2026-11-02T00:00:00Z", to: "list", person: null } }), lead("ava"), lead("res", { restricted: true }), lead("sent", { contacted: { at: "2026-11-03T00:00:00Z", via: "gmail", to: "x", person: null } }), lead("ig", { platform: "instagram" }), lead("man", { partnership: { manual: { value: "none", at: ago(1) } } })];
    const { c, dir } = open(leads, { youtube: fakeYt("Cupom ZECA5 na Mar Shop", calls) as never });
    const before = JSON.parse(JSON.stringify(c.data.creators)) as CreatorRecord[];
    await c.checkOlderLeads();
    expect(calls).toEqual(["feed ava", "about ava", "feed sent", "about sent", "feed app", "about app"]);
    for (const b of before) {
      const { partnership, ...rest } = of(c, b.platform_id);
      const { partnership: was, ...old } = b;
      expect(rest).toEqual(old);
      expect(partnership?.auto?.partners[0]?.name ?? "").toBe(["ava", "sent", "app"].includes(b.platform_id) ? "Mar Shop" : "");
      if (was) expect(partnership).toEqual(was);
    }
    expect(c.data.partnershipSweep?.doneRules).toBe(PARTNERSHIP_RULES);
    await c.flush();
    const again = open([], { youtube: fakeYt("", calls) as never }, dir).c;
    expect(of(again, "ava").partnership).toEqual(of(c, "ava").partnership!);
    await again.checkOlderLeads();
    expect(calls).toHaveLength(6);
  });

  it("the background check is YouTube's only: unchecked TikTok leads are never read, nor after a reload past TikTok's rest", async () => {
    const calls: string[] = [];
    const tiktok = { profile: async (h: string) => (calls.push(`tiktok ${h}`), Promise.reject(new Error("no"))), async *discover() {} };
    const over = { youtube: fakeYt("", calls) as never, tiktok: tiktok as never, fetch: async (u: string) => (calls.push(`page ${u}`), new Response("", { status: 404 })) };
    const links = [{ label: null, url: "https://linktr.ee/t" }];
    const tt = [
      lead("t1", { platform: "tiktok", links }),
      lead("t2", { platform: "tiktok", links, contacted: { at: "2026-11-03T00:00:00Z", via: "gmail", to: "x", person: null } }),
      lead("t3", { platform: "tiktok", links, approved: { at: "2026-11-02T00:00:00Z", to: "list", person: null } }),
    ];
    const { c, dir } = open([...tt, lead("y")], over);
    expect(c.restFrom({ platform: "tiktok", until: new Date(Date.now() + DAY / 2).toISOString(), why: "403" })).toBeNull();
    const timers = spyOn(globalThis, "setTimeout");
    const longTimers = (): number => timers.mock.calls.filter((x) => Number(x[1]) >= 60_000).length;
    const untouched = (x: Collector): void => {
      expect(x.data.partnershipSweep!.doneRules).toBe(PARTNERSHIP_RULES);
      for (const t of tt) {
        expect(of(x, t.platform_id).partnership).toBeUndefined();
        expect(partnershipView(of(x, t.platform_id).partnership)).toMatchObject({ state: "unchecked", line: "Not checked" });
      }
      expect(calls).toEqual(["feed y", "about y"]);
      expect(longTimers()).toBe(0);
    };
    try {
      await c.checkOlderLeads();
      untouched(c);
      await c.flush();
      // the rest is over, both with the check done and with it not (as saved before it was YouTube's only)
      const file = join(dir, "state.json");
      for (const doneRules of [PARTNERSHIP_RULES, 0]) {
        const saved = JSON.parse(readFileSync(file, "utf8"));
        saved.partnershipSweep.doneRules = doneRules;
        saved.partnershipSweep.rest.tiktok.until = new Date(Date.now() - DAY).toISOString();
        writeFileSync(file, JSON.stringify(saved));
        const again = open([], over, dir).c;
        expect(again.data.partnershipSweep!.doneRules).toBe(doneRules);
        await again.checkOlderLeads();
        untouched(again);
        await again.flush();
      }
    } finally {
      timers.mockRestore();
    }
  });

  it("a rest told by hand, before anything was read: nothing is asked there, the rest is read, and it's kept", async () => {
    const calls: string[] = [];
    const tiktok = { profile: async (h: string) => (calls.push(`tiktok ${h}`), Promise.reject(new Error("no"))), async *discover() {} };
    const { c, dir } = open([lead("t1", { platform: "tiktok" }), lead("y")], { youtube: fakeYt("", calls) as never, tiktok: tiktok as never });
    const post = (body: unknown) => collectorRoute(c, { method: "POST", path: ["v1", "collector", "partnership-rest"], query: [], body, token: "", device: "", global: false } as never);
    const until = new Date(Date.now() + DAY - 60_000).toISOString();
    for (const bad of [{ platform: "instagram", until }, { platform: "tiktok" }, { platform: "tiktok", until: new Date(Date.now() - DAY).toISOString() }, { platform: "tiktok", until: new Date(Date.now() + 2 * DAY).toISOString() }]) expect((await post(bad))!.status).toBe(400);
    expect((await post({ platform: "tiktok", until, why: "403" }))!.status).toBe(200);
    expect((await post({ platform: "tiktok", until: new Date(Date.now() + 5000).toISOString() }))!.status).toBe(200);
    expect(c.data.partnershipSweep!.rest!.tiktok).toEqual({ until, times: 1, why: "403" });
    await c.checkOlderLeads();
    expect(calls).toEqual(["feed y", "about y"]);
    expect(c.data.partnershipSweep!.doneRules).toBe(PARTNERSHIP_RULES);
    expect(partnershipView(of(c, "t1").partnership)).toMatchObject({ state: "unchecked", line: "Not checked" });
    await c.flush();
    expect(open([], {}, dir).c.data.partnershipSweep!.rest!.tiktok).toEqual({ until, times: 1, why: "403" });
  });

  it("while a platform rests: an opening detail isn't checked (its link pages neither), an old 'none' isn't said", async () => {
    const calls: string[] = [];
    const pages: string[] = [];
    const profile = { platform: "tiktok", platform_id: "1", name: "n", handle: "@n", profile_url: "", avatar_url: null, followers: 5, posts: 1, likes: 1, bio: "Cupom: LIVE5", links: [{ label: null, url: "https://linktr.ee/n" }], email: null, country: null, last_post_at: null, recent: [], texts: [], private: false, precision: "exact" };
    const tiktok = { profile: async (h: string) => (calls.push(h), profile), async *discover() {} };
    const oldNone: Partnership = { auto: { ...check({}), at: ago(15) }, tried_at: ago(15), tried_rules: PARTNERSHIP_RULES };
    const { c } = open([lead("full", { platform: "tiktok", partnership: oldNone }), lead("gaps", { platform: "tiktok", handle: "@gaps", description: null })], { tiktok: tiktok as never, fetch: async (u) => (pages.push(u), new Response("", { status: 404 })) });
    expect(c.restFrom({ platform: "tiktok", until: new Date(Date.now() + DAY / 2).toISOString() })).toBeNull();
    // due whatever the PC's clock says
    of(c, "full").partnership = { ...oldNone, tried_at: new Date(Date.now() - 15 * DAY).toISOString(), auto: { ...oldNone.auto!, at: new Date(Date.now() - 15 * DAY).toISOString() } };
    expect(checkDue(of(c, "full"))).toBe(true);
    expect(await c.fill("tiktok:full")).toBe(false);
    expect(calls).toEqual([]);
    expect(partnershipView(of(c, "full").partnership).state).toBe("unchecked");
    expect(partnershipView(oldNone, NOW)).toMatchObject({ state: "unchecked", line: "Not checked", sub: "not since 14 Nov 2026" });
    // what the detail always filled is still filled, with no check and no page opened for one
    expect(await c.fill("tiktok:gaps")).toBe(true);
    expect([calls, pages.filter((u) => u.includes("linktr.ee")), of(c, "gaps").description, of(c, "gaps").partnership]).toEqual([["gaps"], [], "Cupom: LIVE5", undefined]);
    // a fresh 'none' is still one
    expect(partnershipView({ auto: { ...check({}), at: ago(13) } }, NOW).state).toBe("none");
  });

  it("while a platform rests: a run the user starts goes on as ever, its new leads checked with no read of their own", async () => {
    const asked = async (rest: boolean): Promise<[string[], CreatorRecord[]]> => {
      const calls: string[] = [];
      const tiktok = {
        profile: async (h: string) => {
          calls.push(`profile ${h}`);
          return { platform: "tiktok", platform_id: `id-${h}`, name: h, handle: `@${h}`, profile_url: `https://www.tiktok.com/@${h}`, avatar_url: null, followers: 5, posts: 1, likes: 1, bio: "oi", links: [], email: null, country: null, last_post_at: new Date().toISOString(), recent: [], private: false, precision: "exact", ...(h === "ana" ? { texts: [] } : {}) };
        },
        madeIn: async (u: string) => (calls.push(`video ${u}`), "BR"),
        async *discover() {
          yield ["ana", "bia"].map((handle) => ({ handle, pt: "clear", videoUrl: `https://www.tiktok.com/@${handle}/video/1` }));
        },
      };
      const { c } = open([], { tiktok: tiktok as never, fetch: async (u) => (calls.push(`page ${u}`), new Response("", { status: 404 })) });
      if (rest) expect(c.restFrom({ platform: "tiktok", until: new Date(Date.now() + DAY / 2).toISOString() })).toBeNull();
      c.setSettings({ platform: "tiktok", query: "x" });
      expect(c.start()).toBeNull();
      await c.settled();
      return [calls, c.data.creators];
    };
    const [resting, leads] = await asked(true);
    expect(resting).toEqual((await asked(false))[0]);
    expect(resting).toEqual(["ana", "bia"].flatMap((h) => [`video https://www.tiktok.com/@${h}/video/1`, `profile ${h}`]));
    // what the run itself couldn't read (bia's captions) isn't "none"
    expect(leads.map((x) => x.partnership?.auto?.result)).toEqual(["none", "partial"]);
  });

  it("cut short by Hub closing: that lead isn't marked, the next start goes on from it", async () => {
    const calls: string[] = [];
    const ref: { c?: Collector } = {};
    const { c, dir } = open([lead("a"), lead("b")], { youtube: fakeYt("", calls, (id, what) => (id === "b" && what === "about" ? ref.c!.dispose() : undefined)) as never });
    ref.c = c;
    await c.checkOlderLeads();
    expect([of(c, "a").partnership?.auto?.result, of(c, "b").partnership]).toEqual(["none", undefined]);
    await c.flush();
    calls.length = 0;
    const again = open([], { youtube: fakeYt("", calls) as never }, dir).c;
    await again.checkOlderLeads();
    expect(calls).toEqual(["feed b", "about b"]);
  });

  it("a refusal stops that platform at once and isn't 'none'; a restart doesn't ask again that day", async () => {
    const calls: string[] = [];
    const no = () => {
      throw new Error("feed HTTP 429");
    };
    const { c, dir } = open([lead("a"), lead("b"), lead("d")], { youtube: fakeYt("", calls, no) as never });
    await c.checkOlderLeads();
    expect(calls).toEqual(["feed a"]);
    expect(of(c, "a").partnership).toMatchObject({ tried_error: "feed HTTP 429" });
    expect(of(c, "a").partnership?.auto).toBeUndefined();
    expect(c.data.partnershipSweep).toMatchObject({ doneRules: 0, rest: { youtube: { times: 1 } } });
    await c.flush();
    const again = open([], { youtube: fakeYt("", calls) as never }, dir).c;
    await again.checkOlderLeads();
    await again.fill("youtube:b");
    expect(calls).toEqual(["feed a"]);
    // the day after, the ones left are read
    again.data.partnershipSweep!.rest!.youtube!.until = new Date(Date.now() - 1).toISOString();
    await again.checkOlderLeads();
    expect(again.data.creators.map((x) => x.partnership?.auto?.result)).toEqual(["none", "none", "none"]);
    // refused three times: not any more
    again.data.partnershipSweep = { doneRules: 0, rest: { youtube: { until: new Date(0).toISOString(), times: 3, why: "" } } };
    for (const x of again.data.creators) delete x.partnership;
    calls.length = 0;
    await again.checkOlderLeads();
    expect(calls).toEqual([]);
  });

  it("three reads in a row that fail rest the platform too, those leads still to be read; a partial read is kept as one", async () => {
    const calls: string[] = [];
    const { c } = open(["a", "b", "d", "e"].map((x) => lead(x)), { youtube: fakeYt("", calls, (_id, what) => { if (what === "about") throw new Error("could not read channel data"); }) as never });
    await c.checkOlderLeads();
    expect(calls.filter((x) => x.startsWith("feed"))).toEqual(["feed a", "feed b", "feed d"]);
    expect(of(c, "a").partnership).toMatchObject({ auto: { result: "partial", missed: ["bio", "links"] } });
    expect(of(c, "a").partnership?.tried_rules).toBeUndefined();
  });

  it("waits for a run, then goes on", async () => {
    const calls: string[] = [];
    let release = (): void => {};
    const gate = new Promise<void>((r) => (release = r));
    const yt = { ...fakeYt("", calls), search: async () => (await gate, {}) };
    const { c } = open([lead("a")], { youtube: yt as never });
    c.setSettings({ platform: "youtube", query: "x" });
    expect(c.start()).toBeNull();
    const sweep = c.checkOlderLeads();
    await Bun.sleep(5);
    expect(calls).toEqual([]);
    release();
    await sweep;
    expect(calls).toEqual(["feed a", "about a"]);
  });

  it("opening the detail checks when due (not again that day), from the live words and not the typed ones", async () => {
    const calls: string[] = [];
    const { c } = open([lead("a", { description: "Cupom: TYPED5", links: [{ label: "x", url: "https://lojax.gg/?ref=typed" }], edited: ["description", "links"] })], { youtube: fakeYt("Cupom LIVE5 na Mar Shop", calls) as never });
    expect(await c.fill("youtube:a")).toBe(true);
    expect(of(c, "a")).toMatchObject({ description: "Cupom: TYPED5", subscriber_count: 1000, name: "Lead a", note: "note a" });
    expect(of(c, "a").partnership!.auto!.partners.map((p) => [p.name, p.coupon])).toEqual([["Mar Shop", "LIVE5"]]);
    expect(await c.fill("youtube:a")).toBe(false);
    expect(calls).toHaveLength(2);
    const old = lead("z", { partnership: { tried_at: ago(15), tried_rules: PARTNERSHIP_RULES, auto: { ...check({}), at: ago(15) } } });
    expect([checkDue(old, NOW), checkDue({ ...old, partnership: { ...old.partnership, manual: { value: "yes", at: ago(1) } } }, NOW)]).toEqual([true, false]);
    expect(checkDue({ ...old, partnership: { tried_at: ago(3), tried_rules: PARTNERSHIP_RULES, auto: { ...check({}), at: ago(3) } } }, NOW)).toBe(false);
  });

  it("Instagram is never read just for a check", async () => {
    let reads = 0;
    const { c, dir } = open([lead("i", { platform: "instagram" })], {});
    writeFileSync(join(dir, "sessions.json"), JSON.stringify({ instagram: { cookie: "sessionid=made-up-for-this-test", savedAt: 1, account: "x" } }));
    const again = open([], { instagram: () => ({ profile: async () => (reads++, Promise.reject(new Error("no"))), async *discover() {}, whoami: async () => null }) as never }, dir).c;
    expect(await again.fill("instagram:i")).toBe(false);
    expect([reads, c.data.creators.length]).toEqual([0, 1]);
  });

  it("set by hand: wins over every check, shows as theirs, survives a restart, and goes back to automatic", async () => {
    const { c, dir } = open([lead("a")], { youtube: fakeYt("Cupom ZECA5 na Mar Shop", []) as never });
    const post = (body: unknown) => collectorRoute(c, { method: "POST", path: ["v1", "collector", "partnership"], query: [], body, token: "", device: "", global: false } as never);
    await c.fill("youtube:a");
    expect((await post({ id: "youtube:a", value: "yes", name: "  Sol   Store " }))!.body).toMatchObject({ partner: "Partner: Sol Store", partnerTone: "found", partners: ["Sol Store"], note: "note a", partnership: { line: "Partner: Sol Store", manual: "yes" } });
    expect(partnershipView(of(c, "a").partnership).sub).toStartWith("set by you");
    of(c, "a").partnership = keepCheck(of(c, "a").partnership, check({}), "");
    expect(partnershipView(of(c, "a").partnership).line).toBe("Partner: Sol Store");
    await c.flush();
    expect(of(open([], {}, dir).c, "a").partnership).toEqual(of(c, "a").partnership!);
    expect((await post({ id: "youtube:a", value: "none" }))!.body).toMatchObject({ partner: "", partnerTone: "", partnership: { state: "none", line: "No partner" } });
    expect((await post({ id: "youtube:a", value: "auto" }))!.body).toMatchObject({ partnership: { manual: "", line: "None found" } });
    expect((await post({ id: "youtube:a", value: "maybe" }))!.status).toBe(400);
    expect(setManual(undefined, "yes", "")).toMatchObject({ manual: { value: "yes" } });
    expect(of(c, "a").note).toBe("note a");
  });
});

describe("kept and shown", () => {
  const p: Partnership = { auto: bio("Cupom: ZECA5"), tried_at: ago(0), tried_rules: 1 };

  it("older state loads unchanged, a bad value is dropped, the export is the same with or without it", () => {
    const old = lead("a");
    expect(migrate({ creators: [old] }).creators[0]).toEqual(old);
    expect(migrate({ creators: [old] })).not.toHaveProperty("partnershipSweep");
    expect(migrate({ creators: [{ ...old, partnership: p }] }).creators[0]!.partnership).toEqual(p);
    for (const bad of ["x", 3, [], { auto: { result: "found", at: ago(1), partners: [] } }, { manual: { value: "maybe" } }]) expect(migrate({ creators: [{ ...old, partnership: bad }] }).creators[0]).not.toHaveProperty("partnership");
    expect(parsePartnership({ auto: { result: "odd" }, manual: { value: "yes", at: ago(1) } })).toEqual({ manual: { value: "yes", at: ago(1) } });
    expect(JSON.stringify(exportRecord({ ...old, partnership: p }))).toBe(JSON.stringify(exportRecord(old)));
    const d = migrate({ creators: [{ ...old, partnership: p }] });
    expect(exportText(d)).toBe(exportText(migrate({ creators: [old] })));
    expect(exportText(d)).not.toContain("partnership");
  });

  it("a card's mark only for found and possible; the detail's evidence opens its video", () => {
    const row = (x?: Partnership) => creatorRow(lead("a", x ? { partnership: x } : {}), () => null, NOW);
    expect([row(p).partner, row(p).partnerTone]).toEqual(["Partner: Unknown store", "found"]);
    expect([row({ auto: bio("Robux barato aqui") }).partnerTone, row({ auto: bio("") }).partner, row().partner, row({ auto: check({ videos: null }) }).partner]).toEqual(["possible", "", "", ""]);
    const d = creatorDetail(lead("a", { partnership: { auto: check({ videos: [video("Cupom ZECA5 na Mar Shop", 2)] }) } }), () => null, NOW);
    expect(d.partnership).toMatchObject({ line: "Partner: Mar Shop (coupon ZECA5)", sub: "in a video, 27 Nov 2026 · checked 29 Nov 2026" });
    expect(d.partnership.evidence[0]!.url).toBe("https://www.youtube.com/watch?v=v1");
  });
});

describe("the partnership's link", () => {
  const ev = (text: string, where: "bio" | "link" | "page" | "video" = "link", url?: string) => ({ where, source: "their links", text, ...(url ? { url } : {}) });
  it("the URL found, its path kept; else the domain; else the name alone", () => {
    expect(partnerLink({ name: "bloxcreator.com", sure: false, evidence: [ev("🤑 Robux https://bloxcreator.com/APELAOJOGUECOMIGOROUBEUMBRAINROT")] })).toEqual({ text: "bloxcreator.com/APELAOJOGUECOMIGOROUBEUMBRAINROT", url: "https://bloxcreator.com/APELAOJOGUECOMIGOROUBEUMBRAINROT" });
    // the partner's own link over the video's other links, never the video itself
    expect(partnerLink({ name: "Rox Store", sure: true, evidence: [ev("meu insta instagram.com/zeca e loja roxstore.cc/?ref=zeca", "video", "https://www.youtube.com/watch?v=v1")] }).url).toBe("https://roxstore.cc/?ref=zeca");
    expect(partnerLink({ name: "rreze.com.br", sure: false, evidence: [ev("Cupom ZECA", "bio")] })).toEqual({ text: "rreze.com.br", url: "https://rreze.com.br" });
    expect(partnerLink({ name: "Unknown store", sure: true, evidence: [ev("Cupom ZECA", "bio")] })).toEqual({ text: "Unknown store", url: "" });
  });
  it("is all the view's links hold, for each partner shown", () => {
    const v = partnershipView({ auto: check({ videos: [video("Cupom ZECA5 na Mar Shop marshop.com.br/zeca", 2)] }) }, NOW);
    expect(v.links).toEqual([{ text: "marshop.com.br/zeca", url: "https://marshop.com.br/zeca" }]);
    expect(partnershipView(setManual(undefined, "yes", "Sol Store", NOW)!, NOW).links).toEqual([{ text: "Sol Store", url: "" }]);
    expect(partnershipView(setManual(undefined, "none", "", NOW)!, NOW).links).toEqual([]);
  });
});
