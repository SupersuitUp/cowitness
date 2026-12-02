import type { Comment, EmojiReaction, MemberNames, Snap } from './types.js'

// The `receipts` option: what the snap page tells people about who saw it and who reacted.

// One witness and when they saw it. `by` is null when the record cannot say who (an each-other
// snap among three or more, which keeps only the first seen).
export interface SeenEntry { by: string | null; at: string }

// Who witnessed a snap, first seen first. Each witness's own seen where the record has them; else
// the one receipt, named only when there is exactly one other person it can have been.
export function seenList(s: Pick<Snap, 'by' | 'witnessedAt' | 'witnessedBy'>, names: MemberNames): SeenEntry[] {
  if (s.witnessedBy) {
    return Object.entries(s.witnessedBy)
      .filter((e): e is [string, string] => typeof e[1] === 'string')
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([by, at]) => ({ by, at }))
  }
  if (!s.witnessedAt) return []
  const others = Object.keys(names).filter((k) => k !== s.by)
  return [{ by: others.length === 1 ? others[0] : null, at: s.witnessedAt }]
}

// Each emoji with the people who gave it, in the order each emoji was first used.
export function reactionsByEmoji(reactions: readonly EmojiReaction[] | undefined): { emoji: string; by: string[] }[] {
  const out: { emoji: string; by: string[] }[] = []
  for (const r of reactions ?? []) {
    const row = out.find((x) => x.emoji === r.emoji)
    if (!row) out.push({ emoji: r.emoji, by: [r.by] })
    else if (!row.by.includes(r.by)) row.by.push(r.by)
  }
  return out
}

// Everyone who left a spoken reaction, once each, in the order they first spoke. A reaction its
// author removed is not counted.
export function spokenBy(comments: readonly Comment[] | undefined): string[] {
  const out: string[] = []
  for (const c of comments ?? []) if (c.recording && !c.discardedAt && !out.includes(c.by)) out.push(c.by)
  return out
}

// The copy of a snap a person's phone is sent. Who witnessed it is the sharer's to know: anyone
// else is sent only their own seen, which their phone needs to know it has seen it.
export function viewerCopy<T extends Pick<Snap, 'by' | 'witnessedBy'>>(s: T, m: string): T {
  if (!s.witnessedBy || s.by === m) return s
  const own = s.witnessedBy[m]
  return { ...s, witnessedBy: own === undefined ? {} : { [m]: own } }
}
