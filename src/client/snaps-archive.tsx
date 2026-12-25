'use client'
import '@supersuit/components/face/styles.css'
import { Face } from '@supersuit/components/face'
import { clientConfig, clientFeatures } from './config.js'

import Link from 'next/link'
import { useState } from 'react'
import type { Member, MemberNames } from '../types.js'
import type { SnapRow } from '../format.js'
import { groupByDayOf } from './group-by-day.js'
import { PictureCount } from './picture-count.js'
import { MEDIA_GROUND, NoPoster, VideoMark } from './video-mark.js'
import { useCowitnessTheme } from './theme.js'
import { SectionLabel } from './section-label.js'
import { snapAlt } from './snap-alt.js'
import { askAgainIfMissed } from './missed-picture.js'
import { bylineLabel } from './byline.js'
import { LockIcon, MicIcon, PhotosIcon } from './icons.js'
import { faceOf, tonesOf } from './people.js'

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
// The badge's spoken words, so a screen reader hears the counts rather than the glyphs (cowitness#1).
const reactionLabel = (x: { emoji: number; comments: number }) =>
  [x.emoji ? plural(x.emoji, 'reaction') : '', x.comments ? plural(x.comments, 'comment') : ''].filter(Boolean).join(', ')

// Everything either of you shared, forever, newest first, grouped by the day it was shared.
// Grouping happens here because the server does not know the phone's time zone.
// No tile prefetches its page: each one is a dynamic render, and a grid of them was twenty-odd
// server round trips per visit, fighting the thumbnails for a phone's connection.
// With options on, a voice snap's tile is its first words, a "just us" snap is marked, and a tagged
// snap names its tags; a row without those fields draws exactly what it always drew.
//
// A second mark in a corner sits under the first, never over it: top left is a video's length and then a Pluma post's
// mark, top right the picture count and then "just us". The foot is who shared it, or Hidden, and the reaction counts.
//
// On a phone a day of four or fewer is drawn two a row, and a busier day three, so a photo is never smaller than it has to
// be. Where the list is wide the days are a wall: each takes a column for each picture, so quiet days stand side by side
// and none leaves the page half empty. Who shared it is on the picture itself: their face and their name.
//
// `shares` is whether this person may share (default true; CowitnessHome passes `can.share`). It only words the empty
// list: a person who may only witness is told where moments will show, never to add one. `empty` given wins.
export function SnapsArchive({ rows, me, names, empty, tagLabels, shares = true }: { rows: SnapRow[]; me: Member; names: MemberNames; empty?: string; tagLabels?: Record<string, string>; shares?: boolean }) {
  const { serif: SERIF, muted: MUTED } = useCowitnessTheme()
  const [now] = useState(() => new Date())
  const tones = tonesOf(names)
  if (rows.length === 0) {
    return <p className="mx-auto max-w-xs px-6 py-12 text-center text-[19px] leading-snug text-balance" style={{ color: MUTED, fontFamily: SERIF }}>{empty ?? (shares ? 'Nothing shared yet. Share a moment from your day.' : 'Nothing shared yet. Moments people share show here.')}</p>
  }
  let drawn = 0
  return (
    <div className="px-[var(--ss-gutter,1rem)]">
      <div className="@container">
        <div className="gap-x-2 @min-[36rem]:grid @min-[36rem]:grid-cols-3 @min-[60rem]:grid-cols-4">
          {groupByDayOf(rows, (r) => r.createdAt, now).map((g) => {
            const few = g.rows.length <= FEW
            const [span, cols] = WALL[Math.min(g.rows.length, FEW + 1) - 1]
            return (
              <section key={g.day} aria-label={g.day} className={`mb-7 min-w-0 ${span}`}>
                <SectionLabel className="mb-2.5">{g.day}</SectionLabel>
                <ol className={`grid gap-2 ${few ? 'grid-cols-2' : 'grid-cols-3'} ${cols}`}>
                  {g.rows.map((r) => <li key={r.id} className="min-w-0"><Tile r={r} me={me} names={names} tone={tones[r.by]} small={!few} first={drawn++ < 6} />
                    {r.tags?.length && tagLabels ? <p className="mt-1 truncate px-0.5 text-[13px]" style={{ color: MUTED }}>{r.tags.map((t) => tagLabels[t] ?? t).join(', ')}</p> : null}
                  </li>)}
                </ol>
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}
const FEW = 4
// THE WALL, where the list itself is 36 rem wide or more: for a day of 1, 2, 3, 4 and more pictures, the columns it takes
// and the pictures a row inside them. Written out whole, because an app's Tailwind reads class names, never sums.
const WALL = [
  ['@min-[36rem]:col-span-1 @min-[60rem]:col-span-1', '@min-[36rem]:grid-cols-1 @min-[60rem]:grid-cols-1'],
  ['@min-[36rem]:col-span-2 @min-[60rem]:col-span-2', '@min-[36rem]:grid-cols-2 @min-[60rem]:grid-cols-2'],
  ['@min-[36rem]:col-span-3 @min-[60rem]:col-span-3', '@min-[36rem]:grid-cols-3 @min-[60rem]:grid-cols-3'],
  ['@min-[36rem]:col-span-3 @min-[60rem]:col-span-4', '@min-[36rem]:grid-cols-3 @min-[60rem]:grid-cols-4'],
  ['@min-[36rem]:col-span-3 @min-[60rem]:col-span-4', '@min-[36rem]:grid-cols-4 @min-[60rem]:grid-cols-5'],
]
// On a picture, words are white over the picture's own darkened foot, by day and by night.
const FOOT = 'linear-gradient(to top, rgb(0 0 0 / 0.66), rgb(0 0 0 / 0.34) 55%, transparent)'
const CHIP = 'rgb(0 0 0 / 0.55)'
// Where the second mark in a corner sits: a mark is 24 px tall from 6 px down, so the next starts at 36 px.
const SECOND = 'top-9'

function Tile({ r, me, names, tone, small, first }: { r: SnapRow; me: Member; names: MemberNames; tone?: number; small: boolean; first: boolean }) {
  const { serif: SERIF, ink: INK, hairline: HAIRLINE, pluma: PLUMA, onPluma: ON_PLUMA } = useCowitnessTheme()
  // A signed address runs out; a picture that will not load is a dark stand-in with the same name, never a broken frame.
  const [failed, setFailed] = useState(false)
  const pluma = r.origin === 'pluma'
  const voice = r.kind === 'voice'
  // Only the person who hid a snap is shown it, so its foot says that, where their own name would say nothing.
  const who = r.hidden ? 'Hidden' : !pluma && r.by === me && r.witnessedAt ? 'Witnessed' : bylineLabel(r, me, names)
  const alt = pluma ? snapAlt(r, names) : r.caption || `Moment from ${names[r.by]}`
  const badge = clientFeatures().tileReactions && r.reactions
  return (
    <Link href={`${clientConfig().pageBase}/${r.id}`} prefetch={false}
      className="relative block aspect-square overflow-hidden rounded-2xl transition-transform duration-150 ease-out active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100"
      style={{ backgroundColor: HAIRLINE, ...(voice ? { boxShadow: 'var(--elev-1, none)', backgroundColor: `var(--card, ${HAIRLINE})` } : {}), ...(pluma ? { outline: `2px solid ${PLUMA}`, outlineOffset: '-2px' } : {}) }}>
      {voice
        ? <span className={`flex h-full w-full flex-col gap-1.5 text-left ${small ? 'p-2.5 pb-8 text-[13px]' : 'p-3.5 pb-10 text-[16px]'} leading-snug`} style={{ color: INK, fontFamily: SERIF }}>
            <span aria-hidden="true" style={{ opacity: 0.6 }}><MicIcon size={small ? 14 : 18} /></span>
            <span className={small ? 'line-clamp-3' : 'line-clamp-4'}>{r.words || 'Voice note'}</span>
          </span>
        : r.thumbUrl && !failed
        // eslint-disable-next-line @next/next/no-img-element -- signed, expiring storage URL
        ? <img ref={askAgainIfMissed} src={r.thumbUrl} alt={alt} loading={first ? 'eager' : 'lazy'} decoding="async" onError={() => setFailed(true)} className={`h-full w-full object-cover ${r.hidden ? 'opacity-40' : ''}`} />
        : r.thumbUrl
        ? <span role="img" aria-label={alt} data-testid="picture-failed" className="flex h-full w-full items-center justify-center pb-6" style={{ backgroundColor: MEDIA_GROUND, color: 'rgb(255 255 255 / 0.7)' }}><PhotosIcon /></span>
        // A video with no poster frame: the dark stand-in, still named for a screen reader.
        : <><NoPoster /><span className="sr-only">{alt}</span></>}
      {r.kind === 'video' && <VideoMark durationSec={r.durationSec ?? undefined} small={small} />}
      <span className={`absolute inset-x-0 bottom-0 flex items-center gap-1.5 ${small ? 'px-1.5 pb-1.5 pt-6' : 'px-2.5 pb-2.5 pt-9'}`} style={voice ? {} : { backgroundImage: FOOT }}>
        <Face person={faceOf(names, r.by)} tone={tone} size={small ? 20 : 26} short />
        <span className={`min-w-0 flex-1 truncate font-medium ${small ? 'text-[13px]' : 'text-[15px]'}`} style={{ color: voice ? INK : '#fff' }}>{who}</span>
        {badge && <span aria-label={reactionLabel(badge)} className="shrink-0 rounded-full px-1.5 py-0.5 text-[13px] leading-none text-white" style={{ backgroundColor: CHIP }}>{badge.emoji ? `♥ ${badge.emoji}` : ''}{badge.emoji && badge.comments ? ' ' : ''}{badge.comments ? `💬 ${badge.comments}` : ''}</span>}
      </span>
      <PictureCount n={r.pictures} />
      {r.justUs && <span role="img" aria-label="Just us" className={`absolute right-1.5 ${(r.pictures ?? 1) > 1 ? SECOND : 'top-1.5'} flex h-6 w-6 items-center justify-center rounded-full text-white`} style={{ backgroundColor: CHIP }}><LockIcon size={14} /></span>}
      {pluma && <span role="img" aria-label="Pluma post" className={`absolute left-1.5 ${r.kind === 'video' && (r.durationSec ?? 0) > 0 ? SECOND : 'top-1.5'} flex h-6 w-6 items-center justify-center rounded-full text-[13px]`} style={{ backgroundColor: PLUMA, color: ON_PLUMA }}>🪶</span>}
    </Link>
  )
}
