import { describe, expect, it } from 'vitest'
import { snapAlt, ALT_MAX } from './snap-alt.js'

const NAMES = { ana: 'Ana', ben: 'Gary' }

describe('snapAlt', () => {
  it('a person\'s own snap keeps "Snap from <Name>"', () => {
    expect(snapAlt({ by: 'ben', caption: 'the view from work' }, NAMES)).toBe('Snap from Gary')
  })

  it('a Pluma post reads its caption', () => {
    expect(snapAlt({ by: 'ben', caption: 'Shipped the new gate', origin: 'pluma' }, NAMES)).toBe('Shipped the new gate')
  })

  it('a Pluma post with no caption names the Pluma, not the person', () => {
    expect(snapAlt({ by: 'ben', caption: '', origin: 'pluma' }, NAMES)).toBe("Picture from Gary's Pluma")
    expect(snapAlt({ by: 'ben', caption: '   \n ', origin: 'pluma' }, NAMES)).toBe("Picture from Gary's Pluma")
  })

  it('a long Pluma caption is cut at a word, with an ellipsis, inside the limit', () => {
    const caption = 'word '.repeat(60) + '\nsecond line'
    const alt = snapAlt({ by: 'ben', caption, origin: 'pluma' }, NAMES)
    expect(alt.length).toBeLessThanOrEqual(ALT_MAX)
    expect(alt.endsWith('word…')).toBe(true)
    expect(alt).not.toContain('\n')
  })

  it('a Pluma caption collapses its line breaks to spaces', () => {
    expect(snapAlt({ by: 'ben', caption: 'one\n\ntwo', origin: 'pluma' }, NAMES)).toBe('one two')
  })
})
