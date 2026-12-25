import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { renderToString } from 'react-dom/server'
import { render, screen, fireEvent, act, within } from '@testing-library/react'

const push = vi.fn()
const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }))

import { SnapDetail } from './snap-detail.js'
import { faceTones } from '@supersuit/components/face'
import { clientConfig, configure } from './config.js'
import type { SnapView } from '../types.js'

const NAMES = { ana: 'Ana', ben: 'Ben' }
const snap = (o: Partial<SnapView> = {}): SnapView => ({
  id: 's1', by: 'ben', caption: 'the view from work', kind: 'photo', takenAt: '2026-09-27T14:03:00', width: 3, height: 4,
  paths: { original: 'o', display: 'd', thumb: 't' }, witnessedAt: null, hiddenAt: null,
  createdAt: '2026-09-27T19:00:00.000Z', thumbUrl: 'https://img/t', displayUrl: 'https://img/d', comments: [], ...o,
})

describe('SnapDetail', () => {
  let fetchMock: ReturnType<typeof vi.fn>
  beforeEach(() => {
    window.sessionStorage.clear()
    fetchMock = vi.fn(async () => new Response(JSON.stringify(snap({ hiddenAt: 'now' }))))
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('shows the photo, its caption and who shared it, with the conversation under it', () => {
    render(<SnapDetail snap={snap()} me="ana" names={NAMES} />)
    expect(screen.getByRole('img', { name: 'Moment from Ben' })).toHaveAttribute('src', 'https://img/d')
    expect(screen.getByText('the view from work')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Say something')).toBeInTheDocument()
  })

  it('on a desktop the picture stands beside who shared it and the conversation, and on a phone above them', () => {
    const { container } = render(<SnapDetail snap={snap()} me="ana" names={NAMES} />)
    const page = container.querySelector('[data-moment]') as HTMLElement
    expect(page.parentElement!.className).toContain('@container')
    expect(page.className).toContain('@min-[56rem]:grid-cols-[minmax(0,1fr)_24rem]')
    expect(page.children).toHaveLength(2)
    expect(within(page.children[0] as HTMLElement).getByRole('img', { name: 'Moment from Ben' })).toBeInTheDocument()
    expect(within(page.children[1] as HTMLElement).getByText('the view from work')).toBeInTheDocument()
    expect(within(page.children[1] as HTMLElement).getByPlaceholderText('Say something')).toBeInTheDocument()
  })

  // Who shared it stands beside their face, with when under it (0.10.0; one "<who> · <when>" line before).
  const bylineOf = () => document.querySelector('.ss-face')?.nextElementSibling?.querySelector('p')?.textContent

  it('a Pluma post the member made reads "Your Pluma", never "You" (#14)', () => {
    render(<SnapDetail snap={snap({ by: 'ana', origin: 'pluma' })} me="ana" names={NAMES} />)
    expect(bylineOf()).toBe('Your Pluma')
  })

  it('keeps the line the time will stand on from the first paint, so the page does not move when it is written', () => {
    const first = document.createElement('div')
    first.innerHTML = renderToString(<SnapDetail snap={snap()} me="ana" names={NAMES} />)
    const lines = (el: Element) => [...el.querySelector('.ss-face')!.nextElementSibling!.querySelectorAll('p')]
    expect(lines(first).map((p) => p.textContent)).toEqual(['Ben', '\u00a0'])
    const { container } = render(<SnapDetail snap={snap()} me="ana" names={NAMES} />)
    expect(lines(container)).toHaveLength(2)
  })

  it('a Pluma post by someone else reads "<Name>\'s Pluma" (#14)', () => {
    render(<SnapDetail snap={snap({ by: 'ben', origin: 'pluma' })} me="ana" names={NAMES} />)
    expect(bylineOf()).toBe("Ben's Pluma")
  })

  it('a person\'s post is unchanged: "You" for the member, the name for anyone else (#14)', () => {
    const { unmount } = render(<SnapDetail snap={snap({ by: 'ana' })} me="ana" names={NAMES} />)
    expect(bylineOf()).toBe('You')
    unmount()
    render(<SnapDetail snap={snap({ by: 'ben' })} me="ana" names={NAMES} />)
    expect(bylineOf()).toBe('Ben')
  })

  it('under the picture: the face of who shared it in their own colour, their name, and when', async () => {
    const names = { ana: 'Ana', ben: 'Ben', cy: 'Cy' }
    render(<SnapDetail snap={snap({ by: 'cy' })} me="ana" names={names} />)
    const face = document.querySelector('.ss-face')!
    expect(face).toHaveAttribute('data-tone', String(faceTones(Object.keys(names)).cy))
    expect(face).toHaveAttribute('aria-hidden', 'true')
    expect(face.compareDocumentPosition(screen.getByRole('img', { name: 'Moment from Cy' })) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    expect(bylineOf()).toBe('Cy')
    const when = await screen.findByText(/Sep 27/)
    expect(when.previousElementSibling?.textContent).toBe('Cy')
    expect(when.className).toContain('text-[14px]')
  })

  it('a photo narrower than its frame stands on its own colours, not on flat bars, and no second picture is announced', () => {
    const { container } = render(<SnapDetail snap={snap({ displayUrl: 'https://x.test/a.jpg?sig=1' })} me="ana" names={NAMES} />)
    const ground = container.querySelector<HTMLElement>('[data-photo-ground]')!
    expect(ground.style.backgroundImage).toContain('https://x.test/a.jpg?sig=1')
    expect(ground).toHaveAttribute('aria-hidden', 'true')
    fireEvent.error(container.querySelector('[data-moment] img')!)
    expect(container.querySelector('[data-photo-ground]')).toBeNull()
  })

  it('an app\'s own control stands under the reply box, at the end of the words\' column, and a hidden moment has none', () => {
    const { container, unmount } = render(<SnapDetail snap={snap()} me="ana" names={NAMES} foot={<button type="button">Paste</button>} />)
    const column = container.querySelector('[data-moment] > div:last-child')!
    expect(column.lastElementChild).toContainElement(screen.getByRole('button', { name: 'Paste' }))
    unmount()
    render(<SnapDetail snap={snap({ by: 'ana', hiddenAt: 5 })} me="ana" names={NAMES} foot={<button type="button">Paste</button>} />)
    expect(screen.queryByRole('button', { name: 'Paste' })).toBeNull()
  })

  it('a picture whose address ran out says so, keeps its name, and asks the page again on Try again', () => {
    render(<SnapDetail snap={snap()} me="ana" names={NAMES} />)
    fireEvent.error(screen.getByRole('img', { name: 'Moment from Ben' }))
    const failed = screen.getByTestId('picture-failed')
    expect(failed).toHaveTextContent('Moment from Ben. This picture did not load.')
    expect(document.querySelector('img')).toBeNull()
    refresh.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('img', { name: 'Moment from Ben' })).toBeInTheDocument()
  })

  it('a Pluma post\'s picture reads its caption, not "Snap from"', () => {
    render(<SnapDetail snap={snap({ origin: 'pluma', caption: 'Shipped the gate' })} me="ana" names={NAMES} />)
    expect(screen.getByRole('img', { name: 'Shipped the gate' })).toHaveAttribute('src', 'https://img/d')
    expect(screen.queryByRole('img', { name: 'Moment from Ben' })).toBeNull()
  })

  it('a Pluma post with no caption names the Pluma', () => {
    render(<SnapDetail snap={snap({ origin: 'pluma', caption: '' })} me="ana" names={NAMES} />)
    expect(screen.getByRole('img', { name: "Picture from Ben's Pluma" })).toBeInTheDocument()
  })

  it('draws the caption\'s linked words as a link', () => {
    render(<SnapDetail snap={snap({ caption: 'the gate is live', captionLinks: [{ start: 0, end: 8, url: 'https://github.com/a/b/commit/a6938303d' }] })} me="ana" names={NAMES} />)
    expect(screen.getByRole('link', { name: 'the gate' })).toHaveAttribute('href', 'https://github.com/a/b/commit/a6938303d')
  })

  it('plays a video inline with its own controls', () => {
    const { container } = render(<SnapDetail me="ana" names={NAMES} snap={snap({ kind: 'video', video: { path: 'p', posterPath: 'q', durationSec: 3, contentType: 'video/mp4' }, videoUrl: 'https://v/1', posterUrl: 'https://p/1' })} />)
    const video = container.querySelector('video')!
    expect(video).toHaveAttribute('src', 'https://v/1')
    expect(video).toHaveAttribute('playsinline')
    expect(video).toHaveAttribute('controls')
  })

  it('only the member who shared it can hide it, and hiding goes back to the archive', async () => {
    const { unmount } = render(<SnapDetail snap={snap()} me="ana" names={NAMES} />)
    expect(screen.queryByRole('button', { name: 'Hide' })).toBeNull()
    unmount()
    render(<SnapDetail snap={snap()} me="ben" names={NAMES} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Hide' })) })
    expect(fetchMock).toHaveBeenCalledWith('/api/us/snaps/s1', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ kind: 'hide' }) }))
    expect(push).toHaveBeenCalledWith('/cowitness')
  })

  it('a hidden snap offers to bring it back', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify(snap())))
    render(<SnapDetail snap={snap({ hiddenAt: '2026-09-27T20:00:00.000Z' })} me="ben" names={NAMES} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Bring back' })) })
    expect(fetchMock).toHaveBeenCalledWith('/api/us/snaps/s1', expect.objectContaining({ body: JSON.stringify({ kind: 'unhide' }) }))
    expect(refresh).toHaveBeenCalled()
  })

  it('a message goes to the snaps API', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: 's1', comments: [{ id: 'c1', by: 'ana', text: 'love it', at: 'now' }] })))
    render(<SnapDetail snap={snap()} me="ana" names={NAMES} />)
    fireEvent.change(screen.getByPlaceholderText('Say something'), { target: { value: 'love it' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    expect(fetchMock.mock.calls.at(-1)![0]).toBe('/api/us/snaps/s1')
  })

  it('opening the other member\'s snap here counts as seeing it, so they are told', async () => {
    await act(async () => { render(<SnapDetail snap={snap()} me="ana" names={NAMES} />) })
    const witnessed = fetchMock.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.body === JSON.stringify({ kind: 'witness' }))
    expect(witnessed).toHaveLength(1)
    expect(witnessed[0][0]).toBe('/api/us/snaps/s1')
    expect(witnessed[0][1]).toEqual(expect.objectContaining({ method: 'PATCH' }))
  })
  it('opening the other member\'s Pluma post here counts as seeing it too', async () => {
    await act(async () => { render(<SnapDetail snap={snap({ origin: 'pluma', extra: { key: 'k1' } })} me="ana" names={NAMES} />) })
    expect(fetchMock.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.body === JSON.stringify({ kind: 'witness' }))).toHaveLength(1)
  })
  it('opening my own snap, or one already seen, marks nothing', async () => {
    const { unmount } = await act(async () => render(<SnapDetail snap={snap()} me="ben" names={NAMES} />))
    unmount()
    await act(async () => { render(<SnapDetail snap={snap({ witnessedAt: '2026-09-27T21:00:00.000Z' })} me="ana" names={NAMES} />) })
    expect(fetchMock.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.body === JSON.stringify({ kind: 'witness' }))).toBe(false)
  })

  it('my snap says who witnessed it, even when they said nothing', () => {
    render(<SnapDetail snap={snap({ by: 'ana', witnessedAt: '2026-09-27T21:00:00.000Z' })} me="ana" names={NAMES} />)
    expect(screen.getByText(/Witnessed by Ben/)).toBeInTheDocument()
  })
  it('the other member\'s snap carries no receipt', () => {
    render(<SnapDetail snap={snap({ witnessedAt: '2026-09-27T21:00:00.000Z' })} me="ana" names={NAMES} />)
    expect(screen.queryByText(/Witnessed by/)).toBeNull()
  })

  it('plays a voice reaction from the snaps audio route', () => {
    render(<SnapDetail me="ben" names={NAMES} snap={snap({ by: 'ben', comments: [{ id: 'c9', by: 'ana', text: '', at: '2026-09-27T20:00:00.000Z', recording: { path: 'p', contentType: 'audio/webm', durationSec: 5 } }] })} />)
    expect(screen.getByLabelText('Voice message from Ana')).toHaveAttribute('src', '/api/us/snaps/s1/reactions/c9/audio')
  })

  it('while a reaction is being written down it checks back, and shows the words when they land', async () => {
    vi.useFakeTimers()
    const pending = { id: 'c9', by: 'ana' as const, text: '', at: '2026-09-27T20:00:00.000Z', recording: { path: 'p', contentType: 'audio/mp4', durationSec: 4, status: 'transcribing' as const } }
    fetchMock.mockResolvedValue(new Response(JSON.stringify(snap({ comments: [{ ...pending, text: 'you look happy', recording: { path: 'p', contentType: 'audio/mp4', durationSec: 4 } }] }))))
    render(<SnapDetail snap={snap({ comments: [pending] })} me="ben" names={NAMES} />)
    expect(screen.getByText('Transcribing')).toBeInTheDocument()
    await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
    expect(fetchMock).toHaveBeenCalledWith('/api/us/snaps/s1')
    expect(screen.getByText('you look happy')).toBeInTheDocument()
    vi.useRealTimers()
  })

  it('stops checking back once nothing is transcribing anymore', async () => {
    vi.useFakeTimers()
    const pending = { id: 'c9', by: 'ana' as const, text: '', at: '2026-09-27T20:00:00.000Z', recording: { path: 'p', contentType: 'audio/mp4', durationSec: 4, status: 'transcribing' as const } }
    const settled = { ...pending, text: 'hi', recording: { path: 'p', contentType: 'audio/mp4', durationSec: 4 } }
    fetchMock.mockResolvedValue(new Response(JSON.stringify(snap({ comments: [settled] }))))
    render(<SnapDetail snap={snap({ comments: [pending] })} me="ben" names={NAMES} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(8000) })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })

  it('Try again asks the server to transcribe that reaction again', async () => {
    const failed = { id: 'c9', by: 'ana' as const, text: '', at: '2026-09-27T20:00:00.000Z', recording: { path: 'p', contentType: 'audio/mp4', durationSec: 4, status: 'failed' as const, reason: 'x' } }
    fetchMock.mockResolvedValue(new Response(JSON.stringify(snap({ comments: [{ ...failed, text: 'bonjour', recording: { path: 'p', contentType: 'audio/mp4', durationSec: 4 } }] }))))
    render(<SnapDetail snap={snap({ comments: [failed] })} me="ben" names={NAMES} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })) })
    expect(fetchMock).toHaveBeenCalledWith('/api/us/snaps/s1/reactions/c9/transcribe', expect.objectContaining({ method: 'POST' }))
    expect(screen.getByText('bonjour')).toBeInTheDocument()
  })

  it('Try again on one already retrying says so quietly instead of calling it failed', async () => {
    const failed = { id: 'c9', by: 'ana' as const, text: '', at: '2026-09-27T20:00:00.000Z', recording: { path: 'p', contentType: 'audio/mp4', durationSec: 4, status: 'failed' as const, reason: 'x' } }
    fetchMock.mockResolvedValue(new Response('{}', { status: 409 }))
    render(<SnapDetail snap={snap({ comments: [failed] })} me="ben" names={NAMES} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })) })
    expect(screen.getByText('Still working on it.')).toBeInTheDocument()
    expect(screen.queryByText(/Could not be transcribed/)).toBeNull()
    expect(screen.getByText('Transcribing')).toBeInTheDocument()
  })

  it('clears "Still working on it." once the reaction is no longer transcribing', async () => {
    vi.useFakeTimers()
    const failed = { id: 'c9', by: 'ana' as const, text: '', at: '2026-09-27T20:00:00.000Z', recording: { path: 'p', contentType: 'audio/mp4', durationSec: 4, status: 'failed' as const, reason: 'x' } }
    const landed = { ...failed, text: 'done', recording: { path: 'p', contentType: 'audio/mp4', durationSec: 4 } }
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return new Response('{}', { status: 409 })
      return new Response(JSON.stringify(snap({ comments: [landed] })))
    })
    render(<SnapDetail snap={snap({ comments: [failed] })} me="ben" names={NAMES} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })) })
    expect(screen.getByText('Still working on it.')).toBeInTheDocument()
    // The optimistic status is transcribing, so the poll starts; once it lands a finished
    // transcript, there is nothing left to be working on.
    await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
    expect(screen.queryByText('Still working on it.')).toBeNull()
    expect(screen.getByText('done')).toBeInTheDocument()
    vi.useRealTimers()
  })

  it('a message that lands while an older poll is still in flight is not erased by that poll\'s stale snapshot', async () => {
    vi.useFakeTimers()
    const pending = { id: 'c9', by: 'ana' as const, text: '', at: '2026-09-27T20:00:00.000Z', recording: { path: 'p', contentType: 'audio/mp4', durationSec: 4, status: 'transcribing' as const } }
    let resolvePoll: (r: Response) => void = () => {}
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        return Promise.resolve(new Response(JSON.stringify({ id: 's1', comments: [pending, { id: 'c10', by: 'ben', text: 'hello', at: '2026-09-27T20:02:00.000Z' }] })))
      }
      return new Promise<Response>((res) => { resolvePoll = res })
    })
    render(<SnapDetail snap={snap({ by: 'ana', comments: [pending] })} me="ben" names={NAMES} />)
    // The poll fires and is left in flight.
    await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
    // A message is sent and lands before that poll answers.
    fireEvent.change(screen.getByPlaceholderText('Reply'), { target: { value: 'hello' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    expect(screen.getByText('hello')).toBeInTheDocument()
    // Now the older poll resolves, carrying the pre-send snapshot. It must be dropped.
    await act(async () => { resolvePoll(new Response(JSON.stringify(snap({ comments: [pending] })))) })
    expect(screen.getByText('hello')).toBeInTheDocument()
    vi.useRealTimers()
  })

  it('a message sent while a retry is in flight survives that retry failing', async () => {
    const failed = { id: 'c9', by: 'ana' as const, text: '', at: '2026-09-27T20:00:00.000Z', recording: { path: 'p', contentType: 'audio/mp4', durationSec: 4, status: 'failed' as const, reason: 'x' } }
    let resolveRetry: (r: Response) => void = () => {}
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return new Promise<Response>((res) => { resolveRetry = res })
      if (init?.method === 'PATCH') {
        return Promise.resolve(new Response(JSON.stringify({ id: 's1', comments: [failed, { id: 'c11', by: 'ben', text: 'hey', at: '2026-09-27T20:03:00.000Z' }] })))
      }
      return Promise.resolve(new Response(JSON.stringify(snap({ comments: [failed] }))))
    })
    render(<SnapDetail snap={snap({ comments: [failed] })} me="ben" names={NAMES} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })) })
    // The retry is left in flight; a message is sent and lands before it answers.
    fireEvent.change(screen.getByPlaceholderText('Reply'), { target: { value: 'hey' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    expect(screen.getByText('hey')).toBeInTheDocument()
    // The retry now fails. It must only update the reaction it was retrying, not erase the
    // message that landed while it was still working.
    await act(async () => { resolveRetry(new Response('{}', { status: 500 })) })
    expect(screen.getByText('hey')).toBeInTheDocument()
    expect(screen.getByText(/Could not be transcribed/)).toBeInTheDocument()
  })

  it('after Try again, a stale reaction does not immediately show Try again again while it re-transcribes', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-27T20:10:00.000Z'))
    const failed = { id: 'c9', by: 'ana' as const, text: '', at: '2026-09-27T19:00:00.000Z', recording: { path: 'p', contentType: 'audio/mp4', durationSec: 4, status: 'failed' as const, reason: 'x' } }
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => (
      init?.method === 'POST' ? new Promise<Response>(() => {}) : Promise.resolve(new Response(JSON.stringify(snap({ comments: [failed] }))))
    ))
    render(<SnapDetail snap={snap({ comments: [failed] })} me="ben" names={NAMES} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })) })
    expect(screen.getByText('Transcribing')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    vi.useRealTimers()
  })

  it('a malformed poll response does not stop it checking back', async () => {
    vi.useFakeTimers()
    const pending = { id: 'c9', by: 'ana' as const, text: '', at: '2026-09-27T20:00:00.000Z', recording: { path: 'p', contentType: 'audio/mp4', durationSec: 4, status: 'transcribing' as const } }
    const landed = { ...pending, text: 'hi', recording: { path: 'p', contentType: 'audio/mp4', durationSec: 4 } }
    let call = 0
    fetchMock.mockImplementation(async () => {
      call += 1
      if (call === 1) return new Response('not json', { status: 200 })
      return new Response(JSON.stringify(snap({ comments: [landed] })))
    })
    render(<SnapDetail snap={snap({ comments: [pending] })} me="ben" names={NAMES} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
    expect(screen.getByText('Transcribing')).toBeInTheDocument()
    await act(async () => { await vi.advanceTimersByTimeAsync(4000) })
    expect(screen.getByText('hi')).toBeInTheDocument()
    vi.useRealTimers()
  })
})

describe('SnapDetail with options', () => {
  const voice = (o: Partial<SnapView> = {}): SnapView => ({
    id: 'v1', by: 'ana', caption: '', kind: 'voice', takenAt: 'x', width: 0, height: 0, paths: { original: '', display: '', thumb: '' },
    voice: { path: 'p', contentType: 'audio/mp4', durationSec: 9, text: 'hello there' }, audioUrl: 'https://img/a',
    witnessedAt: '2026-09-30T10:00:00.000Z', witnessedBy: { cy: '2026-09-30T10:00:00.000Z' }, hiddenAt: null,
    createdAt: '2026-09-30T09:00:00.000Z', thumbUrl: null, displayUrl: null, ...o,
  })
  const THREE = { ana: 'Ana', ben: 'Ben', cy: 'Cy' }
  it('plays a voice snap with its words, and lists everyone who has seen it', () => {
    render(<SnapDetail me="ana" names={THREE} snap={voice()} />)
    expect(document.querySelector('audio')).toHaveAttribute('src', 'https://img/a')
    expect(screen.getByText('hello there')).toBeInTheDocument()
    expect(screen.getByText(/Seen by Cy/)).toBeInTheDocument()
  })
  it('the voice player knows who is looking: its author is offered the words again, anyone else is not', () => {
    const { unmount } = render(<SnapDetail me="ana" names={THREE} snap={voice()} />)
    expect(screen.getByRole('button', { name: 'Transcribe again' })).toBeInTheDocument()
    unmount()
    render(<SnapDetail me="cy" names={THREE} snap={voice()} />)
    expect(screen.queryByRole('button', { name: 'Transcribe again' })).toBeNull()
  })
  it('names each witness in the order they saw it, and never the people who only read the first seen', () => {
    render(<SnapDetail me="ana" names={THREE} snap={snap({ by: 'ana', witnessedAt: '2026-09-30T10:00:00.000Z', witnessedBy: { cy: '2026-09-30T11:00:00.000Z', ben: '2026-09-30T10:00:00.000Z' } })} />)
    expect(screen.getByText('Seen by Ben and Cy')).toBeInTheDocument()
    expect(screen.queryByText(/Witnessed by/)).toBeNull()
  })
  it('a person who did not share it is shown no seen at all', () => {
    render(<SnapDetail me="ben" names={THREE} snap={snap({ by: 'ana', witnessedAt: '2026-09-30T10:00:00.000Z', witnessedBy: { cy: '2026-09-30T10:00:00.000Z' } })} />)
    expect(screen.queryByText(/Seen by|Witnessed by/)).toBeNull()
  })
  it('says "just us" and names its tags', () => {
    render(<SnapDetail me="ana" names={NAMES} tagLabels={{ 't-first': 'First', 't-second': 'Second' }} snap={snap({ by: 'ana', justUs: true, tags: ['t-first', 't-second'] })} />)
    expect(screen.getByText('Just us')).toBeInTheDocument()
    expect(screen.getByText('First, Second')).toBeInTheDocument()
  })
})

describe('reactions on each message (commentReactions)', () => {
  const base = clientConfig()
  const talk = snap({ comments: [{ id: 'c1', by: 'ben', text: 'look at this', at: '2026-09-27T19:01:00.000Z', hearts: { ana: '2026-09-27T19:02:00.000Z' }, reactions: [{ by: 'ben', emoji: '🙏', at: '2026-09-27T19:03:00.000Z' }] }] })
  let calls: { url: string; body: unknown }[]
  beforeEach(() => {
    calls = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      // The server's answer: the message as the tap left it.
      return new Response(JSON.stringify({ ...talk, comments: [{ ...talk.comments![0], reactions: [...talk.comments![0].reactions!, { by: 'ana', emoji: '🙏', at: 'x' }] }] }))
    }))
  })
  afterEach(() => { configure(base); vi.unstubAllGlobals() })

  it('draws no row where the option is off', () => {
    render(<SnapDetail snap={talk} me="ana" names={NAMES} />)
    expect(screen.queryByRole('group', { name: "Reactions on Ben's message" })).toBeNull()
  })

  it('draws an old heart as a ❤️ beside the emoji, and sends any emoji on one message', async () => {
    configure({ ...base, features: { commentReactions: true } })
    render(<SnapDetail snap={talk} me="ana" names={NAMES} />)
    const row = screen.getByRole('group', { name: "Reactions on Ben's message" })
    expect(within(row).getByRole('button', { name: '❤️ from you' })).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: '🙏 from Ben' })).toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^🙏/ })) })
    expect(row.textContent).toContain('🙏2')
    expect(calls.at(-1)).toEqual({ url: '/api/us/snaps/s1', body: { kind: 'comment-reaction', comment: 'c1', emoji: '🙏', value: true } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'React to this message' })) })
    expect(screen.getByRole('button', { name: 'Add any emoji' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add 🔥' })).toBeInTheDocument()
  })

  it('takes an old heart back through the heart it is', async () => {
    configure({ ...base, features: { commentReactions: true } })
    render(<SnapDetail snap={talk} me="ana" names={NAMES} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^❤️/ })) })
    expect(calls.at(-1)?.body).toEqual({ kind: 'comment-heart', commentId: 'c1', value: false })
  })

  it('puts a refused tap back as it was, and says so', async () => {
    configure({ ...base, features: { commentReactions: true } })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"no"}', { status: 400 })))
    render(<SnapDetail snap={talk} me="ana" names={NAMES} />)
    const row = screen.getByRole('group', { name: "Reactions on Ben's message" })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^🙏/ })) })
    expect(within(row).getByRole('button', { name: '🙏 from Ben' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText('Not saved. Try again.')).toBeInTheDocument()
  })
})
