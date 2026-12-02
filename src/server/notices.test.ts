// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (fn: () => Promise<unknown>) => { void fn() } }))
import { createCowitnessStore } from './store.js'
import { createCowitnessHandlers } from './handlers.js'
import { createNoticeSettings } from './notices.js'
import { fakeHost, type M } from '../../test/support/fake-host.js'
import type { CowitnessHost } from './host.js'

const stored = (by: string, o: Record<string, unknown> = {}) => ({
  by, caption: '', kind: 'photo', takenAt: '2026-12-01T08:00:00', width: 3, height: 4,
  paths: { original: 'p/original/x.jpg', display: 'p/display/x.jpg', thumb: 'p/thumb/x.jpg' },
  witnessedAt: null, hiddenAt: null, createdAt: '2026-12-01T08:00:00.000Z', ...o,
})
function setup(extra: Partial<CowitnessHost<M>> = {}, features: CowitnessHost<M>['features'] = {}) {
  const { host: base, f } = fakeHost({ features })
  const host: CowitnessHost<M> = { ...base, ...extra }
  f.seed(host.collection, { s1: stored('ben') })
  const store = createCowitnessStore(host)
  return { host, f, store, routes: createCowitnessHandlers(host, store) }
}
const as = (host: CowitnessHost<M>, m: M) => vi.mocked(host.member).mockResolvedValue(m)
const req = (method: string, body?: unknown) => new Request('https://x', { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
const id = (x: string) => ({ params: Promise.resolve({ id: x }) })

describe('notice settings', () => {
  it('without host.notices there are no switches: the routes answer 404 and everyone hears', async () => {
    const { host, store, routes } = setup()
    as(host, 'ana')
    expect((await routes.notices.GET(req('GET'))).status).toBe(404)
    expect((await routes.notices.PATCH(req('PATCH', { comment: false }))).status).toBe(404)
    expect(await store.hears('witnessed', ['ana', 'ben'])).toEqual(['ana', 'ben'])
  })

  it('starts every kind on but "someone witnessed my snap", and keeps each person\'s own change', async () => {
    const { host, f, routes } = setup({ notices: { collection: 'notices' } })
    as(host, 'ana')
    const first = await (await routes.notices.GET(req('GET'))).json()
    expect(first).toEqual({ kinds: ['shared', 'witnessed', 'reaction', 'comment'], settings: { shared: true, witnessed: false, reaction: true, comment: true, tagged: true } })
    const saved = await routes.notices.PATCH(req('PATCH', { witnessed: true, comment: false }))
    expect((await saved.json()).settings).toMatchObject({ witnessed: true, comment: false, shared: true })
    expect(f.raw('notices', 'ana')).toMatchObject({ witnessed: true, comment: false })
    // Ben's are his own.
    as(host, 'ben')
    expect((await (await routes.notices.GET(req('GET'))).json()).settings.witnessed).toBe(false)
  })

  it('refuses a stranger, a kind it does not know and a body that is not switches', async () => {
    const { host, routes } = setup({ notices: { collection: 'notices' } })
    vi.mocked(host.member).mockResolvedValue(null)
    expect((await routes.notices.GET(req('GET'))).status).toBe(403)
    as(host, 'ana')
    expect((await routes.notices.PATCH(req('PATCH', { loud: true }))).status).toBe(400)
    expect((await routes.notices.PATCH(req('PATCH', { comment: 'no' }))).status).toBe(400)
    expect((await routes.notices.PATCH(new Request('https://x', { method: 'PATCH', body: 'not json' }))).status).toBe(400)
  })

  it('offers "being tagged" only where tags are on', async () => {
    const { host, routes } = setup({ notices: { collection: 'notices' }, tags: { list: async () => [] } }, { tags: true })
    as(host, 'ana')
    expect((await (await routes.notices.GET(req('GET'))).json()).kinds).toContain('tagged')
  })

  it('hears: of the people given, only those whose switch for that kind is on, with the app\'s own defaults', async () => {
    const { host, f } = setup({ notices: { collection: 'notices', defaults: { reaction: false } } })
    f.seed('notices', { ben: { witnessed: true, reaction: true }, cy: { comment: false } })
    const n = createNoticeSettings(host)
    expect(await n.hears('witnessed', ['ana', 'ben', 'cy'])).toEqual(['ben'])
    expect(await n.hears('reaction', ['ana', 'ben', 'cy'])).toEqual(['ben'])
    expect(await n.hears('comment', ['ana', 'ben', 'cy'])).toEqual(['ana', 'ben'])
    expect(await n.hears('shared', [])).toEqual([])
  })

  it('a host that names notices without a collection is refused when the app starts', () => {
    const { host } = fakeHost()
    expect(() => createCowitnessStore({ ...host, notices: {} as never })).toThrow(/notices.collection/)
  })
})

describe('the picture on a notice', () => {
  it('is the photo\'s thumbnail, signed, and nothing for a voice note', async () => {
    const { store } = setup()
    const s = await store.getSnapView('ben', 's1')
    expect(await store.noticeImage(s!)).toBe('signed:p/thumb/x.jpg')
    expect(await store.noticeImage({ ...s!, kind: 'voice' })).toBeNull()
  })
})

describe('receipts', () => {
  it('who witnessed a snap reaches only the person who shared it', async () => {
    const { host, f, store, routes } = setup({}, { receipts: true })
    f.seed(host.collection, { s1: stored('ben', { witnessedAt: '2026-12-01T09:00:00.000Z', witnessedBy: { ana: '2026-12-01T09:00:00.000Z', cy: '2026-12-01T10:00:00.000Z' } }) })
    expect((await store.getSnapView('ben', 's1'))!.witnessedBy).toEqual({ ana: '2026-12-01T09:00:00.000Z', cy: '2026-12-01T10:00:00.000Z' })
    expect((await store.getSnapView('ana', 's1'))!.witnessedBy).toEqual({ ana: '2026-12-01T09:00:00.000Z' })
    expect((await store.listSnaps('ana'))[0].witnessedBy).toEqual({ ana: '2026-12-01T09:00:00.000Z' })
    as(host, 'ana')
    const res = await routes.snap.PATCH(req('PATCH', { kind: 'reaction', emoji: '❤️', value: true }), id('s1'))
    expect((await res.json()).witnessedBy).toEqual({ ana: '2026-12-01T09:00:00.000Z' })
    expect(f.raw(host.collection, 's1')?.witnessedBy).toEqual({ ana: '2026-12-01T09:00:00.000Z', cy: '2026-12-01T10:00:00.000Z' })
  })

  it('with receipts on, each person who sees an each-other snap is kept, and each is announced', async () => {
    const { host, f, routes } = setup({}, { receipts: true })
    as(host, 'ana')
    await routes.snap.PATCH(req('PATCH', { kind: 'witness' }), id('s1'))
    as(host, 'cy')
    await routes.snap.PATCH(req('PATCH', { kind: 'witness' }), id('s1'))
    const raw = f.raw(host.collection, 's1')!
    expect(Object.keys(raw.witnessedBy as object)).toEqual(['ana', 'cy'])
    expect(raw.witnessedAt).toBe((raw.witnessedBy as Record<string, string>).ana)
    expect(host.announce.witnessed).toHaveBeenCalledTimes(2)
  })
})
