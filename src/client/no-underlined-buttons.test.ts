import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

// A button looks like one (0.10.0): underlined words are a link to somewhere, never something that acts. A sweep over the
// sources, because each of these buttons shows in one rare state (a failed transcript, a snoozed reminder).
it('no button in a screen is an underlined line of text', () => {
  const dir = __dirname
  const found = readdirSync(dir).filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx')).flatMap((f) =>
    [...readFileSync(join(dir, f), 'utf8').matchAll(/<button\b[^>]*className="[^"]*underline[^"]*"/g)].map(() => f))
  expect(found).toEqual([])
})
