import { describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'

// The real Link keeps `prefetch` to itself; this one puts it on the anchor so a test can read it.
vi.mock('next/link', () => ({
  default: ({ href, prefetch, children, ...rest }: { href: string; prefetch?: boolean | null; children: ReactNode }) =>
    <a href={href} data-prefetch={String(prefetch)} {...rest}>{children}</a>,
}))
import { fireEvent, render, screen, within } from '@testing-library/react'
import { faceTones } from '@supersuit/components/face'
import { SnapsArchive } from './snaps-archive.js'
import { MEDIA_GROUND } from './video-mark.js'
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

  // Whether this person may share is the app's to say (`shares`, which CowitnessHome passes from `can.share`).
  it('to a person who may only witness, the empty list never invites them to add a snap', () => {
    render(<SnapsArchive me="cy" names={NAMES} rows={[]} shares={false} />)
    expect(screen.getByText('Nothing shared yet. Moments people share show here.')).toBeInTheDocument()
    expect(screen.queryByText(/Add a snap/)).toBeNull()
  })

  it('words the app gives for an empty list win, whoever is looking', () => {
    render(<SnapsArchive me="cy" names={NAMES} rows={[]} shares={false} empty="All caught up." />)
    expect(screen.getByText('All caught up.')).toBeInTheDocument()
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
    // Who shared it is on the picture now (0.10.0), so nothing at all is written under the tile.
    expect(container.querySelectorAll('p')).toHaveLength(0)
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

// A day of four or fewer is two a row and a busier day three, so a photo is never smaller than it has to be (0.10.0;
// three a row always before). From 1024 px a picture has a size and the row holds as many as fit, never fewer than on a
// phone. `wide` adds one more a row between 640 and 1024 px.
const FEW_DESKTOP = ' lg:grid-cols-[repeat(auto-fill,minmax(min(15rem,calc(50%-0.25rem)),1fr))]'
const MANY_DESKTOP = ' lg:grid-cols-[repeat(auto-fill,minmax(min(11rem,calc(33.33%-0.34rem)),1fr))]'
describe('SnapsArchive, how many a row', () => {
  const day = (n: number, at = today) => Array.from({ length: n }, (_, i) => row({ id: `d${at.getTime()}-${i}`, createdAt: at.toISOString() }))
  const grids = (c: HTMLElement) => [...c.querySelectorAll('ol')].map((o) => o.className)

  it('two a row for a day of 1 to 4, three for a day of 5 or more, at every width', () => {
    for (const n of [1, 2, 4]) {
      const { container, unmount } = render(<SnapsArchive me="ana" names={NAMES} rows={day(n)} />)
      expect(grids(container)).toEqual(['grid grid-cols-2 gap-2' + FEW_DESKTOP])
      unmount()
    }
    for (const n of [5, 9]) {
      const { container, unmount } = render(<SnapsArchive me="ana" names={NAMES} rows={day(n)} />)
      expect(grids(container)).toEqual(['grid grid-cols-3 gap-2' + MANY_DESKTOP])
      unmount()
    }
  })

  it('each day is counted on its own: a quiet day stays two a row beside a busy one', () => {
    const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1)
    const { container } = render(<SnapsArchive me="ana" names={NAMES} rows={[...day(6), ...day(2, yesterday)]} />)
    expect(grids(container)).toEqual(['grid grid-cols-3 gap-2' + MANY_DESKTOP, 'grid grid-cols-2 gap-2' + FEW_DESKTOP])
  })

  it('with the wide option, one more a row from 640 px', () => {
    const base = clientConfig()
    configure({ ...base, features: { wide: true } })
    try {
      const few = render(<SnapsArchive me="ana" names={NAMES} rows={day(3)} />)
      expect(grids(few.container)).toEqual(['grid grid-cols-2 gap-2 sm:grid-cols-3' + FEW_DESKTOP])
      few.unmount()
      const many = render(<SnapsArchive me="ana" names={NAMES} rows={day(7)} />)
      expect(grids(many.container)).toEqual(['grid grid-cols-3 gap-2 sm:grid-cols-4' + MANY_DESKTOP])
    } finally { configure(base) }
  })

  it('names stay readable on the smaller tiles: 13 px three a row, 15 px two a row', () => {
    const few = render(<SnapsArchive me="ana" names={NAMES} rows={day(2)} />)
    expect(few.getAllByText('Ben')[0].className).toContain('text-[15px]')
    few.unmount()
    const many = render(<SnapsArchive me="ana" names={NAMES} rows={day(5)} />)
    expect(many.getAllByText('Ben')[0].className).toContain('text-[13px]')
  })
})

// Who shared it is on the picture itself: their face in their own colour, and their name.
describe('SnapsArchive, a face and a name on every tile', () => {
  it('each tile carries the face of the person who shared it, in the colour they have everywhere', () => {
    const names = { ana: 'Ana', ben: 'Ben', cy: 'Cy' }
    const tones = faceTones(Object.keys(names))
    render(<SnapsArchive me="ana" names={names} rows={[row({ id: 'a', by: 'ana' }), row({ id: 'b', by: 'ben' }), row({ id: 'c', by: 'cy' }), row({ id: 'b2', by: 'ben' })]} />)
    const faces = screen.getAllByRole('link').map((l) => l.querySelector('.ss-face')!)
    expect(faces.map((f) => f.getAttribute('data-tone'))).toEqual([tones.ana, tones.ben, tones.cy, tones.ben].map(String))
    expect(new Set([tones.ana, tones.ben, tones.cy]).size).toBe(3)
    // The face is a picture of the name beside it, so a screen reader hears the name once.
    for (const f of faces) expect(f).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getAllByRole('link').map((l) => l.textContent)).toEqual(['AYou', 'BBen', 'CCy', 'BBen'])
  })

  it('a hidden snap says Hidden in its foot, where the marks at the top can never cover it', () => {
    render(<SnapsArchive me="ben" names={NAMES} rows={[row({ hidden: true, kind: 'video', durationSec: 12, pictures: 3 })]} />)
    const hidden = screen.getByText('Hidden')
    expect(hidden.parentElement!.className).toContain('bottom-0')
    expect(screen.queryByText('You')).toBeNull()
  })
})

// A mark is 24 px tall and sits 6 px from the top (top-1.5); the second in the same corner starts at 36 px (top-9).
describe('SnapsArchive, two marks in one corner never overlap', () => {
  const top = (el: Element) => (/(?:^| )top-(\S+)/.exec(el.className) ?? [])[1]
  const side = (el: Element) => (/(?:^| )(left|right)-1\.5(?: |$)/.exec(el.className) ?? [])[1]
  const PX: Record<string, number> = { '1.5': 6, '9': 36 }
  const MARK = 24

  it('top left: a video\'s length, then a Pluma post\'s mark under it', () => {
    render(<SnapsArchive me="ana" names={NAMES} rows={[row({ kind: 'video', durationSec: 12, origin: 'pluma' })]} />)
    const length = screen.getByText('0:12')
    const pluma = screen.getByLabelText('Pluma post')
    expect([side(length), side(pluma)]).toEqual(['left', 'left'])
    expect(length.className).toContain('h-6')
    expect(pluma.className).toContain('h-6')
    expect(PX[top(pluma)!] - PX[top(length)!]).toBeGreaterThanOrEqual(MARK)
  })

  it('top right: the picture count, then "just us" under it', () => {
    render(<SnapsArchive me="ana" names={NAMES} rows={[row({ pictures: 4, justUs: true })]} />)
    const count = screen.getByLabelText('4 pictures')
    const lock = screen.getByLabelText('Just us')
    expect([side(count), side(lock)]).toEqual(['right', 'right'])
    expect(count.className).toContain('h-6')
    expect(lock.className).toContain('h-6')
    expect(PX[top(lock)!] - PX[top(count)!]).toBeGreaterThanOrEqual(MARK)
  })

  it('a mark alone in its corner sits at the top: no gap is left for a mark that is not there', () => {
    render(<SnapsArchive me="ana" names={NAMES} rows={[
      row({ id: 'p', origin: 'pluma', justUs: true }),
      row({ id: 'v', kind: 'video', durationSec: 0, origin: 'pluma' }),
    ]} />)
    for (const mark of [...screen.getAllByLabelText('Pluma post'), screen.getByLabelText('Just us')]) expect(top(mark)).toBe('1.5')
  })

  it('every combination: no two marks of one tile share a corner and a height', () => {
    const tiles = [false, true].flatMap((video) => [false, true].flatMap((pluma) => [1, 3].flatMap((pictures) => [false, true].map((justUs) =>
      row({ id: `${video}-${pluma}-${pictures}-${justUs}`, kind: video ? 'video' : 'photo', durationSec: video ? 9 : null, ...(pluma ? { origin: 'pluma' as const } : {}), pictures, justUs })))))
    render(<SnapsArchive me="ana" names={NAMES} rows={tiles} />)
    for (const link of screen.getAllByRole('link')) {
      const marks = [...link.querySelectorAll('[class*="top-"]')].filter((m) => side(m)).map((m) => `${side(m)}@${top(m)}`)
      expect(new Set(marks).size).toBe(marks.length)
    }
  })
})

describe('SnapsArchive, pictures that are slow, missing or broken', () => {
  it('loads the first six at once and the rest only as they come near', () => {
    render(<SnapsArchive me="ana" names={NAMES} rows={Array.from({ length: 9 }, (_, i) => row({ id: `s${i}`, caption: `c${i}` }))} />)
    const loading = screen.getAllByRole('img').filter((i) => i.tagName === 'IMG').map((i) => i.getAttribute('loading'))
    expect(loading).toEqual([...Array(6).fill('eager'), ...Array(3).fill('lazy')])
  })

  it('a picture that will not load becomes a dark stand-in with the same name, and the tile still opens', () => {
    render(<SnapsArchive me="ana" names={NAMES} rows={[row({ caption: 'lunch' })]} />)
    fireEvent.error(screen.getByRole('img', { name: 'lunch' }))
    const standIn = screen.getByTestId('picture-failed')
    expect(standIn.tagName).toBe('SPAN')
    expect(standIn).toHaveAttribute('aria-label', 'lunch')
    // The name in the foot is white, as on a photo, so the ground under it is the dark one in both looks.
    expect(standIn.getAttribute('style')).toContain(MEDIA_GROUND)
    expect(document.querySelector('img')).toBeNull()
    expect(screen.getByRole('link')).toHaveAttribute('href', '/cowitness/s1')
    expect(screen.getByText('Ben')).toBeInTheDocument()
  })

  it('a video with no poster frame is the dark stand-in with its play mark, and is still named', () => {
    render(<SnapsArchive me="ana" names={NAMES} rows={[row({ kind: 'video', thumbUrl: null, caption: '', durationSec: 7 })]} />)
    expect(screen.getByTestId('video-no-poster').getAttribute('style')).toContain(MEDIA_GROUND)
    expect(screen.getByTestId('play-glyph')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Snap from Ben/ })).toBeInTheDocument()
  })

  it('a voice tile has a ground of its own even in an app with none of the library\'s colours', () => {
    render(<SnapsArchive me="ana" names={NAMES} rows={[row({ kind: 'voice', thumbUrl: null, words: 'tavo merin' })]} />)
    expect(screen.getByRole('link').getAttribute('style')).toContain('var(--card, #ececec)')
  })
})
