// Pure helpers for Cowitness screens. Kept out of any 'use client' file because the server
// render calls snapRow(), and a function exported from a client module cannot be called there.
import type { Member } from './types.js'
import type { Snap, SnapKind } from './types.js'

export interface SnapRow {
  id: string; by: Member; caption: string; kind: SnapKind
  thumbUrl: string | null; durationSec: number | null
  createdAt: string; witnessedAt: string | null; hidden: boolean
  // Written only when present, so a row for an old record is exactly what it always was.
  justUs?: true; tags?: string[]
  // A voice snap's words; empty while they are still to come.
  words?: string
  origin?: 'pluma'
  // How many emoji reactions and comments the snap has; written only when it has any (cowitness#1).
  reactions?: { emoji: number; comments: number }
  // How many pictures and clips the snap holds; written only when it holds more than one. A number, never their paths.
  pictures?: number
}

// `thumbUrl` is passed in rather than read off a SnapView, so a caller signs only the one image
// a tile shows, and a row the page never draws (the streak's) signs nothing.
// `counts` writes `reactions`: only an app with `features.tileReactions` on asks for it, so with every option
// off a row is exactly what 0.1.3 sent (test/golden).
export function snapRow(s: Snap, thumbUrl: string | null = null, counts = false): SnapRow {
  return {
    id: s.id, by: s.by, caption: s.caption, kind: s.kind,
    thumbUrl,
    durationSec: s.kind === 'video' && s.video ? s.video.durationSec : s.kind === 'voice' && s.voice ? s.voice.durationSec : null,
    createdAt: s.createdAt, witnessedAt: s.witnessedAt, hidden: s.hiddenAt !== null,
    ...(s.justUs ? { justUs: true as const } : {}), ...(s.tags?.length ? { tags: s.tags } : {}),
    ...(s.origin === 'pluma' ? { origin: 'pluma' as const } : {}),
    ...(s.kind === 'voice' ? { words: s.voice?.text ?? '' } : {}),
    ...(s.more?.length ? { pictures: s.more.length + 1 } : {}),
    ...(counts && (s.reactions?.length || s.comments?.length) ? { reactions: { emoji: s.reactions?.length ?? 0, comments: s.comments?.length ?? 0 } } : {}),
  }
}
