import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (fn: () => Promise<unknown>) => { void fn() } }))
import { createCowitnessHandlers } from './handlers.js'
import { createCowitnessStore } from './store.js'
import { connectedMembers, createPlumaKeys, grantDoors, memberFromKey, memberKeyIds } from './pluma-keys.js'
import { fakeHost, type M } from '../../test/support/fake-host.js'
import { dncHash } from '../pluma/dnc.js'

const WORDS = { label: 'Your Pluma posts here', line: 'Only your wins.', yes: 'Yes, my Pluma posts' }
const KINDS = ['shipped', 'freed', 'codified']
const ENV = { PLUMA_DNC_HASHES: dncHash('zed quill') }
const SITE = 'https://app.example.com'
let who: M | null = 'ana'

function setup(o: { members?: M[]; people?: M[]; appMember?: M | null } = {}) {
  const pluma = {
    ...(o.appMember !== undefined ? { member: async () => o.appMember } : {}),
    switches: { kinds: KINDS, words: WORDS, postingDefault: false },
    collection: 'pl', env: ENV, proof: 'picture',
    pairUrl: (c: string) => `${SITE}/cowitness/settings?pair=${c}`,
    ...(o.members ? { members: o.members } : {}),
  }
  const { host, f } = fakeHost({ features: { plumaPosts: true }, pluma: pluma as never })
  host.member = vi.fn(async () => who) as never
  if (o.people) host.people = async () => o.people!.map((key) => ({ key, role: 'both' as const }))
  const h = createCowitnessHandlers(host, createCowitnessStore(host))
  return { host, f, h }
}
const json = (path: string, body: unknown, key?: string, method = 'POST') => new Request(`${SITE}/api/snaps/${path}`, {
  method, body: JSON.stringify(body), headers: key ? { authorization: `Bearer ${key}` } : {},
})
const bare = (path: string, key?: string) => new Request(`${SITE}/api/snaps/${path}`, { headers: key ? { authorization: `Bearer ${key}` } : {} })
const yes = (pair: string) => json('pluma/settings', { posting: true, consent: WORDS.label, pair })

async function started(h: ReturnType<typeof setup>['h'], mac = 'Studio') {
  const r = await h.agent.pluma.pair.start.POST(json('agent/pluma/pair/start', { mac }))
  expect(r.status).toBe(200)
  return (await r.json()) as { deviceCode: string; userCode: string; url: string; expiresIn: number; interval: number }
}
const claim = (h: ReturnType<typeof setup>['h'], deviceCode: string) => h.agent.pluma.pair.claim.POST(json('agent/pluma/pair/claim', { deviceCode }))

beforeEach(() => { who = 'ana' })
afterEach(() => { vi.useRealTimers() })

describe('pair start', () => {
  it('answers a device code, a short code, the settings link, ten minutes and five seconds, and keeps only hashes', async () => {
    const { h, f } = setup()
    const s = await started(h)
    expect(s.userCode).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/)
    expect(s.deviceCode).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(s).toMatchObject({ url: `${SITE}/cowitness/settings?pair=${s.userCode}`, expiresIn: 600, interval: 5 })
    const stored = JSON.stringify(f.all('pl'))
    expect(stored).not.toContain(s.deviceCode)
    expect(stored).not.toContain(s.userCode)
    const pairs = Object.entries(f.all('pl')).filter(([k]) => k.startsWith('pair:'))
    expect(pairs).toHaveLength(1)
    const [doc] = pairs
    expect(doc[0]).toMatch(/^pair:[0-9a-f]{64}$/)
    expect(doc[1]).toMatchObject({ mac: 'Studio', approvedBy: null, claimedAt: null })
  })
  it('refuses a sixth code started inside one minute (429)', async () => {
    const { h } = setup()
    for (let i = 0; i < 5; i++) await started(h)
    expect((await h.agent.pluma.pair.start.POST(json('agent/pluma/pair/start', { mac: 'Studio' }))).status).toBe(429)
  })
  it('keeps the start count in one window record a minute, and never reads the pair records to count', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-03T10:07:30Z'))
    const { h, f } = setup()
    await started(h)
    await started(h)
    expect(f.raw('pl', 'start:202612031007')).toMatchObject({ n: 2 })
    for (let i = 0; i < 3; i++) await started(h)
    expect((await h.agent.pluma.pair.start.POST(json('agent/pluma/pair/start', { mac: 'Studio' }))).status).toBe(429)
    vi.setSystemTime(new Date('2026-12-03T10:08:01Z'))
    await started(h)
    expect(f.raw('pl', 'start:202612031008')).toMatchObject({ n: 1 })
  })
  it('lets at most five of twenty starts at once through', async () => {
    const { h } = setup()
    const rs = await Promise.all(Array.from({ length: 20 }, () => h.agent.pluma.pair.start.POST(json('agent/pluma/pair/start', { mac: 'Studio' }))))
    expect(rs.filter((r) => r.status === 200)).toHaveLength(5)
    expect(rs.filter((r) => r.status === 429)).toHaveLength(15)
  })
  it('refuses a body with no Mac name (400)', async () => {
    expect((await setup().h.agent.pluma.pair.start.POST(json('agent/pluma/pair/start', {}))).status).toBe(400)
  })
})

describe('pair claim', () => {
  it('answers 428 pending before the yes', async () => {
    const { h } = setup()
    const s = await started(h)
    const r = await claim(h, s.deviceCode)
    expect(r.status).toBe(428)
    expect(await r.json()).toEqual({ pending: true })
  })
  it('after the yes, claims a key once; a second claim is 401', async () => {
    const { h, f } = setup()
    const s = await started(h)
    const y = await h.pluma.settings.POST(yes(s.userCode))
    expect(y.status).toBe(200)
    const body = await y.json()
    expect(body.paired).toEqual({ mac: 'Studio' })
    expect(body.posting.on).toBe(true)
    const r = await claim(h, s.deviceCode)
    expect(r.status).toBe(200)
    const { key } = (await r.json()) as { key: string }
    expect(key).toMatch(/^cwp1_[A-Za-z0-9]{20}_[A-Za-z0-9_-]{43}$/)
    const keyId = key.split('_')[1]
    expect(f.raw('pl', `key:${keyId}`)).toMatchObject({ kind: 'pluma', by: 'ana', mac: 'Studio', revokedAt: null })
    expect(JSON.stringify(f.all('pl'))).not.toContain(key.split('_').slice(2).join('_'))
    const again = await claim(h, s.deviceCode)
    expect(again.status).toBe(401)
    expect(await again.json()).toEqual({ error: 'this code is not active' })
  })
  it('an expired code is 401 to the claim and 403 to the yes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-03T10:00:00Z'))
    const { h } = setup()
    const s = await started(h)
    vi.setSystemTime(new Date('2026-12-03T10:10:01Z'))
    expect((await claim(h, s.deviceCode)).status).toBe(401)
    expect((await h.pluma.settings.POST(yes(s.userCode))).status).toBe(403)
  })
  it('two claims at once after the yes give exactly one key', async () => {
    const { h, f } = setup()
    const s = await started(h)
    await h.pluma.settings.POST(yes(s.userCode))
    const rs = await Promise.all([claim(h, s.deviceCode), claim(h, s.deviceCode)])
    expect(rs.map((r) => r.status).sort()).toEqual([200, 401])
    expect(Object.keys(f.all('pl')).filter((k) => k.startsWith('key:'))).toHaveLength(1)
  })
  it('an expired code met by a claim is deleted', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-03T10:00:00Z'))
    const { h, f } = setup()
    const s = await started(h)
    vi.setSystemTime(new Date('2026-12-03T10:10:01Z'))
    expect((await claim(h, s.deviceCode)).status).toBe(401)
    expect(Object.keys(f.all('pl')).filter((k) => k.startsWith('pair:'))).toHaveLength(0)
  })
  it('an unknown code is 401', async () => {
    expect((await claim(setup().h, 'x'.repeat(43))).status).toBe(401)
  })
})

describe('the yes with a pair', () => {
  it('does not turn posting on when the code is refused', async () => {
    const { h, f } = setup()
    const r = await h.pluma.settings.POST(yes('ZZZZ-ZZZZ'))
    expect(r.status).toBe(403)
    expect(await r.json()).toEqual({ error: 'this code is not active' })
    expect(f.raw('pl', 'posting:ana')).toBeUndefined()
  })
  it('approves a code once: a second yes on the same code is 403', async () => {
    const { h } = setup()
    const s = await started(h)
    expect((await h.pluma.settings.POST(yes(s.userCode))).status).toBe(200)
    who = 'ben'
    expect((await h.pluma.settings.POST(yes(s.userCode))).status).toBe(403)
  })
  it('approves the live code when an old record carries the same code hash', async () => {
    const { h, f, host } = setup()
    const s = await started(h)
    const [id, live] = Object.entries(f.all('pl')).find(([k]) => k.startsWith('pair:'))!
    // The old record comes first in a read, so taking the first match would take it.
    await host.db().collection('pl').doc(id).delete()
    f.seed('pl', { 'pair:old': { ...live, mac: 'Old', approvedBy: 'ben', expiresAt: '2020-01-01T00:00:00.000Z' }, [id]: live })
    const r = await h.pluma.settings.POST(yes(s.userCode))
    expect(r.status).toBe(200)
    expect((await r.json()).paired).toEqual({ mac: 'Studio' })
  })
  it('a member outside members writes nothing with any change (403)', async () => {
    const { h, f } = setup({ members: ['ana'] })
    who = 'ben'
    for (const b of [{ posting: false }, { kind: 'freed', on: false }, { posting: true, consent: WORDS.label }]) {
      expect((await h.pluma.settings.POST(json('pluma/settings', b))).status).toBe(403)
    }
    expect(f.raw('pl', 'posting:ben')).toBeUndefined()
    expect(f.raw('pl', 'kinds:ben')).toBeUndefined()
  })
  it('a member outside members cannot approve (403), and settings says allowed false', async () => {
    const { h, f } = setup({ members: ['ana'] })
    const s = await started(h)
    who = 'ben'
    expect((await h.pluma.settings.POST(yes(s.userCode))).status).toBe(403)
    expect(f.raw('pl', 'posting:ben')).toBeUndefined()
    expect(await (await h.pluma.settings.GET(bare('pluma/settings'))).json()).toEqual({ allowed: false })
    expect((await claim(h, s.deviceCode)).status).toBe(428)
    who = 'ana'
    const g = await (await h.pluma.settings.GET(bare('pluma/settings'))).json()
    expect(g.allowed).toBe(true)
    expect(g.macs).toEqual([])
  })
})

async function paired(o: Parameters<typeof setup>[0] = {}) {
  const s = setup(o)
  const st = await started(s.h)
  await s.h.pluma.settings.POST(yes(st.userCode))
  const { key } = (await (await claim(s.h, st.deviceCode)).json()) as { key: string }
  return { ...s, key, keyId: key.split('_')[1] }
}
const postBody = (n: string) => ({ kind: 'photo', photoId: `p${n}`, caption: 'a plain line', extra: { key: `k${n}`, kind: 'freed' } })

describe('a pluma key', () => {
  it('files a pluma post as its member, with no app member check at all', async () => {
    const { h, f, key } = await paired()
    const r = await h.agent.pluma.file.POST(json('agent/pluma', postBody('1'), key))
    expect(r.status).toBe(201)
    expect(f.raw('snaps', 'p1')).toMatchObject({ by: 'ana', origin: 'pluma' })
    expect((await h.agent.pluma.check.POST(json('agent/pluma/check', postBody('2'), key))).status).toBe(200)
  })
  it('a wrong secret is 401, and never falls through to the app member check', async () => {
    const { h, key } = await paired({ appMember: 'ben' })
    const bad = `${key.slice(0, -1)}${key.endsWith('A') ? 'B' : 'A'}`
    expect((await h.agent.pluma.file.POST(json('agent/pluma', postBody('1'), bad))).status).toBe(401)
  })
  it('still lets the app member check through when no pluma key is sent', async () => {
    const { h } = await paired({ appMember: 'ana' })
    expect((await h.agent.pluma.file.POST(json('agent/pluma', postBody('1')))).status).toBe(201)
  })
  it('stops working when its member is no longer one of the app people', async () => {
    const s = await paired({ people: ['ana', 'ben'] })
    s.host.people = async () => [{ key: 'ben' as M, role: 'both' as const }]
    expect((await s.h.agent.pluma.file.POST(json('agent/pluma', postBody('1'), s.key))).status).toBe(401)
  })
  it('a revoked key is 401 (revoked from the phone)', async () => {
    const { h, key, keyId } = await paired()
    const d = await h.pluma.macs.DELETE(json('pluma/macs', { id: keyId }, undefined, 'DELETE'))
    expect(d.status).toBe(200)
    expect((await h.agent.pluma.file.POST(json('agent/pluma', postBody('1'), key))).status).toBe(401)
  })
  it('a key revoked by the Mac itself is 401', async () => {
    const { h, key } = await paired()
    expect((await h.agent.pluma.macs.DELETE(json('agent/pluma/macs', {}, key, 'DELETE'))).status).toBe(200)
    expect((await h.agent.pluma.file.POST(json('agent/pluma', postBody('1'), key))).status).toBe(401)
  })
})

describe('a pluma key at the agent ticket door', () => {
  // The app's agent check here vouches for ANY request, so the refusals below are the package's own.
  const withAgent = (host: ReturnType<typeof setup>['host']) => {
    host.agent = {
      member: vi.fn(async () => 'ben' as M),
      photoTicket: vi.fn(async (m: M) => ({ photoId: `t-${m}`, url: 'https://storage.example.com/p' })),
      videoTicket: vi.fn(async (m: M) => ({ photoId: `v-${m}`, videoUrl: 'v', posterUrl: 'p', requiredHeaders: { video: {}, poster: {} } })),
    }
    return createCowitnessHandlers(host, createCowitnessStore(host))
  }
  it('a paired Mac gets a photo ticket as its member and files a pluma post end to end', async () => {
    const { host, f, key } = await paired()
    const h = withAgent(host)
    const t = await h.agent.ticket.POST(json('agent/ticket', { kind: 'photo' }, key))
    expect(t.status).toBe(200)
    const { photoId } = (await t.json()) as { photoId: string }
    expect(photoId).toBe('t-ana')
    expect(host.agent!.photoTicket).toHaveBeenCalledWith('ana')
    expect(host.agent!.member).not.toHaveBeenCalled()
    const r = await h.agent.pluma.file.POST(json('agent/pluma', { kind: 'photo', photoId, caption: 'a plain line', extra: { key: 'k1', kind: 'freed' } }, key))
    expect(r.status).toBe(201)
    expect(f.raw('snaps', photoId)).toMatchObject({ by: 'ana', origin: 'pluma' })
    expect((await h.agent.ticket.POST(json('agent/ticket', { kind: 'video', contentType: 'video/mp4', size: 9 }, key))).status).toBe(200)
  })
  it('a paired Mac whose member has switched posting off gets no photo or video ticket (409 not-on)', async () => {
    const { host, h: base, key } = await paired()
    const h = withAgent(host)
    expect((await base.pluma.settings.POST(json('pluma/settings', { posting: false }))).status).toBe(200)
    for (const b of [{ kind: 'photo' }, { kind: 'video', contentType: 'video/mp4', size: 9 }]) {
      const r = await h.agent.ticket.POST(json('agent/ticket', b, key))
      expect(r.status).toBe(409)
      expect(await r.json()).toEqual({ refused: 'not-on' })
    }
    expect(host.agent!.photoTicket).not.toHaveBeenCalled()
    expect(host.agent!.videoTicket).not.toHaveBeenCalled()
  })
  it('a paired Mac whose member said yes to words that no longer count gets no ticket (409 not-on), until they say yes again', async () => {
    const { host, f, key } = await paired()
    const h = withAgent(host)
    f.seed('pl', { 'posting:ana': { member: 'ana', on: true, at: 't', said: 'older words' } })
    expect((await h.agent.ticket.POST(json('agent/ticket', { kind: 'photo' }, key))).status).toBe(200)
    ;(host.pluma!.switches as { yesTo?: readonly string[] }).yesTo = [WORDS.label]
    const r = await h.agent.ticket.POST(json('agent/ticket', { kind: 'photo' }, key))
    expect(r.status).toBe(409)
    expect(await r.json()).toEqual({ refused: 'not-on' })
    // The yes that comes with pairing another computer is a yes to the current words.
    const st = await started(h)
    expect((await (await h.pluma.settings.POST(yes(st.userCode))).json()).posting.on).toBe(true)
    expect((await h.agent.ticket.POST(json('agent/ticket', { kind: 'photo' }, key))).status).toBe(200)
  })
  it('the same key is 401 for a voice ticket, at the agent file door and at the agent snap door', async () => {
    const { host, key } = await paired()
    const h = withAgent(host)
    expect((await h.agent.ticket.POST(json('agent/ticket', { kind: 'voice', contentType: 'audio/mp4', size: 9, durationSec: 3 }, key))).status).toBe(401)
    expect((await h.agent.file.POST(json('agent', { kind: 'photo', photoId: 't-ana' }, key))).status).toBe(401)
    expect((await h.agent.snap.GET(bare('agent/x', key), { params: Promise.resolve({ id: 'x' }) })).status).toBe(401)
    expect(host.agent!.member).not.toHaveBeenCalled()
  })
  it('a revoked pluma key is 401 at the ticket door, never passed to the app agent check', async () => {
    const { host, key, keyId } = await paired()
    const h = withAgent(host)
    await h.pluma.macs.DELETE(json('pluma/macs', { id: keyId }, undefined, 'DELETE'))
    expect((await h.agent.ticket.POST(json('agent/ticket', { kind: 'photo' }, key))).status).toBe(401)
    expect(host.agent!.member).not.toHaveBeenCalled()
  })
  // With host.agent.pairedKeys the app is asked first. Its own check answers null for a key it does not know, or throws as
  // memberFromKey does for a key without the app's door; both leave the key what it was, a Pluma key.
  it.each([
    ['answers null for', () => async () => null],
    ['refuses, as memberFromKey does,', (host: ReturnType<typeof setup>['host']) => (req: Request) => memberFromKey(host, req, 'post')],
  ])('with pairedKeys, a pluma-only key the app %s still gets its Pluma ticket, and never files a moment', async (_name, check) => {
    const { host, key, h: base } = await paired()
    const h = withAgent(host)
    host.agent!.pairedKeys = true
    host.agent!.member = check(host)
    const t = await h.agent.ticket.POST(json('agent/ticket', { kind: 'photo' }, key))
    expect(t.status).toBe(200)
    expect(await t.json()).toMatchObject({ photoId: 't-ana' })
    expect((await h.agent.ticket.POST(json('agent/ticket', { kind: 'voice', contentType: 'audio/mp4', size: 9, durationSec: 3 }, key))).status).toBe(401)
    expect((await h.agent.file.POST(json('agent', { kind: 'photo', photoId: 't-ana' }, key))).ok).toBe(false)
    expect((await base.pluma.settings.POST(json('pluma/settings', { posting: false }))).status).toBe(200)
    expect((await h.agent.ticket.POST(json('agent/ticket', { kind: 'photo' }, key))).status).toBe(409)
  })
  it('with pairedKeys, a key the app takes gets an ordinary ticket while Pluma posting is off', async () => {
    const { host, key, h: base } = await paired()
    const h = withAgent(host)
    host.agent!.pairedKeys = true
    host.agent!.member = async () => 'ana'
    expect((await base.pluma.settings.POST(json('pluma/settings', { posting: false }))).status).toBe(200)
    const t = await h.agent.ticket.POST(json('agent/ticket', { kind: 'photo' }, key))
    expect(t.status).toBe(200)
    expect(await t.json()).toMatchObject({ photoId: 't-ana' })
    // The switch still governs what goes up as their Pluma.
    expect((await h.agent.pluma.file.POST(json('agent/pluma', postBody('1'), key))).status).toBe(409)
  })
  it('with pairedKeys, a Pluma post filed through the real store is not read back by the key that filed it', async () => {
    const { host, key } = await paired()
    const h = withAgent(host)
    host.agent!.pairedKeys = true
    host.agent!.member = async () => 'ana'
    const { photoId } = (await (await h.agent.ticket.POST(json('agent/ticket', { kind: 'photo' }, key))).json()) as { photoId: string }
    expect((await h.agent.pluma.file.POST(json('agent/pluma', { kind: 'photo', photoId, caption: 'a plain line', extra: { key: 'k1', kind: 'freed' } }, key))).status).toBe(201)
    const read = (k?: string) => h.agent.snap.GET(bare(`agent/${photoId}`, k), { params: Promise.resolve({ id: photoId }) })
    expect((await read()).status).toBe(200)
    expect((await read(key)).status).toBe(404)
  })
  const namedApp = async () => {
    const p = await paired()
    const h = withAgent(p.host)
    Object.assign(p.host.agent!, { pairedKeys: true, namedPosts: true, member: async () => 'ana' })
    const ask = async (path: 'ticket' | 'file' | 'pluma', body: object, key?: string) => {
      const r = await (path === 'ticket' ? h.agent.ticket : path === 'file' ? h.agent.file : h.agent.pluma.file).POST(json('agent', body, key ?? p.key))
      return { status: r.status, body: (await r.json()) as Record<string, unknown> }
    }
    return { ...p, h, ask }
  }
  it('with pairedKeys and namedPosts, a paired key posts once under a name', async () => {
    const { f, key, h, ask } = await namedApp()
    const said = { kind: 'photo', once: 'n'.repeat(32), as: 'ana' }
    const { photoId } = (await ask('ticket', said)).body
    const file = (more = {}) => ask('file', { ...said, photoId, caption: 'Ours', ...more })
    expect(await file({ as: 'ben' })).toMatchObject({ status: 403, body: { refused: 'wrong-member' } })
    expect(f.all('snaps')).toEqual({})
    expect(await file()).toMatchObject({ status: 200, body: { id: 't-ana', by: 'ana', already: false } })
    expect(await file()).toMatchObject({ status: 200, body: { id: 't-ana', already: true } })
    const read = await h.agent.snap.GET(bare(`agent/once?once=${said.once}&as=ana`, key), { params: Promise.resolve({ id: 'once' }) })
    expect(await read.json()).toMatchObject({ state: 'filed', id: 't-ana' })
    expect(await file({ once: undefined })).toMatchObject({ status: 400, body: { refused: 'update-plugin' } })
  })
  it('with namedPosts, a ticket for a Pluma post is asked for by purpose, and only the Pluma door files it', async () => {
    const { f, h, ask } = await namedApp()
    const t = await ask('ticket', { kind: 'photo', purpose: 'pluma' })
    expect(t.status).toBe(200)
    const { photoId } = t.body
    const named = { kind: 'photo', once: 'n'.repeat(32), as: 'ana', photoId, caption: 'Ours' }
    expect((await ask('file', named)).body).toMatchObject({ refused: 'ticket-again' })
    expect((await h.photo.POST(json('photo', { photoId }))).status).toBe(409)
    expect(f.all('snaps')).toEqual({})
    expect(await ask('pluma', { kind: 'photo', photoId, caption: 'a plain line', extra: { key: 'k1', kind: 'freed' } })).toMatchObject({ status: 201, body: { id: 't-ana' } })
    expect(f.raw('snaps', 't-ana')).toMatchObject({ origin: 'pluma' })
  })
  it('with namedPosts, a computer that asks without a purpose, as Supersuit does today, still files its Pluma post and nothing else', async () => {
    const { f, ask } = await namedApp()
    const { status, body: { photoId } } = await ask('ticket', { kind: 'photo', contentType: 'image/png', size: 9 })
    expect(status).toBe(200)
    expect(await ask('file', { kind: 'photo', photoId, caption: 'Ours' })).toMatchObject({ body: { refused: 'update-plugin' } })
    expect((await ask('file', { kind: 'photo', photoId, caption: 'Ours', once: 'n'.repeat(32), as: 'ana' })).body).toMatchObject({ refused: 'ticket-again' })
    expect(f.all('snaps')).toEqual({})
    expect((await ask('pluma', { items: [{ kind: 'photo', photoId }], caption: 'a plain line', extra: { key: 'k1', kind: 'freed' } })).status).toBe(201)
  })
  it('with namedPosts, a ticket without a purpose reads the posting switch once', async () => {
    const { host, ask } = await namedApp()
    const db = host.db()
    let reads = 0
    host.db = () => ({ ...db, collection: (name: string) => { const c = db.collection(name); return { ...c, doc: (id: string) => { const d = c.doc(id); return { ...d, get: () => { if (id.startsWith('posting:')) reads++; return d.get() } } } } } }) as never
    expect((await ask('ticket', { kind: 'photo' })).status).toBe(200)
    expect(reads).toBe(1)
  })
  it('a Pluma post files an app upload whose own id starts as a mark does', async () => {
    const { host, key } = await paired()
    const own = withAgent(host)
    host.agent!.photoTicket = vi.fn(async () => ({ photoId: 'cwpluma_7', url: 'https://storage.example.com/p' }))
    const { photoId } = (await (await own.agent.ticket.POST(json('agent/ticket', { kind: 'photo' }, key))).json()) as { photoId: string }
    const r = await own.agent.pluma.file.POST(json('agent/pluma', { kind: 'photo', photoId, caption: 'a plain line', extra: { key: 'k1', kind: 'freed' } }, key))
    expect(await r.json()).toEqual({ id: 'cwpluma_7' })
  })
  it('with namedPosts, an unnamed ticket is refused for voice, for a key the Pluma door does not take, and while Pluma posting is off', async () => {
    const { host, h, ask } = await namedApp()
    const old = { status: 400, body: { refused: 'update-plugin' } }
    expect(await ask('ticket', { kind: 'voice', contentType: 'audio/mp4', size: 9, durationSec: 3 })).toMatchObject(old)
    expect((await ask('ticket', { kind: 'voice', contentType: 'audio/mp4', size: 9, durationSec: 3, purpose: 'pluma' })).status).toBe(400)
    expect(await ask('ticket', { kind: 'photo' }, 'the-app-key')).toMatchObject(old)
    expect(await ask('ticket', { kind: 'photo', as: 'ana' })).toMatchObject(old)
    expect((await ask('ticket', { kind: 'photo', purpose: 'other' })).status).toBe(400)
    expect((await h.pluma.settings.POST(json('pluma/settings', { posting: false }))).status).toBe(200)
    expect(await ask('ticket', { kind: 'photo' })).toMatchObject(old)
    expect(await ask('ticket', { kind: 'photo', purpose: 'pluma' })).toMatchObject({ status: 409, body: { refused: 'not-on' } })
    expect(host.agent!.photoTicket).not.toHaveBeenCalled()
  })
  it('with namedPosts, an app key that opens the Pluma door still gets a Pluma ticket without a purpose', async () => {
    const { host, ask } = await namedApp()
    host.pluma!.member = async () => 'ana'
    const t = await ask('ticket', { kind: 'photo' }, 'the-app-key')
    expect(t.status).toBe(200)
    expect((await ask('pluma', { kind: 'photo', photoId: t.body.photoId, caption: 'a plain line', extra: { key: 'k1', kind: 'freed' } }, 'the-app-key')).status).toBe(201)
  })
  it('a named upload cannot go up as a Pluma post', async () => {
    const { f, ask } = await namedApp()
    const { photoId } = (await ask('ticket', { kind: 'photo', once: 'n'.repeat(32), as: 'ana' })).body
    expect((await ask('pluma', { kind: 'photo', photoId, caption: 'a plain line', extra: { key: 'k1', kind: 'freed' } })).status).toBe(409)
    expect(f.all('snaps')).toEqual({})
  })
  it('with pairedKeys, a revoked key the app does not know is 401 at the ticket door', async () => {
    const { host, key, keyId } = await paired()
    const h = withAgent(host)
    host.agent!.pairedKeys = true
    host.agent!.member = async () => null
    await h.pluma.macs.DELETE(json('pluma/macs', { id: keyId }, undefined, 'DELETE'))
    expect((await h.agent.ticket.POST(json('agent/ticket', { kind: 'photo' }, key))).status).toBe(401)
  })
  it('with pairedKeys, a check that breaks is an error, never a Pluma ticket', async () => {
    const { host, key } = await paired()
    const h = withAgent(host)
    host.agent!.pairedKeys = true
    host.agent!.member = async () => { throw new Error('the database is away') }
    expect((await h.agent.ticket.POST(json('agent/ticket', { kind: 'photo' }, key))).status).toBe(500)
    expect(host.agent!.photoTicket).not.toHaveBeenCalled()
  })
  it('an app with no agent tickets answers a pluma key 404 at the ticket door, with words', async () => {
    const { h, key } = await paired()
    const r = await h.agent.ticket.POST(json('agent/ticket', { kind: 'photo' }, key))
    expect(r.status).toBe(404)
    expect(await r.json()).toEqual({ error: 'this app takes no uploads from a Mac (host.agent is not set)' })
  })
})

describe('connected Macs', () => {
  it('lists the session member Macs on the settings answer and the macs door, live keys only', async () => {
    const { h, keyId, key } = await paired()
    const g = await (await h.pluma.settings.GET(bare('pluma/settings'))).json()
    expect(g.macs).toEqual([{ id: keyId, mac: 'Studio', createdAt: expect.any(String), doors: ['pluma'] }])
    expect(await (await h.pluma.macs.GET(bare('pluma/macs'))).json()).toEqual(g.macs)
    expect(await (await h.agent.pluma.macs.GET(bare('agent/pluma/macs', key))).json()).toEqual(g.macs)
    who = 'ben'
    expect(await (await h.pluma.macs.GET(bare('pluma/macs'))).json()).toEqual([])
  })
  it('DELETE of another member Mac is 404 and leaves the key working', async () => {
    const { h, keyId, key } = await paired()
    who = 'ben'
    expect((await h.pluma.macs.DELETE(json('pluma/macs', { id: keyId }, undefined, 'DELETE'))).status).toBe(404)
    expect((await h.agent.pluma.file.POST(json('agent/pluma', postBody('1'), key))).status).toBe(201)
  })
  it('the agent macs door needs a pluma key (401), and the session door needs a session (403)', async () => {
    const { h } = await paired()
    expect((await h.agent.pluma.macs.GET(bare('agent/pluma/macs'))).status).toBe(401)
    who = null
    expect((await h.pluma.macs.GET(bare('pluma/macs'))).status).toBe(403)
  })
})

describe('the pair read', () => {
  const read = (h: ReturnType<typeof setup>['h'], code: string) => h.pluma.pair.GET(bare(`pluma/pair?code=${encodeURIComponent(code)}`))
  it('names the Mac of a live code to an allowed signed-in member, before the yes', async () => {
    const { h } = setup()
    const s = await started(h, 'Studio MacBook')
    const r = await read(h, s.userCode)
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ mac: 'Studio MacBook' })
  })
  it('is 404 for an unknown, approved or expired code, and for a member outside members; 403 with no session', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-03T10:00:00Z'))
    const { h } = setup({ members: ['ana'] })
    const s = await started(h)
    expect((await read(h, 'ZZZZ-ZZZZ')).status).toBe(404)
    who = 'ben'
    expect((await read(h, s.userCode)).status).toBe(404)
    who = null
    expect((await read(h, s.userCode)).status).toBe(403)
    who = 'ana'
    const t = await started(h)
    await h.pluma.settings.POST(yes(t.userCode))
    expect((await read(h, t.userCode)).status).toBe(404)
    vi.setSystemTime(new Date('2026-12-03T10:10:01Z'))
    expect((await read(h, s.userCode)).status).toBe(404)
  })
})

describe('createPlumaKeys', () => {
  it('is the same mechanism the handlers use', async () => {
    const { host } = setup()
    const k = createPlumaKeys(host)
    const s = await k.start('Studio')
    expect(await k.claim(s.deviceCode)).toEqual({ pending: true })
    expect(await k.macs('ana')).toEqual([])
  })
})

// Member keys (0.8.0): one connect yes grants the copy's doors, and `memberFromKey` says which member a key acts as for
// one door. The key store is `keys.collection`; here it is the same collection as Pluma posts, as a family copy has it.
const PAIR_TEXT = 'Your Pluma wants to connect this computer. Open the link and tap Connect.'
function setupKeys(o: { members?: M[]; people?: M[]; plumaPosts?: boolean } = {}) {
  const plumaPosts = o.plumaPosts ?? true
  const pluma = {
    switches: { kinds: KINDS, words: WORDS, postingDefault: false },
    collection: 'pl', env: ENV, proof: 'picture',
    pairUrl: (c: string) => `${SITE}/cowitness/settings?pair=${c}`,
    ...(o.members ? { members: o.members } : {}),
  }
  const { host, f } = fakeHost({ features: { plumaPosts, memberKeys: true }, ...(plumaPosts ? { pluma: pluma as never } : {}) })
  host.keys = { collection: 'pl', doors: ['sessions', 'bio', 'replies', 'read'], pairUrl: (c: string) => `${SITE}/app/connect?pair=${c}`, pairText: PAIR_TEXT }
  host.member = vi.fn(async () => who) as never
  if (o.people) host.people = async () => o.people!.map((key) => ({ key, role: 'both' as const }))
  const h = createCowitnessHandlers(host, createCowitnessStore(host))
  return { host, f, h }
}
const connect = (h: ReturnType<typeof setupKeys>['h'], pair: string) => h.keys.connect.POST(json('keys/connect', { pair }))
async function connected(o: Parameters<typeof setupKeys>[0] = {}) {
  const s = setupKeys(o)
  const st = await started(s.h as never)
  const c = await connect(s.h, st.userCode)
  expect(c.status).toBe(200)
  const { key } = (await (await claim(s.h as never, st.deviceCode)).json()) as { key: string }
  return { ...s, key, keyId: key.split('_')[1], connectAnswer: (await c.json()) as { mac: string; doors: string[] } }
}
const asKey = (key?: string) => bare('anything', key)

describe('member keys', () => {
  it('an old key record with no doors acts for the pluma door, and is 403 for any other door', async () => {
    const { host, key, keyId, f } = await paired()
    const rec = f.raw('pl', `key:${keyId}`) as Record<string, unknown>
    delete rec.doors
    f.seed('pl', { [`key:${keyId}`]: rec })
    expect(await memberFromKey(host, asKey(key), 'pluma')).toBe('ana')
    await expect(memberFromKey(host, asKey(key), 'sessions')).rejects.toMatchObject({ status: 403, message: 'this key does not open that door' })
  })
  it('the old settings yes still grants the pluma door', async () => {
    const { f, keyId } = await paired()
    expect(f.raw('pl', `key:${keyId}`)).toMatchObject({ doors: ['pluma'] })
  })
  it('connect writes approvedBy and the doors on the code, and the claim copies the doors onto the key', async () => {
    const { h, f } = setupKeys()
    const st = await started(h as never)
    const c = await connect(h, st.userCode)
    expect(c.status).toBe(200)
    expect(await c.json()).toEqual({ mac: 'Studio', doors: ['pluma', 'sessions', 'bio', 'replies', 'read'] })
    const [, pair] = Object.entries(f.all('pl')).find(([k]) => k.startsWith('pair:'))!
    expect(pair).toMatchObject({ approvedBy: 'ana', doors: ['pluma', 'sessions', 'bio', 'replies', 'read'] })
    const { key } = (await (await claim(h as never, st.deviceCode)).json()) as { key: string }
    expect(f.raw('pl', `key:${key.split('_')[1]}`)).toMatchObject({ by: 'ana', doors: ['pluma', 'sessions', 'bio', 'replies', 'read'] })
  })
  it('connect does not turn Pluma posting on', async () => {
    const { f } = await connected()
    expect(f.raw('pl', 'posting:ana')).toBeUndefined()
  })
  it('a member outside pluma.members can connect and gets no pluma door', async () => {
    who = 'ben'
    const { host, key, connectAnswer } = await connected({ members: ['ana'] })
    expect(connectAnswer.doors).toEqual(['sessions', 'bio', 'replies', 'read'])
    expect(await memberFromKey(host, asKey(key), 'sessions')).toBe('ben')
  })
  it('a copy with member keys and no Pluma posts grants only its own doors', async () => {
    const { host, key, connectAnswer } = await connected({ plumaPosts: false })
    expect(connectAnswer.doors).toEqual(['sessions', 'bio', 'replies', 'read'])
    expect(await memberFromKey(host, asKey(key), 'read')).toBe('ana')
    await expect(memberFromKey(host, asKey(key), 'pluma')).rejects.toMatchObject({ status: 401 })
  })
  it('memberFromKey for pluma is 403, with the reason, for a live key whose member is outside pluma.members (freedom-day-ones-app#1)', async () => {
    who = 'ben'
    const { host, key } = await connected({ members: ['ana'] })
    await expect(memberFromKey(host, asKey(key), 'pluma')).rejects.toMatchObject({ status: 403, message: 'this app has not opened Pluma posts to you' })
  })
  it('a key whose member left pluma.members after pairing is 403 at the pluma door and still opens its other doors', async () => {
    const s = await connected({ members: ['ana'] })
    ;(s.host.pluma as { members?: M[] }).members = ['ben']
    await expect(memberFromKey(s.host, asKey(s.key), 'pluma')).rejects.toMatchObject({ status: 403 })
    expect(await memberFromKey(s.host, asKey(s.key), 'bio')).toBe('ana')
  })
  it('null with no cwp1 bearer; 401 for a malformed, revoked, or departed member key', async () => {
    const s = await connected({ people: ['ana', 'ben'] })
    expect(await memberFromKey(s.host, asKey(), 'read')).toBeNull()
    expect(await memberFromKey(s.host, asKey('some-other-key'), 'read')).toBeNull()
    await expect(memberFromKey(s.host, asKey('cwp1_nope'), 'read')).rejects.toMatchObject({ status: 401 })
    s.host.people = async () => [{ key: 'ben' as M, role: 'both' as const }]
    await expect(memberFromKey(s.host, asKey(s.key), 'read')).rejects.toMatchObject({ status: 401, message: 'agent key required' })
    s.host.people = async () => [{ key: 'ana' as M, role: 'both' as const }]
    expect((await s.h.keys.macs.DELETE(json('keys/macs', { id: s.keyId }, undefined, 'DELETE'))).status).toBe(200)
    await expect(memberFromKey(s.host, asKey(s.key), 'read')).rejects.toMatchObject({ status: 401, message: 'agent key required' })
  })
  it('pair start answers the connect link and the app words when member keys are on', async () => {
    const { h } = setupKeys({ plumaPosts: false })
    const s = (await (await h.agent.pluma.pair.start.POST(json('agent/pluma/pair/start', { mac: 'Studio' }))).json()) as { url: string; userCode: string; words: string }
    expect(s.url).toBe(`${SITE}/app/connect?pair=${s.userCode}`)
    expect(s.words).toBe(PAIR_TEXT)
  })
  it('the keys pair read names the Mac and the doors the yes would grant', async () => {
    who = 'ben'
    const { h } = setupKeys({ members: ['ana'] })
    const st = await started(h as never)
    const r = await h.keys.pair.GET(bare(`keys/pair?code=${st.userCode}`))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ mac: 'Studio', doors: ['sessions', 'bio', 'replies', 'read'] })
    expect((await h.keys.pair.GET(bare('keys/pair?code=ZZZZ-ZZZZ'))).status).toBe(404)
  })
  it('keys routes need a session (403), and a member who is not one of the people cannot connect (403)', async () => {
    const { h } = setupKeys({ people: ['ana'] })
    const st = await started(h as never)
    who = null
    expect((await connect(h, st.userCode)).status).toBe(403)
    expect((await h.keys.macs.GET(bare('keys/macs'))).status).toBe(403)
    who = 'ben'
    expect((await connect(h, st.userCode)).status).toBe(403)
    expect((await claim(h as never, st.deviceCode)).status).toBe(428)
  })
  it('keys macs lists the member live keys with doors, and DELETE revokes only their own', async () => {
    const { h, keyId, key } = await connected()
    const list = await (await h.keys.macs.GET(bare('keys/macs'))).json()
    expect(list).toEqual([{ id: keyId, mac: 'Studio', createdAt: expect.any(String), doors: ['pluma', 'sessions', 'bio', 'replies', 'read'] }])
    who = 'ben'
    expect((await h.keys.macs.DELETE(json('keys/macs', { id: keyId }, undefined, 'DELETE'))).status).toBe(404)
    expect(await (await h.agent.pluma.macs.GET(bare('agent/pluma/macs', key))).json()).toEqual(list)
  })
  it('a key with no pluma door is 403 at the Pluma post door, and a member key never files an ordinary moment (401)', async () => {
    who = 'ben'
    const { h, host, key } = await connected({ members: ['ana'] })
    host.agent = { member: vi.fn(async () => 'ana' as M), photoTicket: vi.fn(), videoTicket: vi.fn() } as never
    const h2 = createCowitnessHandlers(host, createCowitnessStore(host))
    expect((await h.agent.pluma.file.POST(json('agent/pluma', postBody('1'), key))).status).toBe(403)
    expect((await h2.agent.file.POST(json('agent', { kind: 'photo', photoId: 'x' }, key))).status).toBe(401)
    expect((await h2.agent.snap.GET(bare('agent/x', key), { params: Promise.resolve({ id: 'x' }) })).status).toBe(401)
    expect((await h2.agent.ticket.POST(json('agent/ticket', { kind: 'voice', contentType: 'audio/mp4', size: 9, durationSec: 3 }, key))).status).toBe(403)
    expect(host.agent!.member).not.toHaveBeenCalled()
  })
  it('a connected key whose member may post files a Pluma post once posting is on', async () => {
    const { h, f, key } = await connected()
    expect((await h.pluma.settings.POST(json('pluma/settings', { posting: true, consent: WORDS.label }))).status).toBe(200)
    expect((await h.agent.pluma.file.POST(json('agent/pluma', postBody('1'), key))).status).toBe(201)
    expect(f.raw('snaps', 'p1')).toMatchObject({ by: 'ana', origin: 'pluma' })
  })
  it('grantDoors adds doors to the member own live key only, never removes, and is idempotent', async () => {
    const s = await paired()
    expect(await grantDoors(s.host, 'ana', s.keyId, ['sessions', 'read'])).toEqual({ doors: ['pluma', 'sessions', 'read'] })
    expect(await grantDoors(s.host, 'ana', s.keyId, ['read'])).toEqual({ doors: ['pluma', 'sessions', 'read'] })
    expect(await memberFromKey(s.host, asKey(s.key), 'sessions')).toBe('ana')
    await expect(grantDoors(s.host, 'ben', s.keyId, ['bio'])).rejects.toMatchObject({ status: 404 })
    await expect(grantDoors(s.host, 'ana', 'x'.repeat(20), ['bio'])).rejects.toMatchObject({ status: 404 })
    await s.h.pluma.macs.DELETE(json('pluma/macs', { id: s.keyId }, undefined, 'DELETE'))
    await expect(grantDoors(s.host, 'ana', s.keyId, ['bio'])).rejects.toMatchObject({ status: 404 })
  })
  it('grantDoors reads an old key with no doors as pluma', async () => {
    const s = await paired()
    const rec = s.f.raw('pl', `key:${s.keyId}`) as Record<string, unknown>
    delete rec.doors
    s.f.seed('pl', { [`key:${s.keyId}`]: rec })
    expect(await grantDoors(s.host, 'ana', s.keyId, ['bio'])).toEqual({ doors: ['pluma', 'bio'] })
  })
  it('connectedMembers lists live keys only, with doors', async () => {
    const s = await connected()
    who = 'ben'
    const st = await started(s.h as never, 'Air')
    await connect(s.h, st.userCode)
    const { key: benKey } = (await (await claim(s.h as never, st.deviceCode)).json()) as { key: string }
    const list = await connectedMembers(s.host)
    expect(list).toHaveLength(2)
    expect(list).toContainEqual({ member: 'ana', mac: 'Studio', createdAt: expect.any(String), doors: ['pluma', 'sessions', 'bio', 'replies', 'read'] })
    await s.h.keys.macs.DELETE(json('keys/macs', { id: benKey.split('_')[1] }, undefined, 'DELETE'))
    expect((await connectedMembers(s.host)).map((x) => x.member)).toEqual(['ana'])
  })
  // #8: a host widened a member's keys by reading the key:<id> records itself, so a layout change here would make
  // it find nothing and answer 0. memberKeyIds is the export it uses instead.
  it('memberKeyIds lists one member\'s live key ids, oldest first, each one grantDoors accepts (#8)', async () => {
    const s = await connected()
    who = 'ana'
    const st = await started(s.h as never, 'Air')
    await connect(s.h, st.userCode)
    const { key: second } = (await (await claim(s.h as never, st.deviceCode)).json()) as { key: string }
    const secondId = second.split('_')[1]
    expect(await memberKeyIds(s.host, 'ana')).toEqual([s.keyId, secondId])
    expect(await memberKeyIds(s.host, 'ben')).toEqual([])
    let granted = 0
    for (const id of await memberKeyIds(s.host, 'ana')) {
      expect((await grantDoors(s.host, 'ana', id, ['bio'])).doors).toContain('bio')
      granted++
    }
    expect(granted).toBe(2)
    await s.h.keys.macs.DELETE(json('keys/macs', { id: secondId }, undefined, 'DELETE'))
    expect(await memberKeyIds(s.host, 'ana')).toEqual([s.keyId])
  })
  it('assertHostFits refuses a keys.collection that is not pluma.collection when both options are on', () => {
    const { host } = setupKeys()
    host.keys = { ...host.keys!, collection: 'other' }
    expect(() => createCowitnessStore(host)).toThrow(/keys\.collection equal to pluma\.collection/)
    host.keys = { ...host.keys!, collection: 'pl' }
    expect(() => createCowitnessStore(host)).not.toThrow()
  })
  it('door pluma is 401 when Pluma posts are off, even with host.pluma set', async () => {
    const s = await connected()
    s.host.features = { plumaPosts: false, memberKeys: true }
    await expect(memberFromKey(s.host, asKey(s.key), 'pluma')).rejects.toMatchObject({ status: 401, message: 'agent key required' })
    expect(await memberFromKey(s.host, asKey(s.key), 'read')).toBe('ana')
  })
  it('with neither option set up: memberFromKey is null, grantDoors and connectedMembers are 404', async () => {
    const { host } = fakeHost()
    expect(await memberFromKey(host, asKey(`cwp1_${'a'.repeat(20)}_${'b'.repeat(43)}`), 'read')).toBeNull()
    await expect(grantDoors(host, 'ana', 'a'.repeat(20), ['read'])).rejects.toMatchObject({ status: 404, message: 'not found' })
    await expect(connectedMembers(host)).rejects.toMatchObject({ status: 404, message: 'not found' })
    await expect(memberKeyIds(host, 'ana')).rejects.toMatchObject({ status: 404, message: 'not found' })
  })
  it('a pluma-allowed member key without the pluma door is 403 at the Pluma post door and the ticket door', async () => {
    const s = await connected()
    await s.f.seed('pl', { [`key:${s.keyId}`]: { ...(s.f.raw('pl', `key:${s.keyId}`) as object), doors: ['sessions', 'read'] } })
    expect((await s.h.pluma.settings.POST(json('pluma/settings', { posting: true, consent: WORDS.label }))).status).toBe(200)
    s.host.agent = { member: vi.fn(async () => 'ana' as M), photoTicket: vi.fn(), videoTicket: vi.fn() } as never
    const h = createCowitnessHandlers(s.host, createCowitnessStore(s.host))
    for (const r of [await h.agent.pluma.file.POST(json('agent/pluma', postBody('1'), s.key)), await h.agent.ticket.POST(json('agent/ticket', { kind: 'photo' }, s.key))]) {
      expect(r.status).toBe(403)
      expect(await r.json()).toEqual({ error: 'this key does not open that door' })
    }
    expect(s.host.agent!.photoTicket).not.toHaveBeenCalled()
    expect(s.host.agent!.member).not.toHaveBeenCalled()
  })
  it('assertHostFits refuses memberKeys without host.keys', () => {
    const { host } = fakeHost({ features: { memberKeys: true } })
    expect(() => createCowitnessStore(host)).toThrow(/keys\.collection/)
  })
})
