import { beforeEach, describe, expect, it, vi } from 'vitest'
const later: (() => Promise<unknown>)[] = []
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (fn: () => Promise<unknown>) => { later.push(fn) } }))
import { createCowitnessHandlers } from './handlers.js'
import { createCowitnessStore } from './store.js'
import { ONCE_KEEP_MS, ONCE_LEASE_MS } from './once.js'
import { RuleError } from '../errors.js'
import { VOICE_UPLOADER_KEY, voiceSnapPath } from '../voice-rules.js'
import { fakeHost, type M } from '../../test/support/fake-host.js'
import type { CowitnessHost, PlumaItem } from './host.js'

const ONCE = 'a'.repeat(64)
const META = { durationSec: 3, width: 1080, height: 1920 }
type Kind = 'photo' | 'video' | 'voice'
type Body = Record<string, unknown>

// An app with real tickets: each is issued to one member, runs out, and is used up by the first filing, as an app's own media
// store does. `pinned`: its photo and video pipeline files into a snap record of its own choosing, whatever ref it is handed, and it
// supplies fileMore. Without it the app says it files where it is told (`filesIntoRef`). `mute` takes both statements away.
function app(o: { pinned?: boolean; mute?: boolean; named?: boolean; carousels?: boolean; circle?: boolean } = {}) {
  const { host, f, b } = fakeHost({ features: { voiceSnaps: true, ...(o.carousels ? { carousels: true } : {}), ...(o.circle ? { justUs: true, tags: true } : {}) } })
  if (o.circle) Object.assign(host, { people: async () => [{ key: 'ana', role: 'both' }, { key: 'ben', role: 'both' }], tags: { list: async () => [{ id: 't1', label: 'One' }] } })
  const tickets = new Map<string, { by: M; until: number }>()
  let n = 0
  const issue = (m: M) => { const photoId = `up${++n}`; tickets.set(photoId, { by: m, until: Date.now() + 15 * 60_000 }); return photoId }
  const use = (m: M, id: string) => {
    const t = tickets.get(id)
    if (!t || t.until <= Date.now()) throw new RuleError('upload not found or expired', 400)
    if (t.by !== m) throw new RuleError('this upload belongs to someone else', 403)
    tickets.delete(id)
  }
  // A filing that waits here is a slow worker: `hold()` makes the next one wait until `go()`.
  let gate: Promise<void> | null = null
  const hold = () => { let go!: () => void; gate = new Promise((r) => { go = r }); return go }
  const wait = async () => { const g = gate; gate = null; if (g) await g }
  const media = host.media
  const photo = media.filePhoto, video = media.fileVideo, more = media.fileMore!
  const own = <A extends Parameters<typeof photo> | Parameters<typeof video>>(a: A): A => { if (o.pinned) a[3] = { ...a[3], ref: host.db().collection('snaps').doc(a[1]) }; return a }
  media.filePhoto = vi.fn(async (...a: Parameters<typeof photo>) => { use(a[0], a[1]); await wait(); return photo(...own(a)) })
  media.fileVideo = vi.fn(async (...a: Parameters<typeof video>) => { use(a[0], a[1]); await wait(); return video(...own(a)) })
  if (!o.pinned && !o.mute) media.filesIntoRef = true
  if (o.pinned && !o.mute) media.fileMore = vi.fn(async (m: M, items: PlumaItem[]) => { for (const x of items) use(m, x.photoId); await wait(); return more(m, items) })
  else delete media.fileMore
  host.agent = {
    member: async (r) => (({ 'Bearer a': 'ana', 'Bearer b': 'ben' }) as Record<string, M>)[r.headers.get('authorization') ?? ''] ?? null,
    photoTicket: vi.fn(async (m: M) => ({ photoId: issue(m), url: 'https://storage.example.com/p' })),
    videoTicket: vi.fn(async (m: M) => ({ photoId: issue(m), videoUrl: 'v', posterUrl: 'p', requiredHeaders: { video: {}, poster: {} } })),
    snapUrl: (id) => `https://app.example.com/snaps/${id}`,
    ...(o.named ? { namedPosts: true } : {}),
  }
  const h = createCowitnessHandlers(host as CowitnessHost<M>, createCowitnessStore(host))
  const send = (body: Body, as = 'a') => new Request('https://app.example.com/api/snaps/agent', { method: 'POST', headers: { authorization: `Bearer ${as}` }, body: JSON.stringify(body) })
  const out = async (r: Promise<Response>) => { const x = await r; return { status: x.status, retry: x.headers.get('retry-after'), body: (await x.json()) as Body } }
  const ticket = (body: Body, as?: string) => out(h.agent.ticket.POST(send({ kind: 'photo', once: ONCE, ...body }, as)))
  const file = (body: Body, as?: string) => out(h.agent.file.POST(send({ kind: 'photo', once: ONCE, caption: 'We did it', ...body }, as)))
  const look = (once = ONCE, as = 'a', extra = '') => out(h.agent.snap.GET(new Request(`https://app.example.com/api/snaps/agent/once?once=${once}${extra}`, { headers: { authorization: `Bearer ${as}` } }), { params: Promise.resolve({ id: 'once' }) }))
  const kinds: Record<Kind, { ticket: Body; file: Body }> = {
    photo: { ticket: { kind: 'photo' }, file: { kind: 'photo' } },
    video: { ticket: { kind: 'video', contentType: 'video/mp4', size: 9 }, file: { kind: 'video', meta: META } },
    voice: { ticket: { kind: 'voice', contentType: 'audio/mp4', size: 9, durationSec: 4 }, file: { kind: 'voice', contentType: 'audio/mp4', meta: { durationSec: 4 } } },
  }
  // A ticket with its bytes up, for any kind.
  const up = async (kind: Kind = 'photo') => {
    const t = await ticket(kinds[kind].ticket)
    if (kind === 'voice') b.put(voiceSnapPath('p/', idOf(t.body.photoId), 'audio/mp4'), Buffer.alloc(9), 'audio/mp4', { [VOICE_UPLOADER_KEY]: 'ana' })
    return { ...kinds[kind].file, photoId: t.body.photoId as string }
  }
  const posted = () => Object.keys(f.all('snaps'))
  const record = () => Object.values(f.all('snaps-once'))
  return { host, f, b, h, hold, ticket, file, look, up, posted, record, send, out, kinds }
}
// The app's own id for an upload, which is the snap's id. The one a caller holds is marked as a named post's.
const idOf = (photoId: unknown) => String(photoId).replace(/^cw(once|pluma)_([0-9a-f]{16}_)?/, '')
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms)
const settle = () => new Promise((r) => setImmediate(r))
beforeEach(() => { later.length = 0; vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-01T10:00:00Z') }); return () => { vi.useRealTimers() } })

for (const pinned of [false, true]) for (const kind of ['photo', 'video', 'voice'] as Kind[]) {
  describe(`one ${kind} under one name, ${pinned ? 'the app has fileMore' : 'the app files where it is told'}`, () => {
    it('a lost answer: filing again, and asking for a ticket again, both answer the snap already there', async () => {
      const a = app({ pinned })
      const body = await a.up(kind)
      const first = await a.file(body)
      expect(first).toMatchObject({ status: 200, body: { id: idOf(body.photoId), by: 'ana', kind, caption: 'We did it', already: false, link: `https://app.example.com/snaps/${idOf(body.photoId)}` } })
      const there = { state: 'filed', already: true, removed: false, id: idOf(body.photoId), link: `https://app.example.com/snaps/${idOf(body.photoId)}` }
      expect(await a.file(body)).toMatchObject({ status: 200, body: there })
      expect((await a.ticket(a.kinds[kind].ticket)).body).toEqual(there)
      expect((await a.look()).body).toEqual(there)
      expect(a.posted()).toEqual([idOf(body.photoId)])
      expect(a.host.announce.shared).toHaveBeenCalledOnce()
    })
    it('two filings at once: one files, the other is told it is still being filed', async () => {
      const a = app({ pinned })
      const body = await a.up(kind)
      const both = await Promise.all([a.file(body), a.file(body)])
      expect(both.map((x) => x.status).sort()).toEqual([200, 409])
      const told = both.find((x) => x.status === 409)!
      expect(told.body).toMatchObject({ refused: 'still-filing', retryAfter: expect.any(Number), error: expect.any(String) })
      expect(told.retry).toBe(String(told.body.retryAfter))
      expect(a.posted()).toEqual([idOf(body.photoId)])
      expect(a.host.announce.shared).toHaveBeenCalledOnce()
    })
  })
}

for (const pinned of [false, true]) describe(`a slow first filing, ${pinned ? 'the app has fileMore' : 'the app files where it is told'}`, () => {
  it('that wakes after its bound cannot create its snap once the record has moved on', async () => {
    const a = app({ pinned })
    const one = await a.up()
    const go = a.hold()
    const slow = a.file(one)
    await settle()
    expect((await a.ticket({})).body).toMatchObject({ refused: 'still-filing' })
    expect((await a.look()).body).toMatchObject({ state: 'filing' })
    pass(ONCE_LEASE_MS + 1)
    expect((await a.look()).body).toEqual({ state: 'open' })
    expect((await a.file(one)).body).toMatchObject({ refused: 'ticket-again' })
    const two = await a.up()
    expect(two.photoId).not.toBe(one.photoId)
    expect((await a.file(two)).status).toBe(200)
    go()
    expect(await slow).toMatchObject({ status: 200, body: { already: true, id: idOf(two.photoId) } })
    expect(a.posted()).toEqual([idOf(two.photoId)])
    expect(a.host.announce.shared).toHaveBeenCalledOnce()
  })
  it('that wakes while only a new ticket is out is refused, and the new ticket still files', async () => {
    const a = app({ pinned })
    const go = a.hold()
    const slow = a.file(await a.up())
    await settle()
    pass(ONCE_LEASE_MS + 1)
    const two = await a.up()
    go()
    expect((await slow).body).toMatchObject({ refused: 'ticket-again' })
    expect(a.posted()).toEqual([])
    expect((await a.file(two)).status).toBe(200)
    expect(a.posted()).toEqual([idOf(two.photoId)])
  })
  it('that wakes late, with nobody asking since, still files', async () => {
    const a = app({ pinned })
    const go = a.hold()
    const slow = a.file(await a.up())
    await settle()
    pass(ONCE_LEASE_MS + 1)
    go()
    expect((await slow).body).toMatchObject({ already: false })
    expect(a.posted()).toHaveLength(1)
  })
})

it('a slow voice filing cannot create its snap once the record has moved on', async () => {
  const a = app()
  const one = await a.up('voice')
  const file = a.host.storage.bucket().file
  let go!: () => void
  let held: Promise<void> | null = new Promise((r) => { go = r })
  a.host.storage.bucket().file = ((name: string) => { const x = file(name); return { ...x, exists: async () => { const g = held; held = null; if (g) await g; return x.exists() } } }) as typeof file
  const slow = a.file(one)
  await settle()
  pass(ONCE_LEASE_MS + 1)
  const two = await a.up('voice')
  go()
  expect((await slow).body).toMatchObject({ refused: 'ticket-again' })
  expect((await a.file(two)).status).toBe(200)
  expect(a.posted()).toEqual([idOf(two.photoId)])
})

describe('one post, its other cases', () => {
  it('a second ticket replaces the first, which can no longer file', async () => {
    const a = app()
    const one = await a.up()
    const two = await a.up()
    expect(await a.file(one)).toMatchObject({ status: 409, body: { refused: 'ticket-again' } })
    expect((await a.file(two)).status).toBe(200)
    expect(a.posted()).toEqual([idOf(two.photoId)])
  })
  it('a ticket that ran out: the app refuses it, and a new ticket under the same name files', async () => {
    const a = app({ pinned: true })
    const one = await a.up()
    pass(16 * 60_000)
    expect(await a.file(one)).toMatchObject({ status: 400, body: { error: 'upload not found or expired' } })
    expect((await a.look()).body).toEqual({ state: 'open' })
    expect((await a.file(await a.up())).status).toBe(200)
    expect(a.posted()).toHaveLength(1)
  })
  it('a snap its owner removed is not posted again, hidden or gone', async () => {
    const a = app()
    const body = await a.up()
    await a.file(body)
    a.f.seed('snaps', { [idOf(body.photoId)]: { ...a.f.raw('snaps', idOf(body.photoId)), hiddenAt: '2026-06-01T10:01:00.000Z' } })
    expect((await a.file(body)).body).toMatchObject({ already: true, removed: true, id: idOf(body.photoId) })
    expect((await a.ticket({})).body).toMatchObject({ already: true, removed: true })
    await a.host.db().collection('snaps').doc(idOf(body.photoId)).delete()
    expect((await a.ticket({})).body).toMatchObject({ already: true, removed: true })
    expect(a.host.agent!.photoTicket).toHaveBeenCalledOnce()
    expect(a.posted()).toEqual([])
  })
  it('another caption or kind under the same name is refused after it is filed', async () => {
    const a = app()
    const body = await a.up()
    await a.file(body)
    for (const r of [await a.file({ ...body, caption: 'Other words' }), await a.ticket({ caption: 'Other words' }), await a.ticket(a.kinds.video.ticket)]) {
      expect(r).toMatchObject({ status: 409, body: { refused: 'different-post' } })
    }
    expect((await a.file({ ...body, caption: '  We did it ' })).body).toMatchObject({ already: true })
    expect(a.f.raw('snaps', idOf(body.photoId))!.caption).toBe('We did it')
  })
  it('the caption still belongs to the first filing when that filing failed', async () => {
    const a = app({ pinned: true })
    const body = await a.up()
    pass(16 * 60_000)
    await a.file(body)
    expect((await a.file({ ...(await a.up()), caption: 'Other words' })).body).toMatchObject({ refused: 'different-post' })
    expect(a.posted()).toEqual([])
  })
  it('a caption the app would refuse claims nothing', async () => {
    const a = app()
    const body = await a.up()
    expect((await a.file({ ...body, caption: 'x'.repeat(501) })).status).toBe(400)
    expect(a.record()[0]).toMatchObject({ state: 'ticketed' })
    expect((await a.file(body)).status).toBe(200)
  })
  it('a filing with no ticket under the name is told to ask for one', async () => {
    const a = app()
    expect(await a.file({ photoId: 'up9' })).toMatchObject({ status: 409, body: { refused: 'ticket-again' } })
    expect(a.record()).toEqual([])
  })
  it('two people may use the same name, and each reads back only their own', async () => {
    const a = app()
    const body = await a.up()
    await a.file(body)
    expect((await a.look(ONCE, 'b')).body).toEqual({ state: 'open' })
    expect((await a.look(ONCE, 'x')).status).toBe(401)
    const bens = await a.ticket({}, 'b')
    expect((await a.file({ photoId: bens.body.photoId }, 'b')).body).toMatchObject({ already: false, by: 'ben' })
    expect(a.posted()).toHaveLength(2)
  })
  it('a carousel: the extras get tickets of their own, and one snap carries them all', async () => {
    const a = app({ carousels: true, pinned: true })
    const main = await a.up()
    const extra = await a.ticket({ extra: true })
    expect((await a.file({ ...main, more: [{ kind: 'photo', photoId: extra.body.photoId }] })).status).toBe(200)
    expect(a.posted()).toEqual([idOf(main.photoId)])
    expect(a.f.raw('snaps', idOf(main.photoId))!.more).toHaveLength(1)
    expect((await a.ticket({ extra: true })).body).toMatchObject({ already: true })
  })
  it('keeps the time the picture was taken, from fileMore when it says and from the caller when it does not', async () => {
    const a = app({ pinned: true })
    const one = await a.up()
    await a.file({ ...one, clientTakenAt: '2026-05-01T09:00:00' })
    expect(a.f.raw('snaps', idOf(one.photoId))!.takenAt).toBe('2026-05-01T09:00:00')
    const more = a.host.media.fileMore!
    a.host.media.fileMore = async (...x) => (await more(...x)).map((p) => ({ ...p, takenAt: '2026-04-01T08:00:00' }))
    const t = await a.ticket({ once: 'b'.repeat(64) })
    await a.file({ once: 'b'.repeat(64), photoId: t.body.photoId })
    expect(a.f.raw('snaps', idOf(t.body.photoId))!.takenAt).toBe('2026-04-01T08:00:00')
  })
  it('one small record a post, kept 90 days, with no caption in it', async () => {
    const a = app()
    await a.file(await a.up())
    const [r, ...rest] = a.record()
    expect(rest).toEqual([])
    expect(JSON.stringify(r)).not.toContain('We did it')
    expect((r!.expiresAt as Date).getTime()).toBeGreaterThanOrEqual(Date.now() + 90 * 24 * 60 * 60_000)
    expect(ONCE_KEEP_MS).toBeGreaterThanOrEqual(90 * 24 * 60 * 60_000)
  })
  it('refuses a name that is too short, too long or has other characters', async () => {
    const a = app()
    for (const once of ['short', 'a'.repeat(129), 'a/'.repeat(10), 7, '']) {
      expect((await a.ticket({ once })).status).toBe(400)
      expect((await a.file({ once, photoId: 'up1' })).status).toBe(400)
    }
    expect((await a.look('short')).status).toBe(400)
    expect(a.host.agent!.photoTicket).not.toHaveBeenCalled()
  })
})

describe('review of 0.12.0', () => {
  for (const pinned of [false, true]) for (const kind of ['photo', 'video', 'voice'] as Kind[]) it(`never writes over a snap that is already there: ${kind}, ${pinned ? 'fileMore' : 'filesIntoRef'}`, async () => {
    const a = app({ pinned })
    const body = await a.up(kind)
    const bens = { by: 'ben', kind: 'photo', caption: 'Mine', hiddenAt: null, comments: [{ id: 'c1', text: 'hi' }], witnessedAt: '2026-05-01T00:00:00.000Z' }
    a.f.seed('snaps', { [idOf(body.photoId)]: bens })
    expect(await a.file(body)).toMatchObject({ status: 409, body: { error: 'that snap already exists' } })
    expect(a.f.raw('snaps', idOf(body.photoId))).toEqual(bens)
    expect(a.host.announce.shared).not.toHaveBeenCalled()
    expect((await a.look()).body).toEqual({ state: 'open' })
  })
  for (const kind of ['photo', 'video', 'voice'] as Kind[]) it(`a named ${kind} upload cannot file with the name left off, at any door`, async () => {
    const a = app()
    const one = await a.up(kind)
    const two = await a.up(kind)
    for (const body of [one, two]) {
      expect(await a.file({ ...body, once: undefined })).toMatchObject({ status: 409, body: { error: expect.stringContaining('once') } })
      const flat = { ...body, once: undefined, ...(kind === 'video' ? META : {}), ...(kind === 'voice' ? { snapId: body.photoId, durationSec: 4 } : {}) }
      expect((await a.out(a.h[kind].POST(a.send(flat)))).status).toBe(409)
    }
    expect(a.posted()).toEqual([])
    expect((await a.file(two)).status).toBe(200)
    expect(a.posted()).toEqual([idOf(two.photoId)])
  })
  it('a named upload cannot be an extra of an unnamed post, nor an unnamed one the upload of a named post', async () => {
    const a = app({ carousels: true, pinned: true })
    const named = await a.up()
    const bare = (await a.ticket({ once: undefined })).body.photoId as string
    expect(bare).not.toContain('_')
    expect((await a.file({ once: undefined, photoId: bare, more: [{ kind: 'photo', photoId: named.photoId }] })).status).toBe(409)
    expect((await a.file({ photoId: bare })).body).toMatchObject({ refused: 'ticket-again' })
    expect((await a.file({ ...named, more: [{ kind: 'photo', photoId: bare }] })).body).toMatchObject({ refused: 'ticket-again' })
    expect(a.posted()).toEqual([])
    expect((await a.file({ once: undefined, photoId: bare })).status).toBe(200)
  })
  it('the first ticket binds the kind, and the caption when it is given', async () => {
    const a = app()
    const t = await a.ticket({ caption: 'We did it' })
    for (const x of [await a.ticket({ caption: 'Other words' }), await a.ticket(a.kinds.video.ticket), await a.file({ photoId: t.body.photoId, caption: 'Other words' })]) {
      expect(x).toMatchObject({ status: 409, body: { refused: 'different-post' } })
    }
    expect(a.host.agent!.videoTicket).not.toHaveBeenCalled()
    expect(a.host.agent!.photoTicket).toHaveBeenCalledOnce()
    expect((await a.file({ photoId: t.body.photoId })).status).toBe(200)
  })
  it('a ticket with no caption binds none: the next ticket that has one does', async () => {
    const a = app()
    await a.ticket({})
    expect((await a.ticket({ caption: 'We did it' })).status).toBe(200)
    expect((await a.ticket({ caption: 'Other words' })).body).toMatchObject({ refused: 'different-post' })
  })
  it('two first tickets at once with other captions: one binds, the other is refused', async () => {
    const a = app()
    const both = await Promise.all([a.ticket({ caption: 'One' }), a.ticket({ caption: 'Two' })])
    expect(both.map((x) => x.status).sort()).toEqual([200, 409])
  })
  it('an app whose media store has not said how it files takes no named photo or video, and its pipeline never runs', async () => {
    const a = app({ mute: true })
    for (const kind of ['photo', 'video'] as Kind[]) {
      for (const x of [await a.ticket(a.kinds[kind].ticket), await a.file({ ...a.kinds[kind].file, photoId: 'cwonce_up1' })]) {
        expect(x).toMatchObject({ status: 409, body: { refused: 'app-not-ready', error: expect.any(String) } })
      }
    }
    expect(a.host.agent!.photoTicket).not.toHaveBeenCalled()
    expect(a.host.media.filePhoto).not.toHaveBeenCalled()
    expect(a.record()).toEqual([])
    expect((await a.file(await a.up('voice'))).status).toBe(200)
    const bare = (await a.ticket({ once: undefined })).body.photoId
    expect((await a.file({ once: undefined, photoId: bare })).status).toBe(200)
  })
  it('namedPosts without that statement is refused where the host is built', () => {
    expect(() => app({ mute: true, named: true })).toThrow(/fileMore.*filesIntoRef/)
    expect(() => app({ named: true })).not.toThrow()
    expect(() => app({ named: true, pinned: true })).not.toThrow()
  })
  it('a store that pins its own record: a filing that fails leaves no snap, and the next one files one', async () => {
    const a = app({ pinned: true })
    const one = await a.up()
    const more = a.host.media.fileMore!
    a.host.media.fileMore = async (...x) => { await more(...x); throw new Error('the picture could not be read') }
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined)
    expect((await a.file(one)).status).toBe(500)
    expect(a.posted()).toEqual([])
    a.host.media.fileMore = more
    const two = await a.up()
    expect((await a.file(two)).status).toBe(200)
    expect(a.posted()).toEqual([idOf(two.photoId)])
    expect(a.host.media.filePhoto).not.toHaveBeenCalled()
  })
  it('the signed-in voice door takes no claim, name or member from the body, first time and again', async () => {
    const a = app()
    a.b.put(voiceSnapPath('p/', 'v'.repeat(24), 'audio/mp4'), Buffer.alloc(9), 'audio/mp4', { [VOICE_UPLOADER_KEY]: 'ana' })
    const body = { snapId: 'v'.repeat(24), contentType: 'audio/mp4', durationSec: 4, once: { record: 'r', lease: 'l' }, as: 'ben' }
    for (let i = 0; i < 2; i++) expect(await a.out(a.h.voice.POST(a.send(body)))).toMatchObject({ status: 200, body: { id: body.snapId, by: 'ana' } })
    for (const [door, more] of [['photo', {}], ['video', META]] as const) {
      const photoId = (await a.host.agent!.photoTicket('ana')).photoId
      expect((await a.out(a.h[door].POST(a.send({ ...body, ...more, photoId })))).status).toBe(200)
    }
    expect(a.posted()).toHaveLength(3)
    expect(a.record()).toEqual([])
  })
})

describe('who may see a post made by command', () => {
  const where: [string, (x: Body) => Body][] = [['beside the caption', (x) => x], ['in meta', (x) => ({ meta: x })]]
  for (const once of [undefined, ONCE]) for (const kind of ['photo', 'video', 'voice'] as Kind[]) for (const [place, put] of where) {
    it(`keeps "just us" and tags sent ${place}: ${kind}, ${once ? 'named' : 'unnamed'}`, async () => {
      const a = app({ circle: true })
      const t = await a.ticket({ ...a.kinds[kind].ticket, once })
      const id = idOf(t.body.photoId)
      if (kind === 'voice') a.b.put(voiceSnapPath('p/', id, 'audio/mp4'), Buffer.alloc(9), 'audio/mp4', { [VOICE_UPLOADER_KEY]: 'ana' })
      const sent = put({ justUs: true, tags: ['t1'] })
      const r = await a.file({ ...a.kinds[kind].file, ...sent, meta: { ...(a.kinds[kind].file.meta as Body), ...(sent.meta as Body) }, once, photoId: t.body.photoId })
      expect(r.status).toBe(200)
      expect(a.f.raw('snaps', id)).toMatchObject({ justUs: true, tags: ['t1'] })
    })
  }
  it('a carousel keeps them too, named or not', async () => {
    for (const once of [undefined, ONCE]) {
      const a = app({ circle: true, carousels: true, pinned: true })
      const [one, two] = [await a.ticket({ once }), await a.ticket({ once, extra: true })]
      expect((await a.file({ once, photoId: one.body.photoId, more: [{ kind: 'photo', photoId: two.body.photoId }], justUs: true })).status).toBe(200)
      const snap = a.f.raw('snaps', idOf(one.body.photoId))!
      expect(snap).toMatchObject({ justUs: true })
      expect(snap.more).toHaveLength(1)
    }
  })
  it('is refused, not filed wider, when the app has no "just us" or the two places disagree', async () => {
    const a = app()
    for (const kind of ['photo', 'video', 'voice'] as Kind[]) {
      const t = await a.ticket({ ...a.kinds[kind].ticket, once: undefined })
      if (kind === 'voice') a.b.put(voiceSnapPath('p/', idOf(t.body.photoId), 'audio/mp4'), Buffer.alloc(9), 'audio/mp4', { [VOICE_UPLOADER_KEY]: 'ana' })
      expect((await a.file({ ...a.kinds[kind].file, once: undefined, photoId: t.body.photoId, justUs: true })).status).toBe(400)
    }
    const c = app({ circle: true })
    expect((await c.file({ ...(await c.up('video')), justUs: false, meta: { ...META, justUs: true } })).status).toBe(400)
    expect([...a.posted(), ...c.posted()]).toEqual([])
  })
  it('more pictures marked "just us" never join a snap that is not', async () => {
    const a = app({ circle: true, carousels: true, pinned: true })
    const one = (await a.ticket({ once: undefined })).body.photoId, two = (await a.ticket({ once: undefined })).body.photoId
    await a.file({ once: undefined, photoId: one })
    const more = [{ kind: 'photo', photoId: two }]
    expect((await a.file({ once: undefined, photoId: one, more, justUs: true })).status).toBe(409)
    expect(a.f.raw('snaps', one as string)).not.toHaveProperty('more')
    expect((await a.file({ once: undefined, photoId: one, more })).status).toBe(200)
  })
  // Someone changes the snap while the app is still storing the extra pictures.
  const during = async (asked: Body, change: (a: ReturnType<typeof app>, id: string) => Promise<unknown>) => {
    const a = app({ circle: true, carousels: true, pinned: true })
    const id = (await a.ticket({ once: undefined })).body.photoId as string, two = (await a.ticket({ once: undefined })).body.photoId
    a.f.seed('snaps', { [id]: { by: 'ana', kind: 'photo', caption: 'We did it', justUs: true, hiddenAt: null, witnessedAt: null, width: 1, height: 1, paths: { original: 'o', display: 'd', thumb: 't' }, comments: [] } })
    const go = a.hold()
    const slow = a.file({ once: undefined, photoId: id, more: [{ kind: 'photo', photoId: two }], ...asked })
    await settle()
    expect(a.host.media.fileMore).toHaveBeenCalledOnce()
    await change(a, id)
    go()
    return { r: await slow, snap: a.f.raw('snaps', id) }
  }
  const edit = (x: Body) => async (a: ReturnType<typeof app>, id: string) => { const { justUs: _j, ...was } = a.f.raw('snaps', id)!; a.f.seed('snaps', { [id]: { ...was, ...x } }) }
  for (const asked of [{ justUs: true }, {}]) it(`a snap made wider while its extra pictures are stored gets none of them${asked.justUs ? '' : ', also when the call did not say "just us"'}`, async () => {
    const { r, snap } = await during(asked, edit({}))
    expect(r).toMatchObject({ status: 409, body: { error: expect.stringContaining('just us') } })
    expect(snap).not.toHaveProperty('more')
  })
  it('a snap that is gone, is not the member\'s, or has its pictures by then gets none either', async () => {
    const gone = await during({}, (a, id) => a.host.db().collection('snaps').doc(id).delete())
    expect(gone).toMatchObject({ r: { status: 404 }, snap: undefined })
    const bens = await during({}, edit({ justUs: true, by: 'ben' }))
    expect(bens.r.status).toBe(404)
    expect(bens.snap).not.toHaveProperty('more')
    const full = await during({}, edit({ justUs: true, more: [{ kind: 'photo' }] }))
    expect(full.r.status).toBe(409)
    expect(full.snap!.more).toEqual([{ kind: 'photo' }])
  })
  it('a snap that stays "just us" gets them, and keeps what was said on it meanwhile', async () => {
    const { r, snap } = await during({ justUs: true }, edit({ justUs: true, comments: [{ id: 'c1', text: 'hi' }] }))
    expect(r.status).toBe(200)
    expect(snap).toMatchObject({ justUs: true, comments: [{ id: 'c1', text: 'hi' }], more: [expect.objectContaining({ kind: 'photo' })] })
  })
  it('an empty list of tags is no tags, on an app without tags too', async () => {
    const a = app()
    for (const once of [undefined, ONCE]) {
      const { photoId } = (await a.ticket({ once })).body
      expect((await a.file({ once, photoId, tags: [] })).status).toBe(200)
      expect(a.f.raw('snaps', idOf(photoId))).not.toHaveProperty('tags')
    }
    expect((await a.file({ once: undefined, photoId: 'up9', tags: ['t1'] })).status).toBe(400)
  })
  it('the same name with another "just us" is another post, never answered as this one', async () => {
    const a = app({ circle: true })
    const body = await a.up()
    await a.file(body)
    expect(await a.file({ ...body, justUs: true })).toMatchObject({ status: 409, body: { refused: 'different-post' } })
    expect((await a.file({ ...body, justUs: false })).body).toMatchObject({ already: true })
  })
})

describe('an app whose own upload ids start as a mark does', () => {
  for (const id of ['cwonce_123', 'cwpluma_123', `cwonce_${'0'.repeat(16)}_up1`]) it(`files ${id} as it always did, named or not`, async () => {
    const a = app({ carousels: true, pinned: true })
    const issued = a.host.agent!.photoTicket
    let n = 0
    a.host.agent!.photoTicket = async (m) => { const t = await issued(m); return { ...t, photoId: `${id}${n++}` } }
    delete a.host.media.fileMore
    a.host.media.filesIntoRef = true
    a.host.media.filePhoto = async (m, _id, _at, into) => { const d = into.record({ kind: 'photo', takenAt: '2026-05-01T09:00:00', width: 1, height: 1, paths: { original: 'o', display: 'd', thumb: 't' } }); await into.ref.set(d); return d }
    const bare = (await a.ticket({ once: undefined })).body.photoId
    expect(bare).toBe(`${id}0`)
    expect((await a.file({ once: undefined, photoId: bare })).body).toMatchObject({ id: `${id}0` })
    expect((await a.out(a.h.photo.POST(a.send({ photoId: `${id}x` })))).status).toBe(200)
    expect((await a.file({ photoId: (await a.ticket({})).body.photoId })).body).toMatchObject({ id: `${id}1`, already: false })
  })
})

describe('who a post is as', () => {
  it('another member is refused before anything is written, at every door', async () => {
    const a = app()
    for (const as of ['ben', '', 7, null]) {
      expect(await a.ticket({ as })).toMatchObject({ status: 403, body: { refused: 'wrong-member' } })
      expect(await a.file({ as, photoId: 'up1' })).toMatchObject({ status: 403, body: { refused: 'wrong-member' } })
      expect(await a.ticket({ as, once: undefined })).toMatchObject({ status: 403 })
    }
    expect(await a.look(ONCE, 'a', '&as=ben')).toMatchObject({ status: 403 })
    expect(a.host.agent!.photoTicket).not.toHaveBeenCalled()
    expect(a.record()).toEqual([])
    expect(a.posted()).toEqual([])
  })
  it('the member the key belongs to is taken', async () => {
    const a = app()
    const t = await a.ticket({ as: 'ana' })
    expect((await a.file({ as: 'ana', photoId: t.body.photoId })).status).toBe(200)
  })
})

describe('namedPosts', () => {
  it('off: a post with neither files as it always did, and keeps no record', async () => {
    const a = app()
    const t = await a.ticket({ once: undefined })
    const r = await a.file({ once: undefined, photoId: t.body.photoId })
    expect(r.status).toBe(200)
    expect(r.body).not.toHaveProperty('already')
    expect(a.record()).toEqual([])
  })
  it('on: a call without both is told to update the plugin, and nothing is issued or filed', async () => {
    const a = app({ named: true })
    for (const x of [{ once: undefined }, { once: ONCE }, { once: undefined, as: 'ana' }]) {
      for (const r of [await a.ticket(x), await a.file({ ...x, photoId: 'up1' })]) {
        expect(r).toMatchObject({ status: 400, body: { refused: 'update-plugin', error: expect.stringMatching(/update .*plugin/i) } })
      }
    }
    expect(a.host.agent!.photoTicket).not.toHaveBeenCalled()
    const t = await a.ticket({ as: 'ana' })
    expect((await a.file({ as: 'ana', photoId: t.body.photoId })).status).toBe(200)
  })
  it('on: the signed-in browser door is unchanged', async () => {
    const a = app({ named: true })
    const photoId = (await a.host.agent!.photoTicket('ana')).photoId
    expect((await a.out(a.h.photo.POST(a.send({ photoId, caption: 'From the page' })))).status).toBe(200)
    expect(a.record()).toEqual([])
  })
})
