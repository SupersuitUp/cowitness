import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import { CowitnessProvider } from './provider.js'
import { clientConfig } from './config.js'
import { BUBBLE_BARS, VoiceBubble } from './voice-bubble.js'
import { estimateWordTimes } from '../karaoke.js'
import { useVoiceFieldLook } from './voice-reply.js'
import type { ThemeTokens } from './theme.js'

// SupersuitUp/cowitness#13: the posted bubble's waveform draws the voice field's take (components 0.7.21): the row fills
// the bubble, as many 3 px bars 3 px apart as fit it, and no bar under 6 px, so the two read as one app's.

/** Lay the wave row out at `width` px, the way a browser would, for the bubble's first measurement. */
function rowAt(width: number) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const w = this.hasAttribute('data-wave') ? width : 0
    return { width: w, height: 28, top: 0, left: 0, right: w, bottom: 28, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
  })
}
const bars = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('[data-wave] i')]

describe('the posted bubble\'s waveform', () => {
  afterEach(() => vi.restoreAllMocks())

  it('fills its row: the row grows to the bubble, and draws as many 3 px bars, 3 px apart, as fit it', () => {
    rowAt(297) // (297 + 3) / 6 = 50 bars
    const { container } = render(<VoiceBubble src="/a.m4a" label="voice reply" durationSec={10} peaks={Array.from({ length: 32 }, (_, i) => (i % 2 ? 1 : 0.5))} />)
    const row = container.querySelector<HTMLElement>('[data-wave]')!
    expect(row.style.flex).toBe('1 1 0px')
    expect(bars(container)).toHaveLength(50)
    expect(bars(container).every((b) => b.style.width === '3px')).toBe(true)
  })

  it('draws 32 bars until the row is measured', () => {
    rowAt(0)
    const { container } = render(<VoiceBubble src="/a.m4a" label="voice reply" />)
    expect(bars(container)).toHaveLength(BUBBLE_BARS)
  })

  it('never draws a bar under 6 px, so a quiet stretch or a silent take is a row of short bars, never dots', () => {
    rowAt(189)
    const { container } = render(<VoiceBubble src="/a.m4a" label="voice reply" peaks={Array.from({ length: 32 }, () => 0)} />)
    const heights = bars(container).map((b) => parseFloat(b.style.height))
    expect(heights).toHaveLength(32)
    expect(Math.min(...heights)).toBe(6)
  })
})

function Look({ out }: { out: (l: Record<string, string>) => void }) {
  out(useVoiceFieldLook() as Record<string, string>)
  return null
}
const lookFor = (theme: Partial<ThemeTokens>) => {
  let got: Record<string, string> = {}
  render(<CowitnessProvider config={clientConfig()} theme={theme}><Look out={(l) => { got = l }} /></CowitnessProvider>)
  return got
}

// family-template#30, us-template#25, cofounders-template#29: the box lifts off the page (white on cream in the approved
// mockups), never the page's own colour with only its hairline to read by.
describe('the voice field\'s box on the app\'s page', () => {
  it('on a light page the box is white, not the page colour', () => {
    const look = lookFor({ bg: '#F6F1E7' })
    expect(look['--vf-field']).toBe('#ffffff')
    expect(look['--vf-field']).not.toBe('#F6F1E7')
  })

  it('on a dark page the box is lifted a little toward the ink, never white', () => {
    const look = lookFor({ bg: '#17171A', ink: '#F4F1EC' })
    expect(look['--vf-field']).toBe('color-mix(in srgb, #F4F1EC 6%, #17171A)')
  })

  it('an app that names its own field colour gets it', () => {
    expect(lookFor({ bg: '#F6F1E7', field: '#FFFDF8' })['--vf-field']).toBe('#FFFDF8')
    expect(lookFor({ bg: 'var(--paper)', field: 'var(--field)' })['--vf-field']).toBe('var(--field)')
  })

  it('a page given as a CSS variable cannot be read, so it is never guessed white: the app names its field', () => {
    expect(lookFor({ bg: 'var(--paper)' })['--vf-field']).toBe('var(--paper)')
  })
})

// cowitness#13, round 3: the failed bubble's padding was bottom-heavy, because Try again's 44 px target made its line
// 44 px tall. The target stays 44 px; it reaches into the space around the line instead of growing it.
describe('a failed voice reply', () => {
  it('keeps Try again a 44 px target without making its line taller than the words', async () => {
    const { VoiceReplyBubble } = await import('./voice-reply.js')
    const { getByRole } = render(<VoiceReplyBubble text="" name="Ada" mine src="/a.m4a" onRetry={() => {}}
      recording={{ path: 'p/a.m4a', contentType: 'audio/mp4', durationSec: 4, status: 'failed', reason: 'nothing was heard in that recording' }} />)
    const retry = getByRole('button', { name: 'Try again' })
    expect(retry.style.minHeight).toBe('44px')
    expect(retry.style.marginTop).toBe('-12px')
    expect(retry.style.marginBottom).toBe('-12px')
    expect(retry.style.verticalAlign).toBe('middle')
  })
})

// The owner asked for karaoke text on every voice note, any word a place to play from.
describe('a posted voice note\'s words as karaoke text', () => {
  afterEach(() => vi.restoreAllMocks())

  it('draws every word of the transcript as its own place to tap, and the screen reader reads the words once, whole', () => {
    const { container, getByText } = render(<VoiceBubble src="/a.m4a" label="voice reply" durationSec={3} transcript="one two three" />)
    const words = [...container.querySelectorAll<HTMLElement>('[data-karaoke] [data-word]')]
    expect(words.map((w) => w.textContent)).toEqual(['one', 'two', 'three'])
    expect(getByText('one two three')).toBeInTheDocument()
    // Nothing lights before the note is played.
    expect(container.querySelector('[data-lit]')).toBeNull()
    // The word states live once in the page's head, never as text among the words.
    expect(container.querySelector('[data-karaoke] style')).toBeNull()
    expect(container.querySelector('[data-karaoke]')!.textContent).not.toMatch(/vn-word|\{/)
    expect(document.getElementById('cowitness-karaoke')?.textContent).toMatch(/\[data-karaoke\] \.vn-word\.vn-word-lit/)
  })

  it('a tap on a word plays the note from where that word is said, and lights it', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    const { container, findByText } = render(<VoiceBubble src="/a.m4a" label="voice reply" durationSec={3} transcript="one two three" />)
    const audio = container.querySelector('audio')!
    const two = container.querySelectorAll<HTMLElement>('[data-word]')[1]
    two.click()
    expect(play).toHaveBeenCalled()
    expect(audio.currentTime).toBe(estimateWordTimes('one two three', 3)[1].s)
    expect(audio.currentTime).toBeGreaterThan(0)
    await findByText('two', { selector: '[data-lit]' })
  })
})
