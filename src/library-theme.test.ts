// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { appThemeVars } from '@supersuit/components/theme'
import { LIBRARY_THEME } from './library-theme.js'
import * as root from './index.js'

// LIBRARY_THEME is how Co-witness follows an app between day and night with nothing drawn again: every token is a
// variable the library's theme sets, so the browser swaps the colour. One fixed colour here would stay put at night.
describe('LIBRARY_THEME', () => {
  const VAR = /^var\((--[a-z0-9-]+)(?:, ([^()]+))?\)$/
  const set = new Set(Object.keys(appThemeVars({ bg: '#F7F1E8', ink: '#2A231B', muted: '#6B5F52', accent: '#B4532A', hairline: '#E4D9C8' }, { display: 'Georgia, serif' })))

  it('holds only variables: no token is a fixed colour', () => {
    for (const [token, value] of Object.entries(LIBRARY_THEME)) expect(value, token).toMatch(VAR)
  })

  it('names only variables the library\'s theme really sets', () => {
    const named = Object.values(LIBRARY_THEME).map((v) => VAR.exec(v)![1])
    expect(named.filter((n) => !set.has(n))).toEqual([])
  })

  // The display face is set only by an app that names one, so it alone falls back.
  it('only the type has a fallback, which is a font and never a colour', () => {
    const fallbacks = Object.entries(LIBRARY_THEME).filter(([, v]) => VAR.exec(v)![2]).map(([k]) => k)
    expect(fallbacks).toEqual(['serif'])
    expect(LIBRARY_THEME.serif).not.toMatch(/#|rgb|hsl/)
  })

  it('names a field, since a page that is a variable cannot be read to work one out', () => {
    expect(LIBRARY_THEME.field).toBe('var(--field)')
  })

  it('comes from the plain root entry, so a server layout can pass it to the provider', () => {
    expect(root.LIBRARY_THEME).toBe(LIBRARY_THEME)
  })

  it('its module reaches no React and no client code, so the root entry stays safe to import anywhere', () => {
    const text = readFileSync(join(__dirname, 'library-theme.ts'), 'utf8')
    const imports = text.split('\n').filter((l) => /^import /.test(l))
    expect(imports.every((l) => /^import type /.test(l))).toBe(true)
  })
})
