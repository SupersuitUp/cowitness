import { RuleError } from './errors.js'
import { thumbPathOf } from './snap-rules.js'
import type { Snap } from './types.js'

// Each person's own switches for what they are told. The package never sends a notice itself; the
// app asks `hears(kind, people)` (server entry) before it tells anyone, and draws NoticeSettings
// (client entry) on the person's Settings page.
export const NOTICE_KINDS = ['shared', 'witnessed', 'reaction', 'comment', 'tagged'] as const
export type NoticeKind = (typeof NOTICE_KINDS)[number]
export type NoticePrefs = Record<NoticeKind, boolean>

// "Someone witnessed my snap" starts off: the snap page already says who saw it.
export const DEFAULT_NOTICES: Readonly<NoticePrefs> = Object.freeze({ shared: true, witnessed: false, reaction: true, comment: true, tagged: true })

const isKind = (k: string): k is NoticeKind => (NOTICE_KINDS as readonly string[]).includes(k)

// A person's switches: their own choices, then the app's defaults, then the package's. Anything else
// a stored record holds is ignored.
export function noticesOf(stored: unknown, appDefaults: Partial<NoticePrefs> = {}): NoticePrefs {
  const out = { ...DEFAULT_NOTICES } as NoticePrefs
  for (const src of [appDefaults, stored]) {
    if (!src || typeof src !== 'object') continue
    for (const [k, v] of Object.entries(src)) if (isKind(k) && typeof v === 'boolean') out[k] = v
  }
  return out
}

// A change to one or more switches, from a phone.
export function parseNoticePatch(body: unknown): Partial<NoticePrefs> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RuleError('send the switches to change', 400)
  const out: Partial<NoticePrefs> = {}
  for (const [k, v] of Object.entries(body)) {
    if (!isKind(k)) throw new RuleError(`${k} is not a kind of notice; the kinds are ${NOTICE_KINDS.join(', ')}`, 400)
    if (typeof v !== 'boolean') throw new RuleError(`${k} must be true or false`, 400)
    out[k] = v
  }
  if (Object.keys(out).length === 0) throw new RuleError('change at least one switch', 400)
  return out
}

// Which switch each of the host's announcements answers to. A spoken reaction is a comment; a heart
// on a comment is a reaction.
export type AnnouncementName = 'shared' | 'witnessed' | 'message' | 'spoken' | 'heart' | 'reacted' | 'tagged'
export function noticeKindOf(a: AnnouncementName): NoticeKind {
  switch (a) {
    case 'message': case 'spoken': return 'comment'
    case 'heart': case 'reacted': return 'reaction'
    default: return a
  }
}

// The stored picture a notice about this snap may show: a photo's thumbnail or a video's poster.
// A voice note has none.
export function noticeImagePath(s: Snap): string | null {
  return s.kind === 'voice' ? null : thumbPathOf(s)
}
