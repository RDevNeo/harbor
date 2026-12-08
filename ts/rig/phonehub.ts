// A hub with made-up data for the phone app's screenshots (scripts/boat/phoneshot, on a boat.dev
// sandbox): `bun rig/phonehub.ts DIR PORT TOKEN` seeds DIR (projects, chats with every kind of
// card, a lead with its team; Persons' made-up stores and people) and serves the phone API on 127.0.0.1:PORT, taking TOKEN, until
// killed. Prints "phonehub ready <port>" and a JSON line of the chats' gids once it listens.
// A Discord captcha waits in one chat (gid CAPTCHA_GID, `--screen chat:<it>`) at hCaptcha's
// challenge stage: a made-up picture drawn here, answered by this file in front of the hub (the
// hub itself runs on PORT+1; everything else goes through to it as it is).
// Nothing here is anyone's real data, and it never reaches the network: no mesh, discovery,
// account, updates or webhooks, and no agent turn starts (none is asked for).
import { copyFileSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeCollectorFixture } from "./collector-fixture.ts";
import { writeSampleFiles } from "./files-fixture.ts";
import sharp from "sharp";

const [dir, portArg, token] = process.argv.slice(2);
if (dir === undefined || portArg === undefined || token === undefined) {
  console.error("usage: bun rig/phonehub.ts DIR PORT TOKEN");
  process.exit(2);
}
const port = Number(portArg);
Object.assign(process.env, {
  HOME: join(dir, "home"),
  XDG_DATA_HOME: join(dir, "data"),
  XDG_STATE_HOME: join(dir, "state"),
  XDG_CACHE_HOME: join(dir, "cache"),
  XDG_CONFIG_HOME: join(dir, "config"),
  XDG_RUNTIME_DIR: join(dir, "run"),
  HARBOR_SOCK: join(dir, "run", "harbor.sock"),
  HARBOR_LISTEN: "127.0.0.1",
  HARBOR_NO_DISCOVERY: "1",
  HARBOR_TEST_NO_SIGNIN: "1",
  // The PC's name as the phone shows it: a made-up one, not the machine's.
  HARBOR_MESH_ID: "pc:rig-pc",
  HARBOR_MESH_NAME: "rig-pc",
  // WhatsApp with no WhatsApp: unlinked, and Link / Get a code show a made-up QR and code.
  HARBOR_FAKE_WHATSAPP: "rig",
  // The workspace's other PCs' accounts in the account pickers (meshaccounts.ts): the Laptop on, with its owner's
  // OpenCode; a Tower that is off, with Codex.
  // The Desk, on with Claude, takes over a chat of the Tower while that is off (failover.ts).
  HARBOR_FAKE_PEERS: "pc:laptop=Laptop:9000@Dana_Reyes+opencode,pc:tower=Tower:4000@Dario_Reis+codex!off,pc:desk=Desk:12000@Dana_Reyes",
  // Persons (`--screen persons`): made-up stores and people below, no connections, nothing read from the network.
  HUB_PERSONS_DIR: join(dir, "persons"),
  HUB_PERSONS_OFFLINE: "1",
  // SpokPay's people's store chats with a mock (spokpay-chat-mock.ts): nothing reaches SpokPay
  HUB_SPOKPAY_MOCK: "1",
  // Settings › Connections' made-up registry (below), read only
  HUB_CONNECTIONS_DIR: join(dir, "persons", "connections"),
});
for (const d of ["home", "run", "state", "data", "cache", "config", "persons"]) mkdirSync(join(dir, d), { recursive: true, mode: 0o700 });
{
  const at = "2026-11-20T10:00:00.000Z";
  const person = (id: string, name: string, x: Record<string, unknown>) => ({ id, name, discordId: "", storeIds: [], listIds: [], createdAt: at, updatedAt: at, ...x });
  writeFileSync(join(dir, "persons", "data.json"), JSON.stringify({
    version: 8,
    updatedAt: at,
    readSince: at,
    stores: [{ id: "s1", name: "Loja Aurora", color: "#3b82f6", ownerId: "p1" }, { id: "s2", name: "Bella Moda", color: "#10b981", ownerId: "p4" }, { id: "s3", name: "Casa Verde", color: "#f59e0b" }],
    lists: [{ id: "creators", name: "Creators", accountId: "gmail" }, { id: "spokpay", name: "SpokPay", accountId: "spokpay" }],
    people: [
      // her deal is the Details drawer's Partnership card (`--screen persons:ana`); Bruno has none ("Set a deal")
      person("p1", "Ana Souza", { discordId: "100000000000000001", storeIds: ["s1"], partnership: { kind: "fixed", amount: 500, every: "week" } }),
      person("p2", "Bruno Lima", { discordId: "100000000000000002", storeIds: ["s1"] }),
      person("p4", "Diego Rocha", { discordId: "100000000000000004", storeIds: ["s2"] }),
      person("p5", "Elisa Prado", { email: "elisa@example.com", listIds: ["creators"] }),
      person("p6", "Felipe Costa", { email: "felipe@example.com", listIds: ["creators"] }),
      // a creator reached on TikTok: their TikTok profile among their socials is their TikTok chat (`--screen persons:lia`)
      person("p10", "Lia Dias", { listIds: ["creators"], socials: ["https://www.tiktok.com/@lia.dias"] }),
      // a creator reached on Instagram: their Instagram profile among their socials is their Instagram chat (`--screen persons:rafa`)
      person("p11", "Rafa Melo", { listIds: ["creators"], socials: ["https://www.instagram.com/rafa.melo.art/"] }),
      // SpokPay: a Client and two Leads (none = a Lead)
      person("p7", "Gabi Torres", { discordId: "100000000000000007", listIds: ["spokpay"], spokpayGroup: "clients", spokpayStores: ["gabi-store"], notes: "C-7 · gabi-store, gabi-fruits, gabi-pets, gabi-games, gabi-gifts · active" }),
      person("p8", "Hugo Martins", { email: "hugo@example.com", listIds: ["spokpay"], spokpayGroup: "leads" }),
      person("p9", "Iara Nunes", { email: "iara@example.com", listIds: ["spokpay"] }),
      // a Client whose store is set by its own site (Edit person), also in a store: SEND ON has their Discord chats and
      // their store's SpokPay chat (the site's store is known: spokpay-stores.json below) (`--screen persons:ulisses`)
      person("p12", "Ulisses Freitas", { discordId: "100000000000000012", storeIds: ["s3"], listIds: ["spokpay"], spokpayGroup: "clients", spokpayStores: ["https://larpbux.example/"] }),
      // in Personal, a DM with each of two Discord accounts (mara_lind's and mara_shop's): two conversations, the one
      // picked shows; mara_shop's is picked, mara_lind's has one unread (`--screen persons:yago`, `persons:yago-lind`)
      person("p13", "Yago Alves", { discordId: "100000000000000013", listIds: ["personal"], via: "rig-discord-shop:100000000000000013", seen: { "stores:100000000000000013": "2026-12-04T10:00:00.000Z", "rig-discord-shop:100000000000000013": "2026-12-05T12:00:00.000Z" } }),
    ],
  }));
  // the store cards' kept answers: Ulisses's site is SpokPay's store larp-store
  writeFileSync(join(dir, "persons", "spokpay-stores.json"), JSON.stringify({ sites: { "larpbux.example": { at: Date.now(), v: "larp-store" } } }));
  // Ana's Discord chat (from the Stores connection's cache, offline): replies to a message further up (a tap on the
  // quote scrolls there and flashes it) and to one that isn't in the chat ("Original message not available").
  writeFileSync(join(dir, "persons", "connections.json"), JSON.stringify({ version: 1, connections: [{ id: "stores", kind: "discord", section: "stores" }] }));
  // Settings › Connections (`--screen settings`, scrolled down): made-up logins of every kind, the Stores one being the
  // one above; how each is comes from RIG_STATUS below (nothing signs in).
  const acc = (id: string, kind: string, value: string, username: string | undefined, owner: Record<string, string> = { who: "me" }) => ({ id, rev: 1, kind, label: null, identity: { value, ...(username ? { username } : {}) }, owner });
  const rt = (id: string, account: string, kind: string) => ({ id, rev: 1, account, kind, type: kind === "discord" ? "none" : "local", host: "", instance: null, secret: kind === "discord" ? null : `persons/rig/${id}`, aliases: [] });
  mkdirSync(join(dir, "persons", "connections"), { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, "persons", "connections", "registry.json"), JSON.stringify({
    version: 1,
    rev: 1,
    accounts: [
      acc("acc_rig_d1", "discord", "900000000000000009", "mara_lind"),
      acc("acc_rig_d2", "discord", "900000000000000010", "rui.partner", { who: "person", name: "Rui" }),
      acc("acc_rig_d3", "discord", "900000000000000011", "mara_shop"),
      acc("acc_rig_g1", "gmail", "mara.lind@example.com", undefined),
      acc("acc_rig_g2", "gmail", "studio.partnerships.team@example.com", undefined),
      acc("acc_rig_w1", "whatsapp", "5521987654321", "+5521987654321"),
      acc("acc_rig_i1", "instagram", "5550001", "mara.studio"),
      acc("acc_rig_t1", "tiktok", "7000000000000000001", "mara.studio"),
    ],
    runtimes: [rt("stores", "acc_rig_d1", "discord"), rt("rig-discord-rui", "acc_rig_d2", "discord"), rt("rig-discord-shop", "acc_rig_d3", "discord"), rt("rig-gmail-1", "acc_rig_g1", "gmail"), rt("rig-gmail-2", "acc_rig_g2", "gmail"), rt("rig-whatsapp-1", "acc_rig_w1", "whatsapp"), rt("rig-instagram-1", "acc_rig_i1", "instagram"), rt("rig-tiktok-1", "acc_rig_t1", "tiktok")],
    uses: [{ rev: 1, place: { type: "persons", id: "stores" }, account: "acc_rig_d1", runtime: "stores", default: true }, { rev: 1, place: { type: "persons", id: "creators" }, account: "acc_rig_t1", runtime: "rig-tiktok-1", default: true }, { rev: 1, place: { type: "persons", id: "creators" }, account: "acc_rig_i1", runtime: "rig-instagram-1", default: true }, { rev: 1, place: { type: "persons", id: "spokpay" }, account: "acc_rig_d3", runtime: "rig-discord-shop", default: true }, { rev: 1, place: { type: "persons", id: "personal" }, account: "acc_rig_d1", runtime: "stores", default: true }, { rev: 1, place: { type: "persons", id: "personal" }, account: "acc_rig_d3", runtime: "rig-discord-shop", default: false }],
    ai: [],
  }));
  // Lia's TikTok chat, as the TikTok connection keeps it (made up; ids carry their time as TikTok's do)
  {
    const tt = (sec: number, n: number): string => String((BigInt(sec) << 32n) + BigInt(n));
    const base = Math.floor(Date.parse("2026-12-02T14:10:00.000Z") / 1000);
    const conv = "0:1:7000000000000000002:7000000000000000001";
    const lia: [boolean, string, number][] = [
      [false, "Oii! Vi seus vídeos da loja, vocês fazem parcerias?", 0],
      [true, "Oi Lia! Fazemos sim 😊 Qual é o seu nicho?", 25 * 60],
      [false, "Moda e unboxing, posto 3x por semana", 41 * 60],
      [false, "Posso mandar meu mídia kit?", 42 * 60],
    ];
    const msgs = lia.map(([mine, content, dt], i) => ({ id: tt(base + dt, 1000 + i), channelId: conv, authorId: mine ? "mara.studio" : "lia.dias", fromMe: mine, content, timestamp: new Date((base + dt) * 1000).toISOString() }));
    writeFileSync(join(dir, "persons", "tiktok-cache-rig-tiktok-1.json"), JSON.stringify({ version: 1, conversations: { "lia.dias": { channelId: conv, messages: msgs } }, marks: {} }));
  }
  // Rafa's Instagram chat, as the Instagram connection keeps it (made up): the account wrote first, so Hub may answer
  {
    const base = Date.parse("2026-12-02T16:20:00.000Z");
    const thread = "340282366841710300949128100000000001";
    const rafa: [boolean, string, number][] = [
      [true, "Oi Rafa! Curti muito suas artes, topa uma parceria com a loja?", 0],
      [false, "Oiii, topo sim! Como funciona?", 18 * 60],
      [false, "Faço reels e stories, posso mandar os valores", 19 * 60],
      [true, "Manda sim, e te passo o cupom de 7% pro seu público 🙌", 32 * 60],
      [false, "Fechado! Te mando hoje à noite", 40 * 60],
    ];
    const msgs = rafa.map(([mine, content, dt], i) => ({ id: `3203${i}000000000000000000000000000`, channelId: thread, authorId: mine ? "5550001" : "5550777", fromMe: mine, content, timestamp: new Date(base + dt * 1000).toISOString(), ...(mine ? { status: "read" } : {}) }));
    writeFileSync(join(dir, "persons", "instagram-cache-rig-instagram-1.json"), JSON.stringify({ version: 2, conversations: { "rafa.melo.art": { channelId: thread, messages: msgs } }, wrote: [thread], who: { "rafa.melo.art": { pk: "5550777", thread } } }));
  }
  const ana = "100000000000000001";
  const lines: [boolean, string][] = [
    [true, "Ana, boa tarde. Referente às entregas desta semana: consegue confirmar o novo prazo da transportadora até sexta?"],
    [false, "Boa tarde! Vou verificar com eles e te retorno."],
    [true, "Perfeito, obrigado."],
    [false, "Aliás, o checkout novo já está no ar?"],
    [true, "Está sim, subimos ontem à noite."],
    [false, "Show, vou testar com um pedido."],
    [false, "Funcionou certinho 👍"],
    [true, "Ótimo! Qualquer coisa me avisa."],
    [false, "A taxa do Pix é por transação ou mensal?"],
    [true, "Por transação, 0,99%. Sem mensalidade."],
    [false, "Configurei o domínio, mas o SSL ainda não ativou"],
    [true, "Normal, leva até 1h para propagar."],
    [false, "Ativou agora ✅"],
    [false, "Sobre isso: a transportadora confirmou entrega até quinta-feira."],
    [true, "Combinado então."],
    [false, "E sobre aquele pedido de ontem, já foi resolvido?"],
    [true, "s"],
    // a long message of mine with its ticks (WhatsApp's), as a reply the AI drafted, right under a one-letter one of
    // mine: it wraps at the bubble's width (it once took the one-letter bubble's)
    [true, 'AI: "Boa noite, Ana! Sim, o pedido de ontem já foi resolvido: a transportadora reenviou hoje cedo e o código de rastreio novo já está no painel. Qualquer dúvida é só me chamar por aqui."'],
  ];
  const t = Date.parse("2026-11-26T12:02:00.000Z");
  const msgs: Record<string, unknown>[] = lines.map(([mine, content], i) => ({ id: String(500000000000000100n + BigInt(i)), channelId: "300000000000000001", authorId: mine ? "900000000000000009" : ana, fromMe: mine, content, timestamp: new Date(t + i * 7 * 60_000).toISOString() }));
  msgs[13].reply = { id: String(msgs[0].id), fromMe: true, content: lines[0][1] };
  msgs[16].status = "sent";
  msgs[17].status = "sent";
  msgs[17].timestamp = new Date(Date.parse(String(msgs[16].timestamp)) + 60_000).toISOString();
  msgs[15].reply = { id: "500000000000000001", fromMe: true, content: "Ana, o pedido #4821 voltou para o centro de distribuição." };
  // Ana's video (a made-up 17 s clip, rig/fixtures/rig-video.mp4), as the Discord connection would have saved it: its
  // tile shows the poster with ▶ and 0:17, a tap plays it in the viewer
  const clip = "https://cdn.discordapp.com/attachments/300000000000000001/700000000000000001/unboxing.mp4";
  mkdirSync(join(dir, "persons", "files"), { recursive: true });
  copyFileSync(join(import.meta.dir, "fixtures", "rig-video.mp4"), join(dir, "persons", "files", "700000000000000001-unboxing.mp4"));
  // Two pictures from Ana right before it (a wide one and a tall one), for opening a chat whose pictures load as it
  // shows: nothing on screen may move while they do (scripts/boat/phoneshot --record).
  const pics: [string, number, number, string][] = [["vitrine.png", 800, 500, "#d9822b"], ["etiqueta.png", 600, 900, "#2b8ad9"]];
  for (const [i, [name, w, h, tint]] of pics.entries()) {
    const aid = String(700000000000000010n + BigInt(i));
    await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${tint}"/><text x="40" y="${h / 2}" font-family="sans-serif" font-size="56" fill="white">${name}</text></svg>`)).png().toFile(join(dir, "persons", "files", `${aid}-${name}`));
    msgs.push({ id: String(500000000000000190n + BigInt(i)), channelId: "300000000000000001", authorId: ana, fromMe: false, content: i ? "" : "Fotos da vitrine nova", timestamp: new Date(Date.parse(String(msgs[17].timestamp)) + 30_000 * (i + 1)).toISOString(), attachments: [{ name, url: `https://cdn.discordapp.com/attachments/300000000000000001/${aid}/${name}`, type: "image/png", size: 40000, width: w, height: h }] });
  }
  msgs.push({ id: "500000000000000200", channelId: "300000000000000001", authorId: ana, fromMe: false, content: "Olha o unboxing que gravei 👀", timestamp: new Date(Date.parse(String(msgs[17].timestamp)) + 120_000).toISOString(), attachments: [{ name: "unboxing.mp4", url: clip, type: "video/mp4", size: 110864, width: 480, height: 270, duration: 17 }] });
  // Bruno's chat (`--tap-text Bruno`): a file of every kind, the same ones Projects' chat of files has.
  const bruno = "100000000000000002";
  const sample = await writeSampleFiles(join(dir, "home", "samples"));
  const brunos = (
    [
      ["Segue a proposta e o banner", [[sample.pdf, "application/pdf"], [sample.webp, "image/webp"]]],
      ["", [[sample.docx, ""], [sample.zip, "application/zip"]]],
    ] as [string, [string, string][]][]
  ).map(([content, list], i) => ({
    id: String(600000000000000100n + BigInt(i)),
    channelId: "300000000000000002",
    authorId: bruno,
    fromMe: false,
    content,
    timestamp: new Date(t + i * 60_000).toISOString(),
    attachments: list.map(([path, type], j) => {
      const name = path.split("/").pop() ?? "";
      const aid = String(710000000000000000n + BigInt(i * 10 + j));
      copyFileSync(path, join(dir, "persons", "files", `${aid}-${name}`));
      return { name, url: `https://cdn.discordapp.com/attachments/300000000000000002/${aid}/${name}`, type, size: statSync(path).size, ...(type.startsWith("image/") ? { width: 1000, height: 700 } : {}) };
    }),
  }));
  // Yago's two DMs: mara_lind's (Stores' account) and mara_shop's (SpokPay's), each its own conversation
  const yago = "100000000000000013";
  const ym = (id: string, at: string, fromMe: boolean, content: string) => ({ id, channelId: "c", authorId: fromMe ? "me" : yago, fromMe, content, timestamp: at });
  const lind = [ym("500000000000000001", "2026-12-04T09:00:00.000Z", true, "From mara_lind: did the order go through?"), ym("500000000000000002", "2026-12-04T09:05:00.000Z", false, "To mara_lind: yes, all good"), ym("500000000000000003", "2026-12-05T11:00:00.000Z", false, "To mara_lind: one more question")];
  const shop = [ym("500000000000000011", "2026-12-05T10:00:00.000Z", false, "To mara_shop: the codes are ready"), ym("500000000000000012", "2026-12-05T10:10:00.000Z", true, "From mara_shop: great, send them over"), ym("500000000000000013", "2026-12-05T10:12:00.000Z", false, "To mara_shop: sent!")];
  writeFileSync(join(dir, "persons", "discord-cache.json"), JSON.stringify({ conversations: { [bruno]: { channelId: "300000000000000002", messages: brunos }, [ana]: { channelId: "300000000000000001", messages: msgs }, [yago]: { channelId: "300000000000000013", messages: lind } } }));
  writeFileSync(join(dir, "persons", "discord-cache-rig-discord-shop.json"), JSON.stringify({ conversations: { [yago]: { channelId: "300000000000000014", messages: shop } } }));
}
// OpenCode as its installer puts it (~/.opencode/bin), so the Account sheet lists it: a stub that only lists models.
mkdirSync(join(dir, "home", ".opencode", "bin"), { recursive: true });
writeFileSync(join(dir, "home", ".opencode", "bin", "opencode"), '#!/bin/sh\n[ "$1" = models ] && printf "nvidia/z-ai/glm-5.3-flash\\nopencode/big-pickle\\nopenrouter/qwen/qwen3-coder\\n"\nexit 0\n', { mode: 0o755 });

// Collector: made-up leads from YouTube, TikTok and Instagram (emails, video thumbnails, two Restricted), a run under
// way (HUB_COLLECTOR_OFFLINE keeps its "running"); HUB_COLLECTOR_SEND=fake: Send message records, never sends.
{
  const cdir = join(dir, "collector");
  Object.assign(process.env, { HUB_COLLECTOR_DIR: cdir, HUB_COLLECTOR_OFFLINE: "1", HUB_COLLECTOR_SEND: "fake" });
  await writeCollectorFixture(cdir, { running: process.env.HUB_RIG_COLLECTOR !== "idle", more: Number(process.env.HUB_RIG_COLLECTOR_LEADS) || 0 });
}

// Imported after the environment is set: the store reads its folders when loaded.
const { blankChat, dataDir, secrets, Store } = await import("../packages/store/src/index.ts");
type Item = import("../packages/store/src/index.ts").Item;
const { startHub } = await import("../hub.ts");

const home = join(dir, "home");
const project = (name: string, origin: string | null): string => {
  const p = join(home, "code", name);
  mkdirSync(p, { recursive: true });
  const git = (...a: string[]) => Bun.spawnSync(["git", "-C", p, ...a], { stdout: "ignore", stderr: "ignore" });
  git("init", "-q", "-b", "main");
  if (origin !== null) git("remote", "add", "origin", origin);
  writeFileSync(join(p, "README.md"), `# ${name}\n`);
  git("add", "-A");
  git("-c", "user.name=Sam Rivera", "-c", "user.email=sam@example.com", "commit", "-qm", "First commit");
  return p;
};

// A picture for the image cards: a small made-up chart.
const shot = join(home, "Pictures", "checkout-before-after.png");
mkdirSync(join(home, "Pictures"), { recursive: true });
const bars = [42, 66, 51, 88, 73, 95].map((h, i) => `<rect x="${40 + i * 90}" y="${300 - h * 2.5}" width="60" height="${h * 2.5}" rx="8" fill="${i % 2 ? "#7c6cf2" : "#4fb3a9"}"/>`).join("");
await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="340"><rect width="600" height="340" fill="#f6f4ef"/>${bars}<text x="40" y="330" font-family="sans-serif" font-size="18" fill="#555">Checkout conversion, last 6 weeks</text></svg>`)).png().toFile(shot);

const t0 = Math.floor(Date.now() / 1000);
const ago = (m: number) => t0 - m * 60;
const user = (text: string, at: number, files: string[] = []): Item => ({ kind: "user", text, files, at, mentions: [], sender: "", intent: "" });
const say = (text: string, at: number): Item => ({ kind: "text", text, at });
const tool = (name: string, summary: string, input: unknown, result: string | null, is_error = false): Item => ({ kind: "tool", id: `t${Math.random().toString(36).slice(2, 10)}`, name, summary, input: JSON.stringify(input), result, is_error });
const done = (at: number, cost = 0.42): Item => ({ kind: "result", cost_usd: cost, duration_ms: 48_200, turns: 6, input_tokens: 41_200, output_tokens: 1_830, cached: 36_000, at, account: "claude", model: "claude-opus-5-5" });
const notice = (icon: string, text: string, detail = ""): Item => ({ kind: "notice", icon, text, detail });

const seed = Store.open(dataDir());
// The hub behind this file's own listener on PORT (the captcha's frames are answered there).
const inner = port + 1;
seed.set("hub_api_port", String(inner));
seed.set("api_enabled", "1");
seed.set("api_tokens", JSON.stringify([{ token, name: "Rig phone", created: t0, group: "", fp: "" }]));
seed.set("onboarded", "1");
// Signed in to a made-up account with two workspaces (Move to workspace…, the drawer's filter); the team's has the
// Laptop and the Tower, whose accounts the pickers offer (HARBOR_FAKE_PEERS below).
const pcs = (id: string) => [{ fp: "", id, name: id.slice(3) }];
// The team's people: Sam and Dana with made-up photos (Rig.java draws them), Dario with none, so his accounts show initials.
const team = [
  { id: "user_rig", name: "Sam Rivera", email: "sam@example.com", role: "member", image: "https://photos.example/sam" },
  { id: "user_dana", name: "Dana Reyes", email: "dana@example.com", role: "owner", image: "https://photos.example/dana" },
  { id: "user_dario", name: "Dario Reis", email: "dario@example.com", role: "member" },
];
seed.set("account", JSON.stringify({ id: "user_rig", email: "sam@example.com", name: "Sam Rivera", workspaces: [{ id: "org_sam", name: "Sam's workspace", role: "owner", personal: true }, { id: "org_team", name: "Team workspace", role: "member" }] }));
seed.set("account_ws", "org_sam");
seed.set("account_dir", JSON.stringify({ at: t0 * 1000, workspaces: [{ id: "org_sam", name: "Sam's workspace", role: "owner", personal: true, pcs: pcs("pc:rig-pc") }, { id: "org_team", name: "Team workspace", role: "member", members: team, pcs: [{ fp: "fp-laptop", id: "pc:laptop", name: "Laptop" }, { fp: "fp-tower", id: "pc:tower", name: "Tower" }, { fp: "fp-desk", id: "pc:desk", name: "Desk" }] }] }));

const web = seed.addRepo(project("acme-web", "https://github.com/example/acme-web.git"));
const api = seed.addRepo(project("acme-api", "https://github.com/example/acme-api.git"));
const notes = seed.addRepo(project("field-notes", null));
// Projects' own icons (favicon.ts finds public/favicon.svg), as the desktop's sidebar and the drawer show them: a red
// flower for acme-web, a green clover for acme-api; field-notes has none (its letter).
const petals = (fill: string, n: number, r: number, d: number) =>
  Array.from({ length: n }, (_, i) => `<circle cx="${16 + d * Math.cos((i * 2 * Math.PI) / n - Math.PI / 2)}" cy="${16 + d * Math.sin((i * 2 * Math.PI) / n - Math.PI / 2)}" r="${r}" fill="${fill}"/>`).join("");
for (const [name, svg] of [
  ["acme-web", `${petals("#e5484d", 5, 7, 8)}<circle cx="16" cy="16" r="4" fill="#7a1418"/>`],
  ["acme-api", `${petals("#3fb950", 4, 7.5, 7.5)}`],
] as const) {
  mkdirSync(join(home, "code", name, "public"), { recursive: true });
  writeFileSync(join(home, "code", name, "public", "favicon.svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">${svg}</svg>`);
}
seed.setRepoWorkspace(notes, "org_team");
// Share with workspace…: acme-api is owned by Sam's workspace and shared with Team (the rows' link mark).
seed.setRepoShares(api, ["org_team"]);
// A trusted patch in acme-api with buttons that open a page (agents/src/patches.ts): its chats show them over the composer.
const patchSrc = 'export default { actions: [{ title: "Staging", url: "https://staging.example.com" }, { title: "Run tests", run: "bun test" }, { title: "Grafana", url: "https://grafana.example.com/d/api" }] };\n';
mkdirSync(join(home, "code", "acme-api", ".harbor", "patches"), { recursive: true });
writeFileSync(join(home, "code", "acme-api", ".harbor", "patches", "links.ts"), patchSrc);
seed.set("patch_trust", JSON.stringify({ [new Bun.CryptoHasher("sha256").update(patchSrc).digest("hex")]: t0 }));
// Another PC's acme-web, its folder there: the row names that PC (projectplace.ts, Place.java).
seed.setProjectPc(seed.addRepo("/home/someone/projects/acme-web"), "pc:studio");

const chat = (over: Partial<import("../packages/store/src/index.ts").Chat>, items: Item[]) => {
  const c = seed.createChat(blankChat({ model: "claude-opus-5-5", effort: "medium", started: true, sessionId: crypto.randomUUID(), ...over }));
  seed.saveItems(c.id, items);
  c.updated = over.updated ?? t0;
  seed.saveChat(c);
  return c;
};

// A debug build for the file card: made-up bytes, 3.1 MB.
const APK_REPLY = "APK_REPLY";
const apkPath = join(home, "code", "acme-web", "dist", "acme-web-debug.apk");
mkdirSync(join(home, "code", "acme-web", "dist"), { recursive: true });
writeFileSync(apkPath, Buffer.alloc(3_250_000, 7));

// The chat with every card kind (a plain chat shows its tool calls; a lead hides them).
const cards = chat({ repoId: web, title: "Speed up the checkout page", updated: ago(3) }, [
  user("The checkout page takes 4 s to show the total. Can you find out why and fix it? Here's the funnel from last week:", ago(40), [shot, join(home, "code", "acme-web", "README.md")]),
  { kind: "thinking", text: "The total waits on three requests in a row; they could run together." },
  tool("Read", "src/checkout/Total.tsx", { file_path: "src/checkout/Total.tsx" }, "export function Total() {\n  const cart = useCart();\n  const tax = useTax(cart);\n  const ship = useShipping(cart, tax);\n  …"),
  tool("Bash", "npm run bench -- checkout", { command: "npm run bench -- checkout" }, "checkout: first total 4.1 s (3 requests in series)"),
  tool("Edit", "src/checkout/Total.tsx", { file_path: "src/checkout/Total.tsx", old_string: "const tax = useTax(cart);", new_string: "const [tax, ship] = useParallel(cart);" }, "The file has been updated."),
  tool("Bash", "npm test -- checkout", { command: "npm test -- checkout" }, "FAIL src/checkout/Total.test.tsx\n  ✕ shows the total once shipping is known", true),
  say(
    "The total waited on **three requests in a row**: the cart, then tax, then shipping. They don't depend on each other, so they now run together.\n\n" +
      "| Step | Before | After |\n|---|---|---|\n| First total | 4.1 s | 1.3 s |\n| Requests | 3 in series | 3 at once |\n\n" +
      "```ts\nconst [tax, ship] = await Promise.all([taxFor(cart), shippingFor(cart)]);\n```\n\n" +
      "One test still expected the old order; I updated it. Next:\n\n1. Cache the tax table for an hour\n2. Show a placeholder while shipping loads",
    ago(30),
  ),
  done(ago(30)),
  user("Nice. Ship it behind the `fast_total` flag.", ago(12)),
  tool("Bash", "git commit -am 'Checkout: tax and shipping in parallel'", { command: "git commit -am 'Checkout: tax and shipping in parallel'" }, "[main 4f2a9c1] Checkout: tax and shipping in parallel"),
  say("Committed as `4f2a9c1` and put behind `fast_total` (off by default).", ago(10)),
  done(ago(10), 0.18),
  // A message of a mention alone (its note is what the user wrote).
  { kind: "user", text: "", files: [], at: ago(8), mentions: [{ item: 10, from: "Claude", at: ago(10), text: "put behind `fast_total` (off by default)", len: 40, excerpt: true, note: "Turn it on for 10% of users first.", kind: "", chat: "", title: "" }], sender: "", intent: "" },
  // An excerpt with a note that wraps, then the message's own text (the bubble holds all three).
  { kind: "user", text: "Can you show me how it looks?", files: [], at: ago(7), mentions: [{ item: 10, from: "Claude", at: ago(10), text: "Committed as `4f2a9c1` and put behind `fast_total` (off by default).", len: 70, excerpt: true, note: "It shouldn't be off for everyone: staff accounts should get the fast total right away.", kind: "", chat: "", title: "" }], sender: "", intent: "" },
  // A reply that attaches a file (media's files.ts): its link is the kept copy's, filled in below once the chat has an id.
  say(APK_REPLY, ago(6)),
  notice("process", "dev server", "http://127.0.0.1:5173"),
  notice("clock", "Wakes up at 9:00 to check the error rate"),
  notice("wake", "Woke up: the error rate is back under 1%", "Checked the dashboard at 9:00."),
  { kind: "message", from: "reviewer", to: "this chat", text: "Looks good; one nit on the flag name." },
  { kind: "error", text: "The usage limit was reached; the next turn starts at 14:00." },
]);

{
  // The reply as the engine keeps it (data.ts `adoptMedia`): the link names the copy in the chat's uploads.
  const { files } = await import("../packages/media/src/index.ts");
  const items = seed.items(cards.id).map((it) => (it.kind === "text" && it.text === APK_REPLY ? { ...it, text: files.adoptFiles(`Here's a debug build with the flag on, to try on your phone:\n\n[acme-web-debug.apk](${apkPath})`, null, cards.id) } : it));
  seed.saveItems(cards.id, items);
  const kept = items.flatMap((it) => (it.kind === "text" ? [...it.text.matchAll(/\]\((\S+) "/g)].map((m) => m[1] ?? "") : [])).find((p) => p.includes("/files/"));
  if (kept) await files.fileWait(kept);
}

// A chat of files (`--screen chat:files`): those a message was sent with and those a reply attached, of every kind.
const sample = await writeSampleFiles(join(home, "samples"));
const FILES_REPLY = "FILES_REPLY";
const filesChat = chat({ repoId: web, title: "Review the proposal", updated: ago(5) }, [
  user("Can you check the proposal? The new banner and the storefront:", ago(9), [sample.png, sample.webp, sample.pdf, sample.docx]),
  user("And the clip", ago(8), [sample.mp4, sample.bad]),
  say(FILES_REPLY, ago(5)),
]);
{
  const { files } = await import("../packages/media/src/index.ts");
  const text = files.adoptFiles(`The dates match. Here's the signed copy with the assets:\n\n[partnership-proposal.pdf](${sample.pdf})\n\n[brand-assets.zip](${sample.zip})`, null, filesChat.id);
  seed.saveItems(filesChat.id, seed.items(filesChat.id).map((it) => (it.kind === "text" && it.text === FILES_REPLY ? { ...it, text } : it)));
  for (const m of text.matchAll(/\]\((\S+) "/g)) await files.fileWait(m[1] ?? "");
}

// A lead with its team (its own transcript shows the user's words and its answers).
const lead = chat({ repoId: api, title: "Rate limits for the public API", role: "lead", name: "lead", updated: ago(1) }, [
  user("Add per-key rate limits to the public API, with a dashboard page showing who hits them.", ago(55)),
  tool("mcp__harbor__spawn_agent", "", { name: "limits", title: "Rate limiter", task: "Token bucket per API key." }, "Spawned 'limits'."),
  tool("mcp__harbor__spawn_agent", "", { name: "dash", title: "Dashboard page", task: "A page listing keys near their limit." }, "Spawned 'dash'."),
  say("Two agents are on it: **limits** writes the token bucket, **dash** the dashboard page. I'll check both before merging.", ago(54)),
  done(ago(54), 0.07),
  notice("report", "limits reported", "**Done**: token bucket per key, 100 requests a minute, 429 with `Retry-After`."),
  say("The limiter is in and tested. The dashboard is still being built.", ago(2)),
  done(ago(2), 0.05),
]);
chat({ repoId: api, title: "Rate limiter", role: "sub", parent: lead.id, name: "limits", updated: ago(8) }, [
  user("Token bucket per API key.", ago(54)),
  say("Done: 100 requests a minute per key, `429` with `Retry-After`.", ago(8)),
  done(ago(8), 0.21),
]);
const dash = chat({ repoId: api, title: "Dashboard page", role: "sub", parent: lead.id, name: "dash", updated: ago(1) }, [user("A page listing keys near their limit.", ago(54))]);
seed.setMainChat(api, lead.id);
// Key requests over the lead's composer: one its sub-agent waits on, one the chat moved on from.
{
  const ask = { kind: "use" as const, minutes: 60, how_to_get: "", env_file: "", env_var: "" };
  secrets.saveAsks(seed, [
    { ...ask, id: "rigask1", chat: dash.id, agent: "dash", names: ["METRICS_API_KEY"], reason: "Read the last week's request counts for the dashboard.", at: ago(1), passed: false },
    { ...ask, id: "rigask2", chat: lead.id, agent: "lead", names: ["STAGING_DEPLOY_KEY"], reason: "Put the limits on staging.", at: ago(50), passed: true },
  ]);
}

const linked = chat({ repoId: web, title: "Move images to the CDN", updated: ago(90) }, [
  user("Serve product images from the CDN.", ago(100)),
  say("Done: images now load from the CDN with a 1-day cache.", ago(90)),
  done(ago(90), 0.31),
]);
// The lead runs in a worktree of its own: the sidebar names its branch after the title, without "harbor/" (githead.ts reads
// the worktree's HEAD file, so no git runs here).
const wtGit = join(home, "code", ".git-worktrees", "rate-limits");
const wtDir = join(home, "code", "acme-api-rate-limits");
mkdirSync(wtGit, { recursive: true });
mkdirSync(wtDir, { recursive: true });
writeFileSync(join(wtGit, "HEAD"), "ref: refs/heads/harbor/rate-limits\n");
writeFileSync(join(wtDir, ".git"), `gitdir: ${wtGit}\n`);
seed.set(`worktree:${lead.id}`, wtDir);
// Chat links in a reply (chatlink.ts): a sub-agent's, a markdown link, and one this hub doesn't have.
seed.saveItems(lead.id, [
  ...seed.items(lead.id),
  user("Where are the agents' chats?", ago(1)),
  say(`The dashboard is in harbor://chat/${dash.gid}?pc=rig, and the CDN work is in [the images chat](harbor://chat/${linked.gid}?pc=rig). The old one, harbor://chat/0b5e1c2a-0000-4000-8000-000000000000?pc=rig, is gone.`, ago(1)),
]);
// A second worktree chat (its branch under its title), finished while nobody looked (unread, set once the hub runs).
const lazy = chat({ repoId: web, role: "lead", name: "lead", title: "Lazy-load the product images", updated: ago(12) }, [
  user("Lazy-load the product images below the fold.", ago(20)),
  say("Images below the fold now load as they scroll in; the first screen is unchanged.", ago(12)),
  done(ago(12), 0.21),
]);
const lazyGit = join(home, "code", ".git-worktrees", "lazy-images");
const lazyDir = join(home, "code", "acme-web-lazy-images");
mkdirSync(lazyGit, { recursive: true });
mkdirSync(lazyDir, { recursive: true });
writeFileSync(join(lazyGit, "HEAD"), "ref: refs/heads/harbor/lazy-product-images\n");
writeFileSync(join(lazyDir, ".git"), `gitdir: ${lazyGit}\n`);
seed.set(`worktree:${lazy.id}`, lazyDir);
// Someone else's chat: Dana's, run on the Laptop with her OpenCode (its row shows her photo).
chat({ repoId: web, role: "lead", name: "lead", home: "pc:laptop", account: "opencode", title: "Fix the cart badge count", updated: ago(14) }, [user("The cart badge shows 0 after a reload.", ago(16))]);
// A lead on acme-web's checkout (its branch: main).
chat({ repoId: web, role: "lead", name: "lead", title: "Tune the search ranking", updated: ago(40) }, [
  user("Rank exact title matches above description matches.", ago(45)),
  say("Exact title matches now come first; the rest keep their order.", ago(40)),
  done(ago(40), 0.11),
]);
chat({ repoId: web, title: "Fork: CDN cache headers", updated: ago(80) }, [
  notice("fork", "Forked", `harbor:chat/${linked.id}/1`),
  notice("chat", "Move images to the CDN", `harbor:gid/${linked.gid}`),
  user("Use a week-long cache for images that have a hash in their name.", ago(82)),
  say("Hashed names now get `Cache-Control: max-age=604800, immutable`.", ago(80)),
  done(ago(80), 0.09),
]);
const notesChat = chat({ repoId: notes, role: "lead", name: "lead", title: "Summarize the interview notes", updated: ago(60 * 26) }, [
  user("Summarize the five interviews in notes/ by theme.", ago(60 * 27)),
  say("## Themes\n\n- **Onboarding** is the top complaint (4 of 5).\n- **Pricing** is clear to everyone.\n- **Export** is missing for two of them.", ago(60 * 26)),
  done(ago(60 * 26), 0.12),
]);
const cat = chat({ repoId: null, role: "lead", name: "lead", title: "What's a good name for a cat?", updated: ago(60 * 50) }, [
  user("What's a good name for a grey cat?", ago(60 * 50)),
  say("Ash, Pebble, Smoke or Earl Grey.", ago(60 * 50)),
  done(ago(60 * 50), 0.01),
]);
seed.setChatShares(cat.id, ["org_team"]);
// Settled leads: the sidebar's folded Settled section (its header, and its rows once unfolded).
chat({ repoId: web, title: "Old: try the new font", role: "lead", name: "lead", settled: true, updated: ago(60 * 24 * 6) }, [user("Try the new font on the landing page.", ago(60 * 24 * 6))]);
chat({ repoId: notes, title: "Tidy the interview folder", role: "lead", name: "lead", settled: true, updated: ago(60 * 24 * 9) }, [user("Rename the interview files by date.", ago(60 * 24 * 9))]);
// An agent's Discord join waiting on a captcha (the phone's captcha card).
const CAPTCHA_GID = "c4e7a1b2-0000-4000-8000-00000000ca71";
const GUILD = "Example Server";
chat({ gid: CAPTCHA_GID, repoId: notes, title: "Join the Example Server community", updated: ago(0) }, [
  user(`Join ${GUILD} on Discord and say hi in #introductions.`, ago(3)),
  tool("mcp__discord__discord_join", GUILD, { invite: "example" }, "Discord wants a captcha before joining: waiting for a person to solve it."),
  notice("captcha", `Discord needs a captcha to join ${GUILD}`, JSON.stringify({ captcha: "c1", state: "pending", guild: GUILD })),
]);
// Two unsent images, for composer-thumbnail taps, swiping in its viewer and removing a tile.
const COMPOSER_GID = "c4e7a1b2-0000-4000-8000-00000000c071";
const composer = chat({ gid: COMPOSER_GID, repoId: web, title: "Compare the checkout images", updated: ago(5) }, []);
const uploadDir = join(dataDir(), "uploads", "rig-composer");
mkdirSync(uploadDir, { recursive: true });
const composerFiles = [];
for (const [name, tint] of [["before.png", "#4fb3a9"], ["after.png", "#7c6cf2"]] as const) {
  const path = join(uploadDir, name);
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="${tint}"/><text x="90" y="270" font-family="sans-serif" font-size="70" fill="white">${name.slice(0, -4)} image</text></svg>`)).png().toFile(path);
  composerFiles.push({ id: `rig-composer/${name}`, name, path });
}
// A chat whose turn is done but that something will wake (Waiting): a process it started that
// reports its exit (a sleep this file starts and stops) and a wake-up it asked for.
const WAITING_GID = "c4e7a1b2-0000-4000-8000-00000000a171";
const waiting = chat({ gid: WAITING_GID, repoId: api, role: "lead", name: "lead", title: "Deploy the rate limiter to staging", updated: ago(2) }, [
  user("Deploy the rate limiter to staging and tell me when it's live.", ago(4)),
  tool("mcp__harbor__start_process", "deploy", { name: "deploy", command: "./scripts/deploy staging" }, "Started 'deploy'. It keeps running after your turn ends."),
  tool("mcp__harbor__snooze", "", { minutes: 45, reason: "check the staging error rate" }, "Snoozed. End your turn now; you will get a [wake] message."),
  say("The staging deploy is running. I'll report when it finishes, and look at the error rate again in 45 minutes.", ago(2)),
  done(ago(2), 0.18),
]);
// Chats of the Tower, which is off (failover.ts): the Desk has acme-mobile (a chat of it runs there), so it takes the
// first over; tower-notes is only on the Tower, with no Git remote, so no PC can run the second and its messages wait.
const mobile = seed.addRepo("/home/dario/code/acme-mobile");
seed.setRepoRemote(mobile, "https://github.com/example/acme-mobile.git");
seed.setProjectPc(mobile, "pc:tower");
const towerOnly = seed.addRepo("/home/dario/scratch/tower-notes");
seed.setProjectPc(towerOnly, "pc:tower");
const SWITCH_GID = "c4e7a1b2-0000-4000-8000-0000000f0a01";
const NONE_GID = "c4e7a1b2-0000-4000-8000-0000000f0a02";
const copyOf = (pc: string, hid: number, over: Partial<import("../packages/store/src/index.ts").Chat>, items: Item[]) => {
  const c = chat({ ...over, sessionId: "" }, items);
  seed.setHome(c.id, pc, hid);
  return c;
};
copyOf("pc:desk", 901, { repoId: mobile, role: "lead", title: "Release notes for 2.4", updated: ago(600) }, [user("Draft the release notes for 2.4.", ago(620)), say("Here's a first draft of the 2.4 notes.", ago(600))]);
copyOf("pc:tower", 902, { gid: SWITCH_GID, repoId: mobile, role: "lead", title: "Fix the login crash on Android", updated: ago(6) }, [
  user("The app crashes on login on Android 14. Can you find why?", ago(30)),
  say("It's the biometric prompt: it's shown before the activity is resumed. I moved it to `onResume` and the crash is gone in the emulator. Want me to add a test for it?", ago(6)),
]);
copyOf("pc:tower", 903, { gid: NONE_GID, repoId: towerOnly, role: "lead", title: "Sort the field recordings", updated: ago(8) }, [
  user("Sort last week's recordings by place and date.", ago(40)),
  say("Done: 38 files in 6 folders, by place, then date. Two had no date in their tags; they're in `undated/`.", ago(8)),
]);
// One this PC already took over from the Tower: its notice says so (failover.ts `switchedNotice`).
const TAKEN_GID = "c4e7a1b2-0000-4000-8000-0000000f0a03";
const tookN = (await import("../packages/net/src/failover.ts")).switchedNotice("Tower", "rig-pc", true);
chat({ gid: TAKEN_GID, repoId: mobile, role: "lead", title: "Speed up the app's cold start", updated: ago(1) }, [
  user("Cold start takes 3 s on a Pixel 6. Where does the time go?", ago(50)),
  say("Most of it is the font cache built on the main thread (1.9 s). I can move it to a background thread.", ago(45)),
  notice("monitor", tookN.text, tookN.detail),
  user("Yes, do it.", ago(2)),
]);
// One that went on here with the Tower's own session and unpushed work (continue anywhere: continuehere.ts).
const CONTINUED_GID = "c4e7a1b2-0000-4000-8000-0000000f0a04";
const { continuedNotice } = await import("../packages/net/src/carry.ts");
const contN = continuedNotice("rig-pc", "Tower", { session: "resumed", work: ["1 unpushed commit and uncommitted changes came from Tower."] });
chat({ gid: CONTINUED_GID, repoId: mobile, role: "lead", title: "Add the offline banner", updated: ago(0) }, [
  user("Show a banner when the app goes offline.", ago(70)),
  say("Added `OfflineBanner` under the toolbar, shown while the connectivity callback says offline. Not committed yet.", ago(65)),
  user("Now make it dismissable.", ago(1)),
  notice("monitor", contN.text, contN.detail),
  say("Added a close button; it comes back the next time the app goes offline.", ago(0)),
]);
// One that is syncing now (syncing.ts): its session and work are on their way from the Tower; sending waits.
const SYNCING_GID = "c4e7a1b2-0000-4000-8000-0000000f0a05";
const syncingChat = chat({ gid: SYNCING_GID, repoId: mobile, role: "lead", title: "Migrate the settings screen", updated: ago(0) }, [
  user("Move the settings screen to the new navigation.", ago(90)),
  say("Moved the three settings pages; the deep links still point at the old routes. Fixing those next.", ago(80)),
]);
const deploy = Bun.spawn(["sleep", "86400"], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
const { procStart } = await import("../packages/agents/src/procfs.ts");
const deployLog = join(dir, "state", "deploy.log");
writeFileSync(deployLog, "Deploying acme-api to staging…\n");
seed.addProc({ lead: waiting.id, repoId: api, owner: waiting.id, name: "deploy", cmd: "./scripts/deploy staging", cwd: join(home, "code", "acme-api"), pid: deploy.pid, startTicks: procStart(deploy.pid) ?? 0, log: deployLog, url: null });
seed.addTimer(waiting.id, t0 + 45 * 60, "check the staging error rate");
// acme-api's main chat: the drawer's project row shows its status.
seed.setMainChat(api, waiting.id);
// Settings › PCs: the machines each PC added over SSH, under it (GET /v1/hubs `devices`): this PC's Mac
// (as a dictation host would be), and one Laptop (the directory's other PC, Rig.java) told in its hello.
const { newHost, saveRemote } = await import("../packages/net/src/index.ts");
saveRemote(seed, { tailscale: false, user: "", key: "", port: 0, devices: [newHost({ id: "ssh:1", name: "Mac", host: "10.0.0.20", os: "macOS" })] });
seed.set("mesh_peers", JSON.stringify({ "pc:laptop": { id: "pc:laptop", name: "Laptop", phones: true, fp: "", devices: [{ id: "ssh:1", name: "build-box", os: "linux" }] } }));
seed.set("owner_name", "Mara Lind");
seed.set("shared_drafts", JSON.stringify([[composer.id, { text: "Compare [Image #1] and [Image #2]", files: composerFiles, mentions: [], by: "rig-desktop", label: "Desk", rev: 1 }]]));
seed.close();

// This tree's version: the app compares it with its own.
const version = (JSON.parse(await Bun.file(join(import.meta.dirname, "../package.json")).text()) as { version: string }).version;
const h = await startHub({ version, hookPort: false });
// Settings › Connections' made-up statuses and sign-ins (the registry above): a Discord of yours at its sign-in page and a
// Gmail Google signed out (both hidden), an Instagram whose session ended, the rest ready; WhatsApp's Add shows a made-up code.
{
  const RIG_STATUS: Record<string, { ready: boolean; note: string; host?: string; live: boolean; signedOut?: boolean }> = {
    // (signed out: no card on the PC or the phone; Add signs them in again)
    acc_rig_d3: { ready: false, note: "Sign in on the MacBook", host: "login", live: true, signedOut: true },
    acc_rig_g2: { ready: false, note: "Google signed this session out: connect Gmail again", live: true, signedOut: true },
    acc_rig_i1: { ready: false, note: "Instagram ended this session: paste a new one", live: true },
  };
  const svc = (await import("../tabs/persons/engine.ts")).personsService() as unknown as Record<string, unknown> | null;
  if (svc) {
    const adds = new Map<string, number>();
    Object.assign(svc, {
      statusOf: async (a: { id: string }) => RIG_STATUS[a.id] ?? { ready: true, note: "", live: true, signedOut: false },
      signOutKeepChats: async () => {},
      connect: () => {},
      setSession: async () => {},
      addAccount: async (kind: string) => {
        const id = `added-${kind}-rig${adds.size + 1}`;
        adds.set(id, Date.now());
        return id;
      },
      addState: (id: string) => (adds.has(id) ? { status: "signing-in", qr: "2@rig-made-up-whatsapp-link-code,not-a-real-one,0123456789abcdef", error: "", login: "" } : { status: "gone", qr: null, error: "", login: "" }),
      cancelAdd: async (id: string) => void adds.delete(id),
    });
    await h.connections.refresh(true);
  }
}
// The drawer's statuses: an unread chat (blue) and one paused at its account's usage limit (Limited).
h.engine.unread.add(lazy.id);
h.engine.limits.paused.set(notesChat.id, { account: "claude", resume: false, at: null, timer: null });
// Syncing: the drawer's row and the composer say so while the Tower's session and work come.
h.syncing.hold(syncingChat.id, "bringing its session and work from Tower", 24 * 3600_000);
h.hub.touch(null, true);

// The captcha's picture: the challenge stage as hCaptcha shows it, at 2x the page (448 x 628 page
// px; the captcha 24 px in from its edges). Made up here: a header with small text, 1 px stripes,
// the letter's tile to drag, the dashed place it fits, Skip.
const CW = 896, CH = 1256;
const stripes = Array.from({ length: (CH - 400) / 2 }, (_, i) => `<rect x="48" y="${330 + i * 2}" width="${CW - 96}" height="1" fill="#e4e8ec"/>`).join("");
const challenge = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${CW}" height="${CH}">
  <rect width="${CW}" height="${CH}" fill="#f4f3ef"/>
  <rect x="48" y="48" width="${CW - 96}" height="${CH - 96}" rx="8" fill="#ffffff" stroke="#d5d9dd" stroke-width="2"/>
  <rect x="48" y="48" width="${CW - 96}" height="240" rx="8" fill="#0f8a83"/>
  <rect x="48" y="200" width="${CW - 96}" height="88" fill="#0f8a83"/>
  <text x="84" y="128" font-family="sans-serif" font-size="30" fill="#ffffff">Drag the letter to the place</text>
  <text x="84" y="170" font-family="sans-serif" font-size="30" fill="#ffffff">where it fits</text>
  <text x="84" y="240" font-family="sans-serif" font-size="22" fill="#cdeeea">Please try again if the picture is unclear.</text>
  ${stripes}
  <rect x="140" y="470" width="200" height="200" rx="18" fill="#d63a3a"/>
  <text x="240" y="618" font-family="sans-serif" font-size="150" font-weight="bold" fill="#ffffff" text-anchor="middle">A</text>
  <rect x="520" y="780" width="210" height="210" rx="18" fill="none" stroke="#3a4651" stroke-width="5" stroke-dasharray="18 12"/>
  <rect x="48" y="${CH - 176}" width="${CW - 96}" height="2" fill="#d5d9dd"/>
  <rect x="${CW - 290}" y="${CH - 150}" width="200" height="74" rx="10" fill="#0f8a83"/>
  <text x="${CW - 190}" y="${CH - 101}" font-family="sans-serif" font-size="30" fill="#ffffff" text-anchor="middle">Skip</text>
</svg>`)).jpeg({ quality: 88 }).toBuffer();
const frames = new Map<number, { data: string; width: number; height: number }>();
const frameAt = async (max: number) => {
  const w = Math.max(1, Math.min(CW, Math.round(max) || CW));
  let f = frames.get(w);
  if (f === undefined) {
    const b = w === CW ? challenge : await sharp(challenge).resize(w).jpeg({ quality: 88 }).toBuffer();
    f = { data: b.toString("base64"), width: w, height: Math.round((CH * w) / CW) };
    frames.set(w, f);
  }
  return f;
};
const captcha = async (b: Record<string, unknown>): Promise<Record<string, unknown>> => {
  if (b.action === "input") return { taken: true, solver: null };
  if (b.action !== "frame") return {};
  const f = await frameAt(typeof b.max === "number" ? b.max : CW);
  const head = { captcha: "c1", guild: GUILD, seq: 1, width: f.width, height: f.height, crop: { x: 0, y: 0, width: CW / 2, height: CH / 2 }, rect: { x: 24, y: 24, width: CW / 2 - 48, height: CH / 2 - 48 }, solver: null };
  // Nothing repaints here: a call after frame 1 waits as the PC's would, then says so.
  if (typeof b.after === "number" && b.after >= 1) {
    await Bun.sleep(Math.min(typeof b.wait === "number" ? b.wait : 0, 2000));
    return { ...head, same: true };
  }
  return { ...head, data: f.data };
};

// In front of the hub: the captcha's calls answered here, the rest passed through as they are.
let rigIncoming = 0;
const front = Bun.serve({
  hostname: "127.0.0.1",
  port,
  idleTimeout: 120,
  async fetch(req) {
    const u = new URL(req.url);
    if (req.method === "POST" && u.pathname === `/v1/chats/${CAPTCHA_GID}/captcha`) {
      if (req.headers.get("authorization") !== `Bearer ${token}`) return Response.json({ error: "Sign in again." }, { status: 401 });
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      return Response.json(await captcha(body));
    }
    // No speech model on a rig PC: a voice message's WAV (the phone's local API decodes it to 16 kHz mono, as the
    // composer's mic records) is checked and answered with its length, "" for silence (as a transcriber hears it).
    // The test build's RIG_INCOMING (Rig.java): new messages come in, as a person or an agent writing would: two from
    // Ana in Persons (her Discord chat), two replies in the cards chat.
    if (req.method === "POST" && u.pathname === "/rig/incoming") {
      rigIncoming++;
      console.log(`phonehub incoming ${rigIncoming}`);
      const now = Date.now();
      const svc = (await import("../tabs/persons/engine.ts")).personsService() as unknown as { onEvent(id: string, ev: unknown): void } | null;
      svc?.onEvent("stores", { type: "messages", peerId: "100000000000000001", messages: [0, 1].map((i) => ({ id: String(500000000000000900n + BigInt(rigIncoming * 2 + i)), channelId: "300000000000000001", authorId: "100000000000000001", fromMe: false, content: i === 0 ? `Oi! Chegou mais um pedido agora (#${4900 + rigIncoming}).` : "Consegue ver isso pra mim? 🙏", timestamp: new Date(now + i).toISOString() })) });
      const eng = h.engine as unknown as { transcript(id: number): { items: Item[] }; persist(id: number): void };
      for (const t of [`Checked again (${rigIncoming}): the test suite passes on the new branch.`, "Next I'll open the pull request and ask for a review."]) eng.transcript(cards.id).items.push(say(t, Math.floor(Date.now() / 1000)));
      eng.persist(cards.id);
      console.log(`phonehub incoming ${rigIncoming}: persons ${svc ? "yes" : "no"}, cards ${eng.transcript(cards.id).items.length}`);
      return Response.json({ ok: true });
    }
    if (req.method === "POST" && u.pathname === "/v1/transcribe") {
      if (req.headers.get("authorization") !== `Bearer ${token}`) return Response.json({ error: "Sign in again." }, { status: 401 });
      const b = new Uint8Array(await req.arrayBuffer());
      const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
      const tag = (at: number) => String.fromCharCode(...b.subarray(at, at + 4));
      if (b.length < 44 || tag(0) !== "RIFF" || tag(8) !== "WAVE" || tag(36) !== "data") return Response.json({ error: "The recording isn't a 16-bit PCM WAV file." }, { status: 409 });
      const channels = v.getUint16(22, true), rate = v.getUint32(24, true), bits = v.getUint16(34, true);
      if (channels !== 1 || rate !== 16000 || bits !== 16) return Response.json({ error: `rig: expected 16 kHz mono 16-bit, got ${rate} Hz ${channels} ch ${bits} bit` }, { status: 409 });
      const n = Math.floor((b.length - 44) / 2);
      let sum = 0;
      for (let i = 0; i < n; i++) sum += v.getInt16(44 + 2 * i, true) ** 2;
      const rms = n === 0 ? 0 : Math.sqrt(sum / n);
      const secs = (n / 16000).toFixed(1);
      console.log(`phonehub transcribe: ${secs} s, rms ${Math.round(rms)}`);
      return Response.json({ text: rms < 50 ? "" : `Voice note of ${secs} seconds`, host: "rig" });
    }
    const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();
    const headers = new Headers(req.headers);
    headers.delete("host");
    const a = await fetch(`http://127.0.0.1:${inner}${u.pathname}${u.search}`, { method: req.method, headers, body, redirect: "manual", decompress: false } as RequestInit);
    // Files and videos with their Content-Length, as the hub sends them (a streamed answer would go out chunked,
    // which the phone's own HTTP doesn't read: it never gets one from a hub).
    if (u.pathname === "/v1/file" || u.pathname === "/v1/media") return new Response(await a.arrayBuffer(), { status: a.status, headers: a.headers });
    return a;
  },
});
console.log(`phonehub ready ${port}`);
console.log(JSON.stringify({ cards: cards.gid, files: filesChat.gid, lead: lead.gid, linked: linked.gid, captcha: CAPTCHA_GID, composer: COMPOSER_GID, waiting: WAITING_GID, switch: SWITCH_GID, none: NONE_GID, taken: TAKEN_GID, syncing: SYNCING_GID }));
const stop = async () => {
  front.stop(true);
  deploy.kill();
  await h.stop();
  process.exit(0);
};
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
await new Promise(() => {});
