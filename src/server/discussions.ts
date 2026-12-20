import 'server-only'
import { after } from 'next/server'
import type { Firestore, Transaction } from 'firebase-admin/firestore'
import { RuleError, isRuleError } from '../errors.js'
import { CLIP_MAX_BYTES, audioExtension, validateCommentImages } from '../shared-rules.js'
import { validateReactionClip } from '../snap-rules.js'
import { spokenLanguage } from '../language.js'
import { VOICE_UPLOADER_KEY } from '../voice-rules.js'
import {
  addVoiceMessage, applyDiscussionPatch, awaitingWord, discussionRecipients, emptyDiscussion, messageIndex, parseDiscussionPatch,
  retryTranscript, settleTranscript, voicePeaks, voiceWords, type Discussion, type DiscussionPatch,
} from '../discussion-thread.js'
import { snapDiscussion } from '../snap-discussion.js'
import type { CommentImage, Recording, Snap } from '../types.js'
import type { Bucket, CowitnessHost } from './host.js'
import { handle as handleWith, redirectToFile } from './http.js'

// THE CONVERSATION UNDER A SHARED ITEM, for every tile an app lists: one Firestore record per item,
// under the item's own id, the pure rules in ../discussion-thread.ts deciding everything, and this
// file doing only what they cannot: asking the app whether this person sees the item, reading,
// writing, keeping voice notes, telling people, and counting. Moved from the Cofounders template's
// discussion store and widened to any group, kept voice and any app.

/** One tile whose items carry a conversation: where the conversations are kept, and whether a voice reply keeps its audio. */
export interface DiscussionTileSpec { collection: string; voice?: 'kept' | 'dictated' }

/** What one change is, for the people told about it. Never the words or the emoji. */
export interface DiscussionNews<M extends string> { kind: 'message' | 'reacted'; from: M; to: M[]; itemId: string; messageId?: string; voice?: boolean }

export type DiscussionCount = 'reaction' | 'reply-typed' | 'reply-voice' | 'transcribe-failed'

// Everything the app hands the conversation. It says who the people are, which items each person
// sees, who owns each item, and what each change becomes for the people told.
export interface DiscussionHost<M extends string, T extends string> {
  /** Who is signed in for this request, or null for a stranger. */
  member(req: Request): Promise<M | null>
  /** Called on use, never at import. */
  db(): Firestore
  tiles: Record<T, DiscussionTileSpec>
  /** Whether this person sees the item. Asked before every read and write, so a conversation never outreaches its item. */
  sees(tile: T, m: M, itemId: string): Promise<boolean>
  /** Who the item is by: told about every reply and every reaction on the item. Absent or null: `audience` stands in. */
  owner?(tile: T, itemId: string): Promise<M | null>
  /** Who sees the item, asked only when it has no owner. */
  audience?(tile: T, itemId: string): Promise<readonly M[]>
  /** An item's conversation from before it had one (old replies), read in the first read's transaction and written there once. */
  seed?(tile: T, itemId: string, tx: Transaction): Promise<Discussion | null>
  /** Called after a change is saved. A throw goes to `log`. */
  announce?(tile: T, e: DiscussionNews<M>): void | Promise<void>
  /** Called after a reply or a transcript lands, for search. */
  index?(tile: T, itemId: string): void
  /** Counts only, never words. */
  count?(tile: T, what: DiscussionCount, m: M): void
  /**
   * Pictures in a reply, uploaded and kept by the app with every other conversation's pictures. Absent: a reply with one
   * is refused, and everything else is as before.
   * `claim` runs before the message is written: refuse (a RuleError) a picture that is not this member's own, not
   * finished, or already sent, and answer each with the size the app measured.
   * `attach` runs after it is written, so whoever sees the item can open its pictures. It may be called again for the same message
   * (a resend after a lost answer), so it must be safe to repeat. A throw goes to `log`; the message stays.
   */
  commentImages?: {
    claim(tile: T, m: M, images: CommentImage[]): Promise<CommentImage[]>
    attach(tile: T, m: M, e: { itemId: string; messageId: string; images: CommentImage[] }): Promise<void>
  }
  /** Where kept voice notes go: `${prefix}discussions-audio/<tile>/<itemId>/<messageId>.<ext>`. Required for a tile with `voice: 'kept'`. */
  storage?: { bucket(): Bucket; prefix: string }
  /** A short-lived read link for one stored file. Absent: a 10-minute signed link from the bucket. */
  signedUrl?(path: string): Promise<string>
  /** Without it, a voice note is kept and plays, with no words under it. */
  transcription?: CowitnessHost<M>['transcription']
  /** The speaker's language for a transcription; anything the transcriber does not list is 'auto'. */
  languageOf?(m: M): Promise<string>
  /** Which of the app's own errors are refusals whose words go back to a person. */
  isRefusal?(err: unknown): boolean
  log?(message: string, err: unknown): void
  /** False: every route answers 404, as if it were not there. Absent: on. */
  on?(): boolean
}

type Ctx = { params: Promise<Record<string, string>> }
const ID = /^[A-Za-z0-9_-]{1,64}$/
const MESSAGE_ID = /^[A-Za-z0-9_-]{8,64}$/
const UPLOAD_WINDOW_MS = 15 * 60 * 1000
const READ_WINDOW_MS = 10 * 60 * 1000
const nowIso = () => new Date().toISOString()
const newMessageId = () => `m-${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`

export function createDiscussions<M extends string, T extends string>(host: DiscussionHost<M, T>) {
  const spec = (tile: T): DiscussionTileSpec => {
    const s = Object.hasOwn(host.tiles, tile) ? host.tiles[tile] : undefined
    if (!s) throw new RuleError('not found', 404)
    return s
  }
  const col = (tile: T) => host.db().collection(spec(tile).collection)
  const read = (itemId: string, data: object): Discussion => {
    const d = data as Partial<Discussion>
    return { messages: [], reactions: [], lastBy: null, updatedAt: new Date(0).toISOString(), ...d, itemId }
  }
  const write = ({ itemId: _id, ...rest }: Discussion) => rest
  const say = (message: string, err: unknown) => { try { host.log?.(message, err) } catch { /* a log that throws is dropped too */ } }
  // Work after the answer has gone: telling people, indexing, transcribing. A failure is logged, never answered.
  const later = (what: string, run: () => Promise<unknown>) => {
    const safe = () => run().catch((err) => say(`discussion: ${what} failed`, err))
    try { after(safe) } catch { void safe() }
  }
  const counted = (tile: T, what: DiscussionCount, m: M) => { try { host.count?.(tile, what, m) } catch (err) { say('discussion: count failed', err) } }
  const indexed = (tile: T, itemId: string) => { try { host.index?.(tile, itemId) } catch (err) { say('discussion: index failed', err) } }

  async function mustSee(tile: T, m: M, itemId: string): Promise<void> {
    spec(tile)
    if (typeof itemId !== 'string' || !ID.test(itemId) || !(await host.sees(tile, m, itemId))) throw new RuleError('not found', 404)
  }

  // The conversation as stored, or the item's old one (seeded), or empty. Inside a transaction.
  async function current(tile: T, itemId: string, tx: Transaction, now: string): Promise<{ d: Discussion; seeded: boolean }> {
    const doc = await tx.get(col(tile).doc(itemId))
    if (doc.exists) return { d: read(itemId, doc.data() as object), seeded: false }
    const seed = host.seed ? await host.seed(tile, itemId, tx) : null
    return seed ? { d: { ...seed, itemId }, seeded: true } : { d: emptyDiscussion(itemId, now), seeded: false }
  }

  // One read-change-write. `change` returns the conversation as it becomes, the same object when nothing changed.
  async function rewrite(tile: T, itemId: string, change: (d: Discussion, now: string) => Discussion): Promise<{ before: Discussion; next: Discussion }> {
    const ref = col(tile).doc(itemId)
    const now = nowIso()
    return host.db().runTransaction(async (tx) => {
      const { d: before, seeded } = await current(tile, itemId, tx, now)
      const next = change(before, now)
      if (next !== before || seeded) tx.set(ref, write(next))
      return { before, next }
    })
  }

  function tell(tile: T, kind: 'message' | 'reacted', from: M, d: Discussion, p: { kind: 'reply' } | { kind: 'react'; message?: number }, extra: { messageId?: string; voice?: boolean; /** Told another way about this same change. */ already?: readonly M[] } = {}) {
    if (!host.announce) return
    later(`announce ${kind}`, async () => {
      const owner = host.owner ? await host.owner(tile, d.itemId) : null
      const audience = owner === null && host.audience ? await host.audience(tile, d.itemId) : []
      const to = (discussionRecipients(d, from, p, owner, audience) as M[]).filter((x) => !extra.already?.includes(x))
      if (!to.length) return
      await host.announce!(tile, {
        kind, from, to, itemId: d.itemId,
        ...(extra.messageId ? { messageId: extra.messageId } : {}), ...(extra.voice ? { voice: true } : {}),
      })
    })
  }

  /** The conversation under one item this member sees (empty before anyone writes), or a 404 for one they do not. */
  async function get(tile: T, m: M, itemId: string): Promise<Discussion> {
    await mustSee(tile, m, itemId)
    const doc = await col(tile).doc(itemId).get()
    if (doc.exists) return read(itemId, doc.data() as object)
    if (!host.seed) return emptyDiscussion(itemId, new Date(0).toISOString())
    const ref = col(tile).doc(itemId)
    return host.db().runTransaction(async (tx) => {
      const { d, seeded } = await current(tile, itemId, tx, new Date(0).toISOString())
      if (seeded) tx.set(ref, write(d))
      return d
    })
  }

  // What cowitness's own store needs for a moment (host.discussion). None of these asks `sees`: the store has already
  // asked its own rules who sees the moment, and an app calling them must do the same.
  /** Whether a tile keeps voice notes and moves old conversations in. A tile not listed is a 404. */
  const tileFacts = (tile: T) => ({ voice: spec(tile).voice === 'kept' && !!host.storage, seeded: !!host.seed })
  /** The conversation as stored, or null before anyone opened or wrote in it. Writes nothing. */
  async function stored(tile: T, itemId: string): Promise<Discussion | null> {
    const doc = await col(tile).doc(itemId).get()
    return doc.exists ? read(itemId, doc.data() as object) : null
  }
  /** Every stored conversation of a tile, by item, in one read. Writes nothing. */
  async function allStored(tile: T): Promise<Map<string, Discussion>> {
    const got = await col(tile).get()
    return new Map(got.docs.map((doc) => [doc.id, read(doc.id, doc.data() as object)]))
  }
  /** A reply written inside the caller's own transaction, so it lands with the caller's write or not at all. Call it
   *  after the caller's reads and before its writes. `told` sends the news once the transaction has committed. */
  async function replyIn(tx: Transaction, tile: T, m: M, itemId: string, text: string, now: string): Promise<{ discussion: Discussion; told(already: readonly M[]): void }> {
    const { d } = await current(tile, itemId, tx, now)
    const next = applyDiscussionPatch(d, m, { kind: 'reply', text }, now, newMessageId)
    tx.set(col(tile).doc(itemId), write(next))
    return {
      discussion: next,
      told: (already) => {
        tell(tile, 'message', m, next, { kind: 'reply' }, { messageId: next.messages.at(-1)?.id, already })
        indexed(tile, itemId)
        counted(tile, 'reply-typed', m)
      },
    }
  }

  // A reply's pictures, claimed before it is written. One already filed under this id by this member is a resend: its
  // pictures were claimed the first time, and claiming them again would refuse it as already sent.
  async function claimed(tile: T, m: M, itemId: string, p: DiscussionPatch): Promise<DiscussionPatch> {
    if (p.kind !== 'reply') return p
    const images = validateCommentImages(p.images)
    if (!images?.length) return p
    if (!host.commentImages) throw new RuleError('pictures cannot be sent here', 400)
    const there = p.id === undefined ? undefined : (await stored(tile, itemId))?.messages.find((x) => x.id === p.id)
    return there?.by === m ? p : { ...p, images: await host.commentImages.claim(tile, m, images) }
  }
  async function attachPictures(tile: T, m: M, d: Discussion, id: unknown): Promise<void> {
    const msg = id === undefined ? d.messages.at(-1) : d.messages.find((x) => x.id === id)
    if (!host.commentImages || !msg?.id || !msg.images?.length) return
    try { await host.commentImages.attach(tile, m, { itemId: d.itemId, messageId: msg.id, images: msg.images }) }
    catch (err) { say('discussion: commentImages.attach failed', err) }
  }

  /** One change by one member, checked by the pure rules inside a transaction. Returns the conversation as it becomes. */
  async function patch(tile: T, m: M, itemId: string, p: DiscussionPatch): Promise<Discussion> {
    await mustSee(tile, m, itemId)
    const ready = await claimed(tile, m, itemId, p)
    const { before, next } = await rewrite(tile, itemId, (d, now) => applyDiscussionPatch(d, m, ready, now, newMessageId))
    if (ready.kind === 'reply' && Array.isArray(ready.images) && ready.images.length) await attachPictures(tile, m, next, ready.id)
    if (next === before) return next
    // Writing back is news; putting a reaction ON is news; taking one back, or a tap that changed nothing, is not.
    if (p.kind === 'reply') {
      tell(tile, 'message', m, next, { kind: 'reply' }, { messageId: next.messages.at(-1)?.id })
      indexed(tile, itemId)
      counted(tile, 'reply-typed', m)
    } else if (p.kind === 'delete') {
      // A deleted voice note leaves search too; nobody is told.
      indexed(tile, itemId)
    } else if (p.value === true) {
      const at = p.message === undefined ? undefined : messageIndex(next, p.message)
      tell(tile, 'reacted', m, next, { kind: 'react', message: at }, { messageId: at === undefined ? undefined : next.messages[at]?.id })
      counted(tile, 'reaction', m)
    }
    return next
  }

  /** The conversations under this tile's items that wait on this member's word, newest first. Items they no longer see drop out. */
  async function awaiting(tile: T, m: M): Promise<Discussion[]> {
    const got = await col(tile).where('lastBy', '!=', m).get()
    const waiting = got.docs.map((doc) => read(doc.id, doc.data() as object)).filter((d) => awaitingWord(d, m))
    const seen = await Promise.all(waiting.map((d) => host.sees(tile, m, d.itemId).catch(() => false)))
    return waiting.filter((_d, i) => seen[i]).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  /** Deletes an item's conversation inside the caller's own transaction, so it goes with the item. */
  function deleteIn(tx: Transaction, tile: T, itemId: string): void {
    tx.delete(col(tile).doc(itemId))
  }

  const voiceDir = (tile: T, itemId: string) => `${host.storage!.prefix}discussions-audio/${tile}/${itemId}/`

  /** Deletes an item's kept voice notes. Called after the transaction that deleted the item. */
  async function deleteVoice(tile: T, itemId: string): Promise<void> {
    spec(tile)
    if (!host.storage || !ID.test(itemId)) return
    await host.storage.bucket().deleteFiles({ prefix: voiceDir(tile, itemId) })
  }

  const kept = (tile: T) => {
    if (spec(tile).voice !== 'kept' || !host.storage) throw new RuleError('voice notes are not kept here', 404)
    return host.storage
  }
  const idOf = (v: unknown) => {
    if (typeof v !== 'string' || !MESSAGE_ID.test(v)) throw new RuleError('messageId must be 8 to 64 letters, numbers, - or _', 400)
    return v
  }
  const audioFile = (tile: T, itemId: string, messageId: string, contentType: string) =>
    kept(tile).bucket().file(`${voiceDir(tile, itemId)}${messageId}.${audioExtension(contentType)}`)
  // The bytes are someone's only if the signed PUT that put them there was issued to them: that PUT
  // had to send the uploader header, so storage keeps who it was.
  async function ownUpload(m: M, file: ReturnType<typeof audioFile>): Promise<number> {
    const [md] = await file.getMetadata()
    if ((md as { metadata?: Record<string, unknown> }).metadata?.[VOICE_UPLOADER_KEY] !== m) throw new RuleError('that recording is not yours to file', 403)
    return Number(md.size)
  }

  /**
   * The signed PUT a voice note goes up with, straight to storage. `messageId` is the phone's own held
   * recording's id, so a resend reuses it (one is minted when absent); if the bytes are already there
   * nothing is signed, since a second create-once PUT would only be refused.
   */
  async function voiceUploadUrl(
    tile: T, m: M, itemId: string, input: { messageId?: unknown; contentType: unknown; size: unknown; durationSec: unknown },
  ): Promise<{ messageId: string; uploaded: true } | { messageId: string; url: string; requiredHeaders: Record<string, string> }> {
    kept(tile)
    const { contentType } = validateReactionClip(input)
    const messageId = input.messageId === undefined ? newMessageId() : idOf(input.messageId)
    await mustSee(tile, m, itemId)
    const file = audioFile(tile, itemId, messageId, contentType)
    const [exists] = await file.exists()
    if (exists) { await ownUpload(m, file); return { messageId, uploaded: true } }
    const extensionHeaders = { 'x-goog-content-length-range': `0,${CLIP_MAX_BYTES}`, 'x-goog-if-generation-match': '0', [`x-goog-meta-${VOICE_UPLOADER_KEY}`]: m as string }
    const [url] = await file.getSignedUrl({ version: 'v4', action: 'write', expires: Date.now() + UPLOAD_WINDOW_MS, contentType, extensionHeaders })
    return { messageId, url, requiredHeaders: { 'Content-Type': contentType, ...extensionHeaders } }
  }

  /**
   * The note is in storage; file it as a message. Once per id; `created` says whether this call filed it. `peaks` is
   * the waveform the phone read from the take; `text` is words the person read over and sent with it, which file the
   * note already written down, so the transcriber is never asked.
   */
  async function attachVoice(
    tile: T, m: M, itemId: string, input: { messageId: unknown; contentType: unknown; durationSec: unknown; peaks?: unknown; text?: unknown },
  ): Promise<{ discussion: Discussion; created: boolean }> {
    kept(tile)
    const messageId = idOf(input.messageId)
    const peaks = voicePeaks(input.peaks)
    const words = voiceWords(input.text)
    const ct = typeof input.contentType === 'string' ? input.contentType.split(';')[0].trim() : ''
    await mustSee(tile, m, itemId)
    const file = audioFile(tile, itemId, messageId, ct)
    const [exists] = await file.exists()
    if (!exists) throw new RuleError('that recording did not finish uploading', 404)
    const size = await ownUpload(m, file)
    const { contentType, durationSec } = validateReactionClip({ contentType: ct, size, durationSec: input.durationSec })
    // With no transcriber the note is filed settled: playable, with no words to wait for.
    // With words sent with it, it is filed written down.
    const rec = (now: string): Recording => ({ path: file.name, contentType, durationSec, ...(peaks ? { peaks } : {}), ...(host.transcription && !words ? { status: 'transcribing' as const, startedAt: now } : {}) })
    const { before, next } = await rewrite(tile, itemId, (d, now) => addVoiceMessage(d, m, { id: messageId, recording: rec(now), ...(words ? { text: words } : {}) }, now))
    const created = !before.messages.some((x) => x.id === messageId)
    if (created && words) indexed(tile, itemId)
    return { discussion: next, created }
  }

  /** File a note and everything that follows from it: the news, the count, and its words written down after the answer. */
  async function fileVoice(tile: T, m: M, itemId: string, input: Parameters<typeof attachVoice>[3]): Promise<{ discussion: Discussion; created: boolean }> {
    const { discussion, created } = await attachVoice(tile, m, itemId, input)
    if (created) {
      const messageId = input.messageId as string
      tell(tile, 'message', m, discussion, { kind: 'reply' }, { messageId, voice: true })
      counted(tile, 'reply-voice', m)
      const waits = discussion.messages.find((x) => x.id === messageId)?.recording?.status === 'transcribing'
      if (host.transcription && waits) later('transcription', () => transcribe(tile, itemId, messageId))
    }
    return { discussion, created }
  }

  async function audioUrl(tile: T, m: M, itemId: string, messageId: string): Promise<string> {
    const d = await get(tile, m, itemId)
    const rec = d.messages.find((x) => x.id === messageId)?.recording
    if (!rec) throw new RuleError('recording not found', 404)
    if (host.signedUrl) return host.signedUrl(rec.path)
    const [url] = await kept(tile).bucket().file(rec.path).getSignedUrl({ version: 'v4', action: 'read', expires: Date.now() + READ_WINDOW_MS })
    return url
  }

  const transcriber = () => {
    if (!host.transcription) throw new RuleError('transcription is not available', 404)
    return host.transcription
  }

  // The model call and the write of what came back. The note was marked 'transcribing' at `startedAt`
  // first; a run overtaken by a newer one (Try again after it stalled) writes nothing.
  async function finish(tile: T, itemId: string, messageId: string, by: string, rec: Recording): Promise<Discussion> {
    const t = transcriber()
    let out: { text: string } | { failed: string }
    try {
      const file = kept(tile).bucket().file(rec.path)
      const [exists] = await file.exists()
      if (!exists) throw new RuleError('that recording is no longer in storage', 404)
      const [audio] = await file.download()
      const language = spokenLanguage(host.languageOf ? await host.languageOf(by as M) : 'auto', t.languages)
      out = { text: await t.transcribe(audio, rec.contentType, { language, speaker: by as M }) }
    } catch (err) {
      say(`discussion: transcription of ${rec.path} failed`, err)
      // A refusal written for a reader (ours or the transcriber's own) keeps its words.
      out = { failed: (isRuleError(err) || host.isRefusal?.(err) === true) ? (err as Error).message : 'the recording could not be made out' }
    }
    const { next } = await rewrite(tile, itemId, (d) => {
      const now = d.messages.find((x) => x.id === messageId)?.recording
      return now?.status === 'transcribing' && now.startedAt === rec.startedAt ? settleTranscript(d, messageId, out) : d
    })
    const settledRec = next.messages.find((x) => x.id === messageId)?.recording
    if (settledRec?.status === 'failed') counted(tile, 'transcribe-failed', by as M)
    else if (settledRec && !settledRec.status) indexed(tile, itemId)
    return next
  }

  /** The automatic run, scheduled by attach. A no-op unless the note is still waiting for its words. */
  async function transcribe(tile: T, itemId: string, messageId: string): Promise<Discussion> {
    transcriber()
    const doc = await col(tile).doc(itemId).get()
    const d = doc.exists ? read(itemId, doc.data() as object) : emptyDiscussion(itemId, nowIso())
    const msg = d.messages.find((x) => x.id === messageId)
    if (!msg?.recording) throw new RuleError('recording not found', 404)
    if (msg.recording.status !== 'transcribing') return d
    return finish(tile, itemId, messageId, msg.by, msg.recording)
  }

  /** Try again, by the note's author, once it failed or its run stalled. Waits for the words. */
  async function retry(tile: T, m: M, itemId: string, messageId: string): Promise<Discussion> {
    kept(tile)
    transcriber()
    await mustSee(tile, m, itemId)
    const { next } = await rewrite(tile, itemId, (d, now) => retryTranscript(d, idOf(messageId), m, now))
    const msg = next.messages.find((x) => x.id === messageId)!
    return finish(tile, itemId, messageId, msg.by, msg.recording!)
  }

  // Every route: 404 with the setting off, 403 for a stranger, a refusal in its own words.
  const handle = (fn: () => Promise<Response>) => handleWith(fn, (err) => isRuleError(err) || host.isRefusal?.(err) === true)
  const signedIn = async (req: Request): Promise<M> => {
    if (host.on && !host.on()) throw new RuleError('not found', 404)
    const m = await host.member(req)
    if (!m) throw new RuleError('private', 403)
    return m
  }
  const body = async (req: Request) => (await req.json().catch(() => ({}))) as Record<string, unknown>

  /** The routes under an item's address: GET reads the conversation, PATCH writes back or reacts. */
  function handlers(tile: T, param: string) {
    return {
      GET: (req: Request, ctx: Ctx) => handle(async () => {
        const m = await signedIn(req)
        return Response.json({ discussion: await get(tile, m, (await ctx.params)[param]) })
      }),
      PATCH: (req: Request, ctx: Ctx) => handle(async () => {
        const m = await signedIn(req)
        const p = parseDiscussionPatch(await req.json())
        return Response.json({ discussion: await patch(tile, m, (await ctx.params)[param], p) })
      }),
    }
  }

  /**
   * The kept-voice routes under the same address: `voice/upload-url` (the ticket), `voice` (file it),
   * `voice/<messageId>/audio` (play) and `voice/<messageId>/transcribe` (Try again).
   */
  function voiceHandlers(tile: T, param: string) {
    return {
      uploadUrl: {
        POST: (req: Request, ctx: Ctx) => handle(async () => {
          const m = await signedIn(req)
          const b = await body(req)
          return Response.json(await voiceUploadUrl(tile, m, (await ctx.params)[param], { messageId: b.messageId, contentType: b.contentType, size: b.size, durationSec: b.durationSec }))
        }),
      },
      attach: {
        POST: (req: Request, ctx: Ctx) => handle(async () => {
          const m = await signedIn(req)
          const b = await body(req)
          const { discussion } = await fileVoice(tile, m, (await ctx.params)[param], { messageId: b.messageId, contentType: b.contentType, durationSec: b.durationSec, peaks: b.peaks, text: b.text })
          return Response.json({ discussion })
        }),
      },
      audio: {
        GET: (req: Request, ctx: Ctx) => handle(async () => {
          const m = await signedIn(req)
          const p = await ctx.params
          return redirectToFile(await audioUrl(tile, m, p[param], p.messageId), req)
        }),
      },
      transcribe: {
        POST: (req: Request, ctx: Ctx) => handle(async () => {
          const m = await signedIn(req)
          const p = await ctx.params
          return Response.json({ discussion: await retry(tile, m, p[param], p.messageId) })
        }),
      },
    }
  }

  return {
    get, patch, awaiting, deleteIn, deleteVoice,
    tileFacts, stored, allStored, replyIn,
    voiceUploadUrl, attachVoice, fileVoice, audioUrl, transcribe, retry,
    handlers, voiceHandlers,
  }
}

export type Discussions<M extends string, T extends string> = ReturnType<typeof createDiscussions<M, T>>

/**
 * A ready `seed` for a tile whose items are moments: on a moment's first read its old comments,
 * hearts and reactions (snapDiscussion) become its discussion, in that read's transaction, once.
 * `collection` is where the app keeps its snaps (the Cowitness host's `collection`); `tile` is the
 * discussions tile they belong to, and every other tile gets no seed. The snap record is read, never
 * written, so the old conversation stays where it was if the app turns this back off.
 */
export function snapDiscussionSeed<T extends string>(opts: { db: () => Firestore; collection: string; tile: T }) {
  return async (tile: T, itemId: string, tx: Transaction): Promise<Discussion | null> => {
    if (tile !== opts.tile) return null
    const doc = await tx.get(opts.db().collection(opts.collection).doc(itemId))
    if (!doc.exists) return null
    const snap = doc.data() as Pick<Snap, 'comments' | 'reactions'>
    return snapDiscussion({ id: itemId, comments: snap.comments, reactions: snap.reactions })
  }
}
