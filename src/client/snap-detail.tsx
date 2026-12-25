'use client'
import '@supersuit/components/button/styles.css'
import '@supersuit/components/face/styles.css'
import { Button } from '@supersuit/components/button'
import { Face } from '@supersuit/components/face'
import { clientConfig, clientFeatures } from './config.js'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { Member, MemberNames } from '../types.js'
import type { Comment, EmojiReaction, Recording, SnapView, SnapPatch } from '../types.js'
import { formatWhen } from './format-when.js'
import { noPosterBg } from './video-mark.js'
import { useCowitnessTheme } from './theme.js'
import { faceOf, listOf, otherIn, tonesOf } from './people.js'
import { VoiceMedia } from './voice-media.js'
import { CaptionText } from './caption-text.js'
import { snapAlt } from './snap-alt.js'
import { bylineLabel } from './byline.js'
import { MediaCarousel } from './media-carousel.js'
import { witnessPatch, witnessesOnOpen } from './witness-flow.js'
import { linkedAppName, sharesToAny, useLinkedApps } from './linked-apps.js'
import { reactionsByEmoji, seenList, spokenBy } from '../receipts.js'
import { SectionLabel } from './section-label.js'
import { MicIcon, SmileIcon } from './icons.js'
import { EmojiReactions } from './discussion-controls.js'
import { setEmojiReaction } from '../discussion.js'
import { commentMarks } from '../snap-rules.js'
import { emptyDiscussion, type Discussion as Talk } from '../discussion-thread.js'
import { discussionComments, snapDiscussion } from '../snap-discussion.js'
import { Discussion } from './discussion.js'

// The optimistic transcribing recording carries none of a previous attempt's leftovers: an old
// reason would be meaningless once it is transcribing again, and an old startedAt would make it
// look stale the instant it starts, showing Try again right beside "Transcribing".
function startTranscribing(rec: Recording, now: string): Recording {
  const { reason: _reason, startedAt: _startedAt, ...rest } = rec
  return { ...rest, status: 'transcribing', startedAt: now }
}

// One snap: the photo or video, its caption, who shared it and when, and every message under
// it. The member who shared it can hide it (and bring it back); nobody can delete it.
// With options on: a voice snap plays with its words, "just us" and tags are named, and where each
// witness has their own seen, the person who shared it is told who has seen it, in that order.
// With linked apps, the person who shared it can share it into each app they linked, once, and
// everyone sees "Also in <app>" once it is there.
export function SnapDetail({ snap, me, names, tagLabels }: { snap: SnapView; me: Member; names: MemberNames; tagLabels?: Record<string, string> }) {
  const { serif: SERIF, ink: INK, muted: MUTED, hairline: HAIRLINE } = useCowitnessTheme()
  const tones = useMemo(() => tonesOf(names), [names])
  const router = useRouter()
  const [comments, setComments] = useState<Comment[] | undefined>(snap.comments)
  const [reactions, setReactions] = useState(snap.reactions ?? [])
  const discussionBusy = useRef(false)
  const [retryNote, setRetryNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const mine = snap.by === me
  const hidden = snap.hiddenAt !== null
  const [when, setWhen] = useState('')
  const [sharedTo, setSharedTo] = useState(snap.sharedTo ?? {})
  const [shareNote, setShareNote] = useState<string | null>(null)
  const [sharing, setSharing] = useState<string | null>(null)
  const linkedTo = (useLinkedApps(mine && !hidden && !snap.justUs && sharesToAny()).apps ?? []).filter((a) => a.shareTo && a.sending && !sharedTo[a.id])
  const shareTo = async (to: string) => {
    if (sharing) return
    setSharing(to); setShareNote(null)
    const res = await fetch(`${clientConfig().apiBase}/${snap.id}/share`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to }),
    }).catch(() => null)
    const body = (await res?.json().catch(() => null)) as { sharedTo?: typeof sharedTo; error?: string } | null
    setSharing(null)
    if (res?.ok && body?.sharedTo) setSharedTo(body.sharedTo)
    else setShareNote(body?.error ?? 'Not shared. Try again.')
  }
  useEffect(() => { setWhen(formatWhen(snap.createdAt)) }, [snap.createdAt])
  // Times are the phone's own, so they are drawn only once on the phone.
  const [onPhone, setOnPhone] = useState(false)
  useEffect(() => { setOnPhone(true) }, [])
  const receipts = clientFeatures().receipts

  // Seeing it here is seeing it: witnessed once on open, quietly, so the person who shared it is
  // never left thinking it went unseen because it was opened outside a witness session. The ref
  // keeps a re-render (or React's double effect in development) from sending it twice.
  const witnessedOnOpen = useRef(false)
  useEffect(() => {
    if (witnessedOnOpen.current || !witnessesOnOpen(snap, me)) return
    witnessedOnOpen.current = true
    void fetch(`${clientConfig().apiBase}/${snap.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(witnessPatch('')),
    }).catch(() => null)
  }, [snap, me])

  const POLL_MS = 4000
  const POLL_MAX_MS = 5 * 60 * 1000
  // The sharedDiscussion option: the conversation is <Discussion>, which reads, writes and checks back on its own address.
  // What the server sent as this moment's comments and reactions already is that discussion.
  const shared = clientFeatures().sharedDiscussion ? clientConfig().discussion! : null
  const opening = useMemo(() => snapDiscussion(snap) ?? emptyDiscussion(snap.id, snap.createdAt), [snap])
  const [talk, setTalk] = useState<Talk>(opening)
  const said = shared ? discussionComments(talk) : comments

  const transcribing = !shared && (comments ?? []).some((c) => c.recording?.status === 'transcribing')

  // Bumped by every local, decisive change to `comments` (a send, a heart, a Try again). A poll
  // in flight when one of those lands is carrying an older snapshot of the conversation; it
  // records this counter when it starts and drops its answer if the count has moved by the time
  // it comes back, so a just-sent message or a just-started retry can never be overwritten by a
  // slower request that started before it. `commit` always applies to the LATEST state, not a
  // snapshot closed over at call time: a retranscribe that takes a while must not clobber a
  // message sent while it was still in flight, whichever of the two answers back last.
  const seq = useRef(0)
  const commit = useCallback((updater: (cs: Comment[] | undefined) => Comment[] | undefined) => {
    seq.current += 1
    setComments(updater)
  }, [])

  // Words are written in a little after a reaction is filed; check back while any are pending,
  // and give up after five minutes (the thread still offers Try again on a reaction stuck that
  // long). Stops on its own the moment nothing is transcribing anymore, and on unmount, because
  // the cleanup below runs whenever `transcribing` flips or the page goes away. Chains each
  // check off the end of the last one (rather than a fixed-rate interval) so a slow request can
  // never overlap with the next tick, and a bad response (a network drop, a malformed body) is
  // caught so the chain keeps going instead of dying silently.
  useEffect(() => {
    if (!transcribing) return
    const started = Date.now()
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      if (cancelled || Date.now() - started > POLL_MAX_MS) return
      const mySeq = seq.current
      try {
        const res = await fetch(`${clientConfig().apiBase}/${snap.id}`)
        if (res.ok) {
          const data = (await res.json()) as SnapView
          if (!cancelled && seq.current === mySeq) setComments(data.comments)
        }
      } catch {
        // Try again on the next tick rather than giving up on the whole check-back.
      } finally {
        if (!cancelled) timer = setTimeout(tick, POLL_MS)
      }
    }
    timer = setTimeout(tick, POLL_MS)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [transcribing, snap.id])

  // The quiet note is only ever about a reaction that is still transcribing; once none is, it
  // has nothing left to say.
  useEffect(() => { if (!transcribing) setRetryNote(null) }, [transcribing])

  const retranscribe = useCallback(async (commentId: string) => {
    setRetryNote(null)
    const now = new Date().toISOString()
    commit((cs) => (cs ?? []).map((c) => (c.id === commentId && c.recording
      ? { ...c, recording: startTranscribing(c.recording, now) }
      : c)))
    const res = await fetch(`${clientConfig().apiBase}/${snap.id}/reactions/${commentId}/transcribe`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    }).catch(() => null)
    if (res?.ok) {
      const data = (await res.json()) as SnapView
      commit(() => data.comments)
      return
    }
    if (res?.status === 409) {
      // Already transcribing, and not stale: nothing actually went wrong. Say so quietly rather
      // than reporting a failure the recording did not have.
      setRetryNote('Still working on it.')
      return
    }
    commit((cs) => (cs ?? []).map((c) => (c.id === commentId && c.recording
      ? { ...c, recording: { ...c.recording, status: 'failed' as const, reason: 'the request did not reach the server' } }
      : c)))
  }, [snap.id, commit])

  const setHidden = async (value: boolean) => {
    setBusy(true)
    const res = await fetch(`${clientConfig().apiBase}/${snap.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: value ? 'hide' : 'unhide' }),
    }).catch(() => null)
    setBusy(false)
    if (!res?.ok) return
    if (value) router.push(clientConfig().pageBase); else router.refresh()
  }

  const patchDiscussion = async (patch: SnapPatch) => {
    if (discussionBusy.current) return
    discussionBusy.current = true
    setRetryNote(null)
    try {
      const res = await fetch(`${clientConfig().apiBase}/${snap.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
      })
      if (!res.ok) throw new Error('not saved')
      const data = await res.json() as SnapView
      // Emoji writes never replace comments: a simultaneous composer send may have landed later.
      if (patch.kind === 'reaction') setReactions(data.reactions ?? [])
      if (patch.kind === 'discard-reaction') {
        const discarded = data.comments?.find((c) => c.id === patch.commentId)
        if (discarded) commit((cs) => (cs ?? []).map((c) => c.id === discarded.id ? discarded : c))
      }
    } catch { setRetryNote('Not saved. Try again.') }
    finally { discussionBusy.current = false }
  }

  // The commentReactions option: any one emoji on one message, drawn the instant it is tapped and put back if refused.
  // An old heart is that person's ❤️, so taking a ❤️ back from someone with an old heart takes the heart back.
  const commentReactions = clientFeatures().commentReactions
  const reactToComment = async (commentId: string, emoji: string, value: boolean) => {
    const was = comments?.find((c) => c.id === commentId)
    if (!was) return
    setRetryNote(null)
    const viaHeart = emoji === '❤️' && !value && !!was.hearts?.[me]
    const now = new Date().toISOString()
    const drawn: Comment = viaHeart
      ? { ...was, hearts: Object.fromEntries(Object.entries(was.hearts ?? {}).filter(([k]) => k !== me)) }
      : { ...was, reactions: setEmojiReaction(was.reactions ?? [], { by: me, emoji, at: now }, value).reactions }
    commit((cs) => (cs ?? []).map((c) => (c.id === commentId ? drawn : c)))
    const patch: SnapPatch = viaHeart ? { kind: 'comment-heart', commentId, value: false } : { kind: 'comment-reaction', comment: commentId, emoji, value }
    try {
      const res = await fetch(`${clientConfig().apiBase}/${snap.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
      if (!res.ok) throw new Error('not saved')
      const saved = ((await res.json()) as SnapView).comments?.find((c) => c.id === commentId)
      if (saved) setComments((cs) => (cs ?? []).map((c) => (c.id === commentId ? saved : c)))
    } catch {
      commit((cs) => (cs ?? []).map((c) => (c.id === commentId ? was : c)))
      setRetryNote('Not saved. Try again.')
    }
  }

  return (
    <div className="px-[var(--ss-gutter,1rem)]">
      <div className={`${snap.more?.length || (snap.origin === 'pluma' && snap.extra && clientConfig().renderPluma) ? 'relative ' : ''}overflow-hidden rounded-2xl`} style={{ backgroundColor: HAIRLINE }}>
        {snap.more?.length
          ? <MediaCarousel snap={snap} label={snapAlt(snap, names)} />
          : snap.kind === 'voice'
          ? <VoiceMedia snap={snap} me={me} />
          : snap.kind === 'video'
          ? <SnapVideo snap={snap} label={snapAlt(snap, names)} />
          // eslint-disable-next-line @next/next/no-img-element -- signed, expiring storage URL
          : <SnapPhoto src={snap.displayUrl} alt={snapAlt(snap, names)} onAgain={() => router.refresh()} />}
        {snap.origin === 'pluma' && snap.extra && (
          <div className="pointer-events-none absolute left-3 top-3">
            {clientConfig().renderPluma?.({ snapId: snap.id, by: snap.by, me, names, extra: snap.extra, at: snap.createdAt, place: 'over' })}
          </div>
        )}
      </div>
      {/* Who, first: their face, their name, and when. */}
      <div className="mt-3 flex items-center gap-3">
        <Face person={faceOf(names, snap.by)} tone={tones[snap.by]} size={38} {...(snap.origin === 'pluma' ? { badge: '🪶' } : {})} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[16px] leading-snug font-semibold" style={{ color: INK }}>{bylineLabel(snap, me, names)}</p>
          {when && <p className="text-[14px] leading-snug" style={{ color: MUTED }}>{when}</p>}
        </div>
        {mine && (
          <Button look="quiet" size="small" disabled={busy} onClick={() => setHidden(!hidden)}>{hidden ? 'Bring back' : 'Hide'}</Button>
        )}
      </div>
      {snap.caption && <CaptionText caption={snap.caption} links={snap.captionLinks} className="mt-3 whitespace-pre-wrap text-[17px] leading-relaxed" style={{ color: INK, fontFamily: SERIF }} />}
      {snap.origin === 'pluma' && snap.extra && clientConfig().renderPluma?.({ snapId: snap.id, by: snap.by, me, names, extra: snap.extra, at: snap.createdAt, place: 'under' })}
      {snap.justUs && <p className="mt-2 text-[14px]" style={{ color: MUTED }}>Just us</p>}
      {snap.tags?.length && tagLabels ? <p className="mt-1 text-[14px]" style={{ color: MUTED }}>{snap.tags.map((t) => tagLabels[t] ?? t).join(', ')}</p> : null}
      {!receipts && mine && snap.witnessedBy && <p className="mt-2 text-[14px]" style={{ color: MUTED }}>Seen by {listOf(seenOrder(snap.witnessedBy).map((k) => names[k] ?? k))}</p>}
      {!receipts && mine && !snap.witnessedBy && snap.witnessedAt && <p className="mt-2 text-[14px]" style={{ color: MUTED }}>Witnessed by {names[otherIn(names, me)]}</p>}
      {Object.keys(sharedTo).length > 0 && <p className="mt-2 text-[14px]" style={{ color: MUTED }}>Also in {listOf(Object.keys(sharedTo).map(linkedAppName))}</p>}
      {linkedTo.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-2">
          {linkedTo.map((a) => (
            <button key={a.id} type="button" disabled={sharing !== null} onClick={() => { void shareTo(a.id) }} className="h-11 px-2 text-sm underline underline-offset-2 disabled:opacity-40" style={{ color: MUTED }}>
              {sharing === a.id ? `Sharing to ${a.name}` : `Share to ${a.name}`}
            </button>
          ))}
        </div>
      )}
      {shareNote && <p aria-live="polite" className="mt-1 text-[14px]" style={{ color: MUTED }}>{shareNote}</p>}
      {receipts && mine && <WhoWitnessed snap={snap} names={names} me={me} onPhone={onPhone} />}
      {receipts && !hidden && <WhoReacted reactions={shared ? talk.reactions : reactions} comments={said} names={names} me={me} />}
      {retryNote && <p aria-live="polite" className="mt-2 text-[14px]" style={{ color: MUTED }}>{retryNote}</p>}
      {/* The conversation is the app's own, so it looks like every other conversation in it. */}
      {!hidden && shared && (
        <Discussion apiBase={shared.apiBase(snap.id)} discussion={opening} me={me} names={names} noun="moment"
          told={shared.told ?? 'The person who shared it, and everyone who wrote here, is told.'}
          {...(shared.imageSrc ? { imageSrc: shared.imageSrc } : {})} {...(shared.sendImage ? { sendImage: shared.sendImage } : {})} {...(shared.imageViewer ? { imageViewer: shared.imageViewer } : {})} {...(clientConfig().transcribeUrl ? { transcribeUrl: clientConfig().transcribeUrl } : {})}
          onChange={setTalk} />
      )}
      {!hidden && !shared && clientConfig().renderThread({
        snapId: snap.id, me, names, comments: comments?.filter((c) => !c.discardedAt), onSent: (next) => commit(() => next),
        reactions, onReact: (emoji, value) => { void patchDiscussion({ kind: 'reaction', emoji, value }) },
        onDiscard: (commentId) => { void patchDiscussion({ kind: 'discard-reaction', commentId }) },
        audioSrc: (c) => (c.recording ? `${clientConfig().apiBase}/${snap.id}/reactions/${c.id}/audio` : null),
        onRetranscribe: (id) => { void retranscribe(id) },
        ...(commentReactions ? {
          commentReactions: (c: Comment) => <CommentReactionRow c={c} me={me} names={names} onToggle={(emoji, value) => { void reactToComment(c.id, emoji, value) }} />,
        } : {}),
      })}
    </div>
  )
}

// The row under one message: its marks (old hearts as ❤️), and "React to this message", which opens the six and any emoji.
function CommentReactionRow({ c, me, names, onToggle }: { c: Comment; me: Member; names: MemberNames; onToggle(emoji: string, value: boolean): void }) {
  const { muted: MUTED } = useCowitnessTheme()
  const [open, setOpen] = useState(false)
  const marks = commentMarks(c)
  return (
    <div role="group" aria-label={`Reactions on ${names[c.by] ?? c.by}'s message`} className="mt-1 flex flex-wrap items-center gap-1">
      {open
        ? <EmojiReactions me={me} names={names} marks={marks} anyEmoji onToggle={(emoji, value) => { setOpen(false); onToggle(emoji, value) }} />
        : <>
            {marks.length > 0 && <EmojiReactions me={me} names={names} marks={marks} existingOnly onToggle={onToggle} />}
            <button type="button" onClick={() => setOpen(true)} aria-label="React to this message" className="flex items-center gap-1.5 px-2 text-[14px] font-medium" style={{ color: MUTED, minHeight: 44 }}><SmileIcon />React</button>
          </>}
    </div>
  )
}

// The receipts option: who saw it, for the person who shared it alone (the server sends nobody
// else the list), with when.
function WhoWitnessed({ snap, names, me, onPhone }: { snap: SnapView; names: MemberNames; me: Member; onPhone: boolean }) {
  const { ink: INK, muted: MUTED, hairline: HAIRLINE } = useCowitnessTheme()
  const seen = seenList(snap, names)
  const tones = tonesOf(names)
  const name = (k: string | null) => (k === null ? 'Someone' : k === me ? 'You' : names[k] ?? k)
  return (
    <section aria-label="Who witnessed it" className="mt-6">
      <SectionLabel as="h2">Witnessed</SectionLabel>
      {seen.length === 0
        ? <p className="mt-1 text-[15px]" style={{ color: MUTED }}>Nobody yet</p>
        : (
          <ul className="mt-1">
            {seen.map((e) => (
              <li key={`${e.by ?? '?'}-${e.at}`} className="flex min-h-12 items-center justify-between gap-3 text-[15px]" style={{ borderBottom: `1px solid ${HAIRLINE}` }}>
                <span className="flex min-w-0 items-center gap-2.5" style={{ color: INK }}>{e.by !== null && <Face person={faceOf(names, e.by)} tone={tones[e.by]} size={26} short />}<span className="truncate">{name(e.by)}</span></span>
                <span className="shrink-0 text-[13px]" style={{ color: MUTED }}>{onPhone ? formatWhen(e.at) : ''}</span>
              </li>
            ))}
          </ul>
        )}
    </section>
  )
}

// The picture. Its address is signed and runs out, so one that will not load says so, with one way on: the page is asked
// again, which signs a new address.
function SnapPhoto({ src, alt, onAgain }: { src: string | null | undefined; alt: string; onAgain: () => void }) {
  const { muted: MUTED } = useCowitnessTheme()
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [src])
  if (failed || !src) {
    return (
      <div data-testid="picture-failed" className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 px-6 text-center">
        <p className="text-[15px]" style={{ color: MUTED }}><span className="sr-only">{alt}. </span>This picture did not load.</p>
        <Button look="second" size="small" onClick={() => { setFailed(false); onAgain() }}>Try again</Button>
      </div>
    )
  }
  // eslint-disable-next-line @next/next/no-img-element -- signed, expiring storage URL
  return <img src={src} alt={alt} decoding="async" fetchPriority="high" onError={() => setFailed(true)} className="max-h-[70dvh] w-full object-contain" />
}

// The receipts option: every reaction and who gave it, spoken ones included, for everyone.
function WhoReacted({ reactions, comments, names, me }: { reactions: EmojiReaction[]; comments: Comment[] | undefined; names: MemberNames; me: Member }) {
  const { ink: INK, muted: MUTED, hairline: HAIRLINE } = useCowitnessTheme()
  const byEmoji = reactionsByEmoji(reactions)
  const spoken = spokenBy(comments)
  if (byEmoji.length === 0 && spoken.length === 0) return null
  const tones = tonesOf(names)
  // Each person as their face and their name, in the colour they have on every other screen.
  const who = (ks: string[]) => (
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2" style={{ color: INK }}>
      {ks.map((k, i) => (
        <span key={k} className="flex min-w-0 items-center gap-1.5">{i > 0 && <span className="sr-only">, </span>}<Face person={faceOf(names, k)} tone={tones[k]} size={26} short /><span className="truncate">{k === me ? 'You' : names[k] ?? k}</span></span>
      ))}
    </span>
  )
  return (
    <section aria-label="Reactions" className="mt-6">
      <SectionLabel as="h2">Reactions</SectionLabel>
      <ul className="mt-1">
        {byEmoji.map((r) => (
          <li key={r.emoji} className="flex min-h-12 items-center gap-3 text-[15px]" style={{ borderBottom: `1px solid ${HAIRLINE}` }}>
            <span className="text-lg">{r.emoji}</span>
            {who(r.by)}
          </li>
        ))}
        {spoken.length > 0 && (
          <li className="flex min-h-12 items-center gap-3 text-[15px]" style={{ borderBottom: `1px solid ${HAIRLINE}` }}>
            <span aria-hidden="true" style={{ color: MUTED }}><MicIcon /></span><span className="sr-only">Voice</span>
            {who(spoken)}
          </li>
        )}
      </ul>
    </section>
  )
}

// Each witness's own seen, first seen first.
const seenOrder = (by: Partial<Record<string, string>>) =>
  Object.entries(by).filter((e): e is [string, string] => typeof e[1] === 'string').sort((a, b) => a[1].localeCompare(b[1])).map(([k]) => k)

function SnapVideo({ snap, label }: { snap: SnapView; label: string }) {
  const { ink } = useCowitnessTheme()
  const ref = useRef<HTMLVideoElement>(null)
  // Leaving the page must not leave the sound playing.
  useEffect(() => { const el = ref.current; return () => { el?.pause() } }, [])
  return (
    <video
      ref={ref} src={snap.videoUrl} poster={snap.posterUrl ?? undefined} aria-label={label}
      playsInline controls preload="metadata" className="max-h-[70dvh] w-full"
      style={{ backgroundColor: snap.posterUrl ? undefined : noPosterBg(ink) }}
    />
  )
}
