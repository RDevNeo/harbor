// Settings › Connections (the hub's connections.ts): one simple card per login, by kind: the brand's logo, the login as
// the provider says it, why not and what to do only when it isn't ready, and Remove. The same login signed in to twice
// is one card, and Remove takes off every one of them (Hub's list only: nothing is signed out). Which place uses which
// account is chosen in that place's own menu (Persons' sections, stores, Collector), not here; Hub's AI may use them all.
import type { BlockImage } from "./settings-blocks.ts";
import { btn, copy, gap, list, picture, row, status, badge, title, type Block, type BlockRow, type BlockTab } from "./settings-blocks.ts";

export type Kind = "discord" | "gmail" | "whatsapp" | "instagram";

/** A card as @harbor/connections' center.ts gives it (only what the page reads). */
export interface CenterCard {
  key: string;
  kind: Kind;
  login: string;
  ids: string[];
  ready: boolean;
  status: string;
  action: "" | "signin" | "reconnect" | "session";
}

export interface CenterView {
  kinds: { kind: Kind; title: string; cards: CenterCard[] }[];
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
  /** Discord's sign-in page, as a picture to scan (your own account at its sign-in page only). */
  picture(key: string): Promise<BlockImage>;
  /** Gmail or WhatsApp connected again. */
  reconnect(key: string): void;
  /** Instagram's session, pasted from a browser. */
  session(key: string, cookie: string): Promise<void>;
  changed(): void;
}

/** How a kind is added, said only while there's none of it. */
export const ADD: Record<Kind, string> = {
  discord: "None yet. Discord accounts are set up on the MacBook's Discord Host.",
  gmail: "None yet. Add one from a Persons section's + menu.",
  whatsapp: "None yet. Add one from a Persons section's + menu.",
  instagram: "None yet. Add one from a Persons section's + menu.",
};

const ACTION: Record<Exclude<CenterCard["action"], "">, string> = { signin: "Sign in", reconnect: "Reconnect", session: "Paste session…" };

/** The sign-in picture is taken off the page after this long. */
export const PICTURE_MS = 90_000;

export interface State {
  removing: { key: string; expect: string; text: string } | null;
  pasting: string | null;
  picture: { key: string; image: BlockImage | null; at: number } | null;
  error: string;
  said: string;
}

function cardRow(c: CenterCard, s: State): BlockRow {
  const removing = s.removing?.key === c.key;
  const pasting = s.pasting === c.key;
  const act = c.ready || !c.action || removing || pasting || s.picture?.key === c.key ? [] : [btn(`${c.action}:${c.key}`, ACTION[c.action], { variant: "outline" })];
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

export function connectionsBlocks(host: ConnectionsHost, s: State): Block[] {
  const v = host.view();
  const out: Block[] = [copy("Your accounts in Hub. Hub's AI can use every one of them.", 14)];
  if (s.error) out.push(status(badge("Not done", "red"), s.error, { before: 12 }));
  else if (s.said) out.push(status(badge("Done", "green"), s.said, { before: 12 }));
  if (!v) {
    out.push(copy("Persons hasn't started yet: the accounts show once it has.", 13, { before: 12 }));
    return out;
  }
  for (const k of v.kinds) {
    out.push(title(k.title));
    if (!k.cards.length) out.push(copy(ADD[k.kind], 13));
    k.cards.forEach((c, i) => {
      if (i > 0) out.push(gap(8));
      out.push(list([cardRow(c, s)], ""));
      if (s.pasting === c.key) out.push(copy("In a browser signed in to that Instagram: DevTools (F12) › Application › Cookies › instagram.com; copy sessionid and ds_user_id. It stays on this PC.", 12, { before: 8 }));
      const p = s.picture?.key === c.key ? s.picture : null;
      if (p) {
        out.push(gap(8));
        out.push(
          p.image
            ? picture("In Discord on your phone: You › Scan QR code, then confirm there. Anything else Discord asks is done in its window on the MacBook.", p.image, 360, [btn(`signin:${c.key}`, "Refresh", { variant: "outline" }), btn("hide", "Done", { variant: "ghost" })])
            : copy("Getting the picture…", 13),
        );
      }
    });
  }
  return out;
}

/** The page's controls. Each change runs on the hub; its outcome is said at the top. */
export function connectionsTab(host: ConnectionsHost, now: () => number = Date.now): BlockTab {
  const s: State = { removing: null, pasting: null, picture: null, error: "", said: "" };
  const fail = (e: unknown): string => (e instanceof Error ? e.message : String(e));
  const cards = (): CenterCard[] => host.view()?.kinds.flatMap((k) => k.cards) ?? [];
  const failed = (e: unknown): void => {
    s.error = fail(e);
    host.changed();
  };
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  return {
    blocks: () => {
      host.refresh();
      // the picture goes once that Discord is signed in (or isn't at its sign-in page), and after a while anyway
      const p = s.picture;
      if (p && (now() - p.at > PICTURE_MS || !cards().some((c) => c.key === p.key && c.action === "signin"))) s.picture = null;
      return connectionsBlocks(host, s);
    },
    pressed(key) {
      const i = key.indexOf(":");
      const [verb, id] = i < 0 ? [key, ""] : [key.slice(0, i), key.slice(i + 1)];
      s.error = "";
      s.said = "";
      if (verb === "cancel") [s.removing, s.pasting] = [null, null];
      else if (verb === "hide") s.picture = null;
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
      else if (verb === "signin") {
        const at = now();
        s.picture = { key: id, image: null, at };
        void host.picture(id).then((image) => {
          if (s.picture?.key !== id || s.picture.at !== at) return;
          s.picture = { key: id, image, at: now() };
          clearTimeout(hideTimer);
          hideTimer = setTimeout(() => host.changed(), PICTURE_MS + 500);
          host.changed();
        }, (e: unknown) => {
          if (s.picture?.key === id) s.picture = null;
          failed(e);
        });
      }
      host.changed();
    },
    toggled: () => {},
    edited: () => {},
    submitted(key, values) {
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
