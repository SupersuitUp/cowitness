import { StrictMode } from 'react'
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'
import { WitnessSession, AUTO_ADVANCE_SEC } from './witness-session.js'
import { clientConfig, configure } from './config.js'
import type { SnapView } from '../types.js'
import { memoryVault, type VaultStore } from './recording-vault.js'

// A moment of several pictures and clips in the Witness walk: each one is shown before it can be marked seen.
// The walk drew only the first picture, so a moment was marked seen with the others never shown or mentioned.

let vault: VaultStore
vi.mock('./recording-vault.js', async (orig) => {
  const real = await orig<typeof import('./recording-vault.js')>()
  return { ...real, indexedDbVault: () => vault }
})

const NAMES = { ana: 'Ana', ben: 'Ben' }
const snap = (id: string, o: Partial<SnapView> = {}): SnapView => ({
  id, by: 'ben', caption: `caption ${id}`, kind: 'photo', takenAt: '2026-09-27T14:03:00', width: 3, height: 4,
  paths: { original: 'o', display: 'd', thumb: 't' }, witnessedAt: null, hiddenAt: null,
  createdAt: '2026-09-27T19:00:00.000Z', thumbUrl: `https://img/t${id}`, displayUrl: `https://img/d${id}`, ...o,
})
const photo = (n: number) => ({ kind: 'photo' as const, thumbUrl: `https://img/t${n}`, displayUrl: `https://img/d${n}` })
const clip = (n: number) => ({ kind: 'video' as const, thumbUrl: `https://img/p${n}`, displayUrl: `https://img/p${n}`, posterUrl: `https://img/p${n}`, videoUrl: `https://v/${n}` })
const several = (o: Partial<SnapView> = {}) => snap('s', { more: [photo(2), photo(3), clip(4)], ...o })

const base = clientConfig()
let fetchMock: ReturnType<typeof vi.fn>
let play: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  vault = memoryVault()
  fetchMock = vi.fn(async () => new Response('{}'))
  vi.stubGlobal('fetch', fetchMock)
  play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve())
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(window.history, 'back').mockImplementation(() => {})
})
afterEach(() => { configure(base); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })

const walk = (queue: SnapView[], onClose = () => {}) => render(<WitnessSession queue={queue} me="ana" names={NAMES} onClose={onClose} />)
const witnessed = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH' && JSON.parse(init.body).kind === 'witness').map(([url]) => String(url).split('/').pop())
const press = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })) }) }
// A sideways swipe, as the browser reports it: the strip scrolled to a slide.
const swipeTo = (i: number) => {
  const strip = screen.getByTestId('carousel-strip')
  Object.defineProperty(strip, 'clientWidth', { value: 390, configurable: true })
  fireEvent.touchStart(strip, { touches: [{ clientX: 300, clientY: 300 }] })
  strip.scrollLeft = i * 390
  fireEvent.scroll(strip)
  fireEvent.touchEnd(strip, { changedTouches: [{ clientX: 100, clientY: 300 }] })
}
const swipeUp = async () => {
  const strip = screen.getByTestId('carousel-strip')
  await act(async () => {
    fireEvent.touchStart(strip, { touches: [{ clientX: 200, clientY: 500 }] })
    fireEvent.touchEnd(strip, { changedTouches: [{ clientX: 200, clientY: 300 }] })
  })
}

describe('WitnessSession, a moment of several pictures', () => {
  it('holds every picture and clip, and says which one is on screen', () => {
    walk([several(), snap('b')])
    expect(screen.getAllByRole('img').map((i) => i.getAttribute('src'))).toEqual(['https://img/ds', 'https://img/d2', 'https://img/d3', 'https://img/p4'])
    expect(screen.getByText('1 / 4')).toBeInTheDocument()
    expect(screen.getByText('1 of 2')).toBeInTheDocument()
  })

  it('the button shows each one in turn, and only then marks the moment seen', async () => {
    walk([several(), snap('b')])
    for (const n of [2, 3, 4]) {
      expect(screen.queryByRole('button', { name: 'Next' })).toBeNull()
      await press('Next picture')
      expect(screen.getByText(`${n} / 4`)).toBeInTheDocument()
    }
    expect(witnessed()).toEqual([])
    await press('Next')
    expect(witnessed()).toEqual(['s'])
    expect(screen.getByText('caption b')).toBeInTheDocument()
  })

  it('on the last moment it ends on Done, and the box names the button that is there', async () => {
    walk([snap('s', { more: [photo(2)] })])
    expect(screen.getByLabelText('Say something back')).toHaveAttribute('placeholder', 'Say something back, or just tap Next picture')
    await press('Next picture')
    expect(screen.getByLabelText('Say something back')).toHaveAttribute('placeholder', 'Say something back, or just tap Done')
    await press('Done')
    expect(witnessed()).toEqual(['s'])
  })

  it('a sideways swipe shows the next picture and never marks the moment seen', () => {
    walk([several(), snap('b')])
    swipeTo(1)
    expect(screen.getByText('2 / 4')).toBeInTheDocument()
    expect(witnessed()).toEqual([])
    swipeTo(0)
    expect(screen.getByText('1 / 4')).toBeInTheDocument()
  })

  it('swiped through by hand, the button is Next at once, also back on the first picture', () => {
    walk([several(), snap('b')])
    for (const i of [1, 2, 3, 0]) swipeTo(i)
    expect(screen.getByText('1 / 4')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument()
  })

  it('a jump to the last dot skips nothing: the button goes back for the ones not shown', async () => {
    walk([several(), snap('b')])
    await press('Show picture 4 of 4')
    await press('Next picture')
    expect(screen.getByText('2 / 4')).toBeInTheDocument()
    await press('Next picture')
    expect(screen.getByText('3 / 4')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument()
  })

  it('a swipe up does what the button says: the next picture first, the next moment after the last', async () => {
    walk([snap('s', { more: [photo(2)] }), snap('b')])
    await swipeUp()
    expect(screen.getByText('2 / 2')).toBeInTheDocument()
    expect(witnessed()).toEqual([])
    await swipeUp()
    expect(witnessed()).toEqual(['s'])
  })

  it('a slanted sideways swipe is not a swipe up', async () => {
    walk([snap('s', { more: [photo(2)] }), snap('b')])
    await press('Next picture')
    const strip = screen.getByTestId('carousel-strip')
    await act(async () => {
      fireEvent.touchStart(strip, { touches: [{ clientX: 60, clientY: 400 }] })
      fireEvent.touchEnd(strip, { changedTouches: [{ clientX: 300, clientY: 320 }] })
    })
    expect(witnessed()).toEqual([])
  })

  it('a clip plays when it is reached, not before, and stops being drawn as a player when left', async () => {
    const { container } = walk([several(), snap('b')])
    expect(container.querySelector('video')).toBeNull()
    for (const i of [1, 2, 3]) swipeTo(i)
    expect(container.querySelector('video')).toHaveAttribute('src', 'https://v/4')
    expect(play).toHaveBeenCalledTimes(1)
    swipeTo(2)
    expect(container.querySelector('video')).toBeNull()
  })

  it('a clip is fitted whole inside its slide, so its controls are on screen', () => {
    const { container } = walk([snap('s', { more: [clip(2)] })])
    swipeTo(1)
    // A box with a height of its own: without one the clip's own max height means nothing and it is cut off.
    expect(container.querySelector('video')!.parentElement!.className.split(' ')).toEqual(expect.arrayContaining(['h-full', 'w-full']))
  })

  it('a play cut off by a remount is not a phone refusing sound: no "Tap to play" over a running clip', async () => {
    let stop = () => {}
    play.mockImplementationOnce(() => new Promise<void>((_, no) => { stop = () => no(new Error('interrupted')) }))
    render(<StrictMode><WitnessSession queue={[snap('v', { kind: 'video', videoUrl: 'https://v/1' })]} me="ana" names={NAMES} onClose={() => {}} /></StrictMode>)
    await act(async () => { stop() })
    expect(play).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('button', { name: 'Tap to play' })).toBeNull()
  })

  it('what was typed stays while the pictures go by, and goes with the one save', async () => {
    walk([snap('s', { more: [photo(2)] }), snap('b')])
    fireEvent.change(screen.getByLabelText('Say something back'), { target: { value: 'what a day' } })
    await press('Next picture')
    expect(screen.getByLabelText('Say something back')).toHaveValue('what a day')
    await press('Next')
    expect(fetchMock.mock.calls.filter(([, i]) => i?.method === 'PATCH').map(([, i]) => JSON.parse(i.body))).toEqual([{ kind: 'witness', text: 'what a day' }])
  })

  it('each moment starts at its own first picture', async () => {
    walk([snap('s', { more: [photo(2)] }), snap('b', { more: [photo(3)] })])
    await press('Next picture')
    await press('Next')
    expect(screen.getByText('1 / 2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next picture' })).toBeInTheDocument()
  })

  it('left with only an emoji before every picture was shown, it stays waiting; after, it counts as seen', async () => {
    fetchMock.mockImplementation(async () => Response.json({ reactions: [{ by: 'ana', emoji: '❤️', at: 'x' }] }))
    const first = walk([snap('s', { more: [photo(2)] })])
    await press('Add ❤️')
    await press('End session')
    expect(witnessed()).toEqual([])
    first.unmount()
    walk([snap('s', { more: [photo(2)] })])
    await press('Add ❤️')
    await press('Next picture')
    await press('End session')
    expect(witnessed()).toEqual(['s'])
  })

  it('left with words typed, the words are never lost', async () => {
    walk([snap('s', { more: [photo(2)] })])
    fireEvent.change(screen.getByLabelText('Say something back'), { target: { value: 'so good' } })
    await press('End session')
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toEqual({ kind: 'witness', text: 'so good' })
  })

  it('Auto next shows every picture for its time, a clip to its end, then moves on', async () => {
    configure({ ...base, features: { autoAdvance: true } })
    vi.useFakeTimers()
    const { container } = walk([snap('s', { more: [clip(2), photo(3)] }), snap('b')])
    await press('Auto next')
    await act(async () => { vi.advanceTimersByTime(AUTO_ADVANCE_SEC * 1000) })
    expect(screen.getByText('2 / 3')).toBeInTheDocument()
    await act(async () => { vi.advanceTimersByTime((AUTO_ADVANCE_SEC + 5) * 1000) })
    expect(screen.getByText('2 / 3')).toBeInTheDocument()
    await act(async () => { fireEvent.ended(container.querySelector('video')!) })
    expect(screen.getByText('3 / 3')).toBeInTheDocument()
    expect(witnessed()).toEqual([])
    await act(async () => { vi.advanceTimersByTime(AUTO_ADVANCE_SEC * 1000) })
    expect(witnessed()).toEqual(['s'])
    expect(screen.getByText('caption b')).toBeInTheDocument()
  })

  it('the list at the end says how many pictures a moment holds, and nothing on a single one', async () => {
    configure({ ...base, features: { reviewAtEnd: true } })
    walk([snap('s', { more: [photo(2)] }), snap('b')])
    await press('Next picture')
    await press('Next')
    await press('Done')
    expect(within(screen.getByRole('link', { name: 'React or comment: caption s, 2 pictures' })).getByText('2')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'React or comment: caption b' })).not.toHaveTextContent(/\d/)
  })
})

describe('WitnessSession, a moment of one picture', () => {
  it('one clip is fitted whole inside the stage too, never cut off at the top and bottom', () => {
    const { container } = walk([snap('v', { kind: 'video', videoUrl: 'https://v/1' })])
    expect(container.querySelector('video')!.parentElement!.className.split(' ')).toEqual(expect.arrayContaining(['h-full', 'w-full']))
  })

  it('is drawn exactly as before: one picture, no strip, no count, and Next', () => {
    walk([snap('a'), snap('b')])
    expect(screen.getByTestId('witness-stage').innerHTML).toBe('<img alt="Moment from Ben" class="max-h-full max-w-full object-contain" src="https://img/da">')
    expect(screen.getByTestId('witness-stage').className).toBe('flex min-h-0 flex-1 items-center justify-center')
    expect(screen.queryByText(/ \/ /)).toBeNull()
    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument()
  })
})
