import type { DocumentReference, Firestore } from 'firebase-admin/firestore'
import type { getStorage } from 'firebase-admin/storage'
import type { CowitnessFeatures, Person } from '../features.js'
import type { Discussions } from './discussions.js'
import type { CaptionLink } from '../caption-links.js'
import type { NoticePrefs } from '../notices.js'
import type { Comment, FiledMedia, MediaPaths, PlumaExtra, MediaSnap, MediaUrls, PromptPerson, PromptSettings, Snap, SnapPatch, TagChoice } from '../types.js'

// The bucket type comes from firebase-admin's own surface: @google-cloud/storage is its transitive
// dependency, and pnpm does not hoist it, so importing it directly would not resolve in every app.
export type Bucket = ReturnType<ReturnType<typeof getStorage>['bucket']>

export type PlumaCheckInput = { what: 'post'; caption: string; captionLinks: CaptionLink[]; extra: PlumaExtra } | { what: 'reply'; text: string }
/** One picture or clip of a Pluma post. A video carries its own duration, width and height. */
export interface PlumaItem { kind: 'photo' | 'video'; photoId: string; clientTakenAt?: string; meta?: { durationSec: number; width: number; height: number; takenAt?: string } }
/** What an app's check answers when it refuses: the status the door answers, and a word or the problems. */
export interface PlumaRefusal { status: 409 | 422 | 503; refused?: string; problems?: string[] }

// Where the app's upload pipeline files a snap: the record's reference, and how to build the
// record from what the pipeline produced.
export interface Destination<M extends string> {
  ref: DocumentReference
  record(media: FiledMedia): Omit<Snap<M>, 'id'>
}

// Everything the app hands Cowitness. The module knows how the feature works; the app says who
// the people are, where things are kept, and what each moment becomes for the people told.
export interface CowitnessHost<M extends string> {
  /** Who is signed in for this request, or null for a stranger. */
  member(req?: Request): Promise<M | null>
  /** Called on use, never at import, so building an app needs no credentials. */
  db(): Firestore
  /**
   * Which of the app's OWN errors are refusals whose words go back to a person, as the route's
   * answer or as a transcriber's stored reason. This package's own RuleError is always a refusal;
   * this check ADDS to that, so an error is never shown just because it carries a 4xx status. A
   * refusal answers with its `status` when that is 400-499 (403 when it has none); any other status
   * is treated as an internal error.
   *
   * Pass your pipeline's own refusal check here whenever `media.filePhoto`/`fileVideo` or
   * `transcription.transcribe` throw refusals of their own. The phone's resend depends on it: a Send
   * whose first answer was lost files the same id again, and only a 400/403/409 refusal from the
   * pipeline makes it ask whether the snap was already filed. Left out, that refusal becomes an
   * opaque 500, the retry fails, the person sends again, and a second snap is filed.
   */
  isRefusal?(err: unknown): boolean
  /**
   * Optional: where failures the person must not see are reported, such as an `announce` call that
   * throws after its snap or comment was saved. Without it those failures are dropped silently.
   */
  log?(message: string, err: unknown): void
  /** The list snaps are kept in. */
  collection: string
  /** Where spoken reactions are stored, `${prefix}snaps-audio/<snap>/<id>.<ext>`, and voice snaps, `${prefix}snaps-voice/<snap>.<ext>`. */
  storage: { bucket(): Bucket; prefix: string }
  media: {
    /** Signed URLs for one snap's photo or video (and, where the app has them, its stream and chapters). */
    urls(s: MediaSnap<M>): Promise<MediaUrls>
    /** A short-lived read URL for one stored file. */
    signedUrl(path: string): Promise<string>
    /**
     * The app's photo pipeline, filing an uploaded photo into `into`. `photoId` comes straight from
     * the request body and becomes the snap's id, so the package relies on this pipeline to:
     * check that the upload was issued to `m`; claim it exactly once; and refuse when `into.ref`
     * already exists. Without those checks a member could file over another member's snap or take
     * another member's upload. Throw those refusals as errors `isRefusal` recognises.
     */
    filePhoto(m: M, photoId: string, clientTakenAt: string | undefined, into: Destination<M>): Promise<Omit<Snap<M>, 'id'>>
    /** The app's video pipeline, filing an uploaded video into `into`. The same three duties as `filePhoto`. */
    fileVideo(m: M, photoId: string, meta: { durationSec: number; width: number; height: number; takenAt?: string }, into: Destination<M>): Promise<Omit<Snap<M>, 'id'>>
    /**
     * Optional: files each extra upload of a Pluma post WITHOUT creating any record. The same ticket checks as
     * `filePhoto`/`fileVideo` (issued to `m`, claimed once) and the copies written. Throws refusals `isRefusal` recognises.
     * Without it each extra goes through `filePhoto`/`fileVideo` into a side list (`<collection>-more`).
     * A post with a `once` files its main picture this way too, and the package then creates the snap itself. `takenAt` keeps the
     * time the picture itself says it was taken; without it such a post has the time the caller sent, else the time it was filed.
     */
    fileMore?(m: M, items: PlumaItem[]): Promise<(MediaPaths & { takenAt?: string })[]>
    /**
     * true: `filePhoto` and `fileVideo` create their record at the `into.ref` they are handed, and no other record of a snap. An
     * app without `fileMore` must say so before it takes a photo or a video with a `once`, because the package cannot see it. Say
     * it only when it is so: a store that picks its own record would show the post before the package has checked it.
     */
    filesIntoRef?: true
  }
  /**
   * The four moments. The app decides what each becomes; Cowitness never sends a push itself. Each
   * is called after the write is saved; a throw or a rejected promise goes to `log` and never
   * changes the route's answer.
   *
   * Every one is handed the snap, and a "just us" snap carries `justUs: true`. Before telling anyone,
   * the app MUST check each recipient with `mayHear(snap, person, circleOf(witnessing, people))`
   * (both exported from the package root); with no circle a "just us" snap may be told to its
   * author only. "Tell everyone but the actor" would put a private moment on a lock screen that
   * every route refuses to show.
   *
   * Pass a circle exactly when the package builds one: when `witnessing` is 'audience' or `justUs`
   * is on, made from `people()` as it reads now. With neither on, pass none. Never keep a circle
   * from before an option was turned off: a snap filed "just us" stays "just us", and an old circle
   * would tell someone who has since stopped sharing.
   */
  announce: {
    shared(m: M, s: Snap<M>): void
    witnessed(m: M, s: Snap<M>, firstWords: string): void
    message(m: M, s: Snap<M>, c: Comment<M>): void
    heart(m: M, s: Snap<M>, c: Comment<M>): void
    /** Optional: a fresh emoji reaction. Removals and retries are quiet. */
    reacted?(m: M, s: Snap<M>, emoji: string): void
    /**
     * Optional: a fresh emoji on one message (the commentReactions option), from someone who did not write it. Removals
     * and repeats are quiet. Absent: a ❤️ is announced through `heart`, and any other emoji is quiet.
     */
    commentReacted?(m: M, s: Snap<M>, c: Comment<M>, emoji: string): void
    /** Optional: a spoken reaction was filed (its words arrive later). Without it, a spoken reaction is announced as nothing. */
    spoken?(m: M, s: Snap<M>, c: Comment<M>): void
    /** Optional: a snap's tags were set. `ids` is the full list now on the snap. */
    tagged?(m: M, s: Snap<M>, ids: string[]): void
  }
  /**
   * Required when the `plumaPosts` option is on. A member's Pluma files moments as that member through the pluma door,
   * with `origin: 'pluma'` set here, never by the request. The door takes a pluma key first (a Mac paired through
   * `<api>/agent/pluma/pair/*`, kept in `collection`), then `member`, the app's own key check, when set. `check`
   * runs before any media is filed; a refusal is answered as it is. `viewers` names who
   * sees pluma moments (absent: everyone who sees the app). `proof` is 'github' (default: the pinned-proof rule) or
   * 'picture' (the post's picture is its proof: no hash, no link in the words).
   * After `check` passes a post, the door runs its own check (`@supersuit/cowitness/pluma`, plumaPostRefusal): the
   * do-not-contact list over every word it would store (PLUMA_DNC_HASHES, or PLUMABOOK_DNC_HASHES, read from `env`,
   * process.env when absent; unset is 503 and nothing is posted) and the proof rule over `extra.proofs`.
   * The do-not-contact check cannot be turned off.
   */
  pluma?: {
    /** Optional: the app's own key check (an app's environment keys). Tried after the package's pluma keys. */
    member?(req: Request): Promise<M | null>
    check?(m: M, input: PlumaCheckInput): Promise<PlumaRefusal | null>
    proof?: 'github' | 'picture'
    env?: Record<string, string | undefined>
    viewers?(): Promise<readonly M[]>
    /**
     * The switches each member holds for their own Pluma's posts: posting (off until the member's own yes, unless
     * `postingDefault` is true), and one switch for each of `kinds` (every kind starts on). `words` is the yes the member
     * gives: `label` is what the yes must carry as `consent`, `line` and `yes` are drawn on the yes sheet. The package's
     * default check (`defaultPlumaCheck`) reads them before `check` runs. `collections` keeps switches an app already
     * stores (docs `<m>` in each, shapes `{ member, on, at, said? }` and `{ author, kinds }`); without it both live in
     * `collection` as `posting:<m>` and `kinds:<m>`.
     *
     * `yesTo` lists the labels whose stored yes still counts; `words.label` must be one of them. Set it when what the
     * switch covers has changed: a member who said yes to other words, or whose words were not kept, then reads as off
     * everywhere until they say yes again. Their record is not changed by reading it. Absent: every stored yes counts,
     * whatever its words. A member with no record at all gets `postingDefault`, with or without `yesTo`: with it true,
     * the app has chosen to post before any yes.
     */
    switches: {
      kinds: readonly string[]
      words: { label: string; line: string; yes: string }
      postingDefault: boolean
      collections?: { posting: string; kinds: string }
      yesTo?: readonly string[]
    }
    /** Where pairing codes and pluma keys are kept, and the switches unless `switches.collections` names them. */
    collection: string
    /** The settings link with a pairing code, which the Mac sends its own member: `<site>/cowitness/settings?pair=<code>`. */
    pairUrl(userCode: string): string
    /** Only these members may hold the switch and approve a pairing; a key whose member is not one stops working. Absent: every member. */
    members?: readonly M[]
  }
  /**
   * Required when the `memberKeys` option is on. A member connects one computer once, and its key opens `doors`: the
   * app's own words for what a key may do (`'sessions'`, `'read'`...), each checked by the app's routes with
   * `memberFromKey(host, req, door)`. The yes is the session-only `handlers.keys.connect`, on the page `pairUrl` links
   * to; it grants `doors`, with `'pluma'` first when Pluma posts are on and the member may post. Pluma posting stays
   * its own switch. Pairing codes and keys live in `collection`; an app with Pluma posts passes `pluma.collection`, so
   * keys paired before keep working.
   */
  keys?: {
    collection: string
    /** What one connect yes grants, before `'pluma'`. */
    doors: readonly string[]
    /** The connect sheet's link with a pairing code: `<site>/app/connect?pair=<code>`. */
    pairUrl(userCode: string): string
    /** The sentence the Mac sends its member with the link; pair start answers it as `words`. */
    pairText: string
  }
  /**
   * Optional: lets one trusted agent (a Mac that posts on a member's behalf) file a snap as exactly
   * one member, through this app's own upload pipeline. Without it the agent routes answer 401.
   * The app vouches for a request with its own agent key; the session is never consulted.
   */
  agent?: {
    /** The member this request's agent key acts as, or null. Never the session. */
    member(req: Request): Promise<M | null>
    /**
     * true: a computer a member paired (a `cwp1_` key) may get a ticket, file a moment as them and read back a moment
     * they shared (never a post their Pluma filed), when `member` names them. `member` is then the whole check: it must answer null, or refuse, unless the key opens the door the member
     * said yes to and they are still one of the app's people. `memberFromKey(host, req, '<door>')` checks the door, and checks the
     * people only when `host.people` is set; without it `member` must check that itself.
     * Absent: a `cwp1_` key files and reads back no ordinary moment, whatever `member` would answer.
     */
    pairedKeys?: boolean
    /** The app's own photo ticket, issued to `m` (the same one its phone uses). */
    photoTicket(m: M): Promise<{ photoId: string; url: string; headers?: Record<string, string> }>
    /** The app's own video ticket, issued to `m`. */
    videoTicket(m: M, input: { contentType: unknown; size: unknown }): Promise<{ photoId: string; videoUrl: string; posterUrl: string; requiredHeaders: { video: Record<string, string>; poster: Record<string, string> } }>
    /**
     * true: every ticket and filing at the agent doors must say who it is as (`as`) and name its post (`once`), so a post goes
     * up at most once and never as another member. A call without both is refused with `{ refused: 'update-plugin' }`, and the host
     * needs `media.fileMore` or `media.filesIntoRef`. A Pluma post's picture ticket says `purpose: 'pluma'` instead, and only the
     * Pluma door files such an upload. Absent: both are optional. The signed-in doors are not touched.
     */
    namedPosts?: boolean
    /** The page a snap opens at, sent back as `link` when a post has a `once`. */
    snapUrl?(id: string): string
  }
  /**
   * Required when the `links` option is on. A person can link their account in another app built on
   * Cowitness, and share their own moments into it (or receive theirs from it). `collection` keeps
   * every link: the keys this app issued (hashed, never the key itself), the keys its people hold for
   * other apps (server-side only; never sent to a phone), and one record per moment received, so a
   * moment sent twice is filed once.
   */
  links?: {
    collection: string
    /** Whether this person is still one of the app's people. A key acts only while they are. */
    isMember(m: M): Promise<boolean>
    /** Receiving (an app with `shareFrom`): the app's own photo ticket issued to `m`, the one its phone uses. */
    photoTicket?(m: M): Promise<{ photoId: string; url: string; headers?: Record<string, string> }>
    /** Receiving: the app's own video ticket issued to `m`. */
    videoTicket?(m: M, input: { contentType: unknown; size: unknown }): Promise<{ photoId: string; videoUrl: string; posterUrl: string; requiredHeaders: { video: Record<string, string>; poster: Record<string, string> } }>
    /** Optional: how this server reaches another app. The global fetch when absent. */
    fetch?: typeof fetch
  }
  /**
   * Optional: each person's switches for what they are told, one record per person in
   * `collection`, keyed by member. With it, mount `handlers.notices` and draw `NoticeSettings`, and
   * before telling anyone ask `createNoticeSettings(host).hears(kind, people)` (or the store's
   * `hears`). `defaults` sets this app's own starting switches; the package's are every kind on
   * but "someone witnessed my snap". Without it there are no switches and the routes answer 404.
   */
  notices?: { collection: string; defaults?: Partial<NoticePrefs> }
  /** Pictures sent in a snap's messages, kept by the app with every other conversation's pictures. */
  commentImages?: {
    claim(m: M, patch: SnapPatch): Promise<SnapPatch>
    attach(patch: SnapPatch, parent: { collection: 'snaps'; id: string }, comments: Comment<M>[] | undefined): Promise<void>
  }
  /**
   * Required when the `sharedDiscussion` option is on: the app's own discussions (createDiscussions), and the tile in
   * them that moments belong to. That tile must keep voice (`voice: 'kept'`, with `storage`), since a witness speaks, and
   * have `seed: snapDiscussionSeed(...)`, or every old comment would vanish from the screen; a tile without either is
   * refused on its first use. `of` is called on use, never at import, so the two may refer to each other.
   *
   * With the option on, replies and reactions are announced by the DISCUSSIONS host (`announce(tile, news)`), never by
   * `announce.message`, `heart`, `reacted`, `commentReacted` or `spoken` here. A moment witnessed with words is still one
   * `announce.witnessed` to its author, who is not told again about the same words.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the app's own tile names, which this host never reads
  discussion?: { tile: string; of(): Discussions<M, any> }
  /** Optional: without it, spoken reactions stay playable with no words under them. */
  transcription?: {
    /** The languages a speaker may name; anything else is 'auto'. */
    languages: readonly string[]
    transcribe(audio: Buffer, contentType: string, opts: { language: string; speaker: M }): Promise<string>
    /** Called after committed words/failure, for search reindexing. A failed hook never loses words. */
    settled?(snap: Snap<M>): void | Promise<void>
  }
  /** Which options are on. Absent: none, which is how the package behaved before options existed. */
  features?: Partial<CowitnessFeatures>
  /** Each person's part. Required when witnessing is 'audience' or justUs is on. */
  people?(): Promise<Person<M>[]>
  /** The list a snap is tagged from. Required when tags is on. `max` tags per snap, default 1. */
  tags?: { list(): Promise<TagChoice[]>; max?: number }
  /**
   * Capture reminders. Required when prompts is on. `collection` holds one claim per reminder sent
   * (its id is the reminder's `<day>@<HH:MM>`), so two overlapping runs never send one twice.
   * `people` are the people reminded, with their own times; `save` stores one person's times;
   * `nudge` is what a reminder becomes (a push, in most apps). The package never sends one itself.
   */
  prompts?: {
    collection: string
    timeZone: string
    people(): Promise<PromptPerson<M>[]>
    save(m: M, s: PromptSettings): Promise<void>
    nudge(m: M, slotKey: string): void | Promise<void>
  }
}
