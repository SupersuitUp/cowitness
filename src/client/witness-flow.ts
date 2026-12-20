// The witness session's steps, as data. It only ever moves forward: nothing is skippable,
// but Next with nothing said still counts, because a snap seen in silence was still seen.
export interface Session { index: number; total: number }

export const begin = (total: number): Session => ({ index: 0, total })
export const isDone = (s: Session) => s.index >= s.total
export const advance = (s: Session): Session => ({ ...s, index: Math.min(s.index + 1, s.total) })
export const progressLabel = (s: Session) => `${Math.min(s.index + 1, s.total)} of ${s.total}`

// A snap's own pictures and clips, walked inside its one step: which is on screen, and which have been.
export interface Look { id: string; at: number; shown: number[] }
export const lookAt = (look: Look, i: number): Look => ({ ...look, at: i, shown: look.shown.includes(i) ? look.shown : [...look.shown, i] })
/** The next one to show: the first after this one not shown yet, else the first not shown at all; null once all were. */
export const nextUnshown = (look: Look, total: number): number | null => {
  const left = Array.from({ length: total }, (_, i) => i).filter((i) => !look.shown.includes(i))
  return left.find((i) => i > look.at) ?? left[0] ?? null
}

export function witnessPatch(typed: string): { kind: 'witness'; text?: string } {
  const text = typed.trim()
  return text ? { kind: 'witness', text } : { kind: 'witness' }
}

// Opening someone else's snap on its own page is seeing it too, so it is witnessed the same way a
// silent Next is, and the person who shared it is told. Never for one's own snap, a hidden one, or
// one this person has already seen. Where each witness has their own seen (`witnessedBy` is
// present), only theirs counts; the server still refuses anyone who does not witness.
export function witnessesOnOpen(
  s: { by: string; hiddenAt: string | null; witnessedAt: string | null; witnessedBy?: Partial<Record<string, string>> },
  me: string,
): boolean {
  if (s.by === me || s.hiddenAt !== null) return false
  return s.witnessedBy ? s.witnessedBy[me] === undefined : s.witnessedAt === null
}

export const SWIPE_UP_PX = 60
export const isSwipeUp = (startY: number, endY: number) => startY - endY >= SWIPE_UP_PX
/** Beside a strip that swipes sideways, a drag counts as up only when it went more up than across. */
export const isMoreUpThanAcross = (dx: number, dy: number) => Math.abs(dy) > Math.abs(dx)

// Whether a snap's recording is sent. Typed words are the reaction: once the person has typed something,
// what was said before is let go of on the phone and never uploaded, so a typed
// comment and a recording never both go. Nothing typed: it goes if it held speech.
export const sendsRecording = (worthKeeping: boolean, typed: string) => worthKeeping && typed.trim() === ''
