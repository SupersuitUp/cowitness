import { describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { DiscussionInput, DiscussionSend, EmojiFreePick, EmojiReactions, readDiscussionDraft, writeDiscussionDraft, clearDiscussionDraft } from './discussion-controls.js'
import { DISCUSSION_EMOJIS, readEmoji } from '../discussion.js'
import { CowitnessThemeContext, LIBRARY_THEME, resolveTheme, type ThemeTokens } from './theme.js'
import { afterEach } from 'vitest'
afterEach(cleanup)

describe('portable discussion controls', () => {
  it('at rest: one way to react, and only what people gave, each said with who gave it', () => {
    const toggle = vi.fn()
    render(<EmojiReactions me="reader" names={{ reader: 'Reader', writer: 'Writer' }} marks={[{ by: 'reader', emoji: '❤️' }, { by: 'writer', emoji: '❤️' }, { by: 'writer', emoji: '🦄' }]} onToggle={toggle} />)
    const row = screen.getByRole('group', { name: 'Reactions' })
    expect(within(row).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['❤️ from you and Writer', '🦄 from Writer', 'React'])
    expect(row).toHaveTextContent('❤️2')
    fireEvent.click(screen.getByRole('button', { name: '❤️ from you and Writer' })); expect(toggle).toHaveBeenCalledWith('❤️', false)
    fireEvent.click(screen.getByRole('button', { name: '🦄 from Writer' })); expect(toggle).toHaveBeenCalledWith('🦄', true)
  })
  it('with three people or more, a chip shows the faces of the others who gave it; between two people the tint says it', () => {
    const { rerender } = render(<EmojiReactions me="ana" names={{ ana: 'Ana', ben: 'Ben', cy: 'Cy' }} marks={[{ by: 'ana', emoji: '❤️' }, { by: 'cy', emoji: '❤️' }]} onToggle={vi.fn()} />)
    expect(screen.getByRole('button', { name: '❤️ from you and Cy' }).querySelectorAll('.ss-face')).toHaveLength(1)
    rerender(<EmojiReactions me="ana" names={{ ana: 'Ana', ben: 'Ben' }} marks={[{ by: 'ben', emoji: '❤️' }]} onToggle={vi.fn()} />)
    expect(screen.getByRole('button', { name: '❤️ from Ben' }).querySelector('.ss-face')).toBeNull()
  })
  it('React opens the six quick picks, and a free pick only for a host that takes any emoji', () => {
    render(<EmojiReactions me="reader" names={{}} marks={[]} onToggle={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'React' }))
    const tray = screen.getByRole('group', { name: 'Choose a reaction' })
    expect(within(tray).getAllByRole('button').map((b) => b.textContent)).toEqual([...DISCUSSION_EMOJIS])
  })
  it('existing-only mode shows the people on each mark and no way to add one', () => {
    render(<EmojiReactions me="reader" names={{ writer: 'Writer' }} marks={[{ by: 'writer', emoji: '🥹' }]} existingOnly onToggle={vi.fn()} />)
    expect(screen.getByRole('button', { name: '🥹 from Writer' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })
  it('a stored key that is not one emoji is never drawn', () => {
    render(<EmojiReactions me="reader" names={{ writer: 'Writer' }} marks={[{ by: 'writer', emoji: 'heart' }]} existingOnly onToggle={vi.fn()} />)
    expect(screen.queryByRole('button')).toBeNull()
  })
  it('anyEmoji opens a free pick that sends one emoji and ignores words', () => {
    const toggle = vi.fn()
    render(<EmojiReactions me="reader" names={{}} marks={[]} anyEmoji onToggle={toggle} />)
    fireEvent.click(screen.getByRole('button', { name: 'React' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add any emoji' }))
    const field = screen.getByRole('textbox', { name: 'Pick any emoji' })
    fireEvent.change(field, { target: { value: 'hi' } }); expect(toggle).not.toHaveBeenCalled()
    fireEvent.change(field, { target: { value: 'hi🫶🏽' } }); expect(toggle).toHaveBeenCalledWith('🫶🏽', true)
    expect(screen.queryByRole('textbox')).toBeNull()
  })
  it('takes the look: a host\'s own colours are handed to the library part, and the library\'s own theme is left to it', () => {
    const at = (theme?: Partial<ThemeTokens>, props = {}) => {
      cleanup()
      render(<CowitnessThemeContext.Provider value={resolveTheme(theme)}><EmojiReactions me="reader" names={{}} marks={[]} onToggle={vi.fn()} {...props} /></CowitnessThemeContext.Provider>)
      return (screen.getByRole('group', { name: 'Reactions' }).parentElement as HTMLElement).style
    }
    const own = at({ ink: '#123456', muted: '#456789', accent: '#d94c63', bg: '#ffffff' })
    expect([own.getPropertyValue('--foreground'), own.getPropertyValue('--muted-foreground'), own.getPropertyValue('--accent-ink')]).toEqual(['#123456', '#456789', '#d94c63'])
    const library = at(LIBRARY_THEME)
    expect(library.getPropertyValue('--foreground')).toBe('')
    expect(library.getPropertyValue('--accent-ink')).toBe('')
    // Over a picture it is white on dark in every look.
    expect(at(LIBRARY_THEME, { onMedia: true }).getPropertyValue('--foreground')).toBe('#ffffff')
  })
  it('EmojiFreePick stands alone for a host with its own reaction row, and Escape closes it', () => {
    const pick = vi.fn()
    render(<EmojiFreePick onPick={pick} label="React with any emoji" />)
    fireEvent.click(screen.getByRole('button', { name: 'React with any emoji' }))
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Pick any emoji' }), { key: 'Escape' })
    expect(screen.queryByRole('textbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'React with any emoji' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Pick any emoji' }), { target: { value: '🇪🇹' } })
    expect(pick).toHaveBeenCalledWith('🇪🇹')
  })
  it('preserves host input labels, styles and send rules', () => {
    const change = vi.fn(); const send = vi.fn()
    render(<><DiscussionInput aria-label="Reply" value="" onChange={change} /><DiscussionSend busy canSend onSend={send} /></>)
    expect(screen.getByRole('textbox').style.fontSize).toBe('17px')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'hello' } }); expect(change).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Sending' })).toBeDisabled()
  })
  it('holds a draft and never clears newer words for an older successful send', () => {
    writeDiscussionDraft('item-a', 'old'); expect(readDiscussionDraft('item-a')).toBe('old')
    writeDiscussionDraft('item-a', 'new'); clearDiscussionDraft('item-a', 'old')
    expect(readDiscussionDraft('item-a')).toBe('new')
    clearDiscussionDraft('item-a', 'new'); expect(readDiscussionDraft('item-a')).toBeNull()
  })
})

describe('readEmoji', () => {
  it('returns the last single emoji typed, or null', () => {
    expect(readEmoji('🎉')).toBe('🎉')
    expect(readEmoji('hi 🫶🏽')).toBe('🫶🏽')
    expect(readEmoji('🔥🇪🇹')).toBe('🇪🇹')
    expect(readEmoji('hello')).toBeNull()
    expect(readEmoji('')).toBeNull()
  })
})
