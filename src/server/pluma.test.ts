import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (fn: () => Promise<unknown>) => { void fn() } }))
import { createCowitnessHandlers } from './handlers.js'
import { createCowitnessStore } from './store.js'
import { fakeHost } from '../../test/support/fake-host.js'
import type { PlumaRefusal } from './host.js'
import { DNC_UNSET, dncHash } from '../pluma/dnc.js'
import { PLUMA_CAPTION_MAX } from '../snap-rules.js'

const check = vi.fn<(m: string, input: unknown) => Promise<PlumaRefusal | null>>()
const plumaMember = vi.fn(async (_r: Request) => 'ana' as const)
const SWITCHES = { kinds: ['shipped', 'freed', 'codified'], words: { label: 'Your Pluma posts here', line: 'Only your wins.', yes: 'Yes, my Pluma posts' }, postingDefault: true }
// These tests are about the door; its own check has its own block below (and src/pluma/post-check.test.ts).
function setup(plumaPosts = true, pluma: Record<string, unknown> = { env: DNC_ENV, proof: 'picture' }) {
  const { host, f } = fakeHost({ features: { plumaPosts }, pluma: { member: plumaMember, check, switches: SWITCHES, collection: 'pluma', pairUrl: () => 'u', ...pluma } as never })
  host.announce = { shared: vi.fn(), witnessed: vi.fn(), message: vi.fn(), heart: vi.fn() }
  const store = createCowitnessStore(host)
  return { host, f, h: createCowitnessHandlers(host, store) }
}
const post = (body: unknown) => new Request('https://app.example.com/api/snaps/agent/pluma', { method: 'POST', body: JSON.stringify(body) })
const DNC_ENV = { PLUMA_DNC_HASHES: dncHash('zed quill') }
const extra = { key: 'k1', kind: 'shipped' }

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
    expect(check).toHaveBeenCalledWith('ana', { what: 'post', caption: 'x', captionLinks: [], extra })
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
    expect(check).toHaveBeenCalledWith('ana', { what: 'post', caption: 'a', captionLinks: [], extra })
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
  it('pluma.member is optional (pluma keys are the package\'s own door), but must be a function when set', () => {
    const base = { switches: SWITCHES, collection: 'pluma', pairUrl: () => 'u' }
    expect(() => createCowitnessStore(fakeHost({ features: { plumaPosts: true }, pluma: base as never }).host)).not.toThrow()
    expect(() => createCowitnessStore(fakeHost({ features: { plumaPosts: true }, pluma: { ...base, member: 'key' } as never }).host)).toThrow(/pluma\.member/)
  })
})

const checkReq = (body: unknown) => new Request('https://app.example.com/api/snaps/agent/pluma/check', { method: 'POST', body: JSON.stringify(body) })
const gh = { key: 'k1', kind: 'shipped', proofs: [{ url: 'https://github.com/a/b/commit/a6938303d', repo: 'b', ref: 'a6938303d' }] }
const L = [{ start: 0, end: 8, url: 'https://github.com/a/b/commit/a6938303d' }]
describe('the pluma door with items and links', () => {
  it('files a carousel with its links in one snap', async () => {
    const { f, host, h } = setup(true, { env: DNC_ENV, proof: 'github' })
    const r = await h.agent.pluma.file.POST(post({ items: [{ kind: 'photo', photoId: 'ph1' }, { kind: 'photo', photoId: 'ph2' }], caption: 'the gate is live', captionLinks: L, extra: gh }))
    expect(r.status).toBe(201)
    expect(f.raw('snaps', 'ph1')).toMatchObject({ captionLinks: L, more: [{ kind: 'photo' }] })
    expect(check).toHaveBeenCalledWith('ana', { what: 'post', caption: 'the gate is live', captionLinks: L, extra: gh })
    expect(host.media.fileMore).toHaveBeenCalledTimes(1)
  })
  it('applies a top-level clientTakenAt to the main item when items are sent', async () => {
    const { f, host, h } = setup()
    const at = '2026-12-03T10:00:00.000Z'
    await h.agent.pluma.file.POST(post({ items: [{ kind: 'photo', photoId: 'ph1' }, { kind: 'photo', photoId: 'ph2' }], caption: 'a', clientTakenAt: at, extra }))
    expect((host.media.filePhoto as any).mock.calls[0][2]).toBe(at)
    expect(f.raw('snaps', 'ph1')).toBeTruthy()
  })
  it('refuses bad links before the check and before any filing', async () => {
    const { host, h } = setup()
    const r = await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'ph1', caption: 'abc', captionLinks: [{ start: 0, end: 3, url: 'http://x.y' }], extra }))
    expect(r.status).toBe(400)
    expect(check).not.toHaveBeenCalled()
    expect(host.media.filePhoto).not.toHaveBeenCalled()
    expect((await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'ph1', caption: ' abc', captionLinks: L, extra }))).status).toBe(400)
  })
  it('the check door runs the app check and files nothing', async () => {
    const { host, h } = setup(true, { env: DNC_ENV, proof: 'github' })
    expect(await (await h.agent.pluma.check.POST(checkReq({ caption: 'the gate', captionLinks: L, extra: gh }))).json()).toEqual({ ok: true })
    check.mockResolvedValue({ status: 422, problems: ['names "a6938303d" outside a link to its proof'] })
    const r = await h.agent.pluma.check.POST(checkReq({ caption: 'the gate', captionLinks: L, extra: gh }))
    expect(r.status).toBe(422)
    expect(host.media.filePhoto).not.toHaveBeenCalled()
    expect(host.media.fileMore).not.toHaveBeenCalled()
  })
  it('the check door answers same for a key already filed, and 404 when the lane is off', async () => {
    const { h } = setup()
    await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'ph1', caption: 'a', extra }))
    expect(await (await h.agent.pluma.check.POST(checkReq({ caption: 'a', extra }))).json()).toEqual({ id: 'ph1', same: true })
    expect((await setup(false).h.agent.pluma.check.POST(checkReq({ caption: 'a', extra }))).status).toBe(404)
  })
  it('an old video body keeps its clientTakenAt as meta.takenAt', async () => {
    const { host, h } = setup()
    await h.agent.pluma.file.POST(post({ kind: 'video', photoId: 'v1', caption: 'c', clientTakenAt: '2026-12-03T10:00:00', meta: { durationSec: 5, width: 640, height: 480 }, extra }))
    expect((host.media.fileVideo as any).mock.calls[0][2]).toMatchObject({ takenAt: '2026-12-03T10:00:00' })
  })
  it('checks each video meta: a Z time and a non-integer width are 400', async () => {
    const { host, h } = setup()
    const v = (meta: unknown) => post({ items: [{ kind: 'video', photoId: 'v1', meta }], caption: 'c', extra })
    expect((await h.agent.pluma.file.POST(v({ durationSec: 5, width: 640, height: 480, takenAt: '2026-12-03T10:00:00.000Z' }))).status).toBe(400)
    expect((await h.agent.pluma.file.POST(v({ durationSec: 5, width: 640.5, height: 480 }))).status).toBe(400)
    expect(host.media.fileVideo).not.toHaveBeenCalled()
  })
  it('an explicit empty captionLinks does not refuse an untrimmed caption', async () => {
    const { h } = setup()
    expect((await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'ph1', caption: ' abc ', captionLinks: [], extra }))).status).toBe(201)
  })
})

describe("the pluma door's own check (picture proof, and the check that cannot be turned off)", () => {
  it('files a post with no proofs under proof: picture (201)', async () => {
    const { h, f } = setup(true, { env: DNC_ENV, proof: 'picture' })
    const r = await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'pp1', caption: 'I freed myself from the Monday pass', extra: { key: 'kp', kind: 'freed' } }))
    expect(r.status).toBe(201)
    expect(f.raw('snaps', 'pp1')).toMatchObject({ origin: 'pluma' })
  })
  it('the check door takes the item count from itemCount', async () => {
    const { h } = setup(true, { env: DNC_ENV, proof: 'picture' })
    const body = { caption: 'a plain line', extra: { key: 'kq', kind: 'freed' } }
    expect((await h.agent.pluma.check.POST(post({ ...body, itemCount: 0 }))).status).toBe(422)
    expect((await h.agent.pluma.check.POST(post(body))).status).toBe(200)
  })
  it('a host that sets nothing still refuses a do-not-contact name, and answers 503 with no list', async () => {
    const { h, host } = setup(true, { env: DNC_ENV, proof: undefined })
    const r = await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'pn1', caption: 'met zed quill', extra }))
    expect(r.status).toBe(422)
    const off = setup(true, { env: {}, proof: 'picture' })
    expect((await off.h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'pn2', caption: 'plain', extra: { key: 'kz', kind: 'freed' } }))).status).toBe(503)
    expect(host.media.filePhoto).not.toHaveBeenCalled()
  })
  it('a host.pluma with no check builds the store and files a post (201)', async () => {
    const { host, f } = fakeHost({ features: { plumaPosts: true }, pluma: { member: plumaMember, switches: SWITCHES, collection: 'pluma', env: DNC_ENV, proof: 'picture', pairUrl: () => 'u' } as never })
    host.announce = { shared: vi.fn(), witnessed: vi.fn(), message: vi.fn(), heart: vi.fn() }
    const h = createCowitnessHandlers(host, createCowitnessStore(host))
    const r = await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'nc1', caption: 'a plain line', extra: { key: 'knc', kind: 'freed' } }))
    expect(r.status).toBe(201)
    expect(f.raw('snaps', 'nc1')).toMatchObject({ origin: 'pluma' })
  })
  it('proofOfWork no longer exists on the host type', () => {
    // @ts-expect-error proofOfWork was removed: the do-not-contact check cannot be turned off
    const bad: NonNullable<import('./host.js').CowitnessHost<string>['pluma']> = { member: async () => null, check: async () => null, switches: SWITCHES, collection: 'p', pairUrl: () => 'u', proofOfWork: false }
    expect(bad).toBeTruthy()
  })
})

describe("the pluma door's own check (proof of work, github proof)", () => {
  const U = 'https://github.com/Acme/widgets/commit/a6938303d'
  const good = { key: 'k9', kind: 'shipped', proofs: [{ url: U, repo: 'widgets', ref: 'a6938303d' }] }
  const env = { PLUMA_DNC_HASHES: dncHash('zed quill') }
  const linked = (caption: string, words: string) => [{ start: caption.indexOf(words), end: caption.indexOf(words) + words.length, url: U }]
  it('files a clean post whose linked words open its proof, after the app check passed', async () => {
    const { h, f } = setup(true, { env, proof: 'github' })
    const caption = 'the gate is live'
    const r = await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'p1', caption, captionLinks: linked(caption, 'the gate'), extra: good }))
    expect(r.status).toBe(201)
    expect(f.raw('snaps', 'p1')).toMatchObject({ origin: 'pluma', caption })
  })
  it('answers 503 and files nothing while the do-not-contact list is not set', async () => {
    const { h, host } = setup(true, { env: {}, proof: 'github' })
    const caption = 'the gate is live'
    const r = await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'p1', caption, captionLinks: linked(caption, 'the gate'), extra: good }))
    expect(r.status).toBe(503)
    expect(await r.json()).toEqual({ problems: [DNC_UNSET] })
    expect(host.media.filePhoto).not.toHaveBeenCalled()
  })
  it('files a post when the list says "none", in any case and with spaces around it (#15)', async () => {
    for (const value of ['none', '  NONE  ']) {
      const { h, f } = setup(true, { env: { PLUMA_DNC_HASHES: value }, proof: 'github' })
      const caption = 'the gate is live'
      const r = await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'p1', caption, captionLinks: linked(caption, 'the gate'), extra: good }))
      expect(r.status).toBe(201)
      expect(f.raw('snaps', 'p1')).toMatchObject({ origin: 'pluma', caption })
    }
  })
  it('answers 503 for an empty list, which is ambiguous (#15)', async () => {
    const { h, host } = setup(true, { env: { PLUMA_DNC_HASHES: '' }, proof: 'github' })
    const caption = 'the gate is live'
    const r = await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'p1', caption, captionLinks: linked(caption, 'the gate'), extra: good }))
    expect(r.status).toBe(503)
    expect(await r.json()).toEqual({ problems: [DNC_UNSET] })
    expect(host.media.filePhoto).not.toHaveBeenCalled()
  })
  it('refuses a listed name and an unlinked commit hash, at the check door and the file door', async () => {
    const { h, host } = setup(true, { env, proof: 'github' })
    const named = 'met zed quill at the gate'
    expect((await h.agent.pluma.check.POST(post({ caption: named, captionLinks: linked(named, 'the gate'), extra: good }))).status).toBe(422)
    const hash = 'the gate went in at a6938303d'
    const r = await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'p2', caption: hash, captionLinks: linked(hash, 'the gate'), extra: good }))
    expect(r.status).toBe(422)
    expect((await r.json()).problems).toContain('names "a6938303d" outside a link to its proof')
    expect(host.media.filePhoto).not.toHaveBeenCalled()
  })
  it("answers the app's own refusal first, and runs no check of its own then", async () => {
    const { h } = setup(true, { env: {}, proof: 'github' })
    check.mockResolvedValue({ status: 409, refused: 'not-on' })
    const r = await h.agent.pluma.check.POST(post({ caption: 'x', extra: good }))
    expect(r.status).toBe(409)
  })
  it('takes a caption of up to 1,000 characters on a Pluma post, and refuses 1,001', async () => {
    const { h } = setup(true, { env, proof: 'picture' })
    const long = `the gate ${'w'.repeat(PLUMA_CAPTION_MAX - 9)}`
    expect(long).toHaveLength(PLUMA_CAPTION_MAX)
    const r = await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'p3', caption: long, extra: good }))
    expect(r.status).toBe(201)
    expect((await h.agent.pluma.file.POST(post({ kind: 'photo', photoId: 'p4', caption: `${long}w`, extra: { ...good, key: 'k10' } }))).status).toBe(400)
  })
})
