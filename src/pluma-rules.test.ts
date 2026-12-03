import { describe, expect, it } from 'vitest'
import { answered, isPluma, livePlumaByKey, personMoments, plumaOf, sameFiling, validateExtra, visibleMoments } from './pluma-rules.js'
import { newSnap, queueOf } from './snap-rules.js'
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
  it('never puts a pluma moment in the witness queue', () => {
    expect(queueOf([p1, snap('s2', 'ana')], 'ben').map((s) => s.id)).toEqual(['s2'])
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
