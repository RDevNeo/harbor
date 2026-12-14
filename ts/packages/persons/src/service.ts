// The Persons engine: Person Hub's useHub (creators-hub/src/lib/useHub.ts) moved out of the page into
// Hub's engine, so the Slint tab and the phone (routes.ts) share one state. It owns data.json, the
// connections (Discord, Gmail, WhatsApp), their conversations, presence, typing and the outgoing
// queue, and refreshes profiles and photos in the background. Every change bumps `rev`.
import { randomBytes } from "node:crypto";
import { addPending, connectionsDir, cropSignInPicture, DiscordHosts, dropPending, hostClash, hostFailure, INSTANCE_NAME, isMine, machinesFile, noteOf, readMachine, Registry, readHosts, readRegistry, registerHosts, runSetup, setupRemote, setupSsh, pinPending, type Account, type HostClient, type HostSignIn, type HostStatus, type Place as UsePlace, type Runtime, type SetupResult, type SignInLook } from "@harbor/connections";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { browserCookies } from "@harbor/os";
import { allPeers, chatKey, chatsFor, facets, KIND_LABEL, peerOf, personSections, phoneVariants, SECTION_LABEL, seenKey, serves, storeChats, validPeer, type ChatRef } from "./model/accounts.ts";
import { freshIncoming, type IncomingLine } from "./incoming.ts";
import { contactConflict, resolveContact, whatsAppContactToSave, type AddKind } from "./model/personal.ts";
import { linkPeople, unlinkPerson } from "./model/link.ts";
import { lastMessage, mergeMessages } from "./model/conversation.ts";
import { deleteMode } from "./model/deleteMsg.ts";
import { movePerson, type Place } from "./model/move.ts";
import { groupOf, setGroup, tidyGroups } from "./model/spokpay-group.ts";
import { DEFAULT_LISTS, SEEN_KEY } from "./model/data.ts";
import { applyDiscordUser, applyPhoto, applySocialPhoto, awaitsDiscord, cleanUsername, emailsOf, exactUser, matchDiscordUser, inScope, isSettled, personLabel, photoStale, renamePerson, sameUsername, settlePerson, socialPhotoKey, socialPhotoSources, socialPhotoStale, staleProfiles, unsettlePerson, wakeSettled } from "./model/data.ts";
import { mergePresence, PRESENCE_RANK, rowStatus, type RowStatus } from "./model/presence.ts";
import { applyTyping, expireTyping, typingAfterMessages, type TypingState } from "./model/typing.ts";
import { badgeChats, chatUnread, composerChat, laterMark, migrateAllSeen, ownReplyMark, seenOf } from "./model/readState.ts";
import type { AppData, ChannelKind, ChannelUser, ConnEvent, ConnState, Conversation, LookupResult, Message, OutgoingFile, Person, PresenceStatus, SectionId, SendResult, SpokpayGroup } from "./model/types.ts";
import type { Connection, ConnFactory, ConnMeta } from "./conn/types.ts";
import { attachmentFileName, discordCacheFile } from "./conn/discord-core.ts";
import { findSent, SENT_LOOKUP } from "./conn/discord-inbox.ts";
import { sharedEngine, type TtEngine } from "./conn/tiktok-engine.ts";
import { attachmentFile as storeChatFile, STORE_CHAT_ID } from "./conn/spokpay-chat.ts";
import { localRuntime, metasOf, openRegistry, regKind, renameSeen, retireCreatorUses, sessionPath, writeMirror } from "./connmigrate.ts";
import { DataFile, loadConnections, loadOutgoing, personsDir, saveOutgoing } from "./store.ts";

export interface Outgoing {
  key: string;
  text: string;
  files?: OutgoingFile[];
  replyTo?: string;
  subject?: string;
  status: "sending" | "failed";
  error?: string;
  /** It may have gone (SendResult.unsure): it leaves by itself once its message shows up. */
  unsure?: boolean;
  /** The chat's newest messages before it: none of them is it. */
  before?: string[];
  at: string;
}

export type Typing = TypingState;

export interface Slice {
  state: ConnState;
  convos: Record<string, Conversation>;
  outgoing: Record<string, Outgoing[]>;
  presence: Record<string, PresenceStatus>;
  lastSeen: Record<string, number>;
  typing: Typing;
}

/** A connection as the views see it (meta + live slice). */
export interface ConnView extends ConnMeta, Slice {
  /** The registry's account (packages/connections). */
  account: string;
  label: string;
  connected: boolean;
}

/** Add contact's outcome: the person, and when they were already in Persons, as whom and what changed. */
export interface AddedContact {
  person: Person;
  existed: boolean;
  /** Their name before (existed). */
  was: string;
  /** They weren't in Personal before. */
  joined: boolean;
  /** The name typed became theirs. */
  renamed: boolean;
}

export interface RowInfo {
  lastAt?: string;
  /** Unread messages plus the Person AI's answers not seen yet (`aiUnread` of them). */
  unread: number;
  aiUnread?: number;
  presence?: PresenceStatus;
  status?: RowStatus;
  channel?: ChannelKind;
  typing?: "typing" | "recording";
}

/** A person just wrote (new messages from them, live: not history, not the user's own). */
export interface Incoming {
  person: Person;
  /** The section the chat is theirs in, and the chat's key (`<connection id>:<peer>`): the API's `section` and `account`. */
  section: SectionId;
  account: string;
  channel: ChannelKind;
  lines: IncomingLine[];
}

/** A message that went out (onSent): on which connection, to whom there, when. */
export interface Sent {
  connId: string;
  kind: ChannelKind;
  section: SectionId;
  /** Who it went to on that connection: an email, WhatsApp digits, a Discord or Instagram id. */
  peer: string;
  at: string;
}

/** An account in a section's picker. */
export interface AccountInfo {
  id: string;
  kind: ChannelKind;
  /** "Ana · @ana" */
  label: string;
  username: string | null;
  /** "me", a person's name, or "unknown" (someone else's, as far as Hub knows). */
  owner: string;
  ready: boolean;
  /** Why it can't be used now ("" when it can). */
  note: string;
  /** This section uses it; it's the section's default of its kind. */
  used: boolean;
  default: boolean;
  /** Every section that uses it. */
  sections: SectionId[];
  /** The sign-in a section that starts to use it gets: the one its other sections use most (one, even when the account has
   *  several sign-ins here, e.g. two linked WhatsApp devices of one number, so the picker offers the account once). */
  runtimes: string[];
  /** The user's own, at Discord's sign-in page: its picture can be asked for. */
  canSignIn: boolean;
}

/** "Ana · @ana", else whichever is known. */
export function accountLabel(a: Account): string {
  const who = a.identity?.username ?? a.identity?.value ?? "";
  const name = (a.kind === "discord" || a.kind === "tiktok" || a.kind === "instagram") && who && !/^\d+$/.test(who) && !who.startsWith("@") ? `@${who}` : who;
  return [a.label, name].filter((x, i, l) => x && l.indexOf(x) === i).join(" · ") || KIND_LABEL[a.kind];
}

export interface ServiceOptions {
  dir?: string;
  factories?: Partial<Record<ChannelKind, ConnFactory>>;
  /** TikTok's engine (tests: a stand-in; else the one this Hub runs, conn/tiktok-engine.ts). */
  tiktokEngine?: TtEngine;
  openExternal?: (url: string) => void;
  /** Social profile picture of a URL (YouTube / TikTok): https URL, null = none, undefined = couldn't read. */
  socialPhoto?: (url: string) => Promise<string | null | undefined>;
  /** No background refreshes, no connections started (screenshot rig, tests). */
  offline?: boolean;
  /** Offline, the connections drawn as connected (the screenshot rig's composer); nothing is sent. */
  offlineConnected?: boolean;
  /** Kinds whose connections still run with `offline` (they need no network: the SpokPay chat's mock). */
  liveOffline?: ChannelKind[];
  /** Hub's connections registry's folder: <hub data>/connections, or one inside `dir` when that isn't Hub's own. */
  connections?: string;
  /** Where Hub is installed (hub-machines, which knows the MacBook, is beside it). */
  installDir?: string;
  /** Tests: the Discord accounts' clients. */
  discord?: (registry: Registry) => Pick<DiscordHosts, "client" | "stop" | "signIn">;
  /** How long a save waits for a Discord username's id (findDiscordSoon); 4 s. */
  discordWaitMs?: number;
  /** Tests: the MacBook's setup script for a new Discord Host instance (macsetup.ts), run another way. */
  discordSetup?: (verb: "create" | "remove", name: string, machine: string) => Promise<SetupResult>;
}

/** How a sign-in added from Settings › Connections is going (`PersonsService.addState`). */
export interface AddState {
  status: ConnState["status"] | "refused" | "gone";
  /** WhatsApp's code to scan while it links. */
  qr: string | null;
  error: string;
  /** Who it signed in as, once it has. */
  login: string;
}

/** A Discord's sign-in, as Settings › Connections follows it (`PersonsService.discordSignIn`). */
export interface DiscordSignIn extends SignInLook {
  /** Signed in, and the one expected (or, a new one, pinned now). */
  done: boolean;
  /** The account signed in there is one Hub has already: this one isn't added (no duplicate). */
  refused: string;
  /** Hub made that instance and nobody signed in yet: it may be taken off the MacBook again. */
  removable: boolean;
}

const REFRESH_EVERY_MS = 30 * 60_000;
/** How long a save waits for a Discord username's id before answering (the lookup goes on after it). */
const DISCORD_WAIT_MS = 4000;
/** A username a Discord didn't find is asked of it again only after this long (opening their chat asks again). */
const FIND_MISS_MS = 10 * 60_000;
/** A Persons section, as a place in the registry. */
const placeOf = (section: SectionId): UsePlace => ({ type: "persons", id: section });
const emptySlice = (): Slice => ({ state: { status: "starting", me: null, gateway: "down" }, convos: {}, outgoing: {}, presence: {}, lastSeen: {}, typing: {} });
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const without = <T>(o: Record<string, T>, k: string): Record<string, T> => {
  const { [k]: _gone, ...rest } = o;
  return rest;
};

export class PersonsService {
  readonly dir: string;
  data: AppData | null = null;
  metas: ConnMeta[] = [];
  /** Hub's accounts and where they're used; what Persons shows as its connections is worked out from it. */
  registry = new Registry(null);
  private discord: Pick<DiscordHosts, "client" | "stop" | "signIn"> | null = null;
  /** <hub data>/connections: the registry's folder, and discord-hosts.json's. */
  private connDir = "";
  /** Sign-ins no Persons section uses (added in Settings › Connections, or taken off their last section): they run
   *  here all the same, so they sign in and the AI may use them, and nothing of theirs is shown in Persons. A sign-in is
   *  either a section's connection or one of these, never both (syncNow stops one before the other starts). */
  private spares = new Map<string, Connection>();
  private spareStates = new Map<string, ConnState>();
  /** Added sign-ins that turned out to be an account Hub has already: taken off again, and why. */
  private refusedAdds = new Map<string, string>();
  /** Added sign-ins that were an account Hub had, signed out: their session went into that account's own sign-in (its
   *  chats, places and read marks kept), and who it is. */
  private handedOver = new Map<string, string>();
  private handing = new Set<string>();
  private addingDiscord = false;
  /** Nothing may be saved over a registry that couldn't be read. */
  private registryBroken = false;
  private conns = new Map<string, Connection>();
  private slices = new Map<string, Slice>();
  private file: DataFile;
  private listeners = new Set<() => void>();
  private waiters = new Set<() => void>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private trackedKey = "";
  private awaitedKey = "";
  /** Discord username lookups, per connection and username (lowercase): an account found, or a miss and when. */
  private finds = new Map<string, { at: number; user: ChannelUser | null; run: Promise<ChannelUser | null> | null }>();
  private stopped = false;
  /** Connections whose cached chats are in (track answered): before that every message would look new. */
  private ready = new Set<string>();
  /** Message ids already announced as incoming (this run). */
  private announced = new Set<string>();
  private incoming = new Set<(m: Incoming) => void>();
  private sentTo = new Set<(s: Sent) => void>();
  rev = 1;
  /** What moved `rev` this run, by cause (a connection's slice part: `presence`, `convos`…, `data`, `touch`, `other`):
   *  `GET v1/persons/revs`, to tell which source keeps the state moving. */
  readonly bumps = new Map<string, number>();
  /** The Person AI's answers not seen yet of a person (and the people linked into them) in a section (null: all):
   *  counted in their row's unread, so the row, its section, its store and the tab show them. */
  aiUnread: ((ids: readonly string[], section: SectionId | null) => number) | null = null;

  /** No network (the screenshot rigs): nothing is downloaded. */
  get offline(): boolean {
    return !!this.o.offline;
  }

  constructor(private readonly o: ServiceOptions = {}) {
    this.dir = o.dir ?? personsDir();
    this.file = new DataFile(this.dir);
  }

  log(...a: unknown[]): void {
    try {
      mkdirSync(this.dir, { recursive: true });
      appendFileSync(join(this.dir, "persons.log"), `${new Date().toISOString()} ${a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")}\n`, { mode: 0o600 });
    } catch {
      // logging is best effort
    }
  }

  // ---------- lifecycle ----------

  async start(): Promise<void> {
    this.openConnections();
    this.metas = this.withStoreChats(this.metas);
    const load = (d: AppData): AppData => migrateAllSeen(renameSeen(d, (id) => this.registry.runtime(id)?.id ?? id), this.metas);
    this.data = load(this.file.load());
    const unsent = loadOutgoing(this.dir);
    for (const m of this.metas) this.slices.set(m.id, { ...emptySlice(), outgoing: unsent[m.id] ?? {} });
    this.outSaved = JSON.stringify(this.unsent());
    this.file.watch(() => this.data, (d) => {
      this.data = load(d);
      this.changed(false);
      this.retrack();
    });
    if (this.o.offline) {
      const status = this.o.offlineConnected ? "connected" : "signed-out";
      for (const m of this.metas) this.patch(m.id, (s) => ({ ...s, state: { status, me: null, gateway: this.o.offlineConnected ? "up" : "down" }, convos: this.cachedConvos(m) }));
      for (const m of this.metas) if (this.live(m)) this.open(m);
      this.retrack();
      this.changed(false);
      return;
    }
    for (const m of this.metas) this.open(m);
    for (const r of this.spareRuntimes()) this.openSpare(r);
    this.retrack();
    this.registry.onChange(() => {
      void this.syncConnections();
      this.changed(false);
    });
    this.timers.push(setTimeout(() => void this.refreshPhotos(), 6000), setInterval(() => void this.refreshPhotos(), REFRESH_EVERY_MS));
    this.timers.push(setTimeout(() => void this.refreshSocialPhotos(), 8000), setInterval(() => void this.refreshSocialPhotos(), REFRESH_EVERY_MS));
    this.changed(false);
  }

  /** The registry, and Persons' connections from it (migrated the first time: connmigrate.ts). */
  private openConnections(): void {
    const dir = this.o.connections ?? (this.dir === personsDir() ? connectionsDir() : join(this.dir, "connections"));
    this.connDir = dir;
    try {
      if (this.o.offline) {
        // (the screenshot rig and previews: nothing is written) the registry as it is, read only, when there's one
        const have = readRegistry(dir);
        if (have) {
          this.registry = new Registry(null, have);
          this.metas = metasOf(this.registry);
          return;
        }
        this.metas = loadConnections(this.dir);
        this.registry.update((d) => {
          for (const m of this.metas) {
            d.accounts.push({ id: `acc_${m.id}`, rev: 0, kind: regKind(m.kind), label: null, identity: null, owner: { who: "unknown" } });
            d.runtimes.push({ ...localRuntime(regKind(m.kind), m.id), rev: 0, account: `acc_${m.id}`, aliases: [] });
          }
          return d;
        });
        return;
      }
      const { registry, report } = openRegistry(this.dir, dir);
      this.registry = registry;
      if (!report.already) for (const c of report.connections) this.log("connection", c.id, "is now", c.runtime, "of", c.account, c.verified ? "(verified)" : "(not verified)");
      // Creators is no longer a section (data version 9): its sign-ins serve the sections they shared, else Neobux
      for (const id of retireCreatorUses(registry)) this.log("connection", id, "no longer serves Creators (that section is gone)");
      try {
        const hosts = readHosts(dir);
        if (hosts) registerHosts(registry, hosts);
      } catch (e) {
        this.log("discord hosts:", errText(e));
      }
      this.metas = metasOf(registry);
      this.discord = this.o.discord?.(registry) ?? new DiscordHosts({ dir, registry, installDir: this.o.installDir ?? "", log: (...a) => this.log("discord:", ...a) });
    } catch (e) {
      // never written over, and never worked around for Discord: the others go on as the file says
      this.registryBroken = true;
      this.log("connections registry:", errText(e));
      this.metas = loadConnections(this.dir).filter((m) => m.kind !== "discord");
      this.registry = new Registry(null);
      for (const m of this.metas) {
        this.registry.addRuntime(localRuntime(regKind(m.kind), m.id));
        for (const x of [m.section, ...(m.also ?? [])]) this.registry.addUse(placeOf(x), this.registry.accountOf(m.id)!.id);
      }
    }
  }

  /** Changes the registry, and waits until the connections follow (syncConnections). */
  private async changeConnections(fn: (r: Registry) => void): Promise<void> {
    if (this.registryBroken) throw new Error("Hub's connections can't be read, so nothing was changed");
    fn(this.registry);
    await this.syncConnections();
  }

  /** One at a time, so a connection taken off and put back has stopped before it starts again. */
  private syncing: Promise<void> = Promise.resolve();
  private syncConnections(): Promise<void> {
    this.syncing = this.syncing.then(() => this.syncNow()).catch((e) => this.log("connections not followed", errText(e)));
    return this.syncing;
  }

  /** SpokPay's store chats (conn/spokpay-chat.ts): one connection of the SpokPay section, beside the registry's
   *  sign-ins, while this engine gives the kind (the SpokPay API key is its account). */
  private withStoreChats(metas: ConnMeta[]): ConnMeta[] {
    if (!this.o.factories?.spokpay || metas.some((m) => m.id === STORE_CHAT_ID)) return metas;
    return [...metas, { id: STORE_CHAT_ID, kind: "spokpay", section: "spokpay" }];
  }

  /** A connection that runs: any when online; offline, only those of `liveOffline`. */
  private live(m: ConnMeta): boolean {
    return !this.o.offline || !!this.o.liveOffline?.includes(m.kind);
  }

  /** Opens and stops what the registry changed, whoever changed it. Stopping signs nothing out and deletes nothing. */
  private async syncNow(): Promise<void> {
    if (this.stopped) return;
    const metas = this.withStoreChats(metasOf(this.registry));
    const moved = JSON.stringify(metas) !== JSON.stringify(this.metas);
    const gone = moved ? this.metas.filter((m) => !metas.some((x) => x.id === m.id)) : [];
    const added = moved ? metas.filter((m) => !this.metas.some((x) => x.id === m.id)) : [];
    if (moved) {
      this.metas = metas;
      writeMirror(this.dir, metas.filter((m) => m.kind !== "spokpay"));
    }
    const spares = this.spareRuntimes();
    const sparesGone = [...this.spares.keys()].filter((id) => !spares.some((r) => r.id === id));
    const sparesAdded = spares.filter((r) => !this.spares.has(r.id));
    if (!moved && !sparesGone.length && !sparesAdded.length) return;
    const stopping = gone.map((m) => {
      const c = this.conns.get(m.id);
      this.conns.delete(m.id);
      this.slices.delete(m.id);
      this.ready.delete(m.id);
      return c?.stop().catch(() => {});
    });
    for (const id of sparesGone) {
      const c = this.spares.get(id);
      this.spares.delete(id);
      this.spareStates.delete(id);
      stopping.push(c?.stop().catch(() => {}));
    }
    // (a sign-in moving between a section and the spares has stopped before it starts again)
    await Promise.all(stopping);
    if (this.stopped) return;
    for (const m of added) {
      this.slices.set(m.id, emptySlice());
      // (offline: nothing is started, as at start)
      if (!this.o.offline) this.open(m);
    }
    for (const r of sparesAdded) this.openSpare(r);
    if (moved) {
      this.trackedKey = "";
      this.retrack();
    }
    this.changed(false);
  }

  /** This PC's sign-ins that no section uses, of accounts on Hub's list (Discord's run on the MacBook: never here). */
  private spareRuntimes(): { id: string; kind: Exclude<ChannelKind, "discord"> }[] {
    if (this.registryBroken) return [];
    const used = new Set(this.metas.map((m) => m.id));
    return this.registry.data.runtimes
      .filter((r) => r.type === "local" && r.host === "" && r.kind !== "discord" && !used.has(r.id) && this.registry.account(r.account)?.removed !== true)
      .map((r) => ({ id: r.id, kind: r.kind as Exclude<ChannelKind, "discord"> }));
  }

  /** A spare sign-in started from what's on disk: only its state is followed (who it is, pinned), none of its chats. */
  private openSpare(r: { id: string; kind: ChannelKind }): void {
    if (this.o.offline || this.spares.has(r.id)) return;
    const conn = this.make({ id: r.id, kind: r.kind, section: "personal" }, (ev) => {
      if (ev.type === "state") this.spareSaw(r.id, ev.state);
    });
    if (!conn) return;
    this.spares.set(r.id, conn);
    this.spareStates.set(r.id, conn.state());
    void conn.start().then(
      () => this.spareSaw(r.id, conn.state()),
      (e) => this.log(`start ${r.id} failed`, errText(e)),
    );
  }

  /** A spare's state: who it is pinned, or, the first time, refused when that's an account Hub has already. */
  private spareSaw(id: string, st: ConnState): void {
    if (this.stopped || !this.spares.has(id)) return;
    const kind = this.registry.runtime(id)?.kind;
    const a = this.registry.accountOf(id);
    if (st.status === "connected" && st.me && a && !a.identity && (kind === "gmail" || kind === "whatsapp" || kind === "tiktok" || kind === "instagram")) {
      // the same login as an account Hub has, signed out (TikTok, Instagram: one taken off): this sign-in brings that one back (the same account)
      const value = kind === "whatsapp" ? st.me.username.replace(/\D/g, "") : kind === "tiktok" || kind === "instagram" ? st.me.id : st.me.id.toLowerCase();
      const same = this.registry.data.accounts.find((x) => x.id !== a.id && x.kind === kind && !!x.identity && (kind === "whatsapp" ? phoneVariants(value).includes(x.identity.value) || phoneVariants(x.identity.value).includes(value) : x.identity.value.toLowerCase() === value));
      const back = same ? this.signedOutRuntime(same.id) : null;
      if (back) {
        if (!this.handing.has(id)) void this.handOver(id, back, kind, kind === "whatsapp" ? `+${same!.identity!.value}` : kind === "tiktok" || kind === "instagram" ? `@${same!.identity!.username ?? same!.identity!.value}` : same!.identity!.value);
        return;
      }
    }
    if (st.status === "connected" && st.me && a && !a.identity && (kind === "whatsapp" || kind === "instagram" || kind === "tiktok")) {
      const value = kind === "whatsapp" ? st.me.username.replace(/\D/g, "") : st.me.id;
      const same = this.registry.data.accounts.find((x) => x.id !== a.id && x.kind === kind && !!x.identity && (kind === "whatsapp" ? phoneVariants(value).includes(x.identity.value) || phoneVariants(x.identity.value).includes(value) : x.identity.value === value));
      if (same) {
        if (!this.refusedAdds.has(id)) void this.refuseAdd(id, kind, kind === "whatsapp" ? `+${same.identity!.value}` : `@${same.identity!.username ?? same.identity!.value}`);
        return;
      }
    }
    // pinned as a section's would be (pinned() reads a meta; a spare has the same kinds)
    const got = st.status === "connected" && st.me && !this.registryBroken ? this.pinSpare(id, kind, st) : st;
    this.spareStates.set(id, got);
    this.changed(false);
  }

  private pinSpare(id: string, kind: ChannelKind | undefined, st: ConnState): ConnState {
    const value = kind === "whatsapp" ? (st.me!.username.replace(/\D/g, "") || "") : kind === "gmail" ? st.me!.id.toLowerCase() : st.me!.id;
    if (!value) return st;
    try {
      if (this.registry.sawIdentity(id, { value, username: st.me!.username || value })) return st;
    } catch (e) {
      this.log("identity not saved", id, errText(e));
      return st;
    }
    return { ...st, status: "signed-out", gateway: "down", error: "It's signed in to another account than before, so it isn't used" };
  }

  /** That account's sign-in on this PC that isn't signed in now (signed out, or not running: removed, or used nowhere),
   *  to be signed in again; null when it has none (one that's connected or signing in is left alone). */
  private signedOutRuntime(account: string): string | null {
    for (const r of this.registry.runtimes(account)) {
      if (r.type !== "local" || r.host !== "" || r.kind === "discord") continue;
      const st = this.view(r.id)?.state ?? this.spareStates.get(r.id);
      if (!st || (st.status !== "connected" && st.status !== "signing-in")) return r.id;
    }
    return null;
  }

  /**
   * An added sign-in that's an account Hub has, signed out: both stop (nothing signed out), the new session takes the old
   * one's place in that account's own sign-in (what was there kept beside it as `.signed-out-<time>`), the added one goes,
   * the account comes back on Hub's list if it was taken off, and its sign-in starts again: its places, chats and read
   * marks are as they were. Never two runs of one session at once.
   */
  private async handOver(id: string, to: string, kind: "gmail" | "whatsapp" | "tiktok" | "instagram", who: string): Promise<void> {
    this.handing.add(id);
    try {
      const target = this.registry.accountOf(to);
      if (!target) throw new Error("that account is gone");
      const added = this.spares.get(id);
      this.spares.delete(id);
      this.spareStates.delete(id);
      await added?.stop().catch(() => {});
      const wasUsed = this.conns.has(to);
      const old = this.conns.get(to) ?? this.spares.get(to);
      this.conns.delete(to);
      this.spares.delete(to);
      this.spareStates.delete(to);
      await old?.stop().catch(() => {});
      const from = join(this.dir, sessionPath(kind, id));
      const into = join(this.dir, sessionPath(kind, to));
      if (!existsSync(from)) throw new Error("the new sign-in left no session");
      if (existsSync(into)) renameSync(into, `${into}.signed-out-${Date.now()}`);
      mkdirSync(dirname(into), { recursive: true, mode: 0o700 });
      renameSync(from, into);
      await this.changeConnections((r) => {
        r.dropRuntime(id);
        if (r.account(target.id)?.removed) r.restoreAccount(target.id);
      });
      // a section's sign-in starts again here; a spare's by syncConnections (it's no longer among the spares)
      const m = wasUsed ? this.metas.find((x) => x.id === to) : undefined;
      if (m && !this.conns.has(to)) this.open(m);
      this.handedOver.set(id, who);
      this.log("added sign-in brought back the account Hub had", kind, id, "->", to);
    } catch (e) {
      this.refusedAdds.set(id, `${who} couldn't be signed in again: ${errText(e)}`);
      this.log("added sign-in not handed over", kind, id, errText(e));
    } finally {
      this.handing.delete(id);
      this.changed(false);
    }
  }

  /** An added sign-in that's an account Hub has already: WhatsApp's new link is unlinked (only it: a linked device of its
   *  own), Instagram's imported session is forgotten here without signing out (it's the same session as the one kept), and
   *  the new account is taken off. */
  private async refuseAdd(id: string, kind: ChannelKind, who: string): Promise<void> {
    const c = this.spares.get(id);
    this.refusedAdds.set(id, `${who} is in Hub already, so ${kind === "whatsapp" ? "the new link was undone" : "it wasn't added again"}.`);
    this.log("added sign-in refused: already in Hub", kind, id);
    try {
      if (kind === "whatsapp" && c?.signOut) await c.signOut();
    } catch (e) {
      this.log("unlink failed", id, errText(e));
    }
    await this.changeConnections((r) => r.dropRuntime(id)).catch((e) => this.log("not dropped", id, errText(e)));
  }

  /** A connection's conversations from its cache file, without starting it (offline: the screenshot rig). */
  private cachedConvos(m: ConnMeta): Record<string, Conversation> {
    const name = m.kind === "discord" ? discordCacheFile(m.id) : m.kind === "gmail" ? `gmail-cache-${m.id}.json` : m.kind === "instagram" || m.kind === "tiktok" || m.kind === "spokpay" ? `${m.kind}-cache-${m.id}.json` : join(`whatsapp-${m.id}`, "chats.json");
    try {
      const raw = JSON.parse(readFileSync(join(this.dir, name), "utf8")) as { conversations?: Record<string, Conversation>; chats?: Record<string, Message[]> };
      const out: Record<string, Conversation> = {};
      for (const [k, v] of Object.entries(raw.conversations ?? {})) if (v && Array.isArray(v.messages)) out[k] = { channelId: v.channelId ?? null, messages: v.messages };
      // WhatsApp's cache: the messages per number
      for (const [k, v] of Object.entries(raw.chats ?? {})) if (Array.isArray(v)) out[k] = { channelId: k, messages: v };
      return out;
    } catch {
      return {};
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    this.flush();
    this.file.close();
    await Promise.all([...this.conns.values(), ...this.spares.values()].map((c) => c.stop().catch(() => {})));
    this.discord?.stop();
  }

  /** Writes data.json now (Hub quitting). */
  flush(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.flushOutgoing();
    if (this.data) {
      try {
        this.file.save(this.data);
      } catch (e) {
        this.log("save failed", errText(e));
      }
    }
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Resolves when `rev` moves past `rev` or after `ms` (the phone's long-poll). */
  waitChange(rev: number, ms: number): Promise<void> {
    if (rev !== this.rev) return Promise.resolve();
    return new Promise((resolve) => {
      const done = (): void => {
        clearTimeout(t);
        this.waiters.delete(done);
        resolve();
      };
      const t = setTimeout(done, ms);
      this.waiters.add(done);
    });
  }

  /** Something derived changed (a picture arrived): views re-read, nothing is saved. */
  touch(): void {
    this.changed(false, "touch");
  }

  private changed(save = true, why = save ? "data" : "other"): void {
    this.rev++;
    this.bumps.set(why, (this.bumps.get(why) ?? 0) + 1);
    if (save && this.data) {
      if (this.saveTimer) clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => this.flush(), 250);
    }
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      for (const l of [...this.listeners]) {
        try {
          l();
        } catch (e) {
          this.log("listener failed", errText(e));
        }
      }
      for (const w of [...this.waiters]) w();
    }, 30);
  }

  // ---------- data ----------

  update(fn: (d: AppData) => AppData): void {
    if (!this.data) return;
    const next = fn(this.data);
    if (next === this.data) return;
    // whoever left SpokPay drops Clients / Leads (they're a Lead if they come back)
    this.data = { ...tidyGroups(next), updatedAt: new Date().toISOString() };
    this.changed();
    this.retrack();
    // socials added or removed: their picture is read soon, not at the next half-hour pass
    if (!this.o.offline && this.o.socialPhoto && this.data.people.some((p) => socialPhotoStale(p))) {
      if (this.socialKick) clearTimeout(this.socialKick);
      this.socialKick = setTimeout(() => void this.refreshSocialPhotos(), 3000);
    }
  }

  private socialKick: ReturnType<typeof setTimeout> | null = null;
  private socialRunning = false;

  person(id: string): Person | undefined {
    return this.data?.people.find((p) => p.id === id);
  }

  updatePerson(id: string, fn: (p: Person) => Person): void {
    this.update((d) => {
      let hit = false;
      const people = d.people.map((p) => {
        if (p.id !== id) return p;
        const n = fn(p);
        if (n !== p) hit = true;
        return n;
      });
      return hit ? { ...d, people } : d;
    });
  }

  rename(id: string, name: string): void {
    this.updatePerson(id, (p) => renamePerson(p, name));
  }

  /** Move to…: person `id` leaves `from` (null: everywhere) for `to` (model/move.ts). Returns the sections they left. */
  move(id: string, from: Place | null, to: Place): SectionId[] | null {
    if (!this.data) return null;
    const r = movePerson(this.data, id, from, to);
    if (!r) return null;
    this.log("moved", id, "to", to.section === "stores" ? `store ${to.store}` : to.section);
    this.update(() => r.data);
    this.flush();
    return r.left;
  }

  /** SpokPay's Move to Clients / Move to Leads (model/spokpay-group.ts). False when they aren't in SpokPay. */
  setGroup(id: string, g: SpokpayGroup): boolean {
    const p = this.person(id);
    if (!p || !groupOf(p)) return false;
    if (groupOf(p) !== g) {
      this.log("spokpay group", id, g);
      this.updatePerson(id, (x) => setGroup(x, g));
      this.flush();
    }
    return true;
  }

  setSettled(id: string, section: SectionId, on: boolean): void {
    const p = this.person(id);
    if (!p) return;
    const lastAt = this.rowInfo(p, section).lastAt;
    this.updatePerson(id, (x) => (on ? settlePerson(x, section, lastAt) : unsettlePerson(x, section)));
  }

  deletePerson(id: string): void {
    this.update((d) => ({
      ...d,
      people: d.people.filter((x) => x.id !== id),
      stores: d.stores.map((s) => {
        if (s.ownerId !== id) return s;
        const { ownerId: _o, ...rest } = s;
        return rest;
      }),
    }));
  }

  newId(prefix = "p"): string {
    return `${prefix}_${randomBytes(6).toString("hex")}`;
  }

  /** Settled people with a newer message in that section come back (Harbor's rule). */
  private wake(): void {
    if (!this.data) return;
    // Only the newest message's time (rowInfo's lastAt), the connections' views made once: this runs on every message
    // that comes in, for everyone marked done, and the whole row (unread, presence…) each time held Hub's main thread.
    const views = this.views();
    const lastAt = (p: Person, section: string): string | undefined => {
      let last = "";
      for (const ch of this.chatsOf(p, views, section as SectionId)) {
        if (!ch.peer) continue;
        const at = lastMessage(ch.conn.convos[ch.peer])?.timestamp ?? "";
        if (at > last) last = at;
      }
      return last || undefined;
    };
    if (!this.data.people.some((p) => Object.keys(p.settled ?? {}).some((sec) => !isSettled(p, sec, lastAt(p, sec))))) return;
    this.update((d) => wakeSettled(d, lastAt));
  }

  // ---------- connections ----------

  private patch(id: string, fn: (s: Slice) => Slice): void {
    const cur = this.slices.get(id) ?? emptySlice();
    const next = fn(cur);
    if (next === cur) return;
    this.slices.set(id, next);
    const kind = this.metas.find((m) => m.id === id)?.kind ?? "?";
    const parts = (Object.keys(next) as (keyof Slice)[]).filter((k) => next[k] !== cur[k]);
    this.changed(false, `${kind}.${parts.join("+") || "same"}`);
  }

  private open(m: ConnMeta): void {
    const conn = this.make(m);
    if (!conn) {
      this.patch(m.id, (s) => ({ ...s, state: { status: "signed-out", me: null, gateway: "down", error: `${KIND_LABEL[m.kind]} isn't available in this build` } }));
      return;
    }
    this.conns.set(m.id, conn);
    this.patch(m.id, (s) => ({ ...s, state: conn.state() }));
    void conn.start().then(
      () => {
        this.patch(m.id, (s) => ({ ...s, state: conn.state() }));
        this.trackedKey = "";
        this.retrack();
      },
      (e) => this.log(`start ${m.id} failed`, errText(e)),
    );
  }

  /** A connection, not started. */
  private make(m: ConnMeta, emit?: (ev: ConnEvent) => void): Connection | null {
    const f = this.o.factories?.[m.kind];
    if (!f) return null;
    const a = m.kind === "discord" ? this.registry.accountOf(m.id) : undefined;
    return f({
      ...m,
      dir: this.dir,
      ...(a?.identity ? { discord: { me: { id: a.identity.value, username: a.identity.username ?? "", name: a.label ?? a.identity.username ?? "Discord" }, client: this.discord?.client(a.id) ?? null } } : {}),
      emit: emit ?? ((ev) => this.onEvent(m.id, ev)),
      log: (...a) => this.log(`${m.kind}[${m.id}]`, ...a),
      openExternal: (url) => this.o.openExternal?.(url),
      personName: (kind, value) => {
        const p = this.data?.people.find((x) => allPeers(x, kind).includes(value));
        // their own name there when known, else what the user calls them
        return p && (kind === "discord" && p.discordId === value ? p.displayName || personLabel(p) : personLabel(p));
      },
    });
  }

  /** Sign-ins that turned out to be someone else than their account's pinned identity: nothing is read nor sent on them. */
  private blocked = new Set<string>();

  /** Who a sign-in turns out to be is pinned the first time; someone else later blocks the account. */
  private pinned(id: string, st: ConnState): ConnState {
    const m = this.metas.find((x) => x.id === id);
    if (st.status !== "connected" || !st.me || !m || m.kind === "discord" || m.kind === "spokpay" || this.registryBroken) return st;
    const value = m.kind === "whatsapp" ? (st.me.username.replace(/\D/g, "") || "") : m.kind === "gmail" ? st.me.id.toLowerCase() : st.me.id;
    if (!value) return st;
    try {
      if (this.registry.sawIdentity(id, { value, username: st.me.username || value })) {
        this.blocked.delete(id);
        return st;
      }
    } catch (e) {
      this.log("identity not saved", id, errText(e));
      return st;
    }
    this.blocked.add(id);
    return { ...st, status: "signed-out", gateway: "down", error: "It's signed in to another account than before, so it isn't used" };
  }

  private onEvent(id: string, ev: ConnEvent): void {
    if (this.stopped) return;
    if (ev.type === "state") {
      const state = this.pinned(id, ev.state);
      const was = this.slices.get(id)?.state.status;
      this.patch(id, (s) => ({ ...s, state }));
      if (state.status === "connected" && was !== "connected") {
        this.trackedKey = "";
        this.retrack();
      }
    } else if (this.blocked.has(id)) {
      // another account's: none of it is this one's
    } else if (ev.type === "messages") {
      const before = this.slices.get(id)?.convos[ev.peerId];
      this.patch(id, (s) => {
        const t = typingAfterMessages(s.typing, ev.peerId, ev.messages);
        return { ...s, typing: t, convos: { ...s.convos, [ev.peerId]: mergeMessages(s.convos[ev.peerId], ev.messages) } };
      });
      this.arrived(id, ev.peerId, ev.messages);
      this.repliedElsewhere(id, ev.peerId, before, ev.messages);
      this.wake();
      if (this.ready.has(id) && this.incoming.size > 0) this.announce(id, ev.peerId, before, ev.messages);
    } else if (ev.type === "typing") {
      this.patch(id, (s) => {
        const typing = applyTyping(s.typing, ev.peerId, ev.kind, ev.until);
        return typing === s.typing ? s : { ...s, typing };
      });
      if (ev.until > Date.now())
        setTimeout(() => this.patch(id, (s) => {
          const typing = expireTyping(s.typing, ev.peerId, ev.until);
          return typing === s.typing ? s : { ...s, typing };
        }), ev.until - Date.now() + 50);
    } else if (ev.type === "delete") {
      this.dropMessage(id, ev.peerId, ev.messageId);
    } else if (ev.type === "presence") {
      this.patch(id, (s) => {
        const presence = mergePresence(s.presence, ev.presence);
        const lastSeen = ev.lastSeen ? { ...s.lastSeen, ...ev.lastSeen } : s.lastSeen;
        return presence === s.presence && lastSeen === s.lastSeen ? s : { ...s, presence, lastSeen };
      });
    } else if (ev.type === "users") {
      this.applyUsers(ev.users, id);
    }
  }

  private applyUsers(users: ChannelUser[], connId: string): void {
    const byId = new Map(users.map((u) => [u.id, u]));
    this.update((d) => {
      let changed = false;
      const people = d.people.map((p) => {
        const u = p.discordId ? byId.get(p.discordId) : undefined;
        let n = u ? applyDiscordUser(p, u) : p;
        if (n.identities?.some((i) => i.kind === "discord" && byId.has(i.value))) {
          const at = new Date().toISOString();
          const ids = n.identities.map((i) => {
            const v = i.kind === "discord" ? byId.get(i.value) : undefined;
            if (!v || (v.username === i.username && v.avatar === i.avatar && (v.globalName ?? undefined) === i.displayName)) return i;
            const x = { ...i, username: v.username, avatar: v.avatar ?? null, profileAt: at };
            if (v.globalName) x.displayName = v.globalName;
            else delete x.displayName;
            return x;
          });
          if (ids.some((i, k) => i !== n.identities![k])) n = { ...n, identities: ids };
        }
        if (n !== p) changed = true;
        return n;
      });
      return changed ? { ...d, people } : d;
    });
    // someone waited for by username (checkAwaited told the connections which)
    const m = this.metas.find((x) => x.id === connId);
    for (const p of this.data?.people ?? []) {
      if (!m || ![...personSections(p), ...(p.carried ?? [])].some((x) => serves(m, x))) continue;
      const u = awaitsDiscord(p) ? matchDiscordUser(users, p.discordUsername!) : null;
      if (u) this.adoptDiscord(p.id, p.discordUsername!, u);
    }
  }

  // ---------- a Discord username's id ----------

  /**
   * Who in Persons (but `except`) already is this Discord account: by its id (their identities and linked people's
   * too), or by `username` where the id isn't known on both sides.
   */
  discordOwner(id: string, username = "", except = ""): Person | undefined {
    return this.data?.people.find((x) => {
      if (x.id === except) return false;
      if (id && allPeers(x, "discord").includes(id)) return true;
      return facets(x).some((f) => (!id || !f.discordId) && sameUsername(f.discordUsername, username)) || (!id && facets(x).some((f) => (f.identities ?? []).some((i) => i.kind === "discord" && sameUsername(i.username, username))));
    });
  }

  /**
   * The account of `p`'s username among the people the Discords of their sections have already seen. Nothing is asked of
   * Discord, and no other account is looked in.
   */
  knownDiscord(p: Person): ChannelUser | null {
    const mine = [...personSections(p), ...(p.carried ?? [])];
    for (const m of this.metas) {
      if (m.kind !== "discord" || !mine.some((s) => serves(m, s))) continue;
      const u = this.conns.get(m.id)?.known?.(cleanUsername(p.discordUsername ?? ""));
      if (u) return u;
    }
    return null;
  }

  /** The connected Discords of `p`'s sections (and of those they were moved out of). */
  private discordsFor(p: Person): Connection[] {
    const mine = [...personSections(p), ...(p.carried ?? [])];
    return this.connectedOf("discord").filter((v) => mine.some((s) => serves(v, s))).flatMap((v) => this.conns.get(v.id) ?? []);
  }

  /**
   * What one Discord answers for a username: Discord Host's discord_find_user, which looks only among whom that account
   * already knows (friends, DM contacts, members and authors of its servers) and sends nothing to Discord. Asked once:
   * an account found is kept, a miss for FIND_MISS_MS, and the same question asked meanwhile waits for the one asked.
   * Offline or paced: null, and nothing kept.
   */
  private findOn(c: Connection, name: string): Promise<ChannelUser | null> {
    const key = `${c.id}\n${cleanUsername(name).toLowerCase()}`;
    const hit = this.finds.get(key);
    if (hit?.run) return hit.run;
    if (hit && (hit.user || Date.now() - hit.at < FIND_MISS_MS)) return Promise.resolve(hit.user);
    if (this.finds.size > 500) this.finds.clear();
    const run = (async (): Promise<ChannelUser | null> => {
      try {
        const user = matchDiscordUser((await c.lookup(cleanUsername(name))).matches, name);
        this.finds.set(key, { at: Date.now(), user, run: null });
        return user;
      } catch (e) {
        this.finds.delete(key);
        this.log("discord username lookup failed", c.id, e instanceof Error ? e.message : String(e));
        return null;
      }
    })();
    this.finds.set(key, { at: Date.now(), user: null, run });
    return run;
  }

  /**
   * The account of `p`'s username: among those Hub has seen (knownDiscord), else asked of the Discords of their
   * sections, one after the other (findOn). Nothing is saved (adoptDiscord does).
   */
  async findDiscord(p: Person): Promise<ChannelUser | null> {
    const name = cleanUsername(p.discordUsername ?? "");
    if (!name) return null;
    const known = this.knownDiscord(p);
    if (known) return known;
    for (const c of this.discordsFor(p)) {
      if (this.stopped) break;
      const u = await this.findOn(c, name);
      if (u) return u;
    }
    return null;
  }

  /** findDiscord within the time a save may wait; `late` is the rest of it when that wasn't enough (null: it was). */
  async findDiscordSoon(p: Person): Promise<{ user: ChannelUser | null; late: Promise<ChannelUser | null> | null }> {
    const find = this.findDiscord(p);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const slow = new Promise<"slow">((resolve) => {
      timer = setTimeout(() => resolve("slow"), this.o.discordWaitMs ?? DISCORD_WAIT_MS);
    });
    const got = await Promise.race([find, slow]);
    clearTimeout(timer);
    return got === "slow" ? { user: null, late: find } : { user: got, late: null };
  }

  /** Person `id` still waits for their username's id (their chat was opened): looked for, and kept when found. */
  lookForDiscord(id: string): void {
    const p = this.person(id);
    if (!p || !awaitsDiscord(p)) return;
    const name = p.discordUsername!;
    void this.findDiscord(p).then((u) => u && this.adoptDiscord(id, name, u));
  }

  /**
   * Gives person `id` the account found for `username`. Not when they changed since (another username, or an id), nor
   * when the account is someone else here already (or someone linked into them: Unlink would make two of it).
   */
  adoptDiscord(id: string, username: string, u: ChannelUser): boolean {
    const p = this.person(id);
    // (stopping: data.json may already be the next Hub's)
    if (this.stopped || !p || p.discordId || !sameUsername(p.discordUsername, username) || matchDiscordUser([u], username)?.id !== u.id) return false;
    if (this.discordOwner(u.id, "", id) || (p.links ?? []).some((l) => allPeers(l.person, "discord").includes(u.id))) return false;
    this.log("discord account found", id);
    this.updatePerson(id, (x) => applyDiscordUser(x, u));
    return true;
  }

  /**
   * The people waiting for their id, whenever who they are or which Discords are connected changes: looked for among
   * the accounts already seen, and the connections told to say when they learn one. Only what they have locally, so
   * however recent profileAt is.
   */
  private checkAwaited(): void {
    const waiting = (this.data?.people ?? []).filter(awaitsDiscord);
    const names = [...new Set(waiting.map((p) => cleanUsername(p.discordUsername!).toLowerCase()))].sort();
    const key = JSON.stringify([names, waiting.map((p) => [p.id, personSections(p)]), this.metas.filter((m) => m.kind === "discord"), this.connectedOf("discord").map((c) => c.id)]);
    if (key === this.awaitedKey) return;
    this.awaitedKey = key;
    for (const c of this.conns.values()) c.waitFor?.(names);
    for (const p of waiting) {
      const u = this.knownDiscord(p);
      if (u) this.adoptDiscord(p.id, p.discordUsername!, u);
    }
  }

  /** Each connection follows the people with an identifier of its kind. */
  private retrack(): void {
    if (!this.data || !this.metas.some((m) => this.live(m))) return;
    if (!this.o.offline) this.checkAwaited();
    const keyFor = (kind: ChannelKind): string[] => [...new Set((this.data?.people ?? []).flatMap((p) => allPeers(p, kind)))].sort();
    const key = JSON.stringify([keyFor("discord"), keyFor("gmail"), keyFor("whatsapp"), keyFor("instagram"), keyFor("tiktok"), keyFor("spokpay"), this.metas.map((m) => `${m.id}:${this.slices.get(m.id)?.state.status}`)]);
    if (key === this.trackedKey) return;
    this.trackedKey = key;
    for (const m of this.metas) {
      const c = this.conns.get(m.id);
      if (!c || !this.live(m)) continue;
      void c.track(keyFor(m.kind)).then(
        (cached) => {
          this.patch(m.id, (s) => {
            const n = { ...s.convos };
            for (const [pid, conv] of Object.entries(cached)) n[pid] = mergeMessages(n[pid], conv.messages, conv.channelId);
            return { ...s, convos: n };
          });
          // one that may have gone before a restart shows up in its chat: it went
          for (const peer of Object.keys(this.slices.get(m.id)?.outgoing ?? {})) this.arrived(m.id, peer, this.slices.get(m.id)?.convos[peer]?.messages.slice(-SENT_LOOKUP) ?? []);
          this.ready.add(m.id);
          this.wake();
        },
        (e) => this.log(`track ${m.id} failed`, errText(e)),
      );
    }
  }

  conn(id: string): Connection | undefined {
    return this.conns.get(id);
  }

  /** Hears every person's new incoming messages (Hub's phone notifications); returns the unsubscribe. */
  onIncoming(f: (m: Incoming) => void): () => void {
    this.incoming.add(f);
    return () => this.incoming.delete(f);
  }

  /** A "messages" event's news for whoever in Persons that chat is (freshIncoming), told to onIncoming's listeners. */
  private announce(connId: string, peer: string, before: Conversation | undefined, msgs: Message[]): void {
    const m = this.metas.find((x) => x.id === connId);
    if (!m || !this.data || !msgs.some((x) => !x.fromMe)) return;
    const views = this.views();
    const same = (v: string): boolean => (m.kind === "whatsapp" ? v === peer || phoneVariants(v).includes(peer) || phoneVariants(peer).includes(v) : v === peer);
    for (const p of this.data.people) {
      const chat = chatsFor(p, views, null).find((c) => c.conn.id === connId && same(c.peer));
      if (!chat) continue;
      const lines = freshIncoming(before, msgs, Date.now(), this.announced, seenOf(p, connId, chat.peer));
      if (!lines.length) return;
      for (const l of lines) this.announced.add(l.id);
      if (this.announced.size > 5000) this.announced = new Set([...this.announced].slice(-2500));
      const section = personSections(p).find((s) => serves(m, s)) ?? (p.carried ?? []).find((s) => serves(m, s)) ?? m.section;
      const ev: Incoming = { person: p, section, account: chatKey(chat), channel: m.kind, lines };
      for (const f of [...this.incoming]) {
        try {
          f(ev);
        } catch (e) {
          this.log("incoming listener failed", errText(e));
        }
      }
      return;
    }
  }

  /** A reply of mine that came from the platform (the phone's app): what it answered was seen there, so it isn't unread
   *  here either (ownReplyMark). Only the read mark here moves: the platform knows already. */
  private repliedElsewhere(connId: string, peer: string, before: Conversation | undefined, msgs: Message[]): void {
    const m = this.metas.find((x) => x.id === connId);
    if (!m || !this.data || !msgs.some((x) => x.fromMe)) return;
    const views = this.views();
    const same = (v: string): boolean => (m.kind === "whatsapp" ? v === peer || phoneVariants(v).includes(peer) || phoneVariants(peer).includes(v) : v === peer);
    for (const p of this.data.people) {
      const chat = chatsFor(p, views, null).find((c) => c.conn.id === connId && same(c.peer));
      if (!chat) continue;
      const key = seenKey(connId, chat.peer);
      const mark = ownReplyMark(before, msgs, seenOf(p, connId, chat.peer), this.data.readSince);
      if (mark) this.updatePerson(p.id, (x) => ({ ...x, seen: { ...x.seen, [key]: mark } }));
    }
  }

  views(): ConnView[] {
    return this.metas.map((m) => {
      const s = this.slices.get(m.id) ?? emptySlice();
      const a = this.registry.accountOf(m.id);
      // a Discord account is named for itself: several sections may use it
      const label = m.kind === "spokpay" ? "SpokPay chat" : m.kind === "discord" && a?.identity?.username ? `${KIND_LABEL[m.kind]} (${accountLabel(a)})` : `${SECTION_LABEL[m.section]} ${KIND_LABEL[m.kind]}`;
      return { ...m, ...s, account: a?.id ?? "", label, connected: s.state.status === "connected" };
    });
  }

  view(id: string): ConnView | undefined {
    return this.views().find((v) => v.id === id);
  }

  /** "Discord · Ana · @ana": whose account a connection is, whatever its state. */
  accountName(id: string): string {
    if (id === STORE_CHAT_ID) return "SpokPay chat";
    const a = this.registry.accountOf(id);
    return a ? `${KIND_LABEL[a.kind]} · ${accountLabel(a)}` : "";
  }

  /** A connection by its id, or by one that was merged into it. */
  idNow(id: string): string {
    return this.registry.runtime(id)?.id ?? id;
  }

  // ---------- accounts and the sections that use them ----------

  /** Hub's accounts of a kind, for a section's picker: each one, how it is, and whether the section uses it. */
  async accountsFor(section: SectionId, kind: ChannelKind): Promise<AccountInfo[]> {
    // the SpokPay chat is the SpokPay API key's, not a sign-in a section picks
    if (kind === "spokpay") return [];
    const uses = this.registry.usesIn(placeOf(section), kind);
    return Promise.all(
      this.registry.accounts(kind).map(async (a): Promise<AccountInfo> => {
        const runtimes = this.registry.runtimes(a.id);
        const v = this.views().find((x) => x.account === a.id);
        const status = await this.accountStatus(a, v);
        return {
          id: a.id,
          kind,
          label: accountLabel(a),
          username: a.identity?.username ?? null,
          owner: a.owner.who === "person" ? a.owner.name : a.owner.who === "me" ? "me" : "unknown",
          ready: status.ready,
          note: status.note,
          used: uses.some((u) => u.account === a.id),
          default: uses.some((u) => u.account === a.id && u.default),
          sections: this.registry.usesOf(a.id).filter((u) => u.place.type === "persons").map((u) => u.place.id as SectionId),
          runtimes: preferredRuntime(runtimes, this.registry.usesOf(a.id)),
          canSignIn: kind === "discord" && isMine(a) && status.host === "login",
        };
      }),
    );
  }

  private async accountStatus(a: Account, v: ConnView | undefined): Promise<{ ready: boolean; note: string; host?: HostStatus["state"] }> {
    if (a.kind === "discord") {
      const host = v?.state.host;
      if (v && host) return { ready: host === "ready", note: v.state.error ?? "", host };
      const c = this.discord?.client(a.id);
      // one Hub made that nobody signed in to yet: its status alone (its sign-in page is where it waits)
      const pending = !c && !a.identity && isMine(a) ? this.discord?.signIn(a.id) : null;
      if (pending) {
        const look = await Promise.race([pending.look(false), sleep(1500).then(() => ({ state: "loading" as const, note: "Checking…" }))]);
        return { ready: false, note: look.state === "login" ? "Not signed in yet: Sign in" : look.note, host: look.state };
      }
      // (a list doesn't wait for a MacBook that's away)
      const s = c ? await Promise.race([c.status(), sleep(1500).then(() => c.last ?? { state: "loading" as const, note: "Checking…" })]) : { state: "setup" as const, note: noteOf("setup") };
      return { ready: s.state === "ready", note: s.note, host: s.state };
    }
    if (!v) return { ready: false, note: "Not used anywhere" };
    return { ready: v.connected, note: v.connected ? "" : (v.state.error ?? "Signed out") };
  }

  /** The section uses that account from now on (`instead` of another one there). No sign-in, no new session. */
  async addUse(section: SectionId, account: string, o: { instead?: string; runtime?: string } = {}): Promise<void> {
    await this.changeConnections((r) => r.addUse(placeOf(section), account, o));
    this.log("account used", section, account, o.instead ? `instead of ${o.instead}` : "");
  }

  /** The section doesn't use that account any more. It stays signed in, with its chats, wherever else it's used. */
  async removeUse(section: SectionId, account: string): Promise<void> {
    await this.changeConnections((r) => r.removeUse(placeOf(section), account));
    this.log("account not used any more", section, account);
  }

  /** The section's account of that kind when none is named. */
  async setDefault(section: SectionId, account: string): Promise<void> {
    await this.changeConnections((r) => r.setDefault(placeOf(section), account));
  }

  /** How an account is now, wherever it's used (Settings › Connections): `host` is Discord Host's state, `live` whether a
   *  section runs one of its sign-ins here (so Connect and a pasted session can reach it). */
  async statusOf(a: Account): Promise<{ ready: boolean; note: string; host?: HostStatus["state"]; live: boolean; signedOut: boolean }> {
    const v = this.views().find((x) => x.account === a.id);
    // a sign-in no section uses, running here all the same
    const spare = v ? undefined : this.registry.runtimes(a.id).find((r) => this.spares.has(r.id));
    if (spare) {
      const st = this.spareStates.get(spare.id);
      const up = st?.status === "connected";
      return { ready: up, note: up ? "" : (st?.error ?? (st?.status === "signing-in" ? "Signing in…" : "Signed out")), live: true, signedOut: st?.status === "signed-out" };
    }
    const s = await this.accountStatus(a, v);
    // signed out for sure: Discord at its sign-in page, a sign-in here that says so (not one that's connecting or away)
    const signedOut = a.kind === "discord" ? s.host === "login" : v?.state.status === "signed-out";
    return { ready: s.ready, note: s.note, ...(s.host ? { host: s.host } : {}), live: v !== undefined, signedOut };
  }

  /** A change of the registry from Settings › Connections: checked there, then made as the sections' own are. */
  changeRegistry(fn: (r: Registry) => void): Promise<void> {
    return this.changeConnections(fn);
  }

  /** The sign-in page's picture (the user's own Discord account, at its sign-in page): given to whoever asked, kept nowhere. */
  async signInPicture(account: string): Promise<{ data: string; mime: string }> {
    const s = this.signInOf(account);
    let page: { data: string; mime: string };
    try {
      page = await s.picture();
    } catch (e) {
      throw new Error(hostFailure(e).error);
    }
    // the QR code alone, big on a white border (the whole page when it can't be found); in memory only
    const { data, mime } = await cropSignInPicture(page).catch(() => ({ ...page, found: false }));
    return { data, mime };
  }

  /** The user's own Discord's instance, for its sign-in (also one Hub just made, with nobody pinned yet). */
  private signInOf(account: string): HostSignIn {
    const a = this.registry.account(account);
    const s = a && !a.removed && a.kind === "discord" && isMine(a) ? this.discord?.signIn(a.id) : null;
    if (!s) throw new Error("Only your own account can be signed in from Hub");
    return s;
  }

  /**
   * How that Discord's sign-in goes (GET /status there, nothing else): done once it's ready and the one expected. One Hub
   * just made has nobody pinned: whoever signs in there is pinned now, in the registry and in discord-hosts.json, unless
   * that's an account Hub has already (then it's refused: no account twice).
   */
  async discordSignIn(account: string): Promise<DiscordSignIn> {
    const s = this.signInOf(account);
    const look = await s.look(true);
    const a = this.registry.account(account)!;
    const removable = !a.identity && this.pendingOf(account) !== null;
    if (look.state !== "ready" || !look.user) return { ...look, done: false, refused: "", removable };
    if (a.identity) return { ...look, done: look.user.id === a.identity.value, refused: "", removable: false };
    const same = this.registry.data.accounts.find((x) => x.id !== a.id && x.kind === "discord" && x.identity?.value === look.user!.id);
    const listed = readHosts(this.connDir)?.hosts.some((h) => h.user.id === look.user!.id);
    if (same || listed) return { ...look, done: false, refused: `@${look.user.username} is in Hub already, so this new Discord isn't added. Sign it out in its window on the MacBook, or remove it.`, removable };
    const r = this.registry.runtimes(a.id).find((x) => x.type === "discord-host");
    if (!r?.secret) throw new Error("That Discord isn't set up here");
    // the registry first: a stop between the two is finished by the next look (the file's entry is found by its token)
    this.registry.sawIdentity(r.id, { value: look.user.id, username: look.user.username });
    if (readHosts(this.connDir)?.pending.some((p) => p.tokenFile === r.secret)) pinPending(this.connDir, r.secret, look.user);
    this.log("discord signed in", a.id, "pinned");
    await this.syncConnections();
    return { ...look, done: true, refused: "", removable: false };
  }

  /** Discord's window on the MacBook, for a captcha: your own account's instance only, on your tap. */
  async discordShow(account: string): Promise<void> {
    await this.signInOf(account).show().catch((e: unknown) => Promise.reject(new Error(hostFailure(e).error)));
  }

  /** Hidden again once it's signed in. */
  async discordHide(account: string): Promise<void> {
    await this.signInOf(account).hide().catch((e: unknown) => Promise.reject(new Error(hostFailure(e).error)));
  }

  /** The pending entry of an instance Hub made for that account (nobody signed in yet), null for any other. */
  private pendingOf(account: string): { tokenFile: string; made: string } | null {
    const r = this.registry.runtimes(account).find((x) => x.type === "discord-host");
    const p = r?.secret ? readHosts(this.connDir)?.pending.find((x) => x.tokenFile === r.secret && r.host !== "") : undefined;
    return p ? { tokenFile: p.tokenFile, made: p.made } : null;
  }

  /** The MacBook's setup script (macsetup.ts) over SSH, as the relay goes there. */
  private async setup(verb: "create" | "remove", name: string, machine: string): Promise<SetupResult> {
    if (this.o.discordSetup) return this.o.discordSetup(verb, name, machine);
    const m = readMachine(machinesFile(this.o.installDir ?? ""), machine);
    let last: SetupResult = { ok: false, step: "ssh", error: "The MacBook didn't answer." };
    for (const address of m.hosts) {
      last = await runSetup(setupSsh(m, address, setupRemote(verb, name)));
      // (tried at the next address only when this one wasn't reached)
      if (last.ok || last.step !== "ssh") return last;
    }
    return last;
  }

  /**
   * A new Discord account of yours: a new Discord Host instance on the MacBook (the setup script, which checks the
   * name, folders, port and free memory, and undoes itself on any failure), listed in discord-hosts.json as pending and
   * in the registry as your account with nobody pinned yet. Its sign-in comes next (discordSignIn).
   */
  async addDiscord(given?: string): Promise<string> {
    if (given !== undefined && !INSTANCE_NAME.test(given)) throw new Error("A name of 2 to 20 lowercase letters and digits");
    if (this.registryBroken) throw new Error("Hub's connections can't be read, so nothing was changed");
    const f = readHosts(this.connDir);
    if (!f) throw new Error("Discord Host isn't set up in Hub here (discord-hosts.json)");
    if (given !== undefined) {
      const clash = hostClash(f, { made: given });
      if (clash) throw new Error(clash);
    }
    if (this.addingDiscord) throw new Error("A new Discord is being made already");
    this.addingDiscord = true;
    try {
      // no name given: the next free "discord2", "discord3"… (free in the file and among Hub's Discord accounts here; one
      // the MacBook has a label or folder of already is skipped by the script's answer, a few times at most)
      const labels = new Set(this.registry.accounts("discord").map((a) => (a.label ?? "").toLowerCase()));
      const free = (n: string): boolean => !hostClash(f, { made: n }) && !labels.has(n);
      let n = 2;
      const nextName = (): string => {
        while (n < 1000 && !free(`discord${n}`)) n++;
        return `discord${n++}`;
      };
      let name = given ?? nextName();
      let r: SetupResult;
      for (let tries = 0; ; tries++) {
        this.log("discord: making a new instance", name);
        r = await this.setup("create", name, f.machine);
        if (r.ok || given !== undefined || r.step !== "taken" || tries >= 4) break;
        this.log("discord: name taken on the MacBook, trying the next", name);
        name = nextName();
      }
      if (!r.ok) throw new Error(r.error);
      if (!("port" in r)) throw new Error("The MacBook didn't say where it is");
      try {
        const next = addPending(this.connDir, { port: r.port, tokenFile: r.tokenFile, made: name, owner: { who: "me" } });
        registerHosts(this.registry, next);
      } catch (e) {
        // it can't be used: what the script made goes again
        await this.setup("remove", name, f.machine).catch(() => {});
        try {
          dropPending(this.connDir, r.tokenFile);
        } catch {
          // (it wasn't written)
        }
        throw e;
      }
      const rt = this.registry.data.runtimes.find((x) => x.type === "discord-host" && x.secret === r.tokenFile && x.host === f.machine);
      if (!rt) throw new Error("The new Discord isn't in Hub's list");
      this.log("discord: new instance ready for its sign-in", name, rt.account);
      return rt.account;
    } finally {
      this.addingDiscord = false;
    }
  }

  /** A Discord Hub made and nobody signed in to (or one refused as a duplicate): taken off the MacBook, the file and Hub. */
  async removeNewDiscord(account: string): Promise<void> {
    const a = this.registry.account(account);
    const p = a && !a.identity ? this.pendingOf(account) : null;
    if (!a || !p) throw new Error("Only a Discord Hub made, not signed in yet, can be taken off the MacBook");
    const f = readHosts(this.connDir);
    if (!f) throw new Error("discord-hosts.json isn't here");
    const r = await this.setup("remove", p.made, f.machine);
    if (!r.ok) throw new Error(r.error);
    dropPending(this.connDir, p.tokenFile);
    const rt = this.registry.runtimes(account).find((x) => x.type === "discord-host");
    await this.changeConnections((reg) => {
      if (rt) reg.dropRuntime(rt.id);
    });
    this.log("discord: new instance removed", p.made);
  }

  /**
   * An account added from Settings › Connections, used in no section yet (each section's own menu adds it there): its
   * sign-in, Persons' own (Gmail: Google's page in the browser; WhatsApp: the code to scan; Instagram: the session,
   * pasted next). It runs as a spare until a section uses it. Returns its sign-in's id.
   */
  async addAccount(kind: Exclude<ChannelKind, "discord" | "spokpay">): Promise<string> {
    if (!["gmail", "whatsapp", "instagram", "tiktok"].includes(kind)) throw new Error("Gmail, WhatsApp, Instagram or TikTok");
    if (!this.o.factories?.[kind]) throw new Error(`${KIND_LABEL[kind]} isn't available in this build`);
    const id = `added-${kind}-${randomBytes(3).toString("hex")}`;
    await this.changeConnections((r) => void r.addRuntime(localRuntime(kind, id)));
    if (kind !== "instagram" && kind !== "tiktok") this.connect(id);
    this.log("account added", kind, id);
    return id;
  }

  /** TikTok: the browsers on this PC that have a TikTok sign-in (Add imports from the first, Helium first). */
  async tiktokBrowsers(): Promise<{ name: string; signedIn: boolean }[]> {
    if (this.o.offline) return [];
    const r = await (this.o.tiktokEngine ?? sharedEngine((s) => this.log(s))).request("sources", {}, 30_000);
    return (Array.isArray(r.sources) ? r.sources : []).map((x) => ({ name: String((x as { name?: unknown }).name ?? ""), signedIn: (x as { signedIn?: unknown }).signedIn === true })).filter((x) => x.name);
  }

  /** Instagram: the browsers on this PC and whether each has an Instagram sign-in (Add imports from the first, Helium
   *  first). Nothing is decrypted: only whether a session cookie is there. */
  async instagramBrowsers(): Promise<{ name: string; signedIn: boolean }[]> {
    if (this.o.offline) return [];
    return Promise.all(browserCookies.browsers().map(async (name) => ({ name, signedIn: await browserCookies.has(name, /(^|\.)instagram\.com$/, ["sessionid"]) })));
  }

  /** Hub's Instagram session for Collector's search (which uses its own when it has one): the first Instagram sign-in
   *  that is connected, its cookies and @username. Null: none. Never logged. */
  instagramSession(): { cookie: string; account: string } | null {
    for (const c of [...this.conns.values(), ...this.spares.values()]) {
      if (c.kind !== "instagram" || !c.session) continue;
      const s = c.session();
      if (s) return s;
    }
    return null;
  }

  /** How an added sign-in is going: WhatsApp's code while it links, who it is once it's in, or why it was refused. */
  addState(id: string): AddState {
    const refused = this.refusedAdds.get(id);
    if (refused) return { status: "refused", qr: null, error: refused, login: "" };
    const back = this.handedOver.get(id);
    if (back !== undefined) return { status: "connected", qr: null, error: "", login: back };
    if (this.handing.has(id)) return { status: "signing-in", qr: null, error: "", login: "" };
    const a = this.registry.accountOf(id);
    const st = this.spareStates.get(id) ?? this.slices.get(id)?.state;
    if (!a || !st) return { status: "gone", qr: null, error: "", login: "" };
    const who = !a.identity ? "" : a.kind === "whatsapp" ? `+${a.identity.value}` : a.kind === "gmail" ? a.identity.value : a.identity.username || a.identity.value;
    return { status: st.status, qr: st.qr ?? null, error: st.error ?? "", login: who };
  }

  /** An added sign-in given up before it was done (the dialog closed): stopped, and its account taken off again. One that
   *  signed in already stays. */
  async cancelAdd(id: string): Promise<void> {
    const a = this.registry.accountOf(id);
    if (!a || a.identity || !this.spares.has(id)) return;
    await this.changeConnections((r) => r.dropRuntime(id));
  }

  /** The Gmail addresses Persons has connected now, for Hub's AI (the `gmail` app reaches them over agent/gmail). */
  gmailAgentAccounts(): string[] {
    const out: string[] = [];
    for (const v of this.views()) {
      const a = v.kind === "gmail" && v.connected ? this.registry.account(v.account) : undefined;
      const addr = a?.identity?.value.toLowerCase();
      if (addr && !out.includes(addr) && this.conns.get(v.id)?.agentToken) out.push(addr);
    }
    for (const [id, c] of this.spares) {
      const addr = c.kind === "gmail" && this.spareStates.get(id)?.status === "connected" ? this.registry.accountOf(id)?.identity?.value.toLowerCase() : undefined;
      if (addr && !out.includes(addr) && c.agentToken) out.push(addr);
    }
    return out;
  }

  /** A fresh access token of that address for Hub's AI, from Persons' own connection (its client, its refresh token,
   *  which stays here). Throws when that address isn't connected here. */
  async gmailAgentToken(address: string): Promise<string> {
    const want = address.trim().toLowerCase();
    for (const v of this.views()) {
      if (v.kind !== "gmail" || !v.connected || this.registry.account(v.account)?.identity?.value.toLowerCase() !== want) continue;
      const c = this.conns.get(v.id);
      if (c?.agentToken) return c.agentToken();
    }
    for (const [id, c] of this.spares)
      if (c.kind === "gmail" && c.agentToken && this.spareStates.get(id)?.status === "connected" && this.registry.accountOf(id)?.identity?.value.toLowerCase() === want) return c.agentToken();
    throw new Error(`${address} isn't a Gmail connected in Hub's Persons`);
  }

  /** That Discord account's one client (Persons' own, so the agents' calls share its pace log); null when none here. */
  discordClient(account: string): HostClient | null {
    return this.discord?.client(account) ?? null;
  }

  /** How that account's Discord is now (its status alone). */
  async discordStatus(account: string): Promise<HostStatus> {
    const c = this.discord?.client(account);
    if (c) return c.status(true);
    // one Hub just made, nobody pinned yet: its sign-in's look (which pins whoever signs in, unless Hub has them already)
    const a = this.registry.account(account);
    if (a && !a.identity && isMine(a) && this.discord?.signIn(account)) {
      const s = await this.discordSignIn(account);
      return s.refused ? { state: "wrong", note: s.refused } : { state: s.done ? "ready" : s.state, note: s.note };
    }
    return { state: "setup", note: noteOf("setup") };
  }

  /** The connection a section uses: its default, or exactly `account`; throws why there's none. Never another one. */
  connFor(section: SectionId, kind: ChannelKind, account?: string): ConnView {
    if (kind === "spokpay") {
      const chat = this.views().find((v) => v.kind === "spokpay" && serves(v, section));
      if (!chat) throw new Error("SpokPay chats are in the SpokPay section only");
      return chat;
    }
    const r: Runtime = this.registry.resolve(placeOf(section), kind, account ?? null).runtime;
    const v = this.view(r.id);
    if (!v) throw new Error("That connection is gone");
    return v;
  }

  /** A new sign-in for a section (Gmail, WhatsApp, Instagram). Discord's accounts are chosen, not signed in to here. */
  async addConnection(section: SectionId, kind: ChannelKind): Promise<ConnMeta> {
    if (kind === "discord") throw new Error("Choose one of the Discord accounts on the MacBook");
    if (kind === "spokpay") throw new Error("The SpokPay chat comes with the SpokPay API key (SpokPay › + › SpokPay API)");
    // one TikTok per PC: one browser profile holds its sign-in
    if (kind === "tiktok" && this.registry.data.accounts.some((a) => a.kind === "tiktok" && !a.removed)) throw new Error("Hub has a TikTok already: choose it under TikTok in this menu (Settings › Connections has it)");
    const id = `${section}-${kind}-${randomBytes(3).toString("hex")}`;
    await this.changeConnections((r) => r.addUse(placeOf(section), r.addRuntime(localRuntime(kind, id)).id));
    this.connect(id);
    return this.metas.find((m) => m.id === id)!;
  }

  /** Instagram: the sign-in imported from a browser ("" Helium, or its name) or a session pasted from a browser's cookies
   *  (sessionid=…; ds_user_id=…); TikTok: the browser to import from. Checked before it's kept. */
  async setSession(id: string, cookie: string): Promise<ConnState> {
    const spare = this.spares.get(id);
    if (spare?.setSession) {
      const st = await spare.setSession(cookie);
      this.spareSaw(id, st);
      return this.spareStates.get(id) ?? st;
    }
    const c = this.conns.get(id);
    if (!c?.setSession) throw new Error("That connection takes no session");
    const st = await c.setSession(cookie);
    this.patch(id, (s) => ({ ...s, state: st }));
    this.trackedKey = "";
    this.retrack();
    return st;
  }

  /**
   * Personal › Add contact: `handle` (a WhatsApp number, a Discord username, an Instagram username) resolved to who they
   * are on that platform through a connection serving Personal, then saved as a person in Personal (someone already in
   * Persons with that id just joins Personal). Throws with the reason when it can't be resolved: nothing is saved then.
   */
  /**
   * Add contact, in any section (`place`: Personal unless said; Stores takes a store): their WhatsApp number, Discord or
   * Instagram username, or email, resolved on that platform through a connection of the section (else any of that kind)
   * before anything is saved. Someone already in Persons joins the place instead.
   */
  async addContact(kind: AddKind, handle: string, name = "", confirm = false, place: Place = { section: "personal" }): Promise<AddedContact> {
    if (!this.data) throw new Error("Persons isn't loaded");
    const section = place.section;
    const store = place.section === "stores" ? place.store : "";
    if (section === "stores" && !this.data.stores.some((x) => x.id === store)) throw new Error("Pick the store they're in");
    const where = SECTION_LABEL[section] ?? section;
    let r: { id: string; username: string; displayName?: string; avatar?: string | null; photo?: string };
    if (kind === "gmail") r = await resolveContact(kind, handle, async () => ({ matches: [] }));
    else {
      // the section's own account, never another one's
      const conn = this.connFor(section, kind);
      if (!conn.connected) throw new Error(`${KIND_LABEL[kind]} isn't connected${conn.state.error ? `: ${conn.state.error}` : ""}`);
      const c = this.conns.get(conn.id);
      if (!c) throw new Error("That connection is gone");
      r = await resolveContact(kind, handle, (q) => c.lookup(q));
    }
    const at = new Date().toISOString();
    const inPlace = (x: Person): boolean => (section === "stores" ? x.storeIds.includes(store) : x.listIds.includes(section));
    const join = (x: Person): Person => (section === "stores" ? { ...x, storeIds: [...x.storeIds, store] } : { ...x, listIds: [...x.listIds, section] });
    // the section's list, made when it isn't there yet (as moving someone in does)
    const ensureList = (): void => {
      if (section === "stores" || this.data!.lists.some((l) => l.id === section)) return;
      const def = DEFAULT_LISTS.find((l) => l.id === section);
      if (def) this.update((d) => ({ ...d, lists: [...d.lists, { ...def }] }));
    };
    // the same human already in Persons (a WhatsApp number in either Brazilian form counts): they join the place. A name
    // typed that isn't theirs, or a number WhatsApp names otherwise, stops here until the user confirms (ContactConflict):
    // a mistyped number must never rename or add someone else silently
    const same = (v: string): boolean => (kind === "whatsapp" ? phoneVariants(r.id).includes(v) || phoneVariants(v).includes(r.id) : v === r.id);
    const existing = this.data.people.find((p) => allPeers(p, kind).some(same));
    const typed = name.trim();
    const shown = kind === "whatsapp" ? `+${r.id}` : kind === "gmail" ? r.id : `@${r.username}`;
    const conflict = confirm
      ? null
      : contactConflict({ typed, handle: shown, existing: existing ? { id: existing.id, label: personLabel(existing), inPersonal: inPlace(existing) } : null, platformName: kind === "whatsapp" ? r.displayName : undefined, section: where });
    if (conflict) throw conflict;
    ensureList();
    if (existing) {
      const was = personLabel(existing);
      const joined = !inPlace(existing);
      // only a confirmed Rename changes their name
      const renamed = confirm && !!typed && typed !== existing.name;
      if (joined || renamed) this.updatePerson(existing.id, (x) => ({ ...(joined ? join(renamed ? renamePerson(x, typed) : x) : renamed ? renamePerson(x, typed) : x), updatedAt: at }));
      this.log("contact existed", section, kind, existing.id, joined ? "joined" : "", renamed ? "renamed" : "");
      // the number they were found by (their main one may be another): saved in WhatsApp contacts unless named there already
      if (kind === "whatsapp") {
        const now = this.person(existing.id) ?? existing;
        this.saveWhatsAppContact(undefined, { ...now, whatsapp: r.id });
      }
      return { person: this.person(existing.id) ?? existing, existed: true, was, joined, renamed };
    }
    let p: Person = { id: this.newId(), name: typed, discordId: "", storeIds: [], listIds: [], createdAt: at, updatedAt: at };
    p = join(p);
    if (kind === "discord") {
      p.discordId = r.id;
      p.discordUsername = r.username;
      if (r.displayName) p.displayName = r.displayName;
      if (r.avatar !== undefined) p.avatar = r.avatar;
      p.profileAt = at;
    } else if (kind === "whatsapp") {
      p.whatsapp = r.id;
      if (!p.name && r.displayName) p.name = r.displayName;
    } else if (kind === "gmail") {
      p.email = r.id;
      if (!p.name) p.name = r.id.split("@")[0] ?? r.id;
    } else {
      p.instagram = r.id;
      p.instagramUsername = r.username;
      if (r.displayName) p.displayName = r.displayName;
      if (r.photo) {
        p.photo = r.photo;
        p.photoAt = at;
      }
    }
    this.log("contact added", section, kind, p.id);
    const added = p;
    this.update((d) => ({ ...d, people: [...d.people, added] }));
    if (kind === "whatsapp") this.saveWhatsAppContact(undefined, p);
    return { person: p, existed: false, was: "", joined: true, renamed: false };
  }

  /**
   * A person just added or edited (`before` = as they were): a WhatsApp number new to them in Personal is saved in the
   * user's WhatsApp contacts (the phone's address book) under their name, through the WhatsApp connection serving Personal.
   * In the background; logged, never failing the edit.
   */
  saveWhatsAppContact(before: Person | undefined, after: Person | undefined): void {
    const want = whatsAppContactToSave(before, after);
    if (!want) return;
    const views = this.views().filter((v) => v.kind === "whatsapp" && serves(v, "personal"));
    const conn = views.find((v) => v.connected);
    const c = conn && this.conns.get(conn.id);
    if (!c?.saveContact) return this.log("whatsapp contact not saved", want.number, conn ? "no saveContact" : "no connected WhatsApp in Personal");
    void c.saveContact(want.number, want.name).then(
      (r) => this.log("whatsapp contact", want.number, r.saved ? "saved" : r.already ? "already saved" : `not saved: ${r.error ?? "?"}`),
      (e) => this.log("whatsapp contact failed", want.number, errText(e)),
    );
  }

  /**
   * The user's own "Sign out" (Gmail, WhatsApp, Instagram): the provider's sign-out, and its session, cache and record
   * go. Nothing else calls it: taking an account off a section is removeUse. Never Discord's.
   */
  async signOut(id: string): Promise<void> {
    const c = this.conns.get(id);
    const m = this.metas.find((x) => x.id === id);
    if (!c || !m) throw new Error("That connection is gone");
    if (m.kind === "discord") throw new Error("Hub doesn't sign Discord out: that's done in Discord on the MacBook");
    if (this.registryBroken) throw new Error("Hub's connections can't be read, so nothing was changed");
    await c.disconnect().catch((e) => this.log("sign-out failed", id, errText(e)));
    await this.changeConnections((r) => r.dropRuntime(id));
  }

  /** Persons' Gmail signs in with Hub's own Google client (no google-client.json of its own): the AI's Gmail does too. */
  usesHubGoogleClient(): boolean {
    return !existsSync(join(this.dir, "google-client.json"));
  }

  /**
   * Settings › Connections' Remove, for one sign-in: signed out with its provider (Gmail revoked at Google, WhatsApp
   * unlinked, Instagram's session forgotten) and forgotten here, its chats' cache and files kept. One that isn't running
   * is opened from disk for it, never started. Never Discord. The registry is changed by the caller.
   */
  async signOutKeepChats(id: string): Promise<void> {
    if (this.registryBroken) throw new Error("Hub's connections can't be read, so nothing was changed");
    const r = this.registry.runtime(id);
    if (!r || r.type !== "local") throw new Error("That sign-in isn't on this PC");
    if (r.kind === "discord") throw new Error("Hub doesn't sign Discord out: that's done in Discord on the MacBook");
    // (the one running it, a section's or a spare: never a second one over the same session)
    const running = this.conns.get(r.id) ?? this.spares.get(r.id);
    const c = running ?? this.make({ id: r.id, kind: r.kind, section: "personal" });
    if (!c) throw new Error(`${KIND_LABEL[r.kind]} isn't available in this build`);
    try {
      const st = await (c.signOut ? c.signOut() : c.disconnect());
      if (running && this.conns.has(r.id)) this.patch(r.id, (s) => ({ ...s, state: st }));
      else if (running) this.spareStates.set(r.id, st);
    } finally {
      if (!running) await c.stop().catch(() => {});
    }
    this.log("signed out", r.kind, r.id);
  }

  /** Signs out and forgets the session; the connection stays in its section, signed out (Instagram's way). */
  async disconnect(id: string): Promise<void> {
    const c = this.conns.get(id);
    if (!c) return;
    if (c.kind === "discord") throw new Error("Hub doesn't sign Discord out: that's done in Discord on the MacBook");
    const st = await c.disconnect();
    this.patch(id, (s) => ({ ...s, state: st }));
  }

  connect(id: string): void {
    const c = this.conns.get(id);
    if (c) void c.connect().then((st) => this.patch(id, (s) => ({ ...s, state: this.pinned(id, st) })), (e) => this.log("connect failed", errText(e)));
    const spare = c ? undefined : this.spares.get(id);
    if (spare) void spare.connect().then((st) => this.spareSaw(id, st), (e) => this.log("connect failed", errText(e)));
  }

  /** The sign-in dialog was closed: a WhatsApp link never made is removed (Person Hub's way). */
  async cancelSignIn(id: string): Promise<void> {
    if (this.spares.has(id)) return this.cancelAdd(id);
    const c = this.conns.get(id);
    const v = this.view(id);
    if (!c || !v || v.state.status !== "signing-in") return;
    if (c.cancelSignIn) c.cancelSignIn();
    else if (v.kind === "whatsapp") await this.signOut(id);
  }

  reconnect(id: string): void {
    const c = this.conns.get(id);
    const f = c?.reconnect ?? c?.connect;
    if (c && f) void f.call(c).then((st) => this.patch(id, (s) => ({ ...s, state: st })), (e) => this.log("reconnect failed", errText(e)));
  }

  async lookup(connId: string, q: string): Promise<LookupResult> {
    const c = this.conns.get(connId);
    if (!c) throw new Error("That connection is gone");
    return c.lookup(q);
  }

  async loadHistory(connId: string, peer: string, before?: string): Promise<number> {
    const c = this.conns.get(connId);
    const m = this.metas.find((x) => x.id === connId);
    if (!c || !m || !validPeer(m.kind, peer)) return 0;
    const conv = await c.history(peer, before);
    // only what's new changes the state: an empty or known page must not bump `rev` (the open chat reloads on every
    // change, and a reload asks for history again)
    this.patch(connId, (s) => {
      const cur = s.convos[peer];
      const known = new Map((cur?.messages ?? []).map((m) => [m.id, m]));
      // (a message kept before its embeds, mentions and stickers were gains them once)
      const gained = (a: Message, b: Message): boolean => (!!b.embeds && !a.embeds) || (!!b.mentions && !a.mentions) || (!!b.stickers?.length && !a.stickers?.length);
      const fresh = conv.messages.some((m) => !known.has(m.id) || gained(known.get(m.id)!, m)) || (!!conv.channelId && conv.channelId !== (cur?.channelId ?? null));
      return fresh ? { ...s, convos: { ...s.convos, [peer]: mergeMessages(cur, conv.messages, conv.channelId) } } : s;
    });
    return conv.messages.length;
  }

  private setOut(id: string, pid: string, fn: (l: Outgoing[]) => Outgoing[]): void {
    this.patch(id, (s) => {
      const list = fn(s.outgoing[pid] ?? []);
      const o = { ...s.outgoing };
      if (list.length) o[pid] = list;
      else delete o[pid];
      return { ...s, outgoing: o };
    });
    if (this.outTimer || this.stopped || this.o.offline) return;
    this.outTimer = setTimeout(() => this.flushOutgoing(), 250);
  }

  private outTimer: ReturnType<typeof setTimeout> | null = null;
  private outSaved = "{}";

  /** What outgoing.json keeps through a restart: the messages that haven't gone, but those with files (their bytes are
   *  only in memory, and one must never go without its files). */
  private unsent(): Record<string, Record<string, Outgoing[]>> {
    const out: Record<string, Record<string, Outgoing[]>> = {};
    for (const [id, s] of this.slices)
      for (const [peer, list] of Object.entries(s.outgoing)) {
        const keep = list.filter((x) => !x.files?.length);
        if (keep.length) (out[id] ??= {})[peer] = keep;
      }
    return out;
  }

  private flushOutgoing(): void {
    if (this.outTimer) clearTimeout(this.outTimer);
    this.outTimer = null;
    if (!this.data || this.o.offline) return;
    const all = this.unsent();
    const text = JSON.stringify(all);
    if (text === this.outSaved) return;
    try {
      saveOutgoing(this.dir, all);
      this.outSaved = text;
    } catch (e) {
      this.log("outgoing not saved", errText(e));
    }
  }

  private async deliver(m: ConnMeta, pid: string, key: string, item: Outgoing): Promise<SendResult> {
    const c = this.conns.get(m.id);
    if (!c || this.blocked.has(m.id)) {
      const error = c ? "It's signed in to another account than before, so nothing was sent" : "That account isn't used here any more, so nothing was sent";
      this.setOut(m.id, pid, (l) => l.map((x) => (x.key === key ? { ...x, status: "failed", error } : x)));
      return { ok: false, error };
    }
    const before = (this.slices.get(m.id)?.convos[pid]?.messages ?? []).slice(-SENT_LOOKUP * 2).map((x) => x.id);
    this.setOut(m.id, pid, (l) => l.map((x) => (x.key === key ? { ...x, before } : x)));
    let r: SendResult;
    try {
      r = await c.send(pid, item.text, item.files, item.replyTo, item.subject);
    } catch (e) {
      r = { ok: false, error: errText(e) };
    }
    if (r.ok && r.message) {
      const msg = r.message;
      this.patch(m.id, (s) => ({ ...s, convos: { ...s.convos, [pid]: mergeMessages(s.convos[pid], [msg]) } }));
      this.setOut(m.id, pid, (l) => l.filter((x) => x.key !== key));
    } else if (r.ok) this.setOut(m.id, pid, (l) => l.filter((x) => x.key !== key));
    else this.setOut(m.id, pid, (l) => l.map((x) => (x.key === key ? { ...x, status: "failed", error: r.error ?? "Not sent", ...(r.unsure ? { unsure: true } : {}) } : x)));
    if (r.ok) this.tellSent(m, pid);
    // its message may have come while the answer was awaited
    else if (r.unsure) {
      this.arrived(m.id, pid, this.slices.get(m.id)?.convos[pid]?.messages.slice(-SENT_LOOKUP) ?? []);
      if (!this.slices.get(m.id)?.outgoing[pid]?.some((x) => x.key === key)) return { ok: true };
    }
    return r;
  }

  private tellSent(m: ConnMeta, peer: string): void {
    const ev: Sent = { connId: m.id, kind: m.kind, section: m.section, peer, at: new Date().toISOString() };
    for (const f of [...this.sentTo]) {
      try {
        f(ev);
      } catch (e) {
        this.log("sent listener failed", errText(e));
      }
    }
  }

  /** A message nobody knew had gone shows up in the chat: it went. */
  private arrived(id: string, peer: string, messages: Message[]): void {
    const m = this.metas.find((x) => x.id === id);
    const unsure = (this.slices.get(id)?.outgoing[peer] ?? []).filter((o) => o.unsure && o.status === "failed");
    const taken = new Set<string>();
    for (const o of m ? unsure : []) {
      const got = findSent(messages, { text: o.text, files: o.files?.length ?? 0, after: Date.parse(o.at), had: (x) => taken.has(x) || !!o.before?.includes(x) });
      if (!got) continue;
      taken.add(got.id);
      this.setOut(id, peer, (l) => l.filter((x) => x.key !== o.key));
      this.tellSent(m!, peer);
    }
  }

  /** Hears every message that went out (a send or a retry that the platform took; never a failed one): Collector
   *  moves a lead it wrote to into Sent. Returns the unsubscribe. */
  onSent(f: (s: Sent) => void): () => void {
    this.sentTo.add(f);
    return () => this.sentTo.delete(f);
  }

  /** Who a person is on a connection: `peer` when it is one of theirs (a linked person's number), else their own. */
  peerFor(p: Person, m: ConnMeta, peer?: string): string {
    return peer && allPeers(p, m.kind).includes(peer) ? peer : peerOf(p, m.kind, m.section);
  }

  async send(personId: string, connId: string, text: string, opts: { files?: OutgoingFile[]; replyTo?: string; subject?: string; peer?: string } = {}): Promise<SendResult> {
    const p = this.person(personId);
    const m = this.metas.find((x) => x.id === connId);
    if (!p || !m) return { ok: false, error: "Not found" };
    const pid = this.peerFor(p, m, opts.peer);
    if (!validPeer(m.kind, pid)) return { ok: false, error: m.kind === "gmail" ? "No email address" : m.kind === "whatsapp" ? "No WhatsApp number" : m.kind === "instagram" ? "No Instagram account" : m.kind === "tiktok" ? "No TikTok @username: give them one (Edit), or a TikTok profile link" : m.kind === "spokpay" ? "No SpokPay store: set theirs in Edit person (SpokPay store)" : "No Discord id yet" };
    const key = `o${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;
    const item: Outgoing = { key, text, status: "sending", at: new Date().toISOString() };
    if (opts.files?.length) item.files = opts.files;
    if (opts.replyTo) item.replyTo = opts.replyTo;
    if (opts.subject) item.subject = opts.subject;
    this.setOut(m.id, pid, (l) => [...l, item]);
    const r = await this.deliver(m, pid, key, item);
    if (r.ok) this.markSeen(personId, connId, undefined, pid);
    return r;
  }

  /**
   * A message that couldn't even be tried (the account is off, a daily limit): put in that person's chat as a failed
   * one, with why, for Retry or Dismiss there. Nothing is sent, now or later by itself. False when `peer` isn't theirs.
   */
  holdFailed(personId: string, connId: string, text: string, error: string, opts: { subject?: string; peer: string }): boolean {
    const p = this.person(personId);
    const m = this.metas.find((x) => x.id === connId);
    if (!p || !m || !allPeers(p, m.kind).includes(opts.peer)) return false;
    const key = `o${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;
    const item: Outgoing = { key, text, status: "failed", error, at: new Date().toISOString() };
    if (opts.subject) item.subject = opts.subject;
    this.setOut(m.id, opts.peer, (l) => [...l, item]);
    return true;
  }

  retry(personId: string, connId: string, key: string, peer?: string): void {
    const p = this.person(personId);
    const m = this.metas.find((x) => x.id === connId);
    if (!p || !m) return;
    const pid = this.peerFor(p, m, peer);
    const item = this.slices.get(m.id)?.outgoing[pid]?.find((x) => x.key === key);
    if (!item) return;
    const next: Outgoing = { ...item, status: "sending", at: new Date().toISOString() };
    delete next.error;
    delete next.unsure;
    this.setOut(m.id, pid, (l) => l.map((x) => (x.key === key ? next : x)));
    void this.deliver(m, pid, key, next);
  }

  dismiss(connId: string, peer: string, key: string): void {
    this.setOut(connId, peer, (l) => l.filter((x) => x.key !== key));
  }

  /** The chat was seen up to its newest message (also read on the platform). */
  markSeen(personId: string, connId: string, upTo?: string, who?: string): void {
    const p = this.person(personId);
    const c = this.view(connId);
    if (!p || !c) return;
    const peer = this.peerFor(p, c, who);
    if (!validPeer(c.kind, peer)) return;
    const key = seenKey(connId, peer);
    const mark = laterMark(upTo, c.convos[peer]?.messages.at(-1)?.timestamp);
    if (mark && laterMark(p.seen?.[key], mark) !== p.seen?.[key]) this.updatePerson(personId, (x) => ({ ...x, seen: { ...x.seen, [key]: mark } }));
    if (c.connected) void this.conns.get(connId)?.markRead?.(peer).catch(() => {});
  }

  markUnread(personId: string, connId: string, message: Message, who?: string): void {
    const p = this.person(personId);
    const c = this.view(connId);
    if (!p || !c) return;
    const peer = this.peerFor(p, c, who);
    const key = seenKey(connId, peer);
    const before = new Date(Date.parse(message.timestamp) - 1).toISOString();
    this.updatePerson(personId, (x) => ({ ...x, seen: { ...x.seen, [key]: before } }));
    if (c.connected) void this.conns.get(connId)?.markUnread?.(peer, message.id).catch(() => {});
  }

  private dropMessage(connId: string, peer: string, messageId: string): void {
    this.patch(connId, (s) => {
      const c = s.convos[peer];
      return c?.messages.some((x) => x.id === messageId) ? { ...s, convos: { ...s.convos, [peer]: { ...c, messages: c.messages.filter((x) => x.id !== messageId) } } } : s;
    });
  }

  /** Delete message (the message menu): on the platform, the way model/deleteMsg.ts allows, then out of the chat here. */
  async deleteMessage(personId: string, connId: string, message: Message, who?: string): Promise<{ ok: boolean; error?: string }> {
    const p = this.person(personId);
    const c = this.view(connId);
    const conn = this.conns.get(connId);
    if (!p || !c || !conn) return { ok: false, error: "That chat isn't here any more" };
    const mode = deleteMode({ kind: c.kind, fromMe: message.fromMe, at: message.timestamp, connected: c.connected });
    if (!mode || !conn.deleteMessage) return { ok: false, error: c.connected ? "This message can't be deleted here" : "The account isn't connected" };
    const peer = this.peerFor(p, c, who);
    let r: { ok: boolean; error?: string };
    try {
      r = await conn.deleteMessage(peer, message.id, mode);
    } catch (e) {
      r = { ok: false, error: errText(e) };
    }
    if (r.ok) this.dropMessage(connId, peer, message.id);
    else this.log("delete failed:", r.error ?? "");
    return r;
  }

  sendTyping(connId: string, peer: string, on: boolean): void {
    if (this.view(connId)?.connected) void this.conns.get(connId)?.typing?.(peer, on).catch(() => {});
  }

  watch(connId: string, peer: string): void {
    if (this.view(connId)?.connected) void this.conns.get(connId)?.watch?.(peer).catch(() => {});
  }

  /** Presence of a Discord id / WhatsApp number as seen by any connection (online wins). */
  presenceOf(id: string): PresenceStatus | undefined {
    let best: PresenceStatus | undefined;
    for (const s of this.slices.values()) {
      const v = s.presence[id];
      if (v && (!best || PRESENCE_RANK[v] > PRESENCE_RANK[best])) best = v;
    }
    return best;
  }

  /** An attachment's bytes on disk (downloaded through the connection of its kind). */
  async fetchAttachment(url: string, name: string, connId?: string): Promise<string | null> {
    const kind: ChannelKind = url.startsWith("chmail:") ? "gmail" : url.startsWith("chwa:") ? "whatsapp" : url.startsWith("chtt:") ? "tiktok" : /^https:\/\/[^/]*(cdninstagram\.com|fbcdn\.net)\//.test(url) ? "instagram" : "discord";
    // SpokPay's store chats carry plain https links (its file storage): the connection only downloads its own messages'
    const fits = (k: ChannelKind): boolean => k === kind || (k === "spokpay" && /^https:\/\//.test(url));
    // through the connection whose message has it, never another one's
    const named = connId ? this.idNow(connId.split(":")[0]!) : undefined;
    const c = named ? this.view(named) : this.views().find((x) => fits(x.kind) && Object.values(x.convos).some((v) => v.messages.some((m) => m.attachments?.some((a) => a.url === url) || m.reply?.attachment?.url === url)));
    const conn = c && fits(c.kind) ? this.conns.get(c.id) : undefined;
    if (!conn?.fetchAttachment) return this.o.offline ? this.offlineFile(url, name) : null;
    return conn.fetchAttachment(url, name);
  }

  /** Offline (the screenshot rigs): an attachment already in <dir>/files, as a Discord or SpokPay chat connection would
   *  have saved it, or under its own name there (WhatsApp's and Gmail's, whose saved names aren't derived from the URL
   *  alone). */
  private offlineFile(url: string, name: string): string | null {
    for (const saved of [attachmentFileName(url, name), storeChatFile(url, name)]) {
      const f = join(this.dir, "files", saved);
      if (existsSync(f)) return f;
    }
    const plain = join(this.dir, "files", basename(name));
    return name && existsSync(plain) ? plain : null;
  }

  // ---------- derived ----------

  /** Card info for a person as seen from a section (null: All people). App.tsx `info`. */
  rowInfo(p: Person, section: SectionId | null = null): RowInfo {
    const views = this.views();
    const chans = this.chatsOf(p, views, section);
    const readSince = this.data?.readSince;
    let unread = 0;
    let typing: "typing" | "recording" | undefined;
    let lastAt = "";
    let channel: ChannelKind | undefined;
    for (const ch of chans) {
      const cn = ch.conn;
      const key = ch.peer;
      if (!key) continue;
      const cv = cn.convos[key];
      unread += chatUnread(p, cn, readSince, key);
      const t = cn.typing[key];
      if (t && t.until > Date.now()) typing = t.kind;
      const at = lastMessage(cv)?.timestamp ?? "";
      if (at > lastAt || !channel) {
        if (at > lastAt) lastAt = at;
        channel = cn.kind;
      }
    }
    if (!channel) channel = p.discordId ? "discord" : p.email ? "gmail" : p.whatsapp ? "whatsapp" : undefined;
    const was = views.filter((c) => c.kind === "whatsapp");
    const status = rowStatus(
      allPeers(p, "discord").map((d) => this.presenceOf(d)),
      allPeers(p, "whatsapp").flatMap((d) => was.map((c) => {
        const x: { status?: PresenceStatus; lastSeen?: number } = {};
        const st = c.presence[d];
        if (st) x.status = st;
        const ls = c.lastSeen[d];
        if (ls) x.lastSeen = ls;
        return x;
      })),
    );
    const ai = this.aiUnread?.([p.id, ...(p.links ?? []).map((l) => l.person.id)], section) ?? 0;
    const out: RowInfo = { unread: unread + ai };
    if (ai > 0) out.aiUnread = ai;
    if (lastAt) out.lastAt = lastAt;
    if (status?.dot) out.presence = status.dot;
    if (status) out.status = status;
    if (channel) out.channel = channel;
    if (typing) out.typing = typing;
    return out;
  }

  /** The connections a person's chat can use from a section (App.tsx choicesFull), and the default one. */
  /** The chats a person's page shows from a section (every channel of theirs and of their linked people), and the
   *  one the composer sends on by default (where their latest message came in). */
  chatChoices(p: Person, section: SectionId | null): { choices: ChatRef<ConnView>[]; current: ChatRef<ConnView> | undefined } {
    const views = this.views();
    const stores = this.storeChatsOf(p, views, section);
    const choices = stores.chats;
    return { choices, current: composerChat({ p, choices, section, via: this.viaNow(p.via), preferred: stores.preferred }) };
  }

  /** A saved `via` under the connection id that means it now (one merged into another still means it). */
  private viaNow(via: string | undefined): string | null {
    if (!via) return null;
    const i = via.indexOf(":");
    return i < 0 ? null : this.idNow(via.slice(0, i)) + via.slice(i);
  }

  /** The user chose the chat to send on for a person (the header's SEND ON): their page opens on it from now on (in
   *  any section where it is one of their chats; on the phone too, which asks this engine). `chat`: a chat key. */
  chooseChat(personId: string, chat: string): boolean {
    const p = this.person(personId);
    if (!p || !SEEN_KEY.test(chat) || !chat.includes(":")) return false;
    if (p.via !== chat) this.updatePerson(personId, (x) => ({ ...x, via: chat }));
    return true;
  }

  /**
   * A person's chats from a section: only the accounts this section uses (and those of the sections they were moved out
   * of), never another section's; in Stores, what the person's stores chose (Settings › Connections), never another
   * account in its place. `preferred`: the stores' default account.
   */
  private storeChatsOf(p: Person, views: ConnView[], section: SectionId | null): { chats: ChatRef<ConnView>[]; preferred: string | null } {
    const all = badgeChats(p, views, section);
    return section === "stores" ? storeChats(p, all, (store, kind) => this.storeChoice(store, kind)) : { chats: all, preferred: null };
  }

  /** The chats a person's row counts and their page opens (and `read` marks): the same ones, so every unread is clearable. */
  private chatsOf(p: Person, views: ConnView[], section: SectionId | null): ChatRef<ConnView>[] {
    return this.storeChatsOf(p, views, section).chats;
  }

  /** A store's own accounts of a kind (Settings › Connections): their connections, its default's first. */
  private storeChoice(store: string, kind: ChannelKind): { ids: string[]; default: string | null } {
    if (kind === "spokpay" || !/^[\w-]{1,60}$/.test(store)) return { ids: [], default: null };
    const uses = this.registry.usesIn({ type: "store", id: store }, kind);
    return { ids: uses.map((u) => u.runtime), default: uses.find((u) => u.default)?.runtime ?? null };
  }

  // ---------- Link with… / Unlink ----------

  /** data.json as it was before the first link (Link with… is reversible with Unlink; this is the belt and braces). */
  private backupBeforeLink(): void {
    const file = join(this.dir, "data.json");
    const backup = join(this.dir, "data.before-link.json");
    try {
      this.flush();
      if (existsSync(file) && !existsSync(backup)) copyFileSync(file, backup);
    } catch (e) {
      this.log("backup before link failed", errText(e));
      throw new Error("Couldn't back up data.json first, so nothing was linked");
    }
  }

  /** `ids` become part of `primaryId` (model/link.ts). Returns the ids linked. */
  link(primaryId: string, ids: string[]): string[] {
    if (!this.data) throw new Error("Persons isn't loaded");
    const r = linkPeople(this.data, primaryId, ids);
    if (!r) return [];
    this.backupBeforeLink();
    this.log("linked", r.linked.join(","), "into", primaryId);
    this.update(() => r.data);
    this.flush();
    return r.linked;
  }

  /** `linkedId` split back out of `personId` into their own person (same id as before). */
  unlink(personId: string, linkedId: string): boolean {
    if (!this.data) return false;
    const r = unlinkPerson(this.data, personId, linkedId);
    if (!r) return false;
    this.log("unlinked", linkedId, "from", personId);
    this.update(() => r.data);
    this.flush();
    return true;
  }

  /** Total unread over everyone (the tab badge). */
  totalUnread(): number {
    return (this.data?.people ?? []).reduce((n, p) => n + this.rowInfo(p, null).unread, 0);
  }

  inScope = inScope;
  label = personLabel;

  // ---------- background refreshes (useHub.ts) ----------

  private connectedOf(kind: ChannelKind): ConnView[] {
    return this.views().filter((c) => c.kind === kind && c.connected);
  }

  private async refreshPhotos(): Promise<void> {
    if (this.stopped || !this.data) return;
    // each person's, on a Gmail their own sections use
    const gmailOf = (p: Person): ConnView | undefined => this.views().find((v) => v.kind === "gmail" && v.connected && personSections(p).some((s) => serves(v, s)));
    for (const p of this.data.people.filter((x) => photoStale(x, !!gmailOf(x)?.state.contacts)).slice(0, 40)) {
      if (this.stopped) return;
      const g = gmailOf(p);
      const c = g ? this.conns.get(g.id) : undefined;
      if (!c) continue;
      let photo: string | undefined;
      let searched = false;
      try {
        for (const e of emailsOf(p)) {
          const r = await c.lookup(e);
          searched = !!r.searched;
          photo = r.matches[0]?.avatarUrl || undefined;
          if (photo) break;
        }
      } catch {
        return;
      }
      const at = new Date().toISOString();
      this.updatePerson(p.id, (x) => applyPhoto(x, photo, searched, at));
      await sleep(1500);
    }
  }

  private async refreshSocialPhotos(): Promise<void> {
    const read = this.o.socialPhoto;
    if (this.stopped || !read || !this.data || this.socialRunning) return;
    this.socialRunning = true;
    try {
      await this.socialPass(read);
    } finally {
      this.socialRunning = false;
    }
  }

  private async socialPass(read: (url: string) => Promise<string | null | undefined>): Promise<void> {
    if (!this.data) return;
    for (const p of this.data.people.filter((x) => socialPhotoStale(x)).slice(0, 20)) {
      if (this.stopped) return;
      const key = socialPhotoKey(p);
      let photo: string | null = null;
      let ok = !key;
      for (const t of socialPhotoSources(p)) {
        const a = await read(t.url).catch(() => undefined);
        if (a !== undefined) ok = true;
        if (a) {
          photo = a;
          break;
        }
      }
      if (ok) {
        const at = new Date().toISOString();
        this.updatePerson(p.id, (x) => (socialPhotoKey(x) === key ? applySocialPhoto(x, photo, at) : x));
      }
      if (key) await sleep(1500);
    }
  }
}

/** The sign-in to use for an account: the one most of its uses run on (the first one on a tie or when unused). */
export function preferredRuntime(runtimes: readonly { id: string }[], uses: readonly { runtime: string }[]): string[] {
  let best: string | undefined;
  let most = -1;
  for (const r of runtimes) {
    const n = uses.filter((u) => u.runtime === r.id).length;
    if (n > most) [best, most] = [r.id, n];
  }
  return best ? [best] : [];
}
