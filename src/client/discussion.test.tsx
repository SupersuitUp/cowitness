import { act, render, screen, waitFor, within } from '@testing-library/react'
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
import { Discussion } from './discussion.js'
import { beginRecording, endRecording, keepChunk, memoryVault } from './recording-vault.js'

const API = '/api/fy/sessions/s1/discussion'
type Call = { url: string; method: string; body: unknown }
let calls: Call[] = []
let answer: (url: string, method: string, body: unknown) => Response
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
beforeEach(() => {
  calls = []
  held.store = memoryVault()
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
    expect(screen.getByRole('group', { name: 'Reactions to this simulation' })).toHaveTextContent('🔥1')
    const typed = screen.getByText('How did you file it in three places?').closest('li')!
    expect(typed.id).toBe('m-m-typed00001')
    expect(typed).toHaveTextContent('Bo')
    expect(within(typed).getByRole('button', { name: /^👀/ })).toHaveTextContent('👀1')
    expect(screen.getByText('Everyone who sees it is told.')).toBeInTheDocument()
  })

  it('a voice reply plays, with its transcript under it; one still being written down says so', () => {
    draw()
    const done = document.getElementById('m-m-voice00001')!
    expect(within(done).getByRole('button', { name: 'Play voice reply from Ada' })).toBeInTheDocument()
    expect(done.querySelector('audio')).toHaveAttribute('src', `${API}/voice/m-voice00001/audio`)
    expect(within(done).getByText('Transcript')).toBeInTheDocument()
    expect(within(done).getByText('She searched first.')).toBeInTheDocument()
    const waiting = document.getElementById('m-m-voice00002')!
    expect(within(waiting).getByRole('button', { name: 'Play voice reply from Cy' })).toBeInTheDocument()
    expect(within(waiting).getByText('Writing down what was said…')).toBeInTheDocument()
    // It can be reacted to at once.
    expect(within(waiting).getByRole('button', { name: 'React to this message' })).toBeInTheDocument()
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
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatchObject({ url: API, method: 'PATCH', body: { kind: 'reply', text: 'Thank you', id: expect.stringMatching(/^m-[A-Za-z0-9_-]{8,}$/) } })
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
    await user.click(within(item).getByRole('button', { name: 'Add 🔥' }))
    expect(item).toHaveTextContent('🔥2')
    expect(calls[0].body).toEqual({ kind: 'react', emoji: '🔥', value: true })
    await act(async () => { land(json(200, { discussion: { ...talk, reactions: [...talk.reactions, { by: 'ada', emoji: '🔥', at: AT }] } })) })
    const typed = document.getElementById('m-m-typed00001')!
    await user.click(within(typed).getByRole('button', { name: 'React to this message' }))
    await user.click(within(typed).getByRole('button', { name: 'Add 🙏' }))
    expect(calls[1].body).toEqual({ kind: 'react', emoji: '🙏', value: true, message: 'm-typed00001' })
    expect(within(typed).getByRole('button', { name: /^🙏/ })).toHaveTextContent('🙏1')
  })

  it('puts a refused change back as it was, and says why; a refused reply goes back in the box', async () => {
    answer = () => json(400, { error: 'a message cannot be empty' })
    const user = userEvent.setup()
    draw()
    const item = screen.getByRole('group', { name: 'Reactions to this simulation' })
    await user.click(within(item).getByRole('button', { name: 'Add 🙏' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('a message cannot be empty')
    expect(item).not.toHaveTextContent('🙏1')
    await user.type(screen.getByRole('textbox', { name: 'Write a reply about this simulation' }), 'x')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Write a reply about this simulation' })).toHaveValue('x'))
    expect(screen.queryByText('x', { selector: 'li p' })).toBeNull()
  })

  it('puts the microphone first in the reply bar, big enough for a thumb', () => {
    draw()
    const mic = screen.getByRole('button', { name: 'Record a voice reply' })
    expect(mic.style.width).toBe('56px')
    expect(mic.compareDocumentPosition(screen.getByRole('textbox')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByText('One tap to talk. Tap the square to send.')).toBeInTheDocument()
  })

  it('draws no microphone where voice is not kept, and an app\'s own composer in its place when given', async () => {
    const { unmount } = draw({ voice: 'none' })
    expect(screen.queryByRole('button', { name: 'Record a voice reply' })).toBeNull()
    unmount()
    draw({ composer: (send) => <button type="button" onClick={() => { void send('said aloud', true) }}>Say it</button> })
    expect(screen.queryByRole('textbox')).toBeNull()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Say it' }))
    await waitFor(() => expect(calls[0]?.body).toMatchObject({ kind: 'reply', text: 'said aloud', spoken: true }))
    expect(screen.getByText('said aloud')).toBeInTheDocument()
  })

  it('compact: the item\'s reactions and how many replies, and nothing else', () => {
    draw({ compact: true })
    expect(screen.getByRole('group', { name: 'Reactions to this simulation' })).toBeInTheDocument()
    expect(screen.getByText('3 replies')).toBeInTheDocument()
    expect(screen.queryByRole('listitem')).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('sends a voice reply this phone kept, on the next visit, and lets it go once the server has it', async () => {
    const store = held.store!
    await beginRecording(store, { id: 'r-held000001', noteId: `discussion:${API}`, mimeType: 'audio/mp4' })
    await keepChunk(store, 'r-held000001', new Blob(['sound'], { type: 'audio/mp4' }))
    await endRecording(store, 'r-held000001', 5)
    const voiced = { ...talk, messages: [...talk.messages, { id: 'r-held000001', by: 'ada', text: '', at: AT, recording: { path: 'p/c.m4a', contentType: 'audio/mp4', durationSec: 5, status: 'transcribing' as const }, reactions: [] }] }
    answer = (url) => url.endsWith('/upload-url') ? json(200, { messageId: 'r-held000001', url: 'https://signed', requiredHeaders: {} }) : json(200, { discussion: voiced })
    draw()
    await waitFor(() => expect(calls.map((c) => c.url)).toEqual([`${API}/voice/upload-url`, `${API}/voice`]))
    expect(calls[1].body).toEqual({ messageId: 'r-held000001', contentType: 'audio/mp4', durationSec: 5 })
    await waitFor(() => expect(document.getElementById('m-r-held000001')).not.toBeNull())
    expect(await store.all()).toEqual([])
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
