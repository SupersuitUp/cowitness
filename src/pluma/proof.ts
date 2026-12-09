import type { CaptionLink } from '../caption-links.js'

/** One piece of proof: a pinned GitHub URL for a record a Pluma post names. */
export interface Proof { n?: number; url: string; repo: string; ref: string }
/** What the proof rule reads of a Pluma post: its words (the moment's caption), the second line some apps keep in
 * `extra.caption`, its pinned proofs, its kind and which of its words open which page. */
export interface ProofPost { kind: string; text: string; caption?: string; proofs: Proof[]; links?: CaptionLink[] }

// THE PROOF RULE (moved here from @supersuit/plumabook 0.4.0 when PlumaBook was retired), pure: every record a post's words name, and every commit hash or issue number, sits inside a linked
// range whose URL is one of the post's pinned proofs. Superscript marks are retired. An empty answer passes.
const PINNED = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(commit\/[0-9a-f]{7,40}|blob\/[0-9a-f]{7,40}\/.+|issues\/\d+|pull\/\d+|releases\/tag\/[\w.-]+)$/
// A commit hash needs a digit (so plain words like "defaced" are not hashes) and is read in any case; #12 is an issue number.
export const HASH = /\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b|#\d+/gi
const MARK = /[¹²³⁴⁵⁶⁷⁸⁹]/

export const isPinned = (url: string): boolean => PINNED.test(url)

const inside = (links: CaptionLink[], proofUrls: Set<string>, i: number, len: number) =>
  links.some((l) => proofUrls.has(l.url) && l.start <= i && i + len <= l.end)

export function proofProblems(
  post: ProofPost,
  ctx: { doNotContact: string[]; recordNames: string[] },
): string[] {
  const out: string[] = []
  const text = post.text
  const caption = post.caption ?? ''
  const links = post.links ?? []
  for (const p of post.proofs) if (!isPinned(p.url)) out.push(`proof ${p.ref} is not pinned to a fixed version: ${p.url}`)
  if (MARK.test(text) || MARK.test(caption)) out.push('proof marks are retired: link the words instead')
  links.forEach((l, i) => {
    let https = false
    try { https = new URL(l.url).protocol === 'https:' } catch { /* not a URL */ }
    if (!https) out.push(`link ${i + 1} is not an https link`)
    if (!(Number.isInteger(l.start) && Number.isInteger(l.end) && l.start >= 0 && l.start < l.end && l.end <= text.length)) out.push(`link ${i + 1} does not sit inside the words`)
  })
  const proofUrls = new Set(post.proofs.filter((p) => isPinned(p.url)).map((p) => p.url))
  const low = text.toLowerCase()
  const lowCaption = caption.toLowerCase()
  for (const name of ctx.doNotContact) if (name && `${low}\n${lowCaption}`.includes(name.toLowerCase())) out.push('names a do-not-contact person')
  for (const n of ctx.recordNames.map((r) => r.toLowerCase())) {
    if (!n) continue
    for (let i = low.indexOf(n); i >= 0; i = low.indexOf(n, i + n.length)) {
      if (!inside(links, proofUrls, i, n.length)) { out.push(`names the record "${n}" outside a link to its proof`); break }
    }
    if (lowCaption.includes(n)) out.push(`the caption names the record "${n}", and a caption carries no link`)
  }
  for (const m of text.matchAll(HASH)) if (!inside(links, proofUrls, m.index ?? 0, m[0].length)) out.push(`names "${m[0]}" outside a link to its proof`)
  for (const m of caption.matchAll(HASH)) out.push(`the caption names "${m[0]}", and a caption carries no link`)
  const proofless = post.kind === 'note' || post.kind === 'working'
  if (post.kind === 'working' && post.proofs.length) out.push('a working post claims nothing done, so it carries no proof')
  if (!proofless && !post.proofs.length) out.push('a finished post needs at least one proof')
  if (!proofless && post.proofs.length && !links.some((l) => proofUrls.has(l.url))) out.push('a finished post links its words to at least one proof')
  if (post.kind === 'dream') {
    if (post.proofs.length < 2) out.push('a dream needs at least two proofs')
    else if (!post.proofs.every((p) => links.some((l) => l.url === p.url))) out.push('a dream links every proof it carries')
  }
  return out
}

/** Words that carry no link (a card's line or repo, a Pluma's comment) must name no commit or issue number at all. */
export function bareHashProblems(label: string, text: string): string[] {
  return [...text.matchAll(HASH)].map((m) => `${label} names "${m[0]}", and it carries no link`)
}

// What the proof rule needs beyond the post: the records a Pluma says it named, which only ever makes the check stricter.
// The people nobody may name are not here: dnc.ts checks those against hashes, never names.
export function proofContext(named: unknown): { doNotContact: string[]; recordNames: string[] } {
  const list = (v: string[]) => [...new Set(v.map((s) => s.trim()).filter(Boolean))]
  return { doNotContact: [], recordNames: Array.isArray(named) ? list(named.filter((n): n is string => typeof n === 'string' && n.length <= 120).slice(0, 50)) : [] }
}

/** THE PICTURE RULE: under `proof: 'picture'` the post's picture is its proof, so it needs at least one item and its words
 * carry no commit or issue number (the caption and the second line alike); linked words are allowed. An empty answer passes. */
export function pictureProofProblems(post: { text: string; caption?: string; links?: CaptionLink[]; items: number }): string[] {
  const out: string[] = []
  if (!(post.items >= 1)) out.push('a post needs its picture')
  const hashed = [...post.text.matchAll(HASH), ...(post.caption ?? '').matchAll(HASH)].length > 0
  // Linked words pass (Gary, 2026-12-09: "why are links not allowed fix that first"): the picture is the proof, and a link
  // opens the page the post is about. Their shape is validateCaptionLinks' job; the do-not-contact check reads each URL.
  if (hashed) out.push('the words carry no commit or issue number under picture proof')
  return out
}
