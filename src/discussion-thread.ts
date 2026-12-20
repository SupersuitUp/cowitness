import { DISCUSSION_EMOJIS, isSingleEmoji, setEmojiReaction } from './discussion.js'
import { RuleError } from './errors.js'
import { NOTHING_HEARD, validateCommentImages } from './shared-rules.js'
import type { CommentImage, Recording } from './types.js'

// A DISCUSSION: the conversation under one shared item of a tile (a simulation, a bio, an expense, a
// day), between everyone who sees it. Anyone who sees it writes back, typed, spoken and read over
// (`spoken`), or as a kept voice note whose transcript becomes its words, and reacts with any one
// emoji on the item and on each message. Pure: whether a person sees the item is the host's
// question, asked before anything here. Moved from the Cofounders template, where it served two
// people, and widened to any group.

/** One emoji mark. Any one emoji; the six in DISCUSSION_EMOJIS are the quick picks. */
export interface Mark { by: string; emoji: string; at: string }
/**
 * One message under the item. `id` is absent only on messages written before ids existed.
 * `spoken`: its words came from a recording the writer read over before sending.
 * `recording`: a kept voice note; `text` is its transcript once it arrives.
 * `images`: pictures sent with it, at most four, or carried over from a moment's old comment (snapDiscussion).
 * `quote`: carried over from an old comment only. No patch writes it; it is read and drawn.
 */
export interface Message {
  id?: string; by: string; text: string; at: string; spoken?: true; recording?: Recording
  quote?: string; images?: CommentImage[]
  reactions: Mark[]
}

export interface Discussion {
  /** The item it is under: its id in its own tile. */
  itemId: string
  messages: Message[]
  /** Marks on the item itself. */
  reactions: Mark[]
  /** Who wrote the last message, or null before any: what Waiting on you reads without loading every message. */
  lastBy: string | null
  updatedAt: string
}

/**
 * What a person may do under an item. Each kind is checked by applyDiscussionPatch, never by the caller.
 * `message` is a message's place (a number, from links made before ids) or its id.
 */
export type DiscussionPatch =
  | { kind: 'reply'; text: unknown; spoken?: unknown; id?: unknown; /** Pictures already uploaded (CommentImage[]), at most four. */ images?: unknown }
  | { kind: 'react'; emoji: unknown; value: unknown; message?: unknown }
  /** Delete one of your own voice notes, words and all. Its bytes stay in storage. */
  | { kind: 'delete'; message: unknown }

/** A refusal a person is told about, with its status. A RuleError, so every route answers it in its own words. */
export class DiscussionError extends RuleError {
  constructor(message: string, public status: 400 | 403 | 404 | 409 = 400) { super(message, status) }
}

export const DISCUSSION_MESSAGE_MAX = 4_000
/** The most levels a voice note's waveform keeps. */
export const VOICE_PEAKS_MAX = 64

/** A waveform sent with a voice note: a list of up to 64 levels, each 0 to 1, kept to two places. Absent stays absent. */
export function voicePeaks(v: unknown): number[] | undefined {
  if (v === undefined || v === null) return undefined
  if (!Array.isArray(v) || v.length > VOICE_PEAKS_MAX || v.some((x) => typeof x !== 'number' || !Number.isFinite(x) || x < 0 || x > 1)) {
    throw new DiscussionError(`peaks must be a list of up to ${VOICE_PEAKS_MAX} levels from 0 to 1`, 400)
  }
  return (v as number[]).map((x) => Math.round(x * 100) / 100)
}

/** Words sent with a voice note, already read over on the phone. Blank means none: the transcriber writes them. */
export function voiceWords(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'string') throw new DiscussionError('text must be words', 400)
  const words = v.trim()
  if (words.length > DISCUSSION_MESSAGE_MAX) throw new DiscussionError(`a message can be at most ${DISCUSSION_MESSAGE_MAX} characters`, 400)
  return words || undefined
}
/** The most messages one item holds: one stored record, which must stay small. */
export const DISCUSSION_MESSAGES_MAX = 300
/** A transcription still running after this long was stopped mid-run, and its author may try again. */
const RETRY_STALE_MS = 120_000
const MESSAGE_ID = /^[A-Za-z0-9_-]{8,64}$/

export const emptyDiscussion = (itemId: string, now: string): Discussion => ({ itemId, messages: [], reactions: [], lastBy: null, updatedAt: now })

/** The last message is someone else's and this person has neither written back nor reacted to it. */
export function awaitingWord(d: Pick<Discussion, 'messages'>, m: string): boolean {
  const last = d.messages.at(-1)
  return !!last && last.by !== m && !(last.reactions ?? []).some((x) => x.by === m)
}

/** A request body as a patch: only the two kinds a person may send. */
export function parseDiscussionPatch(body: unknown): DiscussionPatch {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  if (b.kind === 'reply') return { kind: 'reply', text: b.text, ...(b.spoken === undefined ? {} : { spoken: b.spoken }), ...(b.id === undefined ? {} : { id: b.id }), ...(b.images === undefined ? {} : { images: b.images }) }
  if (b.kind === 'react') return { kind: 'react', emoji: b.emoji, value: b.value, ...(b.message === undefined ? {} : { message: b.message }) }
  if (b.kind === 'delete') return { kind: 'delete', message: b.message }
  throw new DiscussionError('say what to do: kind reply, react or delete', 400)
}

/** Where a message is, by its place or its id; -1 when it is not here. */
export function messageIndex(d: Pick<Discussion, 'messages'>, at: unknown): number {
  if (typeof at === 'number') return Number.isInteger(at) && at >= 0 && at < d.messages.length ? at : -1
  if (typeof at === 'string' && at) return d.messages.findIndex((x) => x.id === at)
  return -1
}

function messageId(v: unknown): string {
  if (typeof v !== 'string' || !MESSAGE_ID.test(v)) throw new DiscussionError('a message id is 8 to 64 letters, numbers, - or _', 400)
  return v
}

const pictureIds = (images?: readonly CommentImage[]): string => (images ?? []).map((x) => x.id).join(' ')

function roomFor(d: Discussion): void {
  if (d.messages.length >= DISCUSSION_MESSAGES_MAX) throw new DiscussionError('this has as many messages as it can hold; carry on somewhere new', 400)
}

/**
 * One change by one member. Returns the discussion as it becomes, the SAME object when nothing changed.
 * `newId` mints the id of a new message the phone sent none for; without it such a message has no id.
 */
export function applyDiscussionPatch(d: Discussion, m: string, p: DiscussionPatch, now: string, newId?: () => string): Discussion {
  if (p.kind === 'reply') {
    // Pictures by the same rule a snap's comments always had: at most four, each a safe id and a real size.
    const images = validateCommentImages(p.images)
    if (typeof p.text !== 'string' || (!p.text.trim() && !images?.length)) throw new DiscussionError('a message cannot be empty', 400)
    const text = p.text.trim()
    if (text.length > DISCUSSION_MESSAGE_MAX) throw new DiscussionError(`a message must be at most ${DISCUSSION_MESSAGE_MAX} characters`, 400)
    const id = p.id === undefined ? newId?.() : messageId(p.id)
    // A resend after a lost answer carries the same id: filed once. Anything else under that id is not this message.
    const there = id === undefined ? undefined : d.messages.find((x) => x.id === id)
    if (there) {
      if (there.by === m && there.text === text && pictureIds(there.images) === pictureIds(images)) return d
      throw new DiscussionError('that message id was already used', 409)
    }
    roomFor(d)
    const msg: Message = { ...(id === undefined ? {} : { id }), by: m, text, at: now, ...(p.spoken === true ? { spoken: true as const } : {}), ...(images?.length ? { images } : {}), reactions: [] }
    return { ...d, messages: [...d.messages, msg], lastBy: m, updatedAt: now }
  }
  if (p.kind === 'react') {
    if (!isSingleEmoji(p.emoji)) throw new DiscussionError(`react with one emoji, such as ${DISCUSSION_EMOJIS.join(' ')}`, 400)
    if (typeof p.value !== 'boolean') throw new DiscussionError('say whether the reaction is on or off: value', 400)
    const mark: Mark = { by: m, emoji: p.emoji, at: now }
    if (p.message === undefined) {
      const { reactions, changed } = setEmojiReaction(d.reactions, mark, p.value)
      return changed ? { ...d, reactions, updatedAt: now } : d
    }
    const at = messageIndex(d, p.message)
    if (at < 0) throw new DiscussionError('that message is not here', 400)
    const { reactions, changed } = setEmojiReaction(d.messages[at].reactions ?? [], mark, p.value)
    return changed ? { ...d, messages: d.messages.map((x, i) => (i === at ? { ...x, reactions } : x)), updatedAt: now } : d
  }
  if (p.kind === 'delete') {
    const at = typeof p.message === 'string' ? messageIndex(d, p.message) : -1
    // Gone already: a resend after a lost answer changes nothing.
    if (at < 0) return d
    const x = d.messages[at]
    if (!canDeleteMessage(x, m)) throw new DiscussionError(x.by === m ? 'only a voice note can be deleted' : 'only the person who recorded it can delete it', 403)
    const messages = d.messages.filter((_, i) => i !== at)
    return { ...d, messages, lastBy: messages.at(-1)?.by ?? null, updatedAt: now }
  }
  throw new DiscussionError('say what to do: kind reply, react or delete', 400)
}

/** Whether `m` may delete this message: their own voice note, at any time. A running transcription
 *  for it then finds nothing to write to and writes nothing. */
export const canDeleteMessage = (x: Message, m: string): boolean => x.by === m && !!x.recording && !!x.id

/** A kept voice note, filed as a message whose words arrive later (or with them, when the person sent words they
 *  read over with it). Once per id: a resend changes nothing. */
export function addVoiceMessage(d: Discussion, m: string, msg: { id: string; recording: Recording; text?: string }, now: string): Discussion {
  const id = messageId(msg.id)
  const there = d.messages.find((x) => x.id === id)
  if (there) {
    if (there.by === m) return d
    throw new DiscussionError('that message id was already used', 409)
  }
  roomFor(d)
  return { ...d, messages: [...d.messages, { id, by: m, text: msg.text ?? '', at: now, recording: msg.recording, reactions: [] }], lastBy: m, updatedAt: now }
}

// The recording without any transcript state. The keys are dropped, never set to undefined,
// because Firestore refuses an undefined value.
function settled(r: Recording): Recording {
  const { status: _status, reason: _reason, startedAt: _startedAt, ...rest } = r
  return rest
}

function onVoice(d: Discussion, id: string, change: (x: Message & { recording: Recording }) => Message): Discussion {
  const at = d.messages.findIndex((x) => x.id === id && !!x.recording)
  if (at < 0) throw new DiscussionError('that voice note is not here', 404)
  return { ...d, messages: d.messages.map((x, i) => (i === at ? change(x as Message & { recording: Recording }) : x)) }
}

/** What the transcriber made of a voice note: its words, or why there are none. The audio stays either way. */
export function settleTranscript(d: Discussion, messageId: string, out: { text: string } | { failed: string }): Discussion {
  if ('text' in out) {
    const words = out.text.trim().slice(0, DISCUSSION_MESSAGE_MAX)
    if (words) return onVoice(d, messageId, (x) => ({ ...x, text: words, recording: settled(x.recording) }))
    return settleTranscript(d, messageId, { failed: NOTHING_HEARD })
  }
  return onVoice(d, messageId, (x) => ({ ...x, recording: { ...settled(x.recording), status: 'failed', reason: out.failed } }))
}

/** Try again: only the note's author, only once it failed or its run has been stuck past two minutes. */
export function retryTranscript(d: Discussion, messageId: string, m: string, now: string): Discussion {
  return onVoice(d, messageId, (x) => {
    if (x.by !== m) throw new DiscussionError('only the person who recorded it can try again', 403)
    const r = x.recording
    const stuck = r.status === 'transcribing' && Date.parse(now) - Date.parse(r.startedAt ?? x.at) > RETRY_STALE_MS
    if (r.status !== 'failed' && !stuck) {
      throw new DiscussionError(r.status === 'transcribing' ? 'still writing down what was said' : 'this one is already written down', 409)
    }
    return { ...x, recording: { ...settled(r), status: 'transcribing', startedAt: now } }
  })
}

/**
 * Who is told about one change, never the person who made it. A reply: the item's owner and everyone
 * who wrote before. A reaction on the item: its owner. A reaction on a message: that message's author.
 * With no owner, the item's audience stands in for one.
 */
export function discussionRecipients(
  d: Pick<Discussion, 'messages'>, actor: string, p: { kind: 'reply' } | { kind: 'react'; message?: number },
  owner: string | null, audience: readonly string[],
): string[] {
  const base = owner !== null ? [owner] : [...audience]
  let to: string[]
  if (p.kind === 'reply') to = [...base, ...d.messages.map((x) => x.by)]
  else if (p.message === undefined) to = base
  else to = d.messages[p.message] ? [d.messages[p.message].by] : []
  return [...new Set(to)].filter((x) => x !== actor)
}
