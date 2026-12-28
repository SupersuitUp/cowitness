import { RuleError } from '../errors.js'
import { plumaReplyRefusal } from '../pluma/post-check.js'
import type { Transaction } from 'firebase-admin/firestore'
import type { CowitnessHost, PlumaCheckInput, PlumaRefusal } from './host.js'
import { approveIn, plumaAllowed } from './pluma-keys.js'

// Each member's switches for their own Pluma's posts: posting (on only with the member's own yes) and one switch for
// each kind of post. The host names the kinds, the words of the yes and the default (host.pluma.switches).
export interface Switches { posting: { on: boolean; at: string | null }; kinds: Record<string, boolean> }

type Pluma<M extends string> = NonNullable<CowitnessHost<M>['pluma']>

// With `collections` (an app that already stores switches) a document is `<m>` in its own collection; otherwise both
// live in `pluma.collection`, as `posting:<m>` and `kinds:<m>`.
function refs<M extends string>(host: CowitnessHost<M>, m: M) {
  const p = host.pluma as Pluma<M>
  const c = p.switches.collections
  const db = host.db()
  return {
    posting: db.collection(c?.posting ?? p.collection).doc(c ? m : `posting:${m}`),
    kinds: db.collection(c?.kinds ?? p.collection).doc(c ? m : `kinds:${m}`),
  }
}

export async function readSwitches<M extends string>(host: CowitnessHost<M>, m: M): Promise<Switches> {
  const sw = (host.pluma as Pluma<M>).switches
  const r = refs(host, m)
  const [p, k] = await Promise.all([r.posting.get(), r.kinds.get()])
  const pd = p.exists ? (p.data() as { on?: unknown; at?: unknown; said?: unknown }) : null
  // An absent record is the default. A present one whose `on` is not `true` reads as off: a switch nobody can read is not a yes.
  const at = pd && typeof pd.at === 'string' ? pd.at : null
  // With `yesTo`, a yes counts only for the words it was given to. Reading never changes the record.
  const counts = !sw.yesTo || (typeof pd?.said === 'string' && sw.yesTo.includes(pd.said))
  const posting = !pd ? { on: sw.postingDefault, at: null } : { on: pd.on === true && counts, at }
  const kinds: Record<string, boolean> = Object.fromEntries(sw.kinds.map((x) => [x, true]))
  const saved = k.exists ? ((k.data() as { kinds?: Record<string, unknown> }).kinds ?? {}) : {}
  for (const [x, v] of Object.entries(saved)) if (sw.kinds.includes(x)) kinds[x] = v === true
  return { posting, kinds }
}

// ONE CHANGE to a member's own switches. `m` is always the session's member: nothing in the body can name another.
//   { posting: false }                        off, at once
//   { posting: true, consent: label }         on, only with the member's yes to those exact words
//   { posting: true, consent: label, pair }   the same yes also approves that Mac's pairing code, in one transaction:
//                                             a code refused (unknown, expired, used) saves nothing, posting included
//   { kind, on }                              one kind of post on or off
// With `members` set, only those members may turn posting on (403).
export async function changePlumaSettings<M extends string>(host: CowitnessHost<M>, m: M, body: Record<string, unknown>, now = new Date()): Promise<Switches & { paired?: { mac: string } }> {
  const sw = (host.pluma as Pluma<M>).switches
  const r = refs(host, m)
  if (body.posting === false) {
    await r.posting.set({ member: m, on: false, at: now.toISOString() })
  } else if (body.posting === true) {
    if (!plumaAllowed(host, m)) throw new RuleError('this app has not opened Pluma posts to you', 403)
    if (body.consent !== sw.words.label) throw new RuleError('your Pluma posts only after your own yes in the app', 403)
    const on = { member: m, on: true, at: now.toISOString(), said: sw.words.label }
    if (body.pair === undefined) {
      await r.posting.set(on)
    } else {
      const mac = await host.db().runTransaction(async (tx) => {
        const mac = await approveIn(host, tx as unknown as Transaction, m, body.pair, now)
        tx.set(r.posting, on)
        return mac
      })
      return { ...(await readSwitches(host, m)), paired: { mac } }
    }
  } else if (typeof body.kind === 'string' && typeof body.on === 'boolean') {
    if (!sw.kinds.includes(body.kind)) throw new RuleError(`${body.kind} is not a kind of post`, 400)
    await r.kinds.set({ author: m, kinds: { [body.kind]: body.on } }, { merge: true })
  } else {
    throw new RuleError('send { posting } or { kind, on }', 400)
  }
  return readSwitches(host, m)
}

// The package's own policy for a Pluma post, run before the app's `check`: the member's yes to posting (409 not-on),
// only a kind the app lists (422), and the member's kind switch (409 kind-off). A reply passes the reply check.
export async function defaultPlumaCheck<M extends string>(host: CowitnessHost<M>, m: M, input: PlumaCheckInput): Promise<PlumaRefusal | null> {
  const p = host.pluma as Pluma<M>
  if (input.what === 'reply') return plumaReplyRefusal(input.text, { env: p.env })
  const sw = await readSwitches(host, m)
  if (!sw.posting.on) return { status: 409, refused: 'not-on' }
  const kind = (input.extra as Record<string, unknown>).kind
  if (typeof kind !== 'string' || !p.switches.kinds.includes(kind)) return { status: 422, problems: [`${String(kind)} is not a kind of post`] }
  if (sw.kinds[kind] === false) return { status: 409, refused: 'kind-off' }
  return null
}
