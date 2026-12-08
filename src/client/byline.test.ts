import { describe, expect, it } from 'vitest'
import { bylineLabel } from './byline.js'

const NAMES = { ana: 'Ana', ben: 'Ben' }

describe('bylineLabel', () => {
  it('a Pluma post the member made reads "Your Pluma"', () => {
    expect(bylineLabel({ by: 'ana', origin: 'pluma' }, 'ana', NAMES)).toBe('Your Pluma')
  })

  it('a Pluma post by someone else reads "<Name>\'s Pluma"', () => {
    expect(bylineLabel({ by: 'ben', origin: 'pluma' }, 'ana', NAMES)).toBe("Ben's Pluma")
  })

  it('a person\'s own post reads "You"', () => {
    expect(bylineLabel({ by: 'ana' }, 'ana', NAMES)).toBe('You')
  })

  it('someone else\'s post reads their name', () => {
    expect(bylineLabel({ by: 'ben' }, 'ana', NAMES)).toBe('Ben')
  })

  it('a member with no name falls back to their key', () => {
    expect(bylineLabel({ by: 'cy', origin: 'pluma' }, 'ana', NAMES)).toBe("cy's Pluma")
    expect(bylineLabel({ by: 'cy' }, 'ana', NAMES)).toBe('cy')
  })
})
