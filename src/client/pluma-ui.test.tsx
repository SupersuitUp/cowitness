import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
import { CowitnessProvider } from './provider.js'
import { SnapsArchive } from './snaps-archive.js'
import { SnapDetail } from './snap-detail.js'
import { StreakNote, PLUMA_STREAK_NOTE } from './cowitness-home.js'
import type { SnapRow } from '../format.js'

const config = { apiBase: '/api/snaps', pageBase: '/cowitness', uploadUrls: { photo: '/p', video: '/v' }, vaultName: 'v', renderThread: () => null, features: { plumaPosts: true } }
const row = (o: Partial<SnapRow>): SnapRow => ({ id: 'a', by: 'ana', caption: '', kind: 'photo', thumbUrl: 't.jpg', durationSec: null, createdAt: new Date().toISOString(), witnessedAt: null, hidden: false, ...o })

describe('pluma moments on screen', () => {
  it('a pluma tile wears the ring and the feather, and names the member\'s pluma', () => {
    render(<CowitnessProvider config={config}><SnapsArchive rows={[row({ id: 'p', origin: 'pluma' }), row({ id: 's' })]} me="ben" names={{ ana: 'Ana', ben: 'Ben' }} /></CowitnessProvider>)
    expect(screen.getByText("Ana's Pluma")).toBeInTheDocument()
    expect(screen.getAllByLabelText('Pluma post')).toHaveLength(1)
  })
  it('the streak note shows only when the lane is on', () => {
    const { rerender } = render(<CowitnessProvider config={config}><StreakNote /></CowitnessProvider>)
    expect(screen.getByText(PLUMA_STREAK_NOTE)).toBeInTheDocument()
    rerender(<CowitnessProvider config={{ ...config, features: {} }}><StreakNote /></CowitnessProvider>)
    expect(screen.queryByText(PLUMA_STREAK_NOTE)).toBeNull()
  })
  it('a pluma moment draws the app\'s slot with its extra', () => {
    const renderPluma = vi.fn(() => <p>slot drawn</p>)
    const snap = { id: 'p', by: 'ana', caption: 'hi', kind: 'photo' as const, takenAt: 'x', width: 1, height: 1, paths: { original: 'o', display: 'd', thumb: 't' }, witnessedAt: null, hiddenAt: null, createdAt: '2026-12-03T09:12:00.000Z', origin: 'pluma' as const, extra: { key: 'k1', kind: 'dream' }, thumbUrl: 't', displayUrl: 'd' }
    render(<CowitnessProvider config={{ ...config, renderPluma }}><SnapDetail snap={snap} me="ben" names={{ ana: 'Ana', ben: 'Ben' }} /></CowitnessProvider>)
    expect(screen.getAllByText('slot drawn')).toHaveLength(2)
    expect(renderPluma).toHaveBeenCalledWith(expect.objectContaining({ snapId: 'p', by: 'ana', me: 'ben', extra: { key: 'k1', kind: 'dream' }, place: 'over' }))
    expect(renderPluma).toHaveBeenCalledWith(expect.objectContaining({ snapId: 'p', place: 'under' }))
  })
  it('a pluma snap with more pictures draws a carousel count', () => {
    const snap = { id: 'p', by: 'ana', caption: 'hi', kind: 'photo' as const, takenAt: 'x', width: 1, height: 1, paths: { original: 'o', display: 'd', thumb: 't' }, witnessedAt: null, hiddenAt: null, createdAt: '2026-12-03T09:12:00.000Z', origin: 'pluma' as const, extra: { key: 'k1', kind: 'dream' }, thumbUrl: 't', displayUrl: 'd', more: [{ kind: 'photo' as const, thumbUrl: 't2', displayUrl: 'd2' }] }
    render(<CowitnessProvider config={config}><SnapDetail snap={snap} me="ben" names={{ ana: 'Ana', ben: 'Ben' }} /></CowitnessProvider>)
    expect(screen.getByText('1 / 2')).toBeInTheDocument()
  })
})
