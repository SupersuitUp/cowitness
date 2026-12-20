import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'

// The real Link keeps `prefetch` to itself; this one puts it on the anchor so a test can read it.
vi.mock('next/link', () => ({
  default: ({ href, prefetch, children, ...rest }: { href: string; prefetch?: boolean | null; children: ReactNode }) =>
    <a href={href} data-prefetch={String(prefetch)} {...rest}>{children}</a>,
}))
import { render, screen, within } from '@testing-library/react'
import { SnapsArchive } from './snaps-archive.js'
import { clientConfig, configure } from './config.js'
import type { SnapRow } from '../format.js'

const NAMES = { ana: 'Ana', ben: 'Ben' }
const today = new Date()
const row = (o: Partial<SnapRow> = {}): SnapRow => ({
  id: 's1', by: 'ben', caption: 'lunch', kind: 'photo', thumbUrl: 'https://img/t1', durationSec: null,
  createdAt: today.toISOString(), witnessedAt: null, hidden: false, ...o,
})

describe('SnapsArchive', () => {
  it('shows every snap as a link, grouped under its day, with who shared it', () => {
    const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1)
    render(<SnapsArchive me="ana" names={NAMES} rows={[row(), row({ id: 's2', by: 'ana', createdAt: yesterday.toISOString(), caption: '' })]} />)
    const today_ = screen.getByRole('region', { name: 'Today' })
    expect(within(today_).getByRole('link')).toHaveAttribute('href', '/cowitness/s1')
    expect(within(today_).getByText('Ben')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Yesterday' })).getByRole('link')).toHaveAttribute('href', '/cowitness/s2')
  })

  it('a Pluma post\'s tile with no caption names the Pluma, a person\'s keeps "Snap from"', () => {
    render(<SnapsArchive me="ana" names={NAMES} rows={[row({ caption: '', origin: 'pluma' }), row({ id: 's2', caption: '' })]} />)
    expect(screen.getByRole('img', { name: "Picture from Ben's Pluma" })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Snap from Ben' })).toBeInTheDocument()
  })

  it('a Pluma post\'s byline reads "Your Pluma" for the member and "<Name>\'s Pluma" for anyone else (#14)', () => {
    render(<SnapsArchive me="ana" names={NAMES} rows={[row({ id: 'p1', by: 'ana', origin: 'pluma' }), row({ id: 'p2', by: 'ben', origin: 'pluma' })]} />)
    expect(screen.getByText('Your Pluma')).toBeInTheDocument()
    expect(screen.getByText("Ben's Pluma")).toBeInTheDocument()
    expect(screen.queryByText(/'s pluma$/)).toBeNull()
  })

  it('a person\'s byline is unchanged: "You" for the member, the name for anyone else (#14)', () => {
    render(<SnapsArchive me="ana" names={NAMES} rows={[row({ id: 'h1', by: 'ana' }), row({ id: 'h2', by: 'ben' })]} />)
    expect(screen.getByText('You')).toBeInTheDocument()
    expect(screen.getByText('Ben')).toBeInTheDocument()
  })

  it('does not prefetch every tile\'s page in the background', () => {
    render(<SnapsArchive me="ana" names={NAMES} rows={[row(), row({ id: 's2' })]} />)
    for (const l of screen.getAllByRole('link')) expect(l).toHaveAttribute('data-prefetch', 'false')
  })

  it('says what it was told to when empty', () => {
    render(<SnapsArchive me="ana" names={NAMES} rows={[]} empty="All caught up." />)
    expect(screen.getByText('All caught up.')).toBeInTheDocument()
  })

  it('says so when there is nothing yet', () => {
    render(<SnapsArchive me="ana" names={NAMES} rows={[]} />)
    expect(screen.getByText('Nothing shared yet. Add a snap from your day.')).toBeInTheDocument()
  })

  it('marks a hidden snap for the member who hid it', () => {
    render(<SnapsArchive me="ben" names={NAMES} rows={[row({ hidden: true })]} />)
    expect(screen.getByText('Hidden')).toBeInTheDocument()
  })

  it('my own snap says when it has been witnessed', () => {
    render(<SnapsArchive me="ana" names={NAMES} rows={[row({ by: 'ana', witnessedAt: '2026-09-27T21:00:00.000Z' }), row({ id: 's2', by: 'ana' })]} />)
    expect(screen.getAllByText('Witnessed')).toHaveLength(1)
  })
})

describe('SnapsArchive with options', () => {
  it('draws a voice snap as its first words, marks "just us", and names a tag', () => {
    render(<SnapsArchive me="ana" names={{ ana: 'Ana', ben: 'Ben' }} tagLabels={{ 't-first': 'First' }} rows={[
      { id: 'v1', by: 'ana', caption: '', kind: 'voice', thumbUrl: null, durationSec: 9, createdAt: '2026-09-30T09:00:00.000Z', witnessedAt: null, hidden: false, words: 'tavo merin solut', justUs: true, tags: ['t-first'] },
    ]} />)
    expect(screen.getByText('tavo merin solut')).toBeInTheDocument()
    expect(screen.getByLabelText('Just us')).toBeInTheDocument()
    expect(screen.getByText('First')).toBeInTheDocument()
  })
  it('a voice snap whose words have not come yet says it is a voice note', () => {
    render(<SnapsArchive me="ana" names={NAMES} rows={[row({ kind: 'voice', thumbUrl: null, words: '' })]} />)
    expect(screen.getByText('Voice note')).toBeInTheDocument()
  })
  it('an old row, and tags with no labels given, draw nothing new', () => {
    const { container } = render(<SnapsArchive me="ana" names={NAMES} rows={[row({ tags: ['t-first'] })]} />)
    expect(screen.queryByText('t-first')).toBeNull()
    expect(screen.queryByLabelText('Just us')).toBeNull()
    expect(container.querySelectorAll('p')).toHaveLength(1)
  })
})

// An app could not show how many reactions and comments a snap has on its tile (cowitness#1).
describe('SnapsArchive reaction badges', () => {
  it('with tileReactions on, a tile with reactions or comments carries a badge that says both counts', () => {
    const base = clientConfig()
    configure({ ...base, features: { tileReactions: true } })
    try {
      render(<SnapsArchive me="ana" names={NAMES} rows={[row({ reactions: { emoji: 2, comments: 1 } }), row({ id: 's2' })]} />)
      const badges = screen.getAllByLabelText(/reaction|comment/)
      expect(badges).toHaveLength(1)
      expect(badges[0]).toHaveAttribute('aria-label', '2 reactions, 1 comment')
    } finally { configure(base) }
  })
  it('without the option, no badge is drawn, exactly as before', () => {
    render(<SnapsArchive me="ana" names={NAMES} rows={[row({ reactions: { emoji: 2, comments: 1 } })]} />)
    expect(screen.queryAllByLabelText(/reaction|comment/)).toHaveLength(0)
  })
})

describe('SnapsArchive, a snap of several pictures', () => {
  it('says how many on its tile, and nothing on a snap of one', () => {
    render(<SnapsArchive me="ana" names={NAMES} rows={[row({ id: 'one' }), row({ id: 'four', caption: 'at the park', pictures: 4 })]} />)
    expect(screen.getAllByLabelText(/ pictures$/)).toHaveLength(1)
    expect(within(screen.getByRole('link', { name: /at the park/ })).getByLabelText('4 pictures')).toHaveTextContent('4')
  })
})

// A desktop drew three tiles a row, each a third of the page. With `wide` the row grows with the window.
describe('SnapsArchive on a wide window', () => {
  it('with the wide option, 4 a row from 640 px and 5 from 1024 px, still 3 on a phone', () => {
    const base = clientConfig()
    configure({ ...base, features: { wide: true } })
    try {
      const { container } = render(<SnapsArchive me="ana" names={NAMES} rows={[row()]} />)
      const grid = container.querySelector('ol')!
      expect(grid.className).toContain('grid-cols-3')
      expect(grid.className).toContain('sm:grid-cols-4')
      expect(grid.className).toContain('lg:grid-cols-5')
    } finally { configure(base) }
  })

  it('without it, 3 a row at every width, exactly as before', () => {
    const { container } = render(<SnapsArchive me="ana" names={NAMES} rows={[row()]} />)
    expect(container.querySelector('ol')!.className).toBe('grid grid-cols-3 gap-1.5')
  })
})
