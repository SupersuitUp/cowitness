import { describe, expect, it } from 'vitest'
import { answered, isPluma, livePlumaByKey, parsePlumaItems, personMoments, plumaOf, sameFiling, validateExtra, visibleMoments } from './pluma-rules.js'
import { applySnapPatch, newSnap, openOf, queueOf, witnessedOf } from './snap-rules.js'
import type { Snap } from './types.js'

const snap = (id: string, by: string, o: Partial<Snap> = {}): Snap => ({
  id, by, caption: '', kind: 'photo', takenAt: '2026-12-03T08:00:00.000Z', width: 3, height: 4,
  paths: { original: 'o', display: 'd', thumb: 't' }, witnessedAt: null, hiddenAt: null, createdAt: '2026-12-03T08:00:00.000Z', ...o,
})
const p1 = snap('p1', 'ana', { origin: 'pluma', extra: { key: 'k1', kind: 'shipped' } })
const s1 = snap('s1', 'ana')

describe('pluma moments', () => {
  it('knows a pluma moment by its origin and names its actor', () => {
    expect(isPluma(p1)).toBe(true)
    expect(isPluma(s1)).toBe(false)
    expect(plumaOf('ana')).toBe('ana:pluma')
  })
  it('keeps extra opaque, but needs a key and refuses more than 16384 bytes', () => {
    expect(validateExtra({ key: 'k1', kind: 'dream', anything: [1, 2] })).toEqual({ key: 'k1', kind: 'dream', anything: [1, 2] })
    expect(() => validateExtra({ kind: 'dream' })).toThrow(/key/)
    expect(() => validateExtra({ key: 'has space' })).toThrow(/key/)
    expect(() => validateExtra([])).toThrow(/object/)
    expect(() => validateExtra({ key: 'k', blob: 'x'.repeat(16_400) })).toThrow(/16384/)
  })
  it('puts a pluma moment in the witness queue like any post, never its author\'s own', () => {
    expect(queueOf([p1, snap('s2', 'ana', { createdAt: '2026-12-03T09:00:00.000Z' })], 'ben').map((s) => s.id)).toEqual(['p1', 's2'])
    expect(queueOf([p1], 'ana')).toEqual([])
  })
  it('moves a witnessed pluma moment off the home to the witnessed shelf, and the streak stays the same', () => {
    const before = [p1, s1]
    const streak = personMoments(before).map((s) => s.id)
    expect(queueOf(before, 'ben').map((s) => s.id)).toContain('p1')
    const seen = applySnapPatch(p1, 'ben', { kind: 'witness' }, { now: '2026-12-04T10:00:00.000Z' })
    const after = [seen, s1]
    expect(seen.witnessedAt).toBe('2026-12-04T10:00:00.000Z')
    expect(queueOf(after, 'ben').map((s) => s.id)).not.toContain('p1')
    expect(openOf(after, 'ben').map((s) => s.id)).not.toContain('p1')
    expect(witnessedOf(after, 'ben').map((s) => s.id)).toContain('p1')
    expect(personMoments(after).map((s) => s.id)).toEqual(streak)
  })
  it('keeps the streak to what a person shared', () => {
    expect(personMoments([p1, s1]).map((s) => s.id)).toEqual(['s1'])
  })
  it('shows a pluma moment only to its viewers, and a superseded one to nobody', () => {
    const old = snap('p0', 'ana', { origin: 'pluma', extra: { key: 'k1' }, supersededBy: 'p1' })
    expect(visibleMoments([p1, s1, old], 'ben', undefined).map((s) => s.id)).toEqual(['p1', 's1'])
    expect(visibleMoments([p1, s1], 'guest', new Set(['ana', 'ben'])).map((s) => s.id)).toEqual(['s1'])
    expect(visibleMoments([p1, s1], 'ben', new Set(['ana', 'ben'])).map((s) => s.id)).toEqual(['p1', 's1'])
  })
  it('finds a member\'s live pluma moment by key, and tells same from changed', () => {
    const old = snap('p0', 'ana', { origin: 'pluma', extra: { key: 'k1' }, supersededBy: 'p1' })
    expect(livePlumaByKey([old, p1, s1], 'ana', 'k1')?.id).toBe('p1')
    expect(livePlumaByKey([p1], 'ben', 'k1')).toBeUndefined()
    expect(sameFiling(p1, '', { key: 'k1', kind: 'shipped' })).toBe(true)
    expect(sameFiling(p1, 'new words', { key: 'k1', kind: 'shipped' })).toBe(false)
    expect(answered(p1)).toBe(false)
    expect(answered({ ...p1, reactions: [{ by: 'ben', emoji: '🔥', at: 'x' }] })).toBe(true)
  })
  it('files origin and extra through newSnap, and only when asked', () => {
    const media = { kind: 'photo' as const, takenAt: 't', width: 1, height: 1, paths: { original: 'o', display: 'd', thumb: 't' } }
    expect(newSnap('ana', media, 'c', 'now', { origin: 'pluma', plumaExtra: { key: 'k1' } })).toMatchObject({ origin: 'pluma', extra: { key: 'k1' } })
    expect(newSnap('ana', media, 'c', 'now')).not.toHaveProperty('origin')
  })
  it('turns data that cannot be stored into a 400, not a crash', () => {
    const loop: Record<string, unknown> = { key: 'k' }
    loop.self = loop
    expect(() => validateExtra(loop)).toThrow(/stored/)
  })
})

describe('parsePlumaItems', () => {
  it('reads 1 to 10 items, and an old single body as one item', () => {
    expect(parsePlumaItems({ items: [{ kind: 'photo', photoId: 'a' }, { kind: 'video', photoId: 'b', meta: { durationSec: 4, width: 390, height: 844 } }] }))
      .toEqual([{ kind: 'photo', photoId: 'a' }, { kind: 'video', photoId: 'b', meta: { durationSec: 4, width: 390, height: 844 } }])
    expect(parsePlumaItems({ kind: 'photo', photoId: 'a', clientTakenAt: '2026-12-03T10:00:00.000Z' })).toEqual([{ kind: 'photo', photoId: 'a', clientTakenAt: '2026-12-03T10:00:00.000Z' }])
  })
  it('refuses no items, more than ten, a bad kind, a video with no meta, and a repeated photoId', () => {
    expect(() => parsePlumaItems({ items: [] })).toThrow(/1 to 10/)
    expect(() => parsePlumaItems({ items: Array.from({ length: 11 }, (_, i) => ({ kind: 'photo', photoId: `p${i}` })) })).toThrow(/1 to 10/)
    expect(() => parsePlumaItems({ items: [{ kind: 'voice', photoId: 'a' }] })).toThrow(/photo or video/)
    expect(() => parsePlumaItems({ items: [{ kind: 'video', photoId: 'a' }] })).toThrow(/durationSec/)
    expect(() => parsePlumaItems({ items: [{ kind: 'photo', photoId: 'a' }, { kind: 'photo', photoId: 'a' }] })).toThrow(/once/)
  })
})

describe('sameFiling with links', () => {
  it('is not the same filing when the links differ', () => {
    const l = [{ start: 0, end: 3, url: 'https://x.test/a' }]
    const s = { caption: 'abc', extra: { key: 'k' }, captionLinks: l }
    expect(sameFiling(s, 'abc', { key: 'k' }, l)).toBe(true)
    expect(sameFiling(s, 'abc', { key: 'k' }, [])).toBe(false)
    expect(sameFiling({ caption: 'abc', extra: { key: 'k' } }, 'abc', { key: 'k' })).toBe(true)
  })
})
