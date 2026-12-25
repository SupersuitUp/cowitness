import { faceTones } from '@supersuit/components/face'
import type { MemberNames } from '../types.js'

// The other person in an each-other Cowitness, from the names the screen was handed by the server.
export const otherIn = (names: MemberNames, me: string): string => Object.keys(names).find((k) => k !== me) ?? me

/** One person as the library's face draws them. */
export const faceOf = (names: MemberNames, id: string) => ({ id, name: names[id] ?? id })

/** Everyone's colour, worked out from everyone, so no two people in the app share one. */
export const tonesOf = (names: MemberNames): Record<string, number> => faceTones(Object.keys(names))

/** "Ana", "Ana and Ben", "Ana, Ben and Cy". Past `most`, the rest are a number: "Ana, Ben and 3 others". */
export function listOf(xs: readonly string[], most = xs.length): string {
  if (xs.length > most) return `${xs.slice(0, most - 1).join(', ')} and ${xs.length - most + 1} others`
  return xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`
}
