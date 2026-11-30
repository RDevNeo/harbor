import { AccountService, hostPort, lanAddrs, loadOrCreate, readMe } from "@harbor/net";
import { secrets, type Store, stateDir } from "@harbor/store";
import { accountTab } from "./logic/settings-account.ts";
import { secretsTab } from "./logic/settings-secrets.ts";
import { connectionsTab } from "./logic/settings-connections.ts";
import { realView } from "./logic/settings-integrations.ts";
import { mcp } from "@harbor/mcp";
import { type BlockTab } from "./logic/settings-blocks.ts";
import { type Tab } from "./logic/pages.ts";
import { type SettingsRuntime, devicesHost } from "./settingsrun-devices.ts";

/** The tabs drawn from blocks, over this PC's store. `refresh` redraws the page when something outside changed. */
export async function blockTabs(store: Store, refresh: () => void, copy: (text: string) => void, runtime?: SettingsRuntime, open: (t: Tab) => void = () => {}): Promise<Map<Tab, BlockTab>> {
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
  const apps = realView();
  conn?.onChange(() => refresh());
  tabs.set(
    "connections",
    connectionsTab({
      view: () => conn?.view() ?? null,
      refresh: () => void conn?.refresh(),
      rename: (id, l) => conn?.rename(id, l) ?? Promise.resolve(),
      setUses: (id, w) => conn?.setUses(id, w) ?? Promise.resolve([]),
      setDefault: (id, p) => conn?.setDefault(id, p) ?? Promise.resolve(),
      removal: (id) => {
        if (!conn) throw new Error("Persons isn't running here");
        return conn.removal(id);
      },
      remove: (id, e) => conn?.remove(id, e) ?? Promise.resolve({ ok: true as const }),
      restore: (id) => conn?.restore(id) ?? Promise.resolve(),
      agents: () => ({ gmail: apps.googleAccounts("gmail"), whatsapp: apps.signedIn("whatsapp") ? apps.whatsappLine(mcp.app("whatsapp")?.about ?? "").text : "" }),
      open: (t) => open(t),
      changed: () => refresh(),
    }),
  );
  tabs.set("secrets", secretsTab({ store, path: secrets.secretsPath(), chatLabel, told: () => {}, now }));
  return tabs;
}
