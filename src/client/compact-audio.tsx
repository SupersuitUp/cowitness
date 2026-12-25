'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useCowitnessTheme } from './theme.js'
import { formatClock } from './recorder.js'

/** Where a note is, for words drawn above its controls (karaoke text): its position, whether it has been played since
 *  it was drawn, its length, and a way to play from a second. */
export interface AudioPlace { position: number; started: boolean; total: number; playFrom(sec: number): void }

/** Audio is an optional companion to the transcript, with usable touch and keyboard controls. `above` draws the
 *  transcript over the controls, following the note as it plays. */
export function CompactAudio({ src, label, durationSec = 0, tone = 'light', above }: {
  src: string; label: string; durationSec?: number; tone?: 'light' | 'dark'
  above?: (place: AudioPlace) => ReactNode
}) {
  const { ink: INK, muted: MUTED, hairline: HAIRLINE, accent: ACCENT } = useCowitnessTheme()
  const ref = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [duration, setDuration] = useState(durationSec)
  const [error, setError] = useState(false)
  const [started, setStarted] = useState(false)
  const generation = useRef(0)
  useEffect(() => {
    const audio = ref.current
    generation.current += 1
    setPlaying(false); setPosition(0); setDuration(durationSec); setError(false); setStarted(false)
    return () => { generation.current += 1; audio?.pause() }
  }, [src, durationSec])
  const total = Number.isFinite(duration) && duration > 0 ? duration : 0
  const dark = tone === 'dark'
  const toggle = async () => {
    const audio = ref.current
    if (!audio) return
    if (playing) { audio.pause(); setPlaying(false); return }
    const gen = generation.current
    setError(false)
    try { await audio.play(); if (gen === generation.current) { setPlaying(true); setStarted(true) } }
    catch { if (gen === generation.current) { setPlaying(false); setError(true) } }
  }
  const playFrom = async (sec: number) => {
    const audio = ref.current
    if (!audio) return
    const at = total ? Math.min(Math.max(0, sec), total) : Math.max(0, sec)
    audio.currentTime = at
    setPosition(at); setStarted(true)
    if (playing) return
    const gen = generation.current
    setError(false)
    try { await audio.play(); if (gen === generation.current) setPlaying(true) }
    catch { if (gen === generation.current) { setPlaying(false); setError(true) } }
  }
  return <div>
    {above?.({ position, started, total, playFrom: (sec) => { void playFrom(sec) } })}
    <audio ref={ref} src={src} preload="metadata"
      onLoadedMetadata={() => { const d = ref.current?.duration; if (d && Number.isFinite(d)) setDuration(d) }}
      onDurationChange={() => { const d = ref.current?.duration; if (d && Number.isFinite(d)) setDuration(d) }}
      onTimeUpdate={() => setPosition(ref.current?.currentTime ?? 0)} onEnded={() => { setPlaying(false); setStarted(false) }}
      onPause={() => setPlaying(false)} onError={() => { setPlaying(false); setError(true) }} />
    <div className="flex items-center gap-3 rounded-2xl border px-3" style={{ color: dark ? '#ffffff' : INK, borderColor: dark ? '#ffffff40' : HAIRLINE }}>
      <button type="button" onClick={() => { void toggle() }} aria-label={`${playing ? 'Pause' : 'Play'} ${label}`}
        className="flex shrink-0 items-center justify-center rounded-full" style={{ minWidth: 44, minHeight: 44 }}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="currentColor">
          {playing ? <path d="M5 3h4v14H5zm6 0h4v14h-4z" /> : <path d="M5 2.5 17 10 5 17.5z" />}
        </svg>
      </button>
      <input type="range" aria-label={`Position in ${label}`} min={0} max={total || 1} step={0.1}
        value={Math.min(position, total || 1)} disabled={!total}
        onChange={(e) => { const p = Number(e.target.value); if (ref.current) ref.current.currentTime = p; setPosition(p); setStarted(true) }}
        className="min-w-0 flex-1 text-base" style={{ minHeight: 44, accentColor: dark ? '#ffffff' : ACCENT }} />
      <span className="shrink-0 text-[13px] tabular-nums" style={{ color: dark ? '#ffffffb3' : MUTED }}>{formatClock(position)} / {formatClock(total)}</span>
    </div>
    {error && <p role="alert" className="mt-1 text-sm">Could not play this recording. Try again.</p>}
  </div>
}
