'use client'
import '@supersuit/components/button/styles.css'
import '@supersuit/components/card/styles.css'
import '@supersuit/components/face/styles.css'
import '@supersuit/components/prints/styles.css'
import '@supersuit/components/row/styles.css'
import { Button } from '@supersuit/components/button'
import { Card } from '@supersuit/components/card'
import { Prints } from '@supersuit/components/prints'
import { Row, RowList } from '@supersuit/components/row'
import { openMic } from '@supersuit/components/voice-field'
import { clientConfig } from './config.js'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { Member, MemberNames, TagChoice } from '../types.js'
import type { SnapView } from '../types.js'
import type { SnapRow } from '../format.js'
import type { StreakZones } from '../streak.js'
import { AddSnap } from './add-snap.js'
import { ShareViaAi } from './share-via-ai.js'
import { StreakStrip } from './streak-strip.js'
import { SnapsArchive } from './snaps-archive.js'
import { WitnessSession } from './witness-session.js'
import { SESSION_MIC_CONSTRAINTS } from './recorder.js'
import { analyserListener, newAudioContext } from './mic-level.js'
import { sendHeld } from './reaction-send.js'
import { sendHeldVoiceSnaps } from './voice-snap.js'
import { clientFeatures } from './config.js'
import { indexedDbVault, memoryVault } from './recording-vault.js'
import { useCowitnessTheme } from './theme.js'
import { bylineLabel } from './byline.js'
import { faceOf, listOf, tonesOf } from './people.js'

// Inside Cowitness, people first: what someone just shared lies at the top as photo prints with their face on it, and one
// button opens them. Then one row of ways to share, then what is still open. With nothing waiting, the row leads.
// Witnessed snaps live on their own shelf, one row away (with the `home: 'today'` option: the last 24 hours, and
// everything older on the shelf, named Earlier). The session opens over this page as a history layer, and the tap on
// Witness is the user gesture it starts from: the microphone is asked for inside `witness`, in that same tap,
// because a phone only grants it there.
// `can` is what the app says this person may do: someone who only witnesses is offered no share
// sheet and is never asked to share, and someone who only shares is not told what is waiting.
export const PLUMA_STREAK_NOTE = "Your Pluma's posts never count toward your streak."
// In an app that offers "Share via your AI", which files the person's own moment: the line says which of the two counts.
export const AI_STREAK_NOTE = "Posts marked as your Pluma's never count toward your streak. A moment you share via your AI does."
// Under the streak strip, when Pluma posts are on: the streak counts a person's own moments, never their Pluma's posts.
export function StreakNote() {
  const { serif: SERIF, muted: MUTED } = useCowitnessTheme()
  if (!clientFeatures().plumaPosts) return null
  return <p className="mt-2 text-center text-[14px]" style={{ color: MUTED, fontFamily: SERIF }}>{clientConfig().ai ? AI_STREAK_NOTE : PLUMA_STREAK_NOTE}</p>
}

// `timeZone` is the zone the streak is counted in, one for everyone or one per member; without it
// the strip counts the phone's own calendar day (`StreakStrip` says what that costs).
export function CowitnessHome({ rows, streak, witnessed, queue, me, names, can = { share: true, witness: true }, tagChoices, languages, timeZone, list = true, underShare, aside }: {
  rows: SnapRow[]; streak: SnapRow[]; witnessed: number; queue: SnapView[]; me: Member; names: MemberNames
  can?: { share: boolean; witness: boolean }; tagChoices?: TagChoice[]; languages?: readonly string[]
  timeZone?: StreakZones
  /** false: what waits and the ways to share, with no list of snaps under them, for a page that draws its own. */
  list?: boolean
  /** One more way to share, the app's own, drawn under the row of ways (and under "Share via your AI"). */
  underShare?: ReactNode
  /** What the app adds under it all on a phone, and beside the pictures on a desktop: its reminders, what the screen is for. */
  aside?: ReactNode
}) {
  const { muted: MUTED } = useCowitnessTheme()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  // A held voice note the server refused for good is let go; the person is told once, in one line.
  const [dropped, setDropped] = useState(false)
  const [mic, setMic] = useState<{ stream: Promise<MediaStream>; ctx: AudioContext | null } | null>(null)

  // A reaction an earlier visit could not send (a dropped connection, the app closed mid-send)
  // goes as soon as the reader is back here, not only when there is something new to witness. Once per
  // visit, in the background, and quietly: anything that fails stays held for the next one.
  const sentHeld = useRef(false)
  useEffect(() => {
    if (sentHeld.current) return
    sentHeld.current = true
    const v = indexedDbVault() ?? memoryVault()
    void sendHeld(v, undefined, me).catch(() => {})
    if (clientFeatures().voiceSnaps) void sendHeldVoiceSnaps(v, undefined, () => setDropped(true)).catch(() => {})
  }, [])

  // Everything that needs the user's gesture happens inside this tap: the microphone permission
  // (asked once for the whole session) and the AudioContext the level is read with.
  const requestVoice = () => {
    // The component library's microphone (openMic), asked for at once, inside this tap.
    const stream = openMic(SESSION_MIC_CONSTRAINTS)
    stream.catch(() => {})
    setMic({ stream, ctx: newAudioContext() })
  }

  // Release the microphone and the AudioContext this page asked for.
  const release = (m: typeof mic) => {
    void m?.stream.then((s) => s.getTracks().forEach((t) => t.stop())).catch(() => {})
    void m?.ctx?.close().catch(() => {})
  }
  // Leaving the page mid-session (a link, a tab in the nav) never ends the session through
  // onClose, so the page's own unmount lets go of the microphone too.
  const current = useRef(mic)
  current.current = mic
  useEffect(() => () => release(current.current), [])

  // The session is over.
  const endSession = () => {
    release(mic)
    setOpen(false)
    setMic(null)
    router.refresh()
  }
  // With the home as the last day the shelf is everything older, so it is named for time, not for witnessing.
  const today = clientFeatures().home === 'today'
  const shelfName = today ? 'Earlier' : 'Witnessed'
  const empty = today ? 'Nothing shared in the last day.' : witnessed > 0 ? 'All caught up.' : undefined
  // Worked out once for a queue: the card is not drawn again while the session over it changes.
  const { from, prints } = useMemo(() => {
    const tones = tonesOf(names)
    return {
      from: [...new Set(queue.map((q) => bylineLabel(q, me, names)))],
      // What the first tap opens lies on top. A print with no picture is a slip with its words on it.
      prints: queue.slice(0, 3).map((q) => ({
        id: q.id, src: q.thumbUrl, by: faceOf(names, q.by), tone: tones[q.by],
        words: q.voice?.text || (q.kind === 'voice' ? 'A voice note' : q.caption || (q.kind === 'video' ? 'A video' : 'A photo')),
      })),
    }
  }, [queue, me, names])
  const waits = queue.length > 0
  return (
    <>
      {/* From 1024 px, two columns: what waits and then the pictures, large; beside them the ways to share, the streak, the
          shelf and what the app adds. Every piece is in the document in the phone's order, and is only placed. */}
      <div className={list ? 'lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-[auto_auto_1fr] lg:items-start' : ''}>
        {/* A space before `${`: Tailwind reads the source, and does not see a class that touches one. */}
        {clientFeatures().streak !== false && <div className={`mb-4 ${list ? `${SIDE} lg:row-start-2 lg:mt-6 lg:mb-0` : ''}`.trim()}><StreakStrip rows={streak} me={me} names={names} shares={can.share} timeZone={timeZone} /><StreakNote /></div>}
        {waits && (
          <div className={`px-[var(--ss-gutter,1rem)]${list ? ` ${MAIN} lg:row-start-1` : ''}`}>
            {/* The whole card opens it for a finger; the button is the one control a keyboard and a screen reader meet. */}
            <div className="cursor-pointer" onClick={() => setOpen(true)}>
              <Card
                lead={<Prints prints={prints} />}
                title={queue.length === 1 ? '1 new moment' : `${queue.length} new moments`}
                line={`From ${listOf(from, 3)}`}
                actions={<Button look="accent" aria-label={`Witness (${queue.length})`} onClick={(e) => { e.stopPropagation(); setOpen(true) }}>Witness</Button>}
              />
            </div>
          </div>
        )}
        {(can.share || dropped) && (
          <div className={`${waits ? 'mt-4' : ''}${list ? ` ${SIDE} lg:row-start-1 lg:mt-0` : ''}`.trim()}>
            {dropped && <p role="status" className="mb-2 px-[var(--ss-gutter,1rem)] text-center text-[14px]" style={{ color: MUTED }}>A voice note could not be sent and was let go.</p>}
            {can.share && <AddSnap tagChoices={tagChoices} languages={languages} shares={can.share} stack={list} />}
            {can.share && clientConfig().ai && <div className="mt-4 px-[var(--ss-gutter,1rem)]"><ShareViaAi /></div>}
            {can.share && underShare != null && <div className={`${clientConfig().ai ? 'mt-4' : 'mt-2'} px-[var(--ss-gutter,1rem)]`}>{underShare}</div>}
          </div>
        )}
        {/* Said once: an empty list under it says the same thing in its own words. */}
        {!waits && can.witness && (rows.length > 0 || !list) && <p className={`px-[var(--ss-gutter,1rem)] pt-3 text-center text-[15px]${list ? ` ${MAIN} lg:row-start-1 lg:min-h-11 lg:text-left` : ''}`} style={{ color: MUTED }}>Nothing waiting for you.</p>}
        {list && <div className={`mt-6 ${MAIN} lg:row-start-2 lg:row-span-2`}><SnapsArchive rows={rows} me={me} names={names} empty={empty} shares={can.share} /></div>}
        <div className={list ? `flex flex-col gap-6 ${SIDE} lg:row-start-3 lg:mt-6` : 'flex flex-col gap-6'}>
          {witnessed > 0 && (
            // A quiet row: the number is how many are kept there, not how many wait, so it is in the words and never a badge.
            <div className={`px-[var(--ss-gutter,1rem)]${list ? '' : ' mt-4'}`}>
              <RowList look="card"><Row title={shelfName} second={`${witnessed === 1 ? '1 moment' : `${witnessed} moments`} ${today ? 'older than a day' : 'you have seen'}`} href={`${clientConfig().pageBase}/witnessed`} linkAs={Link} end={{ chevron: true }} /></RowList>
            </div>
          )}
          {aside}
        </div>
      </div>
      {open && (
        <WitnessSession
          queue={queue} me={me} names={names}
          mic={mic?.stream ?? null}
          onRequestVoice={requestVoice}
          listen={(s) => analyserListener(s, mic?.ctx ?? null)}
          onClose={endSession}
        />
      )}
    </>
  )
}
// Each piece carries the page's gutter on both sides, so the second column is pulled back over one of the two between them.
const MAIN = 'lg:col-start-1'
const SIDE = 'lg:col-start-2 lg:-ml-[var(--ss-gutter,1rem)]'
