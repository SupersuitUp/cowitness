import { litWordIndex } from '@supersuit/artifacts/karaoke'
import { estimateWordTimes } from './karaoke.js'

// Karaoke text on every voice note. The transcriber gives no times, so they are estimated.
describe('each word of a voice note, with when it is said', () => {
  it('keeps the transcript’s words in order and spans the note, each word after the last', () => {
    const words = estimateWordTimes('I went to the store, then home.', 6)
    expect(words.map((x) => x.w)).toEqual(['I', 'went', 'to', 'the', 'store,', 'then', 'home.'])
    expect(words[0].s).toBe(0)
    expect(words.at(-1)!.e).toBe(6)
    for (let i = 1; i < words.length; i++) {
      expect(words[i].s).toBeGreaterThanOrEqual(words[i - 1].e)
      expect(words[i].e).toBeGreaterThan(words[i].s)
    }
  })

  it('gives a long word more time than a short one, and leaves a pause after a comma', () => {
    const [a, b, c] = estimateWordTimes('a wonderful, day', 3)
    expect(b.e - b.s).toBeGreaterThan(a.e - a.s)
    expect(c.s).toBeGreaterThan(b.e)
  })

  it('lays the words over the stretches that carry sound, so a quiet start does not pull them early', () => {
    const peaks = [0, 0, 0, 0, 1, 1, 1, 1] // silent first half
    const words = estimateWordTimes('hello there friend', 8, peaks)
    expect(words[0].s).toBe(4)
    expect(words.at(-1)!.e).toBe(8)
    // Too little sound to trust: the whole note.
    expect(estimateWordTimes('hello there', 8, [0, 0, 0, 0, 0, 0, 0, 1])[0].s).toBe(0)
  })

  it('lights the word being said by the artifacts karaoke rules', () => {
    const words = estimateWordTimes('one two three', 3)
    expect(litWordIndex(words, 1.5, true)).toBe(1)
    expect(litWordIndex(words, 1.5, false)).toBe(-1)
  })

  it('draws nothing for no words, and still times words with no known length', () => {
    expect(estimateWordTimes('   ', 4)).toEqual([])
    expect(estimateWordTimes('two words', 0).at(-1)!.e).toBeGreaterThan(0)
  })
})
