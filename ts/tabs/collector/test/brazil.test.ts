import { describe, expect, it } from "bun:test";
import { isBrazilian, nationality } from "../lib/brazil.ts";
import type { RecentVideo } from "../lib/types.ts";

const vids = (...titles: string[]): RecentVideo[] => titles.map((title, i) => ({ video_id: String(i), title, url: "", thumbnail_url: null, published_at: null, view_count: null, is_short: false }));
const lead = (o: { country?: string | null; description?: string | null; titles?: string[]; links?: string[]; email?: string | null }) => ({
  country: o.country ?? null,
  description: o.description ?? null,
  links: (o.links ?? []).map((url) => ({ label: null, url })),
  recent_videos: vids(...(o.titles ?? [])),
  email: o.email ?? null,
});

describe("nationality (pt-BR creators)", () => {
  it("the channel's country: Brazil / BR / Brasil is Brazilian, whatever they write", () => {
    expect(["Brazil", "BR", "brasil", " bra "].map((country) => nationality(lead({ country, titles: ["Roblox but I can't jump"] })))).toEqual(["br", "br", "br", "br"]);
  });

  it("another country with nothing Portuguese is foreign; with Portuguese titles it's Brazilian (a channel's country can be wrong), except Portugal", () => {
    expect(nationality(lead({ country: "United States", titles: ["the truth...", "I Got Every Roblox Bedwars Achievement"] }))).toBe("foreign");
    expect(nationality(lead({ country: "United States", description: "Subscribe if you like Nanndo! :D", titles: ["SE EU TOCAR NO VERDE VIRO O FRANKENSTEIN", "NÃO POSSO TOCAR NO AMARELO OU O VÍDEO TERMINA", "NÃO POSSO TOCAR NA ÁGUA"] }))).toBe("br");
    expect(nationality(lead({ country: "Portugal", titles: ["Não acredito nisto", "O melhor vídeo de sempre, não percam"] }))).toBe("foreign");
    // a country alone (no text) still says foreign
    expect(nationality(lead({ country: "India" }))).toBe("foreign");
  });

  it("no country: Portuguese bio or titles are Brazilian; enough words with nothing Portuguese are foreign", () => {
    expect(nationality(lead({ description: "oi, oi gente, eu sou a duda! inscreva-se e ative o sininho para não perder nenhum vídeo!" }))).toBe("br");
    expect(nationality(lead({ titles: ["louquinhas 😍 kkkkkkkkkkk @Natasha", "Partiu 17 da Luluca"] }))).toBe("br");
    expect(nationality(lead({ description: "Join my discord for inquiries! Roblox: YepImFloriz", titles: ["E-girl wants me to bark 💀", "The Axiity Situation...", "blud got terrified 💀"] }))).toBe("foreign");
    // another script (Thai), Vietnamese (whose ã and õ aren't Portuguese), Spanish
    expect(nationality(lead({ titles: ["Roblox : Temple Fair Tycoon 🛕 สร้างงานวัด ทำเงิน", "สอนวิธีทำเควส รีโรลฟรี"] }))).toBe("foreign");
    expect(nationality(lead({ titles: ["Tại Sao 500k Người Đang Chơi Game Roblox Này?", "Gờ Quen SỞ HỮU Quả Trứng HIẾM NHẤT Trong Update", "Mình Đã Săn Thành Công"] }))).toBe("foreign");
    expect(nationality(lead({ description: "Hola! Soy Juan y este es mi canal de juegos", titles: ["El mejor juego del año", "Jugando con los amigos"] }))).toBe("foreign");
    // a language it has no words for (Indonesian), no country: unknown, not foreign
    expect(nationality(lead({ titles: ["AKU BANJIRIN RUMAHKU SENDIRI DI ROBLOX", "AKU JADI PEMBURU ANOMALI DI KERETA ROBLOX"] }))).toBe("unknown");
  });

  it("a stray Portuguese word in an English channel doesn't make it Brazilian; an English bio over Portuguese titles does", () => {
    expect(nationality(lead({ country: "United States", titles: ["I went to Brasil!", "Roblox but every second I grow", "My new house tour"] }))).toBe("foreign");
    expect(nationality(lead({ description: "💗 Hi guys, welcome to my channel! I'm Nicolly, but you can call me Nic", titles: ["A MENINA EXCLUÍDA É DONA DO CAMINHÃO COM PISCINA", "GANHEI UM PRESENTE MISTERIOSO"] }))).toBe("br");
    // styled letters (𝗙𝗜𝗭 𝗨𝗠 …) read as plain ones
    expect(nationality(lead({ titles: ["𝗙𝗜𝗭 𝗨𝗠 𝗧𝗜𝗠𝗘 𝗙𝗨𝗟𝗟 𝗦𝗘𝗖𝗥𝗘𝗧𝗢 𝗖𝗢𝗠 𝗔𝗦 𝗠𝗘𝗟𝗛𝗢𝗥𝗘𝗦", "𝗧𝗢𝗗𝗢𝗦 𝗔𝗦 𝗡𝗢𝗩𝗜𝗗𝗔𝗗𝗘𝗦 𝗖𝗛𝗘𝗚𝗢𝗨 𝗠𝗨𝗜𝗧𝗔 𝗖𝗢𝗜𝗦𝗔 𝗡𝗢𝗩𝗔"] }))).toBe("br");
  });

  it("short Portuguese titles add up (a lead keeps its 3 newest)", () => {
    expect(nationality(lead({ description: "Inscreva-se se você gosta da DUDA e do MARCELO!", titles: ["DESCENDO A ESTRADA MAIS PERIGOSA DE BIKE do ROBLOX!", "JOGUEI O ROBLOX APENAS PARA GAROTAS…"] }))).toBe("br");
    expect(nationality(lead({ description: "Um pouco de Free Fire, jogos aleatórios e vlogs...", titles: ["MARADONA!!! 😱🇦🇷 FC Mobile", "THE LAST OF US 2 - O INÍCIO", "GASTEI $10.000 FC POINTS NAS ÚLTIMAS LENDAS DO FC MOBILE!"] }))).toBe("br");
  });

  it("a .br address (link, email, bio) is Brazilian", () => {
    expect(nationality(lead({ description: "💌assessoria@danysousa.com.br Insta:@danysousa_yt" }))).toBe("br");
    expect(nationality(lead({ email: "joao@gamerbiz.com.br" }))).toBe("br");
    expect(nationality(lead({ links: ["https://loja.exemplo.com.br/x"] }))).toBe("br");
    // not a .br look-alike
    expect(nationality(lead({ links: ["https://brand.com/br-team"] }))).toBe("unknown");
  });

  it("too little to tell is unknown (not Brazilian)", () => {
    expect(nationality(lead({}))).toBe("unknown");
    expect(nationality(lead({ description: "juliapapile@kr3w.gg" }))).toBe("unknown");
    expect(nationality(lead({ titles: ["Q?", "LOL"] }))).toBe("unknown");
    expect(isBrazilian(lead({}))).toBe(false);
  });
});
