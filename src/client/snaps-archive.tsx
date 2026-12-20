'use client'
import { clientConfig, clientFeatures } from './config.js'

import Link from 'next/link'
import { useState } from 'react'
import type { Member, MemberNames } from '../types.js'
import type { SnapRow } from '../format.js'
import { groupByDayOf } from './group-by-day.js'
import { PictureCount } from './picture-count.js'
import { NoPoster, VideoMark } from './video-mark.js'
import { useCowitnessTheme } from './theme.js'
import { SectionLabel } from './section-label.js'
import { snapAlt } from './snap-alt.js'
import { bylineLabel } from './byline.js'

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
export function SnapsArchive({ rows, me, names, empty = 'Nothing shared yet. Add a snap from your day.', tagLabels }: { rows: SnapRow[]; me: Member; names: MemberNames; empty?: string; tagLabels?: Record<string, string> }) {
  const { serif: SERIF, ink: INK, muted: MUTED, hairline: HAIRLINE, pluma: PLUMA, onPluma: ON_PLUMA } = useCowitnessTheme()
  const [now] = useState(() => new Date())
  // With the wide option, more tiles a row as the window grows; without it, 3 at every width as always.
  const grid = clientFeatures().wide ? 'grid grid-cols-3 gap-1.5 sm:grid-cols-4 lg:grid-cols-5' : 'grid grid-cols-3 gap-1.5'
  if (rows.length === 0) {
    return <p className="px-6 py-12 text-center text-[17px]" style={{ color: MUTED, fontFamily: SERIF }}>{empty}</p>
  }
  return (
    <div className="px-4">
      {groupByDayOf(rows, (r) => r.createdAt, now).map((g) => (
        <section key={g.day} aria-label={g.day} className="mb-6">
          <SectionLabel className="mb-2 px-1">{g.day}</SectionLabel>
          <ol className={grid}>
            {g.rows.map((r) => (
              <li key={r.id}>
                <Link href={`${clientConfig().pageBase}/${r.id}`} prefetch={false} className="relative block aspect-square overflow-hidden rounded-xl" style={{ backgroundColor: HAIRLINE, ...(r.origin === 'pluma' ? { outline: `2px solid ${PLUMA}`, outlineOffset: '-2px' } : {}) }}>
                  {r.kind === 'voice'
                    ? <span className="flex h-full w-full items-center p-2 text-left text-[12px] leading-snug" style={{ color: INK, fontFamily: SERIF }}>{r.words || 'Voice note'}</span>
                    : r.thumbUrl
                    // eslint-disable-next-line @next/next/no-img-element -- signed, expiring storage URL
                    ? <img src={r.thumbUrl} alt={r.origin === 'pluma' ? snapAlt(r, names) : r.caption || `Snap from ${names[r.by]}`} className={`h-full w-full object-cover ${r.hidden ? 'opacity-40' : ''}`} />
                    : <NoPoster />}
                  {r.kind === 'video' && <VideoMark durationSec={r.durationSec ?? undefined} small />}
                  <PictureCount n={r.pictures} />
                  {r.hidden && <span className="absolute inset-x-0 bottom-1 text-center text-[11px] font-medium" style={{ color: INK }}>Hidden</span>}
                  {r.justUs && <span aria-label="Just us" className="absolute right-1 top-1 text-[11px]" style={{ color: INK }}>🔒</span>}
                  {clientFeatures().tileReactions && r.reactions && <span aria-label={reactionLabel(r.reactions)} className="absolute bottom-1 right-1 rounded-full px-1.5 py-0.5 text-[11px] leading-none" style={{ backgroundColor: 'rgba(0,0,0,0.55)', color: '#fff' }}>{r.reactions.emoji ? `♥ ${r.reactions.emoji}` : ''}{r.reactions.emoji && r.reactions.comments ? ' ' : ''}{r.reactions.comments ? `💬 ${r.reactions.comments}` : ''}</span>}
                  {r.origin === 'pluma' && <span aria-label="Pluma post" className="absolute left-1 top-1 flex h-6 w-6 items-center justify-center rounded-full text-[13px]" style={{ backgroundColor: PLUMA, color: ON_PLUMA }}>🪶</span>}
                </Link>
                <p className="mt-1 truncate px-0.5 text-[11px]" style={r.origin === 'pluma' ? { color: PLUMA, fontWeight: 600 } : { color: MUTED }}>
                  {r.origin !== 'pluma' && r.by === me && r.witnessedAt ? 'Witnessed' : bylineLabel(r, me, names)}
                </p>
                {r.tags?.length && tagLabels ? <p className="truncate px-0.5 text-[11px]" style={{ color: MUTED }}>{r.tags.map((t) => tagLabels[t] ?? t).join(', ')}</p> : null}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  )
}
