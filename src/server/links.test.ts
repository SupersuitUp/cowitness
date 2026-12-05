import { beforeEach, describe, expect, it, vi } from 'vitest'
const { later } = vi.hoisted(() => ({ later: [] as Promise<unknown>[] }))
// after() runs once the response has gone; here it runs at once, and a test can wait for it.
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (fn: () => Promise<unknown>) => { later.push(fn()) } }))
import { createCowitnessHandlers } from './handlers.js'
import { createCowitnessStore } from './store.js'
import { fakeHost, PHOTO, type M } from '../../test/support/fake-host.js'
import type { CowitnessHost } from './host.js'
import type { CowitnessFeatures, LinkedApp } from '../features.js'

// Two apps built on the package, each with its own database, bucket and people, joined only by the
// network: "couple" shares into "family". Every request between them goes through `net`, which
// routes to the other app's mounted handlers exactly as a server would, and every signed PUT lands
// in the receiving app's bucket.
const FAMILY_API = 'https://family.example/api/snaps'
const COUPLE_API = 'https://couple.example/api/snaps'
const familyApp: LinkedApp = { id: 'family', name: 'Family', api: FAMILY_API, page: 'https://family.example/links', shareTo: true }
const coupleApp: LinkedApp = { id: 'couple', name: 'Couple', api: COUPLE_API, page: 'https://couple.example/links', shareFrom: true }

type Ctx = { params: Promise<{ part?: string[] }> }
type App = ReturnType<typeof makeApp>
let ticketN = 0

function makeApp(opts: { self: string; links: LinkedApp[] | false; people: M[]; features?: Partial<CowitnessFeatures>; net: () => typeof fetch }) {
  const features: Partial<CowitnessFeatures> = { voiceSnaps: true, ...opts.features, links: opts.links === false ? false : { self: opts.self, apps: opts.links } }
  const { host, f, b } = fakeHost({ features, transcription: null })
  let who: M | null = 'ana'
  const people = new Set<M>(opts.people)
  host.member = vi.fn(async () => who)
  host.links = {
    collection: 'links',
    isMember: vi.fn(async (m: M) => people.has(m)),
    photoTicket: vi.fn(async () => {
      const photoId = `in${++ticketN}`
      return { photoId, url: `https://signed.example/write/in/${photoId}.jpg`, headers: { 'Content-Type': 'image/jpeg' } }
    }),
    videoTicket: vi.fn(async () => {
      const photoId = `iv${++ticketN}`
      return { photoId, videoUrl: `https://signed.example/write/in/${photoId}.mp4`, posterUrl: `https://signed.example/write/in/${photoId}.poster.jpg`, requiredHeaders: { video: { 'Content-Type': 'video/mp4' }, poster: { 'Content-Type': 'image/jpeg' } } }
    }),
    fetch: (...a: Parameters<typeof fetch>) => opts.net()(...a),
  }
  const handlers = () => {
    const h = createCowitnessHandlers(host, createCowitnessStore(host))
    return h
  }
  const ctx = (path: string): Ctx => ({ params: Promise.resolve({ part: path.split('/').filter(Boolean) }) })
  const call = async (method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const req = new Request(`https://app.example/api/snaps/links/${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    const res = await handlers().links[method](req, ctx(path))
    return { status: res.status, body: await res.json().catch(() => null) }
  }
  const share = async (id: string, to: string) => {
    const res = await handlers().share.POST(new Request(`https://app.example/api/snaps/${id}/share`, { method: 'POST', body: JSON.stringify({ to }) }), { params: Promise.resolve({ id }) })
    return { status: res.status, body: await res.json().catch(() => null) }
  }
  return { host, f, b, handlers, call, share, as: (m: M | null) => { who = m }, leave: (m: M) => people.delete(m) }
}

let family: App
let couple: App
const sent: { url: string; method: string; auth: string | null }[] = []

// The network between the two: the family app's link routes, and the receiving bucket's signed PUTs.
const net: typeof fetch = async (input, init) => {
  const url = new URL(String(input))
  const method = init?.method ?? 'GET'
  const headers = new Headers(init?.headers)
  sent.push({ url: url.href, method, auth: headers.get('authorization') })
  if (url.host === 'signed.example') {
    const name = decodeURIComponent(url.pathname.replace(/^\/write\//, ''))
    const metadata = Object.fromEntries([...headers.entries()].filter(([k]) => k.startsWith('x-goog-meta-')).map(([k, v]) => [k.slice(12), v]))
    family.b.put(name, Buffer.from(await new Response(init?.body as BodyInit).arrayBuffer()), headers.get('content-type') ?? undefined, metadata)
    return new Response(null, { status: 200 })
  }
  if (url.href.startsWith(`${FAMILY_API}/links`)) {
    const path = url.pathname.replace('/api/snaps/links', '')
    const req = new Request(url.href, { method, headers, ...(init?.body ? { body: init.body as BodyInit } : {}) })
    return family.handlers().links[method as 'GET' | 'POST' | 'DELETE'](req, { params: Promise.resolve({ part: path.split('/').filter(Boolean) }) })
  }
  return new Response('no such host', { status: 404 })
}

const stored = (by: M, o: Record<string, unknown> = {}) => ({
  by, caption: 'the view', kind: 'photo', takenAt: '2026-11-30T08:00:00', width: 3, height: 4,
  paths: { original: 'p/original/s1.jpg', display: 'p/display/s1.jpg', thumb: 'p/thumb/s1.jpg' },
  witnessedAt: null, hiddenAt: null, createdAt: '2026-11-30T08:00:01.000Z', ...o,
})

// Ana links her couple account to her family account: the family app issues the key, the couple app keeps it.
async function link(): Promise<string> {
  family.as('ana')
  const issued = await family.call('POST', 'issue/couple')
  expect(issued.status).toBe(200)
  couple.as('ana')
  const held = await couple.call('POST', 'hold/family', { key: issued.body.key })
  expect(held.status).toBe(200)
  return issued.body.key as string
}
const door = (method: 'GET' | 'POST' | 'DELETE', path: string, key: string | null, body?: unknown) =>
  family.call(method, `door${path}`, body, key === null ? {} : { authorization: `Bearer ${key}` })
const familySnaps = () => Object.entries(family.f.all('snaps'))

beforeEach(async () => {
  sent.length = 0
  later.length = 0
  family = makeApp({ self: 'family', links: [coupleApp], people: ['ana', 'ben', 'cy'], net: () => net })
  couple = makeApp({ self: 'couple', links: [familyApp], people: ['ana', 'ben'], net: () => net })
  couple.f.seed('snaps', {
    s1: stored('ana'),
    s2: stored('ben'),
    s3: stored('ana', { justUs: true }),
  })
  couple.b.put('p/original/s1.jpg', Buffer.from('jpeg-bytes'), 'image/jpeg')
})

describe('the receiving app issues a link key', () => {
  it('shows the key once, keeps only its hash, and answers who it posts as for the asking app', async () => {
    family.as('ana')
    const { status, body } = await family.call('POST', 'issue/couple')
    expect(status).toBe(200)
    expect(body.key).toMatch(/^cwl1_[A-Za-z0-9]{20}_[A-Za-z0-9_-]{43}$/)
    const everything = JSON.stringify(family.f.all('links'))
    expect(everything).not.toContain(body.key.split('_').slice(2).join('_'))
    const who = await door('GET', '', body.key)
    expect(who).toEqual({ status: 200, body: { app: 'family', from: 'couple' } })
  })
  it('refuses a key for an app it is not set to receive from, and a stranger', async () => {
    family.as('ana')
    expect((await family.call('POST', 'issue/nobody')).status).toBe(404)
    family.as(null)
    expect((await family.call('POST', 'issue/couple')).status).toBe(403)
  })
  it('a new key replaces the old one, and revoking it closes the door', async () => {
    family.as('ana')
    const first = (await family.call('POST', 'issue/couple')).body.key
    const second = (await family.call('POST', 'issue/couple')).body.key
    expect((await door('GET', '', first)).status).toBe(401)
    expect((await door('GET', '', second)).status).toBe(200)
    expect((await family.call('GET', '')).body.apps).toEqual([expect.objectContaining({ id: 'couple', receiving: true })])
    expect((await family.call('DELETE', 'issue/couple')).status).toBe(200)
    expect((await door('GET', '', second)).status).toBe(401)
    expect((await family.call('GET', '')).body.apps).toEqual([expect.objectContaining({ id: 'couple', receiving: false })])
  })
})

describe('the door refuses anything but one person\'s moment', () => {
  it('no key, a malformed key, a wrong secret, a revoked key: 401, and nothing is filed', async () => {
    const key = await link()
    const [, id] = key.split('_')
    const forged = `cwl1_${id}_${'A'.repeat(43)}`
    for (const k of [null, 'nonsense', 'cwl1_x_y', forged]) {
      expect((await door('POST', '/ticket', k, { kind: 'photo', sourceId: 's1' })).status).toBe(401)
      expect((await door('POST', '', k, { kind: 'photo', sourceId: 's1', photoId: 'in1' })).status).toBe(401)
    }
    expect(familySnaps()).toEqual([])
    expect(family.host.links!.photoTicket).not.toHaveBeenCalled()
  })
  it('a key stops working when its person leaves the app, or the app stops receiving from that app', async () => {
    const key = await link()
    family.leave('ana')
    expect((await door('POST', '/ticket', key, { kind: 'photo', sourceId: 's1' })).status).toBe(401)
    const unlinked = makeApp({ self: 'family', links: [{ ...coupleApp, shareFrom: false, shareTo: true }], people: ['ana'], net: () => net })
    // The same records, read by an app whose settings no longer receive from "couple".
    unlinked.f.seed('links', family.f.all('links'))
    const res = await unlinked.handlers().links.GET(new Request('https://x/api/snaps/links/door', { headers: { authorization: `Bearer ${key}` } }), { params: Promise.resolve({ part: ['door'] }) })
    expect(res.status).toBe(401)
  })
  it('files as the key\'s person whatever the body names, with no "just us" and no tags', async () => {
    const key = await link()
    const t = await door('POST', '/ticket', key, { kind: 'photo', sourceId: 's1', by: 'ben' })
    expect(family.host.links!.photoTicket).toHaveBeenCalledWith('ana')
    const filed = await door('POST', '', key, { kind: 'photo', sourceId: 's1', photoId: t.body.photoId, caption: 'hi', by: 'ben', justUs: true, tags: ['x'] })
    expect(filed.status).toBe(200)
    const [[, snap]] = familySnaps()
    expect(snap).toMatchObject({ by: 'ana', caption: 'hi' })
    expect(snap).not.toHaveProperty('justUs')
    expect(snap).not.toHaveProperty('tags')
    expect(family.host.announce.shared).toHaveBeenCalledOnce()
  })
  it('has no way to read: no snap, no list, and the key is no session on the app\'s other routes', async () => {
    const key = await link()
    expect((await door('GET', '/s1', key)).status).toBe(404)
    expect((await family.call('GET', 'door/list', undefined, { authorization: `Bearer ${key}` })).status).toBe(404)
    family.as(null)
    const list = await family.handlers().snaps.GET(new Request('https://x/api/snaps', { headers: { authorization: `Bearer ${key}` } }))
    expect(list.status).toBe(403)
    // What the door answers about a filing is the new moment's id, nothing more.
    const t = await door('POST', '/ticket', key, { kind: 'photo', sourceId: 's1' })
    expect((await door('POST', '', key, { kind: 'photo', sourceId: 's1', photoId: t.body.photoId })).body).toEqual({ id: t.body.photoId })
  })
  it('takes a photo, a video or a voice note, and nothing else', async () => {
    const key = await link()
    expect((await door('POST', '/ticket', key, { kind: 'comment', sourceId: 's1' })).status).toBe(400)
    expect((await door('POST', '', key, { kind: 'reaction', sourceId: 's1', photoId: 'x' })).status).toBe(400)
    expect((await door('POST', '/ticket', key, { kind: 'photo', sourceId: '../s1' })).status).toBe(400)
    expect((await door('POST', '/ticket', key, { kind: 'photo' })).status).toBe(400)
  })
  it('files a moment once per source moment, however many times it is sent', async () => {
    const key = await link()
    const a = await door('POST', '/ticket', key, { kind: 'photo', sourceId: 's1' })
    const b = await door('POST', '/ticket', key, { kind: 'photo', sourceId: 's1' })
    const first = await door('POST', '', key, { kind: 'photo', sourceId: 's1', photoId: a.body.photoId })
    const again = await door('POST', '', key, { kind: 'photo', sourceId: 's1', photoId: a.body.photoId })
    const second = await door('POST', '', key, { kind: 'photo', sourceId: 's1', photoId: b.body.photoId })
    expect(again.body).toEqual(first.body)
    expect(second.body).toEqual(first.body)
    expect(familySnaps()).toHaveLength(1)
    expect(family.host.announce.shared).toHaveBeenCalledOnce()
    expect((await door('POST', '/ticket', key, { kind: 'photo', sourceId: 's1' })).body).toEqual({ filed: true, id: first.body.id })
  })
  it('the source app comes from the key, never the body', async () => {
    const key = await link()
    const t = await door('POST', '/ticket', key, { kind: 'photo', sourceId: 's1', from: 'other' })
    await door('POST', '', key, { kind: 'photo', sourceId: 's1', photoId: t.body.photoId, from: 'other' })
    expect(Object.keys(family.f.all('links')).filter((k) => k.startsWith('in:'))).toEqual(['in:couple:s1'])
  })
})

describe('the sharing app links an account', () => {
  it('checks the key with the other app, keeps it on the server, and never answers it back', async () => {
    const key = await link()
    const mine = await couple.call('GET', '')
    expect(mine.body.apps).toEqual([{ id: 'family', name: 'Family', page: 'https://family.example/links', shareTo: true, shareFrom: false, sending: true, receiving: false }])
    expect(JSON.stringify(mine.body)).not.toContain(key)
    couple.as('ben')
    expect((await couple.call('GET', '')).body.apps[0].sending).toBe(false)
  })
  it('refuses a key the other app does not know, or one issued for some other app', async () => {
    couple.as('ana')
    expect((await couple.call('POST', 'hold/family', { key: `cwl1_${'a'.repeat(20)}_${'b'.repeat(43)}` })).status).toBe(400)
    expect((await couple.call('POST', 'hold/family', { key: 'not a key' })).status).toBe(400)
    // A key the family app issued for a third app.
    const third = makeApp({ self: 'family', links: [{ ...coupleApp, id: 'third', name: 'Third' }], people: ['ana'], net: () => net })
    family = third
    third.as('ana')
    const k = (await third.call('POST', 'issue/third')).body.key
    expect((await couple.call('POST', 'hold/family', { key: k })).status).toBe(400)
    expect((await couple.call('GET', '')).body.apps[0].sending).toBe(false)
  })
  it('unlinking from the sharing app revokes the key at the other app too', async () => {
    const key = await link()
    expect((await couple.call('DELETE', 'hold/family')).status).toBe(200)
    expect((await couple.call('GET', '')).body.apps[0].sending).toBe(false)
    expect((await door('GET', '', key)).status).toBe(401)
  })
})

describe('sharing a moment into a linked app', () => {
  it('a photo arrives as the person, with its caption and when it was taken, and the moment says where it went', async () => {
    await link()
    couple.as('ana')
    const res = await couple.share('s1', 'family')
    expect(res.status).toBe(200)
    const [[id, snap]] = familySnaps()
    expect(snap).toMatchObject({ by: 'ana', caption: 'the view' })
    expect(family.b.has(`in/${id}.jpg`)).toBe(true)
    expect(family.host.media.filePhoto).toHaveBeenCalledWith('ana', id, '2026-11-30T08:00:00', expect.anything())
    expect(couple.f.raw('snaps', 's1')?.sharedTo).toEqual({ family: { at: expect.any(String), id } })
    expect(res.body.sharedTo).toEqual({ family: expect.objectContaining({ id }) })
  })
  it('only the person\'s own moment, and never a "just us" one', async () => {
    await link()
    couple.as('ana')
    sent.length = 0
    expect((await couple.share('s2', 'family')).status).toBe(403)
    expect((await couple.share('s3', 'family')).status).toBe(403)
    expect(sent).toEqual([])
    expect(familySnaps()).toEqual([])
  })
  it('once only: a second share is refused, and a double tap files one moment', async () => {
    await link()
    couple.as('ana')
    const [a, b] = await Promise.all([couple.share('s1', 'family'), couple.share('s1', 'family')])
    expect([a.status, b.status]).toContain(200)
    for (const s of [a.status, b.status]) expect([200, 409]).toContain(s)
    expect(familySnaps()).toHaveLength(1)
    const third = await couple.share('s1', 'family')
    expect(third.status).toBe(409)
    expect(familySnaps()).toHaveLength(1)
  })
  it('needs a link, and an app this one shares to', async () => {
    couple.as('ana')
    expect((await couple.share('s1', 'family')).status).toBe(409)
    expect((await couple.share('s1', 'elsewhere')).status).toBe(404)
    expect(familySnaps()).toEqual([])
  })
  it('a key the other app revoked: the share says to link again, and the kept key is dropped', async () => {
    await link()
    family.as('ana')
    await family.call('DELETE', 'issue/couple')
    couple.as('ana')
    const res = await couple.share('s1', 'family')
    expect(res.status).toBe(409)
    expect(res.body.error).toMatch(/link/i)
    expect((await couple.call('GET', '')).body.apps[0].sending).toBe(false)
    expect(couple.f.raw('snaps', 's1')?.sharedTo).toBeUndefined()
  })
  it('a video travels with its poster, and a voice note with its recording', async () => {
    await link()
    couple.f.seed('snaps', {
      v1: stored('ana', { kind: 'video', width: 1080, height: 1920, video: { path: 'p/video/v1.mp4', posterPath: 'p/poster/v1.jpg', durationSec: 6, contentType: 'video/mp4' } }),
      n1: stored('ana', { kind: 'voice', width: 0, height: 0, paths: { original: '', display: '', thumb: '' }, voice: { path: 'p/snaps-voice/n1.m4a', contentType: 'audio/mp4', durationSec: 4, text: 'hello' } }),
    })
    couple.b.put('p/video/v1.mp4', Buffer.from('mp4'), 'video/mp4')
    couple.b.put('p/poster/v1.jpg', Buffer.from('poster'), 'image/jpeg')
    couple.b.put('p/snaps-voice/n1.m4a', Buffer.from('m4a'), 'audio/mp4')
    couple.as('ana')
    expect((await couple.share('v1', 'family')).status).toBe(200)
    expect(family.host.media.fileVideo).toHaveBeenCalledWith('ana', expect.any(String), expect.objectContaining({ durationSec: 6, width: 1080, height: 1920 }), expect.anything())
    const vid = (family.host.links!.videoTicket as ReturnType<typeof vi.fn>).mock.results[0].value
    const { photoId } = await vid
    expect(family.b.has(`in/${photoId}.mp4`) && family.b.has(`in/${photoId}.poster.jpg`)).toBe(true)
    const voice = await couple.share('n1', 'family')
    expect(voice.status).toBe(200)
    const filed = familySnaps().map(([, s]) => s).find((s) => s.kind === 'voice')
    expect(filed).toMatchObject({ by: 'ana', caption: 'the view', voice: expect.objectContaining({ contentType: 'audio/mp4', durationSec: 4 }) })
  })
})

describe('sharing a carousel into a linked app', () => {
  const carousel = () => {
    couple.f.seed('snaps', {
      c1: stored('ana', { more: [
        { kind: 'photo', width: 3, height: 4, paths: { original: 'p/original/c2.jpg', display: 'p/display/c2.jpg', thumb: 'p/thumb/c2.jpg' } },
        { kind: 'video', width: 1080, height: 1920, paths: { original: '', display: 'p/display/c3.jpg', thumb: 'p/thumb/c3.jpg' }, video: { path: 'p/video/c3.mp4', posterPath: 'p/poster/c3.jpg', durationSec: 5, contentType: 'video/mp4' } },
      ] }),
    })
    couple.b.put('p/original/c2.jpg', Buffer.from('jpeg-2'), 'image/jpeg')
    couple.b.put('p/video/c3.mp4', Buffer.from('mp4-3'), 'video/mp4')
    couple.b.put('p/poster/c3.jpg', Buffer.from('poster-3'), 'image/jpeg')
  }
  it('carries every picture and clip, in order, as one moment', async () => {
    family = makeApp({ self: 'family', links: [coupleApp], people: ['ana', 'ben', 'cy'], features: { carousels: true }, net: () => net })
    await link()
    carousel()
    couple.as('ana')
    const res = await couple.share('c1', 'family')
    expect(res.status).toBe(200)
    const filed = familySnaps()
    expect(filed).toHaveLength(1)
    const [[id, snap]] = filed
    expect(snap).toMatchObject({ by: 'ana', caption: 'the view', more: [{ kind: 'photo' }, { kind: 'video' }] })
    const extras = (family.host.media.fileMore as ReturnType<typeof vi.fn>).mock.calls[0][1] as { kind: string; photoId: string; meta?: unknown }[]
    expect(extras.map((e) => e.kind)).toEqual(['photo', 'video'])
    expect(extras[1].meta).toMatchObject({ durationSec: 5, width: 1080, height: 1920 })
    expect(family.b.has(`in/${id}.jpg`) && family.b.has(`in/${extras[0].photoId}.jpg`) && family.b.has(`in/${extras[1].photoId}.mp4`) && family.b.has(`in/${extras[1].photoId}.poster.jpg`)).toBe(true)
  })
  it('an app that takes one picture a moment refuses it whole: nothing is filed there and nothing is marked shared', async () => {
    await link()
    carousel()
    couple.as('ana')
    const res = await couple.share('c1', 'family')
    expect(res.status).toBe(409)
    expect(familySnaps()).toEqual([])
    expect(couple.f.raw('snaps', 'c1')?.sharedTo).toBeUndefined()
  })
})

describe('"Also share to" on the share sheet', () => {
  it('a filing that names a linked app shares it there after it is filed; one that names none shares nothing', async () => {
    await link()
    couple.as('ana')
    const h = couple.handlers()
    await h.photo.POST(new Request('https://x', { method: 'POST', body: JSON.stringify({ photoId: 'p9', caption: 'plain' }) }))
    await Promise.all(later)
    expect(familySnaps()).toEqual([])
    couple.b.put(PHOTO.paths.original, Buffer.from('jpeg'), 'image/jpeg')
    const res = await h.photo.POST(new Request('https://x', { method: 'POST', body: JSON.stringify({ photoId: 'p10', caption: 'both', alsoShareTo: ['family'] }) }))
    expect(res.status).toBe(200)
    await Promise.all(later)
    expect(familySnaps().map(([, s]) => s.caption)).toEqual(['both'])
    expect(couple.f.raw('snaps', 'p10')?.sharedTo?.family).toBeTruthy()
  })
  it('with links off, nothing is mounted and a named app is ignored', async () => {
    const off = makeApp({ self: 'couple', links: false, people: ['ana'], net: () => net })
    off.as('ana')
    expect((await off.call('GET', '')).status).toBe(404)
    expect((await off.share('s1', 'family')).status).toBe(404)
    await off.handlers().photo.POST(new Request('https://x', { method: 'POST', body: JSON.stringify({ photoId: 'p11', alsoShareTo: ['family'] }) }))
    await Promise.all(later)
    expect(sent).toEqual([])
  })
})

describe('sharing a Pluma post', () => {
  it('is refused with 403 before any link is looked at, and nothing leaves', async () => {
    const net = vi.fn()
    const app = makeApp({ self: 'couple', links: [familyApp], people: ['ana'], net: () => net as unknown as typeof fetch })
    app.f.seed('snaps', { pm: { by: 'ana', caption: '', kind: 'photo', takenAt: 't', width: 3, height: 4, paths: { original: 'o', display: 'd', thumb: 't' }, witnessedAt: null, hiddenAt: null, createdAt: '2026-12-03T08:00:00.000Z', origin: 'pluma', extra: { key: 'k1' } } })
    const res = await app.share('pm', 'family')
    expect(res.status).toBe(403)
    expect(net).not.toHaveBeenCalled()
  })
})
