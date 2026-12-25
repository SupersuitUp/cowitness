import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'

// What the package does with every option off: recorded ONCE with GOLDEN_RECORD=1, and only ever
// compared against afterwards. Re-recording from changed code would make the proof prove nothing,
// so a file that exists is never overwritten.
//
// Two files, two promises:
//   - server.json was recorded from 0.1.3's own code and has never been recorded again. An app with
//     every option off stores and answers exactly what 0.1.3 did. That promise stands.
//   - screens.json held the same promise for the screens until 0.10.0, which gave every screen a new
//     look on purpose (faces, prints, one row of ways to share, the library's roles by day and by
//     night). The promise that a screen is drawn as 0.1.3 drew it is retired. screens.json was
//     recorded once more, from 0.10.0, and now holds the options-off screens to that version: an
//     option that is off still changes nothing on a screen.
export const RECORDING = process.env['GOLDEN_RECORD'] === '1'
const DIR = join(__dirname, 'files')

// Key order is not observable (Firestore and JSON clients ignore it); array order is, and is kept.
export function canon(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(canon)
  if (x && typeof x === 'object') {
    const o = x as Record<string, unknown>
    return Object.fromEntries(Object.keys(o).sort().map((k) => [k, canon(o[k])]))
  }
  return x
}

export function golden(name: string, value: unknown): void {
  const file = join(DIR, `${name}.json`)
  const text = `${JSON.stringify(canon(value), null, 2)}\n`
  if (RECORDING) {
    if (existsSync(file)) throw new Error(`${name}.json is already recorded. An options-off golden is recorded once and never again (see the note at the top of this file).`)
    mkdirSync(DIR, { recursive: true })
    writeFileSync(file, text)
    return
  }
  if (!existsSync(file)) throw new Error(`${name}.json is missing: record it with GOLDEN_RECORD=1, from the version the note at the top of this file names`)
  expect(text).toBe(readFileSync(file, 'utf8'))
}
