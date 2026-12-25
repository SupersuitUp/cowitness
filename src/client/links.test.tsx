import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('./snap-upload.js', () => ({ postSnap: vi.fn(async () => {}) }))

import { AddSnap } from './add-snap.js'
import { SnapDetail } from './snap-detail.js'
import { LinkAccounts } from './link-accounts.js'
import { postSnap } from './snap-upload.js'
import { clientConfig, configure } from './config.js'
import type { SnapView } from '../types.js'

// "Also share to" on the phone: the share sheet's switch, the share on a moment, and the page where a
// person links their accounts. The server's own rules are in src/server/links.test.ts.
const LINKS = {
  self: 'couple',
  apps: [
    { id: 'family', name: 'Family', api: 'https://family.example/api/snaps', page: 'https://family.example/links', shareTo: true },
    { id: 'friends', name: 'Friends', api: 'https://friends.example/api/snaps', page: 'https://friends.example/links', shareFrom: true },
  ],
}
const base = clientConfig()
const appsAnswer = (o: { sending?: boolean; receiving?: boolean } = {}) => ({
  self: 'couple',
  apps: [
    { id: 'family', name: 'Family', page: 'https://family.example/links', shareTo: true, shareFrom: false, sending: o.sending ?? true, receiving: false },
    { id: 'friends', name: 'Friends', page: 'https://friends.example/links', shareTo: false, shareFrom: true, sending: false, receiving: o.receiving ?? false },
  ],
})
let fetchMock: ReturnType<typeof vi.fn>
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const calls = () => fetchMock.mock.calls.map(([url, init]) => `${(init as RequestInit | undefined)?.method ?? 'GET'} ${url}`)

beforeEach(() => {
  configure({ ...base, features: { links: LINKS } })
  URL.createObjectURL = vi.fn(() => 'blob:preview')
  URL.revokeObjectURL = vi.fn()
  fetchMock = vi.fn(async (url: string) => (url === '/api/us/snaps/links' ? json(appsAnswer()) : json({})))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { configure(base); vi.unstubAllGlobals() })

const pick = () => fireEvent.change(screen.getByLabelText('Choose a photo'), { target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] } })

describe('"Also share to" on the share sheet', () => {
  it('is offered for each linked app, unticked, and shares nothing unless ticked', async () => {
    render(<AddSnap />)
    pick()
    const sw = await screen.findByRole('switch', { name: 'Also share to Family' })
    expect(sw).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByRole('switch', { name: /Friends/ })).toBeNull()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    expect(vi.mocked(postSnap).mock.calls[0][2]?.extra?.alsoShareTo).toBeUndefined()
  })
  it('ticked, the filing names the app; the next snap starts unticked again', async () => {
    render(<AddSnap />)
    pick()
    fireEvent.click(await screen.findByRole('switch', { name: 'Also share to Family' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    expect(vi.mocked(postSnap).mock.calls[0][2]?.extra).toEqual({ alsoShareTo: ['family'] })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    pick()
    expect(await screen.findByRole('switch', { name: 'Also share to Family' })).toHaveAttribute('aria-checked', 'false')
  })
  it('is not offered before the person links that app, or with links off', async () => {
    fetchMock.mockImplementation(async () => json(appsAnswer({ sending: false })))
    const { unmount } = render(<AddSnap />)
    pick()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByRole('switch', { name: /Also share/ })).toBeNull()
    unmount()
    configure(base)
    fetchMock.mockClear()
    render(<AddSnap />)
    pick()
    expect(screen.queryByRole('switch', { name: /Also share/ })).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

const snap = (o: Partial<SnapView> = {}): SnapView => ({
  id: 's1', by: 'ana', caption: 'the view', kind: 'photo', takenAt: '2026-11-30T08:00:00', width: 3, height: 4,
  paths: { original: 'o', display: 'd', thumb: 't' }, witnessedAt: null, hiddenAt: null,
  createdAt: '2026-11-30T08:00:00.000Z', thumbUrl: 'https://img/t', displayUrl: 'https://img/d', comments: [], ...o,
})

describe('sharing a moment from the moment itself', () => {
  it('the person\'s own moment offers Share to, then says where it went and cannot share again', async () => {
    fetchMock.mockImplementation(async (url: string) => (url === '/api/us/snaps/links'
      ? json(appsAnswer())
      : json({ id: 's1', sharedTo: { family: { at: '2026-11-30T09:00:00.000Z', id: 'f1' } } })))
    render(<SnapDetail snap={snap()} me="ana" names={{ ana: 'Ana', ben: 'Ben' }} />)
    const share = await screen.findByRole('button', { name: 'Share to Family' })
    // A library button, 44 px, never an underlined line of text.
    expect(share.className).toContain('ss-btn')
    expect(share).toHaveAttribute('data-look', 'second')
    expect(share).toHaveAttribute('data-size', 'small')
    expect(share.className).not.toContain('underline')
    await act(async () => { fireEvent.click(share) })
    expect(fetchMock).toHaveBeenCalledWith('/api/us/snaps/s1/share', expect.objectContaining({ method: 'POST', body: JSON.stringify({ to: 'family' }) }))
    expect(await screen.findByText('Also in Family')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Share to Family' })).toBeNull()
  })
  it('someone else\'s moment, or a "just us" one, offers nothing', async () => {
    const { unmount } = render(<SnapDetail snap={snap({ by: 'ben' })} me="ana" names={{ ana: 'Ana', ben: 'Ben' }} />)
    await waitFor(() => expect(calls()).not.toContain('GET /api/us/snaps/links'))
    expect(screen.queryByRole('button', { name: /Share to/ })).toBeNull()
    unmount()
    render(<SnapDetail snap={snap({ justUs: true })} me="ana" names={{ ana: 'Ana', ben: 'Ben' }} />)
    expect(screen.queryByRole('button', { name: /Share to/ })).toBeNull()
  })
  it('a moment already shared says so and offers no second share', async () => {
    render(<SnapDetail snap={snap({ sharedTo: { family: { at: '2026-11-30T09:00:00.000Z', id: 'f1' } } })} me="ana" names={{ ana: 'Ana', ben: 'Ben' }} />)
    expect(screen.getByText('Also in Family')).toBeInTheDocument()
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Share to Family' })).toBeNull()
  })
  it('a refused share is said in the server\'s words', async () => {
    fetchMock.mockImplementation(async (url: string) => (url === '/api/us/snaps/links' ? json(appsAnswer()) : json({ error: 'Family no longer takes this link. Link your account again.' }, 409)))
    render(<SnapDetail snap={snap()} me="ana" names={{ ana: 'Ana', ben: 'Ben' }} />)
    const share = await screen.findByRole('button', { name: 'Share to Family' })
    await act(async () => { fireEvent.click(share) })
    expect(await screen.findByText('Family no longer takes this link. Link your account again.')).toBeInTheDocument()
  })
})

describe('linking accounts', () => {
  it('an app that shares here: Link makes a key, shown once, to carry to that app', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => (init?.method === 'POST' && url === '/api/us/snaps/links/issue/friends'
      ? json({ key: 'cwl1_KEY' })
      : json(appsAnswer())))
    render(<LinkAccounts />)
    const link = await screen.findByRole('button', { name: 'Link my Friends account' })
    await act(async () => { fireEvent.click(link) })
    expect(screen.getByLabelText('Link key for Friends')).toHaveValue('cwl1_KEY')
    expect(screen.getByRole('link', { name: 'Open Friends to finish' })).toHaveAttribute('href', 'https://friends.example/links#cowitness-link=couple:cwl1_KEY')
  })
  it('an app this one shares to: a pasted key links it, and Unlink drops it', async () => {
    let linked = false
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/us/snaps/links') return json(appsAnswer({ sending: linked }))
      linked = init?.method === 'POST'
      return json({ linked })
    })
    render(<LinkAccounts />)
    fireEvent.change(await screen.findByLabelText('Key from Family'), { target: { value: ' cwl1_PASTED ' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Link Family' })) })
    expect(fetchMock).toHaveBeenCalledWith('/api/us/snaps/links/hold/family', expect.objectContaining({ method: 'POST', body: JSON.stringify({ key: 'cwl1_PASTED' }) }))
    expect(await screen.findByText('Linked to Family')).toBeInTheDocument()
    // To unlink is the danger look; to link is a second button. Both keep their names.
    expect(screen.getByRole('button', { name: 'Unlink Family' })).toHaveAttribute('data-look', 'danger')
    expect(screen.getByRole('button', { name: 'Unlink Family' }).className).not.toContain('underline')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Unlink Family' })) })
    expect(await screen.findByLabelText('Key from Family')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/us/snaps/links/hold/family', expect.objectContaining({ method: 'DELETE' }))
  })
  it('a key handed over in the address links at once, and the address forgets it', async () => {
    window.location.hash = '#cowitness-link=family:cwl1_HANDED'
    const replace = vi.spyOn(window.history, 'replaceState')
    let linked = false
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/us/snaps/links') return json(appsAnswer({ sending: linked }))
      linked = true
      return json({ linked })
    })
    render(<LinkAccounts />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/us/snaps/links/hold/family', expect.objectContaining({ method: 'POST', body: JSON.stringify({ key: 'cwl1_HANDED' }) })))
    expect(replace).toHaveBeenCalled()
    expect(String(replace.mock.calls[0][2])).not.toContain('cwl1_HANDED')
    expect(await screen.findByText('Linked to Family')).toBeInTheDocument()
  })
})
