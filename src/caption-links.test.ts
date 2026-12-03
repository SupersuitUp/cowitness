import { describe, expect, it } from 'vitest'
import { captionPieces, validateCaptionLinks } from './caption-links.js'

const U = 'https://github.com/a/b/commit/a6938303d'
describe('validateCaptionLinks', () => {
  it('passes ranges inside the caption, sorted', () => {
    expect(validateCaptionLinks('the gate and the funnel', [{ start: 13, end: 23, url: U }, { start: 0, end: 8, url: U }]))
      .toEqual([{ start: 0, end: 8, url: U }, { start: 13, end: 23, url: U }])
    expect(validateCaptionLinks('x', undefined)).toEqual([])
  })
  it('refuses a non-https url, a long url, a range outside, an empty range, overlaps and more than eight', () => {
    expect(() => validateCaptionLinks('abc', [{ start: 0, end: 3, url: 'javascript:alert(1)' }])).toThrow(/https/)
    expect(() => validateCaptionLinks('abc', [{ start: 0, end: 3, url: `https://x.y/${'a'.repeat(500)}` }])).toThrow(/500/)
    expect(() => validateCaptionLinks('abc', [{ start: 1, end: 9, url: U }])).toThrow(/inside the caption/)
    expect(() => validateCaptionLinks('abc', [{ start: 1, end: 1, url: U }])).toThrow(/inside the caption/)
    expect(() => validateCaptionLinks('abcdef', [{ start: 0, end: 3, url: U }, { start: 2, end: 5, url: U }])).toThrow(/overlap/)
    expect(() => validateCaptionLinks('a'.repeat(20), Array.from({ length: 9 }, (_, i) => ({ start: i * 2, end: i * 2 + 1, url: U })))).toThrow(/at most 8/)
    expect(() => validateCaptionLinks('abc', 'no')).toThrow(/list/)
  })
})
describe('captionPieces', () => {
  it('cuts the caption into plain and linked pieces', () => {
    expect(captionPieces('the gate is live', [{ start: 0, end: 8, url: U }])).toEqual([{ text: 'the gate', url: U }, { text: ' is live' }])
  })
  it('draws a bad stored link as plain words', () => {
    expect(captionPieces('abc', [{ start: 0, end: 3, url: 'javascript:x' }])).toEqual([{ text: 'abc' }])
  })
})
