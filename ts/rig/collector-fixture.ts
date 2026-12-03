// Collector's made-up data for the screenshot rigs (scripts/shot on the PC, ts/rig/phonehub.ts for the phone): creators
// from YouTube, TikTok and Instagram (emails, WhatsApp numbers, Discords and Instagrams found in different places, one with none, made-up video thumbnails), two Restricted, and the
// last run (or one under way), and History's runs (one of each ending). No network, nobody real.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { avatarKey } from "../tabs/collector/avatar-key.ts";

export interface FixtureOpts {
  /** Available's update: going, or ended. */
  updating?: "going" | "ended";
  /** A run going. */
  running?: boolean;
  /** This many more Available leads (each with a picture and 3 thumbnails the size real ones are: 800px pictures,
   *  480x360 YouTube and 720x1280 TikTok / Instagram thumbnails), for timing long lists. */
  more?: number;
  now?: number;
}

const PALETTE = [
  ["#f97316", "#7c2d12"],
  ["#22c55e", "#14532d"],
  ["#3b82f6", "#1e3a8a"],
  ["#e11d48", "#4c0519"],
  ["#a855f7", "#3b0764"],
  ["#eab308", "#713f12"],
  ["#06b6d4", "#164e63"],
  ["#ec4899", "#500724"],
];

async function avatar(dir: string, url: string, i: number, letter: string, px = 160): Promise<void> {
  const [a, b] = PALETTE[i % PALETTE.length]!;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 160 160"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="160" height="160" fill="url(#g)"/><circle cx="80" cy="64" r="30" fill="#ffffff" fill-opacity="0.85"/><rect x="34" y="104" width="92" height="56" rx="28" fill="#ffffff" fill-opacity="0.85"/><text x="80" y="76" font-family="sans-serif" font-size="30" font-weight="700" text-anchor="middle" fill="${b}">${letter}</text></svg>`;
  await sharp(Buffer.from(svg)).png().toFile(join(dir, `${avatarKey(url)}.img`));
}

/** A made-up video thumbnail: a gradient "scene" (landscape for YouTube, portrait for TikTok and Instagram). */
async function thumb(dir: string, url: string, i: number, portrait: boolean, real = false): Promise<void> {
  const [a, b] = PALETTE[(i * 3 + 1) % PALETTE.length]!;
  const [w, h] = real ? (portrait ? [720, 1280] : [480, 360]) : portrait ? [144, 256] : [256, 144];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/><circle cx="${w * 0.5}" cy="${h * 0.42}" r="${Math.min(w, h) * 0.18}" fill="#ffffff" fill-opacity="0.7"/><rect x="${w * 0.3}" y="${h * 0.62}" width="${w * 0.4}" height="${h * 0.38}" rx="${w * 0.12}" fill="#ffffff" fill-opacity="0.55"/></svg>`;
  await sharp(Buffer.from(svg)).png().toFile(join(dir, `${avatarKey(url)}.img`));
}

export async function writeCollectorFixture(cdir: string, o: FixtureOpts = {}): Promise<void> {
  const now = o.now ?? Date.now();
  const day = 86_400_000;
  const iso = (t: number): string => new Date(t).toISOString();
  mkdirSync(join(cdir, "avatars"), { recursive: true });
  const vids = (p: string, id: string, ages: number[], title: string) =>
    ages.map((a, i) => ({
      video_id: `${id}v${i}`,
      title: `${title} #${ages.length - i}`,
      url: p === "youtube" ? `https://www.youtube.com/watch?v=${id}v${i}` : p === "tiktok" ? `https://www.tiktok.com/@${id}/video/7${i}` : `https://www.instagram.com/reel/${id}${i}/`,
      thumbnail_url: `https://rig.invalid/collector/thumb/${id}/${i}.png`,
      published_at: iso(now - a * day),
      view_count: 18_000 + i * 7_400,
      is_short: p !== "youtube",
    }));
  type L = { label: string; url: string; source?: string };
  const base = (p: string, id: string, name: string, handle: string, links: L[], ages: number[], title: string, extra: Record<string, unknown> = {}) => ({
    platform: p,
    platform_id: id,
    name,
    handle,
    profile_url: p === "youtube" ? `https://www.youtube.com/${handle}` : p === "tiktok" ? `https://www.tiktok.com/${handle}` : `https://www.instagram.com/${handle.slice(1)}/`,
    avatar_url: `https://rig.invalid/collector/${id}.png`,
    subscriber_count: 12_000,
    video_count: 120,
    view_count: null,
    description: null as string | null,
    links,
    country: "Brazil",
    discovered_via: "dress to impress",
    captured_at: iso(now - 3 * day),
    last_upload_at: iso(now - ages[0]! * day),
    updated_at: iso(now - 3 * day),
    recent_videos: vids(p, id, ages, title),
    ...extra,
  });
  const creators = [
    base(
      "youtube",
      "UCrig0001lia",
      "Lia Looks",
      "@lialooks",
      [
        { label: "Linktree", url: "https://linktr.ee/lialooks" },
        { label: "Discord da Lia", url: "https://discord.gg/lialooks" },
        { label: "Loja Lia Looks", url: "https://lialooks.com.br" },
      ],
      [1, 0, 2],
      "Dress to Impress: tema Gala, mas só com roupas que os inscritos escolheram",
      { email: "contato@lialooks.com.br", email_source: "YouTube About", subscriber_count: 570_000, video_count: 1_000, view_count: 69_000_000, description: "todo dia tem vídeo de Dress to Impress, espero você :)))\n\n📍contato@lialooks.com.br", reach: { kind: "email", value: "contato@lialooks.com.br" } },
    ),
    base("tiktok", "68110022334455", "Caio Runway", "@caiorunway", [{ label: "Beacons", url: "https://beacons.ai/caiorunway" }], [0, 2, 4], "DTI speedrun", { email: "caio.runway@gmail.com", email_source: "TikTok bio", view_count: 2_400_000, reach: { kind: "whatsapp", value: "+5521975709440" }, whatsapp: "5521975709440" }),
    base("youtube", "UCrig0008leo", "Leo Builds", "@leobuilds", [], [1, 3, 6], "Construindo a casa dos inscritos", { email: null, subscriber_count: 8_400, description: "Construções toda semana\nDiscord: leobuilds" }),
    base("instagram", "4455667788", "Bia Joga", "@biajoga", [{ label: "Link in bio", url: "https://linktr.ee/biajoga" }], [2, 5, 8], "Look do dia no DTI", { email: null }),
    base("youtube", "UCrig0005raf", "Rafa Styles", "@rafastyles", [], [4, 9, 12], "Ranking every DTI theme", { email: "rafa.styles@outlook.com", email_source: "typed", email_manual: true }),
    base("tiktok", "68110099887766", "Tia Kitsune", "@tiakitsune", [{ label: "Instagram", url: "https://instagram.com/tiakitsune" }], [1, 1, 3], "POV: tema Y2K", { email: null, description: "POV de todo tema 💅\nDiscord: tiakitsune" }),
    base("youtube", "UCrig0007duda", "Duda Robux", "@dudarobux", [{ label: "Linktree", url: "https://linktr.ee/dudarobux" }], [2, 6, 9], "Vestindo inscritos", { email: "dudarobux.parcerias@gmail.com", email_source: "linktr.ee/dudarobux", description: "Vestindo inscritos toda semana!\nZap pra parcerias: (11) 98765-4321\nInstagram: @dudarobux" }),
    base("instagram", "9988776655", "Gui Brookhaven", "@guibrookhaven", [], [5, 7, 11], "Brookhaven fits", { email: null, restricted: true }),
    base("tiktok", "68110055443322", "Nina Fits", "@ninafits", [], [3, 4, 9], "Fit check", { email: "nina@ninafits.com", email_source: "TikTok bio", restricted: true }),
    // Approved, with a Discord Reach (Mark as sent opens on Discord); Sent: marked by hand (TikTok's DMs), and an email
    base("tiktok", "68110077001122", "Vilma DTI", "@vilmadti", [], [1, 2, 5], "Tema: Anos 2000", { email: null, view_count: 310_000, reach: { kind: "discord", value: "516018941873618946" }, approved: { at: iso(now - day), to: "persons", person: null } }),
    base("tiktok", "68110077003344", "Ayla Looks", "@aylalooks", [], [0, 3, 6], "Look de gala", { email: null, view_count: 92_000, approved: { at: iso(now - 2 * day), to: "persons", person: null }, contacted: { at: iso(now - 2 * 3_600_000), via: "tiktok", to: "@aylalooks", person: null, place: "neobux", placeLabel: "Neobux", manual: true } }),
    base("youtube", "UCrig0011bel", "Bela Fashion", "@belafashion", [], [2, 4, 7], "Tema: Realeza", { email: "bela@belafashion.com", email_source: "YouTube About", subscriber_count: 46_000, contacted: { at: iso(now - day), via: "gmail", to: "bela@belafashion.com", person: null } }),
  ];
  const fixed = creators.length;
  const plats = ["youtube", "tiktok", "instagram"] as const;
  for (let k = 0; k < (o.more ?? 0); k++) {
    const p = plats[k % 3]!;
    const id = p === "youtube" ? `UCrigmore${String(k).padStart(4, "0")}` : `77${String(k).padStart(8, "0")}`;
    const name = `Rig Creator ${k + 1}`;
    creators.splice(0, 0, base(p, id, name, `@rigcreator${k + 1}`, [], [k % 5, (k % 5) + 2, (k % 5) + 4], `Made-up video ${k + 1}`, {
      email: k % 2 ? `rig${k + 1}@example.com` : null,
      email_source: k % 2 ? "YouTube About" : undefined,
      subscriber_count: 1_000 + ((k * 7919) % 900_000),
    }));
  }
  for (let i = 0; i < creators.length; i++) {
    const c = creators[i]!;
    const real = i < creators.length - fixed;
    await avatar(join(cdir, "avatars"), c.avatar_url, i, c.name[0]!, real ? 800 : 160);
    for (const [j, v] of c.recent_videos.entries()) await thumb(join(cdir, "avatars"), v.thumbnail_url, i + j, c.platform !== "youtube", real);
  }
  const seen = creators.flatMap((c) => [`${c.platform}:${c.platform_id}`, `${c.platform}:${c.handle.toLowerCase()}`]);
  // The last run found the first five (newest last in the file: the lists show Lia, Caio… first).
  const ids = creators.slice(creators.length - fixed, creators.length - fixed + 5).map((c) => `${c.platform}:${c.platform_id}`).reverse();
  // History: the last run, and a few others, one of each ending (an error, Stop, nobody new, the target in).
  const idOf = (name: string): string => {
    const c = creators.find((x) => x.name === name)!;
    return `${c.platform}:${c.platform_id}`;
  };
  const hour = 3_600_000;
  const past = (platform: string, query: string, ago: number, mins: number, more: Record<string, unknown>) => ({ id: `run-${now - ago}`, platform, query, gapDays: 14, target: 20, startedAt: now - ago, endedAt: now - ago + mins * 60_000, found: 0, known: 0, ids: [] as string[], outcome: "done", ...more });
  const runs = [
    past("youtube", "dress to impress", 3 * day, 7, { found: 5, known: 2, ids, outcome: "exhausted" }),
    past("youtube", "vestindo inscritos", day + 2 * hour, 3, { target: 1, found: 1, ids: [idOf("Duda Robux")], outcome: "done" }),
    past("youtube", "roblox fashion", 4 * hour, 2, { known: 7, outcome: "none" }),
    past("tiktok", "dti", 2.5 * hour, 4, { found: 1, known: 3, ids: [idOf("Nina Fits")], outcome: "stopped" }),
    past("instagram", "brookhaven", hour, 5, { found: 1, ids: [idOf("Gui Brookhaven")], outcome: "failed", error: "Instagram answered 429 twice: try again in a few minutes." }),
  ];
  writeFileSync(
    join(cdir, "state.json"),
    JSON.stringify({
      v: 2,
      settings: { platform: "youtube", query: "dress to impress", gapDays: 14, target: 20, lastTemplate: "" },
      creators: creators.slice().reverse(),
      seen: [...seen, "youtube:UCrigold1", "youtube:UCrigold2", "tiktok:@oldone"],
      run: o.running
        ? { running: true, label: "YouTube", platform: "youtube", query: "dress to impress", startedAt: now - 95_000, endedAt: 0, status: "Running…", found: 5, target: 20, considered: 11, dropped: 3, known: 2, ids, line: "Checking Duda Robux…" }
        : { running: false, label: "YouTube", platform: "youtube", query: "dress to impress", startedAt: now - 3 * day, endedAt: now - 3 * day + 410_000, status: "Done: 5 new leads (no more for this term) · 2 already collected, passed over", found: 5, target: 20, considered: 19, dropped: 9, known: 2, ids, line: "" },
      log: [],
      runs,
      // (the rig is offline: an update going is shown as it was saved)
      ...(o.updating ? { updates: { available: fixtureUpdate(creators.filter((c) => !("restricted" in c && c.restricted)).map((c) => `${c.platform}:${c.platform_id}`), o.updating === "going") } } : {}),
    }),
  );
}

/** An update with every kind of lead: updated, one that failed, and some left. */
function fixtureUpdate(ids: string[], going: boolean): Record<string, unknown> {
  const done = Object.fromEntries(ids.slice(0, Math.ceil(ids.length / 2)).map((id, i) => [id, i === 1 ? "Not found" : ""]));
  return { ids, done, left: going ? {} : { tiktok: "stopped: it refused a read (HTTP 403), resting until tomorrow 14:20" }, startedAt: Date.now() - 60_000, endedAt: going ? 0 : Date.now(), end: going ? "" : "done", resumes: 0 };
}

if (import.meta.main) {
  const [dir, mode] = process.argv.slice(2);
  if (!dir) throw new Error("usage: bun ts/rig/collector-fixture.ts <dir> [running|updating|updated]");
  await writeCollectorFixture(dir, { running: mode === "running", ...(mode === "updating" ? { updating: "going" as const } : mode === "updated" ? { updating: "ended" as const } : {}) });
  console.log(`collector fixture in ${dir}`);
}
