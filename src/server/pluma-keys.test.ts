import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (fn: () => Promise<unknown>) => { void fn() } }))
import { createCowitnessHandlers } from './handlers.js'
import { createCowitnessStore } from './store.js'
import { createPlumaKeys } from './pluma-keys.js'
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
    expect(JSON.stringify(f.all('pl'))).not.toContain(key.split('_')[2])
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
    expect(g.macs).toEqual([{ id: keyId, mac: 'Studio', createdAt: expect.any(String) }])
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
