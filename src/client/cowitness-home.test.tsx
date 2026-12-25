import { describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, act, cleanup, within } from '@testing-library/react'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('./add-snap.js', () => ({ AddSnap: ({ shares }: { shares?: boolean }) => <button type="button" data-shares={String(shares)}>Add a snap</button> }))
const { heldVoice } = vi.hoisted(() => ({ heldVoice: vi.fn(async () => 0) }))
vi.mock('./voice-snap.js', async (orig) => ({ ...(await orig<typeof import('./voice-snap.js')>()), sendHeldVoiceSnaps: heldVoice }))
let vault: VaultStore | null = null
vi.mock('./recording-vault.js', async (orig) => {
  const real = await orig<typeof import('./recording-vault.js')>()
  return { ...real, indexedDbVault: () => vault }
})

import { CowitnessHome } from './cowitness-home.js'
import type { SnapView } from '../types.js'
import { memoryVault, type VaultStore } from './recording-vault.js'
import { clientConfig, configure } from './config.js'
import type { CowitnessFeatures } from '../features.js'
import type { SnapRow } from '../format.js'
import { said } from '../../test/support/said.js'
import { faceTones } from '@supersuit/components/face'
import { faceOf, tonesOf } from './people.js'
import { COUPLE_ZONE, NOW as LATE_NOW, lateEveningTimes } from '../../test/support/late-evening-couple.js'

const NAMES = { ana: 'Ana', ben: 'Ben' }
const q = (id: string): SnapView => ({
  id, by: 'ben', caption: '', kind: 'photo', takenAt: 'x', width: 1, height: 1,
  paths: { original: 'o', display: 'd', thumb: 't' }, witnessedAt: null, hiddenAt: null, createdAt: '2026-09-27T19:00:00.000Z',
  thumbUrl: 'https://img/t', displayUrl: 'https://img/d',
})

const row = (id: string, by: string, o: Partial<SnapRow> = {}): SnapRow => ({
  id, by, caption: '', kind: 'photo', thumbUrl: 'https://img/t', durationSec: null, createdAt: '2026-09-27T19:00:00.000Z', witnessedAt: null, hidden: false, ...o,
})

describe('CowitnessHome', () => {
  it('leads with Witness and how many are waiting, which opens the session', () => {
    const getUserMedia = vi.fn(() => new Promise<MediaStream>(() => {}))
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
    render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[q('a'), q('b'), q('c')]} me="ana" names={NAMES} />)
    fireEvent.click(screen.getByRole('button', { name: 'Witness (3)' }))
    expect(screen.getByRole('dialog', { name: 'Witness' })).toBeInTheDocument()
    expect(getUserMedia).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Add voice' }))
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  })
  // Said once (0.10.0): the empty list under the buttons already says there is nothing, in its own words, so the line
  // is drawn only where no empty list says it.
  it('with nothing waiting it says so once, and still offers to add a snap', () => {
    const { unmount } = render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[]} me="ana" names={NAMES} />)
    expect(screen.queryByRole('button', { name: /Witness/ })).toBeNull()
    expect(screen.getByText('Nothing shared yet. Share a moment from your day.')).toBeInTheDocument()
    expect(screen.queryByText('Nothing waiting for you.')).toBeNull()
    expect(screen.getByRole('button', { name: 'Add a snap' })).toBeInTheDocument()
    unmount()
    render(<CowitnessHome rows={[row('mine', 'ana')]} streak={[]} witnessed={0} queue={[]} me="ana" names={NAMES} />)
    expect(screen.getByText('Nothing waiting for you.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add a snap' })).toBeInTheDocument()
  })
  it('offers the witnessed shelf, with how many it holds, only when there is something on it', () => {
    const { unmount } = render(<CowitnessHome rows={[]} streak={[]} witnessed={4} queue={[]} me="ana" names={NAMES} />)
    const shelf = screen.getByRole('link', { name: 'Witnessed, 4 moments you have seen' })
    expect(shelf).toHaveAttribute('href', '/cowitness/witnessed')
    // What is kept there is not waiting: no count badge, and the word is never read out.
    expect(shelf.querySelector('.ss-row-count')).toBeNull()
    expect(shelf.getAttribute('aria-label')).not.toMatch(/waiting/)
    expect(screen.getByText('All caught up.')).toBeInTheDocument()
    unmount()
    render(<CowitnessHome rows={[]} streak={[]} witnessed={1} queue={[]} me="ana" names={NAMES} />)
    expect(screen.getByRole('link', { name: 'Witnessed, 1 moment you have seen' })).toBeInTheDocument()
    cleanup()
    render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[]} me="ana" names={NAMES} />)
    expect(screen.queryByRole('link', { name: /Witnessed/ })).toBeNull()
  })
  it('ending the session lets go of the microphone', async () => {
    const stopTrack = vi.fn()
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] }) as unknown as MediaStream)
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
    vi.spyOn(window.history, 'back').mockImplementation(() => {})
    vi.useFakeTimers()
    try {
      render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[q('a')]} me="ana" names={NAMES} />)
      fireEvent.click(screen.getByRole('button', { name: 'Witness (1)' }))
      fireEvent.click(screen.getByRole('button', { name: 'Add voice' }))
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'End session' })) })
      await act(async () => { await vi.advanceTimersByTimeAsync(300) })
      expect(stopTrack).toHaveBeenCalled()
      expect(screen.queryByRole('dialog')).toBeNull()
    } finally {
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })
  it('leaving the page mid-session lets go of the microphone too', async () => {
    const stopTrack = vi.fn()
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] }) as unknown as MediaStream)
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
    const { unmount } = render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[q('a')]} me="ana" names={NAMES} />)
    fireEvent.click(screen.getByRole('button', { name: 'Witness (1)' }))
      fireEvent.click(screen.getByRole('button', { name: 'Add voice' }))
    unmount()
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(stopTrack).toHaveBeenCalled()
  })
  it('a reaction an earlier visit could not send goes as soon as the page opens, without waiting for a session', async () => {
    vault = memoryVault()
    await vault.put({ id: 'r-held', noteId: 'snap-member:ana:a', mimeType: 'audio/webm', createdAt: new Date().toISOString(), durationSec: 4, stopped: true, chunks: [new Blob(['opus'])] })
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => new Response(JSON.stringify(String(url).endsWith('/upload-url') ? { uploaded: true } : { comments: [] })))
    vi.stubGlobal('fetch', fetchMock)
    try {
      render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[]} me="ana" names={NAMES} />)
      await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve() })
      expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(['/api/us/snaps/a/reactions/upload-url', '/api/us/snaps/a/reactions'])
      expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string).commentId).toBe('r-held')
      expect(await vault.all()).toEqual([])
    } finally {
      vault = null
      vi.unstubAllGlobals()
    }
  })
})

// People first (0.10.0): what somebody just shared lies at the top as photo prints with their face on it, with one
// button. The button's name is still "Witness (N)".
describe('CowitnessHome, the card of what is waiting', () => {
  const THREE = { ana: 'Ana', ben: 'Ben', cy: 'Cy' }
  const card = () => document.querySelector('.ss-card')
  const from = (id: string, by: string, o: Partial<SnapView> = {}): SnapView => ({ ...q(id), by, thumbUrl: `https://img/${id}`, ...o })

  it('with nothing waiting there is no card, no prints and no Witness button: the ways to share lead', () => {
    render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[]} me="ana" names={THREE} />)
    expect(card()).toBeNull()
    expect(document.querySelector('.ss-prints')).toBeNull()
    expect(screen.queryByRole('button', { name: /Witness/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Add a snap' }).parentElement!.className).not.toMatch(/(^| )mt-/)
  })

  it('with one waiting: one print, "1 new moment", who it is from, and Witness (1)', () => {
    render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[from('a', 'ben')]} me="ana" names={THREE} />)
    expect(within(card() as HTMLElement).getByRole('heading', { level: 2, name: '1 new moment' })).toBeInTheDocument()
    expect(within(card() as HTMLElement).getByText('From Ben')).toBeInTheDocument()
    expect([...document.querySelectorAll('.ss-print img')].map((i) => i.getAttribute('src'))).toEqual(['https://img/a'])
    const button = screen.getByRole('button', { name: 'Witness (1)' })
    expect(button).toHaveTextContent('Witness')
    expect(button).toHaveAttribute('data-look', 'accent')
    // One main button on a screen: nothing else on the home is filled.
    expect(document.querySelectorAll('.ss-btn[data-look="accent"], .ss-btn[data-look="main"]')).toHaveLength(1)
  })

  it('with three waiting: three prints, the first on top with its sharer\'s face, and everyone named once', () => {
    render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[from('a', 'cy'), from('b', 'ben'), from('c', 'cy')]} me="ana" names={THREE} />)
    expect(within(card() as HTMLElement).getByRole('heading', { name: '3 new moments' })).toBeInTheDocument()
    expect(within(card() as HTMLElement).getByText('From Cy and Ben')).toBeInTheDocument()
    expect([...document.querySelectorAll('.ss-print img')].map((i) => i.getAttribute('src'))).toEqual(['https://img/a', 'https://img/b', 'https://img/c'])
    const faces = document.querySelectorAll('.ss-print .ss-face')
    expect(faces).toHaveLength(1)
    expect(faces[0]).toHaveAttribute('data-tone', String(faceTones(Object.keys(THREE)).cy))
    expect(screen.getByRole('button', { name: 'Witness (3)' })).toBeInTheDocument()
    // The prints are a picture of what the card already says in words.
    expect(document.querySelector('.ss-prints')).toHaveAttribute('aria-hidden', 'true')
  })

  it('with more than three waiting: still three prints, and the count is all of them', () => {
    render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={['a', 'b', 'c', 'd', 'e'].map((id) => from(id, 'ben'))} me="ana" names={THREE} />)
    expect(document.querySelectorAll('.ss-print')).toHaveLength(3)
    expect(screen.getByRole('heading', { name: '5 new moments' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Witness (5)' })).toBeInTheDocument()
  })

  it('a waiting voice note or a video with no poster is a slip with words, never an empty frame', () => {
    render(<CowitnessHome rows={[]} streak={[]} witnessed={0} me="ana" names={THREE} queue={[
      from('v', 'ben', { kind: 'voice', thumbUrl: null }), from('w', 'ben', { kind: 'video', thumbUrl: null, caption: '' }), from('x', 'ben', { kind: 'video', thumbUrl: null, caption: 'the recital' }),
    ]} />)
    expect([...document.querySelectorAll('.ss-print-words')].map((w) => w.textContent)).toEqual(['A voice note', 'A video', 'the recital'])
    expect(document.querySelector('.ss-print img')).toBeNull()
  })

  it('a tap anywhere on the card opens the session, once', () => {
    render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[from('a', 'ben')]} me="ana" names={THREE} />)
    fireEvent.click(screen.getByRole('heading', { name: '1 new moment' }))
    expect(screen.getAllByRole('dialog', { name: 'Witness' })).toHaveLength(1)
  })

  it('a person keeps one colour on the card, in the streak and in the list', () => {
    const tones = faceTones(Object.keys(THREE))
    render(<CowitnessHome rows={[row('r1', 'ben')]} streak={[]} witnessed={0} queue={[from('a', 'ben')]} me="ana" names={THREE} />)
    const bens = [...document.querySelectorAll('.ss-face')].filter((f) => f.textContent === 'B')
    expect(bens.length).toBeGreaterThanOrEqual(3)
    expect(new Set(bens.map((f) => f.getAttribute('data-tone')))).toEqual(new Set([String(tones.ben)]))
  })
})

// A colour is given in the order of `names`, which an app hands in the order people joined.
describe('faces keep their colour', () => {
  it('someone who joins takes a free colour and nobody already there changes theirs', () => {
    const before = tonesOf({ ana: 'Ana', ben: 'Ben', cy: 'Cy' })
    const after = tonesOf({ ana: 'Ana', ben: 'Ben', cy: 'Cy', aaron: 'Aaron', zed: 'Zed' })
    expect({ ana: after.ana, ben: after.ben, cy: after.cy }).toEqual(before)
    expect(new Set(Object.values(after)).size).toBe(5)
  })
  it('no two of up to eight people share a colour', () => {
    const eight = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`m${i}`, `Member ${i}`]))
    expect(new Set(Object.values(tonesOf(eight))).size).toBe(8)
  })
  it('a person the screen was given no name for still has a face, in a colour of their own', () => {
    expect(faceOf({ ana: 'Ana' }, 'gone')).toEqual({ id: 'gone', name: 'gone' })
  })
})

// Two columns from 1024 px, by the stylesheet alone: the document keeps the phone's order, so a page never jumps when it
// comes alive and a keyboard meets things in the order they are read.
describe('CowitnessHome on a desktop', () => {
  const draw = (o: Partial<Parameters<typeof CowitnessHome>[0]> = {}) => render(<CowitnessHome rows={[row('r1', 'ben')]} streak={[]} witnessed={2} queue={[q('a')]} me="ana" names={NAMES} aside={<p>Reminders here</p>} underShare={<a href="/many">Several photos</a>} {...o} />)
  const cell = (el: Element, grid: Element) => { let n = el; while (n.parentElement !== grid) n = n.parentElement!; return n }
  it('what waits and the pictures are the wide column; the ways to share, the shelf and the app\'s own are the narrow one', () => {
    const { container } = draw()
    const grid = container.firstElementChild!
    expect(grid.className).toContain('lg:grid-cols-[minmax(0,1fr)_22rem]')
    for (const el of [document.querySelector('.ss-card')!, document.querySelector('ol')!]) expect(cell(el, grid).className).toContain('lg:col-start-1')
    for (const el of [screen.getByRole('button', { name: 'Add a snap' }), screen.getByRole('link', { name: /^Witnessed/ }), screen.getByText('Reminders here'), screen.getByRole('link', { name: 'Several photos' })]) expect(cell(el, grid).className).toContain('lg:col-start-2')
  })
  it('the document keeps the phone\'s order: what waits, the ways to share, the pictures, the shelf, the app\'s own', () => {
    const { container } = draw()
    const at = [document.querySelector('.ss-card')!, screen.getByRole('button', { name: 'Add a snap' }), screen.getByRole('link', { name: 'Several photos' }), document.querySelector('ol')!, screen.getByRole('link', { name: /^Witnessed/ }), screen.getByText('Reminders here')]
    for (let i = 1; i < at.length; i++) expect(at[i - 1].compareDocumentPosition(at[i]) & Node.DOCUMENT_POSITION_FOLLOWING, `${i}`).toBeTruthy()
    expect(container.querySelectorAll('[style*="order"]').length).toBe(0)
  })
  it('a session opened from the card is outside the columns, so it still covers the page', () => {
    const { container } = draw()
    expect(container.children.length).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Witness (1)' }))
    expect(container.children.length).toBeGreaterThan(1)
  })
  it('a page that draws its own list gets one column', () => {
    expect(draw({ list: false }).container.innerHTML).not.toContain('lg:col-start')
  })
})

// `list={false}`: a page that draws its own list takes the card and the ways to share, and nothing under them.
describe('CowitnessHome with list={false}', () => {
  it('draws no list and no empty line of the list\'s, and still the card, the ways to share and the shelf', () => {
    render(<CowitnessHome list={false} rows={[row('r1', 'ben')]} streak={[]} witnessed={2} queue={[q('a')]} me="ana" names={NAMES} />)
    expect(screen.queryByRole('region', { name: /Today|Yesterday|September/ })).toBeNull()
    expect(document.querySelector('ol')).toBeNull()
    expect(screen.getByRole('button', { name: 'Witness (1)' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add a snap' })).toBeInTheDocument()
    const shelf = screen.getByRole('link', { name: 'Witnessed, 2 moments you have seen' })
    // With no list above it, the shelf keeps its own distance from the buttons.
    expect(shelf.closest('ul')!.parentElement!.className).toContain('mt-4')
  })
  it('with nothing waiting it says so itself, since no empty list is there to say it', () => {
    render(<CowitnessHome list={false} rows={[]} streak={[]} witnessed={0} queue={[]} me="ana" names={NAMES} />)
    expect(screen.getByText('Nothing waiting for you.')).toBeInTheDocument()
    expect(screen.queryByText('Nothing shared yet. Share a moment from your day.')).toBeNull()
  })
  it('and says nothing about waiting to someone who only shares', () => {
    render(<CowitnessHome list={false} rows={[]} streak={[]} witnessed={0} queue={[]} me="ana" names={NAMES} can={{ share: true, witness: false }} />)
    expect(screen.queryByText('Nothing waiting for you.')).toBeNull()
  })
  it('by default the list is drawn, as before', () => {
    render(<CowitnessHome rows={[row('r1', 'ben')]} streak={[]} witnessed={0} queue={[]} me="ana" names={NAMES} />)
    expect(document.querySelectorAll('ol li')).toHaveLength(1)
  })
})

describe('CowitnessHome for someone who only witnesses', () => {
  it('has no share buttons and still walks the queue', () => {
    render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[q('a')]} me="cy" names={{ ...NAMES, cy: 'Cy' }} can={{ share: false, witness: true }} />)
    expect(screen.queryByRole('button', { name: 'Add a snap' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Witness (1)' })).toBeInTheDocument()
  })
  it('with nothing shared yet, is told where moments will show, never to add one', () => {
    render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[]} me="cy" names={{ ...NAMES, cy: 'Cy' }} can={{ share: false, witness: true }} />)
    expect(screen.getByText('Nothing shared yet. Moments people share show here.')).toBeInTheDocument()
    expect(screen.queryByText(/Share a moment from your day/)).toBeNull()
    // Said once: the list's own empty line stands in for "Nothing waiting for you."
    expect(screen.queryByText('Nothing waiting for you.')).toBeNull()
  })
  it('says nothing about waiting to someone who only shares', () => {
    render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[]} me="ana" names={NAMES} can={{ share: true, witness: false }} />)
    expect(screen.queryByText('Nothing waiting for you.')).toBeNull()
  })
})

describe('CowitnessHome with options', () => {
  const withFeatures = async (features: Partial<CowitnessFeatures>, fn: () => Promise<void> | void) => {
    const before = clientConfig()
    configure({ ...before, features })
    try { await fn() } finally { configure(before) }
  }
  it('with the home as the last day, the shelf is Earlier and an empty day says so', () => withFeatures({ home: 'today' }, () => {
    const { unmount } = render(<CowitnessHome rows={[]} streak={[]} witnessed={3} queue={[]} me="ana" names={NAMES} />)
    expect(screen.getByRole('link', { name: 'Earlier, 3 moments older than a day' })).toHaveAttribute('href', '/cowitness/witnessed')
    expect(screen.getByText('Nothing shared in the last day.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Witnessed/ })).toBeNull()
    unmount()
  }))
  it('tells the share sheet whether this person shares, from what the app says they may do', () => {
    const { unmount } = render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[]} me="ana" names={NAMES} can={{ share: true, witness: false }} />)
    expect(screen.getByRole('button', { name: 'Add a snap' })).toHaveAttribute('data-shares', 'true')
    unmount()
    render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[]} me="ana" names={NAMES} />)
    expect(screen.getByRole('button', { name: 'Add a snap' })).toHaveAttribute('data-shares', 'true')
  })
  it('the household streak is drawn only for a person who shares', () => withFeatures(
    { streak: { kind: 'household', timeZone: 'America/Los_Angeles', since: '2026-09-01', freeSkipsPerWeek: 1 } },
    async () => {
      const { unmount } = render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[]} me="ana" names={NAMES} />)
      expect(await screen.findByText(/Share something today/)).toBeInTheDocument()
      unmount()
      render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[q('a')]} me="cy" names={{ ...NAMES, cy: 'Cy' }} can={{ share: false, witness: true }} />)
      expect(await screen.findByRole('button', { name: 'Witness (1)' })).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'Streak' })).toBeNull()
      expect(screen.queryByText('Days in a row')).toBeNull()
    },
  ))
  it('sends held voice notes only when voice snaps are on, and says in one line when one was let go', async () => {
    render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[]} me="ana" names={NAMES} />)
    expect(heldVoice).not.toHaveBeenCalled()
    await withFeatures({ voiceSnaps: true }, async () => {
      heldVoice.mockImplementationOnce(async (_v: unknown, _send: unknown, onDropped?: (d: { id: string; caption: string; status: number }) => void) => {
        onDropped?.({ id: 'n1', caption: '', status: 403 })
        return 0
      })
      render(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[]} me="ana" names={NAMES} />)
      expect(await screen.findByRole('status')).toHaveTextContent('A voice note could not be sent and was let go.')
      expect(heldVoice).toHaveBeenCalledTimes(1)
    })
  })
})

// The zone the streak is counted in is the app's to say, so the home has to hand it to the strip.
// Threading it is one prop and losing it is silent: the pills still draw, in the phone's day.
describe('CowitnessHome, the zone the streak is counted in', () => {
  const streakRows = (): SnapRow[] => lateEveningTimes().map(({ by, createdAt }) => ({
    id: createdAt + by, by, caption: '', kind: 'photo', thumbUrl: null, durationSec: null,
    createdAt, witnessedAt: null, hidden: false,
  }))
  const pills = () => within(screen.getByRole('region', { name: 'Streaks' })).getAllByRole('listitem').map(said)
  const atLateEvening = (fn: () => void) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(LATE_NOW)
    try { fn() } finally { vi.useRealTimers() }
  }

  it('hands it to the strip, which then counts the fifteen days they actually shared', () => atLateEvening(() => {
    const { unmount } = render(
      <CowitnessHome rows={[]} streak={streakRows()} witnessed={0} queue={[]} me="ana" names={NAMES} timeZone={COUPLE_ZONE} />)
    expect(pills()).toEqual(['🔥15You', '🔥15Ben', '🔥15Together'])
    unmount()
    // No zone: the phone's own day, which is what every app that passes none still gets.
    render(<CowitnessHome rows={[]} streak={streakRows()} witnessed={0} queue={[]} me="ana" names={NAMES} />)
    expect(pills()).toEqual(['🔥15You', '🔥14Ben', '🔥13Together'])
  }))
})
