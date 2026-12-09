'use client'

import { barsFromSamples } from '@supersuit/components/voice-field'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { formatClock } from './recorder.js'
import { KaraokeText } from './karaoke-text.js'
import { useCowitnessTheme } from './theme.js'

// A POSTED VOICE NOTE IS ONE BUBBLE (the approved voice note design, on the voice field's approved waveform look): a round play
// button, the recording's waveform, and the time left, with its transcript (or "Writing down what was said…") under them
// inside the same bubble, the way iMessage ties a voice note to its words. Never wider than 400 px on any screen.
//
// The waveform is the recording's own shape, never invented: the levels the phone read from the decoded take when it
// was filed (`peaks`), else read here from the audio once it is fetched and decoded. Until one of those is known the
// bars are drawn flat. As it plays, the bars fill in the accent from the left, and the time counts down.

export const BUBBLE_BARS = 32
export const BUBBLE_MAX_PX = 400
const FLAT = 0.18
/** The wave row's height, and the shortest bar drawn in it (the voice field's take, components 0.7.21): a quiet
 *  stretch is a short bar, never a dot. */
const ROW_PX = 28
const MIN_BAR_PX = 6
/** Bars that fit a row `width` px wide: 3 px each, 3 px apart (the voice field's take does the same). */
export const barsThatFit = (width: number) => Math.max(1, Math.floor((width + 3) / 6))

/** Any list of levels resampled to `n` bars (the most of each stretch), so a note filed with 64 still draws 32. */
export function resampleLevels(levels: number[], n = BUBBLE_BARS): number[] {
  if (!levels.length) return Array.from({ length: n }, () => FLAT)
  if (levels.length === n) return levels
  return Array.from({ length: n }, (_, i) => {
    const from = Math.floor((i * levels.length) / n)
    const to = Math.max(from + 1, Math.floor(((i + 1) * levels.length) / n))
    return Math.max(...levels.slice(from, to))
  })
}

/** A blob's bytes; Safari before 14 (and jsdom) have no Blob.arrayBuffer, but every one has FileReader. */
function bytesOf(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer()
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result as ArrayBuffer)
    r.onerror = () => reject(r.error)
    r.readAsArrayBuffer(blob)
  })
}

/** The waveform of a take, read from its decoded audio, or undefined when this browser cannot decode it. */
export async function peaksOf(blob: Blob, n = BUBBLE_BARS): Promise<number[] | undefined> {
  const AC = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext
  if (!AC) return undefined
  try {
    const ctx = new AC()
    const audio = await ctx.decodeAudioData(await bytesOf(blob))
    void ctx.close?.()
    return barsFromSamples(audio.getChannelData(0), n).map((x) => Math.round(x * 100) / 100)
  } catch { return undefined }
}

export function VoiceBubble({ src, label, durationSec = 0, peaks, transcript, children }: {
  src: string; label: string; durationSec?: number
  /** The levels kept with the note when it was filed. */
  peaks?: number[]
  /** What was said. Given, it is drawn as karaoke text under the waveform: the word being said lights as the note
   *  plays, and a tap on a word plays from there (the owner asked for it on every voice note). */
  transcript?: string
  /** What is happening to the transcript (or the app's own words), drawn inside the bubble under the waveform. */
  children?: ReactNode
}) {
  const { ink: INK, onInk: ON_INK, hairline: HAIRLINE, accent: ACCENT, bg: BG, muted: MUTED } = useCowitnessTheme()
  const ref = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [duration, setDuration] = useState(durationSec)
  // A phone's recorder writes a fragmented MP4 whose header can report only its first fragment (a 4 s reply read as
  // 2 s), so the element's reading never shortens the length filed with the recording; it only adds the fraction.
  const readLength = () => { const d = ref.current?.duration; if (d && Number.isFinite(d)) setDuration(Math.max(durationSec, d)) }
  const [error, setError] = useState(false)
  // Whether the note has been played since it was drawn: until then no word lights and none is muted.
  const [started, setStarted] = useState(false)
  const [read, setRead] = useState<number[] | null>(null)
  const generation = useRef(0)
  useEffect(() => {
    const audio = ref.current
    generation.current += 1
    setPlaying(false); setPosition(0); setDuration(durationSec); setError(false); setStarted(false)
    return () => { generation.current += 1; audio?.pause() }
  }, [src, durationSec])
  // A note filed before its shape was kept: read it from the audio, where this browser can decode it.
  const kept = peaks && peaks.length ? peaks : null
  useEffect(() => {
    if (kept || !src) return
    const AC = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext
    if (!AC) return
    let live = true
    void fetch(src).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status))))).then((b) => peaksOf(b)).then((p) => { if (live && p) setRead(p) }).catch(() => {})
    return () => { live = false }
  }, [src, kept])
  // The row fills the bubble and draws as many bars as fit it (32 until it is measured), so the length sits at the
  // bubble's right edge in a wide bubble and the bubble's waveform reads like the voice field's take beside it.
  const wave = useRef<HTMLSpanElement | null>(null)
  const [count, setCount] = useState(BUBBLE_BARS)
  useEffect(() => {
    const el = wave.current
    if (!el) return
    const measure = () => { const w = el.getBoundingClientRect().width; if (w > 0) setCount(barsThatFit(w)) }
    measure()
    if (typeof ResizeObserver !== 'function') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const levels = resampleLevels(kept ?? read ?? [], count)
  const total = Number.isFinite(duration) && duration > 0 ? duration : 0
  const left = Math.max(0, total - position)
  const playedBars = total ? Math.floor((Math.min(position, total) / total) * count) : 0
  const toggle = async () => {
    const audio = ref.current
    if (!audio) return
    if (playing) { audio.pause(); setPlaying(false); return }
    const gen = generation.current
    setError(false)
    try { await audio.play(); if (gen === generation.current) { setPlaying(true); setStarted(true) } }
    catch { if (gen === generation.current) { setPlaying(false); setError(true) } }
  }
  // A tap on a word: play from where it is said.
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
  // A tap on the waveform moves to that point.
  const seek = (e: React.MouseEvent<HTMLSpanElement>) => {
    const audio = ref.current
    if (!audio || !total) return
    const box = e.currentTarget.getBoundingClientRect()
    if (!box.width) return
    const at = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * total
    audio.currentTime = at
    setPosition(at); setStarted(true)
  }
  const bar = `color-mix(in srgb, ${INK} 30%, ${BG})`
  return (
    <div data-voice-bubble="" style={{ display: 'inline-block', boxSizing: 'border-box', maxWidth: `min(${BUBBLE_MAX_PX}px, 100%)`, width: 'fit-content', minWidth: 0,
      padding: '8px 16px 12px 8px', borderRadius: 22, background: `color-mix(in srgb, ${HAIRLINE} 70%, ${BG})`, color: INK }}>
      <audio ref={ref} src={src} preload="metadata"
        onLoadedMetadata={readLength}
        onDurationChange={readLength}
        onTimeUpdate={() => setPosition(ref.current?.currentTime ?? 0)} onEnded={() => { setPlaying(false); setPosition(0); setStarted(false) }}
        onPause={() => setPlaying(false)} onError={() => { setPlaying(false); setError(true) }} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
        <button type="button" onClick={() => { void toggle() }} aria-label={`${playing ? 'Pause' : 'Play'} ${label}`}
          style={{ flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', width: 44, height: 44, padding: 0, border: 0, borderRadius: '50%', background: INK, color: ON_INK, cursor: 'pointer' }}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="currentColor">
            {playing ? <path d="M5 3h4v14H5zm6 0h4v14h-4z" /> : <path d="M6 2.8 17 10 6 17.2z" />}
          </svg>
        </button>
        <span ref={wave} data-wave="" aria-hidden="true" onClick={seek}
          style={{ flex: '1 1 0px', minWidth: 0, display: 'flex', alignItems: 'center', gap: 3, height: ROW_PX, overflow: 'hidden', cursor: total ? 'pointer' : 'default' }}>
          {levels.map((h, i) => (
            <i key={i} data-played={i < playedBars ? '' : undefined}
              style={{ display: 'block', flex: 'none', width: '3px', height: `${Math.max(MIN_BAR_PX, Math.round(Math.min(1, h) * ROW_PX))}px`, borderRadius: 2, background: i < playedBars ? ACCENT : bar }} />
          ))}
        </span>
        <span data-time="" style={{ flex: 'none', fontSize: 15, fontWeight: 600, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', color: INK }}>{formatClock(left)}</span>
      </div>
      {transcript?.trim()
        ? <div style={{ margin: '8px 0 0 4px', minWidth: 0 }}>
            <KaraokeText text={transcript} durationSec={total || durationSec} peaks={kept ?? read ?? undefined} position={position} started={started}
              onSeek={(sec) => { void playFrom(sec) }} style={{ fontSize: 15, lineHeight: '22px', color: INK }} />
          </div>
        : null}
      {children ? <div style={{ margin: '8px 0 0 4px', minWidth: 0 }}>{children}</div> : null}
      {error && <p role="alert" style={{ margin: '6px 0 0 4px', fontSize: 14, color: MUTED }}>Could not play this recording. Try again.</p>}
    </div>
  )
}
