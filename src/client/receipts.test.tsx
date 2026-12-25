import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))

import { SnapDetail } from './snap-detail.js'
import { NOTICE_LABELS, NoticeSettings } from './notice-settings.js'
import { clientConfig, configure } from './config.js'
import { DEFAULT_NOTICES, type NoticeKind } from '../notices.js'
import { said } from '../../test/support/said.js'
import { faceTones } from '@supersuit/components/face'
import type { SnapView } from '../types.js'

const base = clientConfig()
const THREE = { ana: 'Ana', ben: 'Ben', cy: 'Cy' }
const snap = (o: Partial<SnapView> = {}): SnapView => ({
  id: 's1', by: 'ana', caption: '', kind: 'photo', takenAt: 't', width: 3, height: 4,
  paths: { original: 'o', display: 'd', thumb: 't' }, witnessedAt: null, hiddenAt: null,
  createdAt: '2026-12-01T09:00:00.000Z', thumbUrl: 'https://img/t', displayUrl: 'https://img/d', comments: [], ...o,
})
const rec = { path: 'p', contentType: 'audio/mp4', durationSec: 3 }

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => { fetchMock = vi.fn(async () => new Response('{}')); vi.stubGlobal('fetch', fetchMock) })
afterEach(() => { configure(base); vi.unstubAllGlobals() })

describe('receipts on the snap page', () => {
  beforeEach(() => configure({ ...base, features: { receipts: true } }))

  it('tells the person who shared it who witnessed it, each with when, first seen first', () => {
    render(<SnapDetail me="ana" names={THREE} snap={snap({ witnessedAt: '2026-12-01T10:00:00.000Z', witnessedBy: { cy: '2026-12-01T11:00:00.000Z', ben: '2026-12-01T10:00:00.000Z' } })} />)
    const list = within(screen.getByRole('region', { name: 'Who witnessed it' }))
    expect(list.getAllByRole('listitem').map(said)).toEqual([
      expect.stringMatching(/^Ben.*Dec 1/), expect.stringMatching(/^Cy.*Dec 1/),
    ])
    expect(list.getAllByRole('listitem').map((li) => li.querySelector('.ss-face')?.textContent)).toEqual(['B', 'C'])
    // The old one-line seen is not drawn beside it.
    expect(screen.queryByText(/Seen by/)).toBeNull()
  })

  it('says nobody yet, and names the one other person in a pair', () => {
    const { unmount } = render(<SnapDetail me="ana" names={THREE} snap={snap()} />)
    expect(screen.getByText('Nobody yet')).toBeInTheDocument()
    unmount()
    render(<SnapDetail me="ana" names={{ ana: 'Ana', ben: 'Ben' }} snap={snap({ witnessedAt: '2026-12-01T10:00:00.000Z' })} />)
    expect(within(screen.getByRole('region', { name: 'Who witnessed it' })).getByText('Ben')).toBeInTheDocument()
  })

  it('never shows anyone else who witnessed it', () => {
    render(<SnapDetail me="ben" names={THREE} snap={snap({ witnessedAt: '2026-12-01T10:00:00.000Z', witnessedBy: { ben: '2026-12-01T10:00:00.000Z' } })} />)
    expect(screen.queryByRole('region', { name: 'Who witnessed it' })).toBeNull()
  })

  it('shows everyone each reaction with who gave it, and who left a voice reaction', () => {
    render(<SnapDetail me="ben" names={THREE} snap={snap({
      reactions: [{ by: 'ben', emoji: '❤️', at: '1' }, { by: 'cy', emoji: '❤️', at: '2' }, { by: 'cy', emoji: '😂', at: '3' }],
      comments: [{ id: 'c1', by: 'cy', text: 'so good', at: '4', recording: rec }, { id: 'c2', by: 'ana', text: 'typed', at: '5' }],
    })} />)
    const rows = within(screen.getByRole('region', { name: 'Reactions' })).getAllByRole('listitem')
    expect(rows.map(said)).toEqual(['❤️You, Cy', '😂Cy', 'VoiceCy'])
    // Each person beside their reaction is their face, in the colour they have on every screen.
    const tones = faceTones(Object.keys(THREE))
    expect([...rows[0].querySelectorAll('.ss-face')].map((f) => f.getAttribute('data-tone'))).toEqual([tones.ben, tones.cy].map(String))
  })

  it('draws no reactions list when there are none', () => {
    render(<SnapDetail me="ben" names={THREE} snap={snap()} />)
    expect(screen.queryByRole('region', { name: 'Reactions' })).toBeNull()
  })
})

describe('with receipts off', () => {
  it('the snap page is as it was', () => {
    render(<SnapDetail me="ana" names={THREE} snap={snap({ witnessedAt: '2026-12-01T10:00:00.000Z', witnessedBy: { ben: '2026-12-01T10:00:00.000Z' }, reactions: [{ by: 'ben', emoji: '❤️', at: '1' }] })} />)
    expect(screen.queryByRole('region', { name: 'Who witnessed it' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Reactions' })).toBeNull()
    expect(screen.getByText(/Seen by Ben/)).toBeInTheDocument()
  })
})

describe('NoticeSettings', () => {
  const kinds: NoticeKind[] = ['shared', 'witnessed', 'reaction', 'comment']
  const setup = (o: Partial<Parameters<typeof NoticeSettings>[0]> = {}) => render(<NoticeSettings initial={{ kinds, settings: { ...DEFAULT_NOTICES } }} {...o} />)

  it('draws a switch for each kind the app tells people about, "someone witnessed my snap" off', () => {
    setup()
    // The switches are the component library's rows now: each is named by its own visible words (it was an id made
    // from the kind, `notice-shared`), so what is pinned is the name a screen reader says, in order, and its state.
    expect(screen.getAllByRole('switch').map((sw) => [sw.textContent, sw.getAttribute('aria-checked')])).toEqual([
      [NOTICE_LABELS.shared, 'true'], [NOTICE_LABELS.witnessed, 'false'], [NOTICE_LABELS.reaction, 'true'], [NOTICE_LABELS.comment, 'true'],
    ])
    for (const k of kinds) expect(screen.getByRole('switch', { name: NOTICE_LABELS[k] })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Someone witnessed my snap' })).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByRole('group', { name: 'Notify me about' })).toBeInTheDocument()
  })

  it('the whole row is the switch: no bordered section, no switch smaller than its row', () => {
    setup()
    for (const sw of screen.getAllByRole('switch')) {
      expect(sw.className).toContain('ss-switch-target')
      expect(sw.closest('.ss-switch-row')).not.toBeNull()
      expect(sw).toHaveTextContent(/\S/)
    }
    expect(screen.getByRole('region', { name: 'Notifications' }).getAttribute('style') ?? '').not.toContain('border')
  })

  it('saves a tap at once, and puts it back if the save fails', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ settings: { ...DEFAULT_NOTICES, witnessed: true } })))
    setup()
    await act(async () => { fireEvent.click(screen.getByRole('switch', { name: 'Someone witnessed my snap' })) })
    expect(fetchMock).toHaveBeenCalledWith('/api/us/snaps/notices', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ witnessed: true }) }))
    expect(screen.getByRole('switch', { name: 'Someone witnessed my snap' })).toHaveAttribute('aria-checked', 'true')
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 500 }))
    await act(async () => { fireEvent.click(screen.getByRole('switch', { name: 'A comment' })) })
    expect(screen.getByRole('switch', { name: 'A comment' })).toHaveAttribute('aria-checked', 'true')
    // Said in place: on the row that failed (the library's polite status line), and on no other row. It was one
    // alert under the whole list, which did not say which switch went back.
    const failed = screen.getByRole('switch', { name: 'A comment' }).closest('.ss-switch-row')!.querySelector('[role="status"]')!
    expect(failed).toHaveTextContent('That did not save. Try again.')
    expect(failed).toHaveAttribute('data-state', 'failed')
    expect(screen.getAllByText('That did not save. Try again.')).toHaveLength(1)
    // The next tap that saves clears it.
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ settings: { ...DEFAULT_NOTICES, comment: false } })))
    await act(async () => { fireEvent.click(screen.getByRole('switch', { name: 'A comment' })) })
    expect(screen.getByRole('switch', { name: 'A comment' })).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByText('That did not save. Try again.')).toBeNull()
  })

  it('a second tap while one is saving is dropped, so two saves never cross', async () => {
    let answer!: (r: Response) => void
    fetchMock.mockReturnValueOnce(new Promise<Response>((r) => { answer = r }))
    setup()
    fireEvent.click(screen.getByRole('switch', { name: 'A comment' }))
    fireEvent.click(screen.getByRole('switch', { name: 'A reaction' }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('switch', { name: 'A reaction' })).toHaveAttribute('aria-checked', 'true')
    await act(async () => { answer(new Response(JSON.stringify({ settings: { ...DEFAULT_NOTICES, comment: false } }))) })
    expect(screen.getByRole('switch', { name: 'A comment' })).toHaveAttribute('aria-checked', 'false')
  })

  it('takes the app\'s own words, its own extras, and Sign out', async () => {
    const onSignOut = vi.fn()
    setup({ labels: { shared: 'A new moment' }, onSignOut, children: <p>Allow notifications</p> })
    expect(screen.getByRole('switch', { name: 'A new moment' })).toBeInTheDocument()
    expect(screen.getByText('Allow notifications')).toBeInTheDocument()
    const out = screen.getByRole('button', { name: 'Sign out' })
    // Sign out is the library's quiet second button, last on the page, after the switches and the app's extras.
    expect(out.className).toContain('ss-btn')
    expect(out).toHaveAttribute('data-look', 'second')
    expect(screen.getByText('Allow notifications').compareDocumentPosition(out) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await act(async () => { fireEvent.click(out) })
    expect(onSignOut).toHaveBeenCalled()
  })
})
