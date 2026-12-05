import 'server-only'
import { randomBytes } from 'node:crypto'
import { RuleError } from '../errors.js'
import type { LinkedApp, Links } from '../features.js'
import type { Snap } from '../types.js'
import type { CowitnessHost } from './host.js'
import { hashOf, mint, sameHash } from './keys.js'
import { parseSnapVideoBody } from './parse.js'
import { parseMoreItems } from '../pluma-rules.js'
import type { CowitnessStore } from './store.js'

// Linked apps: a person shares a moment of their own from one app built on Cowitness into another,
// under their own name. Three pieces, all here:
//
// 1. The key. The RECEIVING app issues a person a key that can file moments as that person and do
//    nothing else. It keeps only the key's hash. Issuing again replaces the key; either app can
//    revoke it (the receiving app by the person's own tap, the sharing app by presenting the key).
// 2. The door. The receiving app's `<api>/links/door` takes a moment on a key: a ticket, the bytes
//    straight to its own storage, then the filing, exactly as the Mac's agent door does. Who it
//    files as, and which app it came from, are read from the key, never the body. One record per
//    (source app, source moment) makes a moment sent twice land once.
// 3. The share. The SHARING app keeps the key on its server (never on a phone), and sends a moment
//    only when its author asks, only their own, and only once per app.
//
// The key is `cwl1_<link id>_<secret>`; the link id finds its record, the secret is checked
// against the stored hash in constant time. Every refusal at the door is the same 401, so a key
// that is wrong, revoked, or whose person has left says nothing about which.

const KEY = /^cwl1_([A-Za-z0-9]{20})_([A-Za-z0-9_-]{43})$/
const SOURCE_ID = /^[A-Za-z0-9_-]{1,128}$/
// A filing in flight holds its moment this long before another filing may take over from it.
const IN_FLIGHT_MS = 2 * 60 * 1000
const CLOSED = 'this link is not active'

// A record id is built from a person's key and an app's id; neither may reach outside the collection.
const part = (v: string) => {
  if (!v || v.includes('/')) throw new RuleError('not found', 404)
  return v
}

export interface DoorCaller<M extends string> { by: M; from: string; linkId: string }
type KeyRecord = { kind: 'key'; by: string; from: string; hash: string; createdAt: string; revokedAt: string | null }
type Received = { kind: 'in'; by: string; from: string; sourceId: string; photoId: string; snapId: string | null; at: string }

export function createCowitnessLinks<M extends string>(
  host: CowitnessHost<M>, store: CowitnessStore<M>, links: Links,
  onFiled: (m: M, snap: Snap<M>, kind: 'photo' | 'video' | 'voice') => void,
) {
  const records = () => host.db().collection(host.links!.collection)
  const snaps = () => host.db().collection(host.collection)
  const net = () => host.links!.fetch ?? fetch
  const now = () => new Date().toISOString()
  const appFor = (id: unknown, way: 'shareTo' | 'shareFrom'): LinkedApp => {
    const a = links.apps.find((x) => x.id === id && x[way] === true)
    if (!a) throw new RuleError('no such app', 404)
    return a
  }

  // ---- The receiving app: keys and the door ----

  async function issue(m: M, appId: unknown): Promise<{ key: string }> {
    const app = appFor(appId, 'shareFrom')
    const linkId = mint(20)
    const secret = randomBytes(32).toString('base64url')
    const pointer = records().doc(`issued:${part(m)}:${app.id}`)
    await host.db().runTransaction(async (tx) => {
      const prior = await tx.get(pointer)
      const old = prior.exists ? (prior.data() as { linkId: string }).linkId : null
      if (old) {
        const oldRef = records().doc(`key:${old}`)
        const o = await tx.get(oldRef)
        if (o.exists) tx.set(oldRef, { ...(o.data() as KeyRecord), revokedAt: now() })
      }
      const record: KeyRecord = { kind: 'key', by: m, from: app.id, hash: hashOf(secret), createdAt: now(), revokedAt: null }
      tx.set(records().doc(`key:${linkId}`), record)
      tx.set(pointer, { kind: 'issued', by: m, from: app.id, linkId })
    })
    return { key: `cwl1_${linkId}_${secret}` }
  }

  async function revokeLink(linkId: string): Promise<void> {
    const ref = records().doc(`key:${linkId}`)
    const doc = await ref.get()
    if (!doc.exists) return
    const k = doc.data() as KeyRecord
    if (!k.revokedAt) await ref.set({ ...k, revokedAt: now() })
    const pointer = records().doc(`issued:${part(k.by)}:${k.from}`)
    const p = await pointer.get()
    if (p.exists && (p.data() as { linkId: string }).linkId === linkId) await pointer.delete()
  }

  async function revokeIssued(m: M, appId: unknown): Promise<{ revoked: true }> {
    const app = appFor(appId, 'shareFrom')
    const p = await records().doc(`issued:${part(m)}:${app.id}`).get()
    if (p.exists) await revokeLink((p.data() as { linkId: string }).linkId)
    return { revoked: true }
  }

  // Who a request at the door files as. Nothing about the request but its key is read.
  async function caller(req: Request): Promise<DoorCaller<M>> {
    const bearer = /^Bearer (\S+)$/.exec(req.headers.get('authorization') ?? '')?.[1] ?? ''
    const k = KEY.exec(bearer)
    if (!k) throw new RuleError(CLOSED, 401)
    const [, linkId, secret] = k
    const doc = await records().doc(`key:${linkId}`).get()
    if (!doc.exists) throw new RuleError(CLOSED, 401)
    const rec = doc.data() as KeyRecord
    if (rec.kind !== 'key' || rec.revokedAt || !sameHash(hashOf(secret), rec.hash)) throw new RuleError(CLOSED, 401)
    if (!links.apps.some((a) => a.id === rec.from && a.shareFrom === true)) throw new RuleError(CLOSED, 401)
    if (!(await host.links!.isMember(rec.by as M))) throw new RuleError(CLOSED, 401)
    return { by: rec.by as M, from: rec.from, linkId }
  }

  const sourceIdOf = (v: unknown) => {
    if (typeof v !== 'string' || !SOURCE_ID.test(v)) throw new RuleError('sourceId is required', 400)
    return v
  }
  const kindOf = (v: unknown): 'photo' | 'video' | 'voice' => {
    if (v === 'photo' || v === 'video' || v === 'voice') return v
    throw new RuleError('kind must be photo, video or voice', 400)
  }
  const receivedRef = (c: DoorCaller<M>, sourceId: string) => records().doc(`in:${c.from}:${sourceId}`)

  async function doorTicket(c: DoorCaller<M>, body: Record<string, unknown>) {
    const kind = kindOf(body.kind)
    const sourceId = sourceIdOf(body.sourceId)
    const got = await receivedRef(c, sourceId).get()
    const done = got.exists ? (got.data() as Received) : null
    if (done?.snapId && done.by === c.by) return { filed: true, id: done.snapId }
    if (kind === 'photo') { const t = await host.links!.photoTicket!(c.by); return { photoId: t.photoId, url: t.url, headers: t.headers ?? {} } }
    if (kind === 'video') return host.links!.videoTicket!(c.by, { contentType: body.contentType, size: body.size })
    const t = await store.voiceUploadUrl(c.by, { snapId: mint(24), contentType: body.contentType, size: body.size, durationSec: body.durationSec })
    return 'url' in t ? { photoId: t.snapId, url: t.url, headers: t.requiredHeaders } : { photoId: t.snapId, uploaded: true }
  }

  async function doorFile(c: DoorCaller<M>, body: Record<string, unknown>): Promise<{ id: string }> {
    const kind = kindOf(body.kind)
    const sourceId = sourceIdOf(body.sourceId)
    if (typeof body.photoId !== 'string' || !body.photoId) throw new RuleError('photoId is required', 400)
    const photoId = body.photoId
    // A carousel's extras, ticketed and uploaded before this filing as the main picture is. An app that takes one
    // picture a moment refuses the whole of it, so it never lands as its first picture alone.
    const more = kind === 'voice' ? [] : parseMoreItems(body.more, photoId)
    if (more.length && !store.features.carousels) throw new RuleError('this app takes one picture a moment', 400)
    const extras = more.length ? { more } : {}
    const ref = receivedRef(c, sourceId)
    const claim: Received = { kind: 'in', by: c.by, from: c.from, sourceId, photoId, snapId: null, at: now() }
    // The first filing of a moment claims it with a create, which only one caller can win; a later
    // one reads the claim and either finds the moment filed or waits its turn.
    let claimed = false
    try { await ref.create(claim); claimed = true } catch (err) {
      const code = (err as { code?: unknown }).code
      if (code !== 6 && !/ALREADY_EXISTS/.test(String((err as Error).message))) throw err
    }
    const already = claimed ? null : await host.db().runTransaction(async (tx) => {
      const doc = await tx.get(ref)
      const d = doc.exists ? (doc.data() as Received) : null
      if (d && d.by !== c.by) throw new RuleError('that moment is someone else\'s', 409)
      if (d?.snapId) return d.snapId
      if (d && d.photoId !== photoId && Date.now() - Date.parse(d.at) < IN_FLIGHT_MS) throw new RuleError('that moment is already on its way', 409)
      tx.set(ref, claim)
      return null
    })
    if (already) return { id: already }
    let snap: Snap<M>
    try {
      if (kind === 'photo') {
        snap = await store.finalizeSnapPhoto(c.by, photoId, { caption: body.caption, clientTakenAt: typeof body.clientTakenAt === 'string' ? body.clientTakenAt : undefined, ...extras })
      } else if (kind === 'video') {
        const meta = (body.meta ?? {}) as Record<string, unknown>
        const v = parseSnapVideoBody({ photoId, caption: body.caption, takenAt: body.clientTakenAt, durationSec: meta.durationSec, width: meta.width, height: meta.height })
        snap = await store.finalizeSnapVideo(c.by, photoId, { caption: v.caption, meta: v.meta, ...extras })
      } else {
        const meta = (body.meta ?? {}) as Record<string, unknown>
        snap = (await store.fileVoiceSnap(c.by, { snapId: photoId, contentType: body.contentType, durationSec: meta.durationSec, caption: body.caption })).snap
      }
    } catch (err) {
      // A retry whose first filing landed but whose answer was lost: the snap is there, and this
      // person's, so the moment is filed. Anything else is the pipeline's own refusal.
      const there = await snaps().doc(photoId).get()
      if (!there.exists || (there.data() as Snap<M>).by !== c.by) throw err
      await ref.set({ ...claim, snapId: photoId })
      return { id: photoId }
    }
    await ref.set({ ...claim, snapId: snap.id })
    onFiled(c.by, snap, kind)
    return { id: snap.id }
  }

  // ---- The sharing app: the keys its people hold, and the share ----

  const heldRef = (m: M, appId: string) => records().doc(`held:${part(m)}:${appId}`)
  const door = (app: LinkedApp, key: string, path: string, init: { method: string; body?: unknown }) =>
    net()(`${app.api}/links/door${path}`, {
      method: init.method,
      headers: { authorization: `Bearer ${key}`, ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    })

  async function hold(m: M, appId: unknown, key: unknown): Promise<{ linked: true }> {
    const app = appFor(appId, 'shareTo')
    if (typeof key !== 'string' || !KEY.test(key.trim())) throw new RuleError('that is not a link key', 400)
    const k = key.trim()
    const res = await door(app, k, '', { method: 'GET' }).catch(() => null)
    if (!res?.ok) throw new RuleError(`${app.name} does not recognise that key`, 400)
    const who = (await res.json().catch(() => null)) as { app?: unknown; from?: unknown } | null
    if (who?.app !== app.id || who?.from !== links.self) throw new RuleError('that key is for a different app', 400)
    await heldRef(m, app.id).set({ kind: 'held', by: m, app: app.id, key: k, at: now() })
    return { linked: true }
  }

  async function unhold(m: M, appId: unknown): Promise<{ linked: false }> {
    const app = appFor(appId, 'shareTo')
    const ref = heldRef(m, app.id)
    const doc = await ref.get()
    if (doc.exists) {
      // The other app is told to close the key too; if it cannot be reached, the key is still
      // forgotten here, and the person can revoke it there.
      try { await door(app, (doc.data() as { key: string }).key, '', { method: 'DELETE' }) } catch (err) { try { host.log?.('revoking a link at the other app failed', err) } catch { /* dropped */ } }
      await ref.delete()
    }
    return { linked: false }
  }

  async function mine(m: M) {
    const apps = await Promise.all(links.apps.map(async (a) => {
      const sending = a.shareTo ? (await heldRef(m, a.id).get()).exists : false
      const receiving = a.shareFrom ? (await records().doc(`issued:${part(m)}:${a.id}`).get()).exists : false
      return { id: a.id, name: a.name, ...(a.page ? { page: a.page } : {}), shareTo: a.shareTo === true, shareFrom: a.shareFrom === true, sending, receiving }
    }))
    return { self: links.self, apps }
  }

  async function bytesOf(path: string): Promise<{ bytes: Buffer; contentType?: string }> {
    const file = host.storage.bucket().file(path)
    const [[bytes], [md]] = await Promise.all([file.download(), file.getMetadata()])
    return { bytes, contentType: typeof md.contentType === 'string' ? md.contentType : undefined }
  }
  const put = async (app: LinkedApp, url: string, headers: Record<string, string>, bytes: Buffer) => {
    const res = await net()(url, { method: 'PUT', headers, body: new Uint8Array(bytes) })
    if (!res.ok) throw new RuleError(`${app.name} did not take it. Try again.`, 409)
  }

  async function share(m: M, snapId: unknown, to: unknown): Promise<{ id: string; sharedTo: NonNullable<Snap<M>['sharedTo']> }> {
    const app = appFor(to, 'shareTo')
    if (typeof snapId !== 'string') throw new RuleError('not found', 404)
    const ref = snaps().doc(part(snapId))
    const doc = await ref.get()
    if (!doc.exists) throw new RuleError('not found', 404)
    const snap = { id: doc.id, ...(doc.data() as Omit<Snap<M>, 'id'>) } as Snap<M>
    if (snap.by !== m) throw new RuleError('only your own moments can be shared', 403)
    if (snap.origin === 'pluma') throw new RuleError('a Pluma post stays here', 403)
    if (snap.justUs) throw new RuleError('a "just us" moment stays here', 403)
    if (snap.hiddenAt) throw new RuleError('bring it back before sharing it', 403)
    if (snap.sharedTo?.[app.id]) throw new RuleError(`already in ${app.name}`, 409)
    const held = await heldRef(m, app.id).get()
    if (!held.exists) throw new RuleError(`link your ${app.name} account first`, 409)
    const key = (held.data() as { key: string }).key

    const ask = async (path: string, body: unknown) => {
      const res = await door(app, key, path, { method: 'POST', body }).catch(() => null)
      if (res?.status === 401) {
        await heldRef(m, app.id).delete()
        throw new RuleError(`${app.name} no longer takes this link. Link your account again.`, 409)
      }
      const out = (await res?.json().catch(() => null)) as Record<string, unknown> | null
      if (!res?.ok) throw new RuleError(`${app.name} did not take it${typeof out?.error === 'string' ? `: ${out.error}` : ''}. Try again.`, 409)
      return out ?? {}
    }

    let id: string
    const base = { sourceId: snap.id, caption: snap.caption }
    // One picture or clip's bytes into the other app's storage, on a ticket of its own. Returns the ticket, or
    // { filed, id } when the other app already has this moment.
    type Media = { kind: 'photo' | 'video'; width: number; height: number; paths: { original: string }; video?: Snap<M>['video'] }
    const upload = async (x: Media, sourceId: string) => {
      if (x.kind === 'photo') {
        const t = await ask('/ticket', { kind: 'photo', sourceId })
        if (t.filed) return t
        const { bytes, contentType } = await bytesOf(x.paths.original)
        const headers = t.headers && Object.keys(t.headers).length ? t.headers as Record<string, string> : { 'Content-Type': contentType ?? 'image/jpeg' }
        await put(app, String(t.url), headers, bytes)
        return t
      }
      const v = x.video
      if (!v) throw new RuleError('that video is not ready yet', 409)
      const video = await bytesOf(v.path)
      const t = await ask('/ticket', { kind: 'video', sourceId, contentType: v.contentType, size: video.bytes.length })
      if (t.filed) return t
      const rh = t.requiredHeaders as { video: Record<string, string>; poster: Record<string, string> }
      await put(app, String(t.videoUrl), rh.video, video.bytes)
      if (v.posterPath) await put(app, String(t.posterUrl), rh.poster, (await bytesOf(v.posterPath)).bytes)
      return t
    }
    const metaOf = (x: Media) => (x.kind === 'video' ? { meta: { durationSec: x.video!.durationSec, width: x.width, height: x.height } } : {})
    if (snap.kind === 'photo' || snap.kind === 'video') {
      const main = snap as unknown as Media
      const t = await upload(main, snap.id)
      if (t.filed) id = String(t.id)
      else {
        // A carousel: every extra goes up in order, then ONE filing carries them, so it lands whole or not at all.
        const more: Record<string, unknown>[] = []
        for (const [i, x] of ((snap.more ?? []) as unknown as Media[]).entries()) {
          const e = await upload(x, `${snap.id}-more-${i + 1}`)
          more.push({ kind: x.kind, photoId: e.photoId, ...metaOf(x) })
        }
        id = String((await ask('', { ...base, kind: snap.kind, photoId: t.photoId, clientTakenAt: snap.takenAt, ...metaOf(main), ...(more.length ? { more } : {}) })).id)
      }
    } else {
      const v = snap.voice
      if (!v) throw new RuleError('that voice note is not ready yet', 409)
      const voice = await bytesOf(v.path)
      const t = await ask('/ticket', { kind: 'voice', sourceId: snap.id, contentType: v.contentType, size: voice.bytes.length, durationSec: v.durationSec })
      if (t.filed) id = String(t.id)
      else {
        if (!t.uploaded) await put(app, String(t.url), t.headers as Record<string, string>, voice.bytes)
        id = String((await ask('', { ...base, kind: 'voice', photoId: t.photoId, contentType: v.contentType, meta: { durationSec: v.durationSec } })).id)
      }
    }

    // The mark is written once; a double tap that reached the other app twice got the same id back.
    const sharedTo = await host.db().runTransaction(async (tx) => {
      const cur = await tx.get(ref)
      const data = cur.data() as Omit<Snap<M>, 'id'>
      const next = { ...(data.sharedTo ?? {}), [app.id]: data.sharedTo?.[app.id] ?? { at: now(), id } }
      tx.set(ref, { ...data, sharedTo: next })
      return next
    })
    return { id: snap.id, sharedTo }
  }

  return { issue, revokeIssued, revokeLink, caller, doorTicket, doorFile, hold, unhold, mine, share }
}

export type CowitnessLinks<M extends string> = ReturnType<typeof createCowitnessLinks<M>>
