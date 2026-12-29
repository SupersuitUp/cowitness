import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
import { aiInstruction } from '../ai-instruction.js'
import type { CowitnessClientConfig } from './config.js'
import { AI_STREAK_NOTE, CowitnessHome, PLUMA_STREAK_NOTE, StreakNote } from './cowitness-home.js'
import { CowitnessProvider } from './provider.js'

const base: CowitnessClientConfig = { apiBase: '/api/snaps', pageBase: '/cowitness', uploadUrls: { photo: '/p', video: '/v' }, vaultName: 'v', renderThread: () => null, features: { carousels: true } }
const URL_ = 'http://localhost:3000/cowitness'
const home = (config: Partial<CowitnessClientConfig>, props: Partial<Parameters<typeof CowitnessHome>[0]> = {}) =>
  render(<CowitnessProvider config={{ ...base, ...config }}><CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[]} me="ana" names={{ ana: 'Ana', ben: 'Ben' }} {...props} /></CowitnessProvider>)
const row = () => screen.queryByRole('button', { name: /Share via your AI/ })
const theWords = () => screen.getByRole('group', { name: 'The words to copy' })
const clipboard = (writeText: unknown) => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: writeText ? { writeText } : undefined })
const copy = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy' })) }) }

afterEach(() => { clipboard(undefined); window.getSelection()?.removeAllRanges() })

describe('Share via your AI', () => {
  it('is not drawn in an app that gives no `ai`', () => {
    home({})
    expect(row()).toBeNull()
  })
  it('is not drawn for a person who may not share', () => {
    home({ ai: { appName: 'Example' } }, { can: { share: false, witness: true } })
    expect(row()).toBeNull()
  })
  it('sits under the ways to share and before the app\'s own way', () => {
    home({ ai: { appName: 'Example' } }, { underShare: <p>own way</p> })
    expect(screen.getByText('It writes the post. You say yes.')).toBeInTheDocument()
    const after = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(after(screen.getByRole('button', { name: 'Share one or more photos or videos' }), row()!)).toBe(true)
    expect(after(row()!, screen.getByText('own way'))).toBe(true)
  })
  // The home's own space between two blocks is mt-4 (the ways to share under what waits). An app without the row keeps its own.
  it('stands a block apart from the ways to share, and the app\'s own way as far from it', () => {
    const { unmount } = home({ ai: { appName: 'Example' } }, { underShare: <p>own way</p> })
    expect(row()!.closest('.ss-rows')!.parentElement).toHaveClass('mt-4')
    expect(screen.getByText('own way').parentElement).toHaveClass('mt-4')
    unmount()
    home({}, { underShare: <p>own way</p> })
    expect(screen.getByText('own way').parentElement).toHaveClass('mt-2')
  })
  it('a tap opens the sheet, and Copy writes exactly the words and says Copied', async () => {
    const writeText = vi.fn(async () => {})
    clipboard(writeText)
    const onCopied = vi.fn()
    home({ ai: { appName: 'Example', postingSkill: 'post-a-moment', onCopied } })
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(row()!)
    expect(screen.getByRole('dialog', { name: 'Share via your AI' })).toBeInTheDocument()
    expect(screen.getByText('Paste this into the AI you use, such as Claude, Codex or Pluma. It shows you the post before it shares.')).toBeInTheDocument()
    const words = aiInstruction({ appName: 'Example', url: URL_, postingSkill: 'post-a-moment', photosLabel: 'Photos' })
    expect(theWords().textContent).toBe(words)
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    await copy()
    expect(writeText).toHaveBeenCalledExactlyOnceWith(words)
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Copied')
    expect(onCopied).toHaveBeenCalledOnce()
  })
  it('names both buttons the screen draws when carousels are off, since Photo takes no video there', () => {
    home({ ai: { appName: 'Example' }, features: {} })
    expect(screen.getByRole('button', { name: 'Photo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Video' })).toBeInTheDocument()
    fireEvent.click(row()!)
    expect(theWords()).toHaveTextContent('Tap Photo or Video, add the picture or video')
  })
  it.each([
    ['refuses', vi.fn(async () => { throw new Error('denied') })],
    ['is missing', undefined],
  ])('a clipboard that %s selects the words and says so', async (_name, writeText) => {
    clipboard(writeText)
    const onCopied = vi.fn()
    home({ ai: { appName: 'Example', onCopied } })
    fireEvent.click(row()!)
    await copy()
    expect(screen.getByRole('status')).toHaveTextContent('Could not copy. The words are selected, so you can copy them yourself.')
    expect(window.getSelection()?.toString()).toBe(aiInstruction({ appName: 'Example', url: URL_ }))
    expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull()
    expect(onCopied).not.toHaveBeenCalled()
  })
})

describe('the line about streaks', () => {
  const note = (ai?: CowitnessClientConfig['ai']) => render(<CowitnessProvider config={{ ...base, features: { plumaPosts: true }, ai }}><StreakNote /></CowitnessProvider>)
  it('says which posts count when the app offers Share via your AI', () => {
    note({ appName: 'Example' })
    expect(AI_STREAK_NOTE).toBe("Posts marked as your Pluma's never count toward your streak. A moment you share via your AI does.")
    expect(screen.getByText(AI_STREAK_NOTE)).toBeInTheDocument()
  })
  it('stays as it was without it', () => {
    note()
    expect(screen.getByText(PLUMA_STREAK_NOTE)).toBeInTheDocument()
  })
})
