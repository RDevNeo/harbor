// Settings › Connections (the hub's connections.ts): Hub's accounts by kind, how each is and where it's used; Rename,
// Use in… and Remove from Hub, each said in full before it's done. AI access is shown as it is: off. Nothing here signs
// in or out.
import { ICONS } from "../icons.ts";

/** A place, as the hub's registry names it. */
export interface Place {
  type: string;
  id: string;
}

/** An account as @harbor/connections' center.ts gives it (only what the page reads). */
export interface CenterAccount {
  id: string;
  kind: "discord" | "gmail" | "whatsapp" | "instagram";
  name: string;
  label: string | null;
  identity: string | null;
  username: string | null;
  owner: string;
  mine: boolean;
  ready: boolean;
  status: string;
  where: string;
  uses: { place: Place; name: string; group: string; default: boolean }[];
  can: { place: Place; name: string; group: string; why: string | null }[];
}

export interface CenterView {
  kinds: { kind: CenterAccount["kind"]; title: string; accounts: CenterAccount[] }[];
  removed: CenterAccount[];
  ai: { on: false; why: string };
}
import { badge, btn, copy, list, row, rows, status, title, type Block, type BlockRow, type BlockTab } from "./settings-blocks.ts";

/** What the page asks of the running hub. Changes are done there, then the page is drawn again (`changed`). */
export interface ConnectionsHost {
  /** Null: Persons hasn't started yet. */
  view(): CenterView | null;
  /** Asks how each account is now; the page redraws when that changed something. */
  refresh(): void;
  rename(id: string, label: string): Promise<void>;
  setUses(id: string, wanted: Record<string, boolean>): Promise<string[]>;
  setDefault(id: string, place: Place): Promise<void>;
  removal(id: string): { expect: string; text: string };
  remove(id: string, expect: string): Promise<{ ok: true } | { ok: false; plan: { expect: string; text: string } }>;
  restore(id: string): Promise<void>;
  /** The agents' own sign-ins (Settings › Integrations), as that page says them. */
  agents(): { gmail: string[]; whatsapp: string };
  /** Opens another Settings page. */
  open(tab: "integrations"): void;
  changed(): void;
}

const INTRO = "Hub's accounts and where each one is used. Choosing an account for a place never lets AI use it.";

/** How each kind is added: never by Hub signing in to anything from here. */
export const ADD: Record<CenterAccount["kind"], string> = {
  discord: "New Discord accounts are set up on the MacBook's Discord Host, not here: ask the lead to add one.",
  gmail: "To add a Gmail, use Add Gmail in the + menu of the Persons section that will use it. It signs in on its own, so a second address is a second account.",
  whatsapp: "To add a WhatsApp, use Add WhatsApp in the + menu of the Persons section that will use it. It links as one more device of that phone.",
  instagram: "To add an Instagram, use Add Instagram in the + menu of the Persons section that will use it.",
};

const pk = (p: Place): string => `${p.type}:${p.id}`;

interface State {
  renaming: string | null;
  using: string | null;
  removing: { id: string; expect: string; text: string } | null;
  error: string;
  said: string;
}

function usedIn(a: CenterAccount): string {
  if (!a.uses.length) return "Not used anywhere";
  return `Used in ${a.uses.map((u) => (u.default ? `${u.name} (default)` : u.name)).join(", ")}`;
}

function accountRow(a: CenterAccount, s: State): BlockRow {
  const renaming = s.renaming === a.id;
  const removing = s.removing?.id === a.id;
  const using = s.using === a.id;
  const busy = renaming || removing;
  const who = [a.owner, a.identity && a.username && a.username !== a.identity ? `${a.username} (${a.identity})` : a.identity].filter(Boolean).join(" · ");
  return row(a.name, {
    key: a.id,
    desc: `${who}  ·  ${a.where}`,
    line: usedIn(a),
    badges: [badge(a.ready ? "Ready" : a.status, a.ready ? "green" : "amber")],
    side: a.mine ? [] : [badge(a.owner, "gray")],
    buttons: busy
      ? []
      : [
          btn(`rename:${a.id}`, "Rename", { variant: "ghost", tip: "Hub's own name for it: who it is stays as the provider says" }),
          btn(`${using ? "close" : "use"}:${a.id}`, using ? "Done" : "Use in…", { variant: using ? "primary" : "outline" }),
          btn(`remove:${a.id}`, "Remove…", { variant: "destructive", tip: "Off Hub's list: it isn't signed out" }),
        ],
    edit: renaming
      ? [{ kind: "replace", label: "", fields: [{ key: `label:${a.id}`, hint: "Name in Hub (empty: what the provider calls it)", text: a.label ?? "", mono: false, password: false, min: 0, width: 0, row: 0 }], buttons: [btn(`save:${a.id}`, "Save", { variant: "primary" }), btn("cancel", "Cancel", { variant: "ghost" })], toggles: [], text: "" }]
      : removing
        ? [
            { kind: "warn", label: "", fields: [], buttons: [], toggles: [], text: `Remove ${a.name} from Hub? ${s.removing?.text ?? ""}` },
            { kind: "buttons", label: "", fields: [], buttons: [btn(`confirm:${a.id}`, "Remove from Hub", { variant: "destructive" }), btn("cancel", "Cancel", { variant: "ghost" })], toggles: [], text: "" },
          ]
        : [],
  });
}

/** Use in…: every place of its kind, each a switch; one it can't be used in says why. A used one with others there can be the default. */
function usesBlock(a: CenterAccount, v: CenterView): Block {
  const others = (p: Place): boolean => v.kinds.some((k) => k.kind === a.kind && k.accounts.some((x) => x.id !== a.id && x.uses.some((u) => pk(u.place) === pk(p))));
  const out: BlockRow[] = [];
  for (const u of a.uses)
    out.push(
      row(`${u.group === "Persons" ? "" : `${u.group} · `}${u.name}`, {
        key: `use:${a.id}:${pk(u.place)}`,
        desc: u.default ? "Its default here" : others(u.place) ? "Another account is this place's default" : "",
        control: "toggle",
        on: true,
        buttons: !u.default && others(u.place) ? [btn(`default:${a.id}:${pk(u.place)}`, "Make default", { variant: "ghost" })] : [],
      }),
    );
  for (const c of a.can) out.push(row(`${c.group === "Persons" ? "" : `${c.group} · `}${c.name}`, { key: `use:${a.id}:${pk(c.place)}`, desc: c.why ?? (c.group === "Projects" || c.group === "Coach" ? "AI access stays off" : ""), control: "toggle", on: false }));
  return rows(out, { title: `Where ${a.name} is used`, desc: "Taking it off a place changes nothing else: it stays signed in, with its chats, everywhere else it's used." });
}

export function connectionsBlocks(host: ConnectionsHost, s: State): Block[] {
  const v = host.view();
  const out: Block[] = [copy(INTRO, 14)];
  if (s.error) out.push(status(badge("Not done", "red"), s.error, { before: 12 }));
  else if (s.said) out.push(status(badge("Done", "green"), s.said, { before: 12 }));
  if (!v) {
    out.push(copy("Persons hasn't started yet, so the accounts aren't known: this page fills in once it has.", 13, { before: 12 }));
    return out;
  }
  for (const k of v.kinds) {
    out.push(title(k.title));
    out.push(list(k.accounts.map((a) => accountRow(a, s)), `No ${k.title} account yet.`));
    const open = k.accounts.find((a) => a.id === s.using);
    if (open) out.push(usesBlock(open, v));
    out.push(copy(ADD[k.kind], 12, { before: 8 }));
  }
  if (v.removed.length) {
    out.push(title("Removed from Hub"));
    out.push(list(v.removed.map((a) => row(a.name, { key: a.id, desc: `${a.owner} · not used anywhere, still signed in where it was`, buttons: [btn(`restore:${a.id}`, "Put back", { variant: "outline" })] })), ""));
  }
  // Projects and the Coach: the accounts chosen for each, and that their chats get none of them yet
  const chats = new Map<string, { name: string; group: string; accounts: string[] }>();
  for (const k of v.kinds)
    for (const a of k.accounts)
      for (const u of a.uses)
        if (u.group === "Projects" || u.group === "Coach") {
          const e = chats.get(pk(u.place)) ?? { name: u.name, group: u.group, accounts: [] };
          e.accounts.push(`${k.title} · ${a.name}${u.default ? " (default)" : ""}`);
          chats.set(pk(u.place), e);
        }
  out.push(title("Projects and Coach"));
  out.push(
    list(
      [...chats.values()].map((e) => row(e.group === "Coach" ? "Coach" : e.name, { icon: e.group === "Coach" ? ICONS.MESSAGE : ICONS.FOLDER, desc: e.accounts.join(", "), line: "AI access: Off. Its chats get none of these accounts' tools yet.", badges: [badge("AI off", "gray")] })),
      "None chosen yet: use an account's Use in… to choose one for a project or the Coach. Its chats won't get the account's tools yet.",
    ),
  );
  out.push(title("AI access"));
  const ag = host.agents();
  out.push(
    rows([
      row("Accounts chosen here", { icon: ICONS.CIRCLE_SLASH, desc: v.ai.why, badges: [badge("Off", "gray")] }),
      row("Agents' Gmail", { icon: ICONS.MAIL, desc: ag.gmail.length ? `As before: ${ag.gmail.join(", ")}` : "Not signed in", buttons: [btn("integrations", "Integrations", { variant: "ghost" })] }),
      row("Agents' WhatsApp", { icon: ICONS.MESSAGE, desc: ag.whatsapp ? `As before: ${ag.whatsapp}` : "Not signed in", buttons: [btn("integrations", "Integrations", { variant: "ghost" })] }),
    ]),
  );
  return out;
}

/** The page's controls. Each change runs on the hub; its outcome is said at the top. */
export function connectionsTab(host: ConnectionsHost): BlockTab {
  const s: State = { renaming: null, using: null, removing: null, error: "", said: "" };
  const fail = (e: unknown): string => (e instanceof Error ? e.message : String(e));
  const run = (p: Promise<unknown>, said: string): void => {
    void p.then(
      (r) => {
        const refused = Array.isArray(r) ? (r as string[]) : [];
        s.error = refused.join(" · ");
        s.said = refused.length ? "" : said;
        host.changed();
      },
      (e: unknown) => {
        s.error = fail(e);
        s.said = "";
        host.changed();
      },
    );
  };
  const named = (id: string): string => host.view()?.kinds.flatMap((k) => k.accounts).find((a) => a.id === id)?.name ?? "The account";
  return {
    blocks: () => {
      host.refresh();
      return connectionsBlocks(host, s);
    },
    pressed(key) {
      const [verb = "", id = "", ...rest] = key.split(":");
      const place = rest.join(":");
      s.error = "";
      s.said = "";
      if (verb === "rename") [s.renaming, s.removing] = [id, null];
      else if (verb === "cancel") [s.renaming, s.removing] = [null, null];
      else if (verb === "use") s.using = id;
      else if (verb === "close") s.using = null;
      else if (verb === "integrations") host.open("integrations");
      else if (verb === "remove") {
        try {
          const plan = host.removal(id);
          s.removing = { id, ...plan };
          s.renaming = null;
        } catch (e) {
          s.error = fail(e);
        }
      } else if (verb === "confirm" && s.removing?.id === id) {
        const { expect, text } = s.removing;
        const name = named(id);
        void host.remove(id, expect).then(
          (r) => {
            if (r.ok) {
              s.removing = null;
              s.said = `${name} is off Hub's list. ${text.slice(text.indexOf(".") + 1).trim()}`;
            } else {
              // what it's used in changed: shown again, to confirm again
              s.removing = { id, ...r.plan };
              s.error = "Where it's used changed since it was shown: look again, then confirm.";
            }
            host.changed();
          },
          (e: unknown) => {
            s.error = fail(e);
            host.changed();
          },
        );
      } else if (verb === "default") {
        const [type = "", ...pid] = place.split(":");
        run(host.setDefault(id, { type, id: pid.join(":") } as Place), "Default changed. Chats already on another account stay on it.");
      } else if (verb === "restore") run(host.restore(id), "It's on Hub's list again, used nowhere yet.");
    },
    toggled(key, on) {
      const [verb = "", id = "", ...rest] = key.split(":");
      if (verb !== "use") return;
      s.error = "";
      s.said = "";
      run(host.setUses(id, { [rest.join(":")]: on }), on ? "Used there from now on. AI gets nothing from it." : "Not used there any more. It stays signed in, with its chats.");
    },
    edited: () => {},
    submitted(key, values) {
      if (!key.startsWith("save:")) return "";
      const id = key.slice(5);
      s.renaming = null;
      run(host.rename(id, values[0] ?? ""), "Renamed in Hub.");
      return "";
    },
  };
}
