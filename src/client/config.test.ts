import { afterEach, describe, expect, it } from 'vitest'
import { clientConfig, configure, type CowitnessClientConfig } from './config.js'
import { otherIn } from './people.js'

describe('the client configuration', () => {
  const kept = clientConfig()
  afterEach(() => { configure(kept) })

  it('is what the app last configured', () => {
    const c: CowitnessClientConfig = { ...kept, apiBase: '/api/snaps', pageBase: '/moments' }
    configure(c)
    expect(clientConfig()).toBe(c)
  })

  it('names the other person from the names the screen was given', () => {
    expect(otherIn({ ana: 'Ana', ben: 'Ben' }, 'ana')).toBe('ben')
    expect(otherIn({ ana: 'Ana', ben: 'Ben' }, 'ben')).toBe('ana')
  })
})
