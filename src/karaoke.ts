// KARAOKE TEXT FOR A VOICE NOTE (the owner asked for karaoke text on every voice note, by default, with any word
// a place to play from). Every posted voice note lights the word being spoken as it plays, and
// a tap on any word plays from there.
//
// The transcriber hands back words with no times (the apps transcribe with a model that writes text only), so each
// word's time is estimated here from the note's own length: a word takes time in proportion to its letters, a pause
// follows a comma or a full stop, and where the note's waveform is known the words are laid only over the stretches
// that carry sound, so a quiet start or a pause does not push every later word early. Pure, so the server and the
// phone agree, and a transcriber that does give times can hand them in place of these.

/** One word and when it is said, in seconds. The shape @supersuit/artifacts' karaoke rules read. */
export interface TimedWord { w: string; s: number; e: number }

/** A level at or above this share of the loudest is a stretch that carries sound. */
const VOICED_SHARE = 0.3
/** Below this share of the note voiced, the waveform is not trusted (a meter that read nothing, a flat note). */
const VOICED_MIN = 0.2
const COMMA_PAUSE = 1.5
const STOP_PAUSE = 3

/** A word's weight: its letters and digits, at least one, plus the pause its punctuation asks for. */
function weightOf(word: string): { say: number; pause: number } {
  const say = Math.max(1, (word.match(/[\p{L}\p{N}]/gu) ?? []).length)
  const pause = /[.!?…]["'”’)]*$/u.test(word) ? STOP_PAUSE : /[,;:—–-]["'”’)]*$/u.test(word) ? COMMA_PAUSE : 0
  return { say, pause }
}

/** The stretches of the note that carry sound, as [start, end] seconds, from its waveform; null when not trusted. */
function voicedStretches(durationSec: number, peaks: readonly number[] | undefined): Array<[number, number]> | null {
  if (!peaks?.length) return null
  const loudest = Math.max(...peaks)
  if (!(loudest > 0)) return null
  const step = durationSec / peaks.length
  const out: Array<[number, number]> = []
  peaks.forEach((p, i) => {
    if (p < loudest * VOICED_SHARE) return
    const s = i * step
    const last = out.at(-1)
    if (last && Math.abs(last[1] - s) < 1e-9) last[1] = s + step
    else out.push([s, s + step])
  })
  const voiced = out.reduce((n, [s, e]) => n + e - s, 0)
  return voiced >= durationSec * VOICED_MIN ? out : null
}

/** Where the share `f` (0 to 1) of the voiced time falls on the note's own clock. */
function placeOn(stretches: Array<[number, number]>, total: number, f: number): number {
  let left = Math.min(1, Math.max(0, f)) * total
  for (const [s, e] of stretches) {
    if (left <= e - s) return s + left
    left -= e - s
  }
  return stretches.at(-1)![1]
}

/**
 * Each word of `text` with when it is said, across a note `durationSec` long. `peaks` is the note's waveform, when kept.
 * Words are the text split on spaces, in order, so the words drawn are exactly the transcript's.
 */
export function estimateWordTimes(text: string, durationSec: number, peaks?: readonly number[]): TimedWord[] {
  const words = text.split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const length = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : words.length * 0.4
  const stretches = voicedStretches(length, peaks) ?? [[0, length]]
  const voicedTotal = stretches.reduce((n, [s, e]) => n + e - s, 0)
  const weights = words.map(weightOf)
  // The last word's pause is no pause: the note ends there.
  const total = weights.reduce((n, x, i) => n + x.say + (i < weights.length - 1 ? x.pause : 0), 0)
  let at = 0
  return words.map((w, i) => {
    const s = placeOn(stretches, voicedTotal, at / total)
    at += weights[i].say
    const e = placeOn(stretches, voicedTotal, at / total)
    if (i < weights.length - 1) at += weights[i].pause
    return { w, s: Math.round(s * 1000) / 1000, e: Math.round(e * 1000) / 1000 }
  })
}
