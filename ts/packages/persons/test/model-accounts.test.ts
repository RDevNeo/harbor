import { describe, expect, it } from 'bun:test'
import { allPeers, channelsFor, normPhone, normWhatsApp, phoneVariants, peerOf, personSections, sectionOfScope, seenKey, shownChats, storeChats, validPeer, type ConnMeta } from '../src/model/accounts.ts'
import type { Person } from '../src/model/types.ts'

const p = (over: Partial<Person> = {}): Person => ({ id: 'p', name: 'P', discordId: '', storeIds: [], listIds: [], createdAt: '', updatedAt: '', ...over })
const conns: ConnMeta[] = [
  { id: 'stores', kind: 'discord', section: 'stores' },
  { id: 'stores-wa', kind: 'whatsapp', section: 'stores' },
  { id: 'gmail', kind: 'gmail', section: 'creators' },
  { id: 'spokpay', kind: 'discord', section: 'spokpay' },
]

describe('channels per section', () => {
  it('knows who a person is on each kind of channel', () => {
    const x = p({ discordId: '581633588764606504', email: 'Ana@X.com', whatsapp: '5511912345678' })
    expect(peerOf(x, 'discord')).toBe('581633588764606504')
    expect(peerOf(x, 'gmail')).toBe('ana@x.com')
    expect(peerOf(x, 'whatsapp')).toBe('5511912345678')
    expect(validPeer('whatsapp', '5511912345678')).toBe(true)
    expect(validPeer('whatsapp', '123')).toBe(false)
    expect(normPhone('+55 (11) 91234-5678')).toBe('5511912345678')
    expect(normPhone('12')).toBe('')
  })

  it('maps views and people to sections', () => {
    expect(sectionOfScope({ kind: 'all' })).toBeNull()
    expect(sectionOfScope({ kind: 'store', id: 's1' })).toBe('stores')
    expect(sectionOfScope({ kind: 'list', id: 'spokpay' })).toBe('spokpay')
    expect(personSections(p({ storeIds: ['s1'], listIds: ['creators', 'x'] }))).toEqual(['stores', 'creators'])
  })

  it('offers the section’s connected channels the person has an identifier for', () => {
    const both = p({ storeIds: ['s1'], listIds: ['creators'], discordId: '581633588764606504', whatsapp: '5511912345678', email: 'a@b.co' })
    expect(channelsFor(both, conns, 'stores').map((c) => c.id)).toEqual(['stores', 'stores-wa'])
    expect(channelsFor(both, conns, 'creators').map((c) => c.id)).toEqual(['gmail'])
    // from All people: every section of theirs
    expect(channelsFor(both, conns, null).map((c) => c.id)).toEqual(['stores', 'stores-wa', 'gmail'])
    // no identifier, no channel
    expect(channelsFor(p({ storeIds: ['s1'], discordId: '581633588764606504' }), conns, 'stores').map((c) => c.id)).toEqual(['stores'])
    expect(channelsFor(p({ listIds: ['spokpay'] }), conns, 'spokpay')).toEqual([])
  })
})

describe('identities per section', () => {
  const x = p({ storeIds: ['s1'], listIds: ['spokpay'], discordId: '581633588764606504', identities: [{ kind: 'discord', value: '1478584833310457920', section: 'spokpay' }] })
  it('uses the section’s identity, else the default', () => {
    expect(peerOf(x, 'discord', 'spokpay')).toBe('1478584833310457920')
    expect(peerOf(x, 'discord', 'stores')).toBe('581633588764606504')
    expect(peerOf(x, 'discord')).toBe('581633588764606504')
    expect(allPeers(x, 'discord')).toEqual(['581633588764606504', '1478584833310457920'])
  })
  it('offers each section’s channel with its own identity', () => {
    expect(channelsFor(x, conns, 'spokpay').map((c) => c.id)).toEqual(['spokpay'])
    expect(channelsFor(p({ listIds: ['spokpay'], identities: [{ kind: 'discord', value: '1478584833310457920', section: 'spokpay' }] }), conns, 'spokpay').map((c) => c.id)).toEqual(['spokpay'])
    expect(seenKey('spokpay', '1478584833310457920')).toBe('spokpay:1478584833310457920')
  })

  it('normalizes typed WhatsApp numbers (Brazil: 55 and the 9th digit)', () => {
    expect(normWhatsApp('+55 11 91234-5678')).toBe('5511912345678')
    expect(normWhatsApp('(11) 91234-5678')).toBe('5511912345678')
    expect(normWhatsApp('011 91234-5678')).toBe('5511912345678')
    expect(normWhatsApp('+55 31 8765-4321')).toBe('5531987654321')
    expect(normWhatsApp('11 3456-7890')).toBe('551134567890')
    expect(normWhatsApp('+1 415 555 1234')).toBe('14155551234')
    expect(normWhatsApp('+44 7700 900123')).toBe('447700900123')
    expect(normWhatsApp('12')).toBe('')
    expect(phoneVariants('5531987654321')).toEqual(['5531987654321', '553187654321'])
    expect(phoneVariants('551134567890')).toEqual(['551134567890'])
    expect(phoneVariants('14155551234')).toEqual(['14155551234'])
  })
})

describe('storeChats: what a person\'s stores chose', () => {
  const chat = (id: string, kind: ConnMeta['kind']) => ({ conn: { id, kind, section: 'stores' as const }, peer: 'x' })
  const all = [chat('d1', 'discord'), chat('d2', 'discord'), chat('w1', 'whatsapp')]
  const choice = (m: Record<string, Record<string, { ids: string[]; default: string | null }>>) => (s: string, k: string) => m[s]?.[k] ?? { ids: [], default: null }
  it('a kind a store chose: only its accounts, its default preferred; the other kinds as before', () => {
    const r = storeChats(p({ storeIds: ['s1'] }), all, choice({ s1: { discord: { ids: ['d2'], default: 'd2' } } }))
    expect(r.chats.map((c) => c.conn.id)).toEqual(['d2', 'w1'])
    expect(r.preferred).toBe('d2')
  })
  it('no store chose anything: every chat, as before', () => {
    expect(storeChats(p({ storeIds: ['s1'] }), all, choice({})).chats.length).toBe(3)
    expect(storeChats(p(), all, choice({ s1: { discord: { ids: ['d2'], default: 'd2' } } })).chats.length).toBe(3)
  })
  it('two stores: what either chose; defaults that differ prefer none', () => {
    const r = storeChats(p({ storeIds: ['s1', 's2'] }), all, choice({ s1: { discord: { ids: ['d1'], default: 'd1' } }, s2: { discord: { ids: ['d2'], default: 'd2' } } }))
    expect(r.chats.map((c) => c.conn.id)).toEqual(['d1', 'd2', 'w1'])
    expect(r.preferred).toBeNull()
  })
  it('an account a store chose that the person has no chat on is never put in place of one', () => {
    expect(storeChats(p({ storeIds: ['s1'] }), all, choice({ s1: { discord: { ids: ['d9'], default: 'd9' } } })).chats.map((c) => c.conn.id)).toEqual(['w1'])
  })
})

describe('shownChats: one account per service in the timeline', () => {
  const chat = (id: string, kind: ConnMeta['kind'], peer = 'x') => ({ conn: { id, kind, section: 'stores' as const }, peer })
  const igor = chat('d1', 'discord'), fagner = chat('d2', 'discord'), wa = chat('w1', 'whatsapp'), wa2 = chat('w2', 'whatsapp')
  const ids = (cs: { conn: { id: string }; peer: string }[]) => cs.map((c) => `${c.conn.id}:${c.peer}`)
  it('two Discord accounts with the same person: only the picked one\'s DM, the other services still merged', () => {
    expect(ids(shownChats([igor, fagner, wa], fagner))).toEqual(['d2:x', 'w1:x'])
    expect(ids(shownChats([igor, fagner, wa], igor))).toEqual(['d1:x', 'w1:x'])
  })
  it('another service on two accounts: the first one\'s; picking it switches that service', () => {
    expect(ids(shownChats([igor, wa, wa2], igor))).toEqual(['d1:x', 'w1:x'])
    expect(ids(shownChats([igor, wa, wa2], wa2))).toEqual(['d1:x', 'w2:x'])
  })
  it('one account with two of their identities (a linked person\'s two numbers): both, it\'s one account', () => {
    const other = chat('w1', 'whatsapp', 'y')
    expect(ids(shownChats([wa, other, igor], wa))).toEqual(['w1:x', 'w1:y', 'd1:x'])
  })
  it('every chat on its own account: all of them, as before; none picked: the first account of each service', () => {
    expect(ids(shownChats([igor, wa], wa))).toEqual(['d1:x', 'w1:x'])
    expect(ids(shownChats([igor, fagner, wa], undefined))).toEqual(['d1:x', 'w1:x'])
  })
})

describe('Instagram: who someone is there', () => {
  it('their @username set, else the Instagram profile among their socials, else an older contact\'s user id', () => {
    expect(peerOf(p({ instagramUsername: 'Ana.S' }), 'instagram')).toBe('ana.s')
    expect(peerOf(p({ socials: ['https://www.youtube.com/@ana', 'https://www.instagram.com/Ana.Studio/'] }), 'instagram')).toBe('ana.studio')
    expect(peerOf(p({ instagramUsername: 'ana.s', socials: ['https://www.instagram.com/other/'] }), 'instagram')).toBe('ana.s')
    expect(peerOf(p({ instagram: '4242' }), 'instagram')).toBe('4242')
    expect(peerOf(p({ socials: ['https://www.instagram.com/p/ABC123/'] }), 'instagram')).toBe('')
    expect(peerOf(p(), 'instagram')).toBe('')
  })
  it('a handle or a user id is a peer; nonsense is not; a section with Instagram reaches them by their socials alone', () => {
    expect(validPeer('instagram', 'ana.s')).toBe(true)
    expect(validPeer('instagram', '4242')).toBe(true)
    expect(validPeer('instagram', 'Ana S')).toBe(false)
    expect(validPeer('instagram', '')).toBe(false)
    const ig: ConnMeta = { id: 'creators-ig', kind: 'instagram', section: 'creators' }
    expect(channelsFor(p({ listIds: ['creators'], socials: ['instagram.com/ana.s'] }), [ig], 'creators').map((c) => c.id)).toEqual(['creators-ig'])
    expect(channelsFor(p({ listIds: ['creators'] }), [ig], 'creators')).toEqual([])
    expect(allPeers(p({ instagramUsername: 'ana.s', instagram: '4242' }), 'instagram')).toEqual(['ana.s'])
  })
})
