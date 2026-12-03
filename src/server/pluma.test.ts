import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (fn: () => Promise<unknown>) => { void fn() } }))
import { createCowitnessHandlers } from './handlers.js'
import { createCowitnessStore } from './store.js'
import { fakeHost } from '../../test/support/fake-host.js'
import type { PlumaRefusal } from './host.js'

const check = vi.fn<(m: string, input: unknown) => Promise<PlumaRefusal | null>>()
const plumaMember = vi.fn(async (_r: Request) => 'ana' as const)
function setup(plumaPosts = true) {
  const { host, f } = fakeHost({ features: { plumaPosts }, pluma: { member: plumaMember, check } as never })
  host.announce = { shared: vi.fn(), witnessed: vi.fn(), message: vi.fn(), heart: vi.fn() }
  const store = createCowitnessStore(host)
  return { host, f, h: createCowitnessHandlers(host, store) }
}
const post = (body: unknown) => new Request('https://app.example.com/api/snaps/agent/pluma', { method: 'POST', body: JSON.stringify(body) })
const extra = { key: 'k1', kind: 'shipped', proofs: [{ n: 1, url: 'https://github.com/a/b/commit/a6938303d' }] }

beforeEach(() => { vi.clearAllMocks(); check.mockResolvedValue(null); plumaMember.mockResolvedValue('ana') })

describe('the pluma door', () => {
  it('files a pluma moment with its origin and extra, set by the server, and announces nothing', async () => {
    const { f, host, h } = setup()
    const r = await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'ph1', caption: 'just landed¹', extra, origin: 'person' }))
    expect(r.status).toBe(201)
    expect(await r.json()).toEqual({ id: 'ph1' })
    expect(f.raw('snaps', 'ph1')).toMatchObject({ by: 'ana', origin: 'pluma', extra, caption: 'just landed¹' })
    expect(host.announce.shared).not.toHaveBeenCalled()
  })
  it('runs the app check before any media is filed, and answers its refusal', async () => {
    const { host, h } = setup()
    check.mockResolvedValue({ status: 409, refused: 'not-on' })
    const r = await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'ph1', caption: 'x', extra }))
    expect(r.status).toBe(409)
    expect(await r.json()).toEqual({ refused: 'not-on' })
    expect(check).toHaveBeenCalledWith('ana', { what: 'post', caption: 'x', extra })
    expect(host.media.filePhoto).not.toHaveBeenCalled()
    check.mockResolvedValue({ status: 503, problems: ['the do-not-contact list is not set, so nothing is posted'] })
    expect((await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'ph2', caption: 'x', extra }))).status).toBe(503)
  })
  it('answers same for a key this member already filed, and files nothing', async () => {
    const { host, h } = setup()
    await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'ph1', caption: 'a', extra }))
    const r = await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'ph2', caption: 'a', extra }))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ id: 'ph1', same: true })
    expect(host.media.filePhoto).toHaveBeenCalledTimes(1)
  })
  it('files fresh for a different member with the same key, never same', async () => {
    const { host, h } = setup()
    await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'ph1', caption: 'a', extra }))
    plumaMember.mockResolvedValue('ben' as never)
    const r = await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'ph2', caption: 'a', extra }))
    expect(r.status).toBe(201)
    expect(await r.json()).toEqual({ id: 'ph2' })
    expect(host.media.filePhoto).toHaveBeenCalledTimes(2)
  })
  it('does not call the check on the same path, and calls it once on a successful filing', async () => {
    const { h } = setup()
    await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'ph1', caption: 'a', extra }))
    expect(check).toHaveBeenCalledTimes(1)
    expect(check).toHaveBeenCalledWith('ana', { what: 'post', caption: 'a', extra })
    await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'ph2', caption: 'a', extra }))
    expect(check).toHaveBeenCalledTimes(1)
  })
  it('files a video through the video pipeline, and answers 400 for an unknown kind', async () => {
    const { f, host, h } = setup()
    const r = await h.agent.pluma.file.POST(post({ kind: 'video', photoId: 'v1', caption: 'c', meta: { durationSec: 5, width: 640, height: 480 }, extra }))
    expect(r.status).toBe(201)
    expect(await r.json()).toEqual({ id: 'v1' })
    expect(host.media.fileVideo).toHaveBeenCalledTimes(1)
    expect(host.media.filePhoto).not.toHaveBeenCalled()
    expect(f.raw('snaps', 'v1')).toMatchObject({ by: 'ana', origin: 'pluma', kind: 'video' })
    const bad = await h.agent.pluma.file.POST(post({ kind: 'gif', photoId: 'g1', extra: { ...extra, key: 'k2' } }))
    expect(bad.status).toBe(400)
  })
  it('refuses a key it does not vouch for, a bad extra, and an app with the lane off', async () => {
    plumaMember.mockResolvedValue(null as never)
    expect((await setup().h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'ph1', extra }))).status).toBe(401)
    plumaMember.mockResolvedValue('ana')
    expect((await setup().h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'ph1', extra: { kind: 'x' } }))).status).toBe(400)
    expect((await setup(false).h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'ph1', extra }))).status).toBe(404)
  })
  it('an app that turns the lane on without its check fails when it starts', () => {
    expect(() => createCowitnessStore(fakeHost({ features: { plumaPosts: true } }).host)).toThrow(/pluma.check/)
  })
})
