import type { EnviosHost } from "./logic/settings-spokenvios.ts";
import { loadRemote, loadTokens, scopeHasDevice, usablePcs, newTailnet, readMe, remoteDevices, renamePc, saveRemote, setHelloName, type AccountService, type Hub, type Mesh } from "@harbor/net";
import type { ConnectionsHost } from "./logic/settings-connections.ts";
import type { AppCard } from "./logic/apps-cards.ts";
import { harborVersion } from "@harbor/mcp";
import { type Store } from "@harbor/store";
import { homedir } from "node:os";
import { type DevicesHost } from "./logic/settings-devices.ts";

/** The running app supplies its existing services; isolated screenshot runners use the store alone. */
export interface SettingsRuntime {
  account: AccountService;
  hub: Hub;
  mesh: Mesh;
  /** This Harbor's own version (the mesh advertises an older one to old peers). */
  version: string;
  /** Settings › Connections (the hub's connections.ts); absent: the page says Persons isn't there. */
  connections?: {
    view: ConnectionsHost["view"];
    refresh(): unknown;
    onChange(f: () => void): () => void;
    cardRemoval: ConnectionsHost["removal"];
    removeCard: ConnectionsHost["remove"];
    signInPicture(account: string): Promise<{ data: string; mime: string }>;
    reconnect: ConnectionsHost["reconnect"];
    session: ConnectionsHost["session"];
    add: ConnectionsHost["add"];
    addInstagram: ConnectionsHost["addInstagram"];
    addTiktok?(browser?: string): Promise<string>;
    importAgain?(key: string): Promise<unknown>;
    addState: ConnectionsHost["addState"];
    cancelAdd: ConnectionsHost["cancelAdd"];
    addDiscord: ConnectionsHost["addDiscord"];
    discordSignIn: ConnectionsHost["discordSignIn"];
    discordShow: ConnectionsHost["discordShow"];
    discordHide: ConnectionsHost["discordHide"];
    removeNewDiscord: ConnectionsHost["removeNewDiscord"];
    aiWhatsappFree(): boolean;
    aiWhatsappLinking(): { qr: string; note: string } | undefined;
    aiWhatsappLink(): void;
    aiWhatsappCancel(): void;
    apps(): AppCard[];
    appAct(what: string, id: string, value: string): string;
  };
  /** Settings › SpokEnvios (Persons' spokenvios.ts); absent: the page says Persons isn't there. */
  spokenvios?: EnviosHost & { onChange(f: () => void): () => void };
}

export function devicesHost(store: Store, refresh: () => void, myFp: () => string, copy: (text: string) => void, runtime?: SettingsRuntime): DevicesHost {
  return {
    now: () => Math.floor(Date.now() / 1000),
    me: () => runtime?.hub.mesh.me ?? readMe(store),
    myFp,
    versionLabel: () => runtime?.version ?? harborVersion(),
    // The PCs of the workspaces this account is a member of: the ones it uses (account.ts `pcScope`).
    peers: () => (runtime ? usablePcs(runtime.account.directory(), myFp()) : []),
    meshPeers: () => [...(runtime?.hub.mesh.peers.values() ?? [])],
    rename(name) {
      const me = renamePc(store, name);
      if (runtime) {
        // Peers read it in their next hello, phones in their next poll, the workspace's directory on the next register.
        runtime.hub.mesh.me = { ...runtime.hub.mesh.me, name: me.name };
        setHelloName(me.name);
        runtime.account.poke();
      }
      refresh();
    },
    copy,
    // Phones signed in with an account (the ones from before accounts can only update their app).
    // Each by the device name the Devices panel shows (what the phone last said, here or on another PC), else its token's.
    phones: () => {
      const seen = runtime?.hub.pairedPhones() ?? [];
      return (runtime?.hub.tokens ?? loadTokens(store))
        .filter((t) => t.account !== "")
        .map((t) => ({ fp: t.fp, name: seen.find((p) => p.group === t.group && p.name.trim() !== "")?.name.trim() || t.name.trim(), account: t.account, accountName: t.account_name }));
    },
    signOutPhone(fp) {
      if (!runtime) return;
      void runtime.account.removeDevice(fp).then(() => {
        runtime.hub.tokens = runtime.hub.tokens.filter((t) => t.fp !== fp);
        runtime.hub.tokensDirty = true;
        refresh();
      });
    },
    ssh: {
      // An SSH device that is a Harbor PC this account doesn't use (not a member of its workspace) isn't listed.
      devices: () =>
        remoteDevices({ home: homedir(), selfExe: () => null, sshConfig: () => [], probe: () => undefined }, loadRemote(store), newTailnet()).filter(
          ([d]) => !runtime || scopeHasDevice(runtime.account.scope(), d.id, runtime.hub.mesh.peers.has(d.id)),
        ),
      remove(id) {
        const cfg = loadRemote(store);
        saveRemote(store, { ...cfg, devices: cfg.devices.filter((d) => d.id !== id) });
        refresh();
      },
    },
  };
}
