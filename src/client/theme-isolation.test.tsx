// @vitest-environment node
// A Next.js server is one process serving every request. Found on an inspo board: once
// any page rendered CowitnessProvider with an app's look, every later request drew Cowitness parts
// in that look, even on a page with no provider, while a fresh browser drew the defaults. That was a
// hydration mismatch, and on a server holding several apps, one app's look in another. These tests
// render on the "server" (node, no window) in one module instance, as that process does.
import { describe, expect, it, vi } from 'vitest'
import { createElement as h } from 'react'
import { renderToString } from 'react-dom/server'
import { CowitnessProvider } from './provider.js'
import { DiscussionInput, DiscussionSend } from './discussion-controls.js'
import { DEFAULT_THEME } from './theme.js'
import { clientConfig } from './config.js'

const APP_INK = '#123456'
const APP_SERIF = 'AppSerif, serif'
const config = clientConfig()
const noop = () => {}

const parts = () => [
  h(DiscussionInput, { key: 'i', value: '', onChange: noop }),
  h(DiscussionSend, { key: 's', busy: false, canSend: true, onSend: noop }),
]
const themedPage = () => renderToString(h(CowitnessProvider, { config, theme: { ink: APP_INK, serif: APP_SERIF } }, parts()))
const barePage = () => renderToString(h('div', null, parts()))

describe('the look does not outlive the request that set it', () => {
  it('a page with the provider draws the app\'s look', () => {
    const html = themedPage()
    expect(html).toContain(`background-color:${APP_INK}`)
    expect(html).toContain('AppSerif')
  })

  it('a later page without the provider, in the same server process, draws the defaults', () => {
    themedPage()
    const html = barePage()
    expect(html).not.toContain(APP_INK)
    expect(html).not.toContain('AppSerif')
    expect(html).toContain(`background-color:${DEFAULT_THEME.ink}`)
  })

  it('two apps\' looks rendered one after the other never mix', () => {
    const a = renderToString(h(CowitnessProvider, { config, theme: { ink: '#aa0000' } }, parts()))
    const b = renderToString(h(CowitnessProvider, { config, theme: { accent: '#00bb00' } }, parts()))
    expect(a).toContain('background-color:#aa0000')
    expect(b).not.toContain('#aa0000')
    expect(b).toContain(`background-color:${DEFAULT_THEME.ink}`)
  })
})

describe('setTheme (deprecated) on a server', () => {
  it('is ignored, with a warning, so it cannot carry one request\'s look into the next', async () => {
    const { setTheme } = await import('./theme.js')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    setTheme({ ink: '#654321' })
    expect(barePage()).not.toContain('#654321')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ignored on the server'))
    warn.mockRestore()
  })
})
