'use client'
import { useEffect, useRef, useState } from 'react'
import type { SnapView } from '../types.js'
import { useCowitnessTheme } from './theme.js'
import { noPosterBg } from './video-mark.js'

type Item = { kind: string; displayUrl: string | null; posterUrl?: string | null; videoUrl?: string }

// A clip shows its poster with the round play button over it (cw-pluma-post-v2.html .play); a tap
// plays it in place, with its own controls from then on.
function Clip({ item, label }: { item: Item; label: string }) {
  const [playing, setPlaying] = useState(false)
  const { ink, pluma } = useCowitnessTheme()
  const ref = useRef<HTMLVideoElement>(null)
  // Played once, when the tap turns controls on; a later re-render never restarts a paused clip.
  useEffect(() => { if (playing) void ref.current?.play?.()?.catch?.(() => undefined) }, [playing])
  return (
    <div className="relative w-full">
      <video
        ref={ref} src={item.videoUrl} poster={item.posterUrl ?? undefined} controls={playing} playsInline preload="none"
        className="max-h-[70dvh] w-full object-contain" aria-label={label}
        style={{ backgroundColor: item.posterUrl ? undefined : noPosterBg(ink) }}
      />
      {!playing && (
        <button type="button" aria-label="Play" onClick={() => setPlaying(true)} className="absolute inset-0 flex items-center justify-center">
          <span className="flex items-center justify-center rounded-full text-2xl" style={{ width: 64, height: 64, backgroundColor: 'rgba(250,247,242,.9)', color: pluma, paddingLeft: 4 }}>▶</span>
        </button>
      )}
    </div>
  )
}

/** Past this many, the dots shrink so the row never crowds a phone's width. */
const MANY = 6

/**
 * A snap with more than one picture or clip: swipe through them. Under the picture, on the card, sits
 * a row of dots (one each, a tap goes to that picture) and the "1 / N" count.
 *
 * The dots and the count sit BELOW the picture, never over it (a report from a phone):
 * the inactive dots were drawn in the hairline colour on the hairline card, so an 8-picture post
 * showed one dot, and the count laid over the top right corner half-covered the edge of a tall,
 * letterboxed screenshot. On the card they read the same on a dark photo or a light one. Inactive
 * dots are the ink at 60% (at least 3:1 on the card for the shipped themes), the active one is the
 * accent and twice as wide, so it is told apart by shape as well as colour.
 */
export function MediaCarousel({ snap, label }: { snap: SnapView; label: string }) {
  const items: Item[] = [{ kind: snap.kind, displayUrl: snap.displayUrl, posterUrl: snap.posterUrl, videoUrl: snap.videoUrl }, ...(snap.more ?? [])]
  const [at, setAt] = useState(0)
  const strip = useRef<HTMLDivElement>(null)
  const { ink: INK, accent: ACCENT } = useCowitnessTheme()
  const many = items.length > MANY
  const dot = many ? 5 : 6
  const go = (i: number) => {
    const el = strip.current
    if (el) { const left = i * el.clientWidth; if (typeof el.scrollTo === 'function') el.scrollTo({ left, behavior: 'smooth' }); else el.scrollLeft = left }
    setAt(i)
  }
  return (
    <div>
      <div
        ref={strip} data-testid="carousel-strip" className="flex snap-x snap-mandatory overflow-x-auto" style={{ scrollbarWidth: 'none' }}
        onScroll={(e) => { const el = e.currentTarget; if (el.clientWidth) setAt(Math.round(el.scrollLeft / el.clientWidth)) }}
      >
        {items.map((it, i) => {
          const alt = `${label}, ${i + 1} of ${items.length}`
          return (
            <div key={i} className="flex w-full shrink-0 snap-center items-center justify-center">
              {it.kind === 'video' && it.videoUrl
                ? <Clip item={it} label={alt} />
                // eslint-disable-next-line @next/next/no-img-element -- signed, expiring storage URL
                : <img src={it.displayUrl ?? undefined} alt={alt} className="max-h-[70dvh] w-full object-contain" />}
            </div>
          )
        })}
      </div>
      <div className="flex items-center justify-center gap-2 py-1.5">
        <div role="group" aria-label="Pictures" className="flex items-center">
          {items.map((_, i) => (
            <button
              key={i} type="button" onClick={() => go(i)} aria-label={`Show picture ${i + 1} of ${items.length}`}
              aria-current={i === at ? 'true' : undefined}
              className="flex items-center justify-center" style={{ minWidth: many ? 18 : 22, height: 24, padding: 0, background: 'none', border: 0 }}
            >
              <span
                data-testid="carousel-dot" className="rounded-full"
                style={{ width: i === at ? dot * 2.5 : dot, height: dot, backgroundColor: i === at ? ACCENT : INK, opacity: i === at ? 1 : 0.6, transition: 'width .2s' }}
              />
            </button>
          ))}
        </div>
        <span className="text-xs tabular-nums" style={{ color: INK, opacity: 0.75 }}>{`${at + 1} / ${items.length}`}</span>
      </div>
    </div>
  )
}
