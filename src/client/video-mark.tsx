import { formatDuration } from './format-duration.js'
import { DEFAULT_THEME, useCowitnessTheme } from './theme.js'

// INK at 90%: the tile a video shows when there is no poster frame to draw. A hex ink keeps the
// hex-alpha form it always had (the options-off golden holds it to 0.1.3); any other ink, such as a
// CSS variable for a theme that follows the phone's light and dark, goes through color-mix, because
// hex digits appended to "var(--ink)" are not a colour and the tile drew no background at all.
// The ink is passed in: it is the look in force where the tile renders (useCowitnessTheme().ink).
export const noPosterBg = (ink: string = DEFAULT_THEME.ink) => (/^#[0-9a-fA-F]{6}$/.test(ink) ? `${ink}e6` : `color-mix(in srgb, ${ink} 90%, transparent)`)

/** The dark stand-in for a video with no poster. Fills its (relative) parent. */
export function NoPoster() {
  const { ink } = useCowitnessTheme()
  return <div data-testid="video-no-poster" className="absolute inset-0" style={{ backgroundColor: noPosterBg(ink) }} />
}

// What marks a tile as a video: a play glyph in the middle and the length in the
// top-left corner. Decorative; the tile's own label says it is a video.
export function VideoMark({ durationSec, small = false }: { durationSec?: number; small?: boolean }) {
  const disc = small ? 'h-7 w-7' : 'h-9 w-9'
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-0">
      <span className="absolute inset-0 flex items-center justify-center">
        <span
          data-testid="play-glyph"
          className={`flex ${disc} items-center justify-center rounded-full`}
          style={{ backgroundColor: 'rgba(0, 0, 0, 0.38)' }}
        >
          <svg viewBox="0 0 24 24" width={small ? 12 : 16} height={small ? 12 : 16}>
            <path d="M8 5.5v13l10.5-6.5z" fill="#fff" />
          </svg>
        </span>
      </span>
      {durationSec !== undefined && durationSec > 0 && (
        <span
          className="absolute left-1.5 top-1.5 flex h-6 items-center rounded-full px-2 text-[12px] font-medium tabular-nums text-white"
          style={{ backgroundColor: 'rgba(0, 0, 0, 0.55)' }}
        >
          {formatDuration(durationSec)}
        </span>
      )}
    </span>
  )
}
