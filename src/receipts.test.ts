import { describe, expect, it } from 'vitest'
import { reactionsByEmoji, seenList, spokenBy, viewerCopy } from './receipts.js'
import type { Comment, Snap } from './types.js'

const snap = (o: Partial<Snap> = {}): Snap => ({
  id: 's1', by: 'ben', caption: '', kind: 'photo', takenAt: 't', width: 1, height: 1,
  paths: { original: 'o', display: 'd', thumb: 't' }, witnessedAt: null, hiddenAt: null, createdAt: 'c', ...o,
})

describe('who witnessed it', () => {
  it('lists each witness with their own seen, first seen first', () => {
    const s = snap({ witnessedAt: '2026-12-01T09:00:00.000Z', witnessedBy: { cy: '2026-12-01T11:00:00.000Z', ana: '2026-12-01T09:00:00.000Z' } })
    expect(seenList(s, { ana: 'Ana', ben: 'Ben', cy: 'Cy' })).toEqual([
      { by: 'ana', at: '2026-12-01T09:00:00.000Z' }, { by: 'cy', at: '2026-12-01T11:00:00.000Z' },
    ])
  })
  it('with no per-person seen, the one receipt is the other person, when there are two', () => {
    const s = snap({ witnessedAt: '2026-12-01T09:00:00.000Z' })
    expect(seenList(s, { ana: 'Ana', ben: 'Ben' })).toEqual([{ by: 'ana', at: '2026-12-01T09:00:00.000Z' }])
    // Three or more and no per-person seen: when, but nobody named, because it cannot be known who.
    expect(seenList(s, { ana: 'Ana', ben: 'Ben', cy: 'Cy' })).toEqual([{ by: null, at: '2026-12-01T09:00:00.000Z' }])
    expect(seenList(snap(), { ana: 'Ana', ben: 'Ben' })).toEqual([])
  })
})

describe('who reacted', () => {
  it('groups each emoji with the people who gave it, in the order first used', () => {
    const s = snap({ reactions: [
      { by: 'ana', emoji: '❤️', at: '1' }, { by: 'cy', emoji: '😂', at: '2' }, { by: 'cy', emoji: '❤️', at: '3' },
    ] })
    expect(reactionsByEmoji(s.reactions)).toEqual([{ emoji: '❤️', by: ['ana', 'cy'] }, { emoji: '😂', by: ['cy'] }])
    expect(reactionsByEmoji(undefined)).toEqual([])
  })
  it('names everyone who left a spoken reaction once, never a removed one or a typed message', () => {
    const c = (id: string, by: string, o: Partial<Comment> = {}): Comment => ({ id, by, text: '', at: id, ...o })
    const rec = { path: 'p', contentType: 'audio/mp4', durationSec: 3 }
    expect(spokenBy([
      c('1', 'ana', { recording: rec }), c('2', 'cy', { text: 'typed' }), c('3', 'ana', { recording: rec }),
      c('4', 'dee', { recording: rec, discardedAt: 'x' }), c('5', 'cy', { recording: rec }),
    ])).toEqual(['ana', 'cy'])
  })
})

describe('what a phone is sent', () => {
  it('the person who shared it gets every seen; anyone else only their own', () => {
    const s = snap({ witnessedAt: '1', witnessedBy: { ana: '1', cy: '2' } })
    expect(viewerCopy(s, 'ben').witnessedBy).toEqual({ ana: '1', cy: '2' })
    expect(viewerCopy(s, 'cy').witnessedBy).toEqual({ cy: '2' })
    expect(viewerCopy(s, 'dee').witnessedBy).toEqual({})
    // A snap with no per-person seen is handed back as it is.
    const plain = snap({ witnessedAt: '1' })
    expect(viewerCopy(plain, 'ana')).toBe(plain)
  })
})
