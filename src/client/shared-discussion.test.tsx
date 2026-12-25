import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
import { SnapDetail } from './snap-detail.js'
import { Discussion } from './discussion.js'
import { clientConfig, configure, type CowitnessClientConfig } from './config.js'
import { applyDiscussionPatch, emptyDiscussion } from '../discussion-thread.js'
import { snapDiscussion } from '../snap-discussion.js'
import type { SnapView } from '../types.js'

const NAMES = { ana: 'Ana', ben: 'Ben' }
const at = '2031-04-05T10:00:00.000Z'
const snap = (o: Partial<SnapView> = {}): SnapView => ({
  id: 's1', by: 'ben', caption: 'Lunch', kind: 'photo', takenAt: '2031-04-05T09:00:00', width: 3, height: 4,
  paths: { original: 'o', display: 'd', thumb: 't' }, witnessedAt: at, hiddenAt: null, createdAt: at, thumbUrl: 'https://img/t', displayUrl: 'https://img/d',
  comments: [{ id: 'c-first-001', by: 'ben', text: 'Guess where', at, quote: 'the best soup', images: [{ id: 'im1', width: 30, height: 40 }] }], ...o,
})

describe('the moment screen with sharedDiscussion', () => {
  let was: CowitnessClientConfig
  let calls: { url: string; body: unknown }[]
  const renderThread = vi.fn(() => <p>the old list</p>)
  const turnOn = (extra: object = {}) => configure({
    ...was, renderThread, features: { sharedDiscussion: true, receipts: true },
    discussion: { apiBase: (id) => `/api/moments/${id}/discussion`, imageSrc: (im) => `/pictures/${im.id}` }, ...extra,
  })
  beforeEach(() => {
    was = clientConfig()
    calls = []
    renderThread.mockClear()
    let d = snapDiscussion(snap()) ?? emptyDiscussion('s1', at)
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
      calls.push({ url, body })
      if (!String(url).includes('/discussion')) return new Response(JSON.stringify(snap()))
      if (body) d = applyDiscussionPatch(d, 'ana', body, '2031-04-05T11:00:00.000Z', () => 'm-new-00001')
      return new Response(JSON.stringify({ discussion: d }))
    }))
  })
  afterEach(() => { configure(was); vi.unstubAllGlobals() })

  it('draws the shared discussion in place of the old list, with the picture and the quoted words an old comment carried', async () => {
    turnOn()
    await act(async () => { render(<SnapDetail snap={snap()} me="ana" names={NAMES} />) })
    expect(renderThread).not.toHaveBeenCalled()
    expect(screen.getAllByText('Guess where')).toHaveLength(1)
    expect(screen.getByText('the best soup').tagName).toBe('BLOCKQUOTE')
    expect(screen.getByRole('img', { name: 'Picture from Ben' })).toHaveAttribute('src', '/pictures/im1')
  })

  it('a reply and a reaction go to the discussion\'s address, never the moment\'s, and the receipts follow', async () => {
    turnOn()
    await act(async () => { render(<SnapDetail snap={snap({ comments: [] })} me="ana" names={NAMES} />) })
    const user = userEvent.setup()
    await user.type(screen.getByRole('textbox'), 'The corner place')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    const sent = calls.filter((c) => c.body)
    expect(sent.map((c) => c.url)).toEqual(['/api/moments/s1/discussion'])
    expect(sent[0].body).toMatchObject({ kind: 'reply', text: 'The corner place' })
    // The receipts list who reacted, and follow a reaction the moment it is given.
    const receipts = () => screen.queryByRole('region', { name: 'Reactions' })
    expect(receipts()).toBeNull()
    await user.click(screen.getByRole('button', { name: 'React' }))
    await user.click(screen.getByRole('button', { name: 'Add ❤️' }))
    expect(within(receipts()!).getByText('You')).toBeInTheDocument()
    expect(calls.at(-1)).toMatchObject({ url: '/api/moments/s1/discussion', body: { kind: 'react', value: true } })
  })

  it('who reacted is read from the discussion as it changes', async () => {
    turnOn()
    const seen: number[] = []
    const d = { ...emptyDiscussion('s1', at), reactions: [{ by: 'ben', emoji: '🔥', at }] }
    const { rerender } = render(<Discussion apiBase="/x" discussion={d} me="ana" names={NAMES} noun="moment" told="" onChange={(t) => seen.push(t.reactions.length)} />)
    rerender(<Discussion apiBase="/x" discussion={{ ...d, reactions: [] }} me="ana" names={NAMES} noun="moment" told="" onChange={(t) => seen.push(t.reactions.length)} />)
    expect(seen).toEqual([1, 0])
  })

  it('a reply under a moment can carry a picture when the app gives an upload, and not otherwise', async () => {
    turnOn()
    const first = render(<SnapDetail snap={snap()} me="ana" names={NAMES} />)
    expect(screen.queryByRole('button', { name: 'Add a picture' })).toBeNull()
    first.unmount()
    turnOn({ discussion: { ...clientConfig().discussion!, sendImage: async () => ({ id: 'im9', width: 30, height: 40 }) } })
    await act(async () => { render(<SnapDetail snap={snap()} me="ana" names={NAMES} />) })
    expect(screen.getByRole('button', { name: 'Add a picture' })).toBeInTheDocument()
  })

  it('a picture opens in the app\'s own viewer when it gives one, and is only a picture otherwise', async () => {
    turnOn()
    const first = render(<SnapDetail snap={snap()} me="ana" names={NAMES} />)
    expect(screen.queryByRole('button', { name: 'Open the picture' })).toBeNull()
    first.unmount()
    turnOn({ discussion: { ...clientConfig().discussion!, imageViewer: (image, onClose) => <div role="dialog"><button type="button" onClick={onClose}>Close {image.id}</button></div> } })
    await act(async () => { render(<SnapDetail snap={snap()} me="ana" names={NAMES} />) })
    const user = userEvent.setup()
    const open = screen.getByRole('button', { name: 'Open the picture' })
    expect(within(open).getByRole('img', { name: 'Picture from Ben' })).toBeInTheDocument()
    await user.click(open)
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close im1' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('with no address for pictures, says how many there are', () => {
    const { container } = render(<Discussion apiBase="/x" discussion={snapDiscussion(snap())!} me="ana" names={NAMES} noun="moment" told="" />)
    expect(within(container).getByText('1 picture')).toBeInTheDocument()
    expect(within(container).queryByRole('img', { name: 'Picture from Ben' })).toBeNull()
  })

  it('refuses the option without an address, and off draws the old list', async () => {
    expect(() => turnOn({ discussion: undefined })).toThrow(/discussion\.apiBase/)
    configure({ ...was, renderThread })
    await act(async () => { render(<SnapDetail snap={snap()} me="ana" names={NAMES} />) })
    expect(screen.getByText('the old list')).toBeInTheDocument()
    expect(calls.some((c) => c.url.includes('/discussion'))).toBe(false)
  })
})
