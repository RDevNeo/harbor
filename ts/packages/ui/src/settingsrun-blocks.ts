import { enviosTab } from "./logic/settings-spokenvios.ts";
import { AccountService, hostPort, lanAddrs, loadOrCreate, readMe } from "@harbor/net";
import { secrets, type Store, stateDir } from "@harbor/store";
import { accountTab } from "./logic/settings-account.ts";
import { secretsTab } from "./logic/settings-secrets.ts";
import { connectionsTab } from "./logic/settings-connections.ts";
import { type BlockImage, type BlockTab } from "./logic/settings-blocks.ts";
import { mcp } from "@harbor/mcp";
import { appTiles } from "./applogos.ts";
import { ICONS } from "./icons.ts";
import { type Tab } from "./logic/pages.ts";
import { type SettingsRuntime, devicesHost } from "./settingsrun-devices.ts";

/** The tabs drawn from blocks, over this PC's store. `refresh` redraws the page when something outside changed. */
export async function blockTabs(store: Store, refresh: () => void, copy: (text: string) => void, runtime?: SettingsRuntime, dark: () => boolean = () => true): Promise<Map<Tab, BlockTab>> {
  const tabs = new Map<Tab, BlockTab>();
  let ready = false;
  const now = () => Math.floor(Date.now() / 1000);
  const port = Number(store.get("hub_api_port") ?? "47950");
  const account = runtime?.account ?? new AccountService({
    kv: store,
    stateDir: stateDir(),
    identity: () => loadOrCreate(stateDir()),
    me: () => readMe(store),
    addrs: () => lanAddrs().map((a) => hostPort(a, port)),
    version: "0.108.0",
    onChange: () => {
      if (ready) refresh();
    },
  });
  if (runtime) {
    // The running app's account: Settings redraws when it changes (an accepted invitation leaves the list).
    runtime.account.subscribe(() => refresh());
  } else account.load();
  ready = true;
  const myFp = () => loadOrCreate(stateDir()).fp;
  const devices = devicesHost(store, refresh, myFp, copy, runtime);
  const online = () => new Set([...(runtime?.hub.mesh.peers.values() ?? [])].filter((p) => p.online).map((p) => p.fp));
  // People's photos load in the background (sharp only once one is asked for); the page draws again when one came.
  const { photos } = await import("@harbor/media");
  const photo = photos.source(() => refresh());
  tabs.set("account", accountTab({ account, myFp, onlineFps: online, openUrl: () => {}, now, devices, photo }));
  const chatLabel = (id: number): string => {
    const c = store.chats().find((x) => x.id === id);
    return c === undefined ? "" : c.role === "sub" ? `${c.name} · ${c.title}` : c.title;
  };
  // Connections: the running hub's accounts; a window without one says Persons isn't there.
  const conn = runtime?.connections;
  conn?.onChange(() => refresh());
  const { loadQr } = await import("./qr.ts");
  const qrOf = await loadQr();
  // the apps' logos, as the old Integrations cards drew them (a picture, else a glyph)
  const tiles = await appTiles();
  const logo = (name: string): { image: BlockImage | null; icon: string } => {
    const t = tiles(name, dark());
    return t.kind === "image" ? { image: t.logo, icon: "" } : { image: null, icon: t.kind === "glyph" ? t.glyph : ICONS.PLUG };
  };
  const none = (): never => {
    throw new Error("Persons isn't running here");
  };
  tabs.set(
    "connections",
    connectionsTab({
      view: () => conn?.view() ?? null,
      refresh: () => void conn?.refresh(),
      removal: (key) => (conn ?? none()).cardRemoval(key),
      remove: async (key, e) => (conn ?? none()).removeCard(key, e),
      picture: async (account) => {
        // (cropped to the code by the hub, and kept only here, in memory, while it's shown)
        const got = await (conn ?? none()).signInPicture(account);
        const { sharpLib } = await import("@harbor/media");
        const sharp = await sharpLib();
        const { data, info } = await sharp(Buffer.from(got.data, "base64")).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        return { width: info.width, height: info.height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
      },
      reconnect: (key) => (conn ?? none()).reconnect(key),
      session: async (key, cookie) => (conn ?? none()).session(key, cookie),
      add: (kind) => (conn ?? none()).add(kind),
      addInstagram: (cookie) => (conn ?? none()).addInstagram(cookie),
      addTiktok: async (browser) => {
        const c = conn ?? none();
        if (!c.addTiktok) throw new Error("This Hub can't add TikTok");
        return c.addTiktok(browser);
      },
      importAgain: async (key) => {
        const c = conn ?? none();
        if (!c.importAgain) throw new Error("This Hub can't import a sign-in");
        await c.importAgain(key);
      },
      addState: (id) => (conn ?? none()).addState(id),
      cancelAdd: (id) => (conn ?? none()).cancelAdd(id),
      addDiscord: (name) => (conn ?? none()).addDiscord(name),
      discordSignIn: (account) => (conn ?? none()).discordSignIn(account),
      discordShow: (account) => (conn ?? none()).discordShow(account),
      discordHide: (account) => (conn ?? none()).discordHide(account),
      removeNewDiscord: (account) => (conn ?? none()).removeNewDiscord(account),
      qrImage: (text) => qrOf(text),
      changed: () => refresh(),
      aiWhatsappFree: () => conn?.aiWhatsappFree() ?? false,
      aiWhatsappLinking: () => conn?.aiWhatsappLinking(),
      aiWhatsappLink: () => (conn ?? none()).aiWhatsappLink(),
      aiWhatsappCancel: () => conn?.aiWhatsappCancel(),
      apps: () => conn?.apps() ?? [],
      appAct: (what, id, value) => conn?.appAct(what, id, value) ?? "",
      logo,
      pendingUrl: (id) => mcp.pending(id)?.url,
      openUrl: (url) => mcp.openUrl(url),
      copyText: (text) => copy(text),
    }),
  );
  // SpokEnvios: the running hub's alerts (Persons); a window without one says Persons isn't there
  const envios = runtime?.spokenvios;
  envios?.onChange(() => refresh());
  tabs.set("spokenvios", enviosTab(envios ?? { view: () => null, setKey: async () => {}, clearKey: () => {}, setSettings: () => {}, tick: async () => {} }, refresh));
  tabs.set("secrets", secretsTab({ store, path: secrets.secretsPath(), chatLabel, told: () => {}, now }));
  return tabs;
}
