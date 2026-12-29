import 'server-only'
import type { DocumentSnapshot } from 'firebase-admin/firestore'
import { RuleError, isRuleError } from '../errors.js'
import { CLIP_CONTENT_TYPES, CLIP_MAX_BYTES, validateClip } from '../shared-rules.js'
import {
  addVoiceReaction, applySnapPatch, archiveOf, assertCanShare, canAutoTranscribe, canRetranscribe, canSeeSnap, coverOf, cowitnessTile,
  failReactionTranscript, markTranscribing, newSnap, openOf, todayOf, earlierOf, openOrRecentOf, witnessedAndOlderOf, queueOf, reactionAudioPath, reactionTicket,
  reactionWords, setReactionTranscript, thumbPathOf, validateCaption, validateCommentId, PLUMA_CAPTION_MAX, validateReactionClip, witnessedOf, type ReactionTicket,
} from '../snap-rules.js'
import { snapRow, type SnapRow } from '../format.js'
import { spokenLanguage } from '../language.js'
import { parsePromptPatch, promptsDue, validPromptTimes } from '../prompts.js'
import { zoned } from '../zoned.js'
import { circleOf, resolveFeatures, type Circle, type CowitnessFeatures } from '../features.js'
import { TAGS_MAX_DEFAULT, validateJustUs, validateTags } from '../tag-rules.js'
import {
  VOICE_UPLOADER_KEY, assertMayRetranscribeVoice, failVoiceTranscript, isVoiceRun, markVoiceTranscribing, newVoiceSnap, setVoiceTranscript,
  validateClientId, voiceSnapPath, voiceSnapPaths,
} from '../voice-rules.js'
import type { CowitnessSummary, FiledMedia, MediaPaths, MediaSnap, MediaUrls, MoreUrls, PlumaExtra, PromptSettings, Recording, Snap, SnapPatch, SnapView, TagChoice, VoiceInfo } from '../types.js'
import type { CowitnessHost, PlumaItem } from './host.js'
import { viewerCopy } from '../receipts.js'
import { voicePeaks } from '../discussion-thread.js'
import { noticeImagePath } from '../notices.js'
import { createNoticeSettings } from './notices.js'
import { refuseMarked, settle, takesNamed, type OnceClaim } from './once.js'
import { refuseOldConversation, withDiscussion } from '../snap-discussion.js'
import { personMoments, visibleMoments } from '../pluma-rules.js'
import type { CaptionLink } from '../caption-links.js'

// Cowitness at the edge: read, call one rule, write. Every decision is in ../snap-rules.ts.
// Moved from the app it was built in; what was that app's own (the database, the bucket, the
// media pipeline, the transcriber) is now asked of the host.
const REACTION_UPLOAD_WINDOW_MS = 15 * 60 * 1000
const nowIso = () => new Date().toISOString()

// An option the app turned on without the part it needs would fail on a person's first tap; it
// fails here instead, when the app starts, naming what is missing.
// A part that is there but the wrong shape (a host written without types) is refused the same way.
export function assertHostFits<M extends string>(host: CowitnessHost<M>, f: CowitnessFeatures): void {
  const missing: string[] = []
  const isFn = (v: unknown) => typeof v === 'function'
  const isText = (v: unknown) => typeof v === 'string' && v.length > 0
  if ((f.witnessing === 'audience' || f.justUs) && !isFn(host.people)) missing.push('people() (for the audience kind or "just us")')
  if (f.tags) {
    if (!isFn(host.tags?.list)) missing.push('tags.list() (for tags)')
    const max = host.tags?.max
    if (max !== undefined && !(Number.isInteger(max) && max > 0)) missing.push('tags.max as a whole number above 0 (for tags)')
  }
  if (f.prompts) {
    const p = host.prompts as Partial<NonNullable<CowitnessHost<M>['prompts']>> | undefined
    if (!p || typeof p !== 'object') missing.push('prompts (for capture reminders)')
    else {
      if (!isText(p.collection)) missing.push('prompts.collection (for capture reminders)')
      if (!isText(p.timeZone)) missing.push('prompts.timeZone (for capture reminders)')
      for (const fn of ['people', 'save', 'nudge'] as const) if (!isFn(p[fn])) missing.push(`prompts.${fn}() (for capture reminders)`)
    }
  }
  if (f.links) {
    const l = host.links as Partial<NonNullable<CowitnessHost<M>['links']>> | undefined
    if (!l || typeof l !== 'object') missing.push('links (for linked apps)')
    else {
      if (!isText(l.collection)) missing.push('links.collection (for linked apps)')
      if (!isFn(l.isMember)) missing.push('links.isMember() (for linked apps)')
      if (f.links.apps.some((a) => a.shareFrom) && (!isFn(l.photoTicket) || !isFn(l.videoTicket))) missing.push('links.photoTicket() and links.videoTicket() (to receive from a linked app)')
    }
  }
  if (f.plumaPosts && host.pluma?.member !== undefined && !isFn(host.pluma.member)) missing.push('pluma.member(), when set, a function (for pluma posts)')
  if (f.plumaPosts) {
    const sw = host.pluma?.switches as Partial<NonNullable<CowitnessHost<M>['pluma']>['switches']> | undefined
    const w = sw?.words as Partial<{ label: string; line: string; yes: string }> | undefined
    if (!sw || !Array.isArray(sw.kinds) || sw.kinds.length === 0 || !sw.kinds.every(isText)) missing.push('pluma.switches.kinds, a list of kinds of post (for pluma posts)')
    if (!w || !isText(w.label) || !isText(w.line) || !isText(w.yes)) missing.push('pluma.switches.words with label, line and yes (for pluma posts)')
    if (typeof sw?.postingDefault !== 'boolean') missing.push('pluma.switches.postingDefault, true or false (for pluma posts)')
    const yesTo = sw?.yesTo as unknown
    if (yesTo !== undefined && (!Array.isArray(yesTo) || !yesTo.every(isText) || !yesTo.includes(w?.label))) missing.push('pluma.switches.yesTo, when set, a list of labels with words.label in it, or a new yes would never count (for pluma posts)')
    if (!isText((host.pluma as { collection?: unknown } | undefined)?.collection)) missing.push('pluma.collection (for pluma posts)')
    if (!isFn(host.pluma?.pairUrl)) missing.push('pluma.pairUrl(), the settings link with a pairing code (for pluma posts)')
    const mem = (host.pluma as { members?: unknown } | undefined)?.members
    if (mem !== undefined && (!Array.isArray(mem) || !mem.every(isText))) missing.push('pluma.members, when set, a list of members (for pluma posts)')
  }
  if (f.memberKeys) {
    const k = host.keys as Partial<NonNullable<CowitnessHost<M>['keys']>> | undefined
    if (!k || typeof k !== 'object') missing.push('keys.collection, keys.doors, keys.pairUrl() and keys.pairText (for member keys)')
    else {
      if (!isText(k.collection)) missing.push('keys.collection (for member keys)')
      if (!Array.isArray(k.doors) || !k.doors.every(isText)) missing.push('keys.doors, a list of door names (for member keys)')
      if (!isFn(k.pairUrl)) missing.push('keys.pairUrl(), the connect link with a pairing code (for member keys)')
      if (!isText(k.pairText)) missing.push('keys.pairText, the words the Mac sends with the link (for member keys)')
      // Keys paired for Pluma posts live in pluma.collection; a different keys.collection would strand every one of them.
      if (f.plumaPosts && isText(k.collection) && k.collection !== (host.pluma as { collection?: unknown } | undefined)?.collection) missing.push('keys.collection equal to pluma.collection (for member keys with pluma posts)')
    }
  }
  if (f.sharedDiscussion) {
    const d = host.discussion as Partial<NonNullable<CowitnessHost<M>['discussion']>> | undefined
    if (!isText(d?.tile) || !isFn(d?.of)) missing.push('discussion.tile and discussion.of(), the app\'s discussions and the tile moments belong to (for the shared discussion)')
  }
  if (host.agent?.namedPosts === true && !takesNamed(host)) missing.push('media.fileMore(), or media.filesIntoRef: true when filePhoto and fileVideo file only into the ref they are handed (for agent.namedPosts)')
  if (host.notices !== undefined && !isText(host.notices?.collection)) missing.push('notices.collection (for notice settings)')
  if (missing.length) throw new Error(`cowitness: the host turned on options without ${missing.join(', ')}`)
}

// A page drawn from several store calls (what this person may do, the home, the tile) would ask the
// app who its people are once per call. Make the request's store from this host instead and it asks
// once for the whole request; make a new one for the next request, so a change in who is who shows.
// A host with no people() is handed back as it is.
// Call it per request, NEVER at module scope: a store made from it once per process keeps the people
// it first read until a redeploy, so a person moved from sharing to only witnessing would go on seeing
// "just us" snaps, and a failed first read would fail every request after it.
export function askPeopleOnce<M extends string>(host: CowitnessHost<M>): CowitnessHost<M> {
  if (typeof host.people !== 'function') return host
  const ask = host.people.bind(host)
  let asked: ReturnType<typeof ask> | undefined
  return { ...host, people: () => (asked ??= ask()) }
}

export function createCowitnessStore<M extends string>(host: CowitnessHost<M>) {
  const features = resolveFeatures(host.features)
  assertHostFits(host, features)
  // What the home holds and what the shelf holds, by the app's home option. Together they are every snap this person can see.
  const homeOf = (all: Snap<M>[], m: M, now: Date, ctx?: Circle<M>) =>
    features.home === 'today' ? todayOf(all, m, now, ctx) : features.home === 'open-or-recent' ? openOrRecentOf(all, m, now, ctx) : openOf(all, m, ctx)
  const shelfOf = (all: Snap<M>[], m: M, now: Date, ctx?: Circle<M>) =>
    features.home === 'today' ? earlierOf(all, m, now, ctx) : features.home === 'open-or-recent' ? witnessedAndOlderOf(all, m, now, ctx) : witnessedOf(all, m, ctx)
  const snaps = () => host.db().collection(host.collection)
  const snapFrom = (doc: DocumentSnapshot): Snap<M> => ({ id: doc.id, ...(doc.data() as Omit<Snap<M>, 'id'>) })
  // The sharedDiscussion option: the app's discussions, with its moments tile checked on first use. A tile with no seed
  // would show every old conversation as empty, and one that keeps no voice would lose what a witness says.
  const tile = host.discussion?.tile as string
  let checked = false
  const talks = () => {
    const d = host.discussion!.of()
    if (!checked) {
      const facts = d.tileFacts(tile)
      if (!facts.seeded) throw new Error(`cowitness: sharedDiscussion needs the discussions host to have a seed (snapDiscussionSeed) for the ${tile} tile`)
      if (!facts.voice) throw new Error(`cowitness: sharedDiscussion needs the ${tile} tile to keep voice (voice: 'kept', with storage)`)
      checked = true
    }
    return d
  }
  // The moment as everyone reads it: with the option on, its conversation is its discussion's.
  const withTalk = async (s: Snap<M>): Promise<Snap<M>> => (features.sharedDiscussion ? withDiscussion<M, Snap<M>>(s, await talks().stored(tile, s.id)) : s)
  // A voice snap has no picture, so it never goes near the app's media pipeline: its one URL is
  // its recording's, signed behind the same visibility check as every other snap's media.
  const withUrls = async (s: Snap<M>): Promise<SnapView<M>> => (s.kind === 'voice'
    ? { ...s, more: undefined, thumbUrl: null, displayUrl: null, ...(s.voice ? { audioUrl: await host.media.signedUrl(s.voice.path) } : {}) }
    : { ...s, more: undefined, ...(await mediaUrlsOf(s as MediaSnap<M>)) })
  // A carousel's extras are signed by the app's own urls() when it signs them; else each one goes through that same call
  // on its own, as a one-picture snap, so every app draws a carousel with no code of its own.
  const mediaUrlsOf = async (s: MediaSnap<M>): Promise<MediaUrls> => {
    const urls = await host.media.urls(s)
    if (!s.more?.length || urls.more) return urls
    const more: MoreUrls[] = await Promise.all(s.more.map(async (x, i) => {
      const u = await host.media.urls({ ...s, id: `${s.id}~${i + 1}`, kind: x.kind, width: x.width, height: x.height, paths: x.paths, video: x.video, more: undefined } as MediaSnap<M>)
      return { kind: x.kind, thumbUrl: u.thumbUrl, displayUrl: u.displayUrl, ...(u.posterUrl !== undefined ? { posterUrl: u.posterUrl } : {}), ...(u.videoUrl ? { videoUrl: u.videoUrl } : {}) }
    }))
    return { ...urls, more }
  }
  // The one image a tile shows, signed alone; a row the page never draws (the streak's) signs nothing.
  const tileRow = async (s: Snap<M>): Promise<SnapRow> => {
    const path = thumbPathOf(s)
    return snapRow(s, path ? await host.media.signedUrl(path) : null, features.tileReactions)
  }
  const audioFile = (snapId: string, commentId: string, contentType: string) =>
    host.storage.bucket().file(reactionAudioPath(host.storage.prefix, snapId, commentId, contentType))

  const needsCircle = features.witnessing === 'audience' || features.justUs
  // Built only when an option needs it, so an app with none on reads exactly what it read before.
  const circle = async (): Promise<Circle<M> | undefined> => (needsCircle ? circleOf(features.witnessing, await host.people!()) : undefined)
  const tagSet = async (): Promise<ReadonlySet<string> | undefined> =>
    (features.tags ? new Set((await host.tags!.list()).map((t) => t.id)) : undefined)
  const maxTags = host.tags?.max ?? TAGS_MAX_DEFAULT
  // Who sees pluma moments: the app's viewers whenever it names them (whether or not the feature is on, so a switched-off
  // app never widens who can see a stored one), else everyone who sees the app. Read once per call.
  const plumaViewers = async (): Promise<ReadonlySet<string> | undefined> =>
    (host.pluma?.viewers ? new Set(await host.pluma.viewers()) : undefined)
  const seen = async (m: M): Promise<Snap<M>[]> => visibleMoments(await readSnaps(), m, await plumaViewers())
  // What a filing carries beyond its media, checked before the app's pipeline is touched.
  async function filingExtras(m: M, input: { justUs?: unknown; tags?: unknown }): Promise<{ justUs?: true; tags?: string[] }> {
    const ctx = await circle()
    assertCanShare(m, ctx)
    const justUs = validateJustUs(input.justUs, features.justUs)
    // Someone who does not share would file a snap even they could not be counted among; refused instead.
    if (justUs && ctx && !ctx.sharers.has(m)) throw new RuleError('only someone who shares can mark a snap "just us"', 400)
    const tags = input.tags === undefined ? undefined : validateTags(input.tags, await tagSet(), maxTags)
    return { ...(justUs ? { justUs } : {}), ...(tags ? { tags } : {}) }
  }

  // The extras of a carousel, filed with no snap record of their own. The app's own fileMore when it has one; else each
  // one goes through the app's own photo or video pipeline, into a side list (`<collection>-more/<id>`, a receipt naming
  // the snap it belongs to), so its ticket is checked and claimed exactly as a single picture's is. That route needs a
  // pipeline that files into the `into.ref` it is handed; an app whose pipeline pins its own record must supply fileMore.
  const fileExtras = async (m: M, snapId: string, items: PlumaItem[]): Promise<MediaPaths[]> => (await fileUploads(m, snapId, items)).map(({ takenAt: _t, ...x }) => x)
  async function fileUploads(m: M, snapId: string, items: PlumaItem[]): Promise<(MediaPaths & { takenAt?: string })[]> {
    if (!items.length) return []
    if (host.media.fileMore) return host.media.fileMore(m, items)
    const side = host.db().collection(`${host.collection}-more`)
    const out: (MediaPaths & { takenAt?: string })[] = []
    for (const it of items) {
      let filed: FiledMedia | undefined
      const into = {
        ref: side.doc(it.photoId),
        record: (media: FiledMedia) => {
          filed = media
          return { by: m, snapId, kind: media.kind, width: media.width, height: media.height, paths: media.paths, ...(media.video ? { video: media.video } : {}), createdAt: nowIso() } as unknown as Omit<Snap<M>, 'id'>
        },
      }
      if (it.kind === 'photo') await host.media.filePhoto(m, it.photoId, it.clientTakenAt, into)
      else await host.media.fileVideo(m, it.photoId, it.meta!, into)
      if (!filed) throw new Error('the media pipeline filed no picture')
      out.push({ ...pathsOf(filed), takenAt: filed.takenAt })
    }
    return out
  }

  const pathsOf = (x: MediaPaths): MediaPaths => ({ kind: x.kind, width: x.width, height: x.height, paths: x.paths, ...(x.video ? { video: x.video } : {}) })

  // A post with a `once` (once.ts). The app's pipeline checks and claims every upload and writes the copies, but creates no snap:
  // the package creates it here, in the one transaction that checks the post is still this filing's. So an overtaken filing
  // leaves copies in storage at worst, and never a second snap, whoever owns the media store.
  async function fileOnce(m: M, items: PlumaItem[], claim: OnceClaim, record: (media: FiledMedia, more: MediaPaths[]) => Omit<Snap<M>, 'id'>): Promise<Snap<M>> {
    if (!takesNamed(host)) throw new Error('cowitness: a named post needs media.fileMore or media.filesIntoRef')
    const main = items[0]!
    const [lead, ...rest] = await fileUploads(m, main.photoId, items)
    const sent = main.meta?.takenAt ?? main.clientTakenAt
    const takenAt = lead!.takenAt ?? (sent && !Number.isNaN(Date.parse(sent)) ? sent : nowIso())
    const data = record({ ...pathsOf(lead!), takenAt } as FiledMedia, rest.map(pathsOf))
    const ref = snaps().doc(main.photoId)
    await host.db().runTransaction(async (tx) => {
      const markFiled = await settle(host, tx, claim)
      if ((await tx.get(ref)).exists) throw new RuleError('that snap already exists', 409)
      tx.create(ref, data)
      markFiled()
    })
    return { id: main.photoId, ...data }
  }

  // The photo went up on the app's own upload ticket, exactly as an album photo does; this files it
  // as a snap. The caption is checked first, so a bad one never costs the ticket. With `more`, the
  // extras are filed first and the main picture last, carrying them, so the snap exists once or not at all.
  async function finalizeSnapPhoto(
    m: M, photoId: string, input: { caption?: unknown; clientTakenAt?: string; justUs?: unknown; tags?: unknown; more?: PlumaItem[] }, claim?: OnceClaim,
  ): Promise<Snap<M>> {
    if (!claim) refuseMarked(photoId, ...(input.more ?? []).map((x) => x.photoId))
    const caption = validateCaption(input.caption)
    const extra = await filingExtras(m, input)
    if (claim) return fileOnce(m, [{ kind: 'photo', photoId, clientTakenAt: input.clientTakenAt }, ...(input.more ?? [])], claim, (media, x) => newSnap(m, media, caption, nowIso(), { ...extra, more: x }) as Omit<Snap<M>, 'id'>)
    const more = await fileExtras(m, photoId, input.more ?? [])
    const ref = snaps().doc(photoId)
    const data = await host.media.filePhoto(m, photoId, input.clientTakenAt, { ref, record: (media) => newSnap(m, media, caption, nowIso(), { ...extra, more }) as Omit<Snap<M>, 'id'> })
    return { id: photoId, ...data }
  }

  async function finalizeSnapVideo(
    m: M, photoId: string,
    input: { caption?: unknown; meta: { durationSec: number; width: number; height: number; takenAt?: string }; justUs?: unknown; tags?: unknown; more?: PlumaItem[] }, claim?: OnceClaim,
  ): Promise<Snap<M>> {
    if (!claim) refuseMarked(photoId, ...(input.more ?? []).map((x) => x.photoId))
    const caption = validateCaption(input.caption)
    const extra = await filingExtras(m, input)
    if (claim) return fileOnce(m, [{ kind: 'video', photoId, meta: input.meta }, ...(input.more ?? [])], claim, (media, x) => newSnap(m, media, caption, nowIso(), { ...extra, more: x }) as Omit<Snap<M>, 'id'>)
    const more = await fileExtras(m, photoId, input.more ?? [])
    const ref = snaps().doc(photoId)
    const data = await host.media.fileVideo(m, photoId, input.meta, { ref, record: (media) => newSnap(m, media, caption, nowIso(), { ...extra, more }) as Omit<Snap<M>, 'id'> })
    return { id: photoId, ...data }
  }

  // A snap filed with its main picture only, when its extras never reached the store (the Mac's door dropped `more` before
  // 0.9.2): the extras are filed now and joined to it, nothing else about it changes. Only its own author's, only once, and
  // null when there is no such snap, so the caller files a new one as usual. `at` is where the snap's own picture sits in
  // the finished carousel (0, the default, keeps it first), so a carousel keeps the order its pictures were picked in;
  // a place other than first moves photos only, since a video's own fields cannot be swapped onto a photo's record.
  async function completeCarousel(m: M, snapId: string, items: PlumaItem[], at = 0, asked: { justUs?: true } = {}): Promise<Snap<M> | null> {
    refuseMarked(snapId, ...items.map((x) => x.photoId))
    if (!items.length) return null
    const ref = snaps().doc(snapId)
    const doc = await ref.get()
    if (!doc.exists) return null
    const s = snapFrom(doc)
    if (s.by !== m) throw new RuleError('snap not found', 404)
    if (s.kind !== 'photo' && s.kind !== 'video') throw new RuleError('only a photo or video snap takes more pictures', 400)
    const open = (now: Snap<M>, justUs: true | undefined) => {
      if (justUs && !now.justUs) throw new RuleError('this snap is not "just us", so pictures that are cannot join it', 409)
      if (now.more?.length) throw new RuleError('this snap already carries its pictures', 409)
    }
    open(s, asked.justUs)
    if (!Number.isInteger(at) || at < 0 || at > items.length) throw new RuleError(`at must be a whole number from 0 to ${items.length}`, 400)
    if (at > 0 && (s.kind !== 'photo' || items[0]!.kind !== 'photo')) throw new RuleError('only a photo may lead in place of a photo', 400)
    const filed = await fileExtras(m, snapId, items)
    const own = s as unknown as MediaPaths
    const all: MediaPaths[] = [...filed]
    all.splice(at, 0, { kind: own.kind, width: own.width, height: own.height, paths: own.paths })
    const [lead, ...more] = all
    const head = at === 0 ? {} : { kind: lead!.kind, width: lead!.width, height: lead!.height, paths: lead!.paths }
    // Storing the pictures takes time, and the snap may have changed meanwhile. It is read again where they are joined to it: a
    // snap that was "just us" when this began, and is shown to more people now, gets none of them.
    return host.db().runTransaction(async (tx) => {
      const again = await tx.get(ref)
      const now = again.exists ? snapFrom(again) : null
      if (!now || now.by !== m) throw new RuleError('snap not found', 404)
      open(now, asked.justUs ?? s.justUs)
      const { id: _id, ...data } = { ...now, ...head, more } as Snap<M>
      tx.set(ref, data)
      return { ...data, id: snapId } as Snap<M>
    })
  }

  // A pluma moment: the app's own pipeline, exactly as a person's share, with the origin set here. No "just us", no tags.
  // One Pluma post, one snap: extras filed first (no record yet), then the main picture with `more` already in its record,
  // so a failure anywhere leaves no snap and the next run retries.
  async function filePlumaPost(m: M, items: PlumaItem[], input: { caption: string; captionLinks: CaptionLink[]; extra: PlumaExtra }): Promise<Snap<M>> {
    refuseMarked(...items.map((x) => x.photoId))
    const [main, ...rest] = items
    const caption = validateCaption(input.caption, PLUMA_CAPTION_MAX)
    const more = await fileExtras(m, main.photoId, rest)
    const ref = snaps().doc(main.photoId)
    const record = (media: FiledMedia) => newSnap(m, media, caption, nowIso(), { origin: 'pluma', plumaExtra: input.extra, captionLinks: input.captionLinks, more }) as Omit<Snap<M>, 'id'>
    const data = main.kind === 'photo'
      ? await host.media.filePhoto(m, main.photoId, main.clientTakenAt, { ref, record })
      : await host.media.fileVideo(m, main.photoId, main.meta!, { ref, record })
    return { id: main.photoId, ...data }
  }
  async function filePlumaPhoto(m: M, photoId: string, input: { caption?: unknown; clientTakenAt?: string; extra: PlumaExtra }): Promise<Snap<M>> {
    return filePlumaPost(m, [{ kind: 'photo', photoId, clientTakenAt: input.clientTakenAt }], { caption: validateCaption(input.caption, PLUMA_CAPTION_MAX), captionLinks: [], extra: input.extra })
  }
  async function filePlumaVideo(m: M, photoId: string, input: { caption?: unknown; meta: { durationSec: number; width: number; height: number; takenAt?: string }; extra: PlumaExtra }): Promise<Snap<M>> {
    return filePlumaPost(m, [{ kind: 'video', photoId, meta: input.meta }], { caption: validateCaption(input.caption, PLUMA_CAPTION_MAX), captionLinks: [], extra: input.extra })
  }

  // A few snaps a day between a few people: one read, filtered here, no composite index.
  async function readSnaps(): Promise<Snap<M>[]> {
    if (!features.sharedDiscussion) return (await snaps().get()).docs.map(snapFrom)
    const [q, all] = await Promise.all([snaps().get(), talks().allStored(tile)])
    return q.docs.map(snapFrom).map((s) => withDiscussion<M, Snap<M>>(s, all.get(s.id) ?? null))
  }

  async function listSnaps(m: M): Promise<SnapView<M>[]> {
    const ctx = await circle()
    return Promise.all(archiveOf(await seen(m), m, ctx).map((s) => withUrls(viewerCopy(s, m))))
  }

  // Everything the Cowitness home draws, from ONE read of the list.
  async function listCowitness(m: M): Promise<{ rows: SnapRow[]; streak: SnapRow[]; witnessed: number; queue: SnapView<M>[] }> {
    const ctx = await circle()
    const all = await seen(m)
    const now = new Date()
    const home = homeOf(all, m, now, ctx)
    const shelf = shelfOf(all, m, now, ctx)
    const [rows, queue] = await Promise.all([Promise.all(home.map(tileRow)), Promise.all(queueOf(all, m, ctx).map((s) => withUrls(viewerCopy(s, m))))])
    // A person who only witnesses has no streak, and an app with the streak off has none for anyone, so no rows for one are sent at all.
    const noStreak = features.streak === false || (ctx?.witnessing === 'audience' && !ctx.sharers.has(m))
    const streak = noStreak ? [] : archiveOf(personMoments(all), m, ctx).map((s) => snapRow(s))
    return { rows, queue, streak, witnessed: shelf.length }
  }

  async function listWitnessed(m: M): Promise<SnapRow[]> {
    const ctx = await circle()
    const all = await seen(m)
    // The shelf is whatever the home is not: witnessed snaps, or with the home as the last day, older ones.
    return Promise.all(shelfOf(all, m, new Date(), ctx).map(tileRow))
  }

  async function getSnapView(m: M, id: string): Promise<SnapView<M> | null> {
    const ctx = await circle()
    const doc = await snaps().doc(id).get()
    if (!doc.exists) return null
    const s = snapFrom(doc)
    if (visibleMoments([s], m, await plumaViewers()).length === 0) return null
    return canSeeSnap(s, m, ctx) ? withUrls(viewerCopy(await withTalk(s), m)) : null
  }

  // Read-apply-write, shared by every mutation. `update` throws to refuse, or returns null to leave
  // the snap exactly as read, unwritten.
  async function rewrite(id: string, update: (s: Snap<M>) => Snap<M> | null): Promise<Snap<M>> {
    const ref = snaps().doc(id)
    return host.db().runTransaction(async (tx) => {
      const doc = await tx.get(ref)
      if (!doc.exists) throw new RuleError('snap not found', 404)
      const current = snapFrom(doc)
      const updated = update(current)
      if (updated === null) return current
      const { id: _id, ...data } = updated
      tx.set(ref, data)
      return updated
    })
  }

  // `before` is handed the snap as it was read, so a route can tell a change from a repeat.
  async function patchSnap(m: M, id: string, patch: SnapPatch, opts: { now?: string; before?: (s: Snap<M>) => void } = {}): Promise<Snap<M>> {
    if (features.sharedDiscussion) refuseOldConversation(patch.kind)
    const ctx = await circle()
    const tags = patch.kind === 'tag' ? await tagSet() : undefined
    const viewers = await plumaViewers()
    const change = (p: SnapPatch) => (s: Snap<M>): Snap<M> => {
      if (visibleMoments([s], m, viewers).length === 0) throw new RuleError('snap not found', 404)
      // A hidden snap the caller cannot see answers exactly like one that does not exist.
      if (!canSeeSnap(s, m, ctx)) throw new RuleError('snap not found', 404)
      opts.before?.(s)
      return applySnapPatch(s, m, p, { now: opts.now, ctx, tags, maxTags, justUs: features.justUs, receipts: features.receipts }) as Snap<M>
    }
    if (!features.sharedDiscussion) return rewrite(id, change(patch))
    // A reaction on the moment is a mark on its discussion, announced from there.
    if (patch.kind === 'reaction') {
      const s = await visibleSnap(m, id)
      return withDiscussion<M, Snap<M>>(s, await talks().patch(tile, m, id, { kind: 'react', emoji: patch.emoji, value: patch.value }))
    }
    const words = patch.kind === 'witness' ? patch.text?.trim() : undefined
    if (!words) return withTalk(await rewrite(id, change(patch.kind === 'witness' ? { kind: 'witness' } : patch)))
    return witnessWithWords(m, id, words, opts.now ?? nowIso(), change({ kind: 'witness' }))
  }

  // Witnessed with words, with the conversation in the discussion: the receipt on the moment and the words in its
  // discussion are one transaction, so they can never disagree and a retry after a failure never says it twice.
  async function witnessWithWords(m: M, id: string, words: string, now: string, stamp: (s: Snap<M>) => Snap<M>): Promise<Snap<M>> {
    const d = talks()
    const ref = snaps().doc(id)
    const out = await host.db().runTransaction(async (tx) => {
      const doc = await tx.get(ref)
      if (!doc.exists) throw new RuleError('snap not found', 404)
      const was = snapFrom(doc)
      const seen = stamp(was)
      const { discussion, told } = await d.replyIn(tx, tile, m, id, words, now)
      const { id: _id, ...data } = seen
      tx.set(ref, data)
      return { snap: withDiscussion<M, Snap<M>>(seen, discussion), told, first: seen !== was }
    })
    // A first witness is announced to the author with these words in it; anyone else who wrote here hears of the reply.
    out.told(out.first ? [out.snap.by] : [])
    return out.snap
  }

  async function listQueue(m: M): Promise<SnapView<M>[]> {
    const ctx = await circle()
    return Promise.all(queueOf(await seen(m), m, ctx).map((s) => withUrls(viewerCopy(s, m))))
  }

  async function cowitnessSummary(m: M, lastSeenAt: string): Promise<CowitnessSummary> {
    const ctx = await circle()
    const all = await seen(m)
    const cover = coverOf(all, m, ctx)
    const coverUrl = cover ? await host.media.signedUrl(cover.paths.thumb) : null
    return cowitnessTile(all, m, lastSeenAt, coverUrl, ctx)
  }

  async function visibleSnap(m: M, id: string): Promise<Snap<M>> {
    const ctx = await circle()
    const doc = await snaps().doc(id).get()
    if (!doc.exists) throw new RuleError('snap not found', 404)
    const s = snapFrom(doc)
    if (visibleMoments([s], m, await plumaViewers()).length === 0) throw new RuleError('snap not found', 404)
    if (!canSeeSnap(s, m, ctx)) throw new RuleError('snap not found', 404)
    return s
  }

  // The signed PUT a reaction goes up with, straight to storage (a request body over 4.5 MB never
  // reaches a route). The id comes from the phone's own vault record, so a resend reuses it, and if
  // the bytes are already there nothing is signed at all: a second create-once PUT would only 412.
  async function reactionUploadUrl(
    m: M, snapId: string, input: { contentType: unknown; size: unknown; durationSec: unknown; commentId: unknown },
  ): Promise<ReactionTicket> {
    const { contentType } = validateReactionClip(input)
    const commentId = validateCommentId(input.commentId)
    await visibleSnap(m, snapId)
    if (features.sharedDiscussion) {
      const t = await talks().voiceUploadUrl(tile, m, snapId, { messageId: commentId, contentType: input.contentType, size: input.size, durationSec: input.durationSec })
      return 'uploaded' in t ? reactionTicket(commentId, true, '', {}) : reactionTicket(commentId, false, t.url, t.requiredHeaders)
    }
    const file = audioFile(snapId, commentId, contentType)
    const [exists] = await file.exists()
    if (exists) return reactionTicket(commentId, true, '', {})
    const extensionHeaders = { 'x-goog-content-length-range': `0,${CLIP_MAX_BYTES}`, 'x-goog-if-generation-match': '0' }
    const [url] = await file.getSignedUrl({
      version: 'v4', action: 'write', expires: Date.now() + REACTION_UPLOAD_WINDOW_MS, contentType, extensionHeaders,
    })
    return reactionTicket(commentId, false, url, { 'Content-Type': contentType, ...extensionHeaders })
  }

  // The recording is in storage; file it under the snap as a message. Idempotent by id, and
  // `created` tells the route whether to schedule a transcription at all.
  async function attachReaction(
    m: M, snapId: string, input: { commentId: unknown; contentType: unknown; durationSec: unknown; peaks?: unknown; text?: unknown },
  ): Promise<{ snap: Snap<M>; created: boolean }> {
    const commentId = validateCommentId(input.commentId)
    if (features.sharedDiscussion) {
      const s = await visibleSnap(m, snapId)
      const { discussion, created } = await talks().fileVoice(tile, m, snapId, { messageId: commentId, contentType: input.contentType, durationSec: input.durationSec, peaks: input.peaks, text: input.text })
      return { snap: withDiscussion<M, Snap<M>>(s, discussion), created }
    }
    const peaks = voicePeaks(input.peaks)
    const words = reactionWords(input.text)
    const ct = typeof input.contentType === 'string' ? input.contentType.split(';')[0].trim() : ''
    const file = audioFile(snapId, commentId, ct)
    const [exists] = await file.exists()
    if (!exists) throw new RuleError('that recording did not finish uploading', 404)
    const [md] = await file.getMetadata()
    const { contentType, durationSec } = validateReactionClip({ contentType: ct, size: Number(md.size), durationSec: input.durationSec })
    // With no transcriber the recording is filed settled: playable, with no words to wait for. With words sent with it
    // (read over on the phone), it is filed written down. `peaks` is the waveform the phone read from the take.
    const rec: Recording = { path: file.name, contentType, durationSec, ...(peaks ? { peaks } : {}), ...(host.transcription && !words ? { status: 'transcribing' as const } : {}) }
    const ctx = await circle()
    let created = false
    const snap = await rewrite(snapId, (s) => {
      // A snap kept from this person answers like one that does not exist; one hidden from them keeps its old answer.
      if ((s.hiddenAt === null || s.by === m) && !canSeeSnap(s, m, ctx)) throw new RuleError('snap not found', 404)
      created = !(s.comments ?? []).some((c) => c.id === commentId)
      return addVoiceReaction(s, m, commentId, rec, { now: nowIso(), ctx, ...(words ? { text: words } : {}) }) as Snap<M>
    })
    // Filed written down: the app hears about the words the way it does when the transcriber writes them (its search).
    if (created && words) return { snap: await transcriptSettled(Promise.resolve(snap)), created }
    return { snap, created }
  }

  async function reactionAudioUrl(m: M, snapId: string, commentId: string): Promise<string> {
    const s = await visibleSnap(m, snapId)
    // Asked of the discussion, so a note deleted there never plays from the old copy.
    if (features.sharedDiscussion) return talks().audioUrl(tile, m, snapId, commentId)
    const rec = s.comments?.find((c) => c.id === commentId && !c.discardedAt)?.recording
    if (!rec) throw new RuleError('recording not found', 404)
    return host.media.signedUrl(rec.path)
  }

  const transcriber = () => {
    if (!host.transcription) throw new RuleError('transcription is not available', 404)
    return host.transcription
  }

  async function transcriptSettled(result: Promise<Snap<M>>): Promise<Snap<M>> {
    const snap = await result
    try { await host.transcription?.settled?.(snap) }
    catch (err) { try { host.log?.('transcription.settled failed', err) } catch { /* committed words remain saved */ } }
    return snap
  }

  // The model call and the write of what came back, shared by the auto path and Try again. Both
  // callers marked the recording 'transcribing' in their own transaction first.
  async function finishTranscription(snapId: string, commentId: string, marked: Snap<M>, language: string): Promise<Snap<M>> {
    const t = transcriber()
    const c = (marked.comments ?? []).find((x) => x.id === commentId)!
    const rec = c.recording!
    // A run overtaken by a newer one (Try again after it stalled) writes nothing: not its words over
    // the newer ones, and not a cleared status while the newer run is still going.
    const stillThisRun = (s: Snap<M>) => {
      const was = (s.comments ?? []).find((x) => x.id === commentId)
      if (was?.discardedAt) return false
      const now = was?.recording
      return now?.status === 'transcribing' && rec.startedAt !== undefined && now.startedAt === rec.startedAt
    }
    let words: string
    try {
      const file = host.storage.bucket().file(rec.path)
      const [exists] = await file.exists()
      if (!exists) throw new RuleError('that recording is no longer in storage', 404)
      const [audio] = await file.download()
      words = await t.transcribe(audio, rec.contentType, { language, speaker: c.by })
    } catch (err) {
      console.error(`transcribeReaction: ${rec.path}`, err)
      // A refusal written for a reader (ours or the transcriber's own) keeps its words.
      const reason = (isRuleError(err) || host.isRefusal?.(err) === true) ? (err as Error).message : 'the recording could not be made out'
      return transcriptSettled(rewrite(snapId, (s) => (stillThisRun(s) ? failReactionTranscript(s, commentId, reason) as Snap<M> : null)))
    }
    return transcriptSettled(rewrite(snapId, (s) => (stillThisRun(s) ? setReactionTranscript(s, commentId, words) as Snap<M> : null)))
  }

  // The AUTO path, scheduled by the attach route right after it creates a reaction. A no-op unless
  // the recording is still exactly as attachReaction left it, so it can never run twice over one.
  async function transcribeReaction(snapId: string, commentId: string, language?: unknown): Promise<Snap<M>> {
    if (features.sharedDiscussion) return withDiscussion<M, Snap<M>>(await rewrite(snapId, () => null), await talks().transcribe(tile, snapId, commentId))
    const lang = spokenLanguage(language, transcriber().languages)
    let ran = true
    const marked = await rewrite(snapId, (s) => {
      const c = (s.comments ?? []).find((x) => x.id === commentId)
      if (!c?.recording || c.discardedAt) throw new RuleError('reaction not found', 404)
      if (!canAutoTranscribe(c.recording)) { ran = false; return s }
      return markTranscribing(s, commentId, lang === 'auto' ? undefined : lang, { now: nowIso() }) as Snap<M>
    })
    if (!ran) return marked
    return finishTranscription(snapId, commentId, marked, lang)
  }

  // Try again, from anyone who can see the snap. Refused with a conflict while a genuine
  // transcription is still live; recovers one the platform killed mid-run.
  async function retranscribeReaction(m: M, snapId: string, commentId: string, language?: unknown): Promise<Snap<M>> {
    if (features.sharedDiscussion) {
      const s = await visibleSnap(m, snapId)
      return withDiscussion<M, Snap<M>>(s, await talks().retry(tile, m, snapId, commentId))
    }
    const lang = spokenLanguage(language, transcriber().languages)
    const ctx = await circle()
    const marked = await rewrite(snapId, (s) => {
      if (!canSeeSnap(s, m, ctx)) throw new RuleError('snap not found', 404)
      const c = (s.comments ?? []).find((x) => x.id === commentId)
      if (!c?.recording || c.discardedAt) throw new RuleError('reaction not found', 404)
      if (!canRetranscribe(c.recording, c.at, nowIso())) throw new RuleError('this reaction is still being transcribed', 409)
      return markTranscribing(s, commentId, lang === 'auto' ? undefined : lang, { now: nowIso() }) as Snap<M>
    })
    return finishTranscription(snapId, commentId, marked, lang)
  }

  const voiceOn = () => { if (!features.voiceSnaps) throw new RuleError('voice notes are not on here', 404) }
  const voiceFile = (snapId: string, contentType: string) => host.storage.bucket().file(voiceSnapPath(host.storage.prefix, snapId, contentType))
  const audioType = (v: unknown) => {
    const ct = typeof v === 'string' ? v.split(';')[0].trim() : ''
    if (!(CLIP_CONTENT_TYPES as readonly string[]).includes(ct)) throw new RuleError('unsupported audio type', 400)
    return ct
  }
  // One id is one recording: the type its first upload went up as is the only one it ever has.
  async function assertOneType(snapId: string, contentType: string): Promise<void> {
    const mine = voiceSnapPath(host.storage.prefix, snapId, contentType)
    for (const path of voiceSnapPaths(host.storage.prefix, snapId)) {
      if (path === mine) continue
      const [there] = await host.storage.bucket().file(path).exists()
      if (there) throw new RuleError('that id is already a recording of another type', 409)
    }
  }
  // The bytes at a voice path are someone's only if the signed PUT that put them there was issued
  // to them: that PUT had to send the uploader header, so storage keeps who it was. Bytes nobody
  // signed for, or that someone else uploaded, are a ticket that is not this person's.
  async function ownUpload(m: M, file: ReturnType<typeof voiceFile>): Promise<{ size: number; contentType?: string }> {
    const [md] = await file.getMetadata()
    const meta = (md as { metadata?: Record<string, unknown> }).metadata
    if (meta?.[VOICE_UPLOADER_KEY] !== m) throw new RuleError('that recording is not yours to file', 403)
    return { size: Number(md.size), contentType: typeof md.contentType === 'string' ? md.contentType : undefined }
  }

  // The signed PUT a voice note goes up with, straight to storage. The id is the phone's own held
  // recording's, so a resend reuses it; if the bytes are already there nothing is signed, and a
  // second PUT to the same id is refused by storage itself (create-once).
  async function voiceUploadUrl(
    m: M, input: { snapId: unknown; contentType: unknown; size: unknown; durationSec: unknown },
  ): Promise<{ snapId: string; uploaded: true } | { snapId: string; url: string; requiredHeaders: Record<string, string> }> {
    voiceOn()
    assertCanShare(m, await circle())
    const snapId = validateClientId(input.snapId, 'snapId')
    const { contentType } = validateClip(input)
    if ((await snaps().doc(snapId).get()).exists) throw new RuleError('that snap already exists', 409)
    await assertOneType(snapId, contentType)
    const file = voiceFile(snapId, contentType)
    const [exists] = await file.exists()
    if (exists) {
      await ownUpload(m, file)
      return { snapId, uploaded: true as const }
    }
    const extensionHeaders = {
      'x-goog-content-length-range': `0,${CLIP_MAX_BYTES}`, 'x-goog-if-generation-match': '0', [`x-goog-meta-${VOICE_UPLOADER_KEY}`]: m as string,
    }
    const [url] = await file.getSignedUrl({ version: 'v4', action: 'write', expires: Date.now() + REACTION_UPLOAD_WINDOW_MS, contentType, extensionHeaders })
    return { snapId, url, requiredHeaders: { 'Content-Type': contentType, ...extensionHeaders } }
  }

  // Filed once per id: the same person filing the same id again gets the snap back (a resend after
  // a lost answer); anyone else is refused, so an id can never be taken over. Everything the phone
  // says is checked before storage is read, and the size is the bytes that actually arrived.
  async function fileVoiceSnap(
    m: M, input: { snapId: unknown; contentType: unknown; durationSec: unknown; caption?: unknown; language?: unknown; justUs?: unknown; tags?: unknown }, claim?: OnceClaim,
  ): Promise<{ snap: Snap<M>; created: boolean }> {
    if (!claim) refuseMarked(input.snapId)
    voiceOn()
    const snapId = validateClientId(input.snapId, 'snapId')
    const caption = validateCaption(input.caption)
    const extra = await filingExtras(m, input)
    const ct = audioType(input.contentType)
    const ref = snaps().doc(snapId)
    const existing = (s: Snap<M>) => {
      if (claim || s.by !== m || s.kind !== 'voice') throw new RuleError('that snap already exists', 409)
      return { snap: s, created: false }
    }
    const prior = await ref.get()
    if (prior.exists) return existing(snapFrom(prior))
    await assertOneType(snapId, ct)
    const file = voiceFile(snapId, ct)
    const [exists] = await file.exists()
    if (!exists) throw new RuleError('that recording did not finish uploading', 404)
    const stored = await ownUpload(m, file)
    if (stored.contentType && stored.contentType.split(';')[0].trim() !== ct) throw new RuleError('that recording is not the type it was sent as', 400)
    const { contentType, durationSec } = validateClip({ contentType: ct, size: stored.size, durationSec: input.durationSec })
    const language = host.transcription ? spokenLanguage(input.language, host.transcription.languages) : undefined
    // With no transcriber the recording is filed settled: playable, with no words to wait for.
    const voice: VoiceInfo = {
      path: file.name, contentType, durationSec, text: '',
      ...(language && language !== 'auto' ? { language } : {}), ...(host.transcription ? { status: 'transcribing' as const } : {}),
    }
    return host.db().runTransaction(async (tx) => {
      const doc = await tx.get(ref)
      const markFiled = claim ? await settle(host, tx, claim) : null
      if (doc.exists) return existing(snapFrom(doc))
      const data = newVoiceSnap(m, voice, caption, nowIso(), extra) as Omit<Snap<M>, 'id'>
      if (markFiled) { tx.create(ref, data); markFiled() } else tx.set(ref, data)
      return { snap: { id: snapId, ...data }, created: true }
    })
  }

  // The model call and the write of what came back, shared by the auto path and Try again.
  async function finishVoiceTranscription(snapId: string, marked: Snap<M>, language: string): Promise<Snap<M>> {
    const t = transcriber()
    const v = marked.voice!
    let words: string
    try {
      const f = host.storage.bucket().file(v.path)
      const [exists] = await f.exists()
      if (!exists) throw new RuleError('that recording is no longer in storage', 404)
      const [audio] = await f.download()
      words = await t.transcribe(audio, v.contentType, { language, speaker: marked.by })
    } catch (err) {
      console.error(`transcribeVoiceSnap: ${v.path}`, err)
      const reason = (isRuleError(err) || host.isRefusal?.(err) === true) ? (err as Error).message : 'the recording could not be made out'
      return transcriptSettled(rewrite(snapId, (s) => (isVoiceRun(s, v.startedAt) ? failVoiceTranscript(s, reason) as Snap<M> : null)))
    }
    return transcriptSettled(rewrite(snapId, (s) => (isVoiceRun(s, v.startedAt) ? setVoiceTranscript(s, words) as Snap<M> : null)))
  }

  // The AUTO path, scheduled by the voice route right after it files a snap. A no-op unless the
  // recording is still exactly as filed, so it can never run twice over one.
  async function transcribeVoiceSnap(snapId: string, language?: unknown): Promise<Snap<M>> {
    const lang = spokenLanguage(language, transcriber().languages)
    let ran = true
    const marked = await rewrite(snapId, (s) => {
      if (!s.voice || !canAutoTranscribe(s.voice)) { ran = false; return s }
      return markVoiceTranscribing(s, lang === 'auto' ? s.voice.language : lang, { now: nowIso() }) as Snap<M>
    })
    return ran ? finishVoiceTranscription(snapId, marked, marked.voice?.language ?? lang) : marked
  }

  // Try again: its author at any time but a live run, anyone else who can see it only a failed or
  // stalled run (assertMayRetranscribeVoice).
  async function retranscribeVoiceSnap(m: M, snapId: string, language?: unknown): Promise<Snap<M>> {
    voiceOn()
    const lang = spokenLanguage(language, transcriber().languages)
    const ctx = await circle()
    const marked = await rewrite(snapId, (s) => {
      if (!canSeeSnap(s, m, ctx)) throw new RuleError('snap not found', 404)
      assertMayRetranscribeVoice(s, m, nowIso())
      return markVoiceTranscribing(s, lang === 'auto' ? undefined : lang, { now: nowIso() }) as Snap<M>
    })
    return finishVoiceTranscription(snapId, marked, lang)
  }

  const promptsOn = () => {
    if (!features.prompts || !host.prompts) throw new RuleError('reminders are not on here', 404)
    return host.prompts
  }
  const report = (what: string, err: unknown) => { try { host.log?.(what, err) } catch { /* a log that throws is dropped too */ } }

  // Each reminder is claimed with create() BEFORE it is sent, so two overlapping runs, a late run
  // and a repeated run can never send the same slot on the same day twice (the claim's id is the
  // slot's key). A nudge that fails keeps its claim: a reminder sent twice is worse than one missed.
  async function sendDuePrompts(now: Date): Promise<string[]> {
    const p = promptsOn()
    const today = zoned(now, p.timeZone).dayKey
    const claims = host.db().collection(p.collection)
    const sent = new Set((await claims.where('dayKey', '==', today).get()).docs.map((d) => d.id))
    const done: string[] = []
    const people = (await p.people()).filter((x) => {
      if (validPromptTimes(x.times)) return true
      report('prompts.times invalid', { person: x.key })
      return false
    })
    for (const due of promptsDue(now, p.timeZone, people, sent)) {
      try { await claims.doc(due.slotKey).create({ dayKey: today, person: due.key, sentAt: now.toISOString() }) } catch (err) {
        // Already claimed (gRPC 6) is the normal "someone sent it"; anything else is reported.
        if ((err as { code?: unknown }).code !== 6) report('prompts.claim failed', err)
        continue
      }
      try { await p.nudge(due.key, due.slotKey) } catch (err) { report('prompts.nudge failed', err) }
      done.push(due.slotKey)
    }
    return done
  }

  async function promptPerson(m: M) {
    const p = promptsOn()
    const me = (await p.people()).find((x) => x.key === m)
    if (!me) throw new RuleError('you have no reminders here', 403)
    return { p, me }
  }

  async function promptSettings(m: M): Promise<PromptSettings & { today: string }> {
    const { p, me } = await promptPerson(m)
    return { times: me.times, snoozedUntil: me.snoozedUntil, today: zoned(new Date(), p.timeZone).dayKey }
  }

  async function savePromptSettings(m: M, body: unknown): Promise<PromptSettings> {
    const { p, me } = await promptPerson(m)
    const next = parsePromptPatch(body, { times: me.times, snoozedUntil: me.snoozedUntil }, zoned(new Date(), p.timeZone).dayKey)
    await p.save(m, next)
    return next
  }

  // What this person may do here. In the each-other kind everyone does both.
  async function whoAmI(m: M): Promise<{ share: boolean; witness: boolean }> {
    const ctx = await circle()
    if (ctx?.witnessing !== 'audience') return { share: true, witness: true }
    return { share: ctx.sharers.has(m), witness: ctx.witnesses.has(m) }
  }
  const tagChoices = async (): Promise<TagChoice[]> => (features.tags ? host.tags!.list() : [])

  // Each person's notice switches (host.notices), and who of some people wants a kind of notice.
  const notices = createNoticeSettings<M>({ db: () => host.db(), notices: host.notices, features })
  // The picture a notice about this snap may show, signed: a photo's thumbnail or a video's poster.
  // Null for a voice note or a video with no poster. Ask it only for someone mayHear allows.
  async function noticeImage(s: Snap<M>): Promise<string | null> {
    const path = noticeImagePath(s)
    return path ? host.media.signedUrl(path) : null
  }

  return {
    features, whoAmI, tagChoices,
    finalizeSnapPhoto, finalizeSnapVideo, completeCarousel, filePlumaPost, filePlumaPhoto, filePlumaVideo, readSnaps, listSnaps, listCowitness, listWitnessed, getSnapView, patchSnap,
    listQueue, cowitnessSummary, reactionUploadUrl, attachReaction, reactionAudioUrl, transcribeReaction, retranscribeReaction,
    sendDuePrompts, promptSettings, savePromptSettings,
    noticeSettings: notices.of, saveNoticeSettings: notices.save, noticeKinds: notices.kinds, hears: notices.hears, noticeImage,
    voiceUploadUrl, fileVoiceSnap, transcribeVoiceSnap, retranscribeVoiceSnap,
  }
}

export type CowitnessStore<M extends string> = ReturnType<typeof createCowitnessStore<M>>
