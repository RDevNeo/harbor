// A mock of SpokPay's store chats: SpokPay's admin API for store chats (the contract in spokpay-core.ts), in memory, as a
// `fetch` for createSpokpay. For the tests, and for trying Hub without touching SpokPay: HUB_SPOKPAY_MOCK=1 (the Persons
// engine) gives each SpokPay person's store a SpokPay chat and has a store write now and then, so what
// arrives, the unread marks, the notifications and the replies as SpokPay can all be seen. Nothing leaves the PC.
//
// `legacy`: answers as SpokPay did before the full list and the read mark (only /waiting; /read refused as a bad path).
import { randomBytes } from "node:crypto";
import type { ChatSide } from "./spokpay-core.ts";

export interface MockStore {
  slug: string;
  name: string;
}
export interface MockMessage {
  messageId: string;
  side: ChatSide;
  name: string;
  adminName?: string;
  text: string;
  /** Files the store sent (SpokPay's storage links). */
  attachments?: { url: string; name: string; contentType: string }[];
  createdAt: number;
}
export interface MockChat {
  chatId: string;
  store: MockStore;
  messages: MockMessage[];
  /** SpokPay's read mark (the key owner's cursor). */
  readAt: number;
}

export interface StoreChatMockOptions {
  /** The stores there are, asked on every list (new ones get a chat with a few messages). */
  stores?: () => MockStore[];
  legacy?: boolean;
  now?: () => number;
  /** New chats start with a short conversation (else empty until someone writes). */
  seed?: boolean;
}

export interface StoreChatMock {
  base: string;
  key: string;
  fetch: (url: URL, init: { method: string; headers: Record<string, string>; body?: string | FormData }) => Promise<Response>;
  /** The store writes to SpokPay (what a store owner does on spokpay.com/store/…/spokpay). */
  storeWrites(slug: string, text: string, at?: number, attachments?: MockMessage["attachments"]): MockMessage | null;
  chat(slug: string): MockChat | undefined;
  chats(): MockChat[];
  /** Every call, "GET /admin/store-chats" style (no query). */
  calls: string[];
  /** A store writes every `everyMs` (± a third), a line of LINES; returns the stop. */
  startWriter(everyMs?: number): () => void;
}

export const MOCK_BASE = "https://spokpay.mock.invalid/assistant/v1";
export const MOCK_KEY = `spk_admin_${"0".repeat(56)}5ec0a7d1`;

const SEED: [ChatSide, string][] = [
  ["store", "Oi! Preciso de ajuda com o pagamento via Pix, alguns clientes dizem que o QR code expira rápido."],
  ["spokpay", "Oi! O QR code vale 30 minutos. Pode me mandar o número de um pedido que deu problema?"],
  ["store", "Mando sim, só um minuto."],
];
export const LINES = [
  "Oi, tudo bem? O saque de ontem ainda não caiu na minha conta.",
  "Consegui resolver, obrigado!",
  "Um cliente pagou mas o pedido continua como pendente.",
  "Dá pra mudar o domínio da minha loja?",
  "Vocês conseguem ver por que minha loja ficou fora do ar agora há pouco?",
  "Quero ativar o cupom de desconto na página inicial, como faço?",
  "Pedido #4821: o cliente diz que não recebeu o produto.",
];

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const refuse = (status: number, code: string, message: string): Response => json(status, { error: { code, message } });
const newId = (): string => randomBytes(12).toString("hex");

export function createStoreChatMock(o: StoreChatMockOptions = {}): StoreChatMock {
  const now = o.now ?? Date.now;
  const bySlug = new Map<string, MockChat>();
  const byId = new Map<string, MockChat>();
  const calls: string[] = [];

  const add = (chat: MockChat, side: ChatSide, text: string, at: number): MockMessage => {
    const m: MockMessage = { messageId: newId(), side, name: side === "spokpay" ? "SpokPay" : chat.store.name, ...(side === "spokpay" ? { adminName: "Hub" } : {}), text, createdAt: at };
    chat.messages.push(m);
    return m;
  };
  const open = (s: MockStore): MockChat => {
    const had = bySlug.get(s.slug);
    if (had) return had;
    const chat: MockChat = { chatId: newId(), store: s, messages: [], readAt: 0 };
    if (o.seed !== false) {
      const t = now() - 3 * 3600_000;
      SEED.forEach(([side, text], i) => add(chat, side, text, t + i * 60_000));
      chat.readAt = t + SEED.length * 60_000;
    }
    bySlug.set(s.slug, chat);
    byId.set(chat.chatId, chat);
    return chat;
  };
  const sync = (): void => {
    for (const s of o.stores?.() ?? []) open(s);
  };
  const last = (c: MockChat): MockMessage | undefined => c.messages[c.messages.length - 1];
  const header = (c: MockChat) => ({ chatId: c.chatId, store: { name: c.store.name, slug: c.store.slug }, waitingOn: last(c)?.side === "store" ? "spokpay" : last(c) ? "store" : null, lastMessageAt: last(c)?.createdAt ?? 0 });
  const row = (c: MockChat) => {
    const l = last(c);
    return {
      chatId: c.chatId,
      storeName: c.store.name,
      storeSlug: c.store.slug,
      storeIconUrl: null,
      lastMessagePreview: (l?.text ?? "").slice(0, 140),
      lastMessageSide: l?.side ?? "store",
      lastMessageAt: l?.createdAt ?? 0,
      waitingOn: l?.side === "store" ? "spokpay" : "store",
      unread: !!l && l.side === "store" && l.createdAt > c.readAt,
    };
  };
  const shaped = (m: MockMessage) => ({ messageId: m.messageId, author: m.side === "spokpay" ? { kind: "spokpay", name: m.name, adminName: m.adminName ?? m.name } : { kind: "store", name: m.name }, text: m.text, attachments: m.attachments ?? [], createdAt: m.createdAt });
  const sorted = (): MockChat[] => [...bySlug.values()].filter((c) => c.messages.length).sort((a, b) => (last(b)?.createdAt ?? 0) - (last(a)?.createdAt ?? 0));
  const idems = new Map<string, string>();

  async function route(url: URL, init: { method: string; headers: Record<string, string>; body?: string | FormData }): Promise<Response> {
    const path = url.pathname.replace(/^\/assistant\/v1/, "");
    calls.push(`${init.method} ${path}`);
    if (init.headers.Authorization !== `Bearer ${MOCK_KEY}`) return refuse(401, "UNAUTHENTICATED", "Invalid admin key.");
    sync();
    const seg = path.split("/").filter(Boolean); // admin, …
    if (seg[0] !== "admin") return new Response("No matching routes found", { status: 404 });
    if (init.method === "GET" && path === "/admin/store-chats") {
      if (o.legacy) return new Response("No matching routes found", { status: 404 });
      const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit")) || 100));
      return json(200, { storeChats: sorted().slice(0, limit).map(row) });
    }
    if (init.method === "GET" && path === "/admin/store-chats/waiting") {
      return json(200, { storeChats: sorted().filter((c) => last(c)?.side === "store").map((c) => ({ chatId: c.chatId, storeName: c.store.name, storeSlug: c.store.slug, lastMessagePreview: row(c).lastMessagePreview, lastMessageAt: row(c).lastMessageAt, unread: row(c).unread })) });
    }
    if (init.method === "GET" && seg[1] === "stores" && seg[3] === "chat" && seg.length === 4) {
      const c = bySlug.get(decodeURIComponent(seg[2]!));
      if (!c) return refuse(404, "STORE_NOT_FOUND", "Store not found.");
      if (!c.messages.length) return refuse(404, "SPOKPAY_THREAD_NOT_FOUND", "This store has no chat yet.");
      const h = header(c);
      return json(200, { chatId: h.chatId, waitingOn: h.waitingOn, lastMessageAt: h.lastMessageAt });
    }
    if (seg[1] === "store-chats" && seg.length === 4) {
      const c = byId.get(decodeURIComponent(seg[2]!));
      const tail = seg[3];
      if (init.method === "POST" && tail !== "messages" && o.legacy) return refuse(400, "INVALID_INPUT", "The path must be /assistant/v1/admin/store-chats/<chatId>/messages.");
      if (!c) return refuse(404, "SPOKPAY_THREAD_NOT_FOUND", "Chat not found.");
      if (init.method === "GET" && tail === "messages") {
        const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit")) || 50));
        const before = url.searchParams.get("before");
        const end = before ? c.messages.findIndex((m) => m.messageId === before) : c.messages.length;
        const upTo = end < 0 ? c.messages.length : end;
        const page = c.messages.slice(Math.max(0, upTo - limit), upTo);
        return json(200, { chat: header(c), messages: page.map(shaped), hasMore: upTo - page.length > 0 });
      }
      if (init.method === "POST" && tail === "messages") {
        let text = "";
        try {
          text = String((JSON.parse(String(init.body ?? "{}")) as { text?: unknown }).text ?? "").trim();
        } catch {
          return refuse(400, "INVALID_INPUT", "The body must be JSON.");
        }
        if (!text) return refuse(400, "INVALID_INPUT", "text is required.");
        const idem = init.headers["Idempotency-Key"];
        const again = idem ? idems.get(idem) : undefined;
        const m = (again && c.messages.find((x) => x.messageId === again)) || add(c, "spokpay", text, now());
        if (idem) idems.set(idem, m.messageId);
        c.readAt = Math.max(c.readAt, m.createdAt);
        return json(200, { chat: header(c), message: shaped(m) });
      }
      if (init.method === "POST" && tail === "read") {
        c.readAt = now();
        return json(200, { chat: header(c) });
      }
    }
    return refuse(404, "NOT_FOUND", "Not in the mock.");
  }

  return {
    base: MOCK_BASE,
    key: MOCK_KEY,
    calls,
    fetch: (url, init) => route(url, init),
    storeWrites(slug, text, at = now(), attachments) {
      sync();
      const c = bySlug.get(slug);
      if (!c) return null;
      const m = add(c, "store", text, at);
      if (attachments?.length) m.attachments = attachments;
      return m;
    },
    chat: (slug) => bySlug.get(slug),
    chats: () => [...bySlug.values()],
    startWriter(everyMs = 60_000) {
      let t: ReturnType<typeof setTimeout> | undefined;
      let n = 0;
      const tick = (): void => {
        t = setTimeout(() => {
          sync();
          const all = [...bySlug.values()];
          const c = all[Math.floor(Math.random() * all.length)];
          if (c) add(c, "store", LINES[n++ % LINES.length]!, now());
          tick();
        }, everyMs * (0.67 + Math.random() * 0.66));
        (t as { unref?: () => void }).unref?.();
      };
      tick();
      return () => clearTimeout(t);
    },
  };
}
