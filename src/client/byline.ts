import type { Member, MemberNames, Snap } from '../types.js'

/**
 * Who a snap is from, as its byline reads. A Pluma post is not from the person, so it names the Pluma:
 * "Your Pluma" on the member's own post, "<Name>'s Pluma" on anyone else's. A person's post reads "You"
 * or their name. A member with no name falls back to their key, as snapAlt does (#14).
 */
export function bylineLabel(snap: Pick<Snap, 'by' | 'origin'>, me: Member, names: MemberNames): string {
  const mine = snap.by === me
  const name = names[snap.by] ?? snap.by
  if (snap.origin === 'pluma') return mine ? 'Your Pluma' : `${name}'s Pluma`
  return mine ? 'You' : name
}
