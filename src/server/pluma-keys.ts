import 'server-only'
import { randomBytes } from 'node:crypto'
import type { Transaction } from 'firebase-admin/firestore'
import { RuleError } from '../errors.js'
import type { CowitnessHost } from './host.js'
import { hashOf, mint, sameHash, secret } from './keys.js'

// Pluma keys: a member's Mac files Pluma posts as that member, and nothing else. A Mac gets its key by pairing, in the
// shape of the OAuth device grant (RFC 8628):
//
// 1. The Mac calls `start(mac)` (no key) and gets a device code (kept on the Mac), a short code `XXXX-XXXX` and the
//    settings link with that short code (`host.pluma.pairUrl`). It sends its own member the link.
// 2. The member opens the link on the phone, checks the short code matches the Mac's, and taps the yes. That one tap
//    turns posting on and approves the code for the session member (`approveIn`, inside the same transaction).
// 3. The Mac polls `claim(deviceCode)`: pending (428) before the yes; the key, once, after it.
//
// Both codes are kept only as SHA-256 hashes. A code lives ten minutes and is used once. The key is
// `cwp1_<key id>_<secret>`; only the secret's hash is kept, compared in constant time. Every refusal of a key is the
// same 401, so a key that is wrong, revoked or whose member has left says nothing about which.

const KEY = /^cwp1_([A-Za-z0-9]{20})_([A-Za-z0-9_-]{43})$/
const LIFE_S = 600
const INTERVAL_S = 5
const STARTS_PER_MINUTE = 5
const CLOSED = 'this code is not active'
const NO_KEY = 'agent key required'
// No 0, O, 1 or I: a code read off one screen and checked on another.
const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

type Pluma<M extends string> = NonNullable<CowitnessHost<M>['pluma']>
export type PairRecord = { kind: 'pair'; userCodeHash: string; mac: string; at: string; expiresAt: string; approvedBy: string | null; claimedAt: string | null }
export type PlumaKeyRecord = { kind: 'pluma'; by: string; mac: string; hash: string; createdAt: string; revokedAt: string | null }
export interface ConnectedMac { id: string; mac: string; createdAt: string }

function userCode(): string {
  let c = ''
  // 32 letters and digits: every byte maps evenly.
  for (const b of randomBytes(8)) c += CODE_ABC[b % 32]
  return `${c.slice(0, 4)}-${c.slice(4)}`
}
// What a person types or a link carries, read the same way: upper case, the dash optional.
function normalCode(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const c = v.toUpperCase().replace(/[^A-Z0-9]/g, '')
  return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : null
}

// A code the member may still approve: a pair record, not approved, not claimed, not expired.
const isLive = (p: PairRecord, now: Date) => p.kind === 'pair' && !p.approvedBy && !p.claimedAt && Date.parse(p.expiresAt) > now.getTime()
// The start window: one record a minute, `start:<YYYYMMDDHHmm>` (UTC).
const windowId = (t: Date) => `start:${t.toISOString().slice(0, 16).replace(/[-T:]/g, '')}`

/** Whether `m` may hold the switch and approve a pairing: every member, unless `host.pluma.members` names who may. */
export function plumaAllowed<M extends string>(host: CowitnessHost<M>, m: M): boolean {
  const members = (host.pluma as Pluma<M>).members
  return !members || members.includes(m)
}

/**
 * Binds the live pairing code `code` to `m`, inside the caller's transaction (the settings yes), and answers the Mac's
 * name. Reads only, then one write, so the caller may write after it in the same transaction. Unknown, expired or
 * already approved is 403 `this code is not active`; a member outside `members` is 403.
 */
export async function approveIn<M extends string>(host: CowitnessHost<M>, tx: Transaction, m: M, code: unknown, now = new Date()): Promise<string> {
  if (!plumaAllowed(host, m)) throw new RuleError('this app has not opened Pluma posts to you', 403)
  const c = normalCode(code)
  if (!c) throw new RuleError(CLOSED, 403)
  const col = host.db().collection((host.pluma as Pluma<M>).collection)
  const found = await tx.get(col.where('userCodeHash', '==', hashOf(c)))
  // Two codes can share a hash only by chance; take the one that is live, never the first one read.
  const doc = found.docs.find((d) => isLive(d.data() as PairRecord, now))
  if (!doc) throw new RuleError(CLOSED, 403)
  const p = doc.data() as PairRecord
  tx.set(doc.ref, { ...p, approvedBy: m })
  return p.mac
}

export function createPlumaKeys<M extends string>(host: CowitnessHost<M>) {
  const pluma = () => host.pluma as Pluma<M>
  const records = () => host.db().collection(pluma().collection)

  async function start(mac: unknown): Promise<{ deviceCode: string; userCode: string; url: string; expiresIn: number; interval: number }> {
    const name = typeof mac === 'string' ? mac.trim() : ''
    if (!name || name.length > 80) throw new RuleError('send { mac }, the name of this Mac', 400)
    // The start cap: one window record a minute, read and counted inside the transaction that writes the code, so
    // codes started at once cannot pass it together. Nothing else is read: a call with no key costs one record.
    const now = new Date()
    const deviceCode = secret()
    const code = userCode()
    const record: PairRecord = {
      kind: 'pair', userCodeHash: hashOf(code), mac: name,
      at: now.toISOString(), expiresAt: new Date(now.getTime() + LIFE_S * 1000).toISOString(), approvedBy: null, claimedAt: null,
    }
    const win = records().doc(windowId(now))
    const last = records().doc(windowId(new Date(now.getTime() - 60_000)))
    await host.db().runTransaction(async (tx) => {
      const w = await tx.get(win)
      const n = w.exists ? Number((w.data() as { n?: unknown }).n) || 0 : 0
      if (n >= STARTS_PER_MINUTE) throw new RuleError('too many pairing codes this minute; try again in a minute', 429)
      tx.set(win, { kind: 'start', n: n + 1 })
      // The minute before is no longer counted; clear it on the way. (Older windows stay until a start meets the
      // next minute; each is one small record.)
      tx.delete(last)
      tx.set(records().doc(`pair:${hashOf(deviceCode)}`), record)
    })
    return { deviceCode, userCode: code, url: pluma().pairUrl(code), expiresIn: LIFE_S, interval: INTERVAL_S }
  }

  // The Mac's name for a live code, for the yes sheet to show before the tap. Null for anything else.
  async function peek(m: M, code: unknown): Promise<{ mac: string } | null> {
    if (!plumaAllowed(host, m)) return null
    const c = normalCode(code)
    if (!c) return null
    const found = await records().where('userCodeHash', '==', hashOf(c)).get()
    const now = new Date()
    const doc = found.docs.find((d) => isLive(d.data() as PairRecord, now))
    return doc ? { mac: (doc.data() as PairRecord).mac } : null
  }

  async function approve(m: M, code: unknown): Promise<{ mac: string }> {
    return host.db().runTransaction(async (tx) => ({ mac: await approveIn(host, tx as unknown as Transaction, m, code) }))
  }

  async function claim(deviceCode: unknown): Promise<{ key: string } | { pending: true }> {
    if (typeof deviceCode !== 'string' || !deviceCode) throw new RuleError(CLOSED, 401)
    const ref = records().doc(`pair:${hashOf(deviceCode)}`)
    const out = await host.db().runTransaction(async (tx) => {
      const doc = await tx.get(ref)
      if (!doc.exists) throw new RuleError(CLOSED, 401)
      const p = doc.data() as PairRecord
      const now = new Date()
      if (p.kind !== 'pair' || p.claimedAt) throw new RuleError(CLOSED, 401)
      // An expired code is deleted as it is met (a refusal would roll the delete back, so it is answered after).
      if (Date.parse(p.expiresAt) <= now.getTime()) { tx.delete(ref); return { expired: true as const } }
      if (!p.approvedBy) return { pending: true as const }
      const keyId = mint(20)
      const s = secret()
      const rec: PlumaKeyRecord = { kind: 'pluma', by: p.approvedBy, mac: p.mac, hash: hashOf(s), createdAt: now.toISOString(), revokedAt: null }
      tx.set(records().doc(`key:${keyId}`), rec)
      tx.set(ref, { ...p, claimedAt: now.toISOString() })
      return { key: `cwp1_${keyId}_${s}` }
    })
    if ('expired' in out) throw new RuleError(CLOSED, 401)
    return out
  }

  // Who a request's pluma key acts as. Null when the request carries no pluma key at all (so the app's own check may
  // run); a pluma key that does not act is 401, never a fall-through.
  async function caller(req: Request): Promise<{ m: M; keyId: string } | null> {
    const bearer = /^Bearer (\S+)$/.exec(req.headers.get('authorization') ?? '')?.[1] ?? ''
    if (!bearer.startsWith('cwp1_')) return null
    const k = KEY.exec(bearer)
    if (!k) throw new RuleError(NO_KEY, 401)
    const [, keyId, s] = k
    const doc = await records().doc(`key:${keyId}`).get()
    if (!doc.exists) throw new RuleError(NO_KEY, 401)
    const rec = doc.data() as PlumaKeyRecord
    if (rec.kind !== 'pluma' || rec.revokedAt || !sameHash(hashOf(s), rec.hash)) throw new RuleError(NO_KEY, 401)
    const m = rec.by as M
    if (!plumaAllowed(host, m)) throw new RuleError(NO_KEY, 401)
    if (host.people && !(await host.people()).some((p) => p.key === m)) throw new RuleError(NO_KEY, 401)
    return { m, keyId }
  }

  async function member(req: Request): Promise<M | null> {
    return (await caller(req))?.m ?? null
  }

  async function required(req: Request): Promise<{ m: M; keyId: string }> {
    const c = await caller(req)
    if (!c) throw new RuleError(NO_KEY, 401)
    return c
  }

  async function macs(m: M): Promise<ConnectedMac[]> {
    const found = await records().where('by', '==', m).get()
    return found.docs
      .map((d) => ({ id: d.id, rec: d.data() as PlumaKeyRecord }))
      .filter((x) => x.rec.kind === 'pluma' && !x.rec.revokedAt && x.id.startsWith('key:'))
      .map((x) => ({ id: x.id.slice('key:'.length), mac: x.rec.mac, createdAt: x.rec.createdAt }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  // Only the member's own live key; anyone else's id, or an id that is no key, is 404.
  async function revoke(m: M, keyId: unknown): Promise<{ revoked: true }> {
    if (typeof keyId !== 'string' || !/^[A-Za-z0-9]{20}$/.test(keyId)) throw new RuleError('not found', 404)
    const ref = records().doc(`key:${keyId}`)
    const doc = await ref.get()
    const rec = doc.exists ? (doc.data() as PlumaKeyRecord) : null
    if (!rec || rec.kind !== 'pluma' || rec.by !== m || rec.revokedAt) throw new RuleError('not found', 404)
    await ref.set({ ...rec, revokedAt: new Date().toISOString() })
    return { revoked: true }
  }

  async function revokeSelf(req: Request): Promise<{ revoked: true }> {
    const c = await required(req)
    return revoke(c.m, c.keyId)
  }

  return { start, peek, approve, claim, member, required, macs, revoke, revokeSelf }
}

export type PlumaKeys<M extends string> = ReturnType<typeof createPlumaKeys<M>>
