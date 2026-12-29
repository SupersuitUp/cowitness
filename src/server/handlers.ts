import 'server-only'
import { after } from 'next/server'
import { announcementOf } from '../announce.js'
import { RuleError, isRuleError } from '../errors.js'
import { DEFAULT_FEATURES } from '../features.js'
import { validateCaptionLinks, type CaptionLink } from '../caption-links.js'
import { localTakenAt, validateVideoDims } from '../shared-rules.js'
import { isPluma, livePlumaByKey, parsePlumaItems, validateExtra } from '../pluma-rules.js'
import { PLUMA_CAPTION_MAX, validateCaption, validateCommentId } from '../snap-rules.js'
import { refuseOldConversation } from '../snap-discussion.js'
import { plumaPostRefusal } from '../pluma/post-check.js'
import { tagsToAnnounce } from '../tag-rules.js'
import type { PlumaExtra, Snap, SnapKind, SnapPatch } from '../types.js'
import type { CowitnessHost, PlumaItem, PlumaRefusal } from './host.js'
import { handle as handleWith, redirectToFile } from './http.js'
import { parseSnapPatch, parseSnapPhotoBody, parseSnapVideoBody } from './parse.js'
import { createCowitnessStore, type CowitnessStore } from './store.js'
import { changePlumaSettings, defaultPlumaCheck, readSwitches } from './pluma-switches.js'
import { createCowitnessLinks } from './links.js'
import { createPlumaKeys, plumaAllowed } from './pluma-keys.js'
import { createOnce, markUpload, OnceMoved, refuseOldPlugin, refuseWrongMember, uploadFor, validateOnce, type OnceClaim } from './once.js'
import { viewerCopy } from '../receipts.js'

type IdParams = { params: Promise<{ id: string }> }
type ReactionParams = { params: Promise<{ id: string; commentId: string }> }
// An optional catch-all (`[[...part]]`): Next hands it as an array, or a lone string.
type PartParams = { params: Promise<{ part?: string[] | string }> }
const partsOf = async (ctx: PartParams) => { const p = (await ctx.params).part; return p === undefined ? [] : Array.isArray(p) ? p : [p] }

// The handlers an app mounts at its own addresses, one line per route file. Moved from the route
// files of the app it was built in (see scripts/port/task12.json). Each route file still declares its own segment
// config (`runtime = 'nodejs'`, and `maxDuration = 300` on the two that transcribe), because Next.js
// reads those from the route file itself.
// A stand-in `store` (a test double) should call patchSnap's `before` with the snap as read: without
// it a tag patch is treated as tagging an untagged snap, and announced every time.
export function createCowitnessHandlers<M extends string>(host: CowitnessHost<M>, store: CowitnessStore<M> = createCowitnessStore(host)) {
  // The options are the store's, so routes paired with a prebuilt store answer as that store does.
  // A stand-in store that carries none runs with every option off.
  const features = store.features ?? DEFAULT_FEATURES
  // The host's own refusals ADD to the package's: a RuleError always reaches the client with its words.
  const handle = (fn: () => Promise<Response>) => handleWith(fn, (err) => isRuleError(err) || host.isRefusal?.(err) === true)
  const signedIn = async (req?: Request): Promise<M> => {
    const m = await host.member(req)
    if (!m) throw new RuleError('private', 403)
    return m
  }
  // An announcement runs after the write is committed, so its failure must never turn a saved snap
  // or comment into an error: the phone would send it again and file it twice. A throw, or a
  // promise that rejects later, goes to the host's log when it has one and is otherwise dropped.
  const quietly = (what: string, announce: () => unknown) => {
    const failed = (err: unknown) => { try { host.log?.(`announce ${what} failed`, err) } catch { /* a log that throws is dropped too */ } }
    try {
      const r = announce() as { then?: unknown } | undefined
      if (r && typeof r.then === 'function') (r as Promise<unknown>).then(undefined, failed)
    } catch (err) { failed(err) }
  }
  const tell = (m: M, snap: Snap<M>, patch: SnapPatch, now: string, before?: Snap<M>) => {
    if (patch.kind === 'comment-reaction') return tellCommentReaction(m, snap, patch, now, before)
    // With the shared discussion on, a reaction is news from the app's discussions, which announced it already.
    if (features.sharedDiscussion && patch.kind === 'reaction') return
    const a = announcementOf(m, snap, patch, now, features.witnessing)
    if (!a) return
    if (a.kind === 'message') quietly('message', () => host.announce.message(m, snap, a.comment))
    else if (a.kind === 'heart') quietly('heart', () => host.announce.heart(m, snap, a.comment))
    else if (a.kind === 'reaction' && host.announce.reacted && !before?.reactions?.some((r) => r.by === m && r.emoji === a.emoji)) quietly('reaction', () => host.announce.reacted!(m, snap, a.emoji))
    else if (a.kind === 'witnessed') quietly('witnessed', () => host.announce.witnessed(m, snap, a.firstWords))
    else if (a.kind === 'tagged') {
      // Only a change to a set that is not empty is news: the same tags again, or none, say nothing.
      const ids = tagsToAnnounce(before ?? {}, snap)
      if (ids && host.announce.tagged) quietly('tagged', () => host.announce.tagged!(m, snap, ids))
    }
  }
  // Only the request that put the mark on is news (the snap as read had none, and the mark is stamped with this request's
  // `now`), and never to the message's own author. Two taps in one millisecond are told once.
  const tellCommentReaction = (m: M, snap: Snap<M>, patch: Extract<SnapPatch, { kind: 'comment-reaction' }>, now: string, before?: Snap<M>) => {
    if (!patch.value) return
    const marked = (s?: Snap<M>) => s?.comments?.find((x) => x.id === patch.comment)?.reactions?.some((r) => r.by === m && r.emoji === patch.emoji)
    if (marked(before)) return
    const c = snap.comments?.find((x) => x.id === patch.comment)
    if (!c || c.by === m || !c.reactions?.some((r) => r.by === m && r.emoji === patch.emoji && r.at === now)) return
    if (host.announce.commentReacted) quietly('comment reaction', () => host.announce.commentReacted!(m, snap, c, patch.emoji))
    else if (patch.emoji === '❤️') quietly('heart', () => host.announce.heart(m, snap, c))
  }
  // A snap filed with tags is announced as tagged too, after it is announced as shared.
  const filed = (m: M, snap: Snap<M>) => {
    if (isPluma(snap)) return
    quietly('shared', () => host.announce.shared(m, snap))
    const ids = snap.tags
    if (ids?.length && host.announce.tagged) quietly('tagged', () => host.announce.tagged!(m, snap, ids))
  }

  // Linked apps (the `links` option). Off: every link route answers 404, and a filing that names
  // an app to also share to is filed as if it named none.
  const transcribeSoon = (id: string) => {
    if (host.transcription) after(async () => { try { await store.transcribeVoiceSnap(id) } catch (err) { console.error('voice snap transcription failed', err) } })
  }
  const linked = features.links
    ? createCowitnessLinks(host, store, features.links, (m, snap, kind) => { filed(m, snap); if (kind === 'voice') transcribeSoon(snap.id) })
    : null
  const linksOn = () => {
    if (!linked) throw new RuleError('not found', 404)
    return linked
  }
  // "Also share to": the apps a filing names, shared after the response has gone, each on its own.
  // A share that fails is logged and the moment stays filed here; its author can share it from the
  // moment itself later.
  // With carousels off, a snap is one picture, as it always was: a filing that carries more is refused before anything is read.
  const oneUnlessCarousels = (body: unknown) => {
    if (!features.carousels && body && typeof body === 'object' && 'more' in body) throw new RuleError('this app takes one picture a snap', 400)
  }
  const alsoShare = (m: M, snapId: string, body: unknown) => {
    const names = (body as { alsoShareTo?: unknown } | null)?.alsoShareTo
    if (!linked || !Array.isArray(names)) return
    for (const to of new Set(names.filter((n): n is string => typeof n === 'string'))) {
      after(async () => {
        try { await linked.share(m, snapId, to) } catch (err) { try { host.log?.(`also sharing to ${to} failed`, err) } catch { /* dropped */ } }
      })
    }
  }

  // Pluma keys: a Mac paired to one member (src/server/pluma-keys.ts).
  const plumaKeys = createPlumaKeys(host)
  const plumaOn = () => { if (!features.plumaPosts || !host.pluma) throw new RuleError('not found', 404) }
  // Member keys (host.keys): one connect yes on the app's own sheet grants the app's doors.
  const keysOn = () => { if (!features.memberKeys || !host.keys) throw new RuleError('not found', 404) }
  // Pairing and a key's own Macs answer when either Pluma posts or member keys are on.
  const pairingOn = () => { if (!((features.plumaPosts && host.pluma) || (features.memberKeys && host.keys))) throw new RuleError('not found', 404) }
  // Who may connect a computer: the session member, while they are one of the app's people (when it says who they are).
  const connecting = async (req: Request): Promise<M> => {
    keysOn()
    const m = await signedIn(req)
    if (host.people && !(await host.people()).some((p) => p.key === m)) throw new RuleError('private', 403)
    return m
  }

  // The member's own switches for their Pluma's posts. Session only: no agent key and no pluma key reaches it, so a
  // Pluma can never switch its own posting on, nor approve its own pairing. A member outside `members` sees
  // `{ allowed: false }` and nothing else.
  const settings = async (req: Request, change: boolean) => {
    plumaOn()
    const m = await signedIn(req)
    let paired: { mac: string } | undefined
    // A member outside `members` changes nothing at all: no record is written for them.
    if (change && !plumaAllowed(host, m)) throw new RuleError('this app has not opened Pluma posts to you', 403)
    if (change) paired = (await changePlumaSettings(host, m, ((await req.json()) ?? {}) as Record<string, unknown>)).paired
    if (!plumaAllowed(host, m)) return Response.json({ allowed: false })
    const sw = await readSwitches(host, m)
    return Response.json({
      allowed: true, posting: sw.posting, kinds: sw.kinds, words: host.pluma!.switches.words, kindsList: host.pluma!.switches.kinds,
      macs: await plumaKeys.macs(m), ...(paired ? { paired } : {}),
    })
  }

  return {
    // Member keys: the connect sheet's read and its yes, and the member's connected computers. Session only, so a key can
    // never connect another computer or widen itself. 404 unless memberKeys is on.
    keys: {
      // `?code=<userCode>` answers `{ mac, doors }` for a live code: which computer, and what the yes would grant.
      pair: {
        GET: (req: Request) => handle(async () => {
          const m = await connecting(req)
          const found = await plumaKeys.peekConnect(m, new URL(req.url).searchParams.get('code'))
          if (!found) throw new RuleError('not found', 404)
          return Response.json(found)
        }),
      },
      // The yes: body `{ pair }` binds the live code to the session member with the app's doors. Posting stays off.
      connect: {
        POST: (req: Request) => handle(async () => {
          const m = await connecting(req)
          const { pair } = ((await req.json().catch(() => null)) ?? {}) as { pair?: unknown }
          return Response.json(await plumaKeys.connect(m, pair))
        }),
      },
      // The member's connected computers, with each key's doors. DELETE body { id } revokes one of their own.
      macs: {
        GET: (req: Request) => handle(async () => { keysOn(); return Response.json(await plumaKeys.macs(await signedIn(req))) }),
        DELETE: (req: Request) => handle(async () => {
          keysOn()
          const m = await signedIn(req)
          const { id } = ((await req.json().catch(() => null)) ?? {}) as { id?: unknown }
          return Response.json(await plumaKeys.revoke(m, id))
        }),
      },
    },
    pluma: {
      settings: {
        GET: (req: Request) => handle(() => settings(req, false)),
        POST: (req: Request) => handle(() => settings(req, true)),
      },
      // The yes sheet's read before the tap: `?code=<userCode>` answers `{ mac }` for a live code, so the member sees which
      // Mac they connect. Session only; 404 for a code that is not live, or a member outside `members`.
      pair: {
        GET: (req: Request) => handle(async () => {
          plumaOn()
          const m = await signedIn(req)
          const found = await plumaKeys.peek(m, new URL(req.url).searchParams.get('code'))
          if (!found) throw new RuleError('not found', 404)
          return Response.json(found)
        }),
      },
      // The member's connected Macs (live pluma keys). Session only. DELETE body { id } revokes one of their own.
      macs: {
        GET: (req: Request) => handle(async () => { plumaOn(); return Response.json(await plumaKeys.macs(await signedIn(req))) }),
        DELETE: (req: Request) => handle(async () => {
          plumaOn()
          const m = await signedIn(req)
          const { id } = ((await req.json().catch(() => null)) ?? {}) as { id?: unknown }
          return Response.json(await plumaKeys.revoke(m, id))
        }),
      },
    },
    // The Mac posts a snap as one member (Broadcast). The app vouches for the request with its own
    // agent key through host.agent.member; the session is never read here. Filed and announced
    // exactly as the phone's own share, through the app's own upload pipeline.
    agent: (() => {
      // A paired computer's key (`cwp1_...`) files a person's ordinary moment, or reads one back, only in an app that says so
      // (`host.agent.pairedKeys`), and then the app's own check decides, as it does for any other agent key. In every
      // other app it is refused here before that check is asked, whatever the check would say.
      const isPlumaKey = (req: Request) => /^Bearer cwp1_/.test(req.headers.get('authorization') ?? '')
      const asAgent = async (req: Request, paired = false): Promise<M> => {
        if (isPlumaKey(req) && !paired) throw new RuleError('agent key required', 401)
        const m = host.agent ? await host.agent.member(req) : null
        if (!m) throw new RuleError('agent key required', 401)
        return m
      }
      const pairedKeys = () => host.agent?.pairedKeys === true
      // The member the app's own check names for a paired key, or null when the app does not take this key. A check built on
      // memberFromKey refuses (401 or 403) a key that lacks the app's door. Any other failure is a failure.
      const pairedMember = async (req: Request): Promise<M | null> => {
        try { return await host.agent!.member(req) } catch (err) {
          if (isRuleError(err) && (err.status === 401 || err.status === 403)) return null
          throw err
        }
      }
      const mint = () => {
        const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
        let id = ''
        while (id.length < 24) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < 248 && id.length < 24) id += abc[b % 62]
        return id
      }
      // Who a post is as (`as`) and which post it is (`once`), checked before anything is written. An app with
      // `namedPosts` takes no post without both.
      const once = createOnce(host)
      const needsName = () => host.agent?.namedPosts === true
      const named = (m: M, b: object, required = needsName()): Response | string | undefined => {
        const { as, once: name } = b as { as?: unknown; once?: unknown }
        if (as !== undefined && as !== m) return refuseWrongMember()
        if (required && (as === undefined || name === undefined)) return refuseOldPlugin()
        return name === undefined ? undefined : validateOnce(name)
      }
      // The member a key files Pluma posts as: a pluma key first, for the 'pluma' door (a key that does not act is 401 here, a
      // key without the door 403, never passed on), then the app's own check.
      const plumaMember = async (req: Request): Promise<M | null> => (await plumaKeys.member(req)) ?? (host.pluma!.member ? await host.pluma!.member(req) : null)
      type TicketBody = { kind?: unknown; contentType?: unknown; size?: unknown; durationSec?: unknown; caption?: unknown; extra?: unknown; purpose?: unknown; as?: unknown; once?: unknown }
      // A picture or clip of a Pluma post. With `only` its id says so, and no other door files it.
      const plumaTicket = async (m: M, b: TicketBody, only: boolean, on?: true): Promise<Response> => {
        if (b.as !== undefined && b.as !== m) return refuseWrongMember()
        if (!host.agent) throw new RuleError('this app takes no uploads from a Mac (host.agent is not set)', 404)
        // Posting off means no upload either: the same 409 not-on the post door gives, before any ticket is issued.
        if (!on && !(await readSwitches(host, m)).posting.on) return Response.json({ refused: 'not-on' }, { status: 409 })
        const t = b.kind === 'photo' ? await host.agent.photoTicket(m).then((p) => ({ photoId: p.photoId, url: p.url, headers: p.headers ?? {} })) : await host.agent.videoTicket(m, { contentType: b.contentType, size: b.size })
        return Response.json(only ? markUpload(t, 'pluma') : t)
      }
      // With `namedPosts`, a call that names nothing and says no purpose may be a computer asking for a Pluma post's picture, as
      // Supersuit did before `purpose`. A key the Pluma door takes gets that ticket, good for that door alone.
      const oldPlumaCall = async (req: Request, m: M, b: TicketBody): Promise<boolean> => {
        if (!needsName() || !features.plumaPosts || !host.pluma || b.as !== undefined || b.once !== undefined || (b.kind !== 'photo' && b.kind !== 'video')) return false
        try { return (await plumaMember(req)) === m && (await readSwitches(host, m)).posting.on } catch (err) {
          if (isRuleError(err) && (err.status === 401 || err.status === 403)) return false
          throw err
        }
      }
      return {
        ticket: {
          // A paired Mac (a pluma key with the 'pluma' door, when plumaPosts is on) gets photo and video tickets as its
          // member, from the app's own host.agent tickets, for the pictures of a Pluma post. Nothing else: a voice ticket is 401.
          // With `pairedKeys` the app is asked first, and a key it takes gets the tickets of an ordinary moment.
          POST: (req: Request) => handle(async () => {
            const asPluma = features.plumaPosts && host.pluma && isPlumaKey(req)
            const taken = asPluma && pairedKeys() ? await pairedMember(req) : null
            const pk = asPluma && !taken ? { m: await plumaKeys.requiredFor(req, 'pluma') } : null
            if (pk) {
              const b = ((await req.json()) ?? {}) as TicketBody
              if (b.kind !== 'photo' && b.kind !== 'video') throw new RuleError('agent key required', 401)
              return plumaTicket(pk.m, b, needsName() || b.purpose === 'pluma')
            }
            const m = taken ?? await asAgent(req, pairedKeys())
            const b = ((await req.json()) ?? {}) as TicketBody
            if (b.purpose !== undefined) {
              if (b.purpose !== 'pluma') throw new RuleError("purpose, when sent, must be 'pluma'", 400)
              plumaOn()
              if (b.kind !== 'photo' && b.kind !== 'video') throw new RuleError('a Pluma post takes photos and videos only', 400)
              const pm = await plumaMember(req)
              if (!pm) throw new RuleError('agent key required', 401)
              return plumaTicket(pm, b, true)
            }
            if (await oldPlumaCall(req, m, b)) return plumaTicket(m, b, true, true)
            const name = named(m, b)
            if (name instanceof Response) return name
            const issue = async () => {
              if (b.kind === 'photo') { const t = await host.agent!.photoTicket(m); return { photoId: t.photoId, url: t.url, headers: t.headers ?? {} } }
              if (b.kind === 'video') return host.agent!.videoTicket(m, { contentType: b.contentType, size: b.size })
              const t = await store.voiceUploadUrl(m, { snapId: mint(), contentType: b.contentType, size: b.size, durationSec: b.durationSec })
              return 'url' in t ? { photoId: t.snapId, url: t.url, headers: t.requiredHeaders } : { photoId: t.snapId, uploaded: true }
            }
            if (b.kind !== 'photo' && b.kind !== 'video' && b.kind !== 'voice') throw new RuleError('kind must be photo, video or voice', 400)
            if (name === undefined) return Response.json(await issue())
            return once.ticket(m, name, { kind: b.kind, ...(b.caption === undefined ? {} : { caption: validateCaption(b.caption) }), extra: b.extra === true }, issue)
          }),
        },
        file: {
          POST: (req: Request) => handle(async () => {
            const m = await asAgent(req, pairedKeys())
            const b = ((await req.json()) ?? {}) as { kind?: unknown; photoId?: unknown; contentType?: unknown; caption?: unknown; clientTakenAt?: unknown; meta?: { durationSec?: unknown; width?: unknown; height?: unknown; justUs?: unknown; tags?: unknown }; more?: unknown; justUs?: unknown; tags?: unknown }
            const name = named(m, b)
            if (name instanceof Response) return name
            // Who may see it, and its tags, beside the caption or in `meta`, for every kind. The store refuses what the app does not
            // have; a post is never filed wider than it was asked to be.
            if (b.justUs !== undefined && b.meta?.justUs !== undefined && b.justUs !== b.meta.justUs) throw new RuleError('justUs is sent twice, and the two differ', 400)
            const justUs = b.justUs ?? b.meta?.justUs, tags = b.tags ?? b.meta?.tags
            const noTags = tags === undefined || (Array.isArray(tags) && tags.length === 0)
            const audience = { ...(justUs === undefined ? {} : { justUs }), ...(noTags ? {} : { tags }) }
            // A carousel's extras ride in `more`, as on the person's own doors. Before 0.9.2 this door read only the named
            // fields, so the Mac's carousel was filed as its first picture alone, without a word (8 photos sent, 1 shown).
            oneUnlessCarousels(b)
            const more = 'more' in b ? { more: b.more } : {}
            // The same main picture again, with extras, joins them to the snap already filed without them; announced once only.
            // `at` is the place of that snap's own picture in the finished carousel, so it keeps the order it was picked in.
            const at = (b as { at?: unknown }).at ?? 0
            if (!Number.isInteger(at)) throw new RuleError('at must be a whole number', 400)
            const completed = async (photoId: string, extras: PlumaItem[] | undefined) => (extras?.length && name === undefined ? store.completeCarousel(m, photoId, extras, at as number, ...(justUs === true ? [{ justUs }] as const : [])) : null)
            // With a `once` this filing takes the post first, and the store creates the snap only while it still holds it.
            // The claim goes to the store as its own argument, never among the fields a body can fill.
            const filing = async <T>(kind: SnapKind, photoId: unknown, caption: unknown, extras: PlumaItem[] | undefined, file: (id: string, extras: { more?: PlumaItem[]; justUs?: unknown; tags?: unknown }, ...claim: OnceClaim[]) => Promise<T>, answer: (filed: T) => Snap<M>): Promise<Response> => {
              if (name === undefined) return Response.json(answer(await file(photoId as string, { ...audience, ...(extras ? { more: extras } : {}) })))
              const id = uploadFor(photoId, 'once')
              const own = extras?.map((x) => ({ ...x, photoId: uploadFor(x.photoId, 'once') }))
              const claim = await once.claim(m, name, { kind, caption: validateCaption(caption), justUs: justUs === true, uploadId: own?.some((x) => !x.photoId) ? '' : id })
              if (claim instanceof Response) return claim
              try {
                const snap = answer(await file(id, { ...audience, ...(own ? { more: own } : {}) }, claim))
                const link = host.agent?.snapUrl?.(snap.id)
                return Response.json({ ...snap, already: false, ...(link ? { link } : {}) })
              } catch (err) {
                if (err instanceof OnceMoved) return once.overtaken(claim)
                await once.release(claim).catch((e) => host.log?.('cowitness: a post that failed stays held until its lease ends', e))
                throw err
              }
            }
            const announced = (snap: Snap<M>) => { filed(m, snap); return snap }
            if (b.kind === 'photo') {
              const { photoId, caption, clientTakenAt, ...extra } = parseSnapPhotoBody({ photoId: b.photoId, caption: b.caption, clientTakenAt: b.clientTakenAt, ...more })
              const done = await completed(photoId, extra.more)
              if (done) return Response.json(done)
              return filing('photo', photoId, caption, extra.more, (id, x, ...claim) => store.finalizeSnapPhoto(m, id, { caption, clientTakenAt, ...x }, ...claim), announced)
            }
            if (b.kind === 'video') {
              const { photoId, caption, meta, ...extra } = parseSnapVideoBody({ photoId: b.photoId, caption: b.caption, takenAt: b.clientTakenAt, ...(b.meta ?? {}), ...more })
              const done = await completed(photoId, extra.more)
              if (done) return Response.json(done)
              return filing('video', photoId, caption, extra.more, (id, x, ...claim) => store.finalizeSnapVideo(m, id, { caption, meta, ...x }, ...claim), announced)
            }
            if (b.kind === 'voice') {
              return filing('voice', b.photoId, b.caption, undefined, (id, x, ...claim) => store.fileVoiceSnap(m, { snapId: id, contentType: b.contentType, durationSec: b.meta?.durationSec, caption: b.caption, ...x }, ...claim), ({ snap, created }) => {
                if (created) { announced(snap); transcribeSoon(snap.id) }
                return snap
              })
            }
            throw new RuleError('kind must be photo, video or voice', 400)
          }),
        },
        // A member's Pluma files a moment (Pluma posts). The app's own key check says which member; the origin is this
        // door's, never the body's. The check runs before the upload is claimed when the Mac calls the check door first,
        // and again here before anything is filed, so a refused post files nothing.
        pluma: (() => {
          const front = async (req: Request) => {
            plumaOn()
            const m = await plumaMember(req)
            if (!m) throw new RuleError('agent key required', 401)
            const b = ((await req.json()) ?? {}) as Record<string, unknown>
            const extra = validateExtra(b.extra)
            const caption = validateCaption(b.caption, PLUMA_CAPTION_MAX)
            if (Array.isArray(b.captionLinks) && b.captionLinks.length > 0 && typeof b.caption === 'string' && b.caption !== caption) throw new RuleError('captionLinks need a trimmed caption', 400)
            const captionLinks = validateCaptionLinks(caption, b.captionLinks)
            const had = livePlumaByKey(await store.readSnaps(), m, extra.key)
            return { m, b, extra, caption, captionLinks, had }
          }
          // The package's default check first (the member's switches), then the app's own check, then the package's own: the do-not-contact list and the
          // proof rule (src/pluma/post-check.ts, 'github' or 'picture'). The do-not-contact check always runs.
          const checked = async (m: Parameters<NonNullable<NonNullable<typeof host.pluma>['check']>>[0], input: { caption: string; captionLinks: CaptionLink[]; extra: PlumaExtra }, items: number): Promise<PlumaRefusal | null> => {
            const base = await defaultPlumaCheck(host, m, { what: 'post', ...input })
            if (base) return base
            const app = host.pluma!.check ? await host.pluma!.check(m, { what: 'post', ...input }) : null
            if (app) return app
            return plumaPostRefusal(input, { env: host.pluma!.env, proof: host.pluma!.proof ?? 'github', items })
          }
          const refusal = (r: PlumaRefusal) => Response.json({ ...(r.refused ? { refused: r.refused } : {}), ...(r.problems ? { problems: r.problems } : {}) }, { status: r.status })
          return {
            // Pairing (RFC 8628 device grant), no key: the Mac starts a code, the member's yes approves it, the Mac
            // claims its key once. 428 { pending: true } until the yes.
            pair: {
              start: {
                POST: (req: Request) => handle(async () => {
                  pairingOn()
                  const { mac } = ((await req.json().catch(() => null)) ?? {}) as { mac?: unknown }
                  return Response.json(await plumaKeys.start(mac))
                }),
              },
              claim: {
                POST: (req: Request) => handle(async () => {
                  pairingOn()
                  const { deviceCode } = ((await req.json().catch(() => null)) ?? {}) as { deviceCode?: unknown }
                  const r = await plumaKeys.claim(deviceCode)
                  return 'pending' in r ? Response.json(r, { status: 428 }) : Response.json(r)
                }),
              },
            },
            // On any live key, whatever its doors: GET lists its member's connected Macs; DELETE revokes this request's own key.
            macs: {
              GET: (req: Request) => handle(async () => { pairingOn(); return Response.json(await plumaKeys.macs((await plumaKeys.required(req)).m)) }),
              DELETE: (req: Request) => handle(async () => { pairingOn(); return Response.json(await plumaKeys.revokeSelf(req)) }),
            },
            check: {
              POST: (req: Request) => handle(async () => {
                const { m, b, extra, caption, captionLinks, had } = await front(req)
                if (had) return Response.json({ id: had.id, same: true })
                const refused = await checked(m, { caption, captionLinks, extra }, Number(b.itemCount ?? 1))
                return refused ? refusal(refused) : Response.json({ ok: true })
              }),
            },
            file: {
              POST: (req: Request) => handle(async () => {
                const { m, b, extra, caption, captionLinks, had } = await front(req)
                const items = parsePlumaItems(b).map((x) => ({ ...x, photoId: uploadFor(x.photoId, 'pluma') || x.photoId }))
                // The top-level clientTakenAt (either body shape) belongs to the main (first) item.
                if (typeof b.clientTakenAt === 'string') {
                  const main = items[0]
                  main.clientTakenAt ??= b.clientTakenAt
                }
                // Each video's meta is checked as the person's own video door checks it (in the door, after parsePlumaItems).
                for (const it of items) {
                  if (it.kind !== 'video' || !it.meta) continue
                  const dims = validateVideoDims(it.meta)
                  const takenAt = localTakenAt(it.meta.takenAt ?? it.clientTakenAt)
                  it.meta = { ...dims, ...(takenAt ? { takenAt } : {}) }
                }
                if (had) return Response.json({ id: had.id, same: true })
                const refused = await checked(m, { caption, captionLinks, extra }, items.length)
                if (refused) return refusal(refused)
                return Response.json({ id: (await store.filePlumaPost(m, items, { caption, captionLinks, extra })).id }, { status: 201 })
              }),
            },
          }
        })(),
        snap: {
          GET: (req: Request, { params }: IdParams) => handle(async () => {
            // Only the agent member's own snap, and only its witness state: another member's snap,
            // its signed media and its comments never leave through the agent key. A paired key reads only what the member
            // shared themselves: a post their Pluma filed carries their `by` too, and is answered as another's snap is.
            const m = await asAgent(req, pairedKeys())
            // `?once=<name>` asks where a post stands, whatever id the address carries (`<api>/agent/once?once=...`).
            const q = new URL(req.url).searchParams
            if (q.has('once')) {
              const name = named(m, { as: q.get('as') ?? undefined, once: q.get('once') }, false)
              return name instanceof Response ? name : Response.json(await once.look(m, name!))
            }
            const snap = await store.getSnapView(m, (await params).id)
            if (!snap || snap.by !== m || (isPlumaKey(req) && isPluma(snap))) return Response.json({ error: 'not found' }, { status: 404 })
            return Response.json({ id: snap.id, witnessedAt: snap.witnessedAt ?? null, ...(snap.witnessedBy ? { witnessedBy: snap.witnessedBy } : {}) })
          }),
        },
      }
    })(),
    // The archive: everything this person can see, newest first, with signed media.
    snaps: {
      GET: (req?: Request) => handle(async () => Response.json(await store.listSnaps(await signedIn(req)))),
    },
    // Body: { photoId, caption?, clientTakenAt? }. The bytes went up on the app's own photo ticket.
    photo: {
      POST: (req: Request) => handle(async () => {
        const m = await signedIn(req)
        const body = await req.json()
        oneUnlessCarousels(body)
        const { photoId, caption, clientTakenAt, ...extra } = parseSnapPhotoBody(body)
        const snap = await store.finalizeSnapPhoto(m, photoId, { caption, clientTakenAt, ...extra })
        filed(m, snap)
        alsoShare(m, snap.id, body)
        return Response.json(snap)
      }),
    },
    // Body: { photoId, caption?, durationSec, width, height, takenAt? }.
    video: {
      POST: (req: Request) => handle(async () => {
        const m = await signedIn(req)
        const body = await req.json()
        oneUnlessCarousels(body)
        const { photoId, caption, meta, ...extra } = parseSnapVideoBody(body)
        const snap = await store.finalizeSnapVideo(m, photoId, { caption, meta, ...extra })
        filed(m, snap)
        alsoShare(m, snap.id, body)
        return Response.json(snap)
      }),
    },
    snap: {
      GET: (req: Request, { params }: IdParams) => handle(async () => {
        const snap = await store.getSnapView(await signedIn(req), (await params).id)
        if (!snap) return Response.json({ error: 'not found' }, { status: 404 })
        return Response.json(snap)
      }),
      // `now` is decided here so the stamp on a heart or a witness is the one the announcement checks.
      PATCH: (req: Request, { params }: IdParams) => handle(async () => {
        const m = await signedIn(req)
        const id = (await params).id
        // With an option off its patch is refused with the words it always had, before the store is touched.
        const parsed = parseSnapPatch(await req.json(), { tags: features.tags, justUs: features.justUs, commentReactions: features.commentReactions })
        // Refused before the app claims a comment's pictures.
        if (features.sharedDiscussion) refuseOldConversation(parsed.kind)
        const patch = host.commentImages ? await host.commentImages.claim(m, parsed) : parsed
        const now = new Date().toISOString()
        let before: Snap<M> | undefined
        const snap = await store.patchSnap(m, id, patch, patch.kind === 'tag' || patch.kind === 'reaction' || patch.kind === 'comment-reaction' ? { now, before: (s) => { before = s } } : { now })
        // The comment is saved. Attaching its pictures is the app's bookkeeping, and a failure there
        // must not turn a saved comment into an error: the phone would send it again.
        if (host.commentImages) {
          try { await host.commentImages.attach(patch, { collection: 'snaps', id }, snap.comments) }
          catch (err) { try { host.log?.('commentImages.attach failed', err) } catch { /* a log that throws is dropped too */ } }
        }
        tell(m, snap, patch, now, before)
        return Response.json(viewerCopy(snap, m))
      }),
    },
    // Body: { commentId, contentType, durationSec, peaks?, text? }. The bytes are already in storage. The words
    // are written in after the response has gone, and only when this attach created the reaction and sent no words.
    reactions: {
      POST: (req: Request, { params }: IdParams) => handle(async () => {
        const m = await signedIn(req)
        const { id } = await params
        const body = (await req.json()) as { commentId: unknown; contentType: unknown; durationSec: unknown; expectedBy?: unknown; peaks?: unknown; text?: unknown }
        if (body.expectedBy !== undefined && body.expectedBy !== m) throw new RuleError('sign in as the person who recorded this reaction', 403)
        const commentId = validateCommentId(body.commentId)
        const { snap, created } = await store.attachReaction(m, id, body)
        // With the shared discussion on, filing it there told people and set its words going.
        if (features.sharedDiscussion) return Response.json(viewerCopy(snap, m))
        if (created && host.announce.spoken) {
          const c = snap.comments?.find((x) => x.id === commentId)
          if (c) quietly('spoken', () => host.announce.spoken!(m, snap, c))
        }
        // Filed with the words read over on the phone: written down already, so the transcriber is never asked.
        if (created && host.transcription && !(typeof body.text === 'string' && body.text.trim())) {
          after(async () => {
            try { await store.transcribeReaction(id, commentId) } catch (err) { console.error('reaction transcription failed', err) }
          })
        }
        return Response.json(viewerCopy(snap, m))
      }),
    },
    // Body: { contentType, size, durationSec, commentId }. The PUT must send exactly `requiredHeaders`.
    reactionUploadUrl: {
      POST: (req: Request, { params }: IdParams) => handle(async () => {
        const m = await signedIn(req)
        const body = (await req.json()) as { contentType: unknown; size: unknown; durationSec: unknown; commentId: unknown; expectedBy?: unknown }
        if (body.expectedBy !== undefined && body.expectedBy !== m) throw new RuleError('sign in as the person who recorded this reaction', 403)
        return Response.json(await store.reactionUploadUrl(m, (await params).id, body))
      }),
    },
    // Listen: a short-lived signed URL, behind the member check.
    reactionAudio: {
      GET: (req: Request, { params }: ReactionParams) => handle(async () => {
        const m = await signedIn(req)
        const { id, commentId } = await params
        return redirectToFile(await store.reactionAudioUrl(m, id, commentId), req)
      }),
    },
    // A person's own reminder times and "not today". The app runs sendDuePrompts from its own timer.
    prompts: {
      GET: (req: Request) => handle(async () => Response.json(await store.promptSettings(await signedIn(req)))),
      PATCH: (req: Request) => handle(async () => {
        const m = await signedIn(req)
        return Response.json(await store.savePromptSettings(m, await req.json()))
      }),
    },
    // A person's own notice switches (host.notices), mounted at `<api>/notices`. GET answers the
    // kinds this app tells people about and their switches; PATCH takes `{ <kind>: true|false }`.
    notices: {
      GET: (req: Request) => handle(async () => {
        const m = await signedIn(req)
        if (!host.notices) throw new RuleError('not found', 404)
        return Response.json({ kinds: store.noticeKinds(), settings: await store.noticeSettings(m) })
      }),
      PATCH: (req: Request) => handle(async () => {
        const m = await signedIn(req)
        if (!host.notices) throw new RuleError('not found', 404)
        return Response.json({ kinds: store.noticeKinds(), settings: await store.saveNoticeSettings(m, await req.json().catch(() => null)) })
      }),
    },
    // Body: { snapId, contentType, size, durationSec }. The PUT sends exactly `requiredHeaders`.
    voiceUploadUrl: {
      POST: (req: Request) => handle(async () => Response.json(await store.voiceUploadUrl(await signedIn(req), await req.json()))),
    },
    // Body: { snapId, contentType, durationSec, caption?, language?, justUs?, tags? }. The bytes are
    // already in storage. Announced and transcribed only when this call created the snap.
    voice: {
      POST: (req: Request) => handle(async () => {
        const m = await signedIn(req)
        const body = await req.json()
        const { alsoShareTo: _also, once: _once, as: _as, ...input } = (body ?? {}) as Record<string, unknown>
        const { snap, created } = await store.fileVoiceSnap(m, input as Parameters<typeof store.fileVoiceSnap>[1])
        if (created) {
          filed(m, snap)
          if (host.transcription) after(async () => { try { await store.transcribeVoiceSnap(snap.id) } catch (err) { console.error('voice snap transcription failed', err) } })
          alsoShare(m, snap.id, body)
        }
        return Response.json(snap)
      }),
    },
    // Linked apps, mounted at `<api>/links/[[...part]]`. A signed-in person: GET `<api>/links` (their
    // apps and whether each is linked), POST/DELETE `issue/<app>` (a key for an app that shares here;
    // the key is answered once), POST/DELETE `hold/<app>` (keep, or drop, a key another app issued).
    // The door, on a key and never a session: GET `door` (which app and which source the key is
    // for), POST `door/ticket`, POST `door` (file one moment), DELETE `door` (revoke this key).
    links: {
      GET: (req: Request, ctx: PartParams) => handle(async () => {
        const l = linksOn()
        const p = await partsOf(ctx)
        if (p.length === 0) return Response.json(await l.mine(await signedIn(req)))
        if (p.length === 1 && p[0] === 'door') {
          const c = await l.caller(req)
          return Response.json({ app: features.links ? features.links.self : null, from: c.from })
        }
        throw new RuleError('not found', 404)
      }),
      POST: (req: Request, ctx: PartParams) => handle(async () => {
        const l = linksOn()
        const p = await partsOf(ctx)
        if (p[0] === 'door' && p.length <= 2) {
          const c = await l.caller(req)
          const body = ((await req.json()) ?? {}) as Record<string, unknown>
          if (p.length === 2 && p[1] === 'ticket') return Response.json(await l.doorTicket(c, body))
          if (p.length === 1) return Response.json(await l.doorFile(c, body))
          throw new RuleError('not found', 404)
        }
        if (p.length === 2 && p[0] === 'issue') return Response.json(await l.issue(await signedIn(req), p[1]))
        if (p.length === 2 && p[0] === 'hold') {
          const m = await signedIn(req)
          const { key } = ((await req.json()) ?? {}) as { key?: unknown }
          return Response.json(await l.hold(m, p[1], key))
        }
        throw new RuleError('not found', 404)
      }),
      DELETE: (req: Request, ctx: PartParams) => handle(async () => {
        const l = linksOn()
        const p = await partsOf(ctx)
        if (p.length === 1 && p[0] === 'door') { await l.revokeLink((await l.caller(req)).linkId); return Response.json({ revoked: true }) }
        if (p.length === 2 && p[0] === 'issue') return Response.json(await l.revokeIssued(await signedIn(req), p[1]))
        if (p.length === 2 && p[0] === 'hold') return Response.json(await l.unhold(await signedIn(req), p[1]))
        throw new RuleError('not found', 404)
      }),
    },
    // Share one of the person's own moments into a linked app, once. Body: { to }. `<api>/[id]/share`.
    share: {
      POST: (req: Request, { params }: IdParams) => handle(async () => {
        const l = linksOn()
        const m = await signedIn(req)
        const { to } = ((await req.json()) ?? {}) as { to?: unknown }
        return Response.json(await l.share(m, (await params).id, to))
      }),
    },
    // Body: { language? }. Transcribes a voice snap again. No re-recording.
    voiceTranscribe: {
      POST: (req: Request, { params }: IdParams) => handle(async () => {
        const m = await signedIn(req)
        const { language } = (await req.json().catch(() => ({}))) as { language?: unknown }
        return Response.json(viewerCopy(await store.retranscribeVoiceSnap(m, (await params).id, language), m))
      }),
    },
    // Body: { language? }. Transcribes a reaction that is already filed, again. No re-recording.
    reactionTranscribe: {
      POST: (req: Request, { params }: ReactionParams) => handle(async () => {
        const m = await signedIn(req)
        const { id, commentId } = await params
        const { language } = (await req.json().catch(() => ({}))) as { language?: unknown }
        return Response.json(viewerCopy(await store.retranscribeReaction(m, id, commentId, language), m))
      }),
    },
  }
}

export type CowitnessHandlers<M extends string> = ReturnType<typeof createCowitnessHandlers<M>>
