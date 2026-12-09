'use client'

import { AHEAD_CLASS, begunCount, LIT_CLASS, litWordIndex, WORD_CLASS, wordStateCss } from '@supersuit/artifacts/karaoke'
import { useInsertionEffect, useMemo } from 'react'
import { estimateWordTimes, type TimedWord } from '../karaoke.js'
import { useCowitnessTheme } from './theme.js'

// A VOICE NOTE'S WORDS AS KARAOKE TEXT, on every posted voice note by default. The word being said
// lights in the app's accent while the note plays, the words still to come are muted, and a tap on any word plays the
// note from there. Which word lights, and how, are @supersuit/artifacts' karaoke rules, the same ones a read-aloud
// page and the Supertools player use, never a second copy. The times are the note's own (`times`) where a transcriber
// gave them, else estimated from its length and waveform (karaoke.ts).

/** The word states, once for the whole page, in the page's head: never inside the words, where a reader of the text
 *  (a search, a copy, a test) would read the rules as words. Each paragraph names its accent in `--kt-accent`. */
const SHEET_ID = 'cowitness-karaoke'
function useWordStates() {
  useInsertionEffect(() => {
    if (typeof document === 'undefined' || document.getElementById(SHEET_ID)) return
    const el = document.createElement('style')
    el.id = SHEET_ID
    el.textContent = wordStateCss('[data-karaoke]', 'var(--kt-accent)')
    document.head.appendChild(el)
  }, [])
}

const SR_ONLY: React.CSSProperties = { position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap', border: 0 }

export function KaraokeText({ text, durationSec, peaks, times, position, started, onSeek, style }: {
  text: string; durationSec: number; peaks?: readonly number[]
  /** Each word's time, when the transcriber gave them. Absent: estimated. */
  times?: readonly TimedWord[]
  /** Where the note is, in seconds, and whether it has been played at all since it was drawn. */
  position: number; started: boolean
  /** Play from `sec`: a tap on a word. */
  onSeek(sec: number): void
  style?: React.CSSProperties
}) {
  const { accent: ACCENT } = useCowitnessTheme()
  const words = useMemo(() => (times?.length ? [...times] : estimateWordTimes(text, durationSec, peaks)), [times, text, durationSec, peaks])
  useWordStates()
  const lit = litWordIndex(words, position, started)
  const begun = started ? begunCount(words, position) : words.length
  return (
    <p data-karaoke="" style={{ position: 'relative', margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', ...style, ['--kt-accent' as string]: ACCENT }}>
      {/* A screen reader reads the words once, whole; the word spans are for the eye and the finger. */}
      <span style={SR_ONLY}>{text}</span>
      <span aria-hidden="true">
        {words.map((x, i) => (
          <span key={i}>
            {i > 0 ? ' ' : null}
            <span className={[WORD_CLASS, i === lit ? LIT_CLASS : '', i >= begun ? AHEAD_CLASS : ''].filter(Boolean).join(' ')}
              data-word={i} data-lit={i === lit ? '' : undefined} onClick={() => onSeek(x.s)}>{x.w}</span>
          </span>
        ))}
      </span>
    </p>
  )
}
