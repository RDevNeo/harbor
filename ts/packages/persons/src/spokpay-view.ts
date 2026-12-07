// What the Persons UI (Slint tab, phone) needs about SpokPay besides the calls: labels, which SpokPay
// store a person is, and the SpokPay agent's proposal / reply-draft prompts and parsers. Pure; ported
// from Person Hub's src/lib/spokpay.ts.
import type { AppData, Message, Person, Store } from "./model/types.ts";
import { BRIEF_PARTS, CATEGORIES, LIMITS, STATUS_MOVES } from "./spokpay-core.ts";
import type { Brief, BriefPart, Category, OwnerStore, Proposal, ProposalFields, SpStore, SrEvent, SrStatus, StatusMove } from "./spokpay-core.ts";
import type { SpLinks } from "./spokpay.ts";

export { STATUS_MOVES };

// ---------- labels ----------

export const CATEGORY_LABEL: Record<Category, string> = { website: "Website", catalog: "Catalog", delivery: "Delivery", dashboard: "Dashboard", other: "Other" };
/** Headquarters' SITE_REQUEST_CATEGORY_FOR: one line each, for whoever picks. */
export const CATEGORY_HINT: Record<Category, string> = {
  website: "a change to the store’s website",
  catalog: "add, remove or update a catalog or its products",
  delivery: "a delivery that did not happen or went wrong",
  dashboard: "something in the dashboard SpokPay does for the store",
  other: "anything else",
};
export type Tone = "neutral" | "info" | "warning" | "muted";
/** Headquarters' STATUS (site-request-conversation/StatusMenu.tsx). */
export const STATUS: Record<SrStatus, { label: string; tone: Tone }> = {
  open: { label: "Open", tone: "neutral" },
  working: { label: "Working", tone: "info" },
  review: { label: "Waiting review", tone: "warning" },
  completed: { label: "Completed", tone: "muted" },
  closed: { label: "Closed", tone: "muted" },
};
export const MOVE: Record<StatusMove, { label: string; hint: string }> = {
  working: { label: "Start working", hint: "The store sees SpokPay started on it." },
  review: { label: "Ask the store to review", hint: "The store approves or refuses what was done." },
  completed: { label: "Complete", hint: "The change is live. It can’t be reopened." },
  closed: { label: "Close", hint: "Dropped without the change. It can’t be reopened." },
};
export const BACK_TO_WORKING = { label: "Back to working", hint: "Takes it out of the store’s review." };
export const moveWords = (from: SrStatus, to: StatusMove): { label: string; hint: string } => (from === "review" && to === "working" ? BACK_TO_WORKING : MOVE[to]);
/** Headquarters' brief labels: only a site change has a place on the site. */
const PART_LABEL: Record<BriefPart, string> = { change: "What to change", where: "Where", references: "References", deadline: "Deadline", outcome: "Outcome" };
const OTHER_PART_LABEL: Record<BriefPart, string> = { ...PART_LABEL, change: "What is asked", where: "Where or which order" };
export const partLabel = (category: Category, part: BriefPart): string => (category === "website" ? PART_LABEL : OTHER_PART_LABEL)[part];
export const BRIEF_LABEL = PART_LABEL;
/** Headquarters' EVENT_WORDS (SiteRequestPane.tsx), plus the openings. */
export const EVENT_WORDS: Record<SrEvent, (store: string) => string> = {
  sent: (store) => `${store} opened the request`,
  opened_by_spokpay: () => "SpokPay opened the request",
  edited: () => "SpokPay edited the request",
  started: () => "SpokPay set it to Working",
  review: () => "SpokPay asked the store to review",
  completed: () => "SpokPay completed the request",
  closed: () => "SpokPay closed the request",
  approved: (store) => `${store} approved it`,
  rejected: (store) => `${store} asked for changes`,
};
export const isFinished = (s: SrStatus): boolean => s === "completed" || s === "closed";

/** An error as the user should read it: SpokPay's code apart (`[CODE] message`), no "Error: " prefix. */
export function spError(e: unknown): { code: string; message: string } {
  const code = typeof e === "object" && e !== null && typeof (e as { code?: unknown }).code === "string" ? (e as { code: string }).code : "";
  const raw = (e instanceof Error ? e.message : String(e)).replace(/^Error: /, "");
  const m = /^\[([A-Z0-9_]+)\] ([\s\S]*)$/.exec(raw);
  return m ? { code: m[1] ?? "", message: m[2] ?? "" } : { code: /^[A-Z0-9_]+$/.test(code) ? code : "", message: raw };
}

// ---------- where site requests are offered ----------

/** The person panel offers SpokPay site requests for SpokPay people and store owners (PersonSpokpay.tsx wantsSpokpay). */
export function wantsSpokpay(p: Pick<Person, "id" | "listIds">, data: Pick<AppData, "stores">): boolean {
  return p.listIds.includes("spokpay") || data.stores.some((s) => s.ownerId === p.id);
}

/**
 * Site requests (the menu's Open Site Request, the chat's proposal cards) belong to the SpokPay section's chats only:
 * never in Stores, Neobux, Personal or All people (section "" / null), even for a store owner who is also a SpokPay person.
 */
export const siteRequestSection = (section: string | null | undefined): boolean => section === "spokpay";

/**
 * "Open Site Request" in a message's menu (Person Hub d210e5a, f9c095e): in a SpokPay section chat (siteRequestSection)
 * wherever the person panel has site requests (SpokPay people and store owners, or a chat that already has a
 * proposal), once SpokPay is connected, even when the key can't open them (the proposal card says so then).
 */
export function offersSiteRequests(o: { connected: boolean; section: string | null | undefined; person: Pick<Person, "id" | "listIds">; data: Pick<AppData, "stores">; proposals: number }): boolean {
  return o.connected && siteRequestSection(o.section) && (wantsSpokpay(o.person, o.data) || o.proposals > 0);
}

/** The images a proposal can carry: the message's first, then the conversation's newest (Person Hub's chatImages). */
export function chatImages(message: Pick<Message, "attachments" | "voice"> | undefined, recent: readonly Pick<Message, "attachments" | "voice">[] = []): { url: string; name: string; type: string; picked: boolean }[] {
  const out: { url: string; name: string; type: string; picked: boolean }[] = [];
  const isImage = (a: { name: string; type?: string }, voice?: boolean): boolean => !voice && ((a.type ?? "").toLowerCase().startsWith("image/") || /\.(png|jpe?g|gif|webp)$/i.test(a.name));
  const take = (m: Pick<Message, "attachments" | "voice">, own: boolean): void => {
    for (const a of m.attachments ?? []) if (a?.url && isImage(a, m.voice) && !out.some((x) => x.url === a.url)) out.push({ url: a.url, name: a.name || "image", type: a.type ?? "", picked: own && out.filter((x) => x.picked).length < 5 });
  };
  if (message) take(message, true);
  for (const m of [...recent].reverse()) take(m, false);
  return out.slice(0, 20);
}

/** At most this many images a proposal has picked (what open() sends). */
export const PICKED_MAX = 5;

/**
 * The proposal's images with those the agent named (`nums`: its [Image #N], N-th of the `attached` files) picked too,
 * after the ones already picked (the clicked message's), at most PICKED_MAX in all. Unknown numbers are ignored.
 */
export function pickAgentImages<T extends { url: string; picked: boolean }>(images: readonly T[], attached: readonly Pick<DraftImage, "url">[], nums: readonly number[] | undefined): T[] {
  const want = new Set((nums ?? []).map((n) => attached[n - 1]?.url).filter((u): u is string => !!u));
  let left = PICKED_MAX - images.filter((i) => i.picked).length;
  return images.map((i) => (!i.picked && want.has(i.url) && left-- > 0 ? { ...i, picked: true } : i));
}

/** At most this many chat images go to the drafting agent with its prompt. */
export const DRAFT_IMAGES_MAX = 8;
/** A bigger picture is left out (the model takes images up to 5 MB, base64: ~3.75 MB of file). */
export const DRAFT_IMAGE_BYTES = 3_700_000;

/** A chat image the drafting agent is given: the message it came from, and the file name it gets (one the model reads). */
export interface DraftImage {
  url: string;
  name: string;
  /** Its file name with an image extension (png, jpg, gif, webp: the only ones the agent sees as images). */
  file: string;
  messageId: string;
}

const AGENT_IMAGE = /\.(png|jpe?g|gif|webp)$/i;
const TYPE_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/gif": "gif", "image/webp": "webp" };

/** `name` as a file the agent reads as an image (safe characters, an image extension); null: a kind it can't read (heic, svg…). */
export function agentImageFile(name: string, type = ""): string | null {
  const base = (name.split(/[/\\]/).pop() ?? "").replace(/[^\w.-]+/g, "_").replace(/^[._]+/, "").slice(-80) || "image";
  if (AGENT_IMAGE.test(base)) return base;
  const ext = TYPE_EXT[type.toLowerCase().split(";")[0]!.trim()];
  if (!ext || /\.\w{2,5}$/.test(base)) return null;
  return `${base}.${ext}`;
}

/**
 * The images the site request's drafting agent sees: the clicked message's first, then those of the conversation it
 * is given, newest first; each once, voice messages and kinds it can't read left out, at most `max`.
 */
export function draftImages(message: Pick<Message, "id" | "attachments" | "voice">, recent: readonly Pick<Message, "id" | "attachments" | "voice">[], max = DRAFT_IMAGES_MAX): DraftImage[] {
  const out: DraftImage[] = [];
  const take = (m: Pick<Message, "id" | "attachments" | "voice">): void => {
    if (m.voice) return;
    for (const a of m.attachments ?? []) {
      if (out.length >= max) return;
      if (!a?.url || out.some((x) => x.url === a.url)) continue;
      const looks = (a.type ?? "").toLowerCase().startsWith("image/") || /\.(png|jpe?g|gif|webp|heic|bmp|svg)$/i.test(a.name ?? "");
      const file = looks ? agentImageFile(a.name || "image", a.type ?? "") : null;
      if (file) out.push({ url: a.url, name: a.name || "image", file, messageId: m.id });
    }
  };
  take(message);
  for (const m of [...recent].reverse()) if (m.id !== message.id) take(m);
  return out;
}

/** Each message's attached images as the prompt names them (`[Image #N]` is the Nth file sent with it: Hub tells the agent which). */
export function imageTags(attached: readonly Pick<DraftImage, "messageId" | "name">[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  attached.forEach((im, i) => out.set(im.messageId, [...(out.get(im.messageId) ?? []), `[Image #${i + 1}] ${im.name}`]));
  return out;
}

// ---------- which SpokPay store a person is ----------

const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;
export const isSlug = (s: string): boolean => SLUG.test(s);

/** The person's Discord usernames, the SpokPay section's identity first (SpokPay's CRM keeps owners' handles). */
export function discordUsernames(p: Person): string[] {
  const out = [
    ...(p.identities ?? []).filter((i) => i.kind === "discord" && i.section === "spokpay").map((i) => i.username ?? ""),
    p.discordUsername ?? "",
    ...(p.identities ?? []).filter((i) => i.kind === "discord" && i.section !== "spokpay").map((i) => i.username ?? ""),
  ]
    .map((u) => u.trim().replace(/^@/, "").toLowerCase())
    .filter((u) => /^[\w.]{2,40}$/.test(u));
  return [...new Set(out)].slice(0, 4);
}

/** Persons stores the person owns, then those they're in. */
export function personStores(p: Person, data: Pick<AppData, "stores">): Store[] {
  const owned = data.stores.filter((s) => s.ownerId === p.id);
  return [...owned, ...data.stores.filter((s) => p.storeIds.includes(s.id) && !owned.includes(s))];
}

export interface StoreChoice {
  slug: string;
  name: string;
  why: string;
}
export interface Resolved {
  /** The store to use (null: the user picks from `choices` or searches). */
  slug: string | null;
  name: string;
  source: "person" | "store" | "crm" | "name" | null;
  choices: StoreChoice[];
}

/**
 * Which SpokPay store a person is: a store remembered for them, else for their Persons store, else
 * the stores SpokPay's CRM ties to their Discord handle (one → that one; several → pick), else a
 * SpokPay store named exactly like their Persons store.
 */
export function resolveStore(p: Person, data: Pick<AppData, "stores">, links: Pick<SpLinks, "people" | "stores"> | null, crm: OwnerStore[] = [], byName: SpStore[] = []): Resolved {
  const choices: StoreChoice[] = [];
  const add = (slug: string, name: string, why: string): void => {
    if (isSlug(slug) && !choices.some((c) => c.slug === slug)) choices.push({ slug, name, why });
  };
  const mine = personStores(p, data);
  const person = links?.people?.[p.id];
  const fromStore = mine.map((s) => ({ s, slug: links?.stores?.[s.id] })).find((x) => x.slug);
  const live = crm.filter((s) => s.state !== "deleted");
  for (const s of live) add(s.slug, s.name, s.role === "owner" ? "owner (CRM)" : `${s.role.replace("_", "-")} (CRM)`);
  const named = mine.length ? byName.filter((s) => mine.some((m) => m.name.trim().toLowerCase() === s.name.trim().toLowerCase())) : [];
  for (const s of named) add(s.slug, s.name, "same name");
  const nameOf = (slug: string): string => choices.find((c) => c.slug === slug)?.name ?? slug;
  if (person && isSlug(person)) {
    add(person, nameOf(person), "remembered");
    return { slug: person, name: nameOf(person), source: "person", choices };
  }
  if (fromStore?.slug && isSlug(fromStore.slug)) {
    add(fromStore.slug, fromStore.s.name, `remembered for ${fromStore.s.name}`);
    return { slug: fromStore.slug, name: nameOf(fromStore.slug), source: "store", choices };
  }
  const owners = live.filter((s) => s.role === "owner");
  const one = live.length === 1 ? live[0] : owners.length === 1 ? owners[0] : undefined;
  if (one) return { slug: one.slug, name: one.name, source: "crm", choices };
  const onlyNamed = named[0];
  if (!live.length && named.length === 1 && onlyNamed) return { slug: onlyNamed.slug, name: onlyNamed.name, source: "name", choices };
  return { slug: null, name: "", source: null, choices };
}

/**
 * The store a drafted proposal goes to: the slug the agent picked when it is one of the known stores (the CRM's and the
 * remembered one), else the remembered/resolved `fallback`, and only without one the agent's own guess.
 */
export function pickStore(guess: string, known: { slug: string; name: string }[], fallback: { slug: string; name: string } | null): { slug: string; name: string } | null {
  return known.find((x) => x.slug === guess) ?? fallback ?? (isSlug(guess) ? { slug: guess, name: guess } : null);
}

/** The stores the agent is told about: the remembered/resolved one first, then the CRM's. */
export function knownStores(stores: { slug: string; name: string }[], fallback: { slug: string; name: string } | null): { slug: string; name: string }[] {
  return fallback && !stores.some((x) => x.slug === fallback.slug) ? [fallback, ...stores] : stores;
}

// ---------- what the SpokPay agent proposes (Headquarters' open-site-request skill) ----------

export interface Draft {
  fields: ProposalFields;
  why: string;
  store: string;
  /** The [Image #N] numbers the agent says show what is asked (absent: it didn't say). */
  images?: number[];
}
export const emptyBrief = (): Brief => ({ change: "", where: "", references: "", deadline: "", outcome: "" });

const clip = (s: unknown, n: number): string => (typeof s === "string" ? s.trim().slice(0, n) : "");
const jsonBlocks = (reply: string): string[] => {
  const blocks = [...reply.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1] ?? "").reverse();
  const bare = /\{[\s\S]*\}/.exec(reply)?.[0];
  return [...blocks, ...(bare ? [bare] : [])];
};

/** The proposal in an agent's reply: the last ```json block (or bare object) with a subject and details. */
export function parseDraft(reply: string): Draft | null {
  for (const text of jsonBlocks(reply)) {
    try {
      const j: unknown = JSON.parse(text);
      if (!j || typeof j !== "object") continue;
      const o = j as Record<string, unknown>;
      const subject = clip(o.subject, LIMITS.subject);
      const details = clip(o.details ?? o.summary, LIMITS.summary);
      if (!subject || !details) continue;
      const b = o.brief && typeof o.brief === "object" ? (o.brief as Record<string, unknown>) : {};
      const brief = emptyBrief();
      for (const k of BRIEF_PARTS) brief[k] = clip(b[k], LIMITS.briefPart);
      const category = (CATEGORIES as readonly unknown[]).includes(o.category) ? (o.category as Category) : "website";
      const images = Array.isArray(o.images) ? [...new Set(o.images.map((n) => (typeof n === "string" && /^\d+$/.test(n.trim()) ? Number(n) : n)).filter((n): n is number => Number.isInteger(n) && n >= 1))].slice(0, 20) : null;
      return { fields: { category, subject, details, brief }, why: clip(o.why, 200), store: clip(o.store, 100).toLowerCase(), ...(images ? { images } : {}) };
    } catch {
      // next
    }
  }
  return null;
}

/** When the agent can't be asked (or fails): the message itself, for the user to edit. */
export function localDraft(m: Pick<Message, "content">): ProposalFields {
  const text = (m.content ?? "").trim();
  const first =
    text
      .split("\n")
      .find((l) => l.trim())
      ?.trim() ?? "";
  return { category: "website", subject: first.slice(0, LIMITS.subject), details: text.slice(0, LIMITS.summary), brief: { ...emptyBrief(), change: text.slice(0, LIMITS.briefPart) } };
}

/** A Hub chat's items as the site request agent's answer: its turn still going (or not started), its text, or its error. */
export function turnReply(b: { items?: { kind: string; text?: string; markdown?: string }[]; running?: boolean; queued?: number }): { done: false } | { done: true; text: string } | { done: true; error: string } {
  if (b.running || (b.queued ?? 0) > 0) return { done: false };
  const items = b.items ?? [];
  const after = items.slice(items.findIndex((c) => c.kind === "user") + 1);
  const texts = after.filter((c) => c.kind === "text").map((c) => c.markdown ?? c.text ?? "").filter((t) => t.trim());
  if (texts.length) return { done: true, text: texts.join("\n\n") };
  // a turn that ended in an error (stopped, the agent couldn't start…) says so on the card instead of polling on
  const errors = after.filter((c) => c.kind === "error").map((c) => (c.text ?? "").trim()).filter(Boolean);
  if (errors.length) return { done: true, error: errors[errors.length - 1]! };
  return { done: false };
}

/**
 * The agent's draft arriving for a message whose card was already turned into its own text ("Use the message" while
 * it drafted): `replace` that proposal with the draft when it still waits as it was made; leave it when the user
 * edited it (`edited`), opened it (`opened`) or discarded it (`gone`).
 */
export function takeOver(p: Pick<Proposal, "state" | "agent" | "shown"> | undefined): "replace" | "edited" | "opened" | "gone" {
  if (!p || p.state.kind === "discarded") return "gone";
  if (p.state.kind === "opening" || p.state.kind === "opened") return "opened";
  return JSON.stringify(p.shown) === JSON.stringify(p.agent) ? "replace" : "edited";
}

interface Line {
  from: string;
  text: string;
  at: string;
}
const line = (m: Line): string => `[${m.at}] ${m.from}: ${m.text.replace(/\s+/g, " ").slice(0, 600)}`;

/**
 * What SpokPay's agent (a chat in the SpokPay project) is asked: Headquarters' open-site-request
 * skill, answered as one JSON block instead of `hq site-request propose`.
 */
export function draftPrompt(o: { person: string; handle: string; stores: { slug: string; name: string }[]; message: Line & { images: string[]; attached?: string[] }; recent: (Line & { attached?: string[] })[] }): string {
  const tags = (m: { attached?: string[] }): string => (m.attached?.length ? ` (${m.attached.join(", ")})` : "");
  const shown = new Set((o.message.attached ?? []).map((t) => t.replace(/^\[Image #\d+\] /, "")));
  const others = o.message.images.filter((n) => !shown.has(n));
  const any = !!o.message.attached?.length || o.recent.some((m) => m.attached?.length);
  return [
    'Propose a SpokPay site request for this store owner. Only propose it: Fagner reads your proposal in Hub\'s Persons tab, edits it and presses "Open site request", the only way one reaches SpokPay.',
    "Never open one yourself: no SpokPay admin API call, no `convex run`, no admin screen, no script. Never message the store owner.",
    "Read .claude/skills/site-requests/SKILL.md first (categories, the brief). The store reads the subject, details and brief: write them in Brazilian Portuguese (the dashboard-copy skill).",
    "",
    `Store owner: ${o.person}${o.handle ? ` (${o.handle})` : ""}, talking to SpokPay (Fagner) on Discord.`,
    `Their stores (SpokPay slugs): ${o.stores.length ? o.stores.map((s) => `${s.name} (${s.slug})`).join(", ") : 'not known; say which in "why"'}.`,
    "",
    "The message the request is about:",
    line(o.message) + tags(o.message) + (others.length ? `\n(${o.message.attached?.length ? "more " : ""}images in it, not attached: ${others.join(", ")})` : ""),
    "",
    "Recent conversation (oldest first):",
    ...o.recent.map((m) => line(m) + tags(m)),
    "",
    ...(any ? ["The pictures they sent are attached to this message, each named [Image #N] after the message it came from: look at them, they often show what is asked (a layout, an error, a product, a reference).", ""] : []),
    "Category, by what SpokPay has to do: website (a change to its website), catalog (a catalog or its products added, removed or updated), delivery (a delivery that did not happen or went wrong), dashboard (something in its dashboard SpokPay does for it), other.",
    'subject: what is asked, in a few words (≤120). details: the paragraph SpokPay\'s page shows first, what the store gets (≤600). brief: for website every part you know; otherwise "change" is what is asked and "where" a good place for an order number. Leave a part "" instead of inventing it. why: one line for Fagner, in English: where the ask came from and why it needs a request.',
    ...(any ? ['images: the [Image #N] numbers of the pictures that show what is asked (references, the layout, the error), sent with the request; leave out unrelated ones; [] if none.'] : []),
    "Answer with ONLY one ```json block shaped exactly:",
    `{"store":"<slug>","category":"website|catalog|delivery|dashboard|other","subject":"","details":"","brief":{"change":"","where":"","references":"","deadline":"","outcome":""},${any ? '"images":[1],' : ""}"why":""}`,
  ].join("\n");
}

/** A reply SpokPay's agent drafts on a request (Headquarters' `hq site-request reply`): only waits for Fagner's Send. */
export function replyPrompt(o: { ref: string; store: string; subject: string; status: string; brief: Brief; messages: Line[]; ask: string }): string {
  return [
    `Draft SpokPay's next reply on site request ${o.ref} (${o.store}: ${o.subject}, status ${o.status}). Only draft it: Fagner reads it in Hub's Persons tab and presses Send. Never send it yourself, never call SpokPay's API, never move the request.`,
    "Read .claude/skills/site-requests/SKILL.md if you need how requests work. Write in Brazilian Portuguese, as SpokPay writes to a store (the dashboard-copy skill), short and concrete.",
    "",
    "What the store asked for:",
    ...BRIEF_PARTS.filter((p) => o.brief[p]).map((p) => `- ${PART_LABEL[p]}: ${o.brief[p]}`),
    "",
    "The conversation (oldest first):",
    ...o.messages.map(line),
    "",
    o.ask ? `Fagner's note: ${o.ask}` : "",
    'Answer with ONLY one ```json block: {"text":"<the reply>","why":"<one line for Fagner, in English>"}',
  ]
    .filter((x) => x !== "")
    .join("\n");
}

export function parseReplyDraft(reply: string): { text: string; why: string } | null {
  for (const text of jsonBlocks(reply)) {
    try {
      const j = JSON.parse(text) as Record<string, unknown> | null;
      const t = clip(j?.text, 4000);
      if (t) return { text: t, why: clip(j?.why, 200) };
    } catch {
      // next
    }
  }
  return null;
}

/** This PC's SpokPay checkout: preferred when several projects are SpokPay checkouts. */
export const SPOKPAY_CHECKOUT = "/home/igor/Documents/harbor-projects/spokpay";

/**
 * The project to draft in: one whose folder is a SpokPay checkout (".../spokpay"; not spokpay-crm or
 * spokpay-agents), this PC's own checkout first, then one on this PC, then any.
 */
export function pickSpokpayProject<P extends { id: string; name: string; path?: string | undefined; here?: boolean | undefined }>(projects: readonly P[]): P | null {
  const folder = (p: P): string => (p.path ?? "").replace(/\/+$/, "");
  const isCheckout = (p: P): boolean => /(^|\/)spokpay$/i.test(folder(p)) || (!p.path && p.name.trim().toLowerCase() === "spokpay");
  const all = projects.filter(isCheckout);
  return all.find((p) => folder(p) === SPOKPAY_CHECKOUT) ?? all.find((p) => p.here !== false && !!p.path) ?? all[0] ?? null;
}
