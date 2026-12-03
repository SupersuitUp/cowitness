import { RuleError } from './errors.js'
import type { PlumaExtra, PlumaOf, Snap } from './types.js'

// Pluma moments, as rules. A pluma moment is filed by a member's Pluma through the app's pluma door; the server sets its
// origin from that door and key, never from the request. It never counts toward a streak, never waits in the witness
// queue, announces nothing when it is filed, and is never also-shared. `extra` is the app's own data, stored as sent.
export const PLUMA_KEY = /^[A-Za-z0-9_-]{1,64}$/
export const PLUMA_EXTRA_MAX_BYTES = 16_384

export const isPluma = (s: Pick<Snap, 'origin'>): boolean => s.origin === 'pluma'
export const plumaOf = <M extends string>(m: M): PlumaOf<M> => `${m}:pluma` as PlumaOf<M>

export function validateExtra(v: unknown): PlumaExtra {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new RuleError('extra must be an object', 400)
  const key = (v as { key?: unknown }).key
  if (typeof key !== 'string' || !PLUMA_KEY.test(key)) throw new RuleError('extra.key is letters, numbers, dashes and underscores, at most 64', 400)
  let json: string
  try { json = JSON.stringify(v) } catch { throw new RuleError('extra must be plain data that can be stored', 400) }
  if (new TextEncoder().encode(json).length > PLUMA_EXTRA_MAX_BYTES) throw new RuleError(`extra must be at most ${PLUMA_EXTRA_MAX_BYTES} bytes`, 400)
  return v as PlumaExtra
}

export const personMoments = <T extends Snap>(snaps: T[]): T[] => snaps.filter((s) => !isPluma(s))

// Applied to every read before any other rule: a superseded moment is gone for everyone, and a pluma moment is seen only
// by the app's viewers (all of the app's people when the app names none).
export const visibleMoments = <T extends Snap>(snaps: T[], m: string, viewers: ReadonlySet<string> | undefined): T[] =>
  snaps.filter((s) => !s.supersededBy && (!isPluma(s) || viewers === undefined || viewers.has(m)))

export const livePlumaByKey = <T extends Snap>(snaps: T[], m: string, key: string): T | undefined =>
  snaps.find((s) => isPluma(s) && s.by === m && !s.supersededBy && s.extra?.key === key)

export const answered = (s: Pick<Snap, 'comments' | 'reactions'>): boolean => (s.comments?.length ?? 0) > 0 || (s.reactions?.length ?? 0) > 0

export const sameFiling = (s: Pick<Snap, 'caption' | 'extra'>, caption: string, extra: PlumaExtra): boolean =>
  s.caption === caption && JSON.stringify(s.extra ?? null) === JSON.stringify(extra)
