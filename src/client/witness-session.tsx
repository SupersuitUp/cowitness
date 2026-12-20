'use client'
import { clientConfig, clientFeatures } from './config.js'

import { heldMicTake, memoryStore, type LiveTake } from '@supersuit/components/voice-field'
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import type { Member, MemberNames } from '../types.js'
import type { SnapView, EmojiReaction } from '../types.js'
import { MESSAGE_MAX } from '../shared-rules.js'
import { REACTION_MAX_SEC } from '../snap-rules.js'
import { layersIn, useHistoryLayer } from './history-layer.js'
import { formatWhen } from './format-when.js'
import { advance, begin, isDone, isMoreUpThanAcross, isSwipeUp, lookAt, nextUnshown, progressLabel, sendsRecording, witnessPatch, type Look } from './witness-flow.js'
import { noPosterBg } from './video-mark.js'
import { AUDIO_BITS_PER_SECOND, atCap, formatClock, nearCap } from './recorder.js'
import { voiceFormat } from './voice-format.js'
import { meterWidth } from './hearing.js'
import { SPEECH_FLOOR_SEC, SPEECH_LEVEL, shouldKeep, startTally, tally, type SpeechTally } from './speech.js'
import { analyserListener, type Listener } from './mic-level.js'
import { reactionKey, sendHeld, sendReaction } from './reaction-send.js'
import {
  beginRecording, endRecording, forget, indexedDbVault, keepChunk, memoryVault, newRecordingId, type VaultStore,
} from './recording-vault.js'
import { useCowitnessTheme } from './theme.js'
import { VoiceMedia } from './voice-media.js'
import { CaptionText } from './caption-text.js'
import { snapAlt } from './snap-alt.js'
import { carouselItems, MediaCarousel } from './media-carousel.js'
import { PictureCount, pictureCountWords } from './picture-count.js'
import { EmojiReactions } from './discussion-controls.js'

interface Props {
  queue: SnapView[]; me: Member; names: MemberNames; onClose(): void
  /** The session's one microphone, asked for in the Witness tap. Absent: typing only. */
  mic?: Promise<MediaStream> | null
  onRequestVoice?(): void
  /** How the level is read off the stream; the analyser by default, a fake in tests. */
  listen?(stream: MediaStream): Listener | null
}

type Mic = 'none' | 'waiting' | 'on' | 'off'
// A snap's take is the component library's (heldMicTake on the session's one stream); `live` is null while it opens.
interface Take { live: LiveTake | null; snapId: string; held: string; type: string; startedAt: number; chunks: Blob[] }
interface Finished { blob: Blob; durationSec: number; held: string; snapId: string; keep: boolean }

// How long "You're all caught up" stays up before the session closes itself.
const CAUGHT_UP_MS = 2000
// How often the level is read for the meter, the clock and the speech tally.
const POLL_MS = 100
// A recorder that neither stops nor errors (a browser bug, a suspended page) must not hold Next.
const STOP_GIVE_UP_MS = 3000
/** With features.autoAdvance and the person's Auto next switch on: how long a photo stays before the session moves on. */
export const AUTO_ADVANCE_SEC = 8
/** Where the person's Auto next choice is kept on their phone ('on' or 'off'). */
export const AUTO_ADVANCE_KEY = 'cowitness:auto-advance'
const readAuto = () => { try { return window.localStorage.getItem(AUTO_ADVANCE_KEY) === 'on' } catch { return false } }
const keepAuto = (on: boolean) => { try { window.localStorage.setItem(AUTO_ADVANCE_KEY, on ? 'on' : 'off') } catch { /* no storage: this session only */ } }

// A witness session: each waiting snap in turn, oldest first, full screen. Next (or a swipe up)
// saves whatever was said, marks the snap witnessed, and shows the next. Stopping halfway is
// fine: every Next was its own save, and the rest waits in the queue. It is a history layer, so
// the phone's back gesture ends it.
//
// A snap of several pictures and clips is walked whole: a sideways swipe or a dot goes between them, as on the
// snap's own page, and until each one has been on screen the button (and the swipe up, which always does what
// the button says) is "Next picture". Only then is it Next, which marks the snap witnessed. One picture: as ever.
//
// With a microphone, each snap gets its own recording on the session's one stream (the component
// library's heldMicTake: hands-free, one take per snap, no recorder of Co-witness's own), kept on the
// phone chunk by chunk as it is made. Next sends it in the background when something was said
// and lets it go when nothing was; the witness itself never waits on the upload.
export function WitnessSession({ queue, me, names, onClose, mic, listen, onRequestVoice }: Props) {
  const { serif: SERIF, accent: ACCENT, accentSoft: ACCENT_SOFT } = useCowitnessTheme()
  const { autoAdvance, reviewAtEnd } = clientFeatures()
  // The queue as it was when the session opened. A router.refresh() underneath would drop the
  // snaps just witnessed and shift every index, so the session walks its own copy.
  const [items] = useState(() => queue)
  const [session, setSession] = useState(() => begin(items.length))
  const [typed, setTyped] = useState('')
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [reactions, setReactions] = useState<Record<string, EmojiReaction[]>>(() => Object.fromEntries(queue.map((s) => [s.id, s.reactions ?? []])))
  const [reacting, setReacting] = useState(false)
  const reactingNow = useRef(false)
  const reactedNow = useRef(false)
  const [reactionError, setReactionError] = useState(false)
  const [micState, setMicState] = useState<Mic>(mic ? 'waiting' : 'none')
  const [mode, setMode] = useState<'voice' | 'typing'>('voice')
  const [clock, setClock] = useState({ sec: 0, level: 0, live: false, capped: false })
  const [sending, setSending] = useState(0)
  // Auto next (features.autoAdvance): the person's own switch, read from the phone after mount.
  const [auto, setAuto] = useState(false)
  const [autoLeft, setAutoLeft] = useState(AUTO_ADVANCE_SEC)
  const lastSpokeAt = useRef(0)
  // What this session witnessed, in order, for the list at the end (features.reviewAtEnd).
  const [seen, setSeen] = useState<SnapView[]>([])
  const touch = useRef<{ x: number; y: number } | null>(null)
  const [lastLook, setLook] = useState<Look>({ id: '', at: 0, shown: [0] })
  const stream = useRef<MediaStream | null>(null)
  const listener = useRef<Listener | null>(null)
  const vault = useRef<VaultStore>(memoryVault())
  const take = useRef<Take | null>(null)
  // The library's own store for each take's seconds; the vault above is what a resend reads.
  const takeStore = useRef(memoryStore())
  const speech = useRef<SpeechTally>(startTally())
  // This snap's recording once it has been cut early (Type instead, or the three minute stop),
  // waiting for Next to send it or let it go.
  const pending = useRef<Promise<Finished | null> | null>(null)
  // Every way out saves the snap on screen first (see saveOnLeave). The back gesture arrives
  // here rather than through leave(), and it must cut the recording before CowitnessHome lets go
  // of the microphone in onClose.
  const saveOnLeaveRef = useRef<() => void>(() => {})
  const dismiss = useHistoryLayer('witness', true, () => { saveOnLeaveRef.current(); onClose() })
  const done = isDone(session)
  const snap = done ? null : items[session.index]
  const last = session.index === session.total - 1
  // Where the person is among this snap's pictures. Kept under the snap's id, so the next snap starts at its first.
  const pictures = snap ? carouselItems(snap) : []
  const look: Look = snap && lastLook.id === snap.id ? lastLook : { id: snap?.id ?? '', at: 0, shown: [0] }
  const unshown = nextUnshown(look, pictures.length)
  const onPicture = (i: number) => setLook(lookAt(look, i))
  const nextLabel = unshown !== null ? 'Next picture' : last ? 'Done' : 'Next'
  const listening = micState === 'on' && mode === 'voice' && !clock.capped

  // Every way out goes through here exactly once: the ×, Close, and the self-close after the
  // last snap. A second history.back() would leave the Cowitness page, not the session.
  const left = useRef(false)
  const autoClose = useRef<ReturnType<typeof setTimeout> | null>(null)
  const leave = () => {
    if (autoClose.current !== null) { clearTimeout(autoClose.current); autoClose.current = null }
    if (left.current) return
    left.current = true
    saveOnLeaveRef.current()
    dismiss()
  }
  const leaveRef = useRef(leave)
  leaveRef.current = leave

  useEffect(() => {
    if (!done || reviewAtEnd) return
    autoClose.current = setTimeout(() => { autoClose.current = null; leaveRef.current() }, CAUGHT_UP_MS)
    return () => { if (autoClose.current !== null) { clearTimeout(autoClose.current); autoClose.current = null } }
  }, [done])

  // The words in the box, readable when the microphone arrives after the reader has started typing.
  const typedNow = useRef('')
  typedNow.current = typed

  // Granted but unusable here (no audio format it can record): let go of the
  // microphone at once, so the phone does not show it in use for a session that cannot record.
  const micOff = useCallback(() => {
    stream.current?.getTracks().forEach((track) => track.stop())
    stream.current = null
    setMicState('off')
  }, [])

  // The phone's own store, and anything an earlier session left on it.
  useEffect(() => {
    vault.current = indexedDbVault() ?? memoryVault()
    void sendHeld(vault.current, undefined, me).catch(() => {})
  }, [])

  // The one stream for the whole session.
  useEffect(() => {
    if (!mic) return
    setMicState('waiting')
    let live = true
    mic.then((s) => {
      if (!live) return
      stream.current = s
      if (!voiceFormat()) { micOff(); return }
      listener.current = (listen ?? analyserListener)(s)
      // The reader was already typing while the phone asked: keep their words, and the mic stays paused
      // for this snap. The next one listens.
      if (typedNow.current.trim()) setMode('typing')
      setMicState('on')
    }).catch(() => { if (live) setMicState('off') })
    return () => {
      live = false
      // What was recorded for the snap on screen is saved or let go of by saveOnLeave.
      // The stream and the AudioContext belong to CowitnessHome, which asked for them and
      // releases them when the session ends. Stopping them here would also fire on React's
      // development double-mount and leave the session with a dead microphone.
    }
    // `listen` is read once, when the stream arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mic])

  // Cut this snap's recording. Resolves once the recorder has handed over its last chunk, and
  // never later than that: a recorder already stopped (Next before it started, or the phone
  // ended it on its own), one that errors, or one that never answers all resolve too, because
  // Next waits on this and Next must never hang.
  const cut = useCallback((): Promise<Finished | null> => {
    const t = take.current
    if (!t) return Promise.resolve(null)
    take.current = null
    const heard = speech.current
    return new Promise((resolve) => {
      let settled = false
      let giveUp: ReturnType<typeof setTimeout> | null = null
      const finish = () => {
        if (settled) return
        settled = true
        if (giveUp !== null) clearTimeout(giveUp)
        const elapsedMs = Date.now() - t.startedAt
        const durationSec = Math.max(1, Math.round(elapsedMs / 1000))
        // Not awaited: the vault applies this before any later forget of the same recording,
        // and a store that is slow (or stuck) must never be what holds Next.
        void endRecording(vault.current, t.held, durationSec).catch(() => {})
        const keep = worthKeeping(elapsedMs, heard)
        resolve({ blob: new Blob(t.chunks, { type: t.type }), durationSec, held: t.held, snapId: t.snapId, keep })
      }
      // Cut while the take was still opening: nothing was recorded, and record() lets the take go when it opens.
      const live = t.live
      if (!live) { finish(); return }
      giveUp = setTimeout(() => { finish(); void live.cancel().catch(() => {}) }, STOP_GIVE_UP_MS)
      live.stop().then(() => { void takeStore.current.del('blobs', t.held); finish() }, finish)
    })
  }, [])

  const record = useCallback(async (snapId: string) => {
    const s = stream.current
    if (!s || take.current) return
    const mimeType = voiceFormat()
    if (!mimeType) { micOff(); return }
    const t: Take = { live: null, snapId, held: newRecordingId(), type: mimeType.split(';')[0], startedAt: Date.now(), chunks: [] }
    take.current = t
    speech.current = startTally()
    pending.current = null
    setClock({ sec: 0, level: 0, live: true, capped: false })
    // The vault is opened BEFORE the first chunk, so nothing said is ever only in memory.
    await beginRecording(vault.current, { id: t.held, noteId: reactionKey(snapId, me), mimeType: t.type }).catch(() => {})
    // Cut while the store was opening (Next, Type instead, leaving): nobody owns this any more.
    if (take.current !== t) { void forget(vault.current, t.held); return }
    let live: LiveTake
    try {
      live = await heldMicTake(s, {
        mimeType, bitsPerSecond: AUDIO_BITS_PER_SECOND,
        onChunk: (c) => { t.chunks.push(c); void keepChunk(vault.current, t.held, c, (Date.now() - t.startedAt) / 1000).catch(() => {}) },
      })(takeStore.current, t.held, 'witness')
    } catch { if (take.current === t) take.current = null; void forget(vault.current, t.held); micOff(); return }
    // Cut while it opened (Next, Type instead, leaving): cut() already finished it with nothing; let the take go.
    if (take.current !== t) { void live.cancel().catch(() => {}); return }
    t.live = live
  }, [micOff, me])

  // A fresh recording whenever a snap appears and the mic is listening.
  useEffect(() => {
    if (snap && micState === 'on' && mode === 'voice') void record(snap.id)
  }, [snap, micState, mode, record])

  // The level, the clock, the speech tally and the cap, ten times a second while recording.
  useEffect(() => {
    if (!clock.live) return
    const timer = setInterval(() => {
      const t = take.current
      if (!t) return
      const now = Date.now()
      const level = listener.current?.level() ?? 0
      speech.current = tally(speech.current, level, now)
      if (level >= SPEECH_LEVEL) lastSpokeAt.current = now
      const sec = Math.floor((now - t.startedAt) / 1000)
      if (atCap(sec, REACTION_MAX_SEC)) {
        setClock({ sec, level: 0, live: false, capped: true })
        pending.current = cut()
        return
      }
      setClock((c) => ({ ...c, sec, level }))
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [clock.live, cut])

  // Kept: sent in the background, and let go of only once the server has it. Anything that
  // fails stays on the phone, and sendHeld sends it on the next visit under the same id.
  const release = (f: Finished | null, typed: string) => {
    if (!f) return
    if (!sendsRecording(f.keep, typed) || f.blob.size === 0) { void forget(vault.current, f.held); return }
    setSending((n) => n + 1)
    void sendReaction(f.snapId, f.blob, f.durationSec, f.held, me)
      .then(() => forget(vault.current, f.held))
      .catch(() => { /* Still in the vault; sendHeld sends it next time. */ })
      .finally(() => setSending((n) => n - 1))
  }

  const typeInstead = () => {
    pending.current = cut()
    setClock((c) => ({ ...c, live: false }))
    setMode('typing')
  }

  const witness = (snapId: string, words: string) => fetch(`${clientConfig().apiBase}/${snapId}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(witnessPatch(words)),
  }).catch(() => null)

  const react = async (emoji: string, value: boolean) => {
    if (!snap || reactingNow.current) return
    reactingNow.current = true; setReacting(true); setReactionError(false)
    try {
      const res = await fetch(`${clientConfig().apiBase}/${snap.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'reaction', emoji, value }),
      })
      if (!res.ok) throw new Error('reaction refused')
      const data = await res.json() as SnapView
      setReactions((r) => ({ ...r, [snap.id]: data.reactions ?? [] }))
      reactedNow.current = true
    } catch { setReactionError(true) }
    finally { reactingNow.current = false; setReacting(false) }
  }

  // The snap on screen and whether Next is already saving it, for the ways out that run outside
  // a render (the back gesture, the page going away).
  const snapNow = useRef<SnapView | null>(snap)
  snapNow.current = snap
  const allShown = useRef(true)
  allShown.current = unshown === null
  const nexting = useRef(false)
  const savedOnLeave = useRef(false)

  // Ending the session mid-snap. Anything said or typed for the snap on screen is saved exactly
  // as Next saves it: the recording sent under its vault id, the snap witnessed with their words.
  // A snap left in silence with nothing typed stays waiting, and its empty recording is let go
  // of. Runs once, from the ×, the back gesture or the page going away, whichever comes first,
  // and never holds the way out: cut() cannot hang, and the rest finishes in the background.
  const saveOnLeave = () => {
    const s = snapNow.current
    if (!s || savedOnLeave.current || nexting.current) return
    const words = typedNow.current
    const t = take.current
    const p = pending.current
    const said = t !== null && worthKeeping(Date.now() - t.startedAt, speech.current)
    if (!p && !said && !words.trim() && !reactedNow.current) {
      take.current = null
      if (t) {
        void t.live?.cancel().catch(() => {})
        void forget(vault.current, t.held)
      }
      return
    }
    savedOnLeave.current = true
    pending.current = null
    const f = p ?? cut()
    // A snap left with a picture still not shown stays waiting; what was said or tapped is kept all the same. Typed
    // words have no save but the witness's own, and are never lost, so they take it.
    const seenWhole = allShown.current || !!words.trim()
    void f.then((finished) => { release(finished, words); return seenWhole ? witness(s.id, words) : null })
  }
  saveOnLeaveRef.current = saveOnLeave
  useEffect(() => () => saveOnLeaveRef.current(), [])

  const next = async () => {
    if (!snap || saving) return
    if (unshown !== null) { onPicture(unshown); return }
    if (reactingNow.current) return
    setSaving(true)
    setFailed(false)
    nexting.current = true
    const f = await (pending.current ?? cut())
    pending.current = null
    setClock((c) => ({ ...c, live: false }))
    release(f, typed)
    const res = await witness(snap.id, typed)
    nexting.current = false
    setSaving(false)
    // 404: the member who posted it hid it mid-session. It is gone, not unsaved, so move on.
    if (!res?.ok && res?.status !== 404) {
      setFailed(true)
      // Still on this snap: listen again, since what was said so far is already on its way.
      if (micState === 'on' && mode === 'voice') void record(snap.id)
      return
    }
    if (res?.ok) setSeen((list) => [...list, snap])
    setTyped('')
    reactedNow.current = false
    setReactionError(false)
    setMode('voice')
    setClock({ sec: 0, level: 0, live: false, capped: false })
    setSession(advance)
  }

  const nextRef = useRef(next)
  nextRef.current = next

  // Auto next. Counts down only on a photo, and only while the person is doing nothing that a move
  // would cut short: typing, a typed reply waiting, the keyboard up, a reaction or a save in flight,
  // or the three minute stop. Talking starts the count again, so a spoken reply is never cut off.
  useEffect(() => { if (autoAdvance) setAuto(readAuto()) }, [autoAdvance])
  const autoOn = autoAdvance && auto
  const counting = autoOn && !!snap && pictures[look.at]?.kind !== 'video' && snap.kind !== 'voice'
    && !typed.trim() && mode !== 'typing' && !saving && !reacting && !clock.capped
  useEffect(() => {
    if (!counting) return
    let left = AUTO_ADVANCE_SEC
    setAutoLeft(left)
    const timer = setInterval(() => {
      left = Date.now() - lastSpokeAt.current < 1000 ? AUTO_ADVANCE_SEC : left - 1
      if (left <= 0) { clearInterval(timer); void nextRef.current(); return }
      setAutoLeft(left)
    }, 1000)
    return () => clearInterval(timer)
  }, [counting, snap?.id, look.at])
  const toggleAuto = () => { const on = !auto; setAuto(on); keepAuto(on) }
  // A video moves on when it ends, unless the person has started a reply.
  const videoEnded = () => {
    if (!autoOn || typedNow.current.trim() || mode === 'typing') return
    void nextRef.current()
  }

  // A link at the end leaves this page for the snap's own. The session's history entry is taken
  // off first, so Back from the snap's page lands on this page rather than on a closed session.
  const leaveForSnap = () => {
    if (autoClose.current !== null) { clearTimeout(autoClose.current); autoClose.current = null }
    left.current = true
    const state = window.history.state
    if (layersIn(state).includes('witness')) {
      window.history.replaceState({ ...(state as object), usLayers: layersIn(state).filter((l) => l !== 'witness') }, '')
    }
  }

  // Only a listening mic hides the box. While the phone is still asking for the microphone the
  // reader can already type, so there is never a snap with nothing to do but Next.
  const showBox = micState !== 'on' || mode === 'typing' || clock.capped

  return (
    <div role="dialog" aria-modal="true" aria-label="Witness" className="fixed inset-0 z-[70] flex flex-col bg-black text-white">
      <div className="flex items-center justify-between px-4 pt-[calc(env(safe-area-inset-top)+8px)]">
        <span className="text-sm opacity-80">{done ? '' : progressLabel(session)}{counting ? ` · Next in ${autoLeft}s` : ''}</span>
        {autoAdvance && !done && (
          <button type="button" aria-pressed={auto} onClick={toggleAuto} className="ml-auto mr-2 h-9 rounded-full border border-white/40 px-3 text-sm" style={auto ? { backgroundColor: '#ffffff', color: '#000000' } : undefined}>
            Auto next
          </button>
        )}
        <button type="button" onClick={leave} aria-label="End session" className="-mr-2 flex h-11 w-11 items-center justify-center text-2xl">
          <span aria-hidden="true">×</span>
        </button>
      </div>

      {done ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-6 px-6">
          <p className="text-center text-2xl" style={{ fontFamily: SERIF }}>You&apos;re all caught up</p>
          {sending > 0 && <p className="text-sm text-white/70">Still sending {sending === 1 ? 'one reaction' : `${sending} reactions`}.</p>}
          {reviewAtEnd && seen.length > 0 && (
            <div className="w-full max-w-md">
              <p className="mb-3 text-center text-sm text-white/80">Tap one to react or comment.</p>
              <ul className="grid grid-cols-3 gap-2">
                {seen.map((s) => {
                  const pic = s.kind === 'video' ? (s.posterUrl ?? s.thumbUrl) : s.thumbUrl ?? s.displayUrl
                  return (
                    <li key={s.id}>
                      <Link href={`${clientConfig().pageBase}/${s.id}`} prefetch={false} onClick={leaveForSnap}
                        aria-label={`React or comment: ${s.caption?.trim() || snapAlt(s, names)}${pictureCountWords(carouselItems(s).length)}`}
                        className="relative flex aspect-square items-center justify-center overflow-hidden rounded-xl bg-white/10 text-xs text-white/80">
                        {/* eslint-disable-next-line @next/next/no-img-element -- signed, expiring storage URL */}
                        {s.kind !== 'voice' && pic ? <img src={pic} alt="" className="h-full w-full object-cover" /> : <span aria-hidden="true">Voice</span>}
                        <PictureCount n={carouselItems(s).length} />
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
          <button type="button" onClick={leave} className="h-12 rounded-full bg-white px-8 text-[17px] font-medium text-black">Close</button>
        </div>
      ) : snap && (
        <>
          <div
            data-testid="witness-stage"
            className="flex min-h-0 flex-1 items-center justify-center"
            onTouchStart={(e) => { const t = e.touches[0]; touch.current = t ? { x: t.clientX, y: t.clientY } : null }}
            onTouchEnd={(e) => {
              const start = touch.current
              touch.current = null
              const end = e.changedTouches[0]
              if (!start || !end || !isSwipeUp(start.y, end.clientY)) return
              if (pictures.length > 1 && !isMoreUpThanAcross(end.clientX - start.x, end.clientY - start.y)) return
              void next()
            }}
          >
            {snap.kind === 'voice'
              ? <div key={snap.id} className="w-full"><VoiceMedia snap={snap} me={me} tone="dark" /></div>
              : pictures.length > 1
              ? <MediaCarousel key={snap.id} snap={snap} label={snapAlt(snap, names)} walk={{
                  at: look.at, onAt: onPicture,
                  clip: (item, label) => <WitnessVideo fill clip={item} label={label} onEnded={videoEnded} />,
                }} />
              : snap.kind === 'video'
              ? <WitnessVideo key={snap.id} clip={snap} label={snapAlt(snap, names)} onEnded={videoEnded} />
              // eslint-disable-next-line @next/next/no-img-element -- signed, expiring storage URL
              : <img key={snap.id} src={snap.displayUrl ?? undefined} alt={snapAlt(snap, names)} className="max-h-full max-w-full object-contain" />}
          </div>
          <div className="px-4 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-3">
            {snap.caption && <CaptionText caption={snap.caption} links={snap.captionLinks} className="mb-1 whitespace-pre-wrap text-[17px] leading-snug" style={{ fontFamily: SERIF }} />}
            <SnapTime at={snap.takenAt} />
            <div className="mt-3"><EmojiReactions me={me} names={names} marks={reactions[snap.id] ?? []} busy={reacting || saving}
              accent="#ffffff" hairline="#ffffff40" anyEmoji onToggle={(emoji, value) => { void react(emoji, value) }} /></div>
            {reactionError && <p role="alert" className="mt-1 text-sm" style={{ color: ACCENT_SOFT }}>Reaction not saved. Try again.</p>}

            {listening && (
              <div className="mt-3 flex items-center gap-3">
                <span className="inline-block h-2.5 w-2.5 animate-pulse rounded-full motion-reduce:animate-none" style={{ backgroundColor: ACCENT }} aria-hidden="true" />
                <span className="text-sm">Listening</span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/15" aria-hidden="true">
                  <span className="block h-full rounded-full bg-white/70" style={{ width: `${meterWidth(clock.level)}%` }} />
                </span>
                <span className="text-xs tabular-nums text-white/70">
                  {formatClock(clock.sec)}{nearCap(clock.sec, REACTION_MAX_SEC) ? ` · stops at ${formatClock(REACTION_MAX_SEC)}` : ''}
                </span>
              </div>
            )}
            {clock.capped && <p className="mt-3 text-sm text-white/80">That is three minutes, the most for one snap. Tap {nextLabel} when you are ready.</p>}
            {micState === 'off' && <p className="mt-3 text-sm text-white/70">The microphone is off. You can type.</p>}
            {micState === 'on' && mode === 'typing' && <p className="mt-3 text-sm text-white/70">The mic is paused while you type.</p>}

            {showBox && (
              <>
                <label htmlFor="witness-typed" className="sr-only">Say something back</label>
                <textarea
                  id="witness-typed" value={typed} maxLength={MESSAGE_MAX} rows={2}
                  onChange={(e) => { setTyped(e.target.value); setFailed(false) }}
                  placeholder={`Say something back, or just tap ${nextLabel}`}
                  className="mt-3 w-full resize-none rounded-2xl bg-white/10 px-4 py-3 text-[17px] leading-relaxed text-white outline-none placeholder:text-white/50"
                />
              </>
            )}
            <div className="mt-3 flex items-center justify-between gap-3">
              {(micState === 'none' || micState === 'off') && onRequestVoice && <button type="button" className="h-12 rounded-full border border-white/40 px-5 text-sm" onClick={() => { setMode('voice'); onRequestVoice() }}>Add voice</button>}
              {listening && <button type="button" onClick={typeInstead} className="h-12 rounded-full border border-white/40 px-5 text-sm">Type instead</button>}
              <span aria-live="polite" className="text-sm" style={{ color: ACCENT_SOFT }}>{failed ? 'Not saved. Try again.' : ''}</span>
              <button type="button" onClick={() => { void next() }} disabled={saving || reacting} className="h-12 rounded-full bg-white px-8 text-[17px] font-medium text-black disabled:opacity-50">
                {nextLabel}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

// Under a second of recording cannot hold a second of speech, measured or not.
const worthKeeping = (elapsedMs: number, heard: SpeechTally) =>
  elapsedMs >= SPEECH_FLOOR_SEC * 1000 && shouldKeep(heard)

// Plays once, inline, with sound. The tap that opened the session (or the Next that led here)
// is the gesture a phone wants before it plays sound; if it still refuses, a tap plays it.
// It carries the phone's own controls, so a witness can pause and seek back as on a snap's own
// page; a scrub is a sideways drag, so it never reads as the swipe up that means Next.
// `fill`: the clip is one slide of several, fitted whole inside it.
function WitnessVideo({ clip, label, fill = false, onEnded }: { clip: Pick<SnapView, 'videoUrl' | 'posterUrl'>; label: string; fill?: boolean; onEnded?(): void }) {
  const { ink } = useCowitnessTheme()
  const ref = useRef<HTMLVideoElement>(null)
  const [blocked, setBlocked] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.muted = false
    // A play cut off by this screen going away (or React mounting it twice) was not refused.
    let here = true
    void Promise.resolve(el.play()).catch(() => { if (here) setBlocked(true) })
    return () => { here = false; el.pause() }
  }, [])
  return (
    <div className={`relative flex ${fill ? 'h-full w-full' : 'max-h-full max-w-full'} items-center justify-center`}>
      <video
        ref={ref} src={clip.videoUrl} poster={clip.posterUrl ?? undefined} aria-label={label}
        playsInline controls preload="auto" onEnded={onEnded} className="max-h-full max-w-full"
        style={{ backgroundColor: clip.posterUrl ? undefined : noPosterBg(ink) }}
      />
      {blocked && (
        <button type="button" onClick={() => { setBlocked(false); void ref.current?.play() }} className="absolute inset-0 flex items-center justify-center text-lg">
          Tap to play
        </button>
      )}
    </div>
  )
}

// When the snap was taken. Formatted after mount, in the phone's own time zone.
function SnapTime({ at }: { at: string }) {
  const [label, setLabel] = useState('')
  useEffect(() => { setLabel(formatWhen(at)) }, [at])
  return <time dateTime={at} className="text-xs text-white/60">{label}</time>
}
