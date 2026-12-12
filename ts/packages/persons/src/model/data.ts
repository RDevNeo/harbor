import { DATA_VERSION } from './types.ts'
import type { AppData, ChannelUser, Identity, LinkAdded, Person, PersonLink, PersonList, SectionId, Store } from './types.ts'
import { normalizeSocials, parseSocialUrl, type SocialTarget } from '../socials.ts'
import { bloxUrl, discordUrl, isStoreEntry } from '../storefields.ts'
import { normPartnership } from '../partnership.ts'
import { isSpokpayGroup, migrateClients, tidyGroup } from './spokpay-group.ts'

export const STORE_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#8b5cf6', '#0ea5e9']

/** Lists every dataset starts with (version 3 added them), in sidebar order (after Stores). Version 3 had only SpokPay;
 *  version 4 added Creators, version 9 took it away again (retireCreators). Neobux (the user's own store) writes by
 *  Gmail: its `accountId` says so. */
export const DEFAULT_LISTS: PersonList[] = [{ id: 'spokpay', name: 'SpokPay', accountId: 'spokpay' }, { id: 'neobux', name: 'Neobux', accountId: 'gmail' }, { id: 'personal', name: 'Personal', accountId: 'personal' }]
const defList = (id: string): PersonList => ({ ...DEFAULT_LISTS.find((l) => l.id === id)! })
const ACCOUNT_IDS = ['stores', 'spokpay', 'gmail', 'personal'] as const

export function emptyData(now = new Date().toISOString()): AppData {
  return { version: DATA_VERSION, people: [], stores: [], lists: DEFAULT_LISTS.map((l) => ({ ...l })), updatedAt: now }
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : undefined)
const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter((s): s is string => !!s) : [])
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})

/**
 * Accepts anything (version 1 with groups, hand edits, partial files) and returns valid version 2 data.
 * Version 1 → 2: groups become stores (same ids, names and colors), groupIds become storeIds, and
 * templates / send history / settings move to `legacy` untouched. 2 → 3: the SpokPay list is added
 * (people get listIds), and stores may carry a picture. 3 → 4: every list gets the Discord account it
 * uses (SpokPay → spokpay, others → stores) and the Creators list is added before SpokPay.
 * 4 → 5: Creators gets its own Discord login (accountId creators). 5 → 6: Creators moves to Gmail
 * (accountId gmail) and people may have an email. 6 → 7: people may be settled per section (`settled`).
 * 7 → 8: SpokPay has Clients and Leads (`spokpayGroup`, spokpay-group.ts): everyone in SpokPay then is a Client.
 * 8 → 9: the Creators list is gone (retireCreators): its people stay where else they are, or go to SpokPay's Leads.
 */
export function normalizeData(raw: unknown): AppData {
  const base = emptyData()
  if (!raw || typeof raw !== 'object') return base
  const r = raw as Record<string, unknown>
  const now = base.updatedAt

  const rawStores = Array.isArray(r.stores) ? r.stores : Array.isArray(r.groups) ? r.groups : []
  const stores: Store[] = rawStores
    .map((x): Store => {
      const g = obj(x)
      const s: Store = { id: str(g.id) ?? '', name: (str(g.name) ?? '').trim() }
      if (str(g.color)) s.color = str(g.color)!
      if (str(g.ownerId)) s.ownerId = str(g.ownerId)!
      if (str(g.image) && /^img_[a-z0-9]{6,40}\.(png|jpg|gif|webp)$/.test(str(g.image)!)) s.image = str(g.image)!
      return s
    })
    .filter((s) => s.id && s.name)
  const storeIds = new Set(stores.map((s) => s.id))
  const version = typeof r.version === 'number' ? r.version : 1
  let lists: PersonList[] = Array.isArray(r.lists)
    ? r.lists.map((x): PersonList => {
      const l = obj(x)
      const id = str(l.id) ?? ''
      const acc = str(l.accountId) as PersonList['accountId'] | undefined
      return { id, name: (str(l.name) ?? '').trim(), accountId: acc && (ACCOUNT_IDS as readonly string[]).includes(acc) ? acc : id === 'spokpay' ? 'spokpay' : id === 'personal' ? 'personal' : 'stores' }
    }).filter((l) => l.id && l.name)
    : DEFAULT_LISTS.map((l) => ({ ...l }))
  // the Creators list (versions 4 to 8) is no more: its people are placed elsewhere below (retireCreators)
  const hadCreators = lists.some((l) => l.id === CREATORS)
  lists = lists.filter((l) => l.id !== CREATORS)
  // Personal (the user's own contacts on Discord, WhatsApp and Instagram) came later, without a version: added once, at the end
  if (!lists.some((l) => l.id === 'personal')) lists = [...lists, defList('personal')]
  // Neobux (the user's own Robux store) came later too, without a version: added once, before Personal
  if (!lists.some((l) => l.id === 'neobux')) {
    const at = lists.findIndex((l) => l.id === 'personal')
    lists = at < 0 ? [...lists, defList('neobux')] : [...lists.slice(0, at), defList('neobux'), ...lists.slice(at)]
  }
  const listIds = new Set(lists.map((l) => l.id))

  // (read with Creators still a list and a section, so retireCreators sees who was there)
  const readIds = hadCreators ? new Set([...listIds, CREATORS]) : listIds
  let people: Person[] = (Array.isArray(r.people) ? r.people : [])
    .map((x) => normPerson(x, storeIds, readIds, now))
    .filter(validPerson)
  // version 8: SpokPay's people before Leads existed are its Clients (once: a version 8 file is never marked again)
  if (version < 8) people = migrateClients(people)
  // version 9: nobody is in Creators any more
  const owners = new Set(stores.map((s) => s.ownerId).filter((x): x is string => !!x))
  people = people.map((p) => retireCreators(p, owners.has(p.id), now))
  // (SpokPay, where Creators' people alone went, is there: as Move to… makes a list that's missing)
  if (people.some((p) => p.listIds.includes('spokpay')) && !lists.some((l) => l.id === 'spokpay')) lists = [defList('spokpay'), ...lists]
  const personIds = new Set(people.map((p) => p.id))
  for (const s of stores) if (s.ownerId && !personIds.has(s.ownerId)) delete s.ownerId

  // read state starts at the file's last save for existing data (stable across loads): older messages are read unless the platform says otherwise
  const out: AppData = { version: DATA_VERSION, people, stores, lists, readSince: str(r.readSince) ?? str(r.updatedAt) ?? now, updatedAt: str(r.updatedAt) ?? now }
  const legacy: Record<string, unknown> = { ...obj(r.legacy) }
  for (const k of ['templates', 'sends', 'settings'] as const) if (r[k] !== undefined && !(Array.isArray(r[k]) && !(r[k] as unknown[]).length)) legacy[k] = r[k]
  if (Object.keys(legacy).length) out.legacy = legacy
  return out
}

/** One person of data.json, checked (`storeIds` / `listIds`: the ones that exist); their links' people too (depth 8 at most). */
function normPerson(x: unknown, storeIds: Set<string>, listIds: Set<string>, now: string, depth = 0): Person {
  const p = obj(x)
  const person: Person = {
    id: str(p.id) ?? '',
    name: (str(p.name) ?? '').trim(),
    discordId: (str(p.discordId) ?? '').trim(),
    storeIds: [...new Set(strArr(p.storeIds ?? p.groupIds))].filter((id) => storeIds.has(id)),
    listIds: [...new Set(strArr(p.listIds))].filter((id) => listIds.has(id)),
    createdAt: str(p.createdAt) ?? now,
    updatedAt: str(p.updatedAt) ?? now,
  }
  const username = str(p.discordUsername)?.trim()
  if (username) person.discordUsername = username
  const email = str(p.email)?.trim().toLowerCase()
  if (email && isEmail(email)) person.email = email
  const ids = (Array.isArray(p.identities) ? p.identities : []).map((x): Identity | null => {
    const i = obj(x)
    const kind = str(i.kind), section = str(i.section)
    let value = (str(i.value) ?? '').trim()
    if (kind === 'gmail') value = value.toLowerCase()
    if (kind === 'whatsapp') value = value.replace(/\D/g, '')
    if (kind === 'tiktok') value = normTiktok(value)
    if (kind === 'spokpay') value = value.toLowerCase()
    // Instagram: their @username (lowercase), or the user id (digits) older identities kept
    if (kind === 'instagram' && !/^\d{1,25}$/.test(value)) value = normInstagram(value)
    const ok = kind === 'discord' ? isDiscordId(value) : kind === 'gmail' ? isEmail(value) : kind === 'whatsapp' ? value.length >= 8 && value.length <= 15 : kind === 'instagram' ? !!value : kind === 'tiktok' ? !!value : kind === 'spokpay' ? /^[a-z0-9][a-z0-9-]{0,99}$/.test(value) : false
    if (!ok || !section || !READ_SECTIONS.includes(section)) return null
    const id: Identity = { kind: kind as Identity['kind'], value, section: section as Identity['section'] }
    if (str(i.username)) id.username = str(i.username)!
    if (str(i.displayName)) id.displayName = str(i.displayName)!
    if (typeof i.avatar === 'string' || i.avatar === null) id.avatar = i.avatar as string | null
    if (str(i.profileAt)) id.profileAt = str(i.profileAt)!
    return id
  }).filter((x): x is Identity => !!x)
  // one identity per (kind, section)
  const uniq = ids.filter((x, n) => ids.findIndex((y) => y.kind === x.kind && y.section === x.section) === n)
  if (uniq.length) person.identities = uniq
  const seen = obj(p.seen)
  const seenOk = Object.fromEntries(Object.entries(seen).filter(([k, v]) => SEEN_KEY.test(k) && typeof v === 'string' && Number.isFinite(Date.parse(v))))
  if (Object.keys(seenOk).length) person.seen = seenOk as Record<string, string>
  const via = str(p.via)
  if (via && via.includes(':') && SEEN_KEY.test(via)) person.via = via
  const settled = Object.fromEntries(Object.entries(obj(p.settled)).filter(([k, v]) => READ_SECTIONS.includes(k) && typeof v === 'string' && Number.isFinite(Date.parse(v))))
  if (Object.keys(settled).length) person.settled = settled as Record<string, string>
  const wa = (str(p.whatsapp) ?? '').replace(/\D/g, '')
  if (wa.length >= 8 && wa.length <= 15) person.whatsapp = wa
  const ig = (str(p.instagram) ?? '').trim()
  if (/^\d{1,25}$/.test(ig)) person.instagram = ig
  const igName = normInstagram(str(p.instagramUsername)) || str(p.instagramUsername)?.trim().replace(/^@/, '')
  if (igName) person.instagramUsername = igName
  const tt = normTiktok(str(p.tiktok))
  if (tt) person.tiktok = tt
  const display = str(p.displayName)?.trim()
  if (display) person.displayName = display
  if (typeof p.avatar === 'string' || p.avatar === null) person.avatar = p.avatar as string | null
  if (str(p.profileAt)) person.profileAt = str(p.profileAt)!
  const https = (v: unknown) => { const u = str(v); return u && /^https:\/\//.test(u) ? u : undefined }
  if (https(p.photo)) person.photo = https(p.photo)!
  if (str(p.photoAt)) person.photoAt = str(p.photoAt)!
  if (typeof p.photoFull === 'boolean') person.photoFull = p.photoFull
  if (https(p.socialPhoto)) person.socialPhoto = https(p.socialPhoto)!
  if (str(p.socialPhotoAt)) person.socialPhotoAt = str(p.socialPhotoAt)!
  if (str(p.socialPhotoOf)) person.socialPhotoOf = str(p.socialPhotoOf)!
  const notes = str(p.notes)
  if (notes) person.notes = notes
  const socials = normalizeSocials(p.socials)
  if (socials.length) person.socials = socials
  const tags = strArr(p.tags)
  if (tags.length) person.tags = tags
  if (Array.isArray(p.spokpayStores)) person.spokpayStores = [...new Set(strArr(p.spokpayStores).filter(isStoreEntry))]
  const blox = bloxUrl(str(p.bloxSurvivors) ?? '')
  if (blox) person.bloxSurvivors = blox
  const server = discordUrl(str(p.discordServer) ?? '')
  if (server) person.discordServer = server
  const deal = normPartnership(p.partnership)
  if (deal) person.partnership = deal
  const carried = [...new Set(strArr(p.carried))].filter((x): x is SectionId => READ_SECTIONS.includes(x))
  if (carried.length) person.carried = carried
  const links = depth < 8 ? normLinks(p.links, storeIds, listIds, now, depth) : []
  if (links.length) person.links = links
  if (isSpokpayGroup(p.spokpayGroup)) person.spokpayGroup = p.spokpayGroup
  return tidyGroup(person)
}

/**
 * Version 9: Creators is no longer a list or a section. Someone in it stays wherever else they are (a store, SpokPay,
 * Neobux, Personal) and only leaves it; someone who was in it alone (`owner`: owns no store either) joins SpokPay as a
 * Lead, where most of Creators' people were pitched. What they had in Creators follows them as Move to… carries it:
 * their Creators identities are copied to each of their sections that has none of that kind, Settled goes with them to
 * SpokPay, and Creators leaves their carried sections. Linked people (inside `links`) the same. The same object when
 * Creators was nowhere on them.
 */
export function retireCreators(p: Person, owner = false, at = new Date().toISOString()): Person {
  const sec = CREATORS as SectionId
  const onLinks = (p.links ?? []).some((l) => l.added.listIds.includes(CREATORS) || l.added.identities.some((i) => i.section === sec) || !!l.added.unsettled?.[CREATORS])
  const links = p.links?.map((l) => ({ ...l, person: retireCreators(l.person, false, at) }))
  const linked = !!links?.some((l, i) => l.person !== p.links![i]!.person)
  if (!p.listIds.includes(CREATORS) && !p.identities?.some((i) => i.section === sec) && !p.settled?.[CREATORS] && !p.carried?.includes(sec) && !onLinks && !linked) return p
  const n: Person = { ...p, listIds: p.listIds.filter((l) => l !== CREATORS) }
  const alone = p.listIds.includes(CREATORS) && !n.listIds.length && !n.storeIds.length && !owner
  if (alone) {
    n.listIds = ['spokpay']
    delete n.spokpayGroup
  }
  const here = [...(n.storeIds.length || owner ? ['stores' as const] : []), ...n.listIds.filter((l): l is SectionId => SETTLE_SECTIONS.includes(l))]
  const ids = (p.identities ?? []).filter((i) => i.section !== sec)
  for (const i of p.identities ?? []) {
    if (i.section !== sec) continue
    for (const to of here) if (!ids.some((j) => j.kind === i.kind && j.section === to)) ids.push({ ...i, section: to })
  }
  if (ids.length) n.identities = ids
  else delete n.identities
  if (p.settled?.[CREATORS]) {
    const { [CREATORS]: mark, ...rest } = p.settled
    if (alone && mark && !rest.spokpay) rest.spokpay = mark
    if (Object.keys(rest).length) n.settled = rest
    else delete n.settled
  }
  const carried = (p.carried ?? []).filter((s) => s !== sec)
  if (carried.length) n.carried = carried
  else delete n.carried
  if (links) n.links = links.map((l) => {
    const { [CREATORS]: _u, ...unsettled } = l.added.unsettled ?? {}
    const added: LinkAdded = { ...l.added, listIds: l.added.listIds.filter((x) => x !== CREATORS), identities: l.added.identities.filter((i) => i.section !== sec) }
    if (Object.keys(unsettled).length) added.unsettled = unsettled
    else delete added.unsettled
    return { ...l, added }
  })
  n.updatedAt = at
  return tidyGroup(n)
}

export const validPerson = (p: Person): boolean => !!(p.id && (p.name || p.discordId || p.discordUsername || p.email || p.whatsapp || p.instagram || p.instagramUsername))

function normLinks(v: unknown, storeIds: Set<string>, listIds: Set<string>, now: string, depth: number): PersonLink[] {
  if (!Array.isArray(v)) return []
  const out: PersonLink[] = []
  for (const x of v) {
    const l = obj(x)
    const person = normPerson(l.person, storeIds, listIds, now, depth + 1)
    if (!validPerson(person) || out.some((o) => o.person.id === person.id)) continue
    const a = obj(l.added)
    const fields: LinkAdded['fields'] = {}
    for (const [k, val] of Object.entries(obj(a.fields))) if (LINK_FIELDS.includes(k) && (typeof val === 'string' || typeof val === 'boolean' || val === null)) fields[k] = val
    const ids = Array.isArray(a.identities) ? normPerson({ id: 'x', name: 'x', identities: a.identities }, storeIds, listIds, now, 99).identities ?? [] : []
    out.push({
      person,
      at: str(l.at) ?? now,
      added: { fields, identities: ids, storeIds: strArr(a.storeIds).filter((i) => storeIds.has(i)), listIds: strArr(a.listIds).filter((i) => listIds.has(i)), socials: strArr(a.socials), notes: str(a.notes) ?? '', owned: strArr(a.owned) },
    })
    const uns = Object.fromEntries(Object.entries(obj(a.unsettled)).filter(([k, val]) => READ_SECTIONS.includes(k) && typeof val === 'string'))
    if (Object.keys(uns).length) out.at(-1)!.added.unsettled = uns as Record<string, string>
  }
  return out
}

/** The fields Link may copy into the person they join (link.ts). */
export const LINK_FIELDS = ['name', 'discordId', 'discordUsername', 'displayName', 'avatar', 'profileAt', 'email', 'photo', 'photoAt', 'photoFull', 'whatsapp', 'instagram', 'instagramUsername', 'tiktok']

const SETTLE_SECTIONS = ['stores', 'spokpay', 'neobux', 'personal']
/** The list and section retired in version 9: still read from older files, once, so retireCreators can place its people. */
export const CREATORS = 'creators'
const READ_SECTIONS = [...SETTLE_SECTIONS, CREATORS]
const ms = (iso: string | undefined) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? t : NaN }

/**
 * Whether `p` is settled in `section`: settled there, and no message in that section's chats since
 * (`lastAt`, either side). Harbor's rule: a message to a settled chat makes it active again.
 */
export function isSettled(p: Person, section: string, lastAt: string | undefined): boolean {
  const mark = p.settled?.[section]
  if (!mark) return false
  return !(lastAt && ms(lastAt) > ms(mark))
}

/** `p` settled in `section` (at `at`, or at their last message when that's later: clocks differ). */
export function settlePerson(p: Person, section: string, lastAt: string | undefined, at = new Date().toISOString()): Person {
  const mark = lastAt && ms(lastAt) > ms(at) ? new Date(ms(lastAt)).toISOString() : at
  return { ...p, settled: { ...p.settled, [section]: mark }, updatedAt: at }
}

/**
 * `p` renamed by the user (the name shown everywhere). Syncs from Discord / Gmail / WhatsApp only
 * fill an empty name, so this one sticks. Unchanged for an empty or identical name.
 */
export function renamePerson(p: Person, name: string, at = new Date().toISOString()): Person {
  const n = name.trim()
  if (!n || n === p.name) return p
  return { ...p, name: n, updatedAt: at }
}

/** `p` back in `section`'s list. */
export function unsettlePerson(p: Person, section: string, at = new Date().toISOString()): Person {
  if (!p.settled?.[section]) return p
  const { [section]: _gone, ...rest } = p.settled
  const next: Person = { ...p, updatedAt: at }
  if (Object.keys(rest).length) next.settled = rest
  else delete next.settled
  return next
}

/**
 * Unsettles everyone with a message in a section's chats since they were settled there
 * (`lastAt(p, section)`). Returns the same object when nothing changes.
 */
export function wakeSettled(d: AppData, lastAt: (p: Person, section: string) => string | undefined, at = new Date().toISOString()): AppData {
  let changed = false
  const people = d.people.map((p) => {
    let n = p
    for (const section of Object.keys(p.settled ?? {})) if (!isSettled(n, section, lastAt(p, section))) n = unsettlePerson(n, section, at)
    if (n !== p) changed = true
    return n
  })
  return changed ? { ...d, people } : d
}

/** Discord snowflakes are 17–20 digit numbers. */
/**
 * A read-state key: "<connection id>:<identifier>" (Discord id, email, WhatsApp number), or a
 * connection id alone (before per-identity read state). The ":<identifier>" part used to be rejected
 * here, so every load threw the read state away and the badges came back.
 */
export const SEEN_KEY = /^[\w-]{1,60}(:\S{1,254})?$/
export const isDiscordId = (s: string) => /^\d{15,21}$/.test(s.trim())

export const cleanUsername = (s: string) => s.trim().replace(/^@/, '')

/** Two Discord usernames that are the same account's (case and a leading @ aside); never two empty ones. */
export const sameUsername = (a: string | undefined, b: string | undefined): boolean => {
  const x = cleanUsername(a ?? '').toLowerCase()
  return !!x && x === cleanUsername(b ?? '').toLowerCase()
}

/** Known by a Discord username, its id not found yet: no Discord chat until it is. */
export const awaitsDiscord = (p: Pick<Person, 'discordId' | 'discordUsername'>): boolean => !p.discordId && !!cleanUsername(p.discordUsername ?? '')

/**
 * The account with exactly this username. Bots and legacy "name#1234" accounts can share a name with someone else, and
 * a name someone gave up can still be seen on two accounts: none then.
 */
export function exactUser<U extends Pick<ChannelUser, 'id' | 'username' | 'discriminator' | 'bot'>>(users: Iterable<U>, username: string): U | null {
  const hits = [...users].filter((u) => sameUsername(u.username, username) && !u.bot && (!u.discriminator || u.discriminator === '0'))
  return hits.length && hits.every((u) => u.id === hits[0]!.id) ? hits[0]! : null
}

/**
 * The account a typed Discord name stands for (`@x` or `x`, any case): exactly that username (exactUser), else the one
 * account whose display name is exactly that. Two accounts with that display name: none (never a guess).
 */
export function matchDiscordUser<U extends Pick<ChannelUser, 'id' | 'username' | 'globalName' | 'discriminator' | 'bot'>>(users: Iterable<U>, typed: string): U | null {
  const all = [...users]
  const byName = exactUser(all, typed)
  if (byName) return byName
  const q = cleanUsername(typed).toLowerCase()
  if (!q) return null
  const hits = all.filter((u) => !u.bot && (u.globalName ?? '').trim().toLowerCase() === q)
  return hits.length && hits.every((u) => u.id === hits[0]!.id) ? hits[0]! : null
}

/** `p` without what was read from their Discord account (it's another account now); read again at the next pass. */
export function dropDiscordProfile(p: Person): Person {
  const { avatar: _a, displayName: _d, profileAt: _p, ...rest } = p
  return rest
}

/** What search looks at: names, identifiers and notes, theirs and their linked people's (lowercase). */
export function searchText(p: Person): string {
  const one = (x: Person): string[] => [x.name, x.displayName ?? '', x.discordUsername ?? '', x.discordId, x.email ?? '', x.whatsapp ?? '', x.instagramUsername ?? '', x.tiktok ?? '', x.notes ?? '', ...(x.identities ?? []).flatMap((i) => [i.value, i.username ?? '', i.displayName ?? '']), ...(x.links ?? []).flatMap((l) => one(l.person))]
  return one(p).filter(Boolean).join('\n').toLowerCase()
}

export function matchesQuery(p: Person, q: string): boolean {
  const needle = q.trim().toLowerCase().replace(/^@/, '')
  if (!needle) return true
  const hay = searchText(p)
  return needle.split(/\s+/).every((w) => hay.includes(w))
}

const CDN = 'https://cdn.discordapp.com'

/** The person's Discord avatar (their own or Discord's default one), or undefined without a Discord id. */
export function avatarUrl(p: { discordId?: string; id?: string; avatar?: string | null }, size = 128): string | undefined {
  const id = p.discordId ?? p.id
  if (!id || !isDiscordId(id)) return undefined
  if (p.avatar) return `${CDN}/avatars/${id}/${p.avatar}.${p.avatar.startsWith('a_') ? 'gif' : 'png'}?size=${size}`
  if (p.avatar === null) return defaultAvatar(id)
  return undefined
}

/** The person's WhatsApp number (default identity, else one of their per-section ones). */
export const whatsappOf = (p: Person): string | undefined => p.whatsapp || p.identities?.find((i) => i.kind === 'whatsapp')?.value || undefined

/** Every email address of a person (default + per-section Gmail identities). */
export const emailsOf = (p: Person): string[] => [...new Set([...(p.email ? [p.email] : []), ...(p.identities ?? []).filter((i) => i.kind === 'gmail').map((i) => i.value)])]

/** Photos are looked up weekly, and again once Google contacts are granted. */
/** Lookups before this missed Google profile photos (only "other contacts" letter tiles were read). */
const PHOTO_PROFILE_FIX = Date.parse('2026-11-25T15:00:00Z')

export function photoStale(p: Person, contacts: boolean, now = Date.now()): boolean {
  if (!emailsOf(p).length) return false
  if (!p.photoAt) return true
  if (contacts && !p.photoFull) return true
  const at = Date.parse(p.photoAt)
  if (!p.photo && at < PHOTO_PROFILE_FIX) return true
  return now - at > (p.photo ? 7 : 1) * 24 * 3600_000 // no photo yet: try again daily
}

export function applyPhoto(p: Person, photo: string | undefined, contacts: boolean, at: string): Person {
  const next: Person = { ...p, photoAt: at, photoFull: contacts }
  if (photo) next.photo = photo
  else delete next.photo
  return next
}

/** The saved profiles a picture is read from, in order: the first YouTube, then the first TikTok. */
export function socialPhotoSources(p: Pick<Person, 'socials'>): SocialTarget[] {
  const ts = (p.socials ?? []).map((u) => parseSocialUrl(u)).filter((t): t is SocialTarget => !!t)
  return (['youtube', 'tiktok'] as const).map((pl) => ts.find((t) => t.platform === pl)).filter((t): t is SocialTarget => !!t)
}

/** Which profiles a read covered (changes when they add or remove a YouTube / TikTok profile). */
export const socialPhotoKey = (p: Pick<Person, 'socials'>) => socialPhotoSources(p).map((t) => t.url).join(' ')

/**
 * Whether their social picture should be read again: never read, a day old (TikTok's signed URLs
 * expire), their YouTube / TikTok profiles changed since, or still set after those were removed.
 */
export function socialPhotoStale(p: Person, now = Date.now()): boolean {
  const key = socialPhotoKey(p)
  if (!key) return !!(p.socialPhoto || p.socialPhotoAt || p.socialPhotoOf)
  if (!p.socialPhotoAt || p.socialPhotoOf !== key) return true
  // expired since it was read: read again. One the profile gave already expired (TikTok's page can keep an old one for
  // days) waits the day like any other: read again at once it came back the same, every few seconds, forever (each
  // read saved data.json and moved the state's rev, and the phone downloaded every person again)
  const at = Date.parse(p.socialPhotoAt)
  if (signedUrlExpired(p.socialPhoto, now) && !signedUrlExpired(p.socialPhoto, at - 1)) return true
  return !(now - at < 24 * 3600_000)
}

/** A signed CDN URL (TikTok's `x-expires`, seconds) past its expiry: the CDN answers 403. */
export function signedUrlExpired(url: string | undefined, now = Date.now()): boolean {
  const m = url ? /[?&]x-expires=(\d+)/.exec(url) : null
  return !!m && Number(m[1]) * 1000 <= now
}

/** Stores a read (the picture, or none when no profile had one); clears it when they have no profiles left. */
export function applySocialPhoto(p: Person, photo: string | null | undefined, at: string): Person {
  const next: Person = { ...p }
  delete next.socialPhoto; delete next.socialPhotoAt; delete next.socialPhotoOf
  const key = socialPhotoKey(p)
  if (!key) return next
  next.socialPhotoAt = at
  next.socialPhotoOf = key
  if (photo && /^https:\/\//.test(photo)) next.socialPhoto = photo
  return next
}

export function defaultAvatar(id: string): string {
  let n = 0
  try { n = Number((BigInt(id) >> 22n) % 6n) } catch { n = 0 }
  return `${CDN}/embed/avatars/${n}.png`
}

export const personLabel = (p: Person) => p.name || p.displayName || p.discordUsername || p.email || (p.instagramUsername ? `@${p.instagramUsername}` : '') || p.discordId || 'No name'

export const isEmail = (s: string) => /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/.test(s.trim())

/** Profile fields from a Discord user; returns the same person when nothing changed. */
export function applyDiscordUser(p: Person, u: ChannelUser, now = new Date().toISOString()): Person {
  const next: Person = { ...p, discordId: p.discordId || u.id, avatar: u.avatar ?? null, profileAt: now }
  const uname = u.username || p.discordUsername
  if (uname) next.discordUsername = uname
  if (u.globalName) next.displayName = u.globalName
  else delete next.displayName
  if (!next.name) next.name = u.globalName || u.username
  const same = p.discordId === next.discordId && p.discordUsername === next.discordUsername && p.avatar === next.avatar && p.displayName === next.displayName && p.name === next.name
  if (same) return p.profileAt && Date.parse(now) - Date.parse(p.profileAt) < 3600_000 ? p : { ...p, profileAt: now }
  return { ...next, updatedAt: now }
}

/** Profiles older than this get refreshed from Discord. */
export const PROFILE_STALE_MS = 24 * 3600_000

export function staleProfiles(people: Person[], now = Date.now()): Person[] {
  return people.filter((p) => (p.discordId || p.discordUsername) && (!p.profileAt || now - Date.parse(p.profileAt) > PROFILE_STALE_MS))
}

/** A sidebar view: a store or a list. */
export type Scope = { kind: 'all' } | { kind: 'store'; id: string } | { kind: 'list'; id: string }

export function inScope(p: Person, s: Scope): boolean {
  if (s.kind === 'all') return true
  return s.kind === 'store' ? p.storeIds.includes(s.id) : p.listIds.includes(s.id)
}

/** Adds a person to a store or list (no-op when already in it). */
export function joinScope(p: Person, s: Scope, at = new Date().toISOString()): Person {
  if (s.kind === 'all' || inScope(p, s)) return p
  if (s.kind === 'store') return { ...p, storeIds: [...p.storeIds, s.id], updatedAt: at }
  // joining SpokPay: a Lead (spokpay-group.ts), whatever they were the last time they were there
  const n: Person = { ...p, listIds: [...p.listIds, s.id], updatedAt: at }
  if (s.id === 'spokpay') delete n.spokpayGroup
  return n
}

/** A new person from a Discord user (lookup result). */
export function personFromDiscord(u: ChannelUser, id: string, now = new Date().toISOString()): Person {
  const p: Person = { id, name: u.globalName || u.username, discordId: u.id, discordUsername: u.username, avatar: u.avatar ?? null, profileAt: now, storeIds: [], listIds: [], createdAt: now, updatedAt: now }
  if (u.globalName) p.displayName = u.globalName
  return p
}

/** A TikTok username as kept: lowercase, no @ (letters, digits, _ and ., 2 to 24). */
export const TIKTOK_USER = /^[a-z0-9._]{2,24}$/

/** A typed @username or TikTok profile link (tiktok.com/@name) as kept, or '' when it isn't one. */
export function normTiktok(s: string | null | undefined): string {
  const raw = String(s ?? '').trim()
  const fromLink = /(?:^|\/\/|\.)tiktok\.com\/@([^/?#\s]+)/i.exec(raw)?.[1]
  const u = (fromLink ?? raw).replace(/^@+/, '').toLowerCase()
  return TIKTOK_USER.test(u) ? u : ''
}

/** The @username of the first TikTok profile among a person's social links ('' none): who they are on TikTok when
 *  no other was set. */
export function tiktokFromSocials(socials: readonly string[] | undefined): string {
  for (const s of socials ?? []) {
    if (!/tiktok\.com\/@/i.test(s)) continue
    const u = normTiktok(s)
    if (u) return u
  }
  return ''
}

/** An Instagram username as kept: lowercase, no @ (letters, digits, _ and ., up to 30, not digits alone: those are
 *  Instagram's user ids). */
export const INSTAGRAM_USER = /^(?!\d+$)[a-z0-9._]{1,30}$/

/** A typed @username or Instagram profile link (instagram.com/name) as kept, or '' when it isn't one. */
export function normInstagram(s: string | null | undefined): string {
  const raw = String(s ?? '').trim()
  if (/instagram\.com|instagr\.am/i.test(raw)) {
    const t = parseSocialUrl(raw)
    return t?.platform === 'instagram' && INSTAGRAM_USER.test(t.value) ? t.value : ''
  }
  const u = raw.replace(/^@+/, '').toLowerCase()
  return INSTAGRAM_USER.test(u) ? u : ''
}

/** The @username of the first Instagram profile among a person's social links ('' none): who they are on Instagram
 *  when no other was set. */
export function instagramFromSocials(socials: readonly string[] | undefined): string {
  for (const s of socials ?? []) {
    if (!/instagram\.com|instagr\.am/i.test(s)) continue
    const u = normInstagram(s)
    if (u) return u
  }
  return ''
}
