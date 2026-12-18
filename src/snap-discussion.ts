import { RuleError } from './errors.js'
import { commentMarks } from './snap-rules.js'
import type { Discussion, Mark, Message } from './discussion-thread.js'
import type { Comment, Snap, SnapPatch } from './types.js'

// A MOMENT'S CONVERSATION AS THE SHARED DISCUSSION. A snap kept its conversation on its own record:
// `comments`, each with old `hearts` and newer emoji `reactions`, and the snap's own `reactions`.
// The shared discussion (discussion-thread.ts) is the one conversation for a shared item. This reads
// the old one into it, losing nothing a comment held, so an app can point a moments tile at the
// shared discussion and seed each moment on its first read (`snapDiscussionSeed` in the server entry).
// Pure, and read-only on the snap: the snap record is never rewritten, so turning this off again
// leaves every old comment where it was.

const marks = (xs: readonly { by: string; emoji: string; at: string }[]): Mark[] => xs.map(({ by, emoji, at }) => ({ by, emoji, at }))

/** One comment as a message: id, words, voice note, quote and pictures kept, hearts read as ❤️ marks. */
function commentMessage(c: Comment): Message {
  return {
    id: c.id, by: c.by, text: c.text ?? '', at: c.at,
    ...(c.recording ? { recording: c.recording } : {}),
    ...(typeof c.quote === 'string' && c.quote ? { quote: c.quote } : {}),
    ...(c.images?.length ? { images: c.images } : {}),
    reactions: marks(commentMarks(c)),
  }
}

/**
 * A snap's conversation as a discussion, or null when it has nothing to carry over (no comment still
 * in the conversation and no reaction), so a quiet moment starts empty and writes nothing. A comment
 * its author discarded stays out, as it is out of the snap's own view.
 */
export function snapDiscussion(snap: Pick<Snap, 'id' | 'comments' | 'reactions'>): Discussion | null {
  const messages = (snap.comments ?? []).filter((c) => !c.discardedAt).map(commentMessage)
  const reactions = marks(snap.reactions ?? [])
  if (!messages.length && !reactions.length) return null
  // The latest thing that happened anywhere in it, so it sorts where the old conversation did.
  const times = [...messages.flatMap((m) => [m.at, ...m.reactions.map((r) => r.at)]), ...reactions.map((r) => r.at)]
  const updatedAt = times.reduce((a, b) => (b > a ? b : a))
  return { itemId: snap.id, messages, reactions, lastBy: messages.at(-1)?.by ?? null, updatedAt }
}

// THE OTHER WAY ROUND, for the sharedDiscussion option: everything that reads a moment's conversation (the tile's
// counts, the new dot, the receipts, a witness session's reactions) reads `comments` and `reactions` off the moment.
// With the option on, the moment a reader is handed has those two filled from its discussion, so no reader is written
// twice and none can read the old copy. Only what is handed out is filled; the stored record is never written so.

/** A discussion's messages in the shape the moment readers take. */
export function discussionComments<M extends string>(d: Pick<Discussion, 'messages'>): Comment<M>[] {
  return d.messages.map((x, i) => ({
    id: x.id ?? String(i), by: x.by as M, text: x.text, at: x.at,
    ...(x.recording ? { recording: x.recording } : {}),
    ...(x.quote ? { quote: x.quote } : {}),
    ...(x.images?.length ? { images: x.images } : {}),
    ...(x.reactions?.length ? { reactions: x.reactions as Comment<M>['reactions'] } : {}),
  }))
}

/** The moment with its conversation read from `d`. With none stored yet (null), its own old one, as the seed will move it. */
export function withDiscussion<M extends string, S extends Pick<Snap<M>, 'id' | 'comments' | 'reactions'>>(s: S, d: Discussion | null): S {
  const talk = d ?? snapDiscussion(s)
  const { comments: _comments, reactions: _reactions, ...rest } = s
  if (!talk) return rest as unknown as S
  return {
    ...rest,
    ...(talk.messages.length ? { comments: discussionComments<M>(talk) } : {}),
    ...(talk.reactions.length ? { reactions: talk.reactions } : {}),
  } as unknown as S
}

const OLD_CONVERSATION: ReadonlySet<SnapPatch['kind']> = new Set(['comment', 'comment-heart', 'comment-reaction', 'discard-reaction'])

/**
 * With sharedDiscussion on, a change to the old comments is refused before anything is written, so a page opened before
 * the option was turned on cannot leave words where nobody will read them.
 */
export function refuseOldConversation(kind: SnapPatch['kind']): void {
  if (OLD_CONVERSATION.has(kind)) throw new RuleError('This conversation has moved. Open the moment again to reply.', 409)
}
