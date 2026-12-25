import type { MemberNames, Snap } from '../types.js'

// Screen readers cut long alt text badly; 120 characters keeps a whole thought and stays short.
export const ALT_MAX = 120

/**
 * The alt text for a snap's picture. A person's own snap is "Moment from <Name>". A Pluma post is not
 * from the person, so it reads its caption (one line, cut at a word), or "Picture from <Name>'s Pluma"
 * when it has none.
 */
export function snapAlt(snap: Pick<Snap, 'by' | 'caption' | 'origin'>, names: MemberNames): string {
  const name = names[snap.by] ?? snap.by
  if (snap.origin !== 'pluma') return `Moment from ${name}`
  const caption = (snap.caption ?? '').replace(/\s+/g, ' ').trim()
  if (!caption) return `Picture from ${name}'s Pluma`
  if (caption.length <= ALT_MAX) return caption
  const cut = caption.slice(0, ALT_MAX - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > ALT_MAX / 2 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?-]+$/, '')}…`
}
