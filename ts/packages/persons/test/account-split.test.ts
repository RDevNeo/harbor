import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PersonsRoutes } from '../src/routes.ts'
import { PersonsService } from '../src/service.ts'

const DC = '222222222222222222'
const WA = '5511987654321'
const T0 = '2026-11-20T10:00:00.000Z'
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

/** Yagas, reached by two of Hub's Discord accounts ("stores" and "dc2", each its own DM with them) and on WhatsApp. */
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'hub-split-'))
  dirs.push(dir)
  writeFileSync(join(dir, 'data.json'), JSON.stringify({
    version: 7, updatedAt: T0, readSince: T0,
    stores: [{ id: 's1', name: 'Loja', ownerId: 'py' }],
    lists: [{ id: 'creators', name: 'Creators', accountId: 'gmail' }, { id: 'spokpay', name: 'SpokPay', accountId: 'spokpay' }],
    people: [{ id: 'py', name: 'Yagas', discordId: DC, whatsapp: WA, storeIds: ['s1'], listIds: [], createdAt: T0, updatedAt: T0, seen: { [`stores:${DC}`]: '2026-11-24T10:00:00.000Z', [`dc2:${DC}`]: '2026-11-24T10:00:00.000Z', [`wa1:${WA}`]: '2026-11-25T09:00:00.000Z' } }],
  }))
  writeFileSync(join(dir, 'connections.json'), JSON.stringify({ version: 1, connections: [{ id: 'stores', kind: 'discord', section: 'stores' }, { id: 'dc2', kind: 'discord', section: 'stores' }, { id: 'wa1', kind: 'whatsapp', section: 'stores' }] }))
  const m = (id: string, at: string, fromMe: boolean) => ({ id, channelId: 'c', authorId: fromMe ? 'me' : 'them', fromMe, content: id, timestamp: at })
  // Igor's DM ("stores"): one of his, then one of theirs not seen yet; Fagner's ("dc2"): one of theirs (seen), one of his
  writeFileSync(join(dir, 'discord-cache.json'), JSON.stringify({ conversations: { [DC]: { channelId: 'dm1', messages: [m('100', '2026-11-23T10:00:00.000Z', true), m('101', '2026-11-26T10:00:00.000Z', false)] } } }))
  writeFileSync(join(dir, 'discord-cache-dc2.json'), JSON.stringify({ conversations: { [DC]: { channelId: 'dm2', messages: [m('200', '2026-11-24T09:00:00.000Z', false), m('201', '2026-11-24T11:00:00.000Z', true)] } } }))
  mkdirSync(join(dir, 'whatsapp-wa1'))
  writeFileSync(join(dir, 'whatsapp-wa1', 'chats.json'), JSON.stringify({ version: 1, chats: { [WA]: [m('W1', '2026-11-25T09:00:00.000Z', false)] } }))
  const s = new PersonsService({ dir, offline: true, offlineConnected: true })
  await s.start()
  const r = new PersonsRoutes(s)
  const call = async (method: string, path: string, body: unknown = null, query: [string, string][] = []) => (await r.route({ method, path: ['v1', 'persons', ...path.split('/')], query, body }))!
  const chat = async (account: string) => (await call('GET', 'chat/py', null, [['section', 'stores'], ['account', account]])).body as Record<string, any>
  return { s, call, chat }
}

describe('two of Hub\'s Discord accounts with the same person: two conversations', () => {
  it('the timeline is the picked account\'s DM (with their WhatsApp), never the other account\'s', async () => {
    const { s, chat } = await setup()
    const fagner = await chat(`dc2:${DC}`)
    expect(fagner.account.id).toBe(`dc2:${DC}`)
    expect(fagner.messages.map((x: any) => x.id)).toEqual(['200', '201', 'W1'])
    expect(fagner.shown.sort()).toEqual([`dc2:${DC}`, `wa1:${WA}`])
    // the picker still offers every account, and says the other one's unread message
    expect(fagner.accounts.map((a: any) => [a.id, a.unread]).sort()).toEqual([[`dc2:${DC}`, 0], [`stores:${DC}`, 1], [`wa1:${WA}`, 0]])
    // nothing unread in Fagner's timeline: no unread line
    expect(fagner.unread).toBe(0)
    expect(fagner.unreadFrom).toBeNull()

    const igor = await chat(`stores:${DC}`)
    expect(igor.messages.map((x: any) => x.id)).toEqual(['100', 'W1', '101'])
    expect(igor.unread).toBe(1)
    expect(igor.unreadFrom).toBe('101')
    // the channel marks still tell Discord from WhatsApp
    expect(igor.messages.map((x: any) => x.channel.kind)).toEqual(['discord', 'whatsapp', 'discord'])
    await s.stop()
  })

  it('read marks only the chats shown: the other account\'s DM stays unread', async () => {
    const { s, call, chat } = await setup()
    await call('POST', 'chat/py/read', { section: 'stores', account: `dc2:${DC}` })
    expect((await chat(`dc2:${DC}`)).accounts.find((a: any) => a.id === `stores:${DC}`).unread).toBe(1)
    expect((await chat(`stores:${DC}`)).unreadFrom).toBe('101')
    await call('POST', 'chat/py/read', { section: 'stores', account: `stores:${DC}` })
    expect((await chat(`stores:${DC}`)).unreadFrom).toBeNull()
    expect(s.rowInfo(s.person('py')!, 'stores').unread).toBe(0)
    await s.stop()
  })
})
