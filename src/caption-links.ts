import { RuleError } from './errors.js'

// Ranges of a caption that open a page, drawn by the package everywhere it draws a caption. The package checks only the
// shape (so it never draws a javascript: link or a range past the words); what a link must point at is the app's rule.
export interface CaptionLink { start: number; end: number; url: string }
export const CAPTION_LINKS_MAX = 8
export const CAPTION_LINK_URL_MAX = 500

const https = (u: unknown): boolean => { try { return typeof u === 'string' && new URL(u).protocol === 'https:' } catch { return false } }

export function validateCaptionLinks(caption: string, raw: unknown): CaptionLink[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw new RuleError('captionLinks must be a list', 400)
  if (raw.length > CAPTION_LINKS_MAX) throw new RuleError(`captionLinks must be at most ${CAPTION_LINKS_MAX}`, 400)
  const out = raw.map((l, i): CaptionLink => {
    const o = (l && typeof l === 'object' ? l : {}) as Record<string, unknown>
    if (!https(o.url)) throw new RuleError(`caption link ${i + 1} must be an https link`, 400)
    if ((o.url as string).length > CAPTION_LINK_URL_MAX) throw new RuleError(`caption link ${i + 1} must be at most ${CAPTION_LINK_URL_MAX} characters`, 400)
    const { start, end } = o as { start: unknown; end: unknown }
    if (!Number.isInteger(start) || !Number.isInteger(end) || (start as number) < 0 || (start as number) >= (end as number) || (end as number) > caption.length) {
      throw new RuleError(`caption link ${i + 1} must sit inside the caption`, 400)
    }
    return { start: start as number, end: end as number, url: o.url as string }
  }).sort((a, b) => a.start - b.start)
  for (let i = 1; i < out.length; i++) if (out[i].start < out[i - 1].end) throw new RuleError('caption links must not overlap', 400)
  return out
}

export function captionPieces(caption: string, links: CaptionLink[] | undefined): { text: string; url?: string }[] {
  let good: CaptionLink[] = []
  try { good = validateCaptionLinks(caption, links ?? []) } catch { good = (links ?? []).filter((l) => { try { return validateCaptionLinks(caption, [l]).length === 1 } catch { return false } }) }
  const pieces: { text: string; url?: string }[] = []
  let at = 0
  for (const l of good) {
    if (l.start < at) continue
    if (l.start > at) pieces.push({ text: caption.slice(at, l.start) })
    pieces.push({ text: caption.slice(l.start, l.end), url: l.url })
    at = l.end
  }
  if (at < caption.length) pieces.push({ text: caption.slice(at) })
  return pieces
}
