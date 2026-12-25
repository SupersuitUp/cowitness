import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { WitnessSession, AUTO_ADVANCE_SEC } from './witness-session.js'
import { clientConfig, configure } from './config.js'
import type { SnapView } from '../types.js'
import { memoryVault, type VaultStore } from './recording-vault.js'

// SupersuitUp/cowitness#9 (from first-years-template#27): an Auto switch that moves the session on by
// itself, and a way to react or comment on what was just witnessed once the session is over.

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

const base = clientConfig()
const withOptions = (features: Parameters<typeof configure>[0]['features']) => configure({ ...base, features })

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  vault = memoryVault()
  fetchMock = vi.fn(async () => new Response('{}'))
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve())
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(window.history, 'back').mockImplementation(() => {})
  // The shared setup stubs localStorage to remember nothing; this file needs a phone that remembers.
  const kept = new Map<string, string>()
  const ls = window.localStorage as unknown as Record<'getItem' | 'setItem', ReturnType<typeof vi.fn>>
  ls.getItem.mockImplementation((k: string) => kept.get(k) ?? null)
  ls.setItem.mockImplementation((k: string, v: string) => { kept.set(k, v) })
})
afterEach(() => { configure(base); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })

const witnessed = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH' && JSON.parse(init.body).kind === 'witness').length

describe('WitnessSession with autoAdvance', () => {
  it('is off unless the app turns it on: no Auto switch, and nothing moves by itself', async () => {
    render(<WitnessSession queue={[snap('a'), snap('b')]} me="ana" names={NAMES} onClose={() => {}} />)
    expect(screen.queryByRole('button', { name: /Auto next/ })).toBeNull()
    vi.useFakeTimers()
    await act(async () => { vi.advanceTimersByTime((AUTO_ADVANCE_SEC + 5) * 1000) })
    expect(screen.getByText('caption a')).toBeInTheDocument()
  })

  it('the app turns it on: the switch is there and starts off, so nothing moves until the person says so', async () => {
    withOptions({ autoAdvance: true })
    render(<WitnessSession queue={[snap('a'), snap('b')]} me="ana" names={NAMES} onClose={() => {}} />)
    expect(screen.getByRole('button', { name: 'Auto next' })).toHaveAttribute('aria-pressed', 'false')
    vi.useFakeTimers()
    await act(async () => { vi.advanceTimersByTime((AUTO_ADVANCE_SEC + 5) * 1000) })
    expect(screen.getByText('caption a')).toBeInTheDocument()
  })

  it('switched on, a photo moves to the next after the countdown, saved as Next saves it', async () => {
    withOptions({ autoAdvance: true })
    vi.useFakeTimers()
    render(<WitnessSession queue={[snap('a'), snap('b')]} me="ana" names={NAMES} onClose={() => {}} />)
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Auto next' })) })
    expect(screen.getByRole('button', { name: 'Auto next' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(new RegExp(`next in ${AUTO_ADVANCE_SEC}s`))).toBeInTheDocument()
    await act(async () => { vi.advanceTimersByTime((AUTO_ADVANCE_SEC - 1) * 1000) })
    expect(screen.getByText('caption a')).toBeInTheDocument()
    await act(async () => { vi.advanceTimersByTime(1000) })
    await act(async () => { await Promise.resolve() })
    expect(screen.getByText('caption b')).toBeInTheDocument()
    expect(witnessed()).toBe(1)
  })

  it('the choice is kept on the phone, so the next session starts the way the person left it', () => {
    withOptions({ autoAdvance: true })
    const first = render(<WitnessSession queue={[snap('a')]} me="ana" names={NAMES} onClose={() => {}} />)
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Auto next' })) })
    first.unmount()
    render(<WitnessSession queue={[snap('b')]} me="ana" names={NAMES} onClose={() => {}} />)
    expect(screen.getByRole('button', { name: 'Auto next' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('never moves on while the person is typing a reply', async () => {
    withOptions({ autoAdvance: true })
    vi.useFakeTimers()
    render(<WitnessSession queue={[snap('a'), snap('b')]} me="ana" names={NAMES} onClose={() => {}} />)
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Auto next' })) })
    act(() => { fireEvent.change(screen.getByLabelText('Say something back'), { target: { value: 'so sweet' } }) })
    await act(async () => { vi.advanceTimersByTime((AUTO_ADVANCE_SEC + 5) * 1000) })
    expect(screen.getByText('caption a')).toBeInTheDocument()
    expect(screen.queryByText(/next in/i)).toBeNull()
  })

  it('a video moves on when it ends, not on the photo countdown', async () => {
    withOptions({ autoAdvance: true })
    vi.useFakeTimers()
    const { container } = render(<WitnessSession queue={[snap('v', { kind: 'video', videoUrl: 'https://v/1' }), snap('b')]} me="ana" names={NAMES} onClose={() => {}} />)
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Auto next' })) })
    await act(async () => { vi.advanceTimersByTime((AUTO_ADVANCE_SEC + 5) * 1000) })
    expect(container.querySelector('video')).not.toBeNull()
    await act(async () => { fireEvent.ended(container.querySelector('video')!) })
    await act(async () => { await Promise.resolve() })
    expect(screen.getByText('caption b')).toBeInTheDocument()
  })
})

describe('WitnessSession with reviewAtEnd', () => {
  it('is off unless the app turns it on: the end closes itself as before, with no list', async () => {
    const onClose = vi.fn()
    render(<WitnessSession queue={[snap('a')]} me="ana" names={NAMES} onClose={onClose} />)
    vi.useFakeTimers()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Done' })) })
    expect(screen.queryByText('Tap one to react or comment.')).toBeNull()
    act(() => { vi.advanceTimersByTime(2400) })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('on: the end lists what was just witnessed, each a link to its page, and stays open until Close', async () => {
    withOptions({ reviewAtEnd: true })
    const onClose = vi.fn()
    render(<WitnessSession queue={[snap('a'), snap('b')]} me="ana" names={NAMES} onClose={onClose} />)
    vi.useFakeTimers()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Next' })) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Done' })) })
    expect(screen.getByText("You're all caught up")).toBeInTheDocument()
    expect(screen.getByText('Tap one to react or comment.')).toBeInTheDocument()
    const pageBase = clientConfig().pageBase
    expect(screen.getByRole('link', { name: 'React or comment: caption a' })).toHaveAttribute('href', `${pageBase}/a`)
    expect(screen.getByRole('link', { name: 'React or comment: caption b' })).toHaveAttribute('href', `${pageBase}/b`)
    act(() => { vi.advanceTimersByTime(10_000) })
    expect(onClose).not.toHaveBeenCalled()
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Close' })) })
    act(() => { vi.advanceTimersByTime(300) })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('lists every snap the session witnessed, one link each', async () => {
    withOptions({ reviewAtEnd: true })
    render(<WitnessSession queue={[snap('a'), snap('b')]} me="ana" names={NAMES} onClose={() => {}} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Next' })) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Done' })) })
    expect(screen.getAllByRole('link', { name: /React or comment/ })).toHaveLength(2)
  })
})
