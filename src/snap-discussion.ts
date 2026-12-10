import { commentMarks } from './snap-rules.js'
import type { Discussion, Mark, Message } from './discussion-thread.js'
import type { Comment, Snap } from './types.js'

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
