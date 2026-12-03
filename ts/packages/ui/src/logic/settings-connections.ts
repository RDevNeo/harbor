// Settings › Connections (the hub's connections.ts): one simple card per login, by kind: the brand's logo, the login as
// the provider says it, why not and what to do only when it isn't ready, and Remove. The same login signed in to twice
// is one card, and Remove takes off every one of them. Each kind's heading has Add: Gmail (Google's page in the
// browser), WhatsApp (its code to scan), Instagram (the session pasted) and Discord (a new Discord Host on the MacBook,
// named by itself "discord2", "discord3"…, then its sign-in straight away). Which place uses which account is chosen in that place's own menu (Persons' sections, stores,
// Collector), not here; Hub's AI may use them all.
//
// The AI's own sign-ins are logins here too (one card per real login: its Gmail addresses, its WhatsApp link): Remove
// signs that login out for Persons and the AI. A WhatsApp card offers "Link for the AI" while the AI has none (its own
// linked device: one WhatsApp session never runs twice). Under the kinds, "Apps": the AI's other apps (GitHub, Vercel…)
// and this PC's MCP servers, one simple card each (apps-cards.ts): logo, who's signed in, Sign in / Sign out.
//
// A Discord, Gmail or WhatsApp that's signed out has no card (the user's choice): it stays in Hub and in its places, and
// Add signs it in again, as the same account (Discord: your own one at its sign-in page instead of a new instance; Gmail
// and WhatsApp: Persons hands the new sign-in to it).
//
// Discord's sign-in shows the code alone, big (the hub crops Discord's page to it), renewed every 30 s while that
// Discord is at its sign-in page (Discord's code expires), for 10 minutes at most, and only while the panel is open. A
// captcha is shown on the MacBook only when the user taps for it, on that account's own instance; it's hidden there again
// once it's signed in. The pictures are kept in memory only.
import type { BlockImage } from "./settings-blocks.ts";
import { badge, btn, buttons, copy, field, form, gap, list, picture, qr, row, status, title, type Block, type BlockRow, type BlockTab } from "./settings-blocks.ts";
import type { AppCard } from "./apps-cards.ts";

export type Kind = "discord" | "gmail" | "whatsapp" | "instagram" | "tiktok";

/** A card as @harbor/connections' center.ts gives it (only what the page reads). */
export interface CenterCard {
  key: string;
  kind: Kind;
  login: string;
  ids: string[];
  ready: boolean;
  status: string;
  action: "" | "signin" | "reconnect" | "session" | "import";
  /** The AI's own sign-in is one of it. */
  ai?: boolean;
}

export interface CenterView {
  kinds: { kind: Kind; title: string; cards: CenterCard[] }[];
}

/** How an added sign-in goes (Persons' addState). */
export interface AddState {
  status: string;
  qr: string | null;
  error: string;
  login: string;
}

/** How a Discord's sign-in goes (Persons' discordSignIn: its /status, and whether it's done). */
export interface SignInState {
  state: string;
  note: string;
  captcha: boolean;
  done: boolean;
  refused: string;
  removable: boolean;
  user: { id: string; username: string } | null;
}

/** What the page asks of the running hub. Changes are done there, then the page is drawn again (`changed`). */
export interface ConnectionsHost {
  /** Null: Persons hasn't started yet. */
  view(): CenterView | null;
  /** Asks how each account is now; the page redraws when that changed something. */
  refresh(): void;
  /** A card's Remove: its question and the sum the hub checks again. */
  removal(key: string): { expect: string; text: string };
  remove(key: string, expect: string): Promise<{ ok: true; said: string } | { ok: false; plan: { expect: string; text: string } }>;
  /** That Discord account's sign-in page, cropped to its QR code (your own account at its sign-in page only). */
  picture(account: string): Promise<BlockImage>;
  /** Gmail or WhatsApp connected again. */
  reconnect(key: string): void;
  /** Instagram's session, pasted from a browser. */
  session(key: string, cookie: string): Promise<void>;
  /** A new Gmail or WhatsApp sign-in (no section uses it yet): its id. */
  add(kind: "gmail" | "whatsapp"): Promise<string>;
  /** A new Instagram from a pasted session: who it is. */
  addInstagram(cookie: string): Promise<string>;
  /** A new TikTok: the sign-in of a browser on this PC (none named: Helium, else the first one signed in), imported and
   *  checked on TikTok: who it is. */
  addTiktok?(browser?: string): Promise<string>;
  /** That TikTok card's sign-in imported again from the browser. */
  importAgain?(key: string): Promise<void>;
  addState(id: string): AddState;
  /** Given up before it was done: taken off again. */
  cancelAdd(id: string): Promise<void>;
  /** A new Discord Host instance on the MacBook named so (none: the next free "discord2", "discord3"…): its account, to sign in to next. */
  addDiscord(name?: string): Promise<string>;
  discordSignIn(account: string): Promise<SignInState>;
  /** That account's own Discord window on the MacBook, shown (a captcha) or hidden. */
  discordShow(account: string): Promise<void>;
  discordHide(account: string): Promise<void>;
  /** A Discord Hub made that nobody signed in to: taken off the MacBook. */
  removeNewDiscord(account: string): Promise<void>;
  /** WhatsApp's code as a picture. */
  qrImage(text: string): BlockImage;
  changed(): void;
  /** The AI has no WhatsApp of its own (nor one linking): a WhatsApp card offers to link it. */
  aiWhatsappFree?(): boolean;
  /** The AI's WhatsApp link under way: its code ("" not yet), what it says. */
  aiWhatsappLinking?(): { qr: string; note: string } | undefined;
  aiWhatsappLink?(): void;
  aiWhatsappCancel?(): void;
  /** The AI's other apps and this PC's MCP servers. */
  apps?(): AppCard[];
  /** An app card's button (apps-cards.ts `appAct`): what to say. */
  appAct?(what: string, id: string, value: string): string;
  /** An app's logo: its picture, else a glyph. */
  logo?(name: string): { image: BlockImage | null; icon: string };
  /** The page a sign-in waits on (an app's). */
  pendingUrl?(id: string): string | undefined;
  openUrl?(url: string): void;
  copyText?(text: string): void;
}

/** Said only while a kind has no card (one that's signed out has none: Add signs it in again). */
export const ADD: Record<Kind, string> = {
  discord: "None signed in. Add signs in yours that's signed out on the MacBook, or makes a new one.",
  gmail: "None signed in.",
  whatsapp: "None signed in.",
  instagram: "None yet.",
  tiktok: "None yet. Add uses the TikTok you're signed in to in your browser (Helium).",
};

const ACTION: Record<Exclude<CenterCard["action"], "">, string> = { signin: "Sign in", reconnect: "Reconnect", session: "Paste session…", import: "Import again" };

/** How often the page looks again while something is being added or signed in to. */
export const TICK_MS = 3000;
/** Discord's sign-in picture is taken again this often while it's at its sign-in page (its code expires). */
export const PICTURE_EVERY_MS = 30_000;
/** And for this long at most. */
export const SIGN_IN_MS = 10 * 60_000;

export const DISCORD_MEMORY = "It uses about 0.7 GB of the MacBook's memory, so it's made only when 1.5 GB is free.";
const PASTE_HOW = "In a browser signed in to that Instagram: DevTools (F12) › Application › Cookies › instagram.com; copy sessionid and ds_user_id. It stays on this PC.";

export interface State {
  removing: { key: string; expect: string; text: string } | null;
  pasting: string | null;
  /** Add under way: Discord's making, Gmail's or WhatsApp's sign-in, Instagram's paste. */
  adding: { kind: Kind; step: "form" | "working" | "wait"; id: string; state: AddState | null } | null;
  /** A Discord's sign-in panel. `fresh`: the account Add just made. */
  signin: { account: string; fresh: boolean; image: BlockImage | null; shownAt: number; startedAt: number; look: SignInState | null; asked: boolean; error: string } | null;
  error: string;
  said: string;
  /** The app whose API key form is open. */
  keyFor?: string | null;
}

const AI_SCAN = "For Hub's AI, its own linked device: on the phone with that WhatsApp, Settings › Linked devices › Link a device, then scan this code.";

function cardRow(c: CenterCard, s: State, aiFree = false): BlockRow {
  const removing = s.removing?.key === c.key;
  const pasting = s.pasting === c.key;
  const signing = !!s.signin && c.ids.includes(s.signin.account);
  const act = c.ready || !c.action || removing || pasting || signing ? [] : [btn(`${c.action}:${c.key}`, ACTION[c.action], { variant: "outline" })];
  if (c.kind === "whatsapp" && !c.ai && aiFree && !removing && !pasting) act.push(btn(`ailink:${c.key}`, "Link for the AI", { variant: "outline", tip: "Hub's AI has no WhatsApp: link it to this number too (its own linked device)" }));
  return row(c.login, {
    key: c.key,
    brand: c.kind,
    ...(c.ready ? {} : { note: c.status, note_tone: "amber" as const }),
    buttons: removing || pasting ? [] : [...act, btn(`remove:${c.key}`, "Remove", { variant: "destructive" })],
    edit: removing
      ? [
          { kind: "warn", label: "", fields: [], buttons: [], toggles: [], text: s.removing?.text ?? "" },
          { kind: "buttons", label: "", fields: [], buttons: [btn(`confirm:${c.key}`, "Remove", { variant: "destructive" }), btn("cancel", "Cancel", { variant: "ghost" })], toggles: [], text: "" },
        ]
      : pasting
        ? [{ kind: "replace", label: "", fields: [{ key: `cookie:${c.key}`, hint: "sessionid=…; ds_user_id=…", text: "", mono: true, password: true, min: 10, width: 0, row: 0 }], buttons: [btn(`save:${c.key}`, "Connect", { variant: "primary" }), btn("cancel", "Cancel", { variant: "ghost" })], toggles: [], text: "" }]
        : [],
  });
}

/** Discord's sign-in, for one account: the code big, renewed; a captcha's button; a duplicate refused. */
function signInBlocks(s: NonNullable<State["signin"]>): Block[] {
  const out: Block[] = [gap(8)];
  const look = s.look;
  const close = btn("signin-close", s.fresh ? "Later" : "Done", { variant: "ghost" });
  const removeIt = s.fresh && look?.removable ? [btn("signin-remove", "Remove it from the MacBook", { variant: "destructive" })] : [];
  if (look?.refused) {
    out.push(status(badge("Not added", "red"), look.refused));
    out.push(gap(8), buttons([...removeIt, close]));
    return out;
  }
  if (look?.captcha) {
    out.push(status(badge("Captcha", "amber"), "Discord wants a captcha. Solve it in Discord's window on the MacBook."));
    out.push(gap(8), buttons([btn("signin-show", s.asked ? "Shown on the MacBook" : "Show it on the MacBook", { variant: "primary", enabled: !s.asked }), close]));
    return out;
  }
  if (s.error) out.push(status(badge("Not done", "red"), s.error), gap(8));
  if (s.image)
    out.push(
      picture(
        "In Discord on your phone: You › Scan QR code, scan this code, then confirm there. It's renewed every 30 seconds while it waits.",
        s.image,
        400,
        [btn("signin-again", "Refresh", { variant: "outline" }), ...removeIt, close],
      ),
    );
  else if (look && look.state !== "login" && look.state !== "loading") out.push(copy(look.note || "Discord isn't at its sign-in page.", 13), gap(8), buttons([...removeIt, close]));
  else out.push(copy(look?.state === "loading" ? "Discord is starting on the MacBook…" : "Getting the code…", 13), gap(8), buttons([...removeIt, close]));
  return out;
}

/** Add's panel under a kind's heading. */
function addBlocks(k: Kind, s: State, host: ConnectionsHost): Block[] {
  const a = s.adding;
  if (!a || a.kind !== k) return [];
  const cancel = btn("add-cancel", "Cancel", { variant: "ghost" });
  if (k === "discord") {
    // made straight away, named by itself; its sign-in's code follows
    return [status(badge("Working", "gray"), "Setting up a Discord on the MacBook…"), copy(DISCORD_MEMORY, 12, { before: 4 }), gap(12)];
  }
  if (k === "tiktok") return [status(badge("Importing", "gray"), "Taking your TikTok sign-in from your browser and opening TikTok's messages to check it (up to a minute)…"), gap(8), buttons([cancel]), gap(12)];
  if (k === "instagram")
    return [copy(PASTE_HOW, 12), gap(8), form("add-instagram", [field("cookie", "sessionid=…; ds_user_id=…", { mono: true, password: true, min: 10 })], btn("add-instagram", a.step === "working" ? "Connecting…" : "Connect", { variant: "primary", enabled: a.step !== "working" }), { cancel, frame: "card" }), gap(12)];
  const st = a.state;
  if (k === "whatsapp") {
    if (st?.qr) return [qr("On your phone: WhatsApp › Settings › Linked devices › Link a device, then scan this code.", host.qrImage(st.qr), [cancel]), gap(12)];
    return [status(badge("Linking", "gray"), st?.error ? st.error : "Getting a code…"), gap(8), buttons([cancel]), gap(12)];
  }
  return [status(badge("Signing in", "gray"), st?.error ? st.error : "Finish in your browser: Google asks which account, and what Hub may do."), gap(8), buttons([cancel]), gap(12)];
}

export function connectionsBlocks(host: ConnectionsHost, s: State): Block[] {
  const v = host.view();
  const out: Block[] = [copy("Your accounts and apps in Hub. Hub's AI can use every one of them.", 14)];
  if (s.error) out.push(status(badge("Not done", "red"), s.error, { before: 12 }));
  else if (s.said) out.push(status(badge("Done", "green"), s.said, { before: 12 }));
  if (!v) out.push(copy("Persons hasn't started yet: the accounts show once it has.", 13, { before: 12 }));
  const aiFree = host.aiWhatsappFree?.() ?? false;
  const aiLinking = host.aiWhatsappLinking?.();
  for (const k of v?.kinds ?? []) {
    const busy = s.adding?.kind === k.kind || (k.kind === "discord" && !!s.signin?.fresh);
    // (kept while its own Add is open, only greyed: the heading doesn't move)
    out.push(title(k.title, 18, { buttons: [btn(`add:${k.kind}`, "Add", { variant: "outline", icon: "\ue13d", enabled: !busy })] }));
    out.push(...addBlocks(k.kind, s, host));
    if (k.kind === "whatsapp" && aiLinking) out.push(...aiLinkBlocks(aiLinking, host));
    // a new Discord's sign-in, before its card (it's the last one)
    if (k.kind === "discord" && s.signin?.fresh) out.push(...signInBlocks(s.signin).slice(1), gap(12));
    if (!k.cards.length && s.adding?.kind !== k.kind && !(k.kind === "discord" && s.signin?.fresh) && !(k.kind === "whatsapp" && aiLinking)) out.push(copy(ADD[k.kind], 13));
    k.cards.forEach((c, i) => {
      if (i > 0) out.push(gap(8));
      out.push(list([cardRow(c, s, aiFree)], ""));
      if (s.pasting === c.key) out.push(copy(PASTE_HOW, 12, { before: 8 }));
      if (s.signin && !s.signin.fresh && c.ids.includes(s.signin.account)) out.push(...signInBlocks(s.signin));
    });
  }
  out.push(...appsBlocks(host, s));
  return out;
}

/** The AI's own WhatsApp link while it waits: its code to scan, or what it's doing. */
function aiLinkBlocks(l: { qr: string; note: string }, host: ConnectionsHost): Block[] {
  const cancel = btn("ailink-cancel", "Cancel", { variant: "ghost" });
  if (l.qr) return [qr(AI_SCAN, host.qrImage(l.qr), [cancel]), gap(12)];
  return [status(badge("Linking", "gray"), l.note || "Getting a code for Hub's AI…"), gap(8), buttons([cancel]), gap(12)];
}

/** "Apps": the AI's other apps and this PC's MCP servers, a simple card each. */
function appsBlocks(host: ConnectionsHost, s: State): Block[] {
  const apps = host.apps?.() ?? [];
  if (!apps.length) return [];
  const out: Block[] = [title("Apps", 18), copy("What Hub's AI uses in your projects besides your accounts.", 13), gap(8)];
  apps.forEach((x, i) => {
    if (i > 0) out.push(gap(8));
    out.push(list([appRow(x, s, host)], ""));
    if (x.pending && (x.pending.code || x.pending.url)) {
      const bs = [...(x.pending.code ? [btn(`app-copy:${x.id}`, "Copy code", { variant: "outline" })] : []), ...(x.pending.url ? [btn(`app-open:${x.id}`, "Open the page", { variant: "outline" })] : [])];
      if (x.pending.code) out.push(copy(`Code: ${x.pending.code}`, 14, { before: 8 }));
      out.push(gap(8), buttons(bs));
    }
    if (s.keyFor === x.id)
      out.push(gap(8), form(`app-key:${x.id}`, [field("key", "API key", { mono: true, password: true, min: 10 })], btn(`app-key:${x.id}`, "Save", { variant: "primary" }), { cancel: btn("app-key-cancel", "Cancel", { variant: "ghost" }), frame: "card" }), buttons([btn(`app-get:${x.id}`, "Get a key", { variant: "ghost" })], { before: 4 }));
  });
  return out;
}

function appRow(x: AppCard, s: State, host: ConnectionsHost): BlockRow {
  const logo = host.logo?.(x.label) ?? { image: null, icon: "" };
  let b = null;
  if (x.kind === "local") b = x.found ? btn(`app-toggle:${x.id}`, x.off ? "Turn on" : "Turn off", { variant: "outline" }) : null;
  else if (x.pending) b = btn(`app-cancel:${x.id}`, "Cancel", { variant: "ghost" });
  else if (s.keyFor === x.id) b = null;
  else if (x.signedIn) b = btn(`app-signout:${x.id}`, "Sign out", { variant: "outline" });
  else b = btn(`app-signin:${x.id}`, "Sign in", { variant: "outline" });
  return row(x.label, {
    key: `app:${x.id}`,
    ...(logo.image ? { photo: logo.image, has_photo: true, logo: true } : { icon: logo.icon }),
    ...(x.tone === "" ? { line: x.status } : { note: x.status, note_tone: x.tone === "amber" ? ("amber" as const) : ("gray" as const) }),
    buttons: b ? [b] : [],
  });
}

export interface Clock {
  now(): number;
  every(f: () => void, ms: number): unknown;
  stop(t: unknown): void;
}

const realClock: Clock = {
  now: Date.now,
  every: (f, ms) => {
    const t = setInterval(f, ms);
    (t as { unref?: () => void }).unref?.();
    return t;
  },
  stop: (t) => clearInterval(t as ReturnType<typeof setInterval>),
};

/** The page's controls. Each change runs on the hub; its outcome is said at the top. */
export function connectionsTab(host: ConnectionsHost, clock: Partial<Clock> = {}): BlockTab {
  const c: Clock = { ...realClock, ...clock };
  const s: State = { removing: null, pasting: null, adding: null, signin: null, error: "", said: "", keyFor: null };
  const fail = (e: unknown): string => (e instanceof Error ? e.message : String(e));
  const cards = (): CenterCard[] => host.view()?.kinds.flatMap((k) => k.cards) ?? [];
  const failed = (e: unknown): void => {
    s.error = fail(e);
    host.changed();
  };
  let timer: unknown = null;
  let drawn = 0;
  let looking = false;
  let fetching = false;

  const stopTimer = (): void => {
    if (timer !== null) c.stop(timer);
    timer = null;
  };
  const closeSignIn = (): void => {
    s.signin = null;
    if (!s.adding) stopTimer();
  };
  const closeAdd = (): void => {
    const a = s.adding;
    s.adding = null;
    if (a && a.id && (a.kind === "gmail" || a.kind === "whatsapp") && a.state?.status !== "connected") void host.cancelAdd(a.id).catch(() => {});
    if (!s.signin) stopTimer();
  };

  /** Discord's code, taken again (only at its sign-in page, while the panel is open). */
  const loadPicture = (): void => {
    const si = s.signin;
    if (!si || fetching) return;
    fetching = true;
    const was = si;
    void host
      .picture(si.account)
      .then(
        (image) => {
          if (s.signin !== was) return;
          was.image = image;
          was.shownAt = c.now();
          was.error = "";
        },
        (e: unknown) => {
          if (s.signin === was) was.error = fail(e);
        },
      )
      .finally(() => {
        fetching = false;
        host.changed();
      });
  };

  /** One look: the added sign-in's state, the Discord's status (renewing its code, its captcha, done). */
  const tick = (): void => {
    // the page isn't on screen any more (another tab): it's closed, and nothing is asked
    const before = drawn;
    host.changed();
    if (drawn === before) {
      s.signin = null;
      closeAdd();
      stopTimer();
      return;
    }
    const a = s.adding;
    if (a && a.id && a.step === "wait") {
      const st = host.addState(a.id);
      a.state = st;
      if (st.status === "connected") {
        s.adding = null;
        s.said = `${st.login || "It"} is in Hub now. Add it to a Persons section from that section's + menu.${a.kind === "whatsapp" && host.aiWhatsappFree?.() ? " Hub's AI has no WhatsApp yet: Link for the AI, on its card, gives it this one too." : ""}`;
      } else if (st.status === "refused" || st.status === "gone") {
        s.adding = null;
        s.error = st.error || "It was given up.";
      }
      if (!s.adding && !s.signin) stopTimer();
      host.changed();
    }
    const si = s.signin;
    if (!si || looking) return;
    if (c.now() - si.startedAt > SIGN_IN_MS) {
      s.signin = null;
      s.error = "The sign-in took too long: press Sign in to start again.";
      if (!s.adding) stopTimer();
      host.changed();
      return;
    }
    looking = true;
    void host
      .discordSignIn(si.account)
      .then(
        (look) => {
          if (s.signin !== si) return;
          si.look = look;
          if (look.done) {
            s.signin = null;
            s.said = `Signed in as @${look.user?.username ?? "?"}.`;
            // its window goes away again on the MacBook
            void host.discordHide(si.account).catch(() => {});
            if (!s.adding) stopTimer();
            return;
          }
          if (look.refused || look.captcha) si.image = null;
          // the code expires: a new picture every 30 s, only while it's at its sign-in page
          else if (look.state === "login" && (!si.image || c.now() - si.shownAt >= PICTURE_EVERY_MS)) loadPicture();
          else if (look.state !== "login") si.image = null;
        },
        (e: unknown) => {
          if (s.signin === si) si.error = fail(e);
        },
      )
      .finally(() => {
        looking = false;
        host.changed();
      });
  };
  const startTimer = (): void => {
    if (timer === null) timer = c.every(tick, TICK_MS);
  };
  const openSignIn = (account: string, fresh: boolean): void => {
    const now = c.now();
    s.signin = { account, fresh, image: null, shownAt: 0, startedAt: now, look: null, asked: false, error: "" };
    startTimer();
    tick();
  };

  return {
    blocks: () => {
      drawn++;
      host.refresh();
      return connectionsBlocks(host, s);
    },
    pressed(key) {
      const i = key.indexOf(":");
      const [verb, id] = i < 0 ? [key, ""] : [key.slice(0, i), key.slice(i + 1)];
      s.error = "";
      s.said = "";
      if (verb === "cancel") [s.removing, s.pasting] = [null, null];
      else if (verb === "remove") {
        try {
          s.removing = { key: id, ...host.removal(id) };
          s.pasting = null;
        } catch (e) {
          s.error = fail(e);
        }
      } else if (verb === "confirm" && s.removing?.key === id) {
        const { expect } = s.removing;
        void host.remove(id, expect).then((r) => {
          if (r.ok) {
            s.removing = null;
            s.said = r.said;
          } else {
            // what it stands for changed meanwhile: asked again
            s.removing = { key: id, ...r.plan };
            s.error = "It changed since it was shown: confirm again.";
          }
          host.changed();
        }, failed);
      } else if (verb === "reconnect") {
        try {
          host.reconnect(id);
          s.said = "Connecting again…";
        } catch (e) {
          s.error = fail(e);
        }
      } else if (verb === "session") [s.pasting, s.removing] = [id, null];
      else if (verb === "import") {
        s.said = "Importing your TikTok sign-in from your browser…";
        void (host.importAgain?.(id) ?? Promise.reject(new Error("This Hub can't import a TikTok sign-in"))).then(() => {
          s.said = "TikTok connected again.";
          host.changed();
        }, failed);
      }
      else if (verb === "signin") {
        const card = cards().find((x) => x.key === id);
        if (card?.ids[0]) openSignIn(card.ids[0], false);
      } else if (verb === "signin-again") loadPicture();
      else if (verb === "signin-close") closeSignIn();
      else if (verb === "signin-show" && s.signin?.look?.captcha) {
        // only on the user's tap, on that account's own instance (the hub refuses anyone else's)
        const si = s.signin;
        si.asked = true;
        void host.discordShow(si.account).then(() => host.changed(), (e: unknown) => {
          si.asked = false;
          failed(e);
        });
      } else if (verb === "signin-remove" && s.signin?.fresh) {
        const account = s.signin.account;
        s.said = "Removing it from the MacBook…";
        void host.removeNewDiscord(account).then(() => {
          if (s.signin?.account === account) closeSignIn();
          s.said = "It's off the MacBook and off Hub.";
          host.changed();
        }, failed);
      } else if (verb === "add") {
        const kind = id as Kind;
        if (s.adding) closeAdd();
        s.pasting = null;
        s.removing = null;
        if (kind === "instagram") s.adding = { kind, step: "form", id: "", state: null };
        else if (kind === "tiktok") {
          // nothing to type: the browser's sign-in is imported and checked straight away
          const a: NonNullable<State["adding"]> = { kind, step: "working", id: "", state: null };
          s.adding = a;
          void (host.addTiktok?.() ?? Promise.reject(new Error("This Hub can't add TikTok"))).then((login) => {
            if (s.adding === a) s.adding = null;
            s.said = `${login || "TikTok"} is in Hub now. Add it to a Persons section from that section's + menu.`;
            host.changed();
          }, (e: unknown) => {
            if (s.adding === a) s.adding = null;
            failed(e);
          });
        }
        else if (kind === "discord") {
          // no name to give: the hub takes the next free one, and its sign-in follows
          const a: NonNullable<State["adding"]> = { kind, step: "working", id: "", state: null };
          s.adding = a;
          void host.addDiscord().then((account) => {
            if (s.adding === a) s.adding = null;
            openSignIn(account, true);
            host.changed();
          }, (e: unknown) => {
            if (s.adding === a) s.adding = null;
            failed(e);
          });
        }
        else if (kind === "gmail" || kind === "whatsapp") {
          const a: NonNullable<State["adding"]> = { kind, step: "wait", id: "", state: null };
          s.adding = a;
          void host.add(kind).then((runtime) => {
            a.id = runtime;
            if (s.adding !== a) void host.cancelAdd(runtime).catch(() => {});
            else startTimer();
            host.changed();
          }, (e: unknown) => {
            if (s.adding === a) s.adding = null;
            failed(e);
          });
        }
      } else if (verb === "add-cancel") closeAdd();
      else if (verb === "ailink") {
        try {
          host.aiWhatsappLink?.();
        } catch (e) {
          s.error = fail(e);
        }
      } else if (verb === "ailink-cancel") host.aiWhatsappCancel?.();
      else if (verb === "app-signin") {
        const x = host.apps?.().find((a) => a.id === id);
        if (x?.key) s.keyFor = id;
        else host.appAct?.("signin", id, "");
      } else if (verb === "app-signout") s.said = host.appAct?.("signout", id, "") ?? "";
      else if (verb === "app-cancel") host.appAct?.("cancel", id, "");
      else if (verb === "app-toggle") host.appAct?.("toggle", id, "");
      else if (verb === "app-key-cancel") s.keyFor = null;
      else if (verb === "app-get") {
        const x = host.apps?.().find((a) => a.id === id);
        if (x?.getKey) host.openUrl?.(x.getKey);
      } else if (verb === "app-open") {
        const url = host.pendingUrl?.(id);
        if (url) host.openUrl?.(url);
      } else if (verb === "app-copy") {
        const code = host.apps?.().find((a) => a.id === id)?.pending?.code;
        if (code) host.copyText?.(code);
      }
      host.changed();
    },
    toggled: () => {},
    edited: () => {},
    submitted(key, values) {
      if (key === "add-instagram") {
        const cookie = (values[0] ?? "").trim();
        if (!cookie) return "Paste sessionid=…; ds_user_id=…";
        const a = s.adding;
        if (!a || a.kind !== "instagram") return "";
        a.step = "working";
        s.error = "";
        s.said = "";
        void host.addInstagram(cookie).then((login) => {
          if (s.adding === a) s.adding = null;
          s.said = `${login || "Instagram"} is in Hub now. Add it to a Persons section from that section's + menu.`;
          host.changed();
        }, (e: unknown) => {
          if (s.adding === a) a.step = "form";
          failed(e);
        });
        host.changed();
        return "";
      }
      if (key.startsWith("app-key:")) {
        const id = key.slice("app-key:".length);
        const v = (values[0] ?? "").trim();
        if (!v) return "Paste its API key";
        s.error = "";
        s.said = host.appAct?.("save-key", id, v) ?? "";
        s.keyFor = null;
        host.changed();
        return "";
      }
      if (!key.startsWith("save:")) return "";
      const id = key.slice(5);
      const cookie = (values[0] ?? "").trim();
      if (!cookie) return "Paste sessionid=…; ds_user_id=…";
      s.pasting = null;
      void host.session(id, cookie).then(() => {
        s.said = "Instagram connected.";
        host.changed();
      }, failed);
      return "";
    },
  };
}
