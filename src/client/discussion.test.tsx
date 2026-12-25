import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Discussion as Talk } from '../discussion-thread.js'

// The conversation under a shared item, with the network faked at its edge as the routes answer,
// and the phone's vault an in-memory one the test can fill.
const { held } = vi.hoisted(() => ({ held: { store: null as null | import('./recording-vault.js').VaultStore } }))
vi.mock('./recording-vault.js', async (orig) => {
  const real = await orig<typeof import('./recording-vault.js')>()
  return { ...real, indexedDbVault: () => (held.store ??= real.memoryVault()) }
})
vi.mock('./upload.js', async (orig) => ({ ...(await orig<object>()), putWithProgress: vi.fn(async () => {}) }))
// The library's voice field as it ships, with only its microphone stood in: the test hands it a take the way the
// real mic would once a person taps it twice. Its store is the one in memory the test can read.
const { mic } = vi.hoisted(() => ({ mic: { take: null as null | ((r: { key: string; blob: Blob; ms: number }) => void), store: null as null | import('@supersuit/components/voice-field').VoiceStore } }))
vi.mock('@supersuit/components/voice-field', async (orig) => {
  const real = await orig<typeof import('@supersuit/components/voice-field')>()
  const FakeMic = (p: import('@supersuit/components/voice-field').RecorderProps) => {
    mic.take = (r) => { void p.store.put('blobs', r.key, r.blob).then(() => p.onTake(r)) }
    return <button type="button" data-voice-control="" aria-label={p.label} />
  }
  return { ...real, deviceVoiceStore: () => (mic.store ??= real.memoryStore()), VoiceField: (p: Parameters<typeof real.VoiceField>[0]) => <real.VoiceField {...p} Mic={p.Mic ?? FakeMic} /> }
})
import { Discussion, forgetDiscussionDrafts } from './discussion.js'
import { beginRecording, endRecording, keepChunk, memoryVault } from './recording-vault.js'

const API = '/api/fy/sessions/s1/discussion'
type Call = { url: string; method: string; body: unknown }
let calls: Call[] = []
// What was sent, without the conversation reading itself: it asks again every 4 s while a reply's words are being
// written down (one in this fixture is), and on a slow machine that read lands inside a test. A test that counts sends
// counts these, never every call.
const sends = () => calls.filter((c) => c.method !== 'GET')
let answer: (url: string, method: string, body: unknown) => Response
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
beforeEach(() => {
  calls = []
  held.store = memoryVault()
  mic.store = null
  mic.take = null
  answer = () => json(200, { discussion: {} })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ url, method: init?.method ?? 'GET', body })
    return answer(url, init?.method ?? 'GET', body)
  }))
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

const AT = '2031-04-05T10:00:00.000Z'
const talk: Talk = {
  itemId: 's1', lastBy: 'cy', updatedAt: AT,
  reactions: [{ by: 'bo', emoji: '🔥', at: AT }],
  messages: [
    { id: 'm-typed00001', by: 'bo', text: 'How did you file it in three places?', at: AT, reactions: [{ by: 'ada', emoji: '👀', at: AT }] },
    { id: 'm-voice00001', by: 'ada', text: 'She searched first.', at: AT, recording: { path: 'p/a.m4a', contentType: 'audio/mp4', durationSec: 42 }, reactions: [] },
    { id: 'm-voice00002', by: 'cy', text: '', at: AT, recording: { path: 'p/b.m4a', contentType: 'audio/mp4', durationSec: 12, status: 'transcribing', startedAt: AT }, reactions: [] },
  ],
}
const NAMES = { ada: 'Ada', bo: 'Bo', cy: 'Cy' }
const draw = (o: Partial<Parameters<typeof Discussion>[0]> = {}) =>
  render(<Discussion apiBase={API} discussion={talk} me="ada" names={NAMES} noun="simulation" told="Everyone who sees it is told." {...o} />)

describe('the conversation under an item', () => {
  it('draws the item\'s reactions, and every message at its own address with its own row', () => {
    draw()
    expect(within(screen.getByRole('group', { name: 'Reactions to this simulation' })).getByRole('button', { name: /^🔥 from/ })).toBeInTheDocument()
    const typed = screen.getByText('How did you file it in three places?').closest('li')!
    expect(typed.id).toBe('m-m-typed00001')
    expect(typed).toHaveTextContent('Bo')
    expect(within(typed).getByRole('button', { name: /^👀 from/ })).toHaveTextContent('👀')
    expect(screen.getByText('Everyone who sees it is told.')).toBeInTheDocument()
  })

  // Quiet under a message (0.10.0): a message nobody reacted to has no row for reactions at all.
  it('the way to react stands at the end of the name\'s line, and only a message somebody reacted to has a row for it', () => {
    draw()
    const line = (id: string) => document.getElementById(`m-${id}`)!.querySelector('[data-who]') as HTMLElement
    for (const [id, who] of [['m-typed00001', 'Bo'], ['m-voice00001', 'Ada'], ['m-voice00002', 'Cy']]) {
      expect(line(id)).toHaveTextContent(who)
      expect(within(line(id)).getByRole('button', { name: 'React to this message' })).toBeInTheDocument()
    }
    expect(document.getElementById('m-m-typed00001')!.querySelectorAll('[data-given]')).toHaveLength(1)
    expect(document.getElementById('m-m-voice00002')!.querySelectorAll('[data-given]')).toHaveLength(0)
  })

  // One bubble (the approved voice note design): play, the waveform, the time left, and the transcript under them inside the same
  // bubble, never wider than 400 px; while the words are written down, that says so inside the bubble.
  it('a voice reply is one bubble: play, waveform, time left, and its transcript inside it; one still being written down says so inside it', () => {
    draw()
    const done = document.getElementById('m-m-voice00001')!
    const bubble = done.querySelector('[data-voice-bubble]') as HTMLElement
    expect(bubble).not.toBeNull()
    expect(bubble.style.maxWidth).toBe('min(400px, 100%)')
    expect(within(bubble).getByRole('button', { name: 'Play voice reply from Ada' })).toBeInTheDocument()
    expect(bubble.querySelector('audio')).toHaveAttribute('src', `${API}/voice/m-voice00001/audio`)
    expect(bubble.querySelectorAll('[data-wave] i')).toHaveLength(32)
    expect(within(bubble).getByText('0:42')).toBeInTheDocument()
    expect(within(bubble).getByText('She searched first.')).toBeInTheDocument()
    expect(within(done).queryByText('Transcript')).toBeNull()
    expect(done.querySelector('input[type="range"]')).toBeNull()
    const waiting = document.getElementById('m-m-voice00002')!
    const waitingBubble = waiting.querySelector('[data-voice-bubble]') as HTMLElement
    expect(within(waitingBubble).getByRole('button', { name: 'Play voice reply from Cy' })).toBeInTheDocument()
    expect(within(waitingBubble).getByText('Writing down what was said…')).toBeInTheDocument()
    // It can be reacted to at once.
    expect(within(waiting).getByRole('button', { name: 'React to this message' })).toBeInTheDocument()
  })

  it('the waveform is the recording\'s own shape, kept when it was filed, and fills in the accent as it plays, with the time left', async () => {
    const peaks = Array.from({ length: 32 }, (_, i) => (i % 4 === 0 ? 1 : 0.25))
    const shaped: Talk = { ...talk, messages: [{ ...talk.messages[1], recording: { ...talk.messages[1].recording!, durationSec: 40, peaks } }] }
    draw({ discussion: shaped })
    const bubble = document.querySelector('[data-voice-bubble]') as HTMLElement
    const bars = [...bubble.querySelectorAll<HTMLElement>('[data-wave] i')]
    expect(bars[0].style.height).toBe('28px')
    expect(bars[1].style.height).toBe('7px')
    expect(bars.filter((b) => b.hasAttribute('data-played'))).toHaveLength(0)
    const audio = bubble.querySelector('audio') as HTMLAudioElement
    Object.defineProperty(audio, 'currentTime', { configurable: true, value: 10 })
    await act(async () => { audio.dispatchEvent(new Event('timeupdate')) })
    expect(bars.filter((b) => b.hasAttribute('data-played'))).toHaveLength(8)
    expect(within(bubble).getByText('0:30')).toBeInTheDocument()
  })

  it('a discussion is a reading column, at most 640 px wide, from the page\'s own edge', () => {
    draw()
    const section = screen.getByRole('region', { name: 'Conversation about this simulation' })
    expect(section.style.maxWidth).toBe('640px')
    // It hung in the middle of its area, 32 px inside the title and the picture it belongs to.
    expect(section.style.marginLeft).toBe('')
    expect(section.style.marginRight).toBe('')
  })

  it('a failed one keeps its audio and its reason, and only its author is offered Try again', async () => {
    const failed: Talk = { ...talk, messages: [{ ...talk.messages[1], text: '', recording: { path: 'p/a.m4a', contentType: 'audio/mp4', durationSec: 4, status: 'failed', reason: 'nothing was heard in that recording' } }] }
    answer = () => json(200, { discussion: { ...failed, messages: [{ ...failed.messages[0], text: 'Second try', recording: { path: 'p/a.m4a', contentType: 'audio/mp4', durationSec: 4 } }] } })
    const { unmount } = draw({ discussion: failed, me: 'bo' })
    expect(screen.getByText('No words came through.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    unmount()
    draw({ discussion: failed })
    expect(screen.getByRole('button', { name: 'Play voice reply from Ada' })).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Second try')).toBeInTheDocument()
    expect(calls.at(-1)).toMatchObject({ url: `${API}/voice/m-voice00001/transcribe`, method: 'POST' })
  })

  it('writes back typed, drawn at once with an id, and the box empties', async () => {
    const user = userEvent.setup()
    draw()
    await user.type(screen.getByRole('textbox', { name: 'Write a reply about this simulation' }), 'Thank you')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(screen.getByText('Thank you')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Write a reply about this simulation' })).toHaveValue('')
    await waitFor(() => expect(sends()).toHaveLength(1))
    expect(sends()[0]).toMatchObject({ url: API, method: 'PATCH', body: { kind: 'reply', text: 'Thank you', id: expect.stringMatching(/^m-[A-Za-z0-9_-]{8,}$/) } })
  })

  it('reacts to the item and to one message, drawing the count before the server answers', async () => {
    let land!: (r: Response) => void
    answer = () => { throw new Error('unused') }
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET', body: JSON.parse(String(init?.body)) })
      return new Promise<Response>((r) => { land = r })
    }))
    const user = userEvent.setup()
    draw()
    const item = screen.getByRole('group', { name: 'Reactions to this simulation' })
    await user.click(within(item).getByRole('button', { name: 'React' }))
    await user.click(within(item).getByRole('button', { name: 'Add 🔥' }))
    // Three people: the chip carries the other one's face, and the tint says it is also yours.
    expect(within(item).getByRole('button', { name: '🔥 from you and Bo' })).toHaveAttribute('aria-pressed', 'true')
    expect(sends()[0].body).toEqual({ kind: 'react', emoji: '🔥', value: true })
    await act(async () => { land(json(200, { discussion: { ...talk, reactions: [...talk.reactions, { by: 'ada', emoji: '🔥', at: AT }] } })) })
    const typed = document.getElementById('m-m-typed00001')!
    await user.click(within(typed).getByRole('button', { name: 'React to this message' }))
    await user.click(within(typed).getByRole('button', { name: 'Add 🙏' }))
    expect(sends()[1].body).toEqual({ kind: 'react', emoji: '🙏', value: true, message: 'm-typed00001' })
    expect(within(typed).getByRole('button', { name: '🙏 from you' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('puts a refused change back as it was, and says why; a refused reply goes back in the box', async () => {
    answer = () => json(400, { error: 'a message cannot be empty' })
    const user = userEvent.setup()
    draw()
    const item = screen.getByRole('group', { name: 'Reactions to this simulation' })
    await user.click(within(item).getByRole('button', { name: 'React' }))
    await user.click(within(item).getByRole('button', { name: 'Add 🙏' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('a message cannot be empty')
    expect(within(item).queryByRole('button', { name: /^🙏/ })).toBeNull()
    await user.type(screen.getByRole('textbox', { name: 'Write a reply about this simulation' }), 'x')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Write a reply about this simulation' })).toHaveValue('x'))
    expect(screen.queryByText('x', { selector: 'li p' })).toBeNull()
  })

  // The reply bar is the component library's voice field: the words, the mic and Send in
  // one box, whose own rules let the words give way in a narrow column (a bio's, about 280 px; cowitness#11).
  it('the reply bar is the library\'s voice field: words, mic and Send inside one box', () => {
    draw()
    const box = document.querySelector('[data-voice-field]') as HTMLElement
    expect(box).not.toBeNull()
    expect(box.classList.contains('vf-box')).toBe(true)
    const field = within(box).getByRole('textbox', { name: 'Write a reply about this simulation' })
    expect(field.classList.contains('vf-input')).toBe(true)
    expect(within(box).getByRole('button', { name: 'Say it: Write a reply about this simulation' })).toBeInTheDocument()
    expect(within(box).getByRole('button', { name: 'Send' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Record a voice reply' })).toBeNull()
  })

  it('a voice reply waits in the box, then goes up with its audio on Send, and leaves the phone once filed', async () => {
    const voiced = { ...talk, messages: [...talk.messages, { id: 'm-new0000001', by: 'ada', text: '', at: AT, recording: { path: 'p/n.webm', contentType: 'audio/webm', durationSec: 7, status: 'transcribing' as const, startedAt: AT }, reactions: [] }] }
    answer = (url) => url.endsWith('/upload-url') ? json(200, { url: 'https://signed', requiredHeaders: {} }) : json(200, { discussion: voiced })
    draw()
    await waitFor(() => expect(mic.take).not.toBeNull())
    // The box reads 0:07 for 7.6 s, so it is filed as 7, never rounded up to 8.
    await act(async () => { mic.take!({ key: 'm-new0000001', blob: new Blob(['sound'], { type: 'audio/webm' }), ms: 7600 }) })
    const box = document.querySelector('[data-voice-field]') as HTMLElement
    expect(await within(box).findByRole('button', { name: 'Play recording' })).toBeInTheDocument()
    expect(within(box).getByRole('checkbox', { name: 'Send the recording too' })).toBeChecked()
    expect(calls).toEqual([])
    await userEvent.setup().click(within(box).getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(calls.map((c) => c.url)).toEqual([`${API}/voice/upload-url`, `${API}/voice`]))
    expect(sends()[0].body).toMatchObject({ messageId: 'm-new0000001', contentType: 'audio/webm', durationSec: 7 })
    expect(sends()[1].body).toEqual({ messageId: 'm-new0000001', contentType: 'audio/webm', durationSec: 7 })
    expect(within(box).queryByRole('checkbox', { name: 'Send the recording too' })).toBeNull()
    const posted = await waitFor(() => document.getElementById('m-m-new0000001')!)
    expect(within(posted).getByText('Writing down what was said…')).toBeInTheDocument()
    await waitFor(() => expect(within(box).queryByRole('button', { name: 'Play recording' })).toBeNull())
    expect(await mic.store!.get('blobs', 'm-new0000001')).toBeUndefined()
  })

  // Send the recording too, on by default here: unticked, only the words go, and the take leaves
  // the phone once they landed.
  it('unticked, Send posts only the words and the recording leaves the phone', async () => {
    answer = () => json(200, { discussion: { ...talk, messages: [...talk.messages, { id: 'm-words00001', by: 'ada', text: 'Just the words', at: AT, reactions: [] }] } })
    const user = userEvent.setup()
    draw()
    await waitFor(() => expect(mic.take).not.toBeNull())
    await act(async () => { mic.take!({ key: 'm-new0000003', blob: new Blob(['sound'], { type: 'audio/webm' }), ms: 4000 }) })
    const box = document.querySelector('[data-voice-field]') as HTMLElement
    await within(box).findByRole('button', { name: 'Play recording' })
    await user.type(within(box).getByRole('textbox'), 'Just the words')
    await user.click(within(box).getByRole('checkbox', { name: 'Send the recording too' }))
    await user.click(within(box).getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(sends()).toHaveLength(1))
    // A pause longer than a second tap would take: still one, so nothing was sent twice.
    await act(async () => { await new Promise((r) => setTimeout(r, 50)) })
    expect(sends()).toHaveLength(1)
    expect(sends()[0]).toMatchObject({ url: API, method: 'PATCH', body: { kind: 'reply', text: 'Just the words' } })
    await waitFor(() => expect(within(box).queryByRole('button', { name: 'Play recording' })).toBeNull())
    expect(await mic.store!.get('blobs', 'm-new0000003')).toBeUndefined()
  })

  // Two taps on Send, one straight after the other, while the first is still on its way: one message. The box empties
  // and Send goes dark in the same turn as the first tap, before a second can land, with or without a take in the box.
  it('Send tapped twice before the first answer posts the message once', async () => {
    let land!: () => void
    const held = new Promise<void>((r) => { land = r })
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined })
      await held
      return json(200, { discussion: {} })
    }))
    const user = userEvent.setup()
    draw()
    const box = document.querySelector('[data-voice-field]') as HTMLElement
    await user.type(within(box).getByRole('textbox'), 'Said once')
    const send = within(box).getByRole('button', { name: 'Send' })
    await user.dblClick(send)
    await user.click(send)
    expect(sends()).toHaveLength(1)
    expect(send).toBeDisabled()
    await act(async () => { land() })
    expect(sends()).toHaveLength(1)
    expect(sends()[0]).toMatchObject({ method: 'PATCH', body: { kind: 'reply', text: 'Said once' } })
  })

  it('with a transcriber, the words fill in under the take, and Send files the note with those words and its waveform', async () => {
    const decoded = { getChannelData: () => Float32Array.from({ length: 3200 }, (_, i) => (Math.floor(i / 100) % 2 ? 0.8 : 0.2)) }
    vi.stubGlobal('AudioContext', class { decodeAudioData = async () => decoded; close = async () => {} })
    const voiced = { ...talk, messages: [...talk.messages, { id: 'm-new0000004', by: 'ada', text: 'Filed in three places', at: AT, recording: { path: 'p/n.webm', contentType: 'audio/webm', durationSec: 6 }, reactions: [] }] }
    answer = (url) => url === '/api/hear' ? json(200, { text: 'Filed in three places' })
      : url.endsWith('/upload-url') ? json(200, { url: 'https://signed', requiredHeaders: {} }) : json(200, { discussion: voiced })
    // With a decoder here, notes filed before their shape was kept read it from their audio: those GETs are not this test's.
    const sent = () => calls.filter((c) => !c.url.endsWith('/audio'))
    draw({ transcribeUrl: '/api/hear' })
    await waitFor(() => expect(mic.take).not.toBeNull())
    await act(async () => { mic.take!({ key: 'm-new0000004', blob: new Blob(['sound'], { type: 'audio/webm' }), ms: 6000 }) })
    const box = document.querySelector('[data-voice-field]') as HTMLElement
    await waitFor(() => expect(within(box).getByRole('textbox')).toHaveValue('Filed in three places'))
    expect(sent()[0]).toMatchObject({ url: '/api/hear', method: 'POST' })
    expect(within(box).getByRole('checkbox', { name: 'Send the recording too' })).toBeChecked()
    await userEvent.setup().click(within(box).getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(sent().map((c) => c.url)).toEqual(['/api/hear', `${API}/voice/upload-url`, `${API}/voice`]))
    expect(calls.filter((c) => c.url.endsWith('/audio')).map((c) => c.url)).toContain(`${API}/voice/m-voice00001/audio`)
    const filed = sent()[2].body as { text: string; peaks: number[] }
    expect(filed).toMatchObject({ messageId: 'm-new0000004', contentType: 'audio/webm', durationSec: 6, text: 'Filed in three places' })
    expect(filed.peaks).toHaveLength(32)
    expect(filed.peaks[0]).toBeLessThan(filed.peaks[1])
    // The words went with the note: no second, typed reply.
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false)
    await waitFor(() => expect(within(box).getByRole('textbox')).toHaveValue(''))
  })

  it('a voice reply whose upload fails stays in the box and on the phone, and says so', async () => {
    answer = () => json(503, { error: 'down' })
    draw()
    await waitFor(() => expect(mic.take).not.toBeNull())
    await act(async () => { mic.take!({ key: 'm-new0000002', blob: new Blob(['sound'], { type: 'audio/webm' }), ms: 3000 }) })
    const box = document.querySelector('[data-voice-field]') as HTMLElement
    await within(box).findByRole('button', { name: 'Play recording' })
    await userEvent.setup().click(within(box).getByRole('button', { name: 'Send' }))
    expect(await screen.findByText('Not sent yet. It is kept on this phone; tap Send to try again.')).toBeInTheDocument()
    expect(within(box).getByRole('button', { name: 'Play recording' })).toBeInTheDocument()
    expect(await mic.store!.get('blobs', 'm-new0000002')).toBeDefined()
  })

  it('draws no microphone where voice is not kept, and an app\'s own composer in its place when given', async () => {
    const { unmount } = draw({ voice: 'none' })
    expect(screen.getByRole('textbox', { name: 'Write a reply about this simulation' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Say it/ })).toBeNull()
    unmount()
    draw({ composer: (send) => <button type="button" onClick={() => { void send('said aloud', true) }}>Say it</button> })
    expect(screen.queryByRole('textbox')).toBeNull()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Say it' }))
    await waitFor(() => expect(sends()[0]?.body).toMatchObject({ kind: 'reply', text: 'said aloud', spoken: true }))
    expect(screen.getByText('said aloud')).toBeInTheDocument()
  })

  it('compact: the item\'s reactions and how many replies, and nothing else', () => {
    draw({ compact: true })
    expect(screen.getByRole('group', { name: 'Reactions to this simulation' })).toBeInTheDocument()
    expect(screen.getByText('3 replies')).toBeInTheDocument()
    expect(screen.queryByRole('listitem')).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  // An earlier version's recorder kept a reply in the vault with no member on it (SupersuitUp/cowitness#12). Sent on the
  // next visit, it went up under whoever was signed in then: on a shared device, someone else's voice under their name.
  // Nobody can prove whose it is, so it is dropped and never sent.
  it('a voice reply an earlier version kept with no member on it is never sent under whoever is signed in, and is dropped', async () => {
    const store = held.store!
    await beginRecording(store, { id: 'r-held000001', noteId: `discussion:${API}`, mimeType: 'audio/mp4' })
    await keepChunk(store, 'r-held000001', new Blob(['sound'], { type: 'audio/mp4' }))
    await endRecording(store, 'r-held000001', 5)
    draw({ me: 'bo' })
    await waitFor(async () => expect(await store.all()).toEqual([]))
    await act(async () => { await new Promise((r) => setTimeout(r, 30)) })
    expect(calls.filter((c) => c.url.includes('/voice'))).toEqual([])
  })

  // AN UNSENT REPLY BELONGS TO THE MEMBER WHO MADE IT (SupersuitUp/cowitness#12): a family tablet is signed into by
  // more than one person, and the box must never hand the next one the last one's words or recording to send.
  it("the next member on the same device opens an empty reply box, never the last member's words or recording", async () => {
    const user = userEvent.setup()
    const first = draw({ me: 'ada' })
    await waitFor(() => expect(mic.take).not.toBeNull())
    await act(async () => { mic.take!({ key: 'm-ada0000001', blob: new Blob(['sound'], { type: 'audio/webm' }), ms: 4000 }) })
    await screen.findByRole('button', { name: 'Play recording' })
    await user.type(screen.getByRole('textbox', { name: 'Write a reply about this simulation' }), 'Ada unsent')
    first.unmount()
    await act(async () => { await new Promise((r) => setTimeout(r, 30)) })
    const second = draw({ me: 'bo' })
    await act(async () => { await new Promise((r) => setTimeout(r, 30)) })
    expect(screen.getByRole('textbox', { name: 'Write a reply about this simulation' })).toHaveValue('')
    expect(screen.queryByRole('button', { name: 'Play recording' })).toBeNull()
    second.unmount()
    draw({ me: 'ada' })
    expect(await screen.findByDisplayValue('Ada unsent')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Play recording' })).toBeInTheDocument()
  })

  it('a reply box kept before members were named shows for nobody', async () => {
    const { memoryStore } = await import('@supersuit/components/voice-field')
    mic.store = memoryStore()
    await mic.store.put('kv', `vfdraft:discussion:${API}`, 'whose words?')
    await mic.store.put('blobs', 'm-old0000001', new Blob(['sound']))
    await mic.store.put('kv', `vftakes:discussion:${API}`, [{ key: 'm-old0000001', ms: 3000 }])
    draw({ me: 'bo' })
    await act(async () => { await new Promise((r) => setTimeout(r, 30)) })
    expect(screen.getByRole('textbox', { name: 'Write a reply about this simulation' })).toHaveValue('')
    expect(screen.queryByRole('button', { name: 'Play recording' })).toBeNull()
    expect(await mic.store.get('blobs', 'm-old0000001')).toBeUndefined()
  })

  it("signing out forgets that member's unsent replies on this device", async () => {
    const user = userEvent.setup()
    const first = draw({ me: 'ada' })
    await user.type(screen.getByRole('textbox', { name: 'Write a reply about this simulation' }), 'Ada unsent')
    first.unmount()
    await act(async () => { await new Promise((r) => setTimeout(r, 30)) })
    await forgetDiscussionDrafts('ada')
    draw({ me: 'ada' })
    await act(async () => { await new Promise((r) => setTimeout(r, 30)) })
    expect(screen.getByRole('textbox', { name: 'Write a reply about this simulation' })).toHaveValue('')
  })

  it('checks back while words are being written down', async () => {
    vi.useFakeTimers()
    answer = () => json(200, { discussion: { ...talk, messages: talk.messages.map((m) => (m.id === 'm-voice00002' ? { ...m, text: 'Now written', recording: { path: 'p/b.m4a', contentType: 'audio/mp4', durationSec: 12 } } : m)) } })
    draw()
    await act(async () => { await vi.advanceTimersByTimeAsync(4100) })
    expect(calls.some((c) => c.url === API && c.method === 'GET')).toBe(true)
    expect(screen.getByText('Now written')).toBeInTheDocument()
  })
})

// voice: 'words' (the Cofounders conversation under an expense, a day, a meeting): the same box with its mic, and a take
// turns into words in the box to read over; the recording is never kept or sent. Before, that app kept a reply bar of its
// own in the composer slot, with a second recorder.
describe('voice: words, the library box that keeps no recording', () => {
  it('a take becomes words in the box, with no check and no recording sent, and Send marks the reply as spoken', async () => {
    answer = (url) => url === '/api/hear' ? json(200, { text: 'Approved, thanks' })
      : json(200, { discussion: { ...talk, messages: [...talk.messages, { id: 'm-spoken0001', by: 'ada', text: 'Approved, thanks', at: AT, reactions: [] }] } })
    const user = userEvent.setup()
    draw({ voice: 'words', transcribeUrl: '/api/hear' })
    await waitFor(() => expect(mic.take).not.toBeNull())
    await act(async () => { mic.take!({ key: 'k-spoken0001', blob: new Blob(['sound'], { type: 'audio/webm' }), ms: 3000 }) })
    const box = document.querySelector('[data-voice-field]') as HTMLElement
    await waitFor(() => expect(within(box).getByRole('textbox')).toHaveValue('Approved, thanks'))
    expect(within(box).queryByRole('checkbox', { name: 'Send the recording too' })).toBeNull()
    await user.click(within(box).getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(1))
    expect(calls.find((c) => c.method === 'PATCH')!.body).toMatchObject({ kind: 'reply', text: 'Approved, thanks', spoken: true })
    expect(calls.some((c) => c.url.includes('/voice') || c.url.endsWith('/upload-url'))).toBe(false)
  })

  it('a reply only typed is not marked spoken', async () => {
    answer = () => json(200, { discussion: talk })
    const user = userEvent.setup()
    draw({ voice: 'words', transcribeUrl: '/api/hear' })
    const box = document.querySelector('[data-voice-field]') as HTMLElement
    await user.type(within(box).getByRole('textbox'), 'Typed')
    await user.click(within(box).getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(1))
    expect(calls.find((c) => c.method === 'PATCH')!.body).not.toHaveProperty('spoken')
  })
})

// The owner asked to be able to delete voice comments.
describe('deleting your own voice note', () => {
  it('is offered only on your own voice notes, asks once, then sends the delete and draws it gone', async () => {
    const user = userEvent.setup()
    draw()
    const mine = document.getElementById('m-m-voice00001')!
    expect(within(document.getElementById('m-m-voice00002')!).queryByRole('button', { name: 'Delete voice note' })).toBeNull()
    expect(within(document.getElementById('m-m-typed00001')!).queryByRole('button', { name: 'Delete voice note' })).toBeNull()
    await user.click(within(mine).getByRole('button', { name: 'Delete voice note' }))
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0)
    await user.click(within(mine).getByRole('button', { name: 'Delete it' }))
    expect(document.getElementById('m-m-voice00001')).toBeNull()
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ kind: 'delete', message: 'm-voice00001' }))
  })

  it('Keep it leaves it where it was', async () => {
    const user = userEvent.setup()
    draw()
    const mine = document.getElementById('m-m-voice00001')!
    await user.click(within(mine).getByRole('button', { name: 'Delete voice note' }))
    await user.click(within(mine).getByRole('button', { name: 'Keep it' }))
    expect(within(mine).getByRole('button', { name: 'Delete voice note' })).toBeInTheDocument()
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0)
  })
})

// A question's own words are its conversation's first message, and the app draws them as the question above; the answer
// marked This helped is drawn first, under the app's label. The package does both, so an app never hides a row with a
// selector over this markup or draws one message twice (family-template#33).
describe('the item\'s own first message, and one message pinned first', () => {
  it('startAfterFirst: the first message is not drawn; every other keeps its own address, and the count leaves it out', () => {
    draw({ startAfterFirst: true })
    expect(screen.queryByText('How did you file it in three places?')).toBeNull()
    expect(document.getElementById('m-m-typed00001')).toBeNull()
    const rows = screen.getAllByRole('listitem')
    expect(rows.map((r) => r.id)).toEqual(['m-m-voice00001', 'm-m-voice00002'])
    cleanup()
    draw({ startAfterFirst: true, compact: true })
    expect(screen.getByText('2 replies')).toBeInTheDocument()
  })

  it('startAfterFirst: a message with no id is still reacted to by its place in the whole conversation', async () => {
    const old: Talk = { ...talk, messages: [{ by: 'bo', text: 'The question', at: AT }, { by: 'cy', text: 'An old answer', at: AT }] }
    const user = userEvent.setup()
    draw({ discussion: old, startAfterFirst: true })
    expect(screen.queryByText('The question')).toBeNull()
    const row = screen.getByText('An old answer').closest('li')!
    expect(row.id).toBe('m-1')
    await user.click(within(row).getByRole('button', { name: 'React to this message' }))
    await user.click(within(row).getByRole('button', { name: 'Add 🙏' }))
    expect(sends()[0].body).toEqual({ kind: 'react', emoji: '🙏', value: true, message: 1 })
  })

  it('pinned: the message is drawn first under its label, once, at its own address, and reacts as itself', async () => {
    const user = userEvent.setup()
    draw({ startAfterFirst: true, pinned: { id: 'm-voice00002', label: '✓ Helped Bo' } })
    const rows = screen.getAllByRole('listitem')
    expect(rows.map((r) => r.id)).toEqual(['m-m-voice00002', 'm-m-voice00001'])
    expect(rows[0]).toHaveAttribute('data-pinned')
    expect(rows[1]).not.toHaveAttribute('data-pinned')
    expect(within(rows[0]).getByText('✓ Helped Bo')).toBeInTheDocument()
    expect(screen.getAllByText('✓ Helped Bo')).toHaveLength(1)
    expect(document.querySelectorAll('#m-m-voice00002')).toHaveLength(1)
    await user.click(within(rows[0]).getByRole('button', { name: 'React to this message' }))
    await user.click(within(rows[0]).getByRole('button', { name: 'Add 🙏' }))
    expect(sends()[0].body).toEqual({ kind: 'react', emoji: '🙏', value: true, message: 'm-voice00002' })
  })

  it('pinned.mark: the one reaction that pinned it is not drawn beside the label that says the same; every other is', () => {
    const helped: Talk = { ...talk, messages: talk.messages.map((m) => (m.id === 'm-voice00002' ? { ...m, reactions: [{ by: 'bo', emoji: '✅', at: AT }, { by: 'cy', emoji: '✅', at: AT }, { by: 'bo', emoji: '🙏', at: AT }] } : m)) }
    draw({ discussion: helped, pinned: { id: 'm-voice00002', label: 'Helped Bo', mark: { by: 'bo', emoji: '✅' } } })
    const row = screen.getAllByRole('listitem')[0]
    // Cy's own ✅ stays, counted once; Bo's is the label.
    expect(within(row).getByRole('button', { name: /✅/ }).textContent).not.toContain('2')
    expect(within(row).getByRole('button', { name: /🙏/ })).toBeInTheDocument()
    cleanup()
    draw({ discussion: { ...helped, messages: helped.messages.map((m) => (m.reactions ? { ...m, reactions: m.reactions.filter((r) => r.by === 'bo') } : m)) }, pinned: { id: 'm-voice00002', label: 'Helped Bo', mark: { by: 'bo', emoji: '✅' } } })
    expect(within(screen.getAllByRole('listitem')[0]).queryByRole('button', { name: /✅/ })).toBeNull()
  })

  it('pinned: a message no longer in the conversation pins nothing, and the first message is never pinned past startAfterFirst', () => {
    draw({ pinned: { id: 'm-gone0000', label: '✓ Helped Bo' } })
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    expect(screen.queryByText('✓ Helped Bo')).toBeNull()
    cleanup()
    draw({ startAfterFirst: true, pinned: { id: 'm-typed00001', label: '✓ Helped Bo' } })
    expect(screen.getAllByRole('listitem').map((r) => r.id)).toEqual(['m-m-voice00001', 'm-m-voice00002'])
    expect(screen.queryByText('✓ Helped Bo')).toBeNull()
  })
})

describe('pictures in a reply', () => {
  const file = (name: string) => new File(['x'], name, { type: 'image/jpeg' })
  const picker = () => screen.getByLabelText('Choose pictures') as HTMLInputElement
  beforeEach(() => {
    let n = 0
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => `blob:p${++n}`), revokeObjectURL: vi.fn() }))
  })
  const server = () => { answer = (_u, _m, body) => json(200, { discussion: { ...talk, messages: [...talk.messages, { ...(body as object), by: 'ada', at: AT, reactions: [] }] } }) }

  it('offers none unless the app gives an upload', () => {
    draw()
    expect(screen.queryByRole('button', { name: 'Add a picture' })).toBeNull()
  })

  it('sends up to four, uploaded first, with no words needed, and empties the box', async () => {
    server()
    const user = userEvent.setup()
    const sendImage = vi.fn(async (f: File) => ({ id: f.name.slice(0, 3), width: 30, height: 40 }))
    draw({ sendImage, imageSrc: (im) => `/pictures/${im.id}` })
    expect(screen.getByRole('button', { name: 'Add a picture' })).toBeEnabled()
    // Inside the box, beside the mic: it was loose under it.
    expect(screen.getByRole('button', { name: 'Add a picture' }).closest('[data-voice-field]')).not.toBeNull()
    await user.upload(picker(), ['im1.jpg', 'im2.jpg', 'im3.jpg', 'im4.jpg', 'im5.jpg'].map(file))
    expect(within(screen.getByRole('list', { name: 'Pictures to send' })).getAllByRole('listitem')).toHaveLength(4)
    expect(screen.getByRole('button', { name: 'Add a picture' })).toBeDisabled()
    expect(screen.getByText('Up to 4 pictures in one message.')).toBeInTheDocument()
    await user.click(screen.getAllByRole('button', { name: 'Remove this picture' })[3])
    expect(sendImage).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(sends()).toHaveLength(1))
    expect(sends()[0].body).toMatchObject({ kind: 'reply', text: '', images: [1, 2, 3].map((n) => ({ id: `im${n}`, width: 30, height: 40 })) })
    expect(await screen.findByRole('img', { name: 'Picture 1 of 3 from Ada' })).toHaveAttribute('src', '/pictures/im1')
    expect(screen.queryByRole('list', { name: 'Pictures to send' })).toBeNull()
  })

  it('a picture that does not go up keeps the words and the pictures, says why, and is the only one sent again', async () => {
    server()
    const user = userEvent.setup()
    let down = true
    const sendImage = vi.fn(async (f: File) => { if (f.name === 'im2.jpg' && down) throw new Error('the picture did not upload'); return { id: f.name.slice(0, 3), width: 30, height: 40 } })
    draw({ sendImage, imageSrc: (im) => `/pictures/${im.id}` })
    await user.type(screen.getByRole('textbox'), 'Look')
    await user.upload(picker(), [file('im1.jpg'), file('im2.jpg')])
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Not sent: the picture did not upload')
    expect(sends()).toHaveLength(0)
    expect(screen.getByRole('textbox')).toHaveValue('Look')
    expect(within(screen.getByRole('list', { name: 'Pictures to send' })).getAllByRole('listitem')).toHaveLength(2)
    down = false
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(sends()).toHaveLength(1))
    expect(sendImage.mock.calls.map(([f]) => f.name)).toEqual(['im1.jpg', 'im2.jpg', 'im2.jpg'])
  })

  it('a message whose answer was lost goes again under the same id, so it is filed once', async () => {
    const user = userEvent.setup()
    answer = () => json(500, { error: 'Something went wrong' })
    draw({ sendImage: async () => ({ id: 'im1', width: 30, height: 40 }), imageSrc: (im) => `/pictures/${im.id}` })
    await user.upload(picker(), [file('im1.jpg')])
    await user.click(screen.getByRole('button', { name: 'Send' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Pictures to send' })).getAllByRole('listitem')).toHaveLength(1)
    server()
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(sends()).toHaveLength(2))
    expect((sends()[0].body as { id: string }).id).toBe((sends()[1].body as { id: string }).id)
  })

  it('a take and a picture: the voice reply with its words, then the pictures as a message of their own', async () => {
    const user = userEvent.setup()
    answer = (url) => url.endsWith('/upload-url') ? json(200, { uploaded: true }) : json(200, { discussion: talk })
    draw({ sendImage: async () => ({ id: 'im1', width: 30, height: 40 }), imageSrc: (im) => `/pictures/${im.id}`, transcribeUrl: '/api/speech' })
    await act(async () => { mic.take!({ key: 'm-take0000001', blob: new Blob(['a'], { type: 'audio/mp4' }), ms: 3000 }) })
    await user.upload(picker(), [file('im1.jpg')])
    await user.click(await screen.findByRole('button', { name: 'Send' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    const sent = calls.filter((c) => c.url.startsWith(API)).map((c) => `${c.method} ${c.url.slice(API.length)}`)
    expect(sent).toEqual(['POST /voice/upload-url', 'POST /voice', 'PATCH '])
    expect(calls.at(-1)!.body).toMatchObject({ kind: 'reply', text: '', images: [{ id: 'im1' }] })
  })
})
