import { afterEach, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PersonsRoutes } from '../src/routes.ts'
import { PersonsService } from '../src/service.ts'

const DC = '222222222222222222'
const T0 = '2026-11-20T10:00:00.000Z'
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

it('a send the phone repeats with the same client_id (its answer lost on 3G/4G) reaches the person once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-sendonce-'))
  dirs.push(dir)
  writeFileSync(join(dir, 'data.json'), JSON.stringify({
    version: 7, updatedAt: T0, readSince: T0, stores: [], lists: [],
    people: [{ id: 'py', name: 'Yagas', discordId: DC, storeIds: [], listIds: [], createdAt: T0, updatedAt: T0 }],
  }))
  writeFileSync(join(dir, 'connections.json'), JSON.stringify({ version: 1, connections: [{ id: 'stores', kind: 'discord', section: 'stores' }] }))
  writeFileSync(join(dir, 'discord-cache.json'), JSON.stringify({ conversations: { [DC]: { channelId: 'dm1', messages: [] } } }))
  const s = new PersonsService({ dir, offline: true, offlineConnected: true })
  await s.start()
  const sent: string[] = []
  let answer: Record<string, unknown> = { ok: true }
  ;(s as unknown as { send: (...a: unknown[]) => Promise<unknown> }).send = async (_p: unknown, _c: unknown, text: unknown) => {
    sent.push(String(text))
    await Bun.sleep(30)
    return answer
  }
  const r = new PersonsRoutes(s)
  const send = async (body: Record<string, unknown>) =>
    (await r.route({ method: 'POST', path: ['v1', 'persons', 'chat', 'py', 'send'], query: [], body: { section: 'stores', account: `stores:${DC}`, ...body } }))!

  // two copies at once, and one after: one send, the same answer for each
  const one = { text: 'oi', client_id: 'cid-aaaaaaaa' }
  const [a, b] = await Promise.all([send(one), send(one)])
  const c = await send(one)
  expect(sent).toEqual(['oi'])
  expect([a.status, b.status, c.status]).toEqual([200, 200, 200])
  expect(c.body).toEqual(a.body)

  // one that didn't go may go again with the same id
  answer = { ok: false, error: 'not friends' }
  expect((await send({ text: 'x', client_id: 'cid-bbbbbbbb' })).body).toMatchObject({ ok: false })
  answer = { ok: true }
  expect((await send({ text: 'x', client_id: 'cid-bbbbbbbb' })).body).toMatchObject({ ok: true })
  expect(sent).toEqual(['oi', 'x', 'x'])

  // without an id (older phones, the window), each goes
  await send({ text: 'y' })
  await send({ text: 'y' })
  expect(sent.filter((t) => t === 'y').length).toBe(2)
  await s.stop()
})
