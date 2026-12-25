'use client'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { SnapView } from '../types.js'
import { useCowitnessTheme } from './theme.js'
import { NoPoster, noPosterBg } from './video-mark.js'

export type CarouselItem = { kind: string; displayUrl: string | null; posterUrl?: string | null; videoUrl?: string }

// A clip shows its poster with the round play button over it (cw-pluma-post-v2.html .play); a tap
// plays it in place, with its own controls from then on.
function Clip({ item, label }: { item: CarouselItem; label: string }) {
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

/** The pictures and clips of a snap, its own first, then the rest in order. */
export const carouselItems = (snap: SnapView): CarouselItem[] =>
  [{ kind: snap.kind, displayUrl: snap.displayUrl, posterUrl: snap.posterUrl, videoUrl: snap.videoUrl }, ...(snap.more ?? [])]

/** How the Witness walk drives the strip: it holds the place, fills its stage, and plays a clip with its own player. */
export interface CarouselWalk { at: number; onAt(i: number): void; clip(item: CarouselItem, label: string): ReactNode }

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
 *
 * `walk`: the same strip on the Witness walk's black stage. The walk holds the place, so its button can
 * step through the pictures; a fast swipe stops at each one, so none is passed over; and a clip is the
 * walk's player while it is on screen, its poster otherwise.
 */
export function MediaCarousel({ snap, label, walk }: { snap: SnapView; label: string; walk?: CarouselWalk }) {
  const items = carouselItems(snap)
  const [own, setOwn] = useState(0)
  const at = walk?.at ?? own
  const setAt = (i: number) => { if (walk) walk.onAt(i); else setOwn(i) }
  const strip = useRef<HTMLDivElement>(null)
  const theme = useCowitnessTheme()
  const [INK, ACCENT] = walk ? ['#ffffff', '#ffffff'] : [theme.ink, theme.accent]
  const many = items.length > MANY
  const dot = many ? 5 : 6
  // Where a tap on a dot, or the walk's button, is scrolling to. The slides it passes on the way were not shown, so
  // they are not reported; a hand on the strip takes over.
  const target = useRef<number | null>(null)
  const scrollTo = (i: number) => {
    const el = strip.current
    if (!el || (el.clientWidth && Math.round(el.scrollLeft / el.clientWidth) === i)) return
    target.current = i
    const left = i * el.clientWidth
    if (typeof el.scrollTo === 'function') el.scrollTo({ left, behavior: 'smooth' }); else el.scrollLeft = left
  }
  const go = (i: number) => { scrollTo(i); setAt(i) }
  const byHand = () => { target.current = null }
  // The walk's button moved the place: bring its slide in.
  const walkAt = walk?.at
  useEffect(() => { if (walkAt !== undefined && target.current !== walkAt) scrollTo(walkAt) }, [walkAt])
  return (
    <div className={walk ? 'flex h-full w-full min-w-0 flex-col' : undefined}>
      <div
        ref={strip} data-testid="carousel-strip" className={`flex snap-x snap-mandatory overflow-x-auto${walk ? ' min-h-0 flex-1' : ''}`}
        // On the walk only sideways drags scroll here: a drag up is the walk's own.
        style={{ scrollbarWidth: 'none', ...(walk ? { touchAction: 'pan-x' } : {}) }}
        onTouchStart={byHand} onWheel={byHand} onPointerDown={byHand}
        onScroll={(e) => {
          const el = e.currentTarget
          if (!el.clientWidth) return
          const i = Math.round(el.scrollLeft / el.clientWidth)
          if (target.current !== null && target.current !== i) return
          target.current = null
          if (i !== at) setAt(i)
        }}
      >
        {items.map((it, i) => {
          const alt = `${label}, ${i + 1} of ${items.length}`
          return (
            <div key={i} className={`flex w-full shrink-0 snap-center items-center justify-center${walk ? ' h-full' : ''}`} style={walk ? { scrollSnapStop: 'always' } : undefined}>
              {walk
                ? it.kind === 'video' && i === at
                  ? walk.clip(it, alt)
                  : it.displayUrl
                  // eslint-disable-next-line @next/next/no-img-element -- signed, expiring storage URL
                  ? <img src={it.displayUrl} alt={alt} className="max-h-full max-w-full object-contain" />
                  : <span role="img" aria-label={alt} className="relative block h-full w-full"><NoPoster /></span>
                : it.kind === 'video' && it.videoUrl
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
        <span className="text-[13px] tabular-nums" style={{ color: INK, opacity: 0.75 }}>{`${at + 1} / ${items.length}`}</span>
      </div>
    </div>
  )
}
