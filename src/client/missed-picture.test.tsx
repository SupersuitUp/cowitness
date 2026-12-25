import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { askAgainIfMissed } from './missed-picture.js'

// A picture in the server's own HTML starts to load before the page wakes. When it fails in that gap, nobody hears the
// error, and the person sees the browser's broken frame instead of "This picture did not load".
const picture = (complete: boolean, width: number) => {
  vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(complete)
  vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(width)
  return vi.spyOn(HTMLImageElement.prototype, 'src', 'set')
}
afterEach(() => vi.restoreAllMocks())

describe('a picture that failed before the page woke', () => {
  it('is asked for once more, so its error is heard', () => {
    const asked = picture(true, 0)
    askAgainIfMissed(document.createElement('img'))
    expect(asked).not.toHaveBeenCalled()
    const img = document.createElement('img'); img.setAttribute('src', 'https://img/d')
    askAgainIfMissed(img)
    expect(asked).toHaveBeenCalledTimes(1)
    expect(asked).toHaveBeenCalledWith('https://img/d')
  })

  it('leaves alone a picture that loaded, one still on its way, and no picture', () => {
    const img = document.createElement('img'); img.setAttribute('src', 'https://img/d')
    let asked = picture(true, 1200); askAgainIfMissed(img); expect(asked).not.toHaveBeenCalled()
    vi.restoreAllMocks(); asked = picture(false, 0); askAgainIfMissed(img); expect(asked).not.toHaveBeenCalled()
    askAgainIfMissed(null)
  })
})

it('both places that say a picture did not load use it', () => {
  for (const f of ['snap-detail', 'snaps-archive']) expect(readFileSync(`src/client/${f}.tsx`, 'utf8')).toMatch(/<img ref=\{askAgainIfMissed\}[^>]*onError/)
})
