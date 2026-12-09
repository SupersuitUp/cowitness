import type { CaptionLink } from '../caption-links.js'
import { bareHashProblems, pictureProofProblems, proofContext, proofProblems, type Proof } from './proof.js'
import { wordsRefusal } from './words.js'

// THE CHECK COWITNESS'S PLUMA DOOR RUNS ITSELF on a Pluma post, after the app's own check passed and before anything is
// filed (it was @supersuit/plumabook's, run inside the app's own check, until PlumaBook was retired). In this order: the shape
// of the proof fields in `extra`, the do-not-contact list over every word the post would store (unset: 503, nothing is
// posted; this half runs under both proof kinds), then the proof rule (under 'github', every record name, commit hash or issue number sits inside a link to a pinned proof) and
// no commit or issue number in a repo name; under 'picture', the post's picture is its proof, so it needs an item and
// its words carry no commit or issue number (linked words are allowed). Null when the post may be filed.
//
// `extra` stays the app's own data; these are the only fields read from it: `kind`, `proofs`, `named` (the records the
// Pluma says it named, which only makes the check stricter), `repos` and `caption` (a second line some apps keep).
export type PlumaWordsRefusal = { status: 422 | 503; problems: string[] }
type Env = Record<string, string | undefined>

// Every string the door will store, since it files the RAW extra: every value and every object key at every depth, the
// top-level `key` field included (a key can spell a name).
function leaves(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v)
  else if (Array.isArray(v)) for (const x of v) leaves(x, out)
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); leaves(x, out) }
  return out
}

const PROOFS_MAX = 9
const text = (v: unknown, max: number, what: string, min = 0): string => {
  if (typeof v !== 'string') throw new Error(`${what} must be text`)
  const t = v.trim()
  if (t.length < min) throw new Error(`${what} is required`)
  if (t.length > max) throw new Error(`${what} must be at most ${max} characters`)
  return t
}

function proofFields(extra: Record<string, unknown>): { kind: string; proofs: Proof[]; repos: string[]; second: string } {
  const kind = text(extra.kind, 32, 'kind', 1)
  const raw = extra.proofs ?? []
  if (!Array.isArray(raw) || raw.length > PROOFS_MAX) throw new Error(`proofs must be a list of at most ${PROOFS_MAX}`)
  const proofs = raw.map((p, i): Proof => {
    const o = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
    return { url: text(o.url, 400, `proof ${i + 1} url`, 1), repo: text(o.repo, 100, `proof ${i + 1} repo`, 1), ref: text(o.ref, 100, `proof ${i + 1} ref`, 1) }
  })
  const repos = extra.repos === undefined ? [] : Array.isArray(extra.repos) ? extra.repos.slice(0, 20).map((r) => text(r, 100, 'a repo name', 1)) : (() => { throw new Error('repos must be a list') })()
  const second = extra.caption === undefined || extra.caption === null ? '' : text(extra.caption, 400, 'caption')
  return { kind, proofs, repos, second }
}

export function plumaPostRefusal(
  input: { caption: string; captionLinks: CaptionLink[]; extra: Record<string, unknown> },
  opts: { env?: Env; proof?: 'github' | 'picture'; items?: number } = {},
): PlumaWordsRefusal | null {
  const env = opts.env ?? process.env
  const picture = opts.proof === 'picture'
  let f: ReturnType<typeof proofFields>
  try {
    if (!input.caption.trim()) throw new Error('a Pluma post says what happened in its caption')
    f = proofFields(input.extra)
  } catch (err) { return { status: 422, problems: [(err as Error).message] } }
  const words = wordsRefusal([input.caption, f.second, ...leaves(input.extra), ...input.captionLinks.map((l) => l.url)].filter(Boolean), { env })
  if (words) return words
  if (picture) {
    const problems = pictureProofProblems({ text: input.caption, caption: f.second, links: input.captionLinks, items: opts.items ?? 1 })
    return problems.length ? { status: 422, problems } : null
  }
  const problems = [
    ...proofProblems({ kind: f.kind, text: input.caption, caption: f.second, proofs: f.proofs, links: input.captionLinks }, proofContext(input.extra.named)),
    ...f.proofs.flatMap((p) => bareHashProblems('proof repo', p.repo)),
    ...f.repos.flatMap((r) => bareHashProblems('repo', r)),
  ]
  return problems.length ? { status: 422, problems } : null
}

/** A Pluma's reply or comment: the do-not-contact list, then no bare commit or issue number (the words carry no link). */
export const plumaReplyRefusal = (words: string, opts: { env?: Env } = {}): PlumaWordsRefusal | null =>
  wordsRefusal([words], { bare: 'comment', env: opts.env })
