import { snapDiscussion } from './snap-discussion.js'
import { applyDiscussionPatch } from './discussion-thread.js'
import type { Snap } from './types.js'

// A moment's old conversation, read once into the shared discussion: nothing a comment held is lost,
// a discarded voice note stays out, and old hearts become ❤️ marks.
const t = (n: number) => `2031-04-05T10:0${n}:00.000Z`
const snap = (over: Partial<Snap> = {}): Snap => ({
  id: 's1', by: 'ana', caption: 'Lunch', kind: 'photo', takenAt: t(0), width: 1, height: 1,
  paths: { original: 'o', display: 'd', thumb: 'th' }, witnessedAt: null, hiddenAt: null, createdAt: t(0), ...over,
})

describe('snapDiscussion: a moment\'s conversation as the shared discussion', () => {
  it('has nothing to carry over for a moment nobody answered or reacted to', () => {
    expect(snapDiscussion(snap())).toBeNull()
    expect(snapDiscussion(snap({ comments: [], reactions: [] }))).toBeNull()
    // Only a discarded voice note: nothing left to carry.
    expect(snapDiscussion(snap({ comments: [{ id: 'c-gone-001', by: 'ben', text: '', at: t(1), discardedAt: t(2), recording: { path: 'a', contentType: 'audio/mp4', durationSec: 2 } }] }))).toBeNull()
  })

  it('keeps every comment, its id, words, recording, quote and pictures, and drops discarded ones', () => {
    const rec = { path: 'p/snaps-audio/s1/c-voice-01.m4a', contentType: 'audio/mp4', durationSec: 4, peaks: [0.1, 0.5] }
    const d = snapDiscussion(snap({
      comments: [
        { id: 'c-first-001', by: 'ben', text: 'Where is this?', at: t(1), quote: 'Lunch', images: [{ id: 'i1', width: 2, height: 3 }] },
        { id: 'c-gone-0001', by: 'ana', text: '', at: t(2), discardedAt: t(3), recording: rec },
        { id: 'c-voice-001', by: 'ana', text: 'The corner place', at: t(4), recording: rec },
      ],
    }))!
    expect(d).toEqual({
      itemId: 's1',
      messages: [
        { id: 'c-first-001', by: 'ben', text: 'Where is this?', at: t(1), quote: 'Lunch', images: [{ id: 'i1', width: 2, height: 3 }], reactions: [] },
        { id: 'c-voice-001', by: 'ana', text: 'The corner place', at: t(4), recording: rec, reactions: [] },
      ],
      reactions: [],
      lastBy: 'ana',
      updatedAt: t(4),
    })
    // Never an undefined value: Firestore refuses one.
    expect(JSON.stringify(d)).not.toContain('undefined')
    for (const m of d.messages) expect(Object.values(m).every((v) => v !== undefined)).toBe(true)
  })

  it('turns old hearts into ❤️ marks beside the emoji reactions, once per person, and carries the moment\'s own reactions', () => {
    const d = snapDiscussion(snap({
      reactions: [{ by: 'ben', emoji: '🔥', at: t(1) }],
      comments: [{
        id: 'c-first-001', by: 'ben', text: 'Look', at: t(2),
        hearts: { ana: t(5), cy: t(3) },
        reactions: [{ by: 'ana', emoji: '❤️', at: t(6) }, { by: 'ana', emoji: '😂', at: t(7) }],
      }],
    }))!
    expect(d.reactions).toEqual([{ by: 'ben', emoji: '🔥', at: t(1) }])
    expect(d.messages[0].reactions).toEqual([
      { by: 'cy', emoji: '❤️', at: t(3) },
      { by: 'ana', emoji: '❤️', at: t(5) },
      { by: 'ana', emoji: '😂', at: t(7) },
    ])
    // The latest thing that happened anywhere in it.
    expect(d.updatedAt).toBe(t(7))
    expect(d.lastBy).toBe('ben')
  })

  it('carries a moment with reactions and no comments, with nobody yet to answer', () => {
    const d = snapDiscussion(snap({ reactions: [{ by: 'ben', emoji: '🙏', at: t(2) }] }))!
    expect(d).toEqual({ itemId: 's1', messages: [], reactions: [{ by: 'ben', emoji: '🙏', at: t(2) }], lastBy: null, updatedAt: t(2) })
  })

  it('is a discussion the shared rules keep working on: a reaction by the old comment id, and a reply', () => {
    const d = snapDiscussion(snap({ comments: [{ id: 'c-first-001', by: 'ben', text: 'Look', at: t(1) }] }))!
    const d1 = applyDiscussionPatch(d, 'ana', { kind: 'react', emoji: '🔥', value: true, message: 'c-first-001' }, t(2))
    expect(d1.messages[0].reactions).toEqual([{ by: 'ana', emoji: '🔥', at: t(2) }])
    const d2 = applyDiscussionPatch(d1, 'ana', { kind: 'reply', text: 'Nice', id: 'm-reply-0001' }, t(3))
    expect(d2.messages.map((x) => x.id)).toEqual(['c-first-001', 'm-reply-0001'])
    expect(d2.lastBy).toBe('ana')
  })
})
