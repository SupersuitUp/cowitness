import { expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MEDIA_GROUND, NoPoster, VideoMark } from './video-mark'
import { CowitnessProvider } from './provider'
import { clientConfig } from './config'
import { LIBRARY_THEME } from '../library-theme'

// What sits behind white marks when there is no picture: a video with no poster frame, a picture that did not load.
// Until 0.10.0 it was the look's ink at 90% (`noPosterBg`, pinned here in its hex-alpha and color-mix forms). That is
// dark only while the ink is dark: an app that follows the phone into night has a light ink, and the white play mark,
// length and name then sat on a light tile. A photo is the same by day and by night, and so is its stand-in: one
// colour, dark in both looks, which an app may set with --media-ground.
const FALLBACK = /^var\(--media-ground, (#[0-9a-f]{6})\)$/

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }
/** White at `alpha` over a ground, as one opaque colour. */
const whiteOver = (ground: string, alpha: number) => `#${[1, 3, 5].map((i) => Math.round(255 * alpha + parseInt(ground.slice(i, i + 2), 16) * (1 - alpha)).toString(16).padStart(2, '0')).join('')}`

it('is one variable with a dark fallback, never worked out from the look', () => {
  expect(MEDIA_GROUND).toMatch(FALLBACK)
  expect(MEDIA_GROUND).toBe('var(--media-ground, #26211e)')
})

it('white marks read on it at 4.5 to 1 or more, at full strength and at the faintest a mark is drawn', () => {
  const ground = FALLBACK.exec(MEDIA_GROUND)![1]
  expect(contrast('#ffffff', ground)).toBeGreaterThanOrEqual(4.5)
  // The quietest white mark on it is the stand-in's picture sign, at 70%.
  expect(contrast(whiteOver(ground, 0.7), ground)).toBeGreaterThanOrEqual(4.5)
})

it('the stand-in is that ground under every look: a hex ink, the library\'s variables, a light ink at night', () => {
  for (const theme of [{ ink: '#102030' }, LIBRARY_THEME, { ink: '#f4efe6', bg: '#14110f' }]) {
    const { unmount } = render(<CowitnessProvider config={clientConfig()} theme={theme}><NoPoster /></CowitnessProvider>)
    expect(screen.getByTestId('video-no-poster').getAttribute('style')).toContain(MEDIA_GROUND)
    unmount()
  }
})

it('the play mark and the length on it are white', () => {
  const { container } = render(<VideoMark durationSec={12} />)
  expect(container.querySelector('path')).toHaveAttribute('fill', '#fff')
  expect(screen.getByText('0:12').className).toContain('text-white')
})
