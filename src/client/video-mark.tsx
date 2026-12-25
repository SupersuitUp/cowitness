import { formatDuration } from './format-duration.js'

// The ground under white marks when there is no picture to carry them: a video with no poster frame, a picture that did
// not load. One colour, dark by day and by night, because the marks on it (the play sign, the length, the name of who
// shared it) are white, as they are on a photo. It was the look's ink at 90%, which is light in an app at night. An app
// may set `--media-ground`; white must read on it.
export const MEDIA_GROUND = 'var(--media-ground, #26211e)'

/** The dark stand-in for a video with no poster. Fills its (relative) parent. */
export function NoPoster() {
  return <div data-testid="video-no-poster" className="absolute inset-0" style={{ backgroundColor: MEDIA_GROUND }} />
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
          className="absolute left-1.5 top-1.5 flex h-6 items-center rounded-full px-2 text-[13px] font-medium tabular-nums text-white"
          style={{ backgroundColor: 'rgba(0, 0, 0, 0.55)' }}
        >
          {formatDuration(durationSec)}
        </span>
      )}
    </span>
  )
}
