import 'server-only'
import type { Transaction } from 'firebase-admin/firestore'
import { RuleError } from '../errors.js'
import type { SnapKind } from '../types.js'
import type { CowitnessHost } from './host.js'
import { hashOf, mint } from './keys.js'

// A post made by command goes up at most once. The caller names the post (`once`), and the server keeps one small record for
// each member and name in `<collection>-once`: which upload may file it, and whether it was filed. Everything that matters is
// decided in a transaction on that record. The snap itself is created in the transaction that checks the record still names
// this filing (`settle`), so a filing that was overtaken creates nothing, however late it wakes.

/**
 * How long a filing is left alone before another may start under the same name: the 300 seconds the route is given
 * (`maxDuration`). It decides only when a caller may try again. A route that runs longer is still safe, because a filing
 * that was overtaken no longer holds the lease `settle` asks for.
 */
export const ONCE_LEASE_MS = 300_000
/** How long a record is kept, for an app that lets its database delete on `expiresAt`. */
export const ONCE_KEEP_MS = 91 * 24 * 60 * 60_000
const ONCE_RE = /^[A-Za-z0-9_-]{16,128}$/

/** A filing's hold on its record. */
export interface OnceClaim { record: string; lease: string }
interface OnceRecord {
  by: string; kind: SnapKind; state: 'ticketed' | 'claimed' | 'filed'
  /** The one upload that may file this post. Null after a filing failed: only a new ticket goes on. */
  uploadId: string | null
  /** The caption's SHA-256, set by the first filing. The caption itself is kept only on the snap. */
  words?: string
  lease?: string; leaseUntil?: number
  createdAt: string; updatedAt: string; expiresAt: Date
}
/** Where a post stands. `answer` is what the caller is told when it may not go on. */
export type OnceAnswer =
  | { state: 'open' }
  | { state: 'filing'; retryAfter: number }
  | { state: 'filed'; already: true; removed: boolean; id: string; link?: string }

const refusal = (refused: string, error: string, status = 409, more: { retryAfter?: number } = {}) =>
  Response.json({ refused, error, ...more }, { status, headers: more.retryAfter ? { 'Retry-After': String(more.retryAfter) } : {} })
export const refuseWrongMember = () => refusal('wrong-member', 'this key belongs to another member', 403)
export const refuseOldPlugin = () => refusal('update-plugin', "this app needs a newer plugin to post: update the app's plugin and try again", 400)
const ticketAgain = () => refusal('ticket-again', 'this upload can no longer file this post: ask for a new ticket with the same once')
const differentPost = () => refusal('different-post', 'this once already belongs to a post with another caption or kind')

export function validateOnce(v: unknown): string {
  if (typeof v !== 'string' || !ONCE_RE.test(v)) throw new RuleError('once must be 16 to 128 letters, digits, - or _', 400)
  return v
}

/** Thrown inside the snap's own transaction: the record has moved on, so nothing is written. */
export class OnceMoved extends Error {}

const records = <M extends string>(host: CowitnessHost<M>) => host.db().collection(`${host.collection}-once`)

/**
 * Called inside the transaction that creates the snap, before its writes. Throws when the record no longer names this filing;
 * else hands back the write that marks it filed.
 */
export async function settle<M extends string>(host: CowitnessHost<M>, tx: Transaction, claim: OnceClaim): Promise<() => void> {
  const ref = records(host).doc(claim.record)
  const r = (await tx.get(ref)).data() as OnceRecord | undefined
  if (r?.state !== 'claimed' || r.lease !== claim.lease) throw new OnceMoved('this post was started again since')
  const { lease: _lease, leaseUntil: _until, ...rest } = r
  return () => { tx.set(ref, { ...rest, state: 'filed', ...stamps() }) }
}
const stamps = () => ({ updatedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + ONCE_KEEP_MS) })

export function createOnce<M extends string>(host: CowitnessHost<M>) {
  const nameOf = (m: M, once: string) => hashOf(JSON.stringify([m, once]))
  const running = (r: OnceRecord) => r.state === 'claimed' && (r.leaseUntil ?? 0) > Date.now()

  async function answerOf(r: OnceRecord | undefined): Promise<OnceAnswer> {
    if (r?.state === 'filed') {
      const id = r.uploadId!
      const snap = await host.db().collection(host.collection).doc(id).get()
      const link = host.agent?.snapUrl?.(id)
      return { state: 'filed', already: true, removed: !snap.exists || !!snap.data()?.hiddenAt, id, ...(link ? { link } : {}) }
    }
    if (r && running(r)) return { state: 'filing', retryAfter: Math.max(1, Math.min(10, Math.ceil((r.leaseUntil! - Date.now()) / 1000))) }
    return { state: 'open' }
  }
  /** The answer that ends a call, or null when the post is open and the call may go on. */
  async function stop(r: OnceRecord | undefined, asked: { kind?: SnapKind; words?: string }): Promise<Response | null> {
    if (r?.words && ((asked.kind && asked.kind !== r.kind) || (asked.words && asked.words !== r.words))) return differentPost()
    const a = await answerOf(r)
    if (a.state === 'filed') return Response.json(a)
    if (a.state === 'filing') return refusal('still-filing', 'this post is still being filed: ask again in a moment', 409, { retryAfter: a.retryAfter })
    return null
  }
  const read = async (record: string) => (await records(host).doc(record).get()).data() as OnceRecord | undefined

  return {
    look: async (m: M, once: string): Promise<OnceAnswer> => answerOf(await read(nameOf(m, once))),

    /** Issues a ticket for this post, which is then the only one that can file it. `extra`: one more picture of the same post. */
    async ticket<T extends { photoId: string }>(m: M, once: string, asked: { kind: SnapKind; caption?: string; extra: boolean }, issue: () => Promise<T>): Promise<Response> {
      const record = nameOf(m, once)
      const match = asked.extra ? {} : { kind: asked.kind, ...(asked.caption === undefined ? {} : { words: hashOf(asked.caption) }) }
      const stopped = await stop(await read(record), match)
      if (stopped) return stopped
      const t = await issue()
      if (asked.extra) return Response.json(t)
      const ref = records(host).doc(record)
      const now = await host.db().runTransaction(async (tx): Promise<OnceRecord | null> => {
        const r = (await tx.get(ref)).data() as OnceRecord | undefined
        if (r && (r.state === 'filed' || running(r) || (r.words && r.kind !== asked.kind))) return r
        const next: OnceRecord = {
          by: m, kind: asked.kind, state: 'ticketed', uploadId: t.photoId, ...(r?.words ? { words: r.words } : {}),
          createdAt: r?.createdAt ?? new Date().toISOString(), ...stamps(),
        }
        tx.set(ref, next)
        return null
      })
      return (now && (await stop(now, match))) || Response.json(t)
    },

    /** Takes the post for one filing, or answers why not. */
    async claim(m: M, once: string, asked: { kind: SnapKind; caption: string; uploadId: unknown }): Promise<OnceClaim | Response> {
      const record = nameOf(m, once)
      const ref = records(host).doc(record)
      const match = { kind: asked.kind, words: hashOf(asked.caption) }
      const lease = mint(24)
      const r = await host.db().runTransaction(async (tx): Promise<OnceRecord | 'taken' | undefined> => {
        const cur = (await tx.get(ref)).data() as OnceRecord | undefined
        if (cur?.state !== 'ticketed' || cur.uploadId !== asked.uploadId || cur.kind !== match.kind || (cur.words && cur.words !== match.words)) return cur
        tx.set(ref, { ...cur, state: 'claimed', words: match.words, lease, leaseUntil: Date.now() + ONCE_LEASE_MS, ...stamps() })
        return 'taken'
      })
      return r === 'taken' ? { record, lease } : ((await stop(r, match)) ?? ticketAgain())
    },

    /** After a filing threw: opens the post again if this filing still holds it, so the caller need not wait out the lease. */
    async release(claim: OnceClaim): Promise<void> {
      const ref = records(host).doc(claim.record)
      await host.db().runTransaction(async (tx) => {
        const r = (await tx.get(ref)).data() as OnceRecord | undefined
        if (r?.state !== 'claimed' || r.lease !== claim.lease) return
        const { lease: _lease, leaseUntil: _until, ...rest } = r
        tx.set(ref, { ...rest, state: 'ticketed', uploadId: null, ...stamps() })
      })
    },
    /** What an overtaken filing answers: where the post stands now. */
    overtaken: async (claim: OnceClaim): Promise<Response> => (await stop(await read(claim.record), {})) ?? ticketAgain(),
  }
}
