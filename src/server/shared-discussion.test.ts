// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const { scheduled } = vi.hoisted(() => ({ scheduled: [] as Promise<unknown>[] }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (fn: () => Promise<unknown>) => { scheduled.push(fn()) } }))
import { createCowitnessStore } from './store.js'
import { createCowitnessHandlers } from './handlers.js'
import { createDiscussions, snapDiscussionSeed, type DiscussionHost, type Discussions } from './discussions.js'
import { fakeHost, PHOTO, type M } from '../../test/support/fake-host.js'
import type { CowitnessHost } from './host.js'
import type { Discussion } from '../discussion-thread.js'
import type { Snap } from '../types.js'

type T = 'moments'
const settle = async () => { while (scheduled.length) await Promise.all(scheduled.splice(0)) }
const at = (n: number) => `2031-04-05T10:0${n}:00.000Z`
const OLD = {
  ...PHOTO, by: 'ben', caption: 'Lunch', createdAt: at(0), witnessedAt: null, hiddenAt: null,
  comments: [{ id: 'c-first-001', by: 'ben', text: 'Guess where', at: at(1), hearts: { ana: at(2) } }],
  reactions: [{ by: 'ana', emoji: '🔥', at: at(2) }],
}

// ana and ben, each other's witnesses. ben's p1 carries a conversation kept on its own record; p2 is quiet.
function setup(o: { on?: boolean; seed?: boolean; voice?: boolean; discussion?: boolean; transcribe?: () => Promise<string> } = {}) {
  const on = o.on ?? true
  const { host: base, f, b } = fakeHost({ features: { receipts: true, tileReactions: true, commentReactions: true, ...(on ? { sharedDiscussion: true } : {}) } })
  f.seed(base.collection, { p1: OLD, p2: { ...OLD, comments: undefined, reactions: undefined, caption: 'Quiet' } })
  const news = vi.fn()
  let d: Discussions<M, T>
  const host: CowitnessHost<M> = {
    ...base,
    announce: { ...base.announce, reacted: vi.fn(), spoken: vi.fn(), commentReacted: vi.fn() },
    ...(o.discussion === false ? {} : { discussion: { tile: 'moments', of: () => d } }),
  }
  const dh: DiscussionHost<M, T> = {
    member: base.member, db: () => f.db,
    tiles: { moments: { collection: 'snap_discussions', ...(o.voice === false ? {} : { voice: 'kept' as const }) } },
    sees: async (_t, m, id) => !!(await createCowitnessStore(host).getSnapView(m, id)),
    owner: async (_t, id) => (f.raw(base.collection, id)?.by as M) ?? null,
    ...(o.seed === false ? {} : { seed: snapDiscussionSeed<T>({ db: () => f.db, collection: base.collection, tile: 'moments' }) }),
    announce: news,
    storage: base.storage,
    transcription: { languages: ['en', 'fr'], transcribe: o.transcribe ?? (async () => 'hello there') },
  }
  d = createDiscussions(dh)
  const store = createCowitnessStore(host)
  return { host, store, f, b, d, news, routes: createCowitnessHandlers(host, store), as: (m: M) => vi.mocked(base.member).mockResolvedValue(m) }
}
const req = (method: string, body?: unknown) => new Request('https://x', { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
const id = (x: string) => ({ params: Promise.resolve({ id: x }) })
const rid = (x: string, c: string) => ({ params: Promise.resolve({ id: x, commentId: c }) })
// An upload as a phone sends it: the bytes, with the headers the ticket asked for kept on the object.
const upload = (b: ReturnType<typeof setup>['b'], t: { url: string; requiredHeaders: Record<string, string> }) => {
  const meta = Object.fromEntries(Object.entries(t.requiredHeaders).filter(([k]) => k.startsWith('x-goog-meta-')).map(([k, v]) => [k.replace('x-goog-meta-', ''), v]))
  b.put(t.url.replace('https://signed.example/write/', ''), Buffer.from('0123456789'), 'audio/mp4', meta)
}
const texts = (d?: { messages?: { text: string }[] }) => (d?.messages ?? []).map((x) => x.text)

describe('sharedDiscussion: a moment has one conversation, and it is the shared one', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2031-04-05T11:00:00Z')) })
  afterEach(() => { vi.useRealTimers() })
  it('will not start without the discussions it needs, and says which part is missing', async () => {
    expect(() => setup({ discussion: false })).toThrow(/discussion\.tile and discussion\.of\(\)/)
    await expect(setup({ seed: false }).store.getSnapView('ana', 'p1')).rejects.toThrow(/seed \(snapDiscussionSeed\)/)
    await expect(setup({ voice: false }).store.getSnapView('ana', 'p1')).rejects.toThrow(/keep voice/)
  })

  it('refuses every old comment change in plain words, and writes neither record', async () => {
    const { routes, f, host, news } = setup()
    const before = f.raw(host.collection, 'p1')
    const old = [
      { kind: 'comment', text: 'hi' }, { kind: 'comment-heart', commentId: 'c-first-001', value: true },
      { kind: 'comment-reaction', comment: 'c-first-001', emoji: '🔥', value: true }, { kind: 'discard-reaction', commentId: 'c-first-001' },
    ]
    for (const body of old) {
      const res = await routes.snap.PATCH(req('PATCH', body), id('p1'))
      expect([body.kind, res.status]).toEqual([body.kind, 409])
      expect(((await res.json()) as { error: string }).error).toBe('This conversation has moved. Open the moment again to reply.')
    }
    expect(f.raw(host.collection, 'p1')).toEqual(before)
    expect(f.all('snap_discussions')).toEqual({})
    expect(news).not.toHaveBeenCalled()
  })

  it('witnessed with words: one stamp, one reply in the discussion, one announcement to the author', async () => {
    const { routes, f, host, news } = setup()
    const res = await routes.snap.PATCH(req('PATCH', { kind: 'witness', text: ' The corner place ' }), id('p1'))
    expect(res.status).toBe(200)
    expect(((await res.json()) as Snap).comments?.map((c) => c.text)).toEqual(['Guess where', 'The corner place'])
    await settle()
    const kept = f.raw(host.collection, 'p1') as unknown as Snap
    expect(kept.witnessedAt).toBeTruthy()
    // The moment's own comments are as they were: nothing new is written beside the discussion.
    expect(kept.comments).toEqual(OLD.comments)
    expect(texts(f.raw('snap_discussions', 'p1') as never)).toEqual(['Guess where', 'The corner place'])
    expect(host.announce.witnessed).toHaveBeenCalledOnce()
    expect(vi.mocked(host.announce.witnessed).mock.calls[0]).toContain('The corner place')
    // ben, who shared it and wrote there, is not told a second time about the same words.
    expect(news).not.toHaveBeenCalled()
  })

  it('words from someone who had already witnessed it are news from the discussion', async () => {
    const { routes, host, news } = setup()
    await routes.snap.PATCH(req('PATCH', { kind: 'witness' }), id('p1'))
    vi.setSystemTime(new Date('2031-04-05T11:05:00Z'))
    await routes.snap.PATCH(req('PATCH', { kind: 'witness', text: 'And again' }), id('p1'))
    await settle()
    expect(host.announce.witnessed).toHaveBeenCalledOnce()
    expect(news).toHaveBeenCalledOnce()
    expect(news.mock.calls[0][1]).toMatchObject({ kind: 'message', from: 'ana', to: ['ben'] })
  })

  it('a failed write leaves neither the stamp nor the words', async () => {
    const { store, f, host } = setup()
    const before = f.raw(host.collection, 'p1')
    await expect(store.patchSnap('ana', 'p1', { kind: 'witness', text: 'x'.repeat(4001) })).rejects.toThrow()
    expect(f.raw(host.collection, 'p1')).toEqual(before)
    expect(f.all('snap_discussions')).toEqual({})
  })

  it('a reaction on the moment is a mark on the discussion, announced once and from there', async () => {
    const { routes, f, host, news } = setup()
    const res = await routes.snap.PATCH(req('PATCH', { kind: 'reaction', emoji: '🥹', value: true }), id('p1'))
    expect(((await res.json()) as Snap).reactions?.map((r) => r.emoji)).toEqual(['🔥', '🥹'])
    await settle()
    expect((f.raw(host.collection, 'p1') as unknown as Snap).reactions).toEqual(OLD.reactions)
    expect((f.raw('snap_discussions', 'p1') as unknown as Discussion).reactions).toHaveLength(2)
    expect(host.announce.reacted).not.toHaveBeenCalled()
    expect(news).toHaveBeenCalledOnce()
  })

  it('a spoken reaction is sent, filed, played and written down in the discussion, through the same addresses', async () => {
    const { routes, f, b, host, news } = setup()
    const clip = { commentId: 'r-abcdefgh', contentType: 'audio/mp4', durationSec: 4, size: 10, expectedBy: 'ana' }
    const ticket = (await (await routes.reactionUploadUrl.POST(req('POST', clip), id('p2'))).json()) as { commentId: string; url: string; requiredHeaders: Record<string, string> }
    expect(ticket.commentId).toBe('r-abcdefgh')
    const path = ticket.url.replace('https://signed.example/write/', '')
    expect(path).toContain('discussions-audio/moments/p2/')
    upload(b, ticket)
    expect((await (await routes.reactionUploadUrl.POST(req('POST', clip), id('p2'))).json())).toEqual({ commentId: 'r-abcdefgh', uploaded: true })
    for (const again of [false, true]) {
      const filed = (await (await routes.reactions.POST(req('POST', clip), id('p2'))).json()) as Snap
      expect([again, filed.comments?.map((c) => c.id)]).toEqual([again, ['r-abcdefgh']])
      await settle()
    }
    expect((f.raw(host.collection, 'p2') as unknown as Snap).comments).toBeUndefined()
    expect(texts(f.raw('snap_discussions', 'p2') as never)).toEqual(['hello there'])
    expect(host.announce.spoken).not.toHaveBeenCalled()
    expect(news).toHaveBeenCalledOnce()
    const played = await routes.reactionAudio.GET(req('GET'), rid('p2', 'r-abcdefgh'))
    expect(played.headers.get('location') ?? '').toContain('r-abcdefgh')
  })

  it('tries a note\'s words again in the discussion, and leaves the moment\'s own record alone', async () => {
    let n = 0
    const { store, f, b, host, d } = setup({ transcribe: async () => { if (n++ === 0) throw new Error('down'); return 'second try' } })
    const t = await d.voiceUploadUrl('moments', 'ana', 'p2', { messageId: 'r-abcdefgh', contentType: 'audio/mp4', size: 10, durationSec: 4 }) as { url: string; requiredHeaders: Record<string, string> }
    upload(b, t)
    await store.attachReaction('ana', 'p2', { commentId: 'r-abcdefgh', contentType: 'audio/mp4', durationSec: 4 })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await settle()
    // The discussion's own rule: the person who said it is the one who tries again.
    await expect(store.retranscribeReaction('ben', 'p2', 'r-abcdefgh')).rejects.toThrow('only the person who recorded it')
    const again = await store.retranscribeReaction('ana', 'p2', 'r-abcdefgh')
    expect(again.comments?.map((c) => c.text)).toEqual(['second try'])
    expect((f.raw(host.collection, 'p2') as unknown as Snap).comments).toBeUndefined()
  })

  it('every reader follows the discussion: counts, the new dot, receipts; before it is opened, the old conversation', async () => {
    const { store, d, f } = setup()
    const tile = async (m: M) => (await store.listWitnessed(m)).find((r) => r.id === 'p1')
    await store.patchSnap('ana', 'p1', { kind: 'witness' })
    expect(f.all('snap_discussions')).toEqual({})
    expect((await tile('ana'))?.reactions).toEqual({ emoji: 1, comments: 1 })
    expect((await store.getSnapView('ana', 'p1'))?.comments?.[0]).toMatchObject({ id: 'c-first-001', reactions: [{ by: 'ana', emoji: '❤️' }] })
    await d.patch('moments', 'ana', 'p1', { kind: 'reply', text: 'One more' })
    expect((await tile('ana'))?.reactions).toEqual({ emoji: 1, comments: 2 })
    expect((await store.getSnapView('ben', 'p1'))?.comments?.map((c) => c.text)).toEqual(['Guess where', 'One more'])
    const news = async (m: M) => (await store.cowitnessSummary(m, at(3))).hasNew
    expect(await news('ben')).toBe(true)
    expect((await store.readSnaps()).find((s) => s.id === 'p1')?.comments).toHaveLength(2)
  })

  it('someone who may not see the moment writes and reads nothing in its discussion', async () => {
    const { store, f, host } = setup()
    f.seed(host.collection, { gone: { ...OLD, hiddenAt: at(5) } })
    for (const p of [{ kind: 'reaction', emoji: '🥹', value: true }, { kind: 'witness', text: 'hi' }] as const) {
      await expect(store.patchSnap('ana', 'gone', p)).rejects.toMatchObject({ status: 404 })
    }
    await expect(store.reactionAudioUrl('ana', 'gone', 'c-first-001')).rejects.toMatchObject({ status: 404 })
    expect(f.all('snap_discussions')).toEqual({})
  })

  it('off: the old comments work as they did, and no discussion is read or written', async () => {
    const { routes, f, host, news } = setup({ on: false, discussion: false })
    const res = await routes.snap.PATCH(req('PATCH', { kind: 'witness', text: 'Here' }), id('p1'))
    expect(res.status).toBe(200)
    expect((await routes.snap.PATCH(req('PATCH', { kind: 'comment', text: 'Too' }), id('p1'))).status).toBe(200)
    expect((f.raw(host.collection, 'p1') as unknown as Snap).comments?.map((c) => c.text)).toEqual(['Guess where', 'Here', 'Too'])
    expect(f.all('snap_discussions')).toEqual({})
    expect(news).not.toHaveBeenCalled()
  })
})
