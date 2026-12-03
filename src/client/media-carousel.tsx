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
    <div className="relative">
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

/** A snap with more than one picture or clip: swipe through them, "1 / N" and a dot each (cw-pluma-post-v2.html). */
export function MediaCarousel({ snap, label }: { snap: SnapView; label: string }) {
  const items: Item[] = [{ kind: snap.kind, displayUrl: snap.displayUrl, posterUrl: snap.posterUrl, videoUrl: snap.videoUrl }, ...(snap.more ?? [])]
  const [at, setAt] = useState(0)
  const { hairline: HAIRLINE, accent: ACCENT } = useCowitnessTheme()
  return (
    <div>
      <div className="relative">
        <div
          data-testid="carousel-strip" className="flex snap-x snap-mandatory overflow-x-auto" style={{ scrollbarWidth: 'none' }}
          onScroll={(e) => { const el = e.currentTarget; if (el.clientWidth) setAt(Math.round(el.scrollLeft / el.clientWidth)) }}
        >
          {items.map((it, i) => {
            const alt = `${label}, ${i + 1} of ${items.length}`
            return (
              <div key={i} className="w-full shrink-0 snap-center">
                {it.kind === 'video' && it.videoUrl
                  ? <Clip item={it} label={alt} />
                  // eslint-disable-next-line @next/next/no-img-element -- signed, expiring storage URL
                  : <img src={it.displayUrl ?? undefined} alt={alt} className="max-h-[70dvh] w-full object-contain" />}
              </div>
            )
          })}
        </div>
        <span className="absolute right-3 top-3 rounded-full text-xs text-white" style={{ backgroundColor: 'rgba(42,35,27,.72)', padding: '3px 9px' }}>{`${at + 1} / ${items.length}`}</span>
      </div>
      <div className="flex justify-center gap-1.5 py-2">
        {items.map((_, i) => <span key={i} data-testid="carousel-dot" className="rounded-full" style={{ width: 6, height: 6, backgroundColor: i === at ? ACCENT : HAIRLINE }} />)}
      </div>
    </div>
  )
}
