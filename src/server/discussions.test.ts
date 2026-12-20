// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
const { scheduled } = vi.hoisted(() => ({ scheduled: [] as Promise<unknown>[] }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (fn: () => Promise<unknown>) => { scheduled.push(fn()) } }))
import { createDiscussions, snapDiscussionSeed, type DiscussionHost } from './discussions.js'
import { fakeFirestore } from '../../test/support/fake-firestore.js'
import { fakeBucket } from '../../test/support/fake-bucket.js'
import { RuleError } from '../errors.js'
import type { Discussion } from '../discussion-thread.js'

type M = 'ana' | 'ben' | 'cy'
type T = 'sessions' | 'bios'
const settle = () => Promise.all(scheduled.splice(0))

// A family-sized host: ana shared session s1, ben and cy see it too; a stranger sees nothing. The
// session's old replies are the seed. Voice is kept for sessions and not for bios.
function setup(opts: { on?: boolean; owner?: M | null; transcribe?: (audio: Buffer) => Promise<string>; signedUrl?: (path: string) => Promise<string>; commentImages?: DiscussionHost<M, T>['commentImages'] } = {}) {
  const f = fakeFirestore()
  const b = fakeBucket()
  f.seed('sessions', { s1: { sharedBy: 'ana', replies: [{ by: 'ben', text: 'Old reply', at: '2031-01-01T00:00:00.000Z' }] }, s2: { sharedBy: 'ben' } })
  let who: M | null = 'ana'
  const announce = vi.fn()
  const index = vi.fn()
  const count = vi.fn()
  const seed = vi.fn(async (tile: T, itemId: string, tx: { get(r: unknown): Promise<{ exists: boolean; data(): Record<string, unknown> | undefined }> }) => {
    if (tile !== 'sessions') return null
    const doc = await tx.get(f.db.collection('sessions').doc(itemId))
    const replies = (doc.data()?.replies ?? []) as { by: string; text: string; at: string }[]
    if (!replies.length) return null
    return { itemId, messages: replies.map((r) => ({ ...r, reactions: [] })), reactions: [], lastBy: replies.at(-1)!.by, updatedAt: replies.at(-1)!.at } satisfies Discussion
  })
  const transcribe = vi.fn(opts.transcribe ?? (async () => 'hello there'))
  const host: DiscussionHost<M, T> = {
    member: async () => who,
    db: () => f.db,
    tiles: { sessions: { collection: 'fy_session_discussions', voice: 'kept' }, bios: { collection: 'fy_bio_discussions' } },
    sees: async (tile, m, itemId) => tile === 'sessions' ? ['s1', 's2'].includes(itemId) : itemId === 'b1' && m !== 'cy',
    owner: async (tile, itemId) => opts.owner !== undefined ? opts.owner : tile === 'sessions' ? (itemId === 's1' ? 'ana' : 'ben') : null,
    audience: async () => ['ana', 'ben'],
    seed: seed as unknown as DiscussionHost<M, T>['seed'],
    announce, index, count,
    storage: { bucket: () => b.bucket, prefix: 'p/' },
    signedUrl: opts.signedUrl ?? (async (path) => `https://signed.example/read/${path}`),
    transcription: { languages: ['en', 'fr'], transcribe },
    languageOf: async () => 'fr',
    on: () => opts.on ?? true,
    ...(opts.commentImages ? { commentImages: opts.commentImages } : {}),
  }
  const d = createDiscussions(host)
  return { f, b, d, host, announce, index, count, seed, transcribe, as: (m: M | null) => { who = m } }
}
const ctx = (p: Record<string, string>) => ({ params: Promise.resolve(p) })
const json = (method: string, body?: unknown) => new Request('https://x', { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
const refusal = async (p: Promise<unknown>) => { try { await p } catch (e) { return e as RuleError } throw new Error('expected a refusal') }

describe('createDiscussions: the store', () => {
  it('answers not found for an item this person does not see, and writes nothing', async () => {
    const { d, f, announce } = setup()
    expect((await refusal(d.get('sessions', 'ana', 'nope'))).status).toBe(404)
    expect((await refusal(d.patch('bios', 'cy', 'b1', { kind: 'reply', text: 'hi' }))).status).toBe(404)
    expect((await refusal(d.get('sessions', 'ana', '../s1'))).status).toBe(404)
    expect(f.all('fy_session_discussions')).toEqual({})
    expect(f.all('fy_bio_discussions')).toEqual({})
    expect(announce).not.toHaveBeenCalled()
  })

  it('moves an item\'s old replies in once, on the first read, in the same transaction', async () => {
    const { d, f, seed } = setup()
    const first = await d.get('sessions', 'ben', 's1')
    expect(first.messages).toEqual([{ by: 'ben', text: 'Old reply', at: '2031-01-01T00:00:00.000Z', reactions: [] }])
    expect(f.raw('fy_session_discussions', 's1')).toMatchObject({ lastBy: 'ben', messages: [{ text: 'Old reply' }] })
    expect(f.raw('fy_session_discussions', 's1')).not.toHaveProperty('itemId')
    await d.get('sessions', 'ana', 's1')
    expect(seed).toHaveBeenCalledTimes(1)
    // The old field is read, never written.
    expect(f.raw('sessions', 's1')).toMatchObject({ replies: [{ text: 'Old reply' }] })
    // An item with nothing to move starts empty and writes nothing on a read.
    expect(await d.get('sessions', 'ana', 's2')).toMatchObject({ itemId: 's2', messages: [], reactions: [], lastBy: null })
    expect(f.raw('fy_session_discussions', 's2')).toBeUndefined()
  })

  it('a reply keeps the old ones, tells the owner and everyone who wrote before, and is indexed and counted', async () => {
    const { d, f, announce, index, count } = setup()
    const after = await d.patch('sessions', 'cy', 's1', { kind: 'reply', text: 'Me too', id: 'm-fromphone1' })
    await settle()
    expect(after.messages.map((m) => m.text)).toEqual(['Old reply', 'Me too'])
    expect(f.raw('fy_session_discussions', 's1')).toMatchObject({ lastBy: 'cy' })
    expect(announce).toHaveBeenCalledWith('sessions', { kind: 'message', from: 'cy', to: ['ana', 'ben'], itemId: 's1', messageId: 'm-fromphone1' })
    expect(index).toHaveBeenCalledWith('sessions', 's1')
    expect(count).toHaveBeenCalledWith('sessions', 'reply-typed', 'cy')
    // A resend is filed once and is not news again.
    await d.patch('sessions', 'cy', 's1', { kind: 'reply', text: 'Me too', id: 'm-fromphone1' })
    await settle()
    expect(announce).toHaveBeenCalledTimes(1)
  })

  it('mints an id for a reply the phone sent none for', async () => {
    const { d } = setup()
    const after = await d.patch('sessions', 'ana', 's2', { kind: 'reply', text: 'First' })
    expect(after.messages[0].id).toMatch(/^m-[A-Za-z0-9_-]{8,}$/)
  })

  it('a reaction tells the owner, or the message\'s author; taking it back or repeating it is quiet', async () => {
    const { d, announce, count } = setup()
    await d.patch('sessions', 'cy', 's1', { kind: 'react', emoji: '🦄', value: true })
    await settle()
    expect(announce).toHaveBeenLastCalledWith('sessions', { kind: 'reacted', from: 'cy', to: ['ana'], itemId: 's1' })
    expect(count).toHaveBeenCalledWith('sessions', 'reaction', 'cy')
    await d.patch('sessions', 'cy', 's1', { kind: 'react', emoji: '🙏', value: true, message: 0 })
    await settle()
    expect(announce).toHaveBeenLastCalledWith('sessions', { kind: 'reacted', from: 'cy', to: ['ben'], itemId: 's1' })
    announce.mockClear()
    await d.patch('sessions', 'cy', 's1', { kind: 'react', emoji: '🙏', value: true, message: 0 })
    await d.patch('sessions', 'cy', 's1', { kind: 'react', emoji: '🙏', value: false, message: 0 })
    await d.patch('sessions', 'ana', 's1', { kind: 'react', emoji: '❤️', value: true })
    await settle()
    expect(announce).not.toHaveBeenCalled()
  })

  it('with no owner, tells the item\'s audience', async () => {
    const { d, announce } = setup({ owner: null })
    await d.patch('bios', 'ana', 'b1', { kind: 'react', emoji: '🔥', value: true })
    await settle()
    expect(announce).toHaveBeenCalledWith('bios', { kind: 'reacted', from: 'ana', to: ['ben'], itemId: 'b1' })
  })

  it('lists the conversations waiting on this person\'s word, newest first', async () => {
    const { d } = setup()
    await d.patch('sessions', 'ana', 's2', { kind: 'reply', text: 'Ben?' })
    expect((await d.awaiting('sessions', 'ben')).map((x) => x.itemId)).toEqual(['s2'])
    expect(await d.awaiting('sessions', 'ana')).toEqual([])
  })

  it('deletes a conversation inside the caller\'s own transaction, and its voice notes after', async () => {
    const { d, f, b, host } = setup()
    await d.get('sessions', 'ana', 's1')
    b.put('p/discussions-audio/sessions/s1/m-voice0001.m4a', Buffer.from('x'))
    b.put('p/discussions-audio/sessions/s10/m-voice0001.m4a', Buffer.from('x'))
    await host.db().runTransaction(async (tx) => {
      tx.delete(f.db.collection('sessions').doc('s1'))
      d.deleteIn(tx, 'sessions', 's1')
    })
    expect(f.raw('sessions', 's1')).toBeUndefined()
    expect(f.raw('fy_session_discussions', 's1')).toBeUndefined()
    await d.deleteVoice('sessions', 's1')
    expect(b.has('p/discussions-audio/sessions/s1/m-voice0001.m4a')).toBe(false)
    expect(b.has('p/discussions-audio/sessions/s10/m-voice0001.m4a')).toBe(true)
  })
})

describe('createDiscussions: the routes', () => {
  it('reads and writes through GET and PATCH, in the conversation\'s own words when refused', async () => {
    const { d } = setup()
    const r = d.handlers('sessions', 'id')
    const got = await r.GET(json('GET'), ctx({ id: 's1' }))
    expect(got.status).toBe(200)
    expect(((await got.json()) as { discussion: Discussion }).discussion.messages).toHaveLength(1)
    const sent = await r.PATCH(json('PATCH', { kind: 'reply', text: 'Hi' }), ctx({ id: 's1' }))
    expect(((await sent.json()) as { discussion: Discussion }).discussion.messages.at(-1)).toMatchObject({ by: 'ana', text: 'Hi' })
    const bad = await r.PATCH(json('PATCH', { kind: 'reply', text: '  ' }), ctx({ id: 's1' }))
    expect([bad.status, await bad.json()]).toEqual([400, { error: 'a message cannot be empty' }])
    expect((await r.GET(json('GET'), ctx({ id: 'nope' }))).status).toBe(404)
  })

  it('answers a stranger 403 and, with the setting off, everyone 404 on every route', async () => {
    const { d, as } = setup()
    as(null)
    expect((await d.handlers('sessions', 'id').GET(json('GET'), ctx({ id: 's1' }))).status).toBe(403)
    const off = setup({ on: false })
    const r = off.d.handlers('sessions', 'id')
    const v = off.d.voiceHandlers('sessions', 'id')
    expect((await r.GET(json('GET'), ctx({ id: 's1' }))).status).toBe(404)
    expect((await r.PATCH(json('PATCH', { kind: 'reply', text: 'Hi' }), ctx({ id: 's1' }))).status).toBe(404)
    expect((await v.uploadUrl.POST(json('POST', {}), ctx({ id: 's1' }))).status).toBe(404)
    expect((await v.attach.POST(json('POST', {}), ctx({ id: 's1' }))).status).toBe(404)
    expect((await v.audio.GET(json('GET'), ctx({ id: 's1', messageId: 'm-voice0001' }))).status).toBe(404)
    expect((await v.transcribe.POST(json('POST', {}), ctx({ id: 's1', messageId: 'm-voice0001' }))).status).toBe(404)
    expect(off.f.all('fy_session_discussions')).toEqual({})
  })
})

describe('createDiscussions: kept voice', () => {
  const PATH = 'p/discussions-audio/sessions/s1/m-voice0001.m4a'
  const ticket = { messageId: 'm-voice0001', contentType: 'audio/mp4', size: 4, durationSec: 12 }
  const filed = { messageId: 'm-voice0001', contentType: 'audio/mp4', durationSec: 12 }

  it('signs a create-once upload for this person, files it, tells people, and writes its words in after', async () => {
    const { d, b, f, announce, count, transcribe, index } = setup()
    const v = d.voiceHandlers('sessions', 'id')
    const t = (await (await v.uploadUrl.POST(json('POST', ticket), ctx({ id: 's1' }))).json()) as { url: string; requiredHeaders: Record<string, string> }
    expect(t.url).toBe(`https://signed.example/write/${PATH}`)
    expect(t.requiredHeaders).toMatchObject({ 'Content-Type': 'audio/mp4', 'x-goog-if-generation-match': '0', 'x-goog-meta-cowitness-by': 'ana' })
    b.put(PATH, Buffer.from('abcd'), 'audio/mp4', { 'cowitness-by': 'ana' })
    const res = await v.attach.POST(json('POST', filed), ctx({ id: 's1' }))
    expect(res.status).toBe(200)
    const body = (await res.json()) as { discussion: Discussion }
    expect(body.discussion.messages.at(-1)).toMatchObject({ id: 'm-voice0001', by: 'ana', text: '', recording: { path: PATH, status: 'transcribing' } })
    await settle()
    expect(announce).toHaveBeenCalledWith('sessions', { kind: 'message', from: 'ana', to: ['ben'], itemId: 's1', messageId: 'm-voice0001', voice: true })
    expect(count).toHaveBeenCalledWith('sessions', 'reply-voice', 'ana')
    expect(transcribe).toHaveBeenCalledWith(Buffer.from('abcd'), 'audio/mp4', { language: 'fr', speaker: 'ana' })
    expect(f.raw('fy_session_discussions', 's1')).toMatchObject({ messages: [{}, { id: 'm-voice0001', text: 'hello there', recording: { path: PATH, contentType: 'audio/mp4', durationSec: 12 } }] })
    expect((f.raw('fy_session_discussions', 's1') as { messages: { recording?: object }[] }).messages[1].recording).not.toHaveProperty('status')
    expect(index).toHaveBeenCalledWith('sessions', 's1')
    // Filed once: a resend is not a second note, and nothing is told again.
    await v.attach.POST(json('POST', filed), ctx({ id: 's1' }))
    await settle()
    expect(announce).toHaveBeenCalledTimes(1)
    // The bytes being there already: nothing to sign.
    expect(await (await v.uploadUrl.POST(json('POST', ticket), ctx({ id: 's1' }))).json()).toEqual({ messageId: 'm-voice0001', uploaded: true })
    // It plays from a short-lived link, for anyone who sees the item.
    const audio = await v.audio.GET(json('GET'), ctx({ id: 's1', messageId: 'm-voice0001' }))
    expect([audio.status, audio.headers.get('location')]).toEqual([302, `https://signed.example/read/${PATH}`])
  })

  // The phone sends the shape of the sound with the filing (peaks it read from the decoded take, 0 to 1), so every
  // phone draws the real waveform without fetching the audio. Nothing else may ride in that field.
  it('keeps the waveform the phone read from the take, rounded, and refuses one that is not a list of 0 to 1', async () => {
    const { d, b, f } = setup()
    b.put(PATH, Buffer.from('abcd'), 'audio/mp4', { 'cowitness-by': 'ana' })
    const peaks = Array.from({ length: 32 }, (_, i) => Math.min(1, (i % 8) / 7 + 0.0001))
    await d.attachVoice('sessions', 'ana', 's1', { ...filed, peaks })
    const rec = (f.raw('fy_session_discussions', 's1') as { messages: { recording?: { peaks?: number[] } }[] }).messages[1].recording!
    expect(rec.peaks).toHaveLength(32)
    expect(rec.peaks![1]).toBe(0.14)
    expect(rec.peaks![7]).toBe(1)
    for (const bad of [[2], ['x'], Array(65).fill(0.5), 'loud']) {
      expect((await refusal(d.attachVoice('sessions', 'ana', 's1', { ...filed, messageId: 'm-voice0002', peaks: bad }))).status).toBe(400)
    }
  })

  // Words the person already read over in the box go with the note: it is filed written down, and the transcriber is
  // never asked again.
  it('files a note with the words sent with it as already written down, and never transcribes it', async () => {
    const { d, b, f, transcribe, index } = setup()
    b.put(PATH, Buffer.from('abcd'), 'audio/mp4', { 'cowitness-by': 'ana' })
    const res = await d.voiceHandlers('sessions', 'id').attach.POST(json('POST', { ...filed, text: '  file it in three places  ' }), ctx({ id: 's1' }))
    const body = (await res.json()) as { discussion: Discussion }
    expect(body.discussion.messages.at(-1)).toMatchObject({ id: 'm-voice0001', text: 'file it in three places' })
    expect(body.discussion.messages.at(-1)!.recording).not.toHaveProperty('status')
    await settle()
    expect(transcribe).not.toHaveBeenCalled()
    expect(index).toHaveBeenCalledWith('sessions', 's1')
    expect((f.raw('fy_session_discussions', 's1') as { messages: { text: string }[] }).messages[1].text).toBe('file it in three places')
    expect((await refusal(d.attachVoice('sessions', 'ana', 's1', { ...filed, messageId: 'm-voice0003', text: 'x'.repeat(5000) }))).status).toBe(400)
  })

  it('plays a voice note kept at a path on this app (a local store) through an absolute redirect', async () => {
    const { d, b } = setup({ signedUrl: async (path: string) => `/api/local/storage/${encodeURIComponent(path)}?a=read` })
    const v = d.voiceHandlers('sessions', 'id')
    await v.uploadUrl.POST(json('POST', ticket), ctx({ id: 's1' }))
    b.put(PATH, Buffer.from('abcd'), 'audio/mp4', { 'cowitness-by': 'ana' })
    await v.attach.POST(json('POST', filed), ctx({ id: 's1' }))
    const audio = await v.audio.GET(json('GET'), ctx({ id: 's1', messageId: 'm-voice0001' }))
    expect([audio.status, audio.headers.get('location')]).toEqual([302, `https://x/api/local/storage/${encodeURIComponent(PATH)}?a=read`])
  })

  it('refuses a note over three minutes, bytes another person put there, and a tile that does not keep voice', async () => {
    const { d, b, as } = setup()
    expect((await refusal(d.voiceUploadUrl('sessions', 'ana', 's1', { ...ticket, durationSec: 400 }))).status).toBe(400)
    expect((await refusal(d.voiceUploadUrl('sessions', 'ana', 's1', { ...ticket, contentType: 'video/mp4' }))).status).toBe(400)
    expect((await refusal(d.voiceUploadUrl('bios', 'ana', 'b1', ticket))).status).toBe(404)
    expect((await refusal(d.attachVoice('sessions', 'ana', 's1', filed))).status).toBe(404)
    b.put(PATH, Buffer.from('abcd'), 'audio/mp4', { 'cowitness-by': 'ben' })
    expect((await refusal(d.attachVoice('sessions', 'ana', 's1', filed))).status).toBe(403)
    as('ben')
    expect((await d.attachVoice('sessions', 'ben', 's1', filed)).created).toBe(true)
  })

  it('keeps the audio and the reason when the words fail, and its author alone may try again', async () => {
    let fail = true
    const { d, b, f, count } = setup({ transcribe: async () => { if (fail) throw new RuleError('No words came through', 400); return 'second time' } })
    b.put(PATH, Buffer.from('abcd'), 'audio/mp4', { 'cowitness-by': 'ana' })
    await d.voiceHandlers('sessions', 'id').attach.POST(json('POST', filed), ctx({ id: 's1' }))
    await settle()
    expect((f.raw('fy_session_discussions', 's1') as { messages: { recording?: object }[] }).messages[1].recording).toMatchObject({ path: PATH, status: 'failed', reason: 'No words came through' })
    expect(count).toHaveBeenCalledWith('sessions', 'transcribe-failed', 'ana')
    expect((await refusal(d.retry('sessions', 'ben', 's1', 'm-voice0001'))).status).toBe(403)
    fail = false
    const again = await d.voiceHandlers('sessions', 'id').transcribe.POST(json('POST', {}), ctx({ id: 's1', messageId: 'm-voice0001' }))
    expect(again.status).toBe(200)
    expect(((await again.json()) as { discussion: Discussion }).discussion.messages[1]).toMatchObject({ text: 'second time' })
  })
})

describe('createDiscussions: pictures in a reply', () => {
  const picture = { id: 'im1', width: 1, height: 1 }
  const pictures = () => {
    const sentBefore = new Set<string>()
    return {
      claim: vi.fn(async (_tile: T, _m: M, images: { id: string; width: number; height: number }[]) => {
        if (images.some((i) => sentBefore.has(i.id))) throw new RuleError('that picture was already sent', 400)
        return images.map((i) => ({ id: i.id, width: 800, height: 600 }))
      }),
      attach: vi.fn(async (_tile: T, _m: M, e: { itemId: string; messageId: string; images: { id: string }[] }) => { for (const i of e.images) sentBefore.add(i.id) }),
    }
  }

  it('claims them before the message is written, keeps the sizes the app measured, and attaches them after', async () => {
    const commentImages = pictures()
    const { d, f, announce } = setup({ commentImages })
    const res = await d.handlers('sessions', 'id').PATCH(json('PATCH', { kind: 'reply', text: '', id: 'm-picture01', images: [picture] }), ctx({ id: 's2' }))
    await settle()
    expect(res.status).toBe(200)
    expect(commentImages.claim).toHaveBeenCalledWith('sessions', 'ana', [picture])
    expect(f.raw('fy_session_discussions', 's2')).toMatchObject({ lastBy: 'ana', messages: [{ id: 'm-picture01', text: '', images: [{ id: 'im1', width: 800, height: 600 }] }] })
    expect(commentImages.attach).toHaveBeenCalledWith('sessions', 'ana', { itemId: 's2', messageId: 'm-picture01', images: [{ id: 'im1', width: 800, height: 600 }] })
    expect(announce).toHaveBeenCalledTimes(1)
  })

  it('a resend after a lost answer is filed once and never refused as already sent; the same picture in a new message is', async () => {
    const commentImages = pictures()
    const { d, announce } = setup({ commentImages })
    const p = { kind: 'reply', text: 'Look', id: 'm-picture01', images: [picture] } as const
    await d.patch('sessions', 'ana', 's2', p)
    expect((await d.patch('sessions', 'ana', 's2', p)).messages).toHaveLength(1)
    await settle()
    expect(announce).toHaveBeenCalledTimes(1)
    expect((await refusal(d.patch('sessions', 'ana', 's2', { ...p, id: 'm-picture02' }))).message).toBe('that picture was already sent')
    // Someone else's message id is not theirs to resend.
    expect((await refusal(d.patch('sessions', 'cy', 's2', { ...p, images: [{ ...picture, id: 'im9' }] }))).status).toBe(409)
    expect((await d.get('sessions', 'ana', 's2')).messages).toHaveLength(1)
  })

  it('a resend heals an attach that failed, and a failed attach never loses the message', async () => {
    const commentImages = pictures()
    commentImages.attach.mockRejectedValueOnce(new Error('pictures store down'))
    const { d } = setup({ commentImages })
    const p = { kind: 'reply', text: '', id: 'm-picture01', images: [picture] } as const
    expect((await d.patch('sessions', 'ana', 's2', p)).messages).toHaveLength(1)
    await d.patch('sessions', 'ana', 's2', p)
    expect(commentImages.attach).toHaveBeenCalledTimes(2)
  })

  it('asks for no picture before the person sees the item, and an app that takes none refuses one in plain words', async () => {
    const commentImages = pictures()
    const on = setup({ commentImages })
    expect((await refusal(on.d.patch('bios', 'cy', 'b1', { kind: 'reply', text: '', images: [picture] }))).status).toBe(404)
    expect(commentImages.claim).not.toHaveBeenCalled()
    const off = setup()
    const e = await refusal(off.d.patch('sessions', 'ana', 's2', { kind: 'reply', text: 'Look', images: [picture] }))
    expect([e.status, e.message]).toEqual([400, 'pictures cannot be sent here'])
    expect(off.f.raw('fy_session_discussions', 's2')).toBeUndefined()
  })
})

describe('snapDiscussionSeed: a moment\'s conversation becomes the shared discussion on its first read', () => {
  type MT = 'moments' | 'bios'
  const at = (n: number) => `2031-04-05T10:0${n}:00.000Z`
  function moments() {
    const f = fakeFirestore()
    f.seed('snaps', {
      s1: {
        by: 'ana', caption: 'Lunch', reactions: [{ by: 'ben', emoji: '🔥', at: at(1) }],
        comments: [
          { id: 'c-first-001', by: 'ben', text: 'Where?', at: at(2), hearts: { ana: at(3) } },
          { id: 'c-gone-0001', by: 'ana', text: '', at: at(4), discardedAt: at(5), recording: { path: 'p/a.m4a', contentType: 'audio/mp4', durationSec: 2 } },
        ],
      },
      s2: { by: 'ben', caption: 'Quiet' },
    })
    const host: DiscussionHost<M, MT> = {
      member: async () => 'ana',
      db: () => f.db,
      tiles: { moments: { collection: 'snap_discussions' }, bios: { collection: 'bio_discussions' } },
      sees: async () => true,
      seed: snapDiscussionSeed<MT>({ db: () => f.db, collection: 'snaps', tile: 'moments' }),
    }
    return { f, d: createDiscussions(host) }
  }

  it('carries the old comments, hearts and reactions over once, and leaves the moment as it was', async () => {
    const { f, d } = moments()
    const first = await d.get('moments', 'ben', 's1')
    expect(first).toEqual({
      itemId: 's1',
      messages: [{ id: 'c-first-001', by: 'ben', text: 'Where?', at: at(2), reactions: [{ by: 'ana', emoji: '❤️', at: at(3) }] }],
      reactions: [{ by: 'ben', emoji: '🔥', at: at(1) }],
      lastBy: 'ben',
      updatedAt: at(3),
    })
    expect(f.raw('snap_discussions', 's1')).toMatchObject({ lastBy: 'ben', messages: [{ id: 'c-first-001' }] })
    // The moment's own record is read, never written.
    expect((f.raw('snaps', 's1') as { comments: unknown[] }).comments).toHaveLength(2)
    // A reply after the move lands in the shared discussion beside the old comment.
    const next = await d.patch('moments', 'ana', 's1', { kind: 'reply', text: 'The corner place' })
    expect(next.messages.map((x) => x.text)).toEqual(['Where?', 'The corner place'])
  })

  it('starts empty, writing nothing, for a quiet moment, a missing one, and another tile', async () => {
    const { f, d } = moments()
    expect(await d.get('moments', 'ana', 's2')).toMatchObject({ messages: [], reactions: [], lastBy: null })
    expect(await d.get('moments', 'ana', 'nope')).toMatchObject({ messages: [] })
    expect(await d.get('bios', 'ana', 's1')).toMatchObject({ messages: [] })
    expect(f.all('snap_discussions')).toEqual({})
    expect(f.all('bio_discussions')).toEqual({})
  })
})
