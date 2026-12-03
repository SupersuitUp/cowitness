// The server is one long-lived module instance; a browser opening the page is a fresh one. A page
// that draws Cowitness parts without a provider must hydrate cleanly even after the server rendered
// another page with a provider. The fresh browser is a reset module graph (vi.resetModules).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, createElement as h } from 'react'
import { renderToString } from 'react-dom/server'
import { hydrateRoot } from 'react-dom/client'

type Controls = typeof import('./discussion-controls.js')
type Provider = typeof import('./provider.js')
type Config = typeof import('./config.js')

const noop = () => {}
const page = (c: Controls) => h('div', null,
  h(c.DiscussionInput, { value: '', onChange: noop }),
  h(c.DiscussionSend, { busy: false, canSend: true, onSend: noop }))

describe('a page without the provider hydrates after another request used one', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('the server markup matches what a fresh browser draws', async () => {
    // The server: one module instance, an earlier request rendered the provider with an app's look.
    const server = { controls: await import('./discussion-controls.js') as Controls, provider: await import('./provider.js') as Provider, config: await import('./config.js') as Config }
    renderToString(h(server.provider.CowitnessProvider, { config: server.config.clientConfig(), theme: { ink: '#123456', serif: 'AppSerif, serif' } }, page(server.controls)))
    const markup = renderToString(page(server.controls))

    // The browser: a fresh module graph that never saw that request.
    vi.resetModules()
    const browser = await import('./discussion-controls.js') as Controls
    const container = document.createElement('div')
    container.innerHTML = markup
    document.body.appendChild(container)
    const errors: string[] = []
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { errors.push(args.map(String).join(' ')) })
    const recoverable: unknown[] = []
    await act(async () => { hydrateRoot(container, page(browser), { onRecoverableError: (e) => recoverable.push(e) }) })

    expect(recoverable).toEqual([])
    expect(errors.filter((e) => /hydrat|did not match/i.test(e))).toEqual([])
    container.remove()
  })
})
