// Settings › Connections on made-up accounts, for the PC's screenshots (scripts/shot --empty --view settings:connections
// --env HARBOR_FAKE_CONNECTIONS=rig): the hub's own Connections (connections.ts) over an in-memory registry, with how
// each account is said here. Some are signed out, so the page shows what the user sees: a signed-out Discord, Gmail or
// WhatsApp has no card, an Instagram held up by Instagram's check keeps its, and so does a TikTok whose session TikTok ended. The AI's own logins join them (a Gmail address of
// Persons' and one of its own, a WhatsApp link of a number Persons has signed out), and Apps has made-up sign-ins.
// Nothing signs in; nothing is written.
import { registerHosts, Registry, type Account } from "../packages/connections/src/index.ts";
import { Connections } from "../connections.ts";
import { appCards } from "../packages/ui/src/logic/apps-cards.ts";

export async function fakeConnections(): Promise<Connections> {
  const reg = new Registry(null);
  const host = (port: number, id: string, username: string, owner: { who: "me" } | { who: "person"; name: string } = { who: "me" }) => ({ port, tokenFile: `.config/rig-${port}/token`, user: { id, username }, name: username, owner });
  registerHosts(reg, { machine: "MacBook", hosts: [host(9001, "900000000000000009", "mara_lind"), host(9002, "900000000000000010", "rui.partner", { who: "person", name: "Rui" }), host(9003, "900000000000000011", "mara_shop")] });
  const local = (id: string, kind: "gmail" | "whatsapp" | "instagram" | "tiktok", value: string, username?: string): string => {
    const a = reg.addRuntime({ id, kind, type: "local", host: "", instance: null, secret: `persons/rig/${id}` });
    reg.sawIdentity(id, { value, ...(username ? { username } : {}) });
    return a.id;
  };
  local("rig-gmail-1", "gmail", "mara.lind@example.com");
  const g2 = local("rig-gmail-2", "gmail", "studio.partnerships.team@example.com");
  local("rig-whatsapp-1", "whatsapp", "5521987654321", "+5521987654321");
  const w2 = local("rig-whatsapp-2", "whatsapp", "5521911112222", "+5521911112222");
  const i1 = local("rig-instagram-1", "instagram", "5550001", "mara.studio");
  const t1 = local("rig-tiktok-1", "tiktok", "7000000000000000001", "mara.studio");
  const shop = reg.byIdentity("discord", "900000000000000011")!.id;
  const status = async (a: Account): Promise<{ ready: boolean; note: string; host?: string; live?: boolean; signedOut?: boolean }> => {
    if (a.id === shop) return { ready: false, note: "Sign in on the MacBook", host: "login", signedOut: true };
    if (a.id === g2) return { ready: false, note: "Google signed this session out: connect Gmail again", live: true, signedOut: true };
    if (a.id === w2) return { ready: false, note: "Signed out", live: true, signedOut: true };
    if (a.id === t1) return { ready: false, note: "TikTok signed this session out. Sign in to TikTok in your browser (Helium), then Import again", live: true, signedOut: true };
    if (a.id === i1) return { ready: false, note: "Instagram wants a check (checkpoint/challenge): open Instagram in Helium and do it there, then Import again", live: true, signedOut: true };
    return { ready: true, note: "", live: true, signedOut: false };
  };
  const no = async (): Promise<never> => {
    throw new Error("made-up accounts: nothing signs in here");
  };
  const c = new Connections({
    persons: () => ({
      registry: reg,
      sections: () => [{ id: "stores", name: "Stores" }],
      stores: () => [],
      status,
      change: async (fn) => fn(reg),
      signInPicture: no,
      connect: () => {},
      setSession: no,
      signOut: async () => {},
      addAccount: no,
      addState: () => ({ status: "gone", qr: null, error: "", login: "" }),
      cancelAdd: async () => {},
      addDiscord: no,
      discordSignIn: no,
      discordShow: no,
      discordHide: no,
      removeNewDiscord: no,
    }),
    projects: () => [],
    collector: false,
    coach: false,
    pcName: (id) => id,
    ai: {
      gmail: () => ["mara.lind@example.com", "mara.ai.helper@example.com"],
      gmailSignOut: () => {},
      whatsapp: () => ({ number: "5521911112222", login: "+5521911112222", ready: true, note: "" }),
      whatsappSignOut: no,
      whatsappLink: () => {},
      whatsappLinking: () => undefined,
      whatsappError: () => undefined,
      whatsappCancel: () => {},
    },
    apps: {
      cards: () =>
        appCards({
          pending: () => undefined,
          signedIn: (id) => id === "github" || id === "vercel" || id === "convex",
          expired: () => false,
          account: (id) => ({ github: "mara-lind-dev", vercel: "mara.lind@example.com" })[id],
          error: () => undefined,
          locals: () => [{ id: "playwright", label: "Playwright", found: true, note: null }],
          isOff: () => false,
        }),
      act: () => "",
    },
  });
  await c.refresh(true);
  return c;
}
