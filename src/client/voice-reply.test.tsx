import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Comment } from '../types.js'

// The reply box under a moment and the bubble a posted voice reply is drawn as (voice-reply.tsx), with the network
// faked at its edge as the snap routes answer. The library's voice field ships as is, with only its microphone stood
// in: the test hands it a take the way the real mic would once a person taps it twice.
vi.mock('./upload.js', async (orig) => ({ ...(await orig<object>()), putWithProgress: vi.fn(async () => {}) }))
const { mic } = vi.hoisted(() => ({ mic: { take: null as null | ((r: { key: string; blob: Blob; ms: number }) => void), store: null as null | import('@supersuit/components/voice-field').VoiceStore } }))
vi.mock('@supersuit/components/voice-field', async (orig) => {
  const real = await orig<typeof import('@supersuit/components/voice-field')>()
  const FakeMic = (p: import('@supersuit/components/voice-field').RecorderProps) => {
    mic.take = (r) => { void p.store.put('blobs', r.key, r.blob).then(() => p.onTake(r)) }
    return <button type="button" data-voice-control="" aria-label={p.label} />
  }
  return { ...real, deviceVoiceStore: () => (mic.store ??= real.memoryStore()), VoiceField: (p: Parameters<typeof real.VoiceField>[0]) => <real.VoiceField {...p} Mic={p.Mic ?? FakeMic} /> }
})
import { configure } from './config.js'
import { SnapReplyField, VoiceReplyBubble, transcriberAt } from './voice-reply.js'

const API = '/api/c/snaps'
type Call = { url: string; method: string; body: unknown }
let calls: Call[] = []
let answer: (url: string, method: string, body: unknown) => Response
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const AT = '2031-04-05T10:00:00.000Z'
const filed: Comment = { id: 'r-take00001', by: 'ada', text: 'Loved this one', at: AT, recording: { path: 'p/a.webm', contentType: 'audio/webm', durationSec: 6 } }
const conf = (transcribeUrl?: string) => configure({ apiBase: API, pageBase: '/c', uploadUrls: { photo: '', video: '' }, vaultName: 'test-vault', renderThread: () => null, ...(transcribeUrl ? { transcribeUrl } : {}) })

beforeEach(() => {
  calls = []; mic.store = null; mic.take = null
  answer = () => json(200, { id: 's1', comments: [filed] })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ url, method: init?.method ?? 'GET', body })
    return answer(url, init?.method ?? 'GET', body)
  }))
})
afterEach(() => { vi.unstubAllGlobals() })

describe('the reply box under a moment', () => {
  it('is the library\'s voice field: words, mic and Send inside one box, and no recorder of its own', () => {
    conf()
    render(<SnapReplyField snapId="s1" me="ada" onSent={() => {}} />)
    const box = document.querySelector('[data-voice-field]') as HTMLElement
    expect(box).toBeTruthy()
    expect(within(box).getByRole('textbox')).toHaveAttribute('placeholder', 'Say it, or type a reply…')
    expect(within(box).getByRole('button', { name: /Say it/ })).toBeInTheDocument()
    expect(within(box).getByRole('button', { name: 'Send' })).toBeDisabled()
    expect(screen.queryByText('Add voice')).toBeNull()
  })

  // The re-shoot at 1440 px: in the family moment page the box ran the page's full width. A reply sits in the approved
  // 640 px column wherever an app puts it.
  it('sits in the 640 px column, never the page\'s full width', () => {
    conf()
    render(<SnapReplyField snapId="s1" me="ada" onSent={() => {}} />)
    expect((document.querySelector('[data-snap-reply]') as HTMLElement).style.maxWidth).toBe('640px')
  })

  it('a take waits in the box with "Send the recording too" ticked; Send files it with its waveform and the words read over', async () => {
    const decoded = { getChannelData: () => Float32Array.from({ length: 3200 }, (_, i) => (Math.floor(i / 100) % 2 ? 0.8 : 0.2)) }
    vi.stubGlobal('AudioContext', class { decodeAudioData = async () => decoded; close = async () => {} })
    answer = (url) => url === '/api/hear' ? json(200, { text: 'Loved this one' })
      : url.endsWith('/upload-url') ? json(200, { commentId: 'r-take00001', url: 'https://signed', requiredHeaders: {} }) : json(200, { id: 's1', comments: [filed] })
    conf('/api/hear')
    const sent: Comment[][] = []
    render(<SnapReplyField snapId="s1" me="ada" onSent={(c) => sent.push(c)} />)
    await waitFor(() => expect(mic.take).not.toBeNull())
    await act(async () => { mic.take!({ key: 'r-take00001', blob: new Blob(['sound'], { type: 'audio/webm' }), ms: 6000 }) })
    const box = document.querySelector('[data-voice-field]') as HTMLElement
    await waitFor(() => expect(within(box).getByRole('textbox')).toHaveValue('Loved this one'))
    expect(within(box).getByRole('checkbox', { name: 'Send the recording too' })).toBeChecked()
    await userEvent.setup().click(within(box).getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(calls.map((c) => c.url)).toEqual(['/api/hear', `${API}/s1/reactions/upload-url`, `${API}/s1/reactions`]))
    const body = calls[2].body as { peaks: number[]; text: string; expectedBy: string; commentId: string }
    expect(body).toMatchObject({ commentId: 'r-take00001', contentType: 'audio/webm', durationSec: 6, expectedBy: 'ada', text: 'Loved this one' })
    expect(body.peaks).toHaveLength(32)
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false)
    await waitFor(() => expect(sent).toEqual([[filed]]))
    await waitFor(() => expect(within(box).getByRole('textbox')).toHaveValue(''))
    expect(await mic.store!.get('blobs', 'r-take00001')).toBeUndefined()
  })

  it('unticked, Send posts only the words as a typed reply, and the take leaves the phone', async () => {
    conf()
    const user = userEvent.setup()
    render(<SnapReplyField snapId="s1" me="ada" onSent={() => {}} />)
    await waitFor(() => expect(mic.take).not.toBeNull())
    await act(async () => { mic.take!({ key: 'r-take00002', blob: new Blob(['sound'], { type: 'audio/webm' }), ms: 4000 }) })
    const box = document.querySelector('[data-voice-field]') as HTMLElement
    await within(box).findByRole('button', { name: 'Play recording' })
    await user.type(within(box).getByRole('textbox'), 'Just the words')
    await user.click(within(box).getByRole('checkbox', { name: 'Send the recording too' }))
    await user.click(within(box).getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatchObject({ url: `${API}/s1`, method: 'PATCH', body: { kind: 'comment', text: 'Just the words' } })
    await waitFor(() => expect(within(box).queryByRole('button', { name: 'Play recording' })).toBeNull())
  })

  it('typed only: no take and no check, and Send posts the words', async () => {
    conf()
    const user = userEvent.setup()
    render(<SnapReplyField snapId="s1" me="ada" onSent={() => {}} />)
    const box = document.querySelector('[data-voice-field]') as HTMLElement
    await user.type(within(box).getByRole('textbox'), 'Typed')
    expect(within(box).queryByRole('checkbox', { name: 'Send the recording too' })).toBeNull()
    await user.click(within(box).getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(calls[0]).toMatchObject({ method: 'PATCH', body: { kind: 'comment', text: 'Typed' } }))
  })

  it('a take whose upload fails stays in the box and says so', async () => {
    conf()
    answer = () => json(503, { error: 'down' })
    render(<SnapReplyField snapId="s1" me="ada" onSent={() => {}} />)
    await waitFor(() => expect(mic.take).not.toBeNull())
    await act(async () => { mic.take!({ key: 'r-take00003', blob: new Blob(['sound'], { type: 'audio/webm' }), ms: 4000 }) })
    const box = document.querySelector('[data-voice-field]') as HTMLElement
    await within(box).findByRole('button', { name: 'Play recording' })
    await userEvent.setup().click(within(box).getByRole('button', { name: 'Send' }))
    expect(await screen.findByText(/Not sent yet/)).toBeInTheDocument()
    expect(within(box).getByRole('button', { name: 'Play recording' })).toBeInTheDocument()
    expect(await mic.store!.get('blobs', 'r-take00003')).toBeTruthy()
  })
})

describe('the reply box while a take waits for the network', () => {
  // The re-shoot of the proof: the box said "Will send when you're back online" and the note under it said the same
  // thing again. The box already shows a kept take and its status, so the note does not repeat it.
  it('says it once, in the box, never again under it', async () => {
    answer = (url) => { if (url === '/api/hear') throw new TypeError('Failed to fetch'); return json(200, { id: 's1', comments: [filed] }) }
    conf('/api/hear')
    render(<SnapReplyField snapId="s1" me="ada" onSent={() => {}} />)
    await act(async () => { mic.take!({ key: 'r-wait000001', blob: new Blob(['sound'], { type: 'audio/webm' }), ms: 3000 }) })
    await waitFor(() => expect(document.querySelector('[data-saved-take]')).toBeTruthy())
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByText(/Saved on this phone/)).toBeNull()
  })
})

describe('a posted voice reply', () => {
  it('is one bubble with its words inside, and says when they are still being written down', () => {
    conf()
    const { rerender } = render(<VoiceReplyBubble text="Loved this one" recording={filed.recording!} name="Ada" mine src="/a" />)
    const bubble = document.querySelector('[data-voice-bubble]') as HTMLElement
    expect(within(bubble).getByText('Loved this one')).toBeInTheDocument()
    expect(within(bubble).getByRole('button', { name: 'Play voice reply from Ada' })).toBeInTheDocument()
    // At most 400 px, and never wider than the column it sits in (a 320 px phone ran it off the edge).
    expect(bubble.style.maxWidth).toBe('min(400px, 100%)')
    rerender(<VoiceReplyBubble text="" recording={{ ...filed.recording!, status: 'transcribing' }} name="Ada" mine src="/a" />)
    expect(within(document.querySelector('[data-voice-bubble]') as HTMLElement).getByText('Writing down what was said…')).toBeInTheDocument()
  })

  // A phone's recorder writes a fragmented MP4 whose header reports only its first fragment, so the audio element said a
  // 4 second reply was 0:02. The length filed with the recording wins over what the element reads.
  it('shows the length filed with the recording, not a shorter one the audio element reads from the header', async () => {
    conf()
    render(<VoiceReplyBubble text="Loved this one" recording={{ ...filed.recording!, durationSec: 4 }} name="Ada" mine src="/a" />)
    const audio = document.querySelector('[data-voice-bubble] audio') as HTMLAudioElement
    Object.defineProperty(audio, 'duration', { configurable: true, get: () => 2.05 })
    await act(async () => { audio.dispatchEvent(new Event('loadedmetadata')); audio.dispatchEvent(new Event('durationchange')) })
    expect(document.querySelector('[data-voice-bubble] [data-time]')!.textContent).toBe('0:04')
  })
})

describe('the transcriber over an app route', () => {
  // A closed or missing route answered {error:'private'}, and the person read "wasn't taken (private)" under a box that
  // said the take would send. A refusal says why in plain words; only the route's own reasons (too long, wrong kind) pass.
  it('never shows a person the raw word a closed route answered', async () => {
    answer = () => json(404, { error: 'private' })
    const out = await transcriberAt('/t')('k', new Blob(['a'], { type: 'audio/webm' }), 1000)
    expect(out).toEqual({ refused: 'this app could not write it down' })
  })
  it('passes on a reason the route gave about the recording itself', async () => {
    answer = () => json(413, { error: 'too long' })
    expect(await transcriberAt('/t')('k', new Blob(['a']), 1000)).toEqual({ refused: 'too long' })
  })
})
