import { noPosterBg } from './video-mark'
import { DEFAULT_THEME } from './theme'

// The no-poster tile is ink at 90%. It must hold for an app whose ink is a CSS
// variable (a theme that follows the phone's light and dark), where appending hex alpha digits to
// "var(--ink)" made an invalid colour and the tile drew no background at all.
it('is the ink at 90% for a hex ink, in the hex-alpha form 0.1.3 drew', () => {
  expect(noPosterBg('#1a1a1a')).toBe('#1a1a1ae6')
})

it('is the default ink at 90% when no ink is given', () => {
  expect(noPosterBg()).toBe(`${DEFAULT_THEME.ink}e6`)
})

it('is still a valid colour when the ink is a CSS variable', () => {
  expect(noPosterBg('var(--ink)')).toBe('color-mix(in srgb, var(--ink) 90%, transparent)')
  expect(noPosterBg('var(--ink)')).not.toMatch(/\)e6$/)
})

it('the no-poster tile is drawn in the ink of the look it renders under', async () => {
  const { render, screen } = await import('@testing-library/react')
  const { NoPoster } = await import('./video-mark')
  const { CowitnessProvider } = await import('./provider')
  const { clientConfig } = await import('./config')
  render(<CowitnessProvider config={clientConfig()} theme={{ ink: '#102030' }}><NoPoster /></CowitnessProvider>)
  expect(screen.getByTestId('video-no-poster').style.backgroundColor).toBe('rgba(16, 32, 48, 0.9)')
})
