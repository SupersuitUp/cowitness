import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

import { PlumaSettings } from './pluma-settings.js'

// The member's own switches for their Pluma's posts, and the Macs paired to them. The doors are in
// src/server/pluma-switches.test.ts and src/server/pluma-keys.test.ts.
const WORDS = { label: 'Your Pluma posts your wins here', line: 'Each post asks you first, on your phone.', yes: 'Yes, my Pluma posts here' }
const initial = (o: Record<string, unknown> = {}) => ({
  allowed: true, posting: { on: false, at: null }, kinds: { shipped: true, freed: false }, words: WORDS,
  kindsList: ['shipped', 'freed'], macs: [] as { id: string; mac: string; createdAt: string }[], ...o,
})
const PROPS = { api: '/api/pluma', pairApi: '/api/pluma/pair', macsApi: '/api/pluma/macs' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
let fetchMock: ReturnType<typeof vi.fn>
const sent = (method: string) => fetchMock.mock.calls.filter(([, i]) => (i as RequestInit | undefined)?.method === method)

beforeEach(() => { fetchMock = vi.fn(async () => json({})); vi.stubGlobal('fetch', fetchMock) })
afterEach(() => { vi.unstubAllGlobals() })

describe('PlumaSettings', () => {
  it('draws nothing for a member who is not allowed', () => {
    const { container } = render(<PlumaSettings {...PROPS} initial={initial({ allowed: false })} />)
    expect(container.innerHTML).toBe('')
  })

  it('off: one tap opens the sheet, and only the yes sends the consent', async () => {
    fetchMock.mockImplementation(async () => json(initial({ posting: { on: true, at: 'now' } })))
    render(<PlumaSettings {...PROPS} initial={initial()} kindLabels={{ shipped: 'Shipped' }} />)
    expect(screen.getByText('Off. Nothing is posted as your Pluma.')).toBeInTheDocument()
    expect(screen.getByText('Shipped')).toBeInTheDocument()
    expect(screen.getByText('freed')).toBeInTheDocument()
    expect(screen.getByText('No Mac is connected.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('switch', { name: 'Pluma posts' }))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.queryByText('Check this matches the code on your Mac')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: WORDS.yes }))
    await waitFor(() => expect(sent('POST')).toHaveLength(1))
    expect(sent('POST')[0][0]).toBe('/api/pluma')
    expect(JSON.parse((sent('POST')[0][1] as RequestInit).body as string)).toEqual({ posting: true, consent: WORDS.label })
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Pluma posts' })).toHaveAttribute('aria-checked', 'true'))
  })

  it('on: turning it off is one tap, saved at once', async () => {
    fetchMock.mockImplementation(async () => json(initial()))
    render(<PlumaSettings {...PROPS} initial={initial({ posting: { on: true, at: 'x' } })} />)
    fireEvent.click(screen.getByRole('switch', { name: 'Pluma posts' }))
    await waitFor(() => expect(sent('POST')).toHaveLength(1))
    expect(JSON.parse((sent('POST')[0][1] as RequestInit).body as string)).toEqual({ posting: false })
  })

  it('a failed save puts the switch back and says so', async () => {
    fetchMock.mockImplementation(async () => json({}, 500))
    render(<PlumaSettings {...PROPS} initial={initial({ posting: { on: true, at: 'x' } })} />)
    fireEvent.click(screen.getByRole('switch', { name: 'Pluma posts' }))
    expect(await screen.findByText('That did not save. Try again.')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Pluma posts' })).toHaveAttribute('aria-checked', 'true')
  })

  it('a kind is one tap and saved at once', async () => {
    fetchMock.mockImplementation(async () => json(initial({ kinds: { shipped: false, freed: false } })))
    render(<PlumaSettings {...PROPS} initial={initial({ posting: { on: true, at: 'x' } })} />)
    fireEvent.click(screen.getByRole('switch', { name: 'shipped' }))
    await waitFor(() => expect(sent('POST')).toHaveLength(1))
    expect(JSON.parse((sent('POST')[0][1] as RequestInit).body as string)).toEqual({ kind: 'shipped', on: false })
  })

  it('with a pairing code the sheet opens on load with the code and the Mac, and the yes sends the pair', async () => {
    const mac = { id: 'k1', mac: 'Studio MacBook', createdAt: '2026-12-03T10:00:00.000Z' }
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? json({ ...initial({ posting: { on: true, at: 'now' }, macs: [mac] }), paired: { mac: 'Studio MacBook' } }) : json({ mac: 'Studio MacBook' }))
    render(<PlumaSettings {...PROPS} initial={initial()} pair="K7Q-4MX" />)
    expect(await screen.findByText('K7Q-4MX')).toBeInTheDocument()
    expect(fetchMock.mock.calls[0][0]).toBe('/api/pluma/pair?code=K7Q-4MX')
    expect(screen.getByText('Check this matches the code on your Mac')).toBeInTheDocument()
    expect(await screen.findByText('Connect Studio MacBook')).toBeInTheDocument()
    expect(screen.getByText(WORDS.label)).toBeInTheDocument() // the sheet; the row says it only once posting is on
    expect(screen.getAllByText(WORDS.line)).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: WORDS.yes }))
    await waitFor(() => expect(sent('POST')).toHaveLength(1))
    expect(JSON.parse((sent('POST')[0][1] as RequestInit).body as string)).toEqual({ posting: true, consent: WORDS.label, pair: 'K7Q-4MX' })
    expect(await screen.findByText('Connected')).toBeInTheDocument()
    expect(screen.queryByText('Check this matches the code on your Mac')).toBeNull()
    expect(screen.getByText('Studio MacBook')).toBeInTheDocument()
    expect(screen.getByText(/^Connected Dec/)).toBeInTheDocument()
  })

  it('a pairing code that is not active says so, with only a Close button', async () => {
    fetchMock.mockImplementation(async () => json({}, 404))
    render(<PlumaSettings {...PROPS} initial={initial()} pair="OLD-CODE" />)
    expect(await screen.findByText('This code is no longer active. Ask Pluma on your Mac for a new one.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: WORDS.yes })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull()
    fireEvent.click(screen.getByText('Close'))
    await waitFor(() => expect(screen.queryByText(/no longer active/)).toBeNull())
  })

  it('Remove sends DELETE with the id and drops the Mac; a failure puts it back', async () => {
    const macs = [{ id: 'k1', mac: 'Studio', createdAt: '2026-12-01T10:00:00.000Z' }, { id: 'k2', mac: 'Laptop', createdAt: '2026-12-02T10:00:00.000Z' }]
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => init?.method === 'DELETE' ? json({}) : json({}))
    render(<PlumaSettings {...PROPS} initial={initial({ macs })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove Studio' }))
    await waitFor(() => expect(screen.queryByText('Studio')).toBeNull())
    expect(sent('DELETE')[0][0]).toBe('/api/pluma/macs')
    expect(JSON.parse((sent('DELETE')[0][1] as RequestInit).body as string)).toEqual({ id: 'k1' })
    expect(screen.getByText('Laptop')).toBeInTheDocument()

    fetchMock.mockImplementation(async () => json({}, 500))
    fireEvent.click(screen.getByRole('button', { name: 'Remove Laptop' }))
    expect(await screen.findByText('That did not save. Try again.')).toBeInTheDocument()
    expect(screen.getByText('Laptop')).toBeInTheDocument()
  })

  it('after the yes it says Connecting, re-reads until the real Mac appears, and never invents an id', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const real = { id: 'cwp-real-id', mac: 'Studio MacBook', createdAt: '2026-12-03T10:00:00.000Z' }
      let gets = 0
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        if (url === '/api/pluma/pair?code=K7Q-4MX') return json({ mac: 'Studio MacBook' })
        if (init?.method === 'POST') return json({ ...initial({ posting: { on: true, at: 'now' } }), paired: { mac: 'Studio MacBook' } })
        gets += 1
        return json(initial({ posting: { on: true, at: 'now' }, macs: gets >= 2 ? [real] : [] }))
      })
      render(<PlumaSettings {...PROPS} initial={initial()} pair="K7Q-4MX" />)
      fireEvent.click(await screen.findByRole('button', { name: WORDS.yes }))
      expect(await screen.findByText('Connecting Studio MacBook...')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Remove Studio MacBook' })).toBeNull()
      await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
      expect(screen.getByText('Connecting Studio MacBook...')).toBeInTheDocument()
      await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
      expect(await screen.findByRole('button', { name: 'Remove Studio MacBook' })).toBeInTheDocument()
      expect(screen.queryByText(/Connecting/)).toBeNull()
      expect(screen.getByText('Connected')).toBeInTheDocument()
    } finally { vi.useRealTimers() }
  })

  it('says so when the Mac has not appeared after 60 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        if (url === '/api/pluma/pair?code=K7Q-4MX') return json({ mac: 'Studio' })
        if (init?.method === 'POST') return json({ ...initial({ posting: { on: true, at: 'now' } }), paired: { mac: 'Studio' } })
        return json(initial({ posting: { on: true, at: 'now' } }))
      })
      render(<PlumaSettings {...PROPS} initial={initial()} pair="K7Q-4MX" />)
      fireEvent.click(await screen.findByRole('button', { name: WORDS.yes }))
      await screen.findByText('Connecting Studio...')
      await act(async () => { await vi.advanceTimersByTimeAsync(63000) })
      expect(screen.getByText('Your Mac has not finished connecting. Ask Pluma on your Mac to try again.')).toBeInTheDocument()
      expect(screen.queryByText(/^Connecting/)).toBeNull()
    } finally { vi.useRealTimers() }
  })

  it('the used pairing code is not sent again on a later off then on', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/pluma/pair?code=K7Q-4MX') return json({ mac: 'Studio' })
      if (init?.method === 'POST') {
        const b = JSON.parse(init.body as string)
        return json(initial({ posting: { on: b.posting === true, at: 'now' } }))
      }
      return json(initial({ posting: { on: true, at: 'now' } }))
    })
    render(<PlumaSettings {...PROPS} initial={initial()} pair="K7Q-4MX" />)
    fireEvent.click(await screen.findByRole('button', { name: WORDS.yes }))
    await waitFor(() => expect(sent('POST')).toHaveLength(1))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Pluma posts' })).toHaveAttribute('aria-checked', 'true'))
    fireEvent.click(screen.getByRole('switch', { name: 'Pluma posts' }))
    await waitFor(() => expect(sent('POST')).toHaveLength(2))
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Pluma posts' })).toHaveAttribute('aria-checked', 'false'))
    fireEvent.click(screen.getByRole('switch', { name: 'Pluma posts' }))
    expect(screen.queryByText('Check this matches the code on your Mac')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: WORDS.yes }))
    await waitFor(() => expect(sent('POST')).toHaveLength(3))
    expect(JSON.parse((sent('POST')[2][1] as RequestInit).body as string)).toEqual({ posting: true, consent: WORDS.label })
  })

  it('Not now clears the code so a later yes is plain', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      url === '/api/pluma/pair?code=K7Q-4MX' ? json({ mac: 'Studio' }) : init?.method === 'POST' ? json(initial({ posting: { on: true, at: 'now' } })) : json({}))
    render(<PlumaSettings {...PROPS} initial={initial()} pair="K7Q-4MX" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Pluma posts' }))
    expect(screen.queryByText('K7Q-4MX')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: WORDS.yes }))
    await waitFor(() => expect(sent('POST')).toHaveLength(1))
    expect(JSON.parse((sent('POST')[0][1] as RequestInit).body as string)).toEqual({ posting: true, consent: WORDS.label })
  })

  it('only a 404 on the pair read means no longer active; any other failure says it did not load', async () => {
    fetchMock.mockImplementation(async () => json({}, 500))
    render(<PlumaSettings {...PROPS} initial={initial()} pair="K7Q-4MX" />)
    expect(await screen.findByText('That did not load. Try again.')).toBeInTheDocument()
    expect(screen.queryByText(/no longer active/)).toBeNull()
    expect(screen.queryByRole('button', { name: WORDS.yes })).toBeNull()
    expect(screen.getByText('Close')).toBeInTheDocument()
  })

  it('a network failure on the pair read says it did not load', async () => {
    fetchMock.mockImplementation(async () => { throw new Error('offline') })
    render(<PlumaSettings {...PROPS} initial={initial()} pair="K7Q-4MX" />)
    expect(await screen.findByText('That did not load. Try again.')).toBeInTheDocument()
  })

  it('every switch has a 44 px tap area, and kind rows follow kindsList', () => {
    render(<PlumaSettings {...PROPS} initial={initial({ kinds: { shipped: true, freed: false, codified: true }, kindsList: ['codified', 'freed', 'shipped'] })} />)
    // The switches are the component library's rows: the whole row is the target (60 px tall in its style sheet, where
    // the hand-made pill was 44), and each is named by its own visible words, where it carried an aria-label.
    for (const sw of screen.getAllByRole('switch')) {
      expect(sw.className).toContain('ss-switch-target')
      expect(sw.closest('.ss-switch-row')).not.toBeNull()
    }
    for (const name of ['Pluma posts', 'codified', 'freed', 'shipped']) expect(screen.getByRole('switch', { name })).toBeInTheDocument()
    const kinds = within(screen.getByRole('group', { name: 'What your Pluma posts' })).getAllByRole('switch')
    expect(kinds.map((s) => s.textContent)).toEqual(['codified', 'freed', 'shipped'])
  })

  it('a kind with the app\'s own label is named by that label, the words on the row', () => {
    render(<PlumaSettings {...PROPS} initial={initial({ posting: { on: true, at: 'x' } })} kindLabels={{ shipped: 'Shipped' }} />)
    expect(screen.getByRole('switch', { name: 'Shipped' })).toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: 'shipped' })).toBeNull()
  })

  it('a save that fails is said on the row it happened to, and nowhere else', async () => {
    fetchMock.mockImplementation(async () => json({}, 500))
    render(<PlumaSettings {...PROPS} initial={initial({ posting: { on: true, at: 'x' } })} />)
    fireEvent.click(screen.getByRole('switch', { name: 'freed' }))
    const said = await screen.findByText('That did not save. Try again.')
    expect(said.closest('.ss-switch-row')).toBe(screen.getByRole('switch', { name: 'freed' }).closest('.ss-switch-row'))
    expect(said).toHaveAttribute('data-state', 'failed')
    expect(screen.getAllByText('That did not save. Try again.')).toHaveLength(1)
  })

  it('each step has one main button: the yes on the sheet; Not now is quiet, Remove is the danger look', async () => {
    const mac = { id: 'k1', mac: 'Studio', createdAt: '2026-12-03T10:00:00.000Z' }
    render(<PlumaSettings {...PROPS} initial={initial({ macs: [mac] })} />)
    expect(screen.getByRole('button', { name: 'Remove Studio' })).toHaveAttribute('data-look', 'danger')
    expect(document.querySelectorAll('.ss-btn[data-look="main"], .ss-btn[data-look="accent"]')).toHaveLength(0)
    fireEvent.click(screen.getByRole('switch', { name: 'Pluma posts' }))
    expect(screen.getByRole('button', { name: WORDS.yes })).toHaveAttribute('data-look', 'main')
    expect(screen.getByRole('button', { name: 'Not now' })).toHaveAttribute('data-look', 'quiet')
    expect(document.querySelectorAll('.ss-btn[data-look="main"], .ss-btn[data-look="accent"]')).toHaveLength(1)
  })
})
