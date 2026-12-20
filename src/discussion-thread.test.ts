import { DISCUSSION_EMOJIS } from './discussion.js'
import { isRuleError } from './errors.js'
import {
  DiscussionError, DISCUSSION_MESSAGE_MAX, DISCUSSION_MESSAGES_MAX, addVoiceMessage, applyDiscussionPatch, awaitingWord, discussionRecipients,
  canDeleteMessage, emptyDiscussion, messageIndex, parseDiscussionPatch, retryTranscript, settleTranscript,
} from './discussion-thread.js'
import type { Recording } from './types.js'

// Moved from the Cofounders template's discussion rules, then widened: any one emoji, ids on
// messages, kept voice with its transcript, and recipients for any group size.
const t = (n: number) => `2031-04-05T10:0${n}:00.000Z`
const err = (fn: () => unknown) => { try { fn() } catch (e) { return e as DiscussionError } throw new Error('expected a refusal') }

describe('a discussion under an item', () => {
  it('starts empty, and either person writes back, typed or spoken, in turn', () => {
    const d0 = emptyDiscussion('e1', t(0))
    expect(d0).toEqual({ itemId: 'e1', messages: [], reactions: [], lastBy: null, updatedAt: t(0) })
    const d1 = applyDiscussionPatch(d0, 'ada', { kind: 'reply', text: '  Was this the client dinner? ' }, t(1))
    const d2 = applyDiscussionPatch(d1, 'bo', { kind: 'reply', text: 'Yes, with the advisor', spoken: true }, t(2))
    expect(d2.messages).toEqual([
      { by: 'ada', text: 'Was this the client dinner?', at: t(1), reactions: [] },
      { by: 'bo', text: 'Yes, with the advisor', at: t(2), spoken: true, reactions: [] },
    ])
    expect(d2.lastBy).toBe('bo')
    expect(d2.updatedAt).toBe(t(2))
  })

  it('a reply may carry up to four pictures, with words or without, and an empty one is still refused', () => {
    const d = emptyDiscussion('e1', t(0))
    const im = (n: number) => ({ id: `im${n}`, width: 30, height: 40 })
    const reply = (images: unknown, text = '', id = 'm-picture01') => applyDiscussionPatch(d, 'ada', parseDiscussionPatch({ kind: 'reply', text, id, images }), t(1))
    expect(reply([im(1), { ...im(2), extra: 'dropped' }]).messages).toEqual([{ id: 'm-picture01', by: 'ada', text: '', at: t(1), images: [im(1), im(2)], reactions: [] }])
    expect(reply([im(1)], 'Here').messages[0]).toMatchObject({ text: 'Here', images: [im(1)] })
    expect(reply([], 'Here').messages[0]).not.toHaveProperty('images')
    for (const bad of [[], undefined, [im(1), im(1)], [1, 2, 3, 4, 5].map(im), 'im1', [{ id: '../x', width: 1, height: 1 }], [{ id: 'a', width: 0, height: 1 }]]) {
      const e = err(() => reply(bad))
      expect(isRuleError(e) && e.status).toBe(400)
    }
    // A resend after a lost answer is filed once; other pictures under that id are not this message.
    const sent = reply([im(1)])
    expect(applyDiscussionPatch(sent, 'ada', { kind: 'reply', text: '', id: 'm-picture01', images: [im(1)] }, t(2))).toBe(sent)
    expect(err(() => applyDiscussionPatch(sent, 'ada', { kind: 'reply', text: '', id: 'm-picture01', images: [im(2)] }, t(2))).status).toBe(409)
  })

  it('refuses empty, too long, and past the most one item holds', () => {
    const d = emptyDiscussion('e1', t(0))
    expect(err(() => applyDiscussionPatch(d, 'ada', { kind: 'reply', text: '  ' }, t(1))).status).toBe(400)
    expect(err(() => applyDiscussionPatch(d, 'ada', { kind: 'reply', text: 'x'.repeat(DISCUSSION_MESSAGE_MAX + 1) }, t(1))).status).toBe(400)
    const full = { ...d, messages: Array.from({ length: DISCUSSION_MESSAGES_MAX }, () => ({ by: 'ada', text: 'x', at: t(1), reactions: [] })) }
    expect(err(() => applyDiscussionPatch(full, 'bo', { kind: 'reply', text: 'one more' }, t(2))).message).toMatch(/as many messages/)
  })

  it('reacts on the item and on one message; a repeat changes nothing and value false takes it back', () => {
    let d = applyDiscussionPatch(emptyDiscussion('e1', t(0)), 'ada', { kind: 'reply', text: 'hi' }, t(1))
    d = applyDiscussionPatch(d, 'bo', { kind: 'react', emoji: '🔥', value: true }, t(2))
    expect(d.reactions).toEqual([{ by: 'bo', emoji: '🔥', at: t(2) }])
    const same = applyDiscussionPatch(d, 'bo', { kind: 'react', emoji: '🔥', value: true }, t(3))
    expect(same).toBe(d)
    d = applyDiscussionPatch(d, 'bo', { kind: 'react', emoji: '🙏', value: true, message: 0 }, t(4))
    expect(d.messages[0].reactions).toEqual([{ by: 'bo', emoji: '🙏', at: t(4) }])
    d = applyDiscussionPatch(d, 'bo', { kind: 'react', emoji: '🙏', value: false, message: 0 }, t(5))
    expect(d.messages[0].reactions).toEqual([])
    expect(err(() => applyDiscussionPatch(d, 'bo', { kind: 'react', emoji: '🔥', value: true, message: 1 }, t(6))).status).toBe(400)
    expect(err(() => applyDiscussionPatch(d, 'bo', { kind: 'react', emoji: '🔥', value: 'yes' }, t(6))).status).toBe(400)
  })

  it('accepts any one emoji, and refuses two, words, or nothing', () => {
    const d = applyDiscussionPatch(emptyDiscussion('e1', t(0)), 'bo', { kind: 'react', emoji: '🦄', value: true }, t(1))
    expect(d.reactions).toEqual([{ by: 'bo', emoji: '🦄', at: t(1) }])
    for (const emoji of ['🦄🦄', 'yes', '', 3]) {
      const e = err(() => applyDiscussionPatch(d, 'bo', { kind: 'react', emoji, value: true }, t(2)))
      expect(e.status).toBe(400)
      expect(e.message).toContain(DISCUSSION_EMOJIS[0])
    }
  })

  it('is a package refusal, so every route answers it in its own words', () => {
    expect(isRuleError(new DiscussionError('no', 409))).toBe(true)
    expect(new DiscussionError('no').status).toBe(400)
  })

  it('waits on whoever did not write the last message, until they write back or react to it', () => {
    let d = emptyDiscussion('e1', t(0))
    expect(awaitingWord(d, 'ada')).toBe(false)
    d = applyDiscussionPatch(d, 'ada', { kind: 'reply', text: 'Was this the client dinner?' }, t(1))
    expect([awaitingWord(d, 'ada'), awaitingWord(d, 'bo')]).toEqual([false, true])
    // A reaction on the item is not an answer to the message; one on the message is.
    d = applyDiscussionPatch(d, 'bo', { kind: 'react', emoji: '❤️', value: true }, t(2))
    expect(awaitingWord(d, 'bo')).toBe(true)
    const reacted = applyDiscussionPatch(d, 'bo', { kind: 'react', emoji: '🙏', value: true, message: 0 }, t(3))
    expect(awaitingWord(reacted, 'bo')).toBe(false)
    d = applyDiscussionPatch(d, 'bo', { kind: 'reply', text: 'Yes' }, t(4))
    expect([awaitingWord(d, 'ada'), awaitingWord(d, 'bo')]).toEqual([true, false])
  })

  it('reads a request body as a patch, and refuses anything else', () => {
    expect(parseDiscussionPatch({ kind: 'reply', text: 'hi', spoken: true })).toEqual({ kind: 'reply', text: 'hi', spoken: true })
    expect(parseDiscussionPatch({ kind: 'reply', text: 'hi', id: 'm-12345678' })).toEqual({ kind: 'reply', text: 'hi', id: 'm-12345678' })
    expect(parseDiscussionPatch({ kind: 'react', emoji: '🔥', value: true, message: 2 })).toEqual({ kind: 'react', emoji: '🔥', value: true, message: 2 })
    expect(parseDiscussionPatch({ kind: 'react', emoji: '🔥', value: true, message: 'm-12345678' })).toEqual({ kind: 'react', emoji: '🔥', value: true, message: 'm-12345678' })
    expect(err(() => parseDiscussionPatch({ kind: 'edit' })).status).toBe(400)
    expect(err(() => parseDiscussionPatch(null)).status).toBe(400)
  })
})

describe('message ids', () => {
  const ids = () => { let n = 0; return () => `m-generated${++n}` }

  it('gives a new message an id when the caller mints one, or keeps the one the phone sent', () => {
    let d = applyDiscussionPatch(emptyDiscussion('e1', t(0)), 'ada', { kind: 'reply', text: 'hi' }, t(1), ids())
    expect(d.messages[0].id).toBe('m-generated1')
    d = applyDiscussionPatch(d, 'bo', { kind: 'reply', text: 'hello', id: 'm-fromphone1' }, t(2), ids())
    expect(d.messages[1].id).toBe('m-fromphone1')
    expect(err(() => applyDiscussionPatch(d, 'bo', { kind: 'reply', text: 'x', id: '../bad' }, t(3))).status).toBe(400)
  })

  it('files a resent reply once: the same id, author and words change nothing; anything else under that id is a conflict', () => {
    const d = applyDiscussionPatch(emptyDiscussion('e1', t(0)), 'ada', { kind: 'reply', text: 'hi', id: 'm-fromphone1' }, t(1))
    expect(applyDiscussionPatch(d, 'ada', { kind: 'reply', text: ' hi ', id: 'm-fromphone1' }, t(2))).toBe(d)
    expect(err(() => applyDiscussionPatch(d, 'ada', { kind: 'reply', text: 'other', id: 'm-fromphone1' }, t(2))).status).toBe(409)
    expect(err(() => applyDiscussionPatch(d, 'bo', { kind: 'reply', text: 'hi', id: 'm-fromphone1' }, t(2))).status).toBe(409)
  })

  it('reacts to a message by its id as well as by its place', () => {
    let d = applyDiscussionPatch(emptyDiscussion('e1', t(0)), 'ada', { kind: 'reply', text: 'old one' }, t(1))
    d = applyDiscussionPatch(d, 'ada', { kind: 'reply', text: 'hi', id: 'm-fromphone1' }, t(2))
    expect([messageIndex(d, 'm-fromphone1'), messageIndex(d, 0), messageIndex(d, 'nope'), messageIndex(d, 7), messageIndex(d, 1.5), messageIndex(d, undefined)]).toEqual([1, 0, -1, -1, -1, -1])
    d = applyDiscussionPatch(d, 'bo', { kind: 'react', emoji: '👀', value: true, message: 'm-fromphone1' }, t(3))
    expect(d.messages[1].reactions).toEqual([{ by: 'bo', emoji: '👀', at: t(3) }])
    expect(err(() => applyDiscussionPatch(d, 'bo', { kind: 'react', emoji: '👀', value: true, message: 'nope' }, t(4))).status).toBe(400)
  })
})

describe('a kept voice reply', () => {
  const rec: Recording = { path: 'p/discussions-audio/sessions/e1/m-voice0001.m4a', contentType: 'audio/mp4', durationSec: 12, status: 'transcribing', startedAt: t(1) }
  const withVoice = () => addVoiceMessage(emptyDiscussion('e1', t(0)), 'ada', { id: 'm-voice0001', recording: rec }, t(1))

  it('is a message with no words yet, filed once per id', () => {
    const d = withVoice()
    expect(d.messages).toEqual([{ id: 'm-voice0001', by: 'ada', text: '', at: t(1), recording: rec, reactions: [] }])
    expect(d.lastBy).toBe('ada')
    expect(addVoiceMessage(d, 'ada', { id: 'm-voice0001', recording: rec }, t(2))).toBe(d)
    expect(err(() => addVoiceMessage(d, 'bo', { id: 'm-voice0001', recording: rec }, t(2))).status).toBe(409)
  })

  it('takes its transcript as its words, and can be reacted to while it waits', () => {
    let d = withVoice()
    d = applyDiscussionPatch(d, 'bo', { kind: 'react', emoji: '🤯', value: true, message: 'm-voice0001' }, t(2))
    d = settleTranscript(d, 'm-voice0001', { text: '  I said file it everywhere  ' })
    expect(d.messages[0]).toMatchObject({ text: 'I said file it everywhere', reactions: [{ by: 'bo', emoji: '🤯' }] })
    expect(d.messages[0].recording).toEqual({ path: rec.path, contentType: 'audio/mp4', durationSec: 12 })
  })

  it('keeps its audio when the words fail, with the reason; silence is said gently', () => {
    const failed = settleTranscript(withVoice(), 'm-voice0001', { failed: 'the service is down' })
    expect(failed.messages[0].recording).toMatchObject({ path: rec.path, status: 'failed', reason: 'the service is down' })
    const silent = settleTranscript(withVoice(), 'm-voice0001', { text: '   ' })
    expect(silent.messages[0].recording).toMatchObject({ status: 'failed', reason: 'nothing was heard in that recording' })
    expect(err(() => settleTranscript(withVoice(), 'm-other0001', { text: 'x' })).status).toBe(404)
  })

  it('is tried again only by its author, only once failed or stuck past two minutes', () => {
    const failed = settleTranscript(withVoice(), 'm-voice0001', { failed: 'down' })
    expect(err(() => retryTranscript(failed, 'm-voice0001', 'bo', t(3))).status).toBe(403)
    const again = retryTranscript(failed, 'm-voice0001', 'ada', t(3))
    expect(again.messages[0].recording).toEqual({ path: rec.path, contentType: 'audio/mp4', durationSec: 12, status: 'transcribing', startedAt: t(3) })
    // A live run is left alone; one stuck past 120 seconds may be tried again.
    expect(err(() => retryTranscript(withVoice(), 'm-voice0001', 'ada', '2031-04-05T10:02:00.000Z')).status).toBe(409)
    expect(retryTranscript(withVoice(), 'm-voice0001', 'ada', '2031-04-05T10:04:00.000Z').messages[0].recording?.startedAt).toBe('2031-04-05T10:04:00.000Z')
    const done = settleTranscript(withVoice(), 'm-voice0001', { text: 'words' })
    expect(err(() => retryTranscript(done, 'm-voice0001', 'ada', t(5))).status).toBe(409)
  })
})

describe('who is told', () => {
  let d = emptyDiscussion('e1', t(0))
  d = applyDiscussionPatch(d, 'ada', { kind: 'reply', text: 'one' }, t(1))
  d = applyDiscussionPatch(d, 'bo', { kind: 'reply', text: 'two' }, t(2))
  const everyone = ['ada', 'bo', 'cy', 'di'] as const

  it('a reply tells the owner and everyone who wrote before, never the one who wrote it', () => {
    expect(discussionRecipients(d, 'cy', { kind: 'reply' }, 'di', everyone).sort()).toEqual(['ada', 'bo', 'di'])
    expect(discussionRecipients(d, 'ada', { kind: 'reply' }, 'ada', everyone)).toEqual(['bo'])
  })
  it('a reaction on the item tells its owner; one on a message tells that message\'s author', () => {
    expect(discussionRecipients(d, 'cy', { kind: 'react' }, 'di', everyone)).toEqual(['di'])
    expect(discussionRecipients(d, 'cy', { kind: 'react', message: 1 }, 'di', everyone)).toEqual(['bo'])
    expect(discussionRecipients(d, 'bo', { kind: 'react', message: 1 }, 'di', everyone)).toEqual([])
    expect(discussionRecipients(d, 'di', { kind: 'react' }, 'di', everyone)).toEqual([])
  })
  it('with no owner, the item\'s audience stands in for one', () => {
    expect(discussionRecipients(d, 'cy', { kind: 'react' }, null, everyone).sort()).toEqual(['ada', 'bo', 'di'])
    expect(discussionRecipients(d, 'cy', { kind: 'reply' }, null, ['ada', 'cy']).sort()).toEqual(['ada', 'bo'])
  })
})

describe('deleting a voice note (the owner asked to be able to delete voice comments)', () => {
  const rec: Recording = { path: 'a/m.m4a', contentType: 'audio/mp4', durationSec: 3 }
  const two = () => {
    const d = addVoiceMessage(emptyDiscussion('e1', t(0)), 'ada', { id: 'm-voice0001', recording: rec, text: 'said and written' }, t(1))
    return applyDiscussionPatch(d, 'bo', { kind: 'reply', text: 'typed back', id: 'm-typed0001' }, t(2))
  }

  it('its author deletes it, words and all; the last writer is whoever wrote last of what is left', () => {
    const d = applyDiscussionPatch(two(), 'ada', { kind: 'delete', message: 'm-voice0001' }, t(3))
    expect(d.messages.map((x) => x.id)).toEqual(['m-typed0001'])
    expect(d.lastBy).toBe('bo')
    expect(d.updatedAt).toBe(t(3))
    // A resend after a lost answer: already gone, nothing changes.
    expect(applyDiscussionPatch(d, 'ada', { kind: 'delete', message: 'm-voice0001' }, t(4))).toBe(d)
  })

  it('nobody else can delete it, and a typed message is not a voice note', () => {
    expect(err(() => applyDiscussionPatch(two(), 'bo', { kind: 'delete', message: 'm-voice0001' }, t(3))).status).toBe(403)
    expect(err(() => applyDiscussionPatch(two(), 'bo', { kind: 'delete', message: 'm-typed0001' }, t(3))).message).toMatch(/voice note/)
    expect(canDeleteMessage(two().messages[0], 'ada')).toBe(true)
    expect(canDeleteMessage(two().messages[0], 'bo')).toBe(false)
  })

  it('a transcript arriving after the delete writes nothing anywhere', () => {
    const d = applyDiscussionPatch(two(), 'ada', { kind: 'delete', message: 'm-voice0001' }, t(3))
    expect(() => settleTranscript(d, 'm-voice0001', { text: 'late words' })).toThrow(/not here/)
  })

  it('reads a delete from a request body', () => {
    expect(parseDiscussionPatch({ kind: 'delete', message: 'm-voice0001' })).toEqual({ kind: 'delete', message: 'm-voice0001' })
  })
})
