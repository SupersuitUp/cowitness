import 'server-only'
import { randomBytes } from 'node:crypto'
import type { Transaction } from 'firebase-admin/firestore'
import { RuleError } from '../errors.js'
import { resolveFeatures } from '../features.js'
import type { CowitnessHost } from './host.js'
import { hashOf, mint, sameHash, secret } from './keys.js'

// Pluma keys: a key a member's Mac holds, which acts as that member through the doors listed on it. A Mac gets its key
// by pairing, in the shape of the OAuth device grant (RFC 8628):
//
// 1. The Mac calls `start(mac)` (no key) and gets a device code (kept on the Mac), a short code `XXXX-XXXX` and the
//    link with that short code (`host.keys.pairUrl` with member keys on, else `host.pluma.pairUrl`). It sends its own
//    member the link.
// 2. The member opens the link on the phone, checks the short code matches the Mac's, and taps the yes. With member keys
//    the yes is the connect sheet (`connectIn`) and grants the app's doors; Pluma posting stays its own switch. Without,
//    the Pluma settings yes turns posting on and approves the code (`approveIn`, one transaction), granting `pluma`.
// 3. The Mac polls `claim(deviceCode)`: pending (428) before the yes; the key, once, after it, carrying the code's doors.
//
// A key's doors are plain strings the app names. A key paired before doors existed has none and reads as ['pluma'].
// `memberFromKey(host, req, door)` is the one check: 401 for every key that does not act, 403 for a door not on it.
//
// Both codes are kept only as SHA-256 hashes. A code lives ten minutes and is used once. The key is
// `cwp1_<key id>_<secret>`; only the secret's hash is kept, compared in constant time. Every refusal of a key is the
// same 401, so a key that is wrong, revoked or whose member has left says nothing about which. The one other answer is
// 403 for a live key asked for a door it does not open.

const KEY = /^cwp1_([A-Za-z0-9]{20})_([A-Za-z0-9_-]{43})$/
const LIFE_S = 600
const INTERVAL_S = 5
const STARTS_PER_MINUTE = 5
const CLOSED = 'this code is not active'
const NO_KEY = 'agent key required'
const NO_DOOR = 'this key does not open that door'
const KEY_ID = /^[A-Za-z0-9]{20}$/
// No 0, O, 1 or I: a code read off one screen and checked on another.
const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

type Pluma<M extends string> = NonNullable<CowitnessHost<M>['pluma']>
export type PairRecord = { kind: 'pair'; userCodeHash: string; mac: string; at: string; expiresAt: string; approvedBy: string | null; claimedAt: string | null; doors?: string[] }
/** A key record. `doors` absent (a key paired before 0.8.0) reads as ['pluma']. */
export type PlumaKeyRecord = { kind: 'pluma'; by: string; mac: string; hash: string; createdAt: string; revokedAt: string | null; doors?: string[] }
export interface ConnectedMac { id: string; mac: string; createdAt: string; doors: string[] }
export interface ConnectedMember<M extends string> { member: M; mac: string; createdAt: string; doors: string[] }

const doorsOf = (rec: { doors?: unknown }): string[] => (Array.isArray(rec.doors) ? rec.doors.filter((d): d is string => typeof d === 'string') : ['pluma'])

// Where codes and keys live: `keys.collection` when member keys are on, else `pluma.collection`.
// Neither set up (no host.keys with member keys on, no host.pluma) is 404 'not found', never a TypeError.
function storeOf<M extends string>(host: CowitnessHost<M>) {
  const name = resolveFeatures(host.features).memberKeys && host.keys ? host.keys.collection : host.pluma?.collection
  if (!name) throw new RuleError('not found', 404)
  return host.db().collection(name)
}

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
  const members = host.pluma?.members
  return !members || members.includes(m)
}

/**
 * Binds the live pairing code `code` to `m`, inside the caller's transaction (the settings yes), and answers the Mac's
 * name. Reads only, then one write, so the caller may write after it in the same transaction. Unknown, expired or
 * already approved is 403 `this code is not active`; a member outside `members` is 403.
 */
export async function approveIn<M extends string>(host: CowitnessHost<M>, tx: Transaction, m: M, code: unknown, now = new Date()): Promise<string> {
  if (!plumaAllowed(host, m)) throw new RuleError('this app has not opened Pluma posts to you', 403)
  return bindCode(host, tx, m, code, ['pluma'], now)
}

/** The doors one connect yes grants `m`: 'pluma' first when Pluma posts are on and `m` may post, then `keys.doors`. */
export function doorsFor<M extends string>(host: CowitnessHost<M>, m: M): string[] {
  const f = resolveFeatures(host.features)
  const pluma = f.plumaPosts && host.pluma && plumaAllowed(host, m) ? ['pluma'] : []
  return [...new Set([...pluma, ...(host.keys?.doors ?? [])])]
}

/** The connect yes (member keys): binds the live code to `m` with `doorsFor(m)`, inside the caller's transaction. */
export async function connectIn<M extends string>(host: CowitnessHost<M>, tx: Transaction, m: M, code: unknown, now = new Date()): Promise<{ mac: string; doors: string[] }> {
  const doors = doorsFor(host, m)
  return { mac: await bindCode(host, tx, m, code, doors, now), doors }
}

async function bindCode<M extends string>(host: CowitnessHost<M>, tx: Transaction, m: M, code: unknown, doors: string[], now: Date): Promise<string> {
  const c = normalCode(code)
  if (!c) throw new RuleError(CLOSED, 403)
  const found = await tx.get(storeOf(host).where('userCodeHash', '==', hashOf(c)))
  // Two codes can share a hash only by chance; take the one that is live, never the first one read.
  const doc = found.docs.find((d) => isLive(d.data() as PairRecord, now))
  if (!doc) throw new RuleError(CLOSED, 403)
  const p = doc.data() as PairRecord
  tx.set(doc.ref, { ...p, approvedBy: m, doors })
  return p.mac
}

// The key a request carries, checked: its member and its doors. Null when the request carries no `cwp1_` bearer; every
// key that does not act (malformed, unknown, revoked, its member no longer one of the people) is the same 401.
async function keyOf<M extends string>(host: CowitnessHost<M>, req: Request): Promise<{ m: M; keyId: string; doors: string[] } | null> {
  const bearer = /^Bearer (\S+)$/.exec(req.headers.get('authorization') ?? '')?.[1] ?? ''
  if (!bearer.startsWith('cwp1_')) return null
  // An app with no key store at all has issued no keys: nothing acts, the app's own check may run.
  const f = resolveFeatures(host.features)
  if (!(f.memberKeys && host.keys) && !host.pluma) return null
  const k = KEY.exec(bearer)
  if (!k) throw new RuleError(NO_KEY, 401)
  const [, keyId, s] = k
  const doc = await storeOf(host).doc(`key:${keyId}`).get()
  if (!doc.exists) throw new RuleError(NO_KEY, 401)
  const rec = doc.data() as PlumaKeyRecord
  if (rec.kind !== 'pluma' || rec.revokedAt || !sameHash(hashOf(s), rec.hash)) throw new RuleError(NO_KEY, 401)
  const m = rec.by as M
  if (host.people && !(await host.people()).some((p) => p.key === m)) throw new RuleError(NO_KEY, 401)
  return { m, keyId, doors: doorsOf(rec) }
}

/**
 * The member a request's key acts as for `door`. Null when there is no `cwp1_` bearer (so the app's own check may run).
 * 401 `agent key required` for a key that does not act, and for door 'pluma' when Pluma posts are off. 403 for a live key
 * without `door`, and for door 'pluma' when the member is outside `pluma.members`: each says which.
 */
export async function memberFromKey<M extends string>(host: CowitnessHost<M>, req: Request, door: string): Promise<M | null> {
  const c = await keyOf(host, req)
  if (!c) return null
  if (door === 'pluma' && (!host.pluma || !resolveFeatures(host.features).plumaPosts)) throw new RuleError(NO_KEY, 401)
  // The key is good and the app has not opened posts to this member. A 401 told their Mac that it was disconnected.
  if (door === 'pluma' && !plumaAllowed(host, c.m)) throw new RuleError('this app has not opened Pluma posts to you', 403)
  if (!c.doors.includes(door)) throw new RuleError(NO_DOOR, 403)
  return c.m
}

/** Adds `doors` to `m`'s own live key `keyId` (never removes one). Anyone else's key, or no live key, is 404. */
export async function grantDoors<M extends string>(host: CowitnessHost<M>, m: M, keyId: string, doors: readonly string[]): Promise<{ doors: string[] }> {
  if (typeof keyId !== 'string' || !KEY_ID.test(keyId)) throw new RuleError('not found', 404)
  if (!Array.isArray(doors) || !doors.every((d) => typeof d === 'string' && d.length > 0)) throw new RuleError('send doors, a list of door names', 400)
  const ref = storeOf(host).doc(`key:${keyId}`)
  return host.db().runTransaction(async (tx) => {
    const doc = await tx.get(ref)
    const rec = doc.exists ? (doc.data() as PlumaKeyRecord) : null
    if (!rec || rec.kind !== 'pluma' || rec.by !== m || rec.revokedAt) throw new RuleError('not found', 404)
    const next = [...new Set([...doorsOf(rec), ...doors])]
    tx.set(ref, { ...rec, doors: next })
    return { doors: next }
  })
}

/** Every live key, with its member, computer and doors: who has connected. A member no longer one of the people is left out. */
export async function connectedMembers<M extends string>(host: CowitnessHost<M>): Promise<ConnectedMember<M>[]> {
  const found = await storeOf(host).where('kind', '==', 'pluma').get()
  const people = host.people ? new Set((await host.people()).map((p) => p.key)) : null
  return found.docs
    .map((d) => ({ id: d.id, rec: d.data() as PlumaKeyRecord }))
    .filter((x) => x.id.startsWith('key:') && !x.rec.revokedAt && (!people || people.has(x.rec.by as M)))
    .map((x) => ({ member: x.rec.by as M, mac: x.rec.mac, createdAt: x.rec.createdAt, doors: doorsOf(x.rec) }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

/** One member's live keys, oldest first: the one reading of the `key:<id>` record layout, for `macs` and `memberKeyIds`. */
async function liveKeysOf<M extends string>(host: CowitnessHost<M>, m: M): Promise<ConnectedMac[]> {
  const found = await storeOf(host).where('by', '==', m).get()
  return found.docs
    .map((d) => ({ id: d.id, rec: d.data() as PlumaKeyRecord }))
    .filter((x) => x.rec.kind === 'pluma' && !x.rec.revokedAt && x.id.startsWith('key:'))
    .map((x) => ({ id: x.id.slice('key:'.length), mac: x.rec.mac, createdAt: x.rec.createdAt, doors: doorsOf(x.rec) }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

/**
 * The ids of `m`'s live keys, oldest first, with no session: what a host passes to `grantDoors` to widen a member's
 * keys without reading the key records itself (#8). A revoked key is left out. 404 when neither key option is set up.
 */
export async function memberKeyIds<M extends string>(host: CowitnessHost<M>, m: M): Promise<string[]> {
  return (await liveKeysOf(host, m)).map((k) => k.id)
}

export function createPlumaKeys<M extends string>(host: CowitnessHost<M>) {
  const records = () => storeOf(host)
  const memberKeys = () => resolveFeatures(host.features).memberKeys && !!host.keys

  async function start(mac: unknown): Promise<{ deviceCode: string; userCode: string; url: string; expiresIn: number; interval: number; words?: string }> {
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
    if (memberKeys()) return { deviceCode, userCode: code, url: host.keys!.pairUrl(code), expiresIn: LIFE_S, interval: INTERVAL_S, words: host.keys!.pairText }
    return { deviceCode, userCode: code, url: (host.pluma as Pluma<M>).pairUrl(code), expiresIn: LIFE_S, interval: INTERVAL_S }
  }

  // The Mac's name for a live code, for the yes sheet to show before the tap. Null for anything else.
  async function peek(m: M, code: unknown): Promise<{ mac: string } | null> {
    if (!plumaAllowed(host, m)) return null
    return peekCode(code)
  }

  // The connect sheet's read (member keys): the Mac's name and the doors the yes would grant `m`.
  async function peekConnect(m: M, code: unknown): Promise<{ mac: string; doors: string[] } | null> {
    const found = await peekCode(code)
    return found ? { mac: found.mac, doors: doorsFor(host, m) } : null
  }

  async function peekCode(code: unknown): Promise<{ mac: string } | null> {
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

  async function connect(m: M, code: unknown): Promise<{ mac: string; doors: string[] }> {
    return host.db().runTransaction(async (tx) => connectIn(host, tx as unknown as Transaction, m, code))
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
      const rec: PlumaKeyRecord = {
        kind: 'pluma', by: p.approvedBy, mac: p.mac, hash: hashOf(s), createdAt: now.toISOString(), revokedAt: null,
        // A code approved before doors existed carries none, and its key reads as ['pluma'].
        ...(Array.isArray(p.doors) ? { doors: p.doors } : {}),
      }
      tx.set(records().doc(`key:${keyId}`), rec)
      tx.set(ref, { ...p, claimedAt: now.toISOString() })
      return { key: `cwp1_${keyId}_${s}` }
    })
    if ('expired' in out) throw new RuleError(CLOSED, 401)
    return out
  }

  // The Pluma post door: the member a request's key acts as for 'pluma' (see memberFromKey).
  async function member(req: Request): Promise<M | null> {
    return memberFromKey(host, req, 'pluma')
  }

  // Any live key, whatever its doors (its own connected Macs, revoking itself). 401 with no key.
  async function required(req: Request): Promise<{ m: M; keyId: string }> {
    const c = await keyOf(host, req)
    if (!c) throw new RuleError(NO_KEY, 401)
    return { m: c.m, keyId: c.keyId }
  }

  // The 'pluma' door with a key required: 401 with no key.
  async function requiredFor(req: Request, door: string): Promise<M> {
    const m = await memberFromKey(host, req, door)
    if (!m) throw new RuleError(NO_KEY, 401)
    return m
  }

  const macs = (m: M): Promise<ConnectedMac[]> => liveKeysOf(host, m)

  // Only the member's own live key; anyone else's id, or an id that is no key, is 404.
  async function revoke(m: M, keyId: unknown): Promise<{ revoked: true }> {
    if (typeof keyId !== 'string' || !KEY_ID.test(keyId)) throw new RuleError('not found', 404)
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

  return { start, peek, peekConnect, approve, connect, claim, member, required, requiredFor, macs, revoke, revokeSelf }
}

export type PlumaKeys<M extends string> = ReturnType<typeof createPlumaKeys<M>>
