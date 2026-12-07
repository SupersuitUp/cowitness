import { RuleError, parseCommentHeart, parseCommentBody, validateVideoDims, localTakenAt } from '../shared-rules.js'
import type { SnapPatch } from '../types.js'
import type { PlumaItem } from './host.js'
import { parseMoreItems } from '../pluma-rules.js'

const id = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || !v) throw new RuleError(`${name} is required`, 400)
  return v
}

// The extra pictures and clips of a carousel snap, when there are any. Absent or empty: no `more` key at all.
const moreOf = (b: Record<string, unknown>, photoId: string): { more?: PlumaItem[] } => {
  const more = parseMoreItems(b.more, photoId)
  // Each extra clip's meta is checked as the person's own video door checks the main one.
  for (const it of more) {
    if (it.kind !== 'video' || !it.meta) continue
    const takenAt = localTakenAt(it.meta.takenAt ?? it.clientTakenAt)
    it.meta = { ...validateVideoDims(it.meta), ...(takenAt ? { takenAt } : {}) }
  }
  return more.length ? { more } : {}
}

// The caption is passed through untouched; validateCaption in the store is its one judge.
export function parseSnapPhotoBody(body: unknown): { photoId: string; caption?: unknown; clientTakenAt?: string; justUs?: unknown; tags?: unknown; more?: PlumaItem[] } {
  const b = (body ?? {}) as Record<string, unknown>
  const photoId = id(b.photoId, 'photoId')
  return {
    photoId,
    caption: b.caption,
    clientTakenAt: typeof b.clientTakenAt === 'string' ? b.clientTakenAt : undefined,
    ...('justUs' in b ? { justUs: b.justUs } : {}), ...('tags' in b ? { tags: b.tags } : {}),
    ...moreOf(b, photoId),
  }
}

export function parseSnapVideoBody(body: unknown): {
  photoId: string; caption?: unknown; meta: { durationSec: number; width: number; height: number; takenAt?: string }
  justUs?: unknown; tags?: unknown; more?: PlumaItem[]
} {
  const b = (body ?? {}) as Record<string, unknown>
  const photoId = id(b.photoId, 'photoId')
  const dims = validateVideoDims({ durationSec: b.durationSec, width: b.width, height: b.height })
  return { photoId, caption: b.caption, meta: { ...dims, takenAt: localTakenAt(b.takenAt) }, ...('justUs' in b ? { justUs: b.justUs } : {}), ...('tags' in b ? { tags: b.tags } : {}), ...moreOf(b, photoId) }
}

export function parseSnapPatch(body: unknown, allow: { tags?: boolean; justUs?: boolean; commentReactions?: boolean } = {}): SnapPatch {
  const b = (body ?? {}) as { kind?: unknown; text?: unknown; commentId?: unknown; value?: unknown; images?: unknown; ids?: unknown; emoji?: unknown; comment?: unknown }
  switch (b.kind) {
    case 'comment':
      return parseCommentBody(b)
    case 'comment-heart':
      return parseCommentHeart(b)
    case 'reaction':
      if (typeof b.emoji !== 'string' || typeof b.value !== 'boolean') throw new RuleError('emoji and boolean value are required', 400)
      return { kind: 'reaction', emoji: b.emoji, value: b.value }
    case 'discard-reaction':
      return { kind: 'discard-reaction', commentId: id(b.commentId, 'commentId') }
    case 'hide':
      return { kind: 'hide' }
    case 'unhide':
      return { kind: 'unhide' }
    case 'witness':
      if (b.text !== undefined && typeof b.text !== 'string') throw new RuleError('text must be a string', 400)
      return typeof b.text === 'string' ? { kind: 'witness', text: b.text } : { kind: 'witness' }
    // With its option off, each new kind is refused exactly as before options existed, before anything is read.
    case 'tag': {
      if (!allow.tags) throw new RuleError('unknown patch kind', 400)
      if (!Array.isArray(b.ids)) throw new RuleError('ids must be a list', 400)
      return { kind: 'tag', ids: b.ids as string[] }
    }
    case 'just-us':
      if (!allow.justUs) throw new RuleError('unknown patch kind', 400)
      if (typeof b.value !== 'boolean') throw new RuleError('value must be a boolean', 400)
      return { kind: 'just-us', value: b.value }
    case 'comment-reaction':
      if (!allow.commentReactions) throw new RuleError('unknown patch kind', 400)
      if (typeof b.emoji !== 'string' || typeof b.value !== 'boolean') throw new RuleError('emoji and boolean value are required', 400)
      return { kind: 'comment-reaction', comment: id(b.comment, 'comment'), emoji: b.emoji, value: b.value }
    default:
      throw new RuleError('unknown patch kind', 400)
  }
}
