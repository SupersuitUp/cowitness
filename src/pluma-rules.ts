import { RuleError } from './errors.js'
import type { CaptionLink } from './caption-links.js'
import type { PlumaItem } from './server/host.js'
import type { PlumaExtra, PlumaOf, Snap } from './types.js'

// Pluma moments, as rules. A pluma moment is filed by a member's Pluma through the app's pluma door; the server sets its
// origin from that door and key, never from the request. It waits in the witness queue of each person who may see it
// and is witnessed and shelved like any post, but it never counts toward a streak, announces nothing when it is filed,
// and is never also-shared. `extra` is the app's own data, stored as sent.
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

export const sameFiling = (s: Pick<Snap, 'caption' | 'extra' | 'captionLinks'>, caption: string, extra: PlumaExtra, links: CaptionLink[] = []): boolean =>
  s.caption === caption && JSON.stringify(s.extra ?? null) === JSON.stringify(extra) && JSON.stringify(s.captionLinks ?? []) === JSON.stringify(links)

export const PLUMA_ITEMS_MAX = 10
// A snap of several pictures and clips: the main one plus up to nine more, one carousel. The extras are read item by item
// as a Pluma post's items are; the main id may not appear among them.
export const SNAP_ITEMS_MAX = PLUMA_ITEMS_MAX
export function parseMoreItems(raw: unknown, mainId: string): PlumaItem[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw) || raw.length > SNAP_ITEMS_MAX - 1) throw new RuleError(`a snap holds at most ${SNAP_ITEMS_MAX} pictures and clips`, 400)
  if (raw.length === 0) return []
  const items = parsePlumaItems({ items: raw })
  if (items.some((it) => it.photoId === mainId)) throw new RuleError('each photoId may be filed once', 400)
  return items
}
export function parsePlumaItems(body: { items?: unknown; kind?: unknown; photoId?: unknown; clientTakenAt?: unknown; meta?: unknown }): PlumaItem[] {
  const raw = body.items === undefined ? [{ kind: body.kind, photoId: body.photoId, clientTakenAt: body.clientTakenAt, meta: body.meta }] : body.items
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > PLUMA_ITEMS_MAX) throw new RuleError(`items must be a list of 1 to ${PLUMA_ITEMS_MAX}`, 400)
  const seen = new Set<string>()
  return raw.map((r, i) => {
    const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>
    if (o.kind !== 'photo' && o.kind !== 'video') throw new RuleError(`item ${i + 1}: kind must be photo or video`, 400)
    if (typeof o.photoId !== 'string' || !o.photoId) throw new RuleError(`item ${i + 1}: photoId is required`, 400)
    if (seen.has(o.photoId)) throw new RuleError('each photoId may be filed once', 400)
    seen.add(o.photoId)
    const item: PlumaItem = { kind: o.kind, photoId: o.photoId }
    if (typeof o.clientTakenAt === 'string') item.clientTakenAt = o.clientTakenAt
    if (o.kind === 'video') {
      const m = (o.meta && typeof o.meta === 'object' ? o.meta : {}) as Record<string, unknown>
      if (![m.durationSec, m.width, m.height].every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)) throw new RuleError(`item ${i + 1}: a video needs durationSec, width and height`, 400)
      item.meta = { durationSec: m.durationSec as number, width: m.width as number, height: m.height as number, ...(typeof m.takenAt === 'string' ? { takenAt: m.takenAt } : {}) }
    }
    return item
  })
}
