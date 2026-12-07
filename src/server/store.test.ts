import { afterEach, describe, expect, it, vi } from 'vitest'
import { RuleError } from '../errors.js'
import { createCowitnessStore } from './store.js'
import { createCowitnessHandlers } from './handlers.js'
import { commentMarks } from '../snap-rules.js'
import { fakeHost } from '../../test/support/fake-host.js'

const stored = (by: string, o: Record<string, unknown> = {}) => ({
  by, caption: '', kind: 'photo', takenAt: '2026-09-30T08:00:00', width: 3, height: 4,
  paths: { original: 'p/original/x.jpg', display: 'p/display/x.jpg', thumb: 'p/thumb/x.jpg' },
  witnessedAt: null, hiddenAt: null, createdAt: '2026-09-30T08:00:00.000Z', ...o,
})
function setup(opts: Parameters<typeof fakeHost>[0] = {}) {
  const { host, f, b } = fakeHost(opts)
  f.seed(host.collection, {
    x1: stored('ben', { createdAt: '2026-09-30T09:00:00.000Z' }),
    x2: stored('ana', { witnessedAt: '2026-09-30T10:00:00.000Z' }),
    x3: stored('ben', { hiddenAt: '2026-09-30T11:00:00.000Z' }),
  })
  return { host, f, b, store: createCowitnessStore(host) }
}
const AUDIO = 'p/snaps-audio/x1/r-abcdefgh.m4a'
const attach = { commentId: 'r-abcdefgh', contentType: 'audio/mp4', durationSec: 4 }

describe('filing a snap', () => {
  it('hands the host committed transcript words for search indexing, without making hook failures lose them', async () => {
    const settled = vi.fn(async () => { throw new Error('index temporarily unavailable') })
    const { b, f, store } = setup({ transcription: { languages: ['en'], transcribe: async () => 'searchable reply', settled } })
    b.put(AUDIO, Buffer.from('aa'))
    await store.attachReaction('ana', 'x1', attach)
    const done = await store.transcribeReaction('x1', attach.commentId)
    expect(done.comments?.[0].text).toBe('searchable reply')
    expect(settled).toHaveBeenCalledWith(expect.objectContaining({ id: 'x1', comments: expect.arrayContaining([expect.objectContaining({ text: 'searchable reply' })]) }))
    expect(f.raw('snaps', 'x1')?.comments).toEqual(done.comments)
  })

  it('a discarded wordless reaction stays stored and cannot be played or transcribed again', async () => {
    const { b, f, store } = setup({ transcription: { languages: [], transcribe: async () => '' } })
    b.put(AUDIO, Buffer.from('aa'))
    await store.attachReaction('ana', 'x1', attach)
    await store.transcribeReaction('x1', attach.commentId)
    await store.patchSnap('ana', 'x1', { kind: 'discard-reaction', commentId: attach.commentId })
    expect(f.raw('snaps', 'x1')?.comments).toEqual(expect.arrayContaining([expect.objectContaining({ discardedAt: expect.any(String) })]))
    await expect(store.reactionAudioUrl('ana', 'x1', attach.commentId)).rejects.toMatchObject({ status: 404 })
    await expect(store.retranscribeReaction('ana', 'x1', attach.commentId)).rejects.toMatchObject({ status: 404 })
    expect((await b.bucket.file(AUDIO).exists())[0]).toBe(true)
  })
  it("goes through the app's own pipeline, into the app's list, unwitnessed", async () => {
    const { host, f, store } = setup()
    const s = await store.finalizeSnapPhoto('ana', 'x9', { caption: ' lunch ' })
    expect(host.media.filePhoto).toHaveBeenCalledWith('ana', 'x9', undefined, expect.objectContaining({ ref: expect.objectContaining({ id: 'x9' }) }))
    expect(s).toMatchObject({ id: 'x9', by: 'ana', caption: 'lunch', witnessedAt: null, hiddenAt: null })
    expect(f.raw('snaps', 'x9')).toMatchObject({ by: 'ana', caption: 'lunch', kind: 'photo' })
  })

  it('refuses a caption over the cap before the upload is touched', async () => {
    const { host, store } = setup()
    await expect(store.finalizeSnapPhoto('ana', 'x9', { caption: 'x'.repeat(501) })).rejects.toMatchObject({ status: 400 })
    expect(host.media.filePhoto).not.toHaveBeenCalled()
  })

  it('files a video with the dimensions it was sent', async () => {
    const { store } = setup()
    const s = await store.finalizeSnapVideo('ben', 'v1', { meta: { durationSec: 3, width: 720, height: 1280 } })
    expect(s).toMatchObject({ kind: 'video', width: 720, height: 1280, by: 'ben' })
  })
})

describe('reading with the streak switched off', () => {
  it('sends no streak rows at all, and the home reads as before', async () => {
    const { store } = setup({ features: { streak: false } })
    const home = await store.listCowitness('ana')
    expect(home.streak).toEqual([])
    expect(home.rows.map((r) => r.id)).toEqual(['x1'])
    expect(home.witnessed).toBe(1)
  })
})

const SW = { kinds: ['shipped'], words: { label: 'l', line: 'n', yes: 'y' }, postingDefault: true }
describe('pluma moments in a store', () => {
  it('stay out of the streak rows, wait in the queue and its count, and appear on the home', async () => {
    const { f, store } = setup({ features: { plumaPosts: true }, pluma: { member: async () => 'ana', check: async () => null, switches: SW, collection: 'pluma', pairUrl: () => 'u' } })
    f.seed('snaps', { pm: stored('ben', { origin: 'pluma', extra: { key: 'k1' }, createdAt: '2026-09-30T12:00:00.000Z' }) })
    const home = await store.listCowitness('ana')
    expect(home.rows.map((r) => r.id)).toContain('pm')
    expect(home.rows.find((r) => r.id === 'pm')?.origin).toBe('pluma')
    expect(home.streak.map((r) => r.id)).not.toContain('pm')
    expect(home.queue.map((s) => s.id)).toContain('pm')
    expect((await store.cowitnessSummary('ana', '2026-09-01T00:00:00.000Z')).waiting).toBe(2)
  })
  it('once witnessed, a pluma moment leaves the home and the queue for the witnessed shelf, and no streak moves', async () => {
    const { f, store } = setup({ features: { plumaPosts: true }, pluma: { member: async () => 'ana', check: async () => null, switches: SW, collection: 'pluma', pairUrl: () => 'u' } })
    f.seed('snaps', { pm: stored('ben', { origin: 'pluma', extra: { key: 'k1' }, createdAt: '2026-09-30T12:00:00.000Z' }) })
    const streakOf = async (m: 'ana' | 'ben') => (await store.listCowitness(m)).streak.map((r) => r.id).sort()
    const before = { ana: await streakOf('ana'), ben: await streakOf('ben') }
    await store.patchSnap('ana', 'pm', { kind: 'witness' })
    const home = await store.listCowitness('ana')
    expect(home.rows.map((r) => r.id)).not.toContain('pm')
    expect(home.queue.map((s) => s.id)).not.toContain('pm')
    expect((await store.listWitnessed('ana')).map((r) => r.id)).toContain('pm')
    expect(f.raw('snaps', 'pm')).toMatchObject({ witnessedAt: expect.any(String) })
    expect({ ana: await streakOf('ana'), ben: await streakOf('ben') }).toEqual(before)
  })
})

describe('who sees a pluma moment', () => {
  const pm = stored('ben', { origin: 'pluma', extra: { key: 'k1' }, createdAt: '2026-09-30T12:00:00.000Z' })
  const seeded = (features?: Parameters<typeof fakeHost>[0]['features']) => {
    const { f, store } = setup({ features, pluma: { member: async () => 'ana', check: async () => null, switches: SW, collection: 'pluma', pairUrl: () => 'u', viewers: async () => ['ben'] } })
    f.seed('snaps', { pm })
    return store
  }
  it('answers a non-viewer 404 on the snap page, the reaction ticket and a patch, exactly as for a missing snap', async () => {
    const store = seeded({ plumaPosts: true })
    expect(await store.getSnapView('ana', 'pm')).toBeNull()
    expect(await store.getSnapView('ana', 'nope')).toBeNull()
    await expect(store.reactionUploadUrl('ana', 'pm', { contentType: 'audio/mp4', size: 99, durationSec: 4, commentId: 'r-abcdefgh' })).rejects.toMatchObject({ status: 404, message: 'snap not found' })
    await expect(store.patchSnap('ana', 'pm', { kind: 'comment', text: 'hi' })).rejects.toMatchObject({ status: 404, message: 'snap not found' })
    expect(await store.getSnapView('ben', 'pm')).not.toBeNull()
  })
  it('keeps it from a non-viewer even when the feature is off', async () => {
    const store = seeded()
    expect(await store.getSnapView('ana', 'pm')).toBeNull()
    expect((await store.listCowitness('ana')).rows.map((r) => r.id)).not.toContain('pm')
  })
})

describe('reading with the home as the last day', () => {
  afterEach(() => { vi.useRealTimers() })
  it('the home shows the last 24 hours whoever witnessed them, and the shelf holds everything older, deleted never', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-30T20:00:00.000Z'))
    const { store } = setup({ features: { home: 'today' } })
    const home = await store.listCowitness('ana')
    expect(home.rows.map((r) => r.id).sort()).toEqual(['x1', 'x2'])
    expect(home.witnessed).toBe(0)
    vi.setSystemTime(new Date('2026-10-01T08:30:00.000Z'))
    const later = await store.listCowitness('ana')
    expect(later.rows.map((r) => r.id)).toEqual(['x1'])
    expect(later.witnessed).toBe(1)
    expect((await store.listWitnessed('ana')).map((r) => r.id)).toEqual(['x2'])
    expect(later.streak.map((r) => r.id).sort()).toEqual(['x1', 'x2'])
  })
})

describe('reading with the home as open or recent', () => {
  afterEach(() => { vi.useRealTimers() })
  it('a seen moment from the last two days stays on the home, and leaves for the shelf only after 48 hours', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-30T20:00:00.000Z'))
    const { store } = setup({ features: { home: 'open-or-recent' } })
    const home = await store.listCowitness('ana')
    expect(home.rows.map((r) => r.id).sort()).toEqual(['x1', 'x2'])
    expect(home.witnessed).toBe(0)
    vi.setSystemTime(new Date('2026-10-02T09:00:00.000Z'))
    const later = await store.listCowitness('ana')
    expect(later.rows.map((r) => r.id)).toEqual(['x1'])
    expect(later.witnessed).toBe(1)
    expect((await store.listWitnessed('ana')).map((r) => r.id)).toEqual(['x2'])
  })
})

describe('reading', () => {
  it('lists what this person can see, with signed media', async () => {
    const { store } = setup()
    const list = await store.listSnaps('ana')
    expect(list.map((s) => s.id).sort()).toEqual(['x1', 'x2'])
    expect(list[0].thumbUrl).toBe('signed:p/thumb/x.jpg')
  })

  it('gives the home its open tiles, its queue, its streak rows and the shelf count from one read', async () => {
    const { store } = setup()
    const home = await store.listCowitness('ana')
    expect(home.rows.map((r) => [r.id, r.thumbUrl])).toEqual([['x1', 'signed:p/thumb/x.jpg']])
    expect(home.queue.map((s) => s.id)).toEqual(['x1'])
    expect(home.streak.map((r) => r.id).sort()).toEqual(['x1', 'x2'])
    expect(home.streak.every((r) => r.thumbUrl === null)).toBe(true)
    expect(home.witnessed).toBe(1)
    expect((await store.listWitnessed('ana')).map((r) => r.id)).toEqual(['x2'])
    expect((await store.listQueue('ben')).map((s) => s.id)).toEqual([])
  })

  it('answers a snap hidden from this person exactly as a missing one', async () => {
    const { store } = setup()
    expect(await store.getSnapView('ana', 'x3')).toBeNull()
    expect(await store.getSnapView('ana', 'nope')).toBeNull()
    await expect(store.patchSnap('ana', 'x3', { kind: 'comment', text: 'hi' })).rejects.toMatchObject({ status: 404, message: 'snap not found' })
    expect(await store.getSnapView('ben', 'x3')).toMatchObject({ id: 'x3' })
  })

  it('counts the tile and signs the cover', async () => {
    const { store } = setup()
    expect(await store.cowitnessSummary('ana', '1970-01-01T00:00:00.000Z')).toEqual({ count: 2, coverUrl: 'signed:p/thumb/x.jpg', hasNew: true, waiting: 1 })
  })
})

describe('a spoken reaction', () => {
  it('goes up on a create-once signed PUT under the app prefix, or not at all if already there', async () => {
    const { b, store } = setup()
    const t = await store.reactionUploadUrl('ana', 'x1', { contentType: 'audio/mp4', size: 99, durationSec: 4, commentId: 'r-abcdefgh' })
    expect(t).toMatchObject({ commentId: 'r-abcdefgh', url: `https://signed.example/write/${AUDIO}` })
    expect(t).toMatchObject({ requiredHeaders: { 'Content-Type': 'audio/mp4', 'x-goog-if-generation-match': '0', 'x-goog-content-length-range': '0,41943040' } })
    b.put(AUDIO, Buffer.from('aa'))
    expect(await store.reactionUploadUrl('ana', 'x1', { contentType: 'audio/mp4', size: 99, durationSec: 4, commentId: 'r-abcdefgh' })).toEqual({ commentId: 'r-abcdefgh', uploaded: true })
    await expect(store.reactionUploadUrl('ana', 'x1', { contentType: 'audio/mp4', size: 99, durationSec: 4, commentId: 'short' })).rejects.toMatchObject({ status: 400 })
  })

  it('is filed once per id, transcribing, only after its bytes are stored', async () => {
    const { b, f, store } = setup()
    await expect(store.attachReaction('ana', 'x1', attach)).rejects.toMatchObject({ status: 404, message: 'that recording did not finish uploading' })
    b.put(AUDIO, Buffer.from('aa'))
    const first = await store.attachReaction('ana', 'x1', attach)
    expect(first.created).toBe(true)
    expect(first.snap.comments?.[0]).toMatchObject({ id: 'r-abcdefgh', by: 'ana', text: '', recording: { path: AUDIO, contentType: 'audio/mp4', durationSec: 4, status: 'transcribing' } })
    expect((await store.attachReaction('ana', 'x1', attach)).created).toBe(false)
    expect(f.raw('snaps', 'x1')?.comments).toHaveLength(1)
    expect(await store.reactionAudioUrl('ben', 'x1', 'r-abcdefgh')).toBe(`signed:${AUDIO}`)
  })

  it("is written down by the app's transcriber, in the language asked for", async () => {
    const { host, b, store } = setup()
    b.put(AUDIO, Buffer.from('aa'))
    await store.attachReaction('ana', 'x1', attach)
    const done = await store.transcribeReaction('x1', 'r-abcdefgh')
    expect(host.transcription!.transcribe).toHaveBeenCalledWith(Buffer.from('aa'), 'audio/mp4', { language: 'auto', speaker: 'ana' })
    expect(done.comments?.[0]).toMatchObject({ text: 'hello there', recording: { path: AUDIO } })
    expect(done.comments?.[0].recording?.status).toBeUndefined()
  })

  it("Try again waits out a live job, then re-transcribes in the language asked for", async () => {
    const { host, b, f, store } = setup()
    b.put(AUDIO, Buffer.from('aa'))
    await store.attachReaction('ana', 'x1', attach)
    await expect(store.retranscribeReaction('ben', 'x1', 'r-abcdefgh', 'fr')).rejects.toMatchObject({ status: 409, message: 'this reaction is still being transcribed' })
    await store.transcribeReaction('x1', 'r-abcdefgh')
    const again = await store.retranscribeReaction('ben', 'x1', 'r-abcdefgh', 'fr')
    expect(host.transcription!.transcribe).toHaveBeenLastCalledWith(Buffer.from('aa'), 'audio/mp4', { language: 'fr', speaker: 'ana' })
    expect(again.comments?.[0].recording?.language).toBe('fr')
    expect(f.raw('snaps', 'x1')?.comments).toHaveLength(1)
  })

  it("keeps the transcriber's own refusal words, and says something plain for anything else", async () => {
    class HostError extends Error { constructor(m: string, public status: number) { super(m) } }
    const transcribe = vi.fn()
      .mockRejectedValueOnce(new HostError('that recording is too long for the transcriber to take in one piece', 400))
      .mockRejectedValueOnce(new Error('socket hang up'))
    const { b, store } = setup({ transcription: { languages: ['en'], transcribe }, isRefusal: (e) => e instanceof HostError })
    b.put(AUDIO, Buffer.from('aa'))
    await store.attachReaction('ana', 'x1', attach)
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const first = await store.transcribeReaction('x1', 'r-abcdefgh')
    expect(first.comments?.[0].recording).toMatchObject({ status: 'failed', reason: 'that recording is too long for the transcriber to take in one piece' })
    const second = await store.retranscribeReaction('ana', 'x1', 'r-abcdefgh')
    expect(second.comments?.[0].recording).toMatchObject({ status: 'failed', reason: 'the recording could not be made out' })
    spy.mockRestore()
  })

  it("keeps the package's own refusal words when the host supplies its own hook", async () => {
    class HostError extends Error { constructor(m: string, public status: number) { super(m) } }
    const transcribe = vi.fn().mockRejectedValue(new RuleError('that recording is no longer in storage', 404))
    const { b, store } = setup({ transcription: { languages: ['en'], transcribe }, isRefusal: (e) => e instanceof HostError })
    b.put(AUDIO, Buffer.from('aa'))
    await store.attachReaction('ana', 'x1', attach)
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const done = await store.transcribeReaction('x1', 'r-abcdefgh')
    expect(done.comments?.[0].recording).toMatchObject({ status: 'failed', reason: 'that recording is no longer in storage' })
    spy.mockRestore()
  })

  it("shows a client only the host's own refusals: a status on a foreign error is not enough", async () => {
    class ClientError extends Error { constructor(m: string, public status: number) { super(m) } }
    const transcribe = vi.fn().mockRejectedValue(new ClientError('bucket my-private-bucket denied', 403))
    const { b, store } = setup({ transcription: { languages: ['en'], transcribe } })
    b.put(AUDIO, Buffer.from('aa'))
    await store.attachReaction('ana', 'x1', attach)
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const done = await store.transcribeReaction('x1', 'r-abcdefgh')
    expect(done.comments?.[0].recording).toMatchObject({ status: 'failed', reason: 'the recording could not be made out' })
    spy.mockRestore()
  })

  it('in an app with no transcriber, is filed playable with no words, and Try again says so', async () => {
    const { b, store } = setup({ transcription: null })
    b.put(AUDIO, Buffer.from('aa'))
    const { snap } = await store.attachReaction('ana', 'x1', attach)
    expect(snap.comments?.[0].recording).toEqual({ path: AUDIO, contentType: 'audio/mp4', durationSec: 4 })
    await expect(store.retranscribeReaction('ana', 'x1', 'r-abcdefgh')).rejects.toMatchObject({ status: 404, message: 'transcription is not available' })
    await expect(store.transcribeReaction('x1', 'r-abcdefgh')).rejects.toMatchObject({ status: 404 })
  })
})

describe('stored data', () => {
  it('keeps a field this version does not know when a record is written back', async () => {
    const { f, store } = setup()
    f.seed('snaps', { y1: stored('ben', { futureField: { nested: [1, 2] }, comments: [{ id: 'c1', by: 'ben', text: 'hi', at: '2026-09-30T09:30:00.000Z', futureComment: 'kept' }] }) })
    await store.patchSnap('ana', 'y1', { kind: 'comment', text: 'hello' })
    const raw = f.raw('snaps', 'y1')!
    expect(raw.futureField).toEqual({ nested: [1, 2] })
    expect(raw.comments).toHaveLength(2)
    expect((raw.comments as Array<Record<string, unknown>>)[0].futureComment).toBe('kept')
    expect(raw).toMatchObject({ by: 'ben', paths: { thumb: 'p/thumb/x.jpg' }, witnessedAt: null, hiddenAt: null })
  })
})

describe('a host must supply what its options need', () => {
  it('builds with no options, as before', () => {
    expect(() => createCowitnessStore(fakeHost().host)).not.toThrow()
  })
  it('names the missing part for each option that needs one', () => {
    const { host } = fakeHost()
    expect(() => createCowitnessStore({ ...host, features: { witnessing: 'audience' } })).toThrow(/people\(\)/)
    expect(() => createCowitnessStore({ ...host, features: { justUs: true } })).toThrow(/people\(\)/)
    expect(() => createCowitnessStore({ ...host, features: { tags: true } })).toThrow(/tags\.list/)
    expect(() => createCowitnessStore({ ...host, features: { prompts: true } })).toThrow(/prompts/)
    expect(() => createCowitnessStore({ ...host, features: { voiceSnaps: true } })).not.toThrow()
  })
  it('refuses a part that is there but is not the shape its option needs, naming the option and the part', () => {
    const { host } = fakeHost()
    const people = async () => []
    const prompts = { collection: 'prompt-claims', timeZone: 'America/Los_Angeles', people: async () => [], save: async () => {}, nudge: () => {} }
    expect(() => createCowitnessStore({ ...host, features: { prompts: true }, prompts })).not.toThrow()
    expect(() => createCowitnessStore({ ...host, features: { witnessing: 'audience' }, people })).not.toThrow()
    expect(() => createCowitnessStore({ ...host, features: { tags: true }, tags: { list: async () => [] } })).not.toThrow()
    const bad = (part: Record<string, unknown>) => ({ ...host, ...part }) as never
    expect(() => createCowitnessStore(bad({ features: { witnessing: 'audience' }, people: [] }))).toThrow(/people\(\).*audience/)
    expect(() => createCowitnessStore(bad({ features: { justUs: true }, people: 'ana' }))).toThrow(/people\(\)/)
    expect(() => createCowitnessStore(bad({ features: { tags: true }, tags: { list: [] } }))).toThrow(/tags\.list.*tags/)
    expect(() => createCowitnessStore(bad({ features: { tags: true }, tags: { list: async () => [], max: 0 } }))).toThrow(/tags\.max/)
    for (const key of ['people', 'save', 'nudge'] as const) {
      const { [key]: _gone, ...rest } = prompts
      expect(() => createCowitnessStore(bad({ features: { prompts: true }, prompts: rest }))).toThrow(new RegExp(`prompts\\.${key}.*capture reminders`))
      expect(() => createCowitnessStore(bad({ features: { prompts: true }, prompts: { ...prompts, [key]: 'x' } }))).toThrow(new RegExp(`prompts\\.${key}`))
    }
    expect(() => createCowitnessStore(bad({ features: { prompts: true }, prompts: { ...prompts, collection: '' } }))).toThrow(/prompts\.collection/)
    expect(() => createCowitnessStore(bad({ features: { prompts: true }, prompts: { ...prompts, timeZone: 7 } }))).toThrow(/prompts\.timeZone/)
  })
  it('says which options it runs with', () => {
    expect(createCowitnessStore(fakeHost().host).features.witnessing).toBe('each-other')
  })
})

describe('filePlumaPost', () => {
  const vid = { durationSec: 4, width: 390, height: 844 }
  it('files the extras first, then the main picture with more and its links, in one record', async () => {
    const { host, f } = fakeHost({ features: { plumaPosts: true }, pluma: { member: async () => 'ana', check: async () => null, switches: SW, collection: 'pluma', pairUrl: () => 'u' } })
    const store = createCowitnessStore(host)
    const links = [{ start: 0, end: 8, url: 'https://github.com/a/b/commit/a6938303d' }]
    const s = await store.filePlumaPost('ana', [{ kind: 'photo', photoId: 'p1' }, { kind: 'photo', photoId: 'p2' }, { kind: 'video', photoId: 'p3', meta: vid }],
      { caption: 'the gate is live', captionLinks: links, extra: { key: 'k1' } })
    expect(host.media.fileMore).toHaveBeenCalledWith('ana', [{ kind: 'photo', photoId: 'p2' }, { kind: 'video', photoId: 'p3', meta: vid }])
    expect(f.raw('snaps', 'p1')).toMatchObject({ origin: 'pluma', captionLinks: links, more: [{ kind: 'photo' }, { kind: 'video' }] })
    expect(s.id).toBe('p1')
    expect((await store.getSnapView('ana', 'p1'))?.more).toHaveLength(2)
  })
  it('files no record when an extra fails, and files extras through the photo pipeline when the app has no fileMore', async () => {
    const { host, f } = fakeHost({ features: { plumaPosts: true }, pluma: { member: async () => 'ana', check: async () => null, switches: SW, collection: 'pluma', pairUrl: () => 'u' } })
    ;(host.media.fileMore as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new RuleError('upload not found or expired', 400))
    const store = createCowitnessStore(host)
    await expect(store.filePlumaPost('ana', [{ kind: 'photo', photoId: 'p1' }, { kind: 'photo', photoId: 'p2' }], { caption: 'x', captionLinks: [], extra: { key: 'k1' } })).rejects.toThrow(/expired/)
    expect(f.raw('snaps', 'p1')).toBeUndefined()
    // With no fileMore of its own, the app's photo pipeline files the extra into the side list.
    delete (host.media as { fileMore?: unknown }).fileMore
    await store.filePlumaPost('ana', [{ kind: 'photo', photoId: 'p1' }, { kind: 'photo', photoId: 'p2' }], { caption: 'x', captionLinks: [], extra: { key: 'k1' } })
    expect(f.raw('snaps-more', 'p2')).toMatchObject({ snapId: 'p1' })
    expect(f.raw('snaps', 'p1')).toMatchObject({ more: [{ kind: 'photo' }] })
  })
})

describe('a member files several pictures as one snap', () => {
  const vid = { durationSec: 4, width: 390, height: 844 }
  it('files the extras through the app\'s fileMore, then the main picture with them in its more', async () => {
    const { host, f, store } = setup()
    const s = await store.finalizeSnapPhoto('ana', 'm1', { caption: 'the walk', more: [{ kind: 'photo', photoId: 'm2' }, { kind: 'video', photoId: 'm3', meta: vid }] })
    expect(host.media.fileMore).toHaveBeenCalledWith('ana', [{ kind: 'photo', photoId: 'm2' }, { kind: 'video', photoId: 'm3', meta: vid }])
    expect(s.id).toBe('m1')
    expect(f.raw('snaps', 'm1')).toMatchObject({ by: 'ana', caption: 'the walk', more: [{ kind: 'photo' }, { kind: 'video' }] })
    expect(f.raw('snaps', 'm2')).toBeUndefined()
    const view = await store.getSnapView('ana', 'm1')
    expect(view?.more).toHaveLength(2)
  })
  it('with no fileMore, files each extra through the app\'s own photo and video pipeline into a side list, never as its own snap', async () => {
    const { host, f, store } = setup()
    delete (host.media as { fileMore?: unknown }).fileMore
    ;(host.media.urls as ReturnType<typeof vi.fn>).mockImplementation(async (s: { paths: { thumb: string; display: string } }) => ({ thumbUrl: `signed:${s.paths.thumb}`, displayUrl: `signed:${s.paths.display}` }))
    await store.finalizeSnapVideo('ana', 'v1', { caption: '', meta: vid, more: [{ kind: 'photo', photoId: 'm2', clientTakenAt: '2026-12-04T09:00:00.000Z' }, { kind: 'video', photoId: 'm3', meta: vid }] })
    expect((host.media.filePhoto as ReturnType<typeof vi.fn>).mock.calls[0].slice(0, 3)).toEqual(['ana', 'm2', '2026-12-04T09:00:00.000Z'])
    expect((host.media.fileVideo as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[1])).toEqual(['m3', 'v1'])
    expect(f.raw('snaps', 'm2')).toBeUndefined()
    expect(f.raw('snaps', 'm3')).toBeUndefined()
    expect(f.raw('snaps-more', 'm2')).toMatchObject({ by: 'ana', snapId: 'v1', kind: 'photo' })
    expect(f.raw('snaps', 'v1')).toMatchObject({ kind: 'video', more: [{ kind: 'photo' }, { kind: 'video' }] })
    // The app's urls() signs only the main picture; the package signs each extra through the same call.
    const view = await store.getSnapView('ana', 'v1')
    expect(view?.more).toEqual([
      { kind: 'photo', thumbUrl: 'signed:p/thumb/x.jpg', displayUrl: 'signed:p/display/x.jpg' },
      { kind: 'video', thumbUrl: 'signed:p/thumb/x.jpg', displayUrl: 'signed:p/display/x.jpg' },
    ])
  })
  it('checks the caption before any extra is filed, and files no snap when an extra fails', async () => {
    const { host, f, store } = setup()
    await expect(store.finalizeSnapPhoto('ana', 'm1', { caption: 'x'.repeat(501), more: [{ kind: 'photo', photoId: 'm2' }] })).rejects.toThrow(/caption/)
    expect(host.media.fileMore).not.toHaveBeenCalled()
    ;(host.media.fileMore as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new RuleError('upload not found or expired', 400))
    await expect(store.finalizeSnapPhoto('ana', 'm1', { caption: '', more: [{ kind: 'photo', photoId: 'm2' }] })).rejects.toThrow(/expired/)
    expect(f.raw('snaps', 'm1')).toBeUndefined()
  })
  it('a single picture files exactly as before', async () => {
    const { host, f, store } = setup()
    await store.finalizeSnapPhoto('ana', 'm1', { caption: 'one' })
    expect(host.media.fileMore).not.toHaveBeenCalled()
    expect(f.raw('snaps', 'm1')?.more).toBeUndefined()
  })
  it('completes a snap filed without its extras: the extras are filed and joined to it, the rest of it untouched', async () => {
    const { host, f, store } = setup()
    await store.finalizeSnapPhoto('ana', 'm1', { caption: 'one' })
    const s = await store.completeCarousel('ana', 'm1', [{ kind: 'photo', photoId: 'm2' }, { kind: 'photo', photoId: 'm3' }])
    expect(host.media.fileMore).toHaveBeenCalledWith('ana', [{ kind: 'photo', photoId: 'm2' }, { kind: 'photo', photoId: 'm3' }])
    expect(s?.id).toBe('m1')
    expect(f.raw('snaps', 'm1')).toMatchObject({ by: 'ana', caption: 'one', more: [{ kind: 'photo' }, { kind: 'photo' }] })
    expect((await store.getSnapView('ana', 'm1'))?.more).toHaveLength(2)
  })
  it('puts the snap\'s own picture at the place it was picked, `at`, so the carousel keeps the order it was chosen in', async () => {
    const { host, f, store } = setup()
    ;(host.media.fileMore as ReturnType<typeof vi.fn>).mockImplementationOnce(async (_m: string, items: { photoId: string }[]) =>
      items.map((it) => ({ kind: 'photo', width: 1, height: 1, paths: { original: `o/${it.photoId}`, display: `d/${it.photoId}`, thumb: `t/${it.photoId}` } })))
    await store.finalizeSnapPhoto('ana', 'm1', { caption: 'one' })
    const own = f.raw('snaps', 'm1')!.paths
    await store.completeCarousel('ana', 'm1', [{ kind: 'photo', photoId: 'a' }, { kind: 'photo', photoId: 'b' }, { kind: 'photo', photoId: 'c' }], 2)
    const doc = f.raw('snaps', 'm1')!
    expect(doc.paths).toEqual({ original: 'o/a', display: 'd/a', thumb: 't/a' })
    expect(doc.more.map((x: { paths: unknown }) => x.paths)).toEqual([{ original: 'o/b', display: 'd/b', thumb: 't/b' }, own, { original: 'o/c', display: 'd/c', thumb: 't/c' }])
    expect(doc).toMatchObject({ by: 'ana', caption: 'one', kind: 'photo' })
    await expect(store.completeCarousel('ana', 'm1', [{ kind: 'photo', photoId: 'z' }], 5)).rejects.toMatchObject({ status: 409 })
  })
  it('refuses a place outside the carousel before filing anything', async () => {
    const { host, store } = setup()
    await store.finalizeSnapPhoto('ana', 'm1', { caption: 'one' })
    await expect(store.completeCarousel('ana', 'm1', [{ kind: 'photo', photoId: 'a' }], 2)).rejects.toMatchObject({ status: 400 })
    expect(host.media.fileMore).not.toHaveBeenCalled()
  })
  it('completes nothing that is absent, someone else\'s, or already a carousel, and files no extra for it', async () => {
    const { host, store } = setup()
    expect(await store.completeCarousel('ana', 'none', [{ kind: 'photo', photoId: 'm2' }])).toBeNull()
    await store.finalizeSnapPhoto('ana', 'm1', { caption: 'one' })
    await expect(store.completeCarousel('ben', 'm1', [{ kind: 'photo', photoId: 'm2' }])).rejects.toMatchObject({ status: 404 })
    await store.completeCarousel('ana', 'm1', [{ kind: 'photo', photoId: 'm2' }])
    await expect(store.completeCarousel('ana', 'm1', [{ kind: 'photo', photoId: 'm3' }])).rejects.toMatchObject({ status: 409 })
    expect(host.media.fileMore).toHaveBeenCalledTimes(1)
  })
})

describe('reactions on one message (commentReactions)', () => {
  const thread = () => setup({ features: { commentReactions: true } })
  const seedThread = (f: ReturnType<typeof setup>['f']) => f.seed('snaps', {
    x1: stored('ben', { comments: [{ id: 'c1', by: 'ana', text: 'so good', at: '2026-09-30T09:01:00.000Z', hearts: { ben: '2026-09-30T09:02:00.000Z' } }] }),
  })
  const patch = (body: unknown) => new Request('https://x', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const id = { params: Promise.resolve({ id: 'x1' }) }

  it('puts any one emoji on a message and takes it back, without rewriting its old hearts', async () => {
    const { f, store } = thread()
    seedThread(f)
    await store.patchSnap('ben', 'x1', { kind: 'comment-reaction', comment: 'c1', emoji: '🦄', value: true }, { now: '2026-09-30T09:03:00.000Z' })
    expect(f.raw('snaps', 'x1')?.comments).toEqual([{ id: 'c1', by: 'ana', text: 'so good', at: '2026-09-30T09:01:00.000Z', hearts: { ben: '2026-09-30T09:02:00.000Z' }, reactions: [{ by: 'ben', emoji: '🦄', at: '2026-09-30T09:03:00.000Z' }] }])
    await store.patchSnap('ben', 'x1', { kind: 'comment-reaction', comment: 'c1', emoji: '🦄', value: false })
    expect((f.raw('snaps', 'x1')?.comments as { reactions?: unknown[] }[])[0].reactions).toEqual([])
    await expect(store.patchSnap('ben', 'x1', { kind: 'comment-reaction', comment: 'nope', emoji: '🦄', value: true })).rejects.toMatchObject({ status: 400 })
    await expect(store.patchSnap('ben', 'x1', { kind: 'comment-reaction', comment: 'c1', emoji: '🦄🦄', value: true })).rejects.toMatchObject({ status: 400 })
  })

  it('reads an old heart as a ❤️, so a ❤️ from the same person is not a second mark', async () => {
    const { f, store } = thread()
    seedThread(f)
    const same = await store.patchSnap('ben', 'x1', { kind: 'comment-reaction', comment: 'c1', emoji: '❤️', value: true })
    expect(same.comments?.[0].reactions).toBeUndefined()
    expect(commentMarks(same.comments![0])).toEqual([{ by: 'ben', emoji: '❤️', at: '2026-09-30T09:02:00.000Z' }])
    const more = await store.patchSnap('ana', 'x1', { kind: 'comment-reaction', comment: 'c1', emoji: '❤️', value: true }, { now: '2026-09-30T09:04:00.000Z' })
    expect(commentMarks(more.comments![0])).toEqual([{ by: 'ben', emoji: '❤️', at: '2026-09-30T09:02:00.000Z' }, { by: 'ana', emoji: '❤️', at: '2026-09-30T09:04:00.000Z' }])
  })

  it('tells the message\'s author through announce.commentReacted, once, never on a take-back', async () => {
    const { f, host } = thread()
    seedThread(f)
    const commentReacted = vi.fn()
    host.announce.commentReacted = commentReacted
    vi.mocked(host.member).mockResolvedValue('ben')
    const routes = createCowitnessHandlers(host)
    // Every request in the same millisecond: a repeat must still not be news.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-09-30T12:00:00.000Z'))
    try {
      expect((await routes.snap.PATCH(patch({ kind: 'comment-reaction', comment: 'c1', emoji: '🙏', value: true }), id)).status).toBe(200)
      await routes.snap.PATCH(patch({ kind: 'comment-reaction', comment: 'c1', emoji: '🙏', value: true }), id)
      await routes.snap.PATCH(patch({ kind: 'comment-reaction', comment: 'c1', emoji: '🙏', value: false }), id)
    } finally { vi.useRealTimers() }
    expect(commentReacted).toHaveBeenCalledTimes(1)
    expect(commentReacted).toHaveBeenCalledWith('ben', expect.objectContaining({ id: 'x1' }), expect.objectContaining({ id: 'c1', by: 'ana' }), '🙏')
    expect(host.announce.heart).not.toHaveBeenCalled()
  })

  it('without announce.commentReacted, a ❤️ is announced as a heart and any other emoji is quiet', async () => {
    const { f, host } = thread()
    f.seed('snaps', { x1: stored('ben', { comments: [{ id: 'c1', by: 'ana', text: 'so good', at: '2026-09-30T09:01:00.000Z' }] }) })
    vi.mocked(host.member).mockResolvedValue('ben')
    const routes = createCowitnessHandlers(host)
    await routes.snap.PATCH(patch({ kind: 'comment-reaction', comment: 'c1', emoji: '🔥', value: true }), id)
    expect(host.announce.heart).not.toHaveBeenCalled()
    await routes.snap.PATCH(patch({ kind: 'comment-reaction', comment: 'c1', emoji: '❤️', value: true }), id)
    expect(host.announce.heart).toHaveBeenCalledWith('ben', expect.objectContaining({ id: 'x1' }), expect.objectContaining({ id: 'c1' }))
  })

  it('is refused as an unknown kind where the option is off', async () => {
    const { f, host } = setup()
    seedThread(f)
    vi.mocked(host.member).mockResolvedValue('ben')
    const res = await createCowitnessHandlers(host).snap.PATCH(patch({ kind: 'comment-reaction', comment: 'c1', emoji: '🙏', value: true }), id)
    expect([res.status, await res.json()]).toEqual([400, { error: 'unknown patch kind' }])
  })
})
