// Ported from Person Hub's src/lib/spokpay.test.ts (what the UI needs about SpokPay).
import { describe, expect, it } from "bun:test";
import type { Person, Store } from "../src/model/types.ts";
import { type OwnerStore, SpokpayError } from "../src/spokpay-core.ts";
import { agentImageFile, pickAgentImages, discordUsernames, draftImages, draftPrompt, imageTags, knownStores, localDraft, moveWords, parseDraft, parseReplyDraft, partLabel, pickSpokpayProject, pickStore, resolveStore, spError, SPOKPAY_CHECKOUT, STATUS, STATUS_MOVES } from "../src/spokpay-view.ts";

const person = (p: Partial<Person> = {}): Person => ({ id: 'p1', name: 'Lua', discordId: '1', discordUsername: 'Horizon.A', storeIds: [], listIds: ['spokpay'], createdAt: '', updatedAt: '', ...p })
const stores: Store[] = [{ id: 's1', name: 'Shark Store', ownerId: 'p1' }, { id: 's2', name: 'Other' }]
const crm = (slug: string, role = 'owner', state: OwnerStore['state'] = 'open'): OwnerStore => ({ slug, name: slug, state, role, contact: 'C-1' })

describe('which SpokPay store a person is', () => {
  it('a store remembered for the person wins', () => {
    const r = resolveStore(person(), { stores }, { people: { p1: 'shark-store' }, stores: { s1: 'x-store' } }, [crm('a'), crm('b')])
    expect(r).toMatchObject({ slug: 'shark-store', source: 'person' })
  })
  it('then the one remembered for their Person Hub store', () => {
    expect(resolveStore(person(), { stores }, { people: {}, stores: { s1: 'x-store' } })).toMatchObject({ slug: 'x-store', source: 'store' })
  })
  it('then the CRM: one store → it; several → the one they own; else pick', () => {
    expect(resolveStore(person(), { stores: [] }, null, [crm('only')])).toMatchObject({ slug: 'only', source: 'crm' })
    expect(resolveStore(person(), { stores: [] }, null, [crm('mine'), crm('team', 'team')])).toMatchObject({ slug: 'mine', source: 'crm' })
    const r = resolveStore(person(), { stores: [] }, null, [crm('a'), crm('b')])
    expect(r.slug).toBeNull()
    expect(r.choices.map((c) => c.slug)).toEqual(['a', 'b'])
  })
  it('deleted stores never count', () => {
    expect(resolveStore(person(), { stores: [] }, null, [crm('gone', 'owner', 'deleted'), crm('live')])).toMatchObject({ slug: 'live' })
  })
  it('last, a SpokPay store named exactly like theirs', () => {
    const r = resolveStore(person(), { stores }, null, [], [{ name: 'shark store', slug: 'shark-store', ownerEmail: '', iconUrl: null, frozenAt: null }, { name: 'Sharks', slug: 'sharks', ownerEmail: '', iconUrl: null, frozenAt: null }])
    expect(r).toMatchObject({ slug: 'shark-store', source: 'name' })
  })
  it('nothing known: no store, nothing to guess', () => {
    expect(resolveStore({ ...person(), discordUsername: '' }, { stores: [] }, null)).toEqual({ slug: null, name: '', source: null, choices: [] })
  })
  it('Discord usernames: the SpokPay identity first, folded, deduped', () => {
    const p = person({ identities: [{ kind: 'discord', value: '2', section: 'spokpay', username: '@Spok.One' }, { kind: 'discord', value: '3', section: 'stores', username: 'horizon.a' }] })
    expect(discordUsernames(p)).toEqual(['spok.one', 'horizon.a'])
  })
})

describe('proposals from the agent (Headquarters’ fields)', () => {
  it('reads the last json block: store, category, subject, details, brief, why', () => {
    const reply = 'Aqui:\n```json\n{"store":"Shark-Store","category":"delivery","subject":"Pedido 1234 não entregue","details":"S","brief":{"change":"Ver","where":"Pedido 1234","extra":"x"},"why":"Lua said it twice"}\n```'
    expect(parseDraft(reply)).toEqual({ store: 'shark-store', why: 'Lua said it twice', fields: { category: 'delivery', subject: 'Pedido 1234 não entregue', details: 'S', brief: { change: 'Ver', where: 'Pedido 1234', references: '', deadline: '', outcome: '' } } })
  })
  it('unknown category → website; cut at the limits; needs a subject and details', () => {
    const d = parseDraft(`{"category":"bug","subject":"${'a'.repeat(200)}","summary":"s"}`)!
    expect(d.fields.category).toBe('website')
    expect(d.fields.subject).toHaveLength(120)
    expect(d.fields.details).toBe('s')
    expect(parseDraft('no json here')).toBeNull()
    expect(parseDraft('```json\n{"subject":"only"}\n```')).toBeNull()
  })
  it('images: the [Image #N] numbers the agent names (invalid ones dropped, repeats once); absent when it says nothing', () => {
    const d = (images: string) => parseDraft(`{"subject":"s","details":"d","images":${images}}`)
    expect(d('[1, 2, "3", 2, 0, -1, 1.5, "x", null]')!.images).toEqual([1, 2, 3])
    expect(d('[]')!.images).toEqual([])
    expect(d('"1"')!.images).toBeUndefined()
    expect('images' in parseDraft('{"subject":"s","details":"d"}')!).toBe(false)
  })
  it('the images the agent names are picked with the clicked message\'s, at most 5', () => {
    const im = (url: string, picked = false) => ({ url, name: url, type: '', picked })
    // the card: the clicked message's #1 picked; #2 (an earlier reference) and #3 (unrelated) not
    const card = [im('u1', true), im('u2'), im('u3')]
    const attached = [{ url: 'u1' }, { url: 'u2' }, { url: 'u3' }]
    expect(pickAgentImages(card, attached, [1, 2]).map((i) => i.picked)).toEqual([true, true, false])
    expect(pickAgentImages(card, attached, [2, 9, 0])).toEqual([im('u1', true), im('u2', true), im('u3')])
    expect(pickAgentImages(card, attached, undefined)).toEqual(card)
    expect(pickAgentImages(card, attached, [])).toEqual(card)
    expect(pickAgentImages(card, [], [2])).toEqual(card)
    // the cap: 4 already picked → only the first named one more
    const full = [im('a', true), im('b', true), im('c', true), im('d', true), im('e'), im('f')]
    expect(pickAgentImages(full, [{ url: 'f' }, { url: 'e' }], [1, 2]).map((i) => i.picked)).toEqual([true, true, true, true, true, false])
  })
  it('without Harbor, the message is the proposal', () => {
    expect(localDraft({ content: '\nO banner ficou cortado\nna home' })).toMatchObject({ category: 'website', subject: 'O banner ficou cortado', details: 'O banner ficou cortado\nna home', brief: { change: 'O banner ficou cortado\nna home' } })
  })
  it('reply drafts: {text, why}', () => {
    expect(parseReplyDraft('```json\n{"text":"Pronto, veja","why":"they asked"}\n```')).toEqual({ text: 'Pronto, veja', why: 'they asked' })
    expect(parseReplyDraft('```json\n{"text":"  "}\n```')).toBeNull()
  })
})

describe('status moves (SpokPay’s ADMIN_TRANSITIONS, Headquarters’ words)', () => {
  it('lists only the moves SpokPay takes; finished requests have none', () => {
    expect(STATUS_MOVES.open).toEqual(['working', 'review', 'completed', 'closed'])
    expect(STATUS_MOVES.review).toEqual(['working', 'completed', 'closed'])
    expect(STATUS_MOVES.completed).toEqual([])
    expect(moveWords('review', 'working').label).toBe('Back to working')
    expect(moveWords('open', 'working').label).toBe('Start working')
    expect(STATUS.review.label).toBe('Waiting review')
  })
  it('brief labels follow the category', () => {
    expect(partLabel('website', 'change')).toBe('What to change')
    expect(partLabel('delivery', 'where')).toBe('Where or which order')
  })
})

describe('the Harbor project to draft in', () => {
  const p = (id: string, path?: string, here?: boolean) => ({ id, name: path?.split('/').pop() ?? id, path, here })
  it('only SpokPay checkouts, this PC’s own first', () => {
    expect(pickSpokpayProject([p('crm', '/x/spokpay-crm'), p('mac', '/Users/f/work/spokpay', false), p('mine', SPOKPAY_CHECKOUT, true)])?.id).toBe('mine')
    expect(pickSpokpayProject([p('mac', '/Users/f/work/spokpay', false), p('here', '/srv/spokpay/', true)])?.id).toBe('here')
    expect(pickSpokpayProject([p('mac', '/Users/f/work/spokpay', false)])?.id).toBe('mac')
    expect(pickSpokpayProject([p('agents', '/x/spokpay-agents'), p('creators', '/x/creators')])).toBeNull()
  })
})

describe('errors', () => {
  it('splits SpokPay’s code from the message', () => {
    expect(spError(new Error('[NOT_AUTHORIZED] This SpokPay API key lacks site-requests:open'))).toEqual({ code: 'NOT_AUTHORIZED', message: 'This SpokPay API key lacks site-requests:open' })
    expect(spError(new SpokpayError(403, 'NOT_AUTHORIZED', 'lacks x'))).toEqual({ code: 'NOT_AUTHORIZED', message: 'lacks x' })
    expect(spError(new Error('PC offline'))).toEqual({ code: '', message: 'PC offline' })
  })
})

describe('the store a drafted site request goes to', () => {
  const larp = { slug: 'larpstore', name: 'Larp Store' }
  const crmList = [{ slug: 'a', name: 'A' }, { slug: 'b', name: 'B' }]
  it('a store the agent picked from the known list wins', () => {
    expect(pickStore('b', knownStores(crmList, larp), larp)).toEqual({ slug: 'b', name: 'B' })
    expect(pickStore('larpstore', knownStores([], larp), larp)).toEqual(larp)
  })
  it("a guessed slug never beats the remembered store (ufloop: 'larpbux' vs larpstore)", () => {
    expect(pickStore('larpbux', knownStores([], larp), larp)).toEqual(larp)
    expect(pickStore('', knownStores(crmList, larp), larp)).toEqual(larp)
  })
  it('without a known store, the guess; else none', () => {
    expect(pickStore('larpbux', [], null)).toEqual({ slug: 'larpbux', name: 'larpbux' })
    expect(pickStore('Not a slug!', [], null)).toBeNull()
  })
  it('the agent is told the remembered store, once', () => {
    expect(knownStores(crmList, larp)).toEqual([larp, ...crmList])
    expect(knownStores([larp], larp)).toEqual([larp])
    expect(knownStores(crmList, null)).toEqual(crmList)
  })
})

describe("the chat's images for the drafting agent", () => {
  const img = (name: string, url = name, type?: string) => ({ name, url, ...(type ? { type } : {}) });
  it("names files the agent reads as images", () => {
    expect(agentImageFile("Screenshot 2026-12-01.PNG")).toBe("Screenshot_2026-12-01.PNG");
    expect(agentImageFile("image", "image/jpeg")).toBe("image.jpg");
    expect(agentImageFile("foto.webp")).toBe("foto.webp");
    expect(agentImageFile("IMG_1.heic", "image/heic")).toBeNull();
    expect(agentImageFile("logo.svg", "image/svg+xml")).toBeNull();
    expect(agentImageFile("../../etc/x.png")).toBe("x.png");
  });
  it("the clicked message's first, then the conversation's newest first, each once, at most the cap", () => {
    const m = { id: "m", attachments: [img("a.png"), img("b.jpg"), img("doc.pdf", "d", "application/pdf")] };
    const recent = [
      { id: "r1", attachments: [img("old.png")] },
      { id: "v", voice: true, attachments: [img("voice.ogg", "v", "audio/ogg")] },
      { id: "r2", attachments: [img("new.png"), img("a.png")] },
      m,
    ];
    expect(draftImages(m, recent).map((i) => [i.messageId, i.name])).toEqual([["m", "a.png"], ["m", "b.jpg"], ["r2", "new.png"], ["r1", "old.png"]]);
    expect(draftImages(m, recent, 3).map((i) => i.name)).toEqual(["a.png", "b.jpg", "new.png"]);
    const many = { id: "x", attachments: Array.from({ length: 12 }, (_, i) => img(`s${i}.png`)) };
    expect(draftImages(many, [])).toHaveLength(8);
  });
  it("each image is tied to its message's line in the prompt, numbered as attached", () => {
    const tags = imageTags([{ messageId: "m", name: "a.png" }, { messageId: "r2", name: "new.png" }, { messageId: "m", name: "b.jpg" }]);
    expect(tags.get("m")).toEqual(["[Image #1] a.png", "[Image #3] b.jpg"]);
    const text = draftPrompt({
      person: "Larp",
      handle: "larp",
      stores: [],
      message: { from: "Larp", text: "tipo esse banner", at: "2026-11-27 17:07", images: ["a.png", "b.jpg", "c.png"], attached: tags.get("m")! },
      recent: [{ from: "Larp", text: "(1 attachment(s))", at: "2026-11-27 17:05", attached: tags.get("r2")! }, { from: "SpokPay (Fagner)", text: "oi", at: "2026-11-27 17:06" }],
    });
    expect(text).toContain("[2026-11-27 17:07] Larp: tipo esse banner ([Image #1] a.png, [Image #3] b.jpg)\n(more images in it, not attached: c.png)");
    expect(text).toContain("[2026-11-27 17:05] Larp: (1 attachment(s)) ([Image #2] new.png)\n[2026-11-27 17:06] SpokPay (Fagner): oi\n");
    expect(text).toContain("each named [Image #N] after the message it came from");
    expect(text).toContain('images: the [Image #N] numbers of the pictures that show what is asked');
    expect(text).toContain('"images":[1],"why":""}');
  });
  it("without attached images the prompt only names them", () => {
    const text = draftPrompt({ person: "Larp", handle: "", stores: [], message: { from: "Larp", text: "x", at: "t", images: ["a.png"] }, recent: [] });
    expect(text).toContain("[t] Larp: x\n(images in it, not attached: a.png)");
    expect(text).not.toContain("[Image #");
    expect(text).not.toContain('"images"');
  });
});
