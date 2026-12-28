import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (fn: () => Promise<unknown>) => { void fn() } }))
import { createCowitnessHandlers } from './handlers.js'
import type { CowitnessHost } from './host.js'
import type { CowitnessStore } from './store.js'
import { DEFAULT_FEATURES } from '../features.js'

type M = 'ana' | 'ben'
const agentMember = vi.fn<(r: Request) => Promise<M | null>>()
const store = {
  finalizeSnapPhoto: vi.fn(async (m: M, id: string, x: { caption?: string }) => ({ id, by: m, kind: 'photo', caption: x.caption, witnessedAt: null })),
  finalizeSnapVideo: vi.fn(async (m: M, id: string) => ({ id, by: m, kind: 'video', witnessedAt: null })),
  completeCarousel: vi.fn(async (): Promise<Record<string, unknown> | null> => null),
  features: undefined as undefined | Record<string, unknown>,
  voiceUploadUrl: vi.fn(async (_m: M, i: { snapId: string }) => ({ snapId: i.snapId, url: 'https://storage.example.com/v', requiredHeaders: { 'Content-Type': 'audio/mp4' } })),
  fileVoiceSnap: vi.fn(async (m: M, i: { snapId: string }) => ({ snap: { id: i.snapId, by: m, kind: 'voice', witnessedAt: null }, created: true })),
  transcribeVoiceSnap: vi.fn(),
  // Like the real store, a snap is visible to the member whoever authored it.
  getSnapView: vi.fn(async (_m: M, id: string) => ({
    there: { id, by: 'ana', witnessedAt: '2026-10-11T10:00:00.000Z', witnessedBy: { ben: '2026-10-11T10:00:00.000Z' }, comments: [{ text: 'hi' }], photoUrl: 'https://storage.example.com/signed' },
    plumas: { id, by: 'ana', origin: 'pluma', witnessedAt: '2026-10-11T10:00:00.000Z', witnessedBy: { ben: '2026-10-11T10:00:00.000Z' } },
    theirs: { id, by: 'ben', witnessedAt: null, comments: [{ text: 'private' }], photoUrl: 'https://storage.example.com/signed2' },
  } as Record<string, unknown>)[id] ?? null),
}
const announce = { shared: vi.fn(), witnessed: vi.fn(), message: vi.fn(), heart: vi.fn() }
const host = {
  member: vi.fn(async () => null), announce,
  agent: { member: agentMember, photoTicket: vi.fn(async () => ({ photoId: 'ph1', url: 'https://storage.example.com/p' })), videoTicket: vi.fn(async () => ({ photoId: 'vd1', videoUrl: 'v', posterUrl: 'p', requiredHeaders: { video: {}, poster: {} } })) },
} as unknown as CowitnessHost<M>
const h = createCowitnessHandlers(host, store as unknown as CowitnessStore<M>)
const withCarousels = () => createCowitnessHandlers(host, { ...store, features: { ...DEFAULT_FEATURES, carousels: true } } as unknown as CowitnessStore<M>)
const req = (body?: unknown) => new Request('https://app.example.com/api/snaps/agent', { method: body ? 'POST' : 'GET', ...(body ? { body: JSON.stringify(body) } : {}) })

beforeEach(() => { vi.clearAllMocks(); agentMember.mockResolvedValue('ana') })

describe('the agent posts a snap', () => {
  it('refuses a request the agent key does not vouch for, and never reads the session', async () => {
    agentMember.mockResolvedValue(null)
    const t = await h.agent.ticket.POST(req({ kind: 'photo' }))
    expect(t.status).toBe(401)
    expect(await t.json()).toEqual({ error: 'agent key required' })
    expect((await h.agent.file.POST(req({ kind: 'photo', photoId: 'ph1' }))).status).toBe(401)
    expect((await h.agent.snap.GET(req(), { params: Promise.resolve({ id: 'there' }) })).status).toBe(401)
    expect(host.member).not.toHaveBeenCalled()
  })
  it('answers 401 for every route when the app has no agent block', async () => {
    const bare = createCowitnessHandlers({ ...host, agent: undefined } as unknown as CowitnessHost<M>, store as unknown as CowitnessStore<M>)
    expect((await bare.agent.ticket.POST(req({ kind: 'photo' }))).status).toBe(401)
    expect((await bare.agent.snap.GET(req(), { params: Promise.resolve({ id: 'there' }) })).status).toBe(401)
  })
  it('a photo: the app\'s own ticket, then filed as that member and announced as a share', async () => {
    expect(await (await h.agent.ticket.POST(req({ kind: 'photo', contentType: 'image/jpeg', size: 10 }))).json()).toMatchObject({ photoId: 'ph1', url: 'https://storage.example.com/p', headers: {} })
    const snap = await (await h.agent.file.POST(req({ kind: 'photo', photoId: 'ph1', caption: 'Saw this' }))).json()
    expect(snap).toMatchObject({ id: 'ph1', by: 'ana', caption: 'Saw this' })
    expect(announce.shared).toHaveBeenCalledOnce()
  })
  it('a video and a voice note go through the app\'s own pipelines', async () => {
    expect(await (await h.agent.ticket.POST(req({ kind: 'video', contentType: 'video/mp4', size: 10 }))).json()).toMatchObject({ photoId: 'vd1' })
    await h.agent.file.POST(req({ kind: 'video', photoId: 'vd1', meta: { durationSec: 3, width: 1080, height: 1920 } }))
    expect(store.finalizeSnapVideo).toHaveBeenCalledOnce()
    const v = await (await h.agent.ticket.POST(req({ kind: 'voice', contentType: 'audio/mp4', size: 10, durationSec: 4 }))).json()
    expect(v.photoId).toMatch(/^[A-Za-z0-9]{24}$/)
    expect(v).toMatchObject({ url: 'https://storage.example.com/v', headers: { 'Content-Type': 'audio/mp4' } })
    await h.agent.file.POST(req({ kind: 'voice', photoId: v.photoId, contentType: 'audio/mp4', meta: { durationSec: 4 } }))
    expect(store.fileVoiceSnap).toHaveBeenCalledWith('ana', expect.objectContaining({ snapId: v.photoId, durationSec: 4 }))
    expect(announce.shared).toHaveBeenCalledTimes(2)
  })
  it('refuses an unknown kind', async () => {
    expect((await h.agent.ticket.POST(req({ kind: 'gif' }))).status).toBe(400)
  })
  it('reads only its own snap back, and only the witness fields', async () => {
    const own = await (await h.agent.snap.GET(req(), { params: Promise.resolve({ id: 'there' }) })).json()
    expect(own).toEqual({ id: 'there', witnessedAt: '2026-10-11T10:00:00.000Z', witnessedBy: { ben: '2026-10-11T10:00:00.000Z' } })
    expect((await h.agent.snap.GET(req(), { params: Promise.resolve({ id: 'theirs' }) })).status).toBe(404)
  })
  it('a null body is a 400, not a 500', async () => {
    const nul = (path: string) => new Request(`https://app.example.com/api/snaps/agent${path}`, { method: 'POST', body: 'null' })
    expect((await h.agent.ticket.POST(nul('/ticket'))).status).toBe(400)
    expect((await h.agent.file.POST(nul(''))).status).toBe(400)
  })
  it('justUs and tags in a file body are ignored, for photo and video', async () => {
    await h.agent.file.POST(req({ kind: 'photo', photoId: 'ph1', justUs: true, tags: ['a'] }))
    expect(store.finalizeSnapPhoto.mock.calls[0]![2]).not.toHaveProperty('justUs')
    expect(store.finalizeSnapPhoto.mock.calls[0]![2]).not.toHaveProperty('tags')
    await h.agent.file.POST(req({ kind: 'video', photoId: 'vd1', justUs: true, tags: ['a'], meta: { durationSec: 3, width: 1080, height: 1920 } }))
    expect(store.finalizeSnapVideo.mock.calls[0]![2]).not.toHaveProperty('justUs')
    expect(store.finalizeSnapVideo.mock.calls[0]![2]).not.toHaveProperty('tags')
    await h.agent.file.POST(req({ kind: 'voice', photoId: 'x'.repeat(24), contentType: 'audio/mp4', justUs: true, tags: ['a'], meta: { durationSec: 4 } }))
    expect(store.fileVoiceSnap.mock.calls[0]![1]).not.toHaveProperty('justUs')
  })
  it('a voice note in an app with voice snaps off answers the package refusal', async () => {
    const { RuleError } = await import('../errors.js')
    store.voiceUploadUrl.mockRejectedValueOnce(new RuleError('voice snaps are off', 404))
    const r = await h.agent.ticket.POST(req({ kind: 'voice', contentType: 'audio/mp4', size: 10, durationSec: 4 }))
    expect(r.status).toBe(404)
    expect(await r.json()).toEqual({ error: 'voice snaps are off' })
  })
  it('404 when the snap is absent', async () => {
    expect((await h.agent.snap.GET(req(), { params: Promise.resolve({ id: 'gone' }) })).status).toBe(404)
  })
})

describe('the agent posts a carousel', () => {
  const more = [{ kind: 'photo', photoId: 'ph2' }, { kind: 'video', photoId: 'vd2', meta: { durationSec: 3, width: 1080, height: 1920 } }]
  it('files the extras with the main picture as one snap, photo or video', async () => {
    const c = withCarousels()
    await c.agent.file.POST(req({ kind: 'photo', photoId: 'ph1', caption: 'eight', more }))
    expect(store.finalizeSnapPhoto.mock.calls[0]![2]).toMatchObject({ caption: 'eight', more: [{ kind: 'photo', photoId: 'ph2' }, { kind: 'video', photoId: 'vd2' }] })
    await c.agent.file.POST(req({ kind: 'video', photoId: 'vd1', meta: { durationSec: 3, width: 1080, height: 1920 }, more: [{ kind: 'photo', photoId: 'ph3' }] }))
    expect(store.finalizeSnapVideo.mock.calls[0]![2]).toMatchObject({ more: [{ kind: 'photo', photoId: 'ph3' }] })
    expect(announce.shared).toHaveBeenCalledTimes(2)
  })
  it('refuses extras in an app with carousels off, rather than filing the first picture alone', async () => {
    const r = await h.agent.file.POST(req({ kind: 'photo', photoId: 'ph1', more }))
    expect(r.status).toBe(400)
    expect(store.finalizeSnapPhoto).not.toHaveBeenCalled()
  })
  it('joins the extras to its own snap already filed without them, and announces nothing again', async () => {
    store.completeCarousel.mockResolvedValueOnce({ id: 'ph1', by: 'ana', kind: 'photo', more: [{}, {}] })
    const r = await withCarousels().agent.file.POST(req({ kind: 'photo', photoId: 'ph1', caption: 'eight', more }))
    expect(r.status).toBe(200)
    expect(store.completeCarousel).toHaveBeenCalledWith('ana', 'ph1', expect.arrayContaining([expect.objectContaining({ photoId: 'ph2' })]), 0)
    expect(store.finalizeSnapPhoto).not.toHaveBeenCalled()
    expect(announce.shared).not.toHaveBeenCalled()
  })
  it('passes the place of the snap\'s own picture, and refuses one that is not a whole number', async () => {
    store.completeCarousel.mockResolvedValueOnce({ id: 'ph1', by: 'ana', kind: 'photo', more: [{}, {}] })
    const c = withCarousels()
    await c.agent.file.POST(req({ kind: 'photo', photoId: 'ph1', more, at: 2 }))
    expect(store.completeCarousel.mock.calls[0]![3]).toBe(2)
    expect((await c.agent.file.POST(req({ kind: 'photo', photoId: 'ph1', more, at: 'x' }))).status).toBe(400)
  })
})

describe('a paired computer (a cwp1_ key) at the agent doors', () => {
  const paired = (body?: unknown) => new Request('https://app.example.com/api/snaps/agent', { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer cwp1_anything' }, ...(body ? { body: JSON.stringify(body) } : {}) })
  const app = (pairedKeys?: boolean) => createCowitnessHandlers({ ...host, agent: { ...host.agent!, ...(pairedKeys === undefined ? {} : { pairedKeys }) } } as unknown as CowitnessHost<M>, store as unknown as CowitnessStore<M>)
  it.each([undefined, false])('is refused at the ticket and file doors when pairedKeys is %s, and the app is never asked', async (v) => {
    const a = app(v)
    expect((await a.agent.ticket.POST(paired({ kind: 'photo' }))).status).toBe(401)
    expect((await a.agent.file.POST(paired({ kind: 'photo', photoId: 'ph1' }))).status).toBe(401)
    expect(agentMember).not.toHaveBeenCalled()
    expect(store.finalizeSnapPhoto).not.toHaveBeenCalled()
  })
  it('with pairedKeys, gets a ticket and files as the member the app names, announced as any share', async () => {
    const a = app(true)
    expect(await (await a.agent.ticket.POST(paired({ kind: 'photo' }))).json()).toMatchObject({ photoId: 'ph1' })
    expect(host.agent!.photoTicket).toHaveBeenCalledWith('ana')
    expect(await (await a.agent.file.POST(paired({ kind: 'photo', photoId: 'ph1', caption: 'Saw this' }))).json()).toMatchObject({ id: 'ph1', by: 'ana', caption: 'Saw this' })
    expect(announce.shared).toHaveBeenCalledOnce()
  })
  it('with pairedKeys, a key the app answers null for (its member has left) is 401 at both, and nothing is issued or filed', async () => {
    agentMember.mockResolvedValue(null)
    const a = app(true)
    expect((await a.agent.ticket.POST(paired({ kind: 'photo' }))).status).toBe(401)
    expect((await a.agent.file.POST(paired({ kind: 'photo', photoId: 'ph1' }))).status).toBe(401)
    expect(host.agent!.photoTicket).not.toHaveBeenCalled()
    expect(store.finalizeSnapPhoto).not.toHaveBeenCalled()
  })
  it('with pairedKeys, the app\'s own refusal of a key without its door goes back as it is', async () => {
    const { RuleError } = await import('../errors.js')
    agentMember.mockRejectedValue(new RuleError('this key does not open that door', 403))
    const a = app(true)
    expect((await a.agent.ticket.POST(paired({ kind: 'photo' }))).status).toBe(403)
    expect((await a.agent.file.POST(paired({ kind: 'photo', photoId: 'ph1' }))).status).toBe(403)
  })
  const read = (a: ReturnType<typeof app>, id: string) => a.agent.snap.GET(paired(), { params: Promise.resolve({ id }) })
  it.each([undefined, false])('is refused at the read-back door when pairedKeys is %s, and the app is never asked', async (v) => {
    expect((await read(app(v), 'there')).status).toBe(401)
    expect(agentMember).not.toHaveBeenCalled()
    expect(store.getSnapView).not.toHaveBeenCalled()
  })
  it('with pairedKeys, reads back its member\'s own snap, only the witness fields, and never someone else\'s', async () => {
    const own = await read(app(true), 'there')
    expect(own.status).toBe(200)
    expect(await own.json()).toEqual({ id: 'there', witnessedAt: '2026-10-11T10:00:00.000Z', witnessedBy: { ben: '2026-10-11T10:00:00.000Z' } })
    expect((await read(app(true), 'theirs')).status).toBe(404)
  })
  it('with pairedKeys, a post its member\'s Pluma filed is answered as someone else\'s snap is; the app\'s own agent key reads it as before', async () => {
    const a = app(true)
    const [plumas, theirs] = [await read(a, 'plumas'), await read(a, 'theirs')]
    expect(plumas.status).toBe(404)
    expect(await plumas.json()).toEqual(await theirs.json())
    const own = await a.agent.snap.GET(req(), { params: Promise.resolve({ id: 'plumas' }) })
    expect(own.status).toBe(200)
    expect(await own.json()).toEqual({ id: 'plumas', witnessedAt: '2026-10-11T10:00:00.000Z', witnessedBy: { ben: '2026-10-11T10:00:00.000Z' } })
  })
  it('with pairedKeys, a key the app answers null for reads nothing back (401)', async () => {
    agentMember.mockResolvedValue(null)
    expect((await read(app(true), 'there')).status).toBe(401)
    expect(store.getSnapView).not.toHaveBeenCalled()
  })
})
