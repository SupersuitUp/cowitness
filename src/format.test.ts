import { describe, expect, it } from 'vitest'
import { snapRow } from './format.js'
import { groupByDayOf } from './client/group-by-day.js'
import type { SnapView } from './types.js'

const view = (o: Partial<SnapView> = {}): SnapView => ({
  id: 's1', by: 'ben', caption: 'lunch', kind: 'photo', takenAt: '2026-09-27T14:03:00', width: 3, height: 4,
  paths: { original: 'o', display: 'd', thumb: 't' }, witnessedAt: null, hiddenAt: null,
  createdAt: '2026-09-27T19:00:00.000Z', thumbUrl: 'https://img/t', displayUrl: 'https://img/d', ...o,
})

describe('a snap as a row', () => {
  it('carries what the archive draws and nothing it does not', () => {
    expect(snapRow(view(), 'https://img/t')).toEqual({
      id: 's1', by: 'ben', caption: 'lunch', kind: 'photo', thumbUrl: 'https://img/t', durationSec: null,
      createdAt: '2026-09-27T19:00:00.000Z', witnessedAt: null, hidden: false,
    })
  })
  it('counts reactions and comments when a snap has any, and writes nothing when it has none (#1)', () => {
    const c = { id: 'c1', by: 'ana', text: 'hi', at: 'x' }
    const r = { by: 'ana', emoji: '❤️', at: 'x' }
    const busy = view({ comments: [c, { ...c, id: 'c2' }] as never, reactions: [r] as never })
    expect(snapRow(busy, null, true).reactions).toEqual({ emoji: 1, comments: 2 })
    expect(snapRow(view({ comments: [] as never, reactions: [] as never }), null, true)).not.toHaveProperty('reactions')
    // Not asked (tileReactions off): the row is what it always was, so the options-off golden holds.
    expect(snapRow(busy)).not.toHaveProperty('reactions')
  })
  it('says how many pictures and clips a snap holds when it holds several, as a number, never their paths', () => {
    const extra = { kind: 'photo', width: 1, height: 1, paths: { original: 'eo', display: 'ed', thumb: 'et' } }
    const r = snapRow({ ...view(), more: [extra, extra, extra] } as never)
    expect(r.pictures).toBe(4)
    expect(JSON.stringify(r)).not.toMatch(/"e[odt]"/)
    expect(snapRow({ ...view(), more: [] } as never)).not.toHaveProperty('pictures')
  })
  it('signs nothing on its own: a row with no thumbnail passed in has none', () => {
    expect(snapRow(view()).thumbUrl).toBeNull()
  })
  it('a video carries its length; a hidden one says so', () => {
    const v = view({ kind: 'video', hiddenAt: 'x', video: { path: 'p', posterPath: null, durationSec: 8.2, contentType: 'video/mp4' }, thumbUrl: null })
    expect(snapRow(v)).toMatchObject({ kind: 'video', durationSec: 8.2, hidden: true, thumbUrl: null })
  })
  it('rows group by the reader\'s day, in the order given', () => {
    const now = new Date(2026, 8, 27, 22, 0)
    const rows = [{ at: new Date(2026, 8, 27, 9).toISOString() }, { at: new Date(2026, 8, 26, 9).toISOString() }]
    expect(groupByDayOf(rows, (r) => r.at, now).map((g) => g.day)).toEqual(['Today', 'Yesterday'])
  })
})
