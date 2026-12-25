// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as client from './index.js'
import { LIBRARY_THEME } from '../library-theme.js'

// The look every screen keeps (0.10.0), read from the sources so a new screen cannot bring the old one back:
// plain labels in sentence case, nothing a person must read under 13 px, one page edge.
const screens = readdirSync(__dirname).filter((n) => n.endsWith('.tsx') && !n.includes('.test.'))
  .map((n) => ({ name: n, lines: readFileSync(join(__dirname, n), 'utf8').split('\n') }))
const found = (re: RegExp, only: (name: string) => boolean = () => true) => screens.filter((s) => only(s.name))
  .flatMap((s) => s.lines.flatMap((l, i) => (re.test(l) ? [`${s.name}:${i + 1}`] : [])))

// The camera and the witness walk are full-screen and dark in both looks; they keep their own edges.
const DARK = ['snap-camera.tsx', 'witness-session.tsx']

describe('the look of the client screens', () => {
  it('finds the screens', () => {
    expect(screens.length).toBeGreaterThan(20)
  })
  it('no text-xs: nothing a person must read is under 13 px', () => {
    expect(found(/\btext-xs\b/)).toEqual([])
    expect(found(/\btext-\[(?:[0-9]|1[0-2])px\]/)).toEqual([])
  })
  it('no capitals for style: labels are sentences', () => {
    expect(found(/\buppercase\b|text-transform|\btracking-wide/)).toEqual([])
  })
  it('one page edge: no screen sets its own 16 px margin where the gutter belongs', () => {
    expect(found(/className="(?:[^"]* )?(?:mx-4|px-4)(?: [^"]*)?"[^>]*>\s*$|<(?:div|section|figure|p) className="(?:mx-4|px-4)[ "]/, (n) => !DARK.includes(n))).toEqual([])
  })
  it('the client entry hands out the library look too', () => {
    expect(client.LIBRARY_THEME).toBe(LIBRARY_THEME)
  })
})
