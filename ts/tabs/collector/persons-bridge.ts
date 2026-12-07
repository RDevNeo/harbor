// Collector ↔ Persons, in-process: who's already there (so a run never collects them again), the channels a creator can
// be written on (the connections of the Persons place picked: Gmail, WhatsApp, Discord, Instagram), the CRM's guards (no
// double sends, "already emailed"), and Send: the creator becomes (or joins) a person in the place picked (the place
// the message pitches for: SpokPay, Neobux or a store), with their picture, profiles, links and the address it goes to, and the message goes out through
// Persons, so it's in that chat; one that fails leaves them there too, the failed message in their chat to retry. Persons is the only sender: nothing here talks to Gmail, WhatsApp, Discord or Instagram itself.
import type { PersonsService } from "../../packages/persons/src/index.ts";
import type { Outgoing } from "../../packages/persons/src/service.ts";
import { allPeers, facets, isInstagramId, normInstagram, normWhatsApp, phoneVariants, SECTION_LABEL, serves } from "../../packages/persons/src/model/accounts.ts";
import { cleanUsername, DEFAULT_LISTS, joinScope, sameUsername } from "../../packages/persons/src/model/data.ts";
import { LIST_SECTIONS, parsePlace, type Place } from "../../packages/persons/src/model/move.ts";
import type { Message, Person, SectionId, SendResult } from "../../packages/persons/src/model/types.ts";
import { resolveContact } from "../../packages/persons/src/model/personal.ts";
import { normalizeSocials } from "../../packages/persons/src/socials.ts";
import { personKeys } from "./lib/identity.ts";
import { kindOf } from "./lib/links.ts";
import { instagramHandle } from "./lib/reach.ts";
import { REPEAT_GUARD_MS } from "./lib/templates.ts";
import type { CreatorRecord } from "./lib/types.ts";

/** The channels Send message goes on: Persons' own kinds. */
export type SendKind = "gmail" | "whatsapp" | "discord" | "instagram";
export const SEND_KINDS: readonly SendKind[] = ["gmail", "whatsapp", "discord", "instagram"];
export const SEND_LABEL: Record<SendKind, string> = { gmail: "Email", whatsapp: "WhatsApp", discord: "Discord", instagram: "Instagram" };
/** The Persons connection's name ("the SpokPay Gmail"). */
export const SEND_APP: Record<SendKind, string> = { gmail: "Gmail", whatsapp: "WhatsApp", discord: "Discord", instagram: "Instagram" };

export interface Channel {
  /** The Persons connection id. */
  id: string;
  kind: SendKind;
  label: string;
  /** The signed-in address/number, when known. */
  account: string | null;
  connected: boolean;
  /** Persons' name for the connection: "SpokPay Gmail", "Stores WhatsApp". */
  conn?: string;
  /** Collector's default of its kind (Settings › Connections). */
  default?: boolean;
  /** The Persons place's default of its kind (the place given to `channels`): its section's, or a store's own (else
   *  the Stores section's), as the registry resolves it. */
  placeDefault?: boolean;
}

/** Collector, as a place of the registry (Settings › Connections). */
const COLLECTOR = { type: "collector", id: "main" } as const;

/** Collector's accounts of a kind, as their connections; none when it chose none (or there's no registry: a test's Persons). */
function chosenBy(s: PersonsService, kind: string): { runtime: string; default: boolean }[] {
  return (s as { registry?: PersonsService["registry"] }).registry?.usesIn(COLLECTOR, kind as SendKind) ?? [];
}

/** The connection a Persons place sends a kind on by default ("neobux" → Persons › Neobux's default Gmail; "store:x" →
 *  that store's own, else the Stores section's), as the registry resolves it (its only one too); null when it has none
 *  or can't tell (or there's no registry: a test's Persons). */
function placeDefaultOf(s: PersonsService, placeWord: string, kind: string): string[] | null {
  const reg = (s as { registry?: PersonsService["registry"] }).registry;
  const p = parsePlace(placeWord);
  if (!reg || !p) return null;
  try {
    const r = reg.resolve(p.section === "stores" ? { type: "store", id: p.store } : { type: "persons", id: p.section }, kind as SendKind).runtime;
    // its id and the ids merged into it (a connection keeps its old id)
    return [r.id, ...r.aliases];
  } catch {
    return null;
  }
}

/** Whether Collector sends on that connection: when it chose accounts of the kind (Settings › Connections), only on
 *  theirs; else on any of the section's, as before. */
export function collectorAllows(chosen: readonly { runtime: string }[], channel: string): boolean {
  return chosen.length === 0 || chosen.some((u) => u.runtime === channel);
}

/** Where Send puts the person in Persons: a store, or the SpokPay / Neobux / Personal list ("store:<id>", "spokpay"…,
 *  Persons' parsePlace words), with its section (whose connections send). */
export interface PersonsPlace {
  value: string;
  label: string;
  section: SectionId;
}

/** SpokPay when the place is unknown (Send's place before it could be picked; an older phone's "creators", a list
 *  that's gone): most leads are pitched SpokPay. */
export const DEFAULT_PLACE = "spokpay";

/** A place's section ("store:x" → "stores"). */
export const placeSection = (place: string): PersonsPlace["section"] => parsePlace(place)?.section ?? "spokpay";

export interface Guard {
  /** "You emailed them on 12 Nov: “Sua loja profissional.”", or null. */
  already: string | null;
  /** Sent to them moments ago (a double click). */
  justSent: boolean;
}

export interface SendInput {
  rec: CreatorRecord;
  channel: string;
  /** Email address, WhatsApp number, Discord user ID or Instagram handle. */
  to: string;
  /** Where in Persons they go (SpokPay when absent). */
  place?: string;
  subject: string;
  text: string;
}

export interface SendOutcome {
  ok: boolean;
  error?: string;
  /** What was asked can't be tried at all (no such channel, the store is gone): nothing was changed anywhere. */
  form?: boolean;
  /** It may have gone. */
  unsure?: boolean;
  /** The failed message is in their chat in Persons, with Retry. */
  held?: boolean;
  /** The person in Persons (the place sent to). */
  person?: string;
  created?: boolean;
}

export interface PersonsBridge {
  up(): boolean;
  /** Everyone in Persons › SpokPay and Neobux and in the other places given (where Collector has sent leads): never
   *  collected. */
  creatorKeys(places?: string[]): string[];
  /** Persons' places, as its sidebar has them: each store, then SpokPay, Neobux, Personal. */
  places(): PersonsPlace[];
  /** The connections that send for a section (its own, and those shared with it); none given: every one. `place`
   *  (a Persons place word of that section) marks its default of each kind (`placeDefault`). */
  channels(section?: string, place?: string): Channel[];
  /** A connection that sends for the section but Collector wasn't given (Settings › Connections): never sent on. */
  refused?(channel: string, section: SectionId): Channel | null;
  guard(channel: string, to: string, now?: number): Guard;
  send(i: SendInput): Promise<SendOutcome>;
  /** Mark as sent (and an Approve to Neobux): the creator becomes (or joins) a person in that place (SpokPay when none
   *  given; the list made when missing), as Send makes them, with no message sent.
   *  `via`: who they were written to on (Mark as sent): found by it first, and kept on the person (an email or number,
   *  a Discord ID or username, an Instagram handle); their email and number go in too when known. */
  add(rec: CreatorRecord, place?: string, via?: { kind: SendKind; to: string }): SendOutcome;
  /** Every message Persons sent that went out (Collector's or typed in Persons; never a failed one), with who it went
   *  to: Collector moves the lead that is that person into Sent. Returns the unsubscribe. */
  onSent?(cb: (e: SentEvent) => void): () => void;
  /** The Discord username Persons already has for a user ID ("" none, or two different ones). No network. */
  discordKnown(id: string): string;
  /** Hub's Instagram (Settings › Connections, imported from the browser) while it's connected: Collector's search uses
   *  it when it has no session of its own. Never logged or shown. */
  instagramSession?(): { cookie: string; account: string } | null;
}

/** A message Persons sent (onSent), and who in Persons it went to. */
export interface SentEvent {
  /** (TikTok: sent from Persons' composer; Collector's Send message doesn't send on it) */
  kind: SendKind | "tiktok";
  /** The email, WhatsApp digits, Discord or Instagram id it went to. */
  peer: string;
  at: string;
  /** The person in Persons (null: nobody there has that address), their profiles and emails. */
  person: string | null;
  socials: string[];
  emails: string[];
  /** Where they are in Persons ("spokpay", "store:<id>"…) and its name. */
  place: string;
  placeLabel: string;
}

const at = (m: Message): number => Date.parse(m.timestamp) || 0;
const isNewEmail = (m: Message): boolean => m.fromMe && !/^\s*re:/i.test(m.subject ?? "");

/** The creator's profiles Persons can show (YouTube, TikTok, Instagram): their own page first, then their links. */
export function socialsOf(rec: CreatorRecord): string[] {
  const urls = [rec.profile_url ?? "", ...rec.links.map((l) => l.url)].filter((u) => u && ["youtube", "tiktok", "instagram"].includes(kindOf(u)));
  return normalizeSocials(urls).slice(0, 12);
}

/** Whoever has this Discord or Instagram username here. `known`: the id is known (and nobody has it), so only someone
 *  still waiting for theirs. */
function named(people: Person[], kind: SendKind, username: string, known: boolean): Person | undefined {
  if (kind === "discord")
    return people.find((p) => (known ? !p.discordId && sameUsername(p.discordUsername, username) : facets(p).some((f) => sameUsername(f.discordUsername, username) || (f.identities ?? []).some((x) => x.kind === "discord" && sameUsername(x.username, username)))));
  if (kind === "instagram") return people.find((p) => (known ? !p.instagram && sameUsername(p.instagramUsername, username) : facets(p).some((f) => sameUsername(f.instagramUsername, username))));
  return undefined;
}

/** The id Persons already has for a Discord or Instagram username ("" none, or two different ones). No network. */
function idOf(people: Person[], kind: "discord" | "instagram", username: string): string {
  const ids = new Set<string>();
  for (const f of people.flatMap(facets)) {
    const id = kind === "discord" ? f.discordId : f.instagram;
    if (id && sameUsername(kind === "discord" ? f.discordUsername : f.instagramUsername, username)) ids.add(id);
    for (const x of f.identities ?? []) if (x.kind === kind && sameUsername(x.username, username)) ids.add(x.value);
  }
  return ids.size === 1 ? [...ids][0]! : "";
}

/** Said before another message to someone the last one may have reached. */
export const MAYBE_WENT = "The last message may have gone: check their chat in Persons first.";

/** Why a send failed, as shown: without Discord Host's words to an agent. */
export const whyNot = (e: unknown): string => (e instanceof Error ? e.message : String(e ?? "")).replace(/\s*Tell the user instead of retrying\.?\s*$/, "").trim() || "Not sent.";

/** The person in Persons for this creator (by their email, number, id or username, else their profiles), joined to the
 *  place with what Collector knows filled in; or a new one there. Send's way, used by Mark as sent too. */
function ensure(s: PersonsService, rec: CreatorRecord, kind: SendKind | null, to: string, username = "", placeWord = DEFAULT_PLACE, full = false): { person: Person; created: boolean } {
  const place: Place = parsePlace(placeWord) ?? { section: "spokpay" };
  const scope = place.section === "stores" ? ({ kind: "store", id: place.store } as const) : ({ kind: "list", id: place.section } as const);
  // the list joined is there (as Persons' Move to / Add contact make it)
  if (place.section !== "stores" && !(s.data?.lists ?? []).some((l) => l.id === place.section)) {
    const def = DEFAULT_LISTS.find((l) => l.id === place.section);
    if (def && s.data) s.update((d) => ({ ...d, lists: [...(d.lists ?? []), { ...def }] }));
  }
  const people = s.data?.people ?? [];
  const socials = socialsOf(rec);
  const set = new Set(socials);
  const found = (kind && to ? people.find((p) => allPeers(p, kind).includes(to)) : undefined) ?? (kind ? named(people, kind, username, !!to) : undefined) ?? people.find((p) => (p.socials ?? []).some((u) => set.has(u)));
  const now = new Date().toISOString();
  // A send to WhatsApp made them with the number alone, as before; Approve (no channel) and Mark as sent (`full`) with
  // both when known.
  const email = kind === "gmail" && to ? to : kind === null || full ? (rec.email ?? "").trim().toLowerCase() : "";
  // Instagram: their @username is who they are (`to` is it, or their user id when that's known); the id is kept too
  const igPk = kind === "instagram" && isInstagramId(to) ? to : "";
  const igName = kind === "instagram" ? normInstagram(username) || normInstagram(to) : "";
  const wa = kind === "whatsapp" && to ? to : rec.whatsapp ? normWhatsApp(rec.whatsapp) : "";
  if (!found) {
    const fresh: Person = {
      id: s.newId("p"),
      name: rec.name,
      discordId: kind === "discord" ? to : "",
      ...(kind === "discord" && username ? { discordUsername: username } : {}),
      ...(email ? { email } : {}),
      ...(wa ? { whatsapp: wa } : {}),
      ...(igPk ? { instagram: igPk } : {}),
      ...(igName ? { instagramUsername: igName } : {}),
      storeIds: place.section === "stores" ? [place.store] : [],
      listIds: place.section === "stores" ? [] : [place.section],
      socials,
      notes: "",
      createdAt: now,
      updatedAt: now,
    };
    if (rec.avatar_url?.startsWith("https://")) // shown until the first read; not marked read, so a fresh picture is read at once (collected TikTok URLs expire)
      fresh.socialPhoto = rec.avatar_url;
    s.update((d) => ({ ...d, people: [...d.people, fresh] }));
    return { person: fresh, created: true };
  }
  s.updatePerson(found.id, (x) => {
    let n = joinScope(x, scope, now);
    if (kind === "gmail" && to && !n.email) n = { ...n, email: to, updatedAt: now };
    if (kind === "whatsapp" && to && !n.whatsapp) n = { ...n, whatsapp: to, updatedAt: now };
    if (kind === "discord" && to && !n.discordId) n = { ...n, discordId: to, ...(username && !n.discordUsername ? { discordUsername: username } : {}), updatedAt: now };
    if (igPk && !n.instagram) n = { ...n, instagram: igPk, ...(igName && !n.instagramUsername ? { instagramUsername: igName } : {}), updatedAt: now };
    // not looked up: the username alone, on someone with neither (Persons finds a Discord one's id by itself)
    if (kind === "discord" && !to && username && !n.discordId && !n.discordUsername) n = { ...n, discordUsername: username, updatedAt: now };
    if (igName && !n.instagramUsername) n = { ...n, instagramUsername: igName, updatedAt: now };
    const merged = normalizeSocials([...(n.socials ?? []), ...socials]).slice(0, 12);
    if (merged.length !== (n.socials ?? []).length) n = { ...n, socials: merged, updatedAt: now };
    return n;
  });
  return { person: found, created: false };
}

/** The chat's key in a connection's convos for what was typed (an Instagram handle: the handle, lowercase). */
function peerKey(kind: string, to: string, people: Person[]): string {
  if (kind === "gmail") return to.trim().toLowerCase();
  if (kind === "whatsapp") return normWhatsApp(to);
  if (kind === "discord") return /^\d{15,21}$/.test(cleanUsername(to)) ? cleanUsername(to) : idOf(people, "discord", to) || cleanUsername(to);
  return normInstagram(instagramHandle(to));
}

/** Who a lead marked as sent on a channel is there, as Persons keeps them (no network): an email, a WhatsApp number, a
 *  Discord user ID (a username: the ID Persons has for it, else the username alone), an Instagram id (their own as an
 *  Instagram lead, else the one Persons has for the handle, else the handle alone). Null when there's nobody to keep. */
export function markedPeer(rec: CreatorRecord, via: { kind: SendKind; to: string }, people: Person[]): { to: string; username: string } | null {
  const raw = via.to.trim();
  if (!raw) return null;
  if (via.kind === "gmail") return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(raw) ? { to: raw.toLowerCase(), username: "" } : null;
  if (via.kind === "whatsapp") {
    const d = normWhatsApp(raw);
    return d.length >= 8 ? { to: d, username: "" } : null;
  }
  if (via.kind === "discord") {
    const t = cleanUsername(raw);
    if (/^\d{15,21}$/.test(t)) return { to: t, username: "" };
    return t ? { to: idOf(people, "discord", t), username: t } : null;
  }
  const h = instagramHandle(raw);
  if (!h) return null;
  const own = rec.platform === "instagram" && (rec.handle ?? "").replace(/^@/, "").toLowerCase() === h.toLowerCase() && isInstagramId(rec.platform_id) ? rec.platform_id : "";
  return { to: own || idOf(people, "instagram", h), username: h };
}

/** The lists whose people a run never collects, whether or not Collector sent there: creators already being talked to
 *  (Creators' were, until that list went: they're in these now, or back in Collector's Approved). */
export const ALWAYS_KNOWN: readonly string[] = ["spokpay", "neobux"];

export function livePersons(svc: () => PersonsService | null): PersonsBridge {
  const people = (): Person[] => svc()?.data?.people ?? [];
  return {
    up: () => !!svc()?.data,
    places: () => {
      const d = svc()?.data;
      if (!d) return [{ value: "spokpay", label: "SpokPay", section: "spokpay" }];
      const stores = d.stores.map((x): PersonsPlace => ({ value: `store:${x.id}`, label: x.name, section: "stores" }));
      const lists = LIST_SECTIONS.map((id): PersonsPlace => ({ value: id, label: d.lists.find((l) => l.id === id)?.name || SECTION_LABEL[id], section: id }));
      return [...stores, ...lists];
    },
    onSent: (cb) => {
      // Persons may come up after Collector: subscribe once it's there
      let off: (() => void) | null = null;
      let stopped = false;
      const on = (): void => {
        const s = svc();
        if (!s || off || stopped || typeof s.onSent !== "function") return;
        off = s.onSent((e) => {
          if (!(SEND_KINDS as readonly string[]).includes(e.kind) && e.kind !== "tiktok") return;
          const same = (v: string): boolean => v === e.peer || (e.kind === "whatsapp" && (phoneVariants(v).includes(e.peer) || phoneVariants(e.peer).includes(v)));
          const p = (s.data?.people ?? []).find((x) => allPeers(x, e.kind).some(same)) ?? null;
          // the section it went from: the connection's own, or one it is shared with (Personal writes through the Stores
          // logins) when that's where the person is
          const served: SectionId[] = [e.section, ...(s.view(e.connId)?.also ?? [])];
          const sec = (p && served.find((x) => (x === "stores" ? p.storeIds.length > 0 : p.listIds.includes(x)))) || e.section;
          const place = sec === "stores" ? (p?.storeIds[0] ? `store:${p.storeIds[0]}` : DEFAULT_PLACE) : sec;
          const label = sec === "stores" ? (s.data?.stores.find((x) => `store:${x.id}` === place)?.name ?? SECTION_LABEL.stores) : (s.data?.lists.find((l) => l.id === sec)?.name ?? SECTION_LABEL[sec]);
          cb({ kind: e.kind as SendKind | "tiktok", peer: e.peer, at: e.at, person: p?.id ?? null, socials: p?.socials ?? [], emails: p ? allPeers(p, "gmail") : [], place, placeLabel: label });
        });
      };
      on();
      const t = off ? null : setInterval(() => {
        on();
        if (off && t) clearInterval(t);
      }, 5000);
      (t as { unref?: () => void } | null)?.unref?.();
      return () => {
        stopped = true;
        off?.();
        if (t) clearInterval(t);
      };
    },
    instagramSession: () => {
      const s = svc() as (PersonsService & { instagramSession?: () => { cookie: string; account: string } | null }) | null;
      return s?.instagramSession?.() ?? null;
    },
    discordKnown: (id) => {
      const names = new Set<string>();
      for (const p of people()) {
        if (p.discordId === id && p.discordUsername) names.add(p.discordUsername.trim().replace(/^@/, ""));
        for (const x of p.identities ?? []) if (x.kind === "discord" && x.value === id && x.username) names.add(x.username.trim().replace(/^@/, ""));
      }
      return names.size === 1 ? [...names][0]! : "";
    },
    creatorKeys: (places = []) =>
      people()
        .filter((p) => ALWAYS_KNOWN.some((l) => p.listIds.includes(l)) || places.some((w) => { const x = parsePlace(w); return !!x && (x.section === "stores" ? p.storeIds.includes(x.store) : p.listIds.includes(x.section)); }))
        .flatMap((p) =>
        personKeys({
          emails: [...allPeers(p, "gmail")],
          links: p.socials ?? [],
        }),
      ),
    channels: (section, place) => {
      const s = svc();
      if (!s) return [];
      const chosen = (k: string) => chosenBy(s, k);
      const placeDefault = (k: string) => (place ? placeDefaultOf(s, place, k) : null);
      return s
        .views()
        .filter((v) => (!section || serves(v, section as PersonsPlace["section"])) && (SEND_KINDS as readonly string[]).includes(v.kind) && collectorAllows(chosen(v.kind), v.id))
        .map((v) => ({ ...(chosen(v.kind).some((u) => u.runtime === v.id && u.default) ? { default: true } : {}), ...(placeDefault(v.kind)?.includes(v.id) ? { placeDefault: true } : {}), id: v.id, kind: v.kind as SendKind, label: SEND_LABEL[v.kind as SendKind], account: v.state.me?.username || v.state.me?.globalName || null, connected: v.connected, conn: v.label, own: v.section === section }))
        .sort((a, b) => SEND_KINDS.indexOf(a.kind) - SEND_KINDS.indexOf(b.kind) || Number(b.own) - Number(a.own))
        .map(({ own: _, ...c }) => c);
    },
    refused: (channel, section) => {
      const s = svc();
      const v = s?.view(channel);
      if (!s || !v || !serves(v, section) || !(SEND_KINDS as readonly string[]).includes(v.kind) || collectorAllows(chosenBy(s, v.kind), v.id)) return null;
      return { id: v.id, kind: v.kind as SendKind, label: SEND_LABEL[v.kind as SendKind], account: null, connected: v.connected, conn: v.label };
    },
    guard: (channel, to, now = Date.now()) => {
      const v = svc()?.view(channel);
      if (!v) return { already: null, justSent: false };
      const peer = peerKey(v.kind, to, people());
      const theirs = v.convos[peer]?.messages ?? [];
      let last: Message | undefined;
      for (const m of theirs) if ((v.kind === "gmail" ? isNewEmail(m) : m.fromMe) && (!last || at(m) > at(last))) last = m;
      const wrote = last ? `You ${v.kind === "gmail" ? "emailed them" : `wrote to them on ${SEND_APP[v.kind as SendKind] ?? v.kind}`} on ${new Date(at(last)).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}${last.subject ? `: “${last.subject}”` : ""}.` : null;
      // one that may have gone (not a failed one that surely didn't)
      const maybe = (v.outgoing?.[peer] ?? []).some((o) => o.unsure) ? MAYBE_WENT : "";
      const already = [maybe, wrote].filter(Boolean).join(" ") || null;
      const justSent = theirs.some((m) => m.fromMe && now - at(m) < REPEAT_GUARD_MS && now >= at(m));
      return { already, justSent };
    },
    send: async (i) => {
      const s = svc();
      if (!s?.data) return { ok: false, error: "Persons isn't up." };
      const v = s.view(i.channel);
      const placeWord = i.place && parsePlace(i.place) ? i.place : DEFAULT_PLACE;
      const section = placeSection(placeWord);
      if (!v || !serves(v, section) || !(SEND_KINDS as readonly string[]).includes(v.kind)) return { ok: false, form: true, error: `That channel doesn't send for Persons › ${SECTION_LABEL[section]}.` };
      if (placeWord.startsWith("store:") && !(s.data?.stores ?? []).some((x) => `store:${x.id}` === placeWord)) return { ok: false, form: true, error: "That store isn't in Persons any more." };
      const kind = v.kind as SendKind;
      // why it can't be tried: never an account Collector wasn't given (Settings › Connections), whatever asks for it
      let refuse = "";
      if (!collectorAllows(chosenBy(s, v.kind), v.id)) refuse = `Collector doesn't use ${s.accountName(v.id) || v.label}: choose it in Settings › Connections, or send on another.`;
      else if (!v.connected) refuse = `The ${v.label} isn't connected${v.state.error ? `: ${v.state.error}` : ` (Persons › ${SECTION_LABEL[v.section]} › Connections)`}.`;
      // who they are on that channel: the address or number as typed; a username is looked up for its id (never on an
      // account it can't go on). One that couldn't be: the id Persons has for it, else none, never a made-up one.
      let to = "";
      let username = "";
      let igId = "";
      const look = async (): Promise<void> => {
        if (kind !== "discord" && kind !== "instagram") return;
        try {
          if (!refuse) {
            const r = await resolveContact(kind, username, (q) => s.lookup(v.id, q));
            to = r.id;
            if (kind === "discord") username = r.username;
          }
        } catch (e) {
          refuse = whyNot(e);
        }
        to ||= idOf(people(), kind, username);
        if (!to && !refuse) refuse = "Their account wasn't found.";
      };
      if (kind === "gmail") to = i.to.trim().toLowerCase();
      else if (kind === "whatsapp") to = normWhatsApp(i.to);
      else if (kind === "discord") {
        // a user ID as typed; a username is found among whom that Discord account already knows
        const t = cleanUsername(i.to);
        if (/^\d{15,21}$/.test(t)) to = t;
        else {
          username = t;
          if (username) await look();
        }
      } else {
        // Instagram: their @username is who they are there (the connection finds the thread with them, and sends only
        // into one the account has written in before); nothing is looked up here
        username = instagramHandle(i.to);
        to = normInstagram(username);
        // an Instagram lead's own user id is kept on the person too
        if (to && i.rec.platform === "instagram" && (i.rec.handle ?? "").replace(/^@/, "").toLowerCase() === to && isInstagramId(i.rec.platform_id)) igId = i.rec.platform_id;
      }
      if (!to && !username) return { ok: false, form: true, error: kind === "gmail" ? "No email address." : kind === "whatsapp" ? "No WhatsApp number." : kind === "discord" ? "A Discord user ID has 17-20 digits." : "No Instagram account." };
      const subject = kind === "gmail" ? i.subject : "";
      // the same message in their chat already: going now, it isn't sent twice; failed, this try takes its place
      const same = (): Outgoing[] => (to ? (s.view(v.id)?.outgoing?.[to] ?? []) : []).filter((o) => o.text === i.text && (o.subject ?? "") === subject && !o.files?.length);
      const before = same();
      if (before.some((o) => o.status === "sending")) return { ok: false, form: true, error: "That message is being sent to them right now." };
      const replaced = (): void => {
        const old = new Set(before.filter((o) => !o.unsure).map((o) => o.key));
        for (const o of same()) if (old.has(o.key) && o.status === "failed") s.dismiss(v.id, to, o.key);
      };
      let p: Person;
      let created = false;
      try {
        ({ person: p, created } = ensure(s, i.rec, kind, igId || to, username, placeWord));
      } catch (e) {
        return { ok: false, error: refuse || whyNot(e) };
      }
      const made = { person: p.id, created };
      if (refuse) {
        const held = !!to && s.holdFailed(p.id, v.id, i.text, refuse, { ...(subject ? { subject } : {}), peer: to });
        if (held) replaced();
        return { ok: false, error: refuse, ...made, held };
      }
      let r: SendResult;
      try {
        r = await s.send(p.id, v.id, i.text, { ...(subject ? { subject } : {}), peer: to });
      } catch (e) {
        // (Persons turns a platform's refusal into an answer; anything else says nothing about whether it went)
        r = { ok: false, unsure: true, error: whyNot(e) };
      }
      if (r.ok) {
        replaced();
        return { ok: true, ...made };
      }
      // they stay in Persons, the failed message in their chat (Retry, Dismiss)
      const held = same().some((o) => o.status === "failed" && !before.some((x) => x.key === o.key));
      if (held) replaced();
      return { ok: false, error: whyNot(r.error), ...made, held, ...(r.unsure ? { unsure: true } : {}) };
    },
    add: (rec, place = DEFAULT_PLACE, via) => {
      const s = svc();
      if (!s) return { ok: false, error: "Persons isn't up." };
      // who they were written to on (Mark as sent): their id there, else the username alone (nothing looked up)
      const by = via ? markedPeer(rec, via, people()) : null;
      if (by) {
        const { person, created } = ensure(s, rec, via!.kind, by.to, by.username, place, true);
        return { ok: true, person: person.id, created };
      }
      const email = (rec.email ?? "").trim().toLowerCase();
      const wa = rec.whatsapp ? normWhatsApp(rec.whatsapp) : "";
      const kind = email ? "gmail" : wa ? "whatsapp" : null;
      const { person, created } = ensure(s, rec, kind, kind === "gmail" ? email : wa, "", place);
      return { ok: true, person: person.id, created };
    },
  };
}

/** For tests and the screenshot rig: records what would have been sent, sends nothing. */
export function fakePersons(o: { channels?: Channel[]; keys?: string[]; sent?: SendInput[]; added?: CreatorRecord[]; addedTo?: string[]; addedVia?: ({ kind: SendKind; to: string } | null)[]; places?: PersonsPlace[]; discord?: Partial<Pick<PersonsBridge, "discordKnown">> } = {}): PersonsBridge {
  const sent = o.sent ?? [];
  const added = o.added ?? [];
  const addedTo = o.addedTo ?? [];
  const addedVia = o.addedVia ?? [];
  return {
    up: () => true,
    creatorKeys: () => o.keys ?? [],
    discordKnown: () => "",
    ...o.discord,
    places: () => o.places ?? [{ value: "store:robux", label: "Robux Paradise", section: "stores" }, { value: "spokpay", label: "SpokPay", section: "spokpay" }, { value: "neobux", label: "Neobux", section: "neobux" }, { value: "personal", label: "Personal", section: "personal" }],
    channels: (section) =>
      o.channels ??
      (section === "stores" || section === "personal"
        ? [
            { id: "stores-gmail", kind: "gmail", label: "Email", account: "lojas@spokpay.com", connected: true, conn: "Stores Gmail" },
            { id: "stores-whatsapp", kind: "whatsapp", label: "WhatsApp", account: null, connected: true, conn: "Stores WhatsApp" },
            { id: "stores-discord", kind: "discord", label: "Discord", account: "spokpay", connected: true, conn: "Stores Discord" },
          ]
        : [
            { id: "spokpay-gmail", kind: "gmail", label: "Email", account: "igor@spokpay.com", connected: true, conn: "SpokPay Gmail" },
            { id: "spokpay-whatsapp", kind: "whatsapp", label: "WhatsApp", account: null, connected: true, conn: "SpokPay WhatsApp" },
            { id: "spokpay-discord", kind: "discord", label: "Discord", account: "spokpay", connected: true, conn: "SpokPay Discord" },
            { id: "spokpay-instagram", kind: "instagram", label: "Instagram", account: "spokpay", connected: false, conn: "SpokPay Instagram" },
          ]),
    guard: () => ({ already: null, justSent: false }),
    send: async (i) => {
      sent.push(i);
      return { ok: true, person: `p_fake${sent.length}`, created: true };
    },
    add: (rec, place = DEFAULT_PLACE, via) => {
      added.push(rec);
      addedTo.push(place);
      addedVia.push(via ?? null);
      return { ok: true, person: `p_added${added.length}`, created: true };
    },
  };
}
