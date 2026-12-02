import { describe, expect, it } from 'vitest'
import { DEFAULT_NOTICES, NOTICE_KINDS, noticeImagePath, noticeKindOf, noticesOf, parseNoticePatch } from './notices.js'
import type { Snap } from './types.js'

describe('notice settings', () => {
  it('has five kinds, every one on but "someone witnessed my snap"', () => {
    expect(NOTICE_KINDS).toEqual(['shared', 'witnessed', 'reaction', 'comment', 'tagged'])
    expect(DEFAULT_NOTICES).toEqual({ shared: true, witnessed: false, reaction: true, comment: true, tagged: true })
  })
  it('reads a person\'s choices over the app\'s defaults over the package\'s, ignoring anything else stored', () => {
    expect(noticesOf(undefined)).toEqual(DEFAULT_NOTICES)
    expect(noticesOf({ comment: false, junk: true, shared: 'no' }, { reaction: false })).toEqual({ ...DEFAULT_NOTICES, comment: false, reaction: false })
    expect(noticesOf({ witnessed: true }, { witnessed: false }).witnessed).toBe(true)
  })
  it('takes a change of one or more kinds, each true or false, and refuses anything else', () => {
    expect(parseNoticePatch({ witnessed: true, comment: false })).toEqual({ witnessed: true, comment: false })
    expect(() => parseNoticePatch({})).toThrow(/at least one/)
    expect(() => parseNoticePatch({ shouting: true })).toThrow(/shouting/)
    expect(() => parseNoticePatch({ comment: 'off' })).toThrow(/true or false/)
    expect(() => parseNoticePatch(null)).toThrow()
  })
  it('names the kind each announcement is', () => {
    expect(noticeKindOf('shared')).toBe('shared')
    expect(noticeKindOf('witnessed')).toBe('witnessed')
    expect(noticeKindOf('message')).toBe('comment')
    expect(noticeKindOf('spoken')).toBe('comment')
    expect(noticeKindOf('reacted')).toBe('reaction')
    expect(noticeKindOf('heart')).toBe('reaction')
    expect(noticeKindOf('tagged')).toBe('tagged')
  })
})

describe('the picture a notice shows', () => {
  const s = (o: Partial<Snap>): Snap => ({
    id: 's', by: 'a', caption: '', kind: 'photo', takenAt: 't', width: 1, height: 1,
    paths: { original: 'o', display: 'd', thumb: 'th' }, witnessedAt: null, hiddenAt: null, createdAt: 'c', ...o,
  })
  it('is a photo\'s thumbnail, a video\'s poster, and nothing for a voice note or a video with no poster', () => {
    expect(noticeImagePath(s({}))).toBe('th')
    expect(noticeImagePath(s({ kind: 'video', video: { path: 'v', posterPath: 'poster.jpg', durationSec: 1, contentType: 'video/mp4' } }))).toBe('poster.jpg')
    expect(noticeImagePath(s({ kind: 'video', video: { path: 'v', posterPath: null, durationSec: 1, contentType: 'video/mp4' } }))).toBeNull()
    expect(noticeImagePath(s({ kind: 'voice', paths: { original: '', display: '', thumb: '' } }))).toBeNull()
  })
})
