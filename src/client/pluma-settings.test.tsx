import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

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
    expect(screen.getByText('Off. Your Pluma posts nothing here.')).toBeInTheDocument()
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
    const mac = { id: 'k1', mac: 'Gary MacBook', createdAt: '2026-12-03T10:00:00.000Z' }
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? json({ ...initial({ posting: { on: true, at: 'now' }, macs: [mac] }), paired: { mac: 'Gary MacBook' } }) : json({ mac: 'Gary MacBook' }))
    render(<PlumaSettings {...PROPS} initial={initial()} pair="K7Q-4MX" />)
    expect(await screen.findByText('K7Q-4MX')).toBeInTheDocument()
    expect(fetchMock.mock.calls[0][0]).toBe('/api/pluma/pair?code=K7Q-4MX')
    expect(screen.getByText('Check this matches the code on your Mac')).toBeInTheDocument()
    expect(await screen.findByText('Connect Gary MacBook')).toBeInTheDocument()
    expect(screen.getByText(WORDS.label)).toBeInTheDocument() // the sheet; the row says it only once posting is on
    expect(screen.getAllByText(WORDS.line)).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: WORDS.yes }))
    await waitFor(() => expect(sent('POST')).toHaveLength(1))
    expect(JSON.parse((sent('POST')[0][1] as RequestInit).body as string)).toEqual({ posting: true, consent: WORDS.label, pair: 'K7Q-4MX' })
    expect(await screen.findByText('Connected')).toBeInTheDocument()
    expect(screen.queryByText('Check this matches the code on your Mac')).toBeNull()
    expect(screen.getByText('Gary MacBook')).toBeInTheDocument()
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
})
