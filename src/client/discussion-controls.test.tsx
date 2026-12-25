import { describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { DiscussionInput, DiscussionSend, EmojiFreePick, EmojiReactions, readDiscussionDraft, writeDiscussionDraft, clearDiscussionDraft } from './discussion-controls.js'
import { afterEach } from 'vitest'
afterEach(cleanup)

describe('portable discussion controls', () => {
  it('exposes names, pressed state and 44px touch targets for any host member keys', () => {
    const toggle = vi.fn()
    render(<EmojiReactions me="reader" names={{ reader: 'Reader', writer: 'Writer' }} marks={[{ by: 'reader', emoji: '❤️' }, { by: 'writer', emoji: '❤️' }]} onToggle={toggle} />)
    const heart = screen.getByRole('button', { name: 'Remove ❤️' })
    expect(heart).toHaveAttribute('aria-pressed', 'true')
    expect(heart.style.minHeight).toBe('44px')
    fireEvent.click(heart); expect(toggle).toHaveBeenCalledWith('❤️', false)
  })
  it('existing-only mode shows the people on each mark and hides unused emojis', () => {
    render(<EmojiReactions me="reader" names={{ writer: 'Writer' }} marks={[{ by: 'writer', emoji: '🥹' }]} existingOnly onToggle={vi.fn()} />)
    expect(screen.getByRole('button', { name: '🥹 from Writer' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })
  it('shows an emoji someone picked outside the six, so everyone can see and tap it', () => {
    const toggle = vi.fn()
    render(<EmojiReactions me="reader" names={{ writer: 'Writer' }} marks={[{ by: 'writer', emoji: '🦄' }]} onToggle={toggle} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add 🦄' })); expect(toggle).toHaveBeenCalledWith('🦄', true)
    expect(screen.queryByRole('button', { name: 'Add any emoji' })).toBeNull()
    cleanup()
    render(<EmojiReactions me="reader" names={{ writer: 'Writer' }} marks={[{ by: 'writer', emoji: '🦄' }]} existingOnly onToggle={vi.fn()} />)
    expect(screen.getByRole('button', { name: '🦄 from Writer' })).toBeInTheDocument()
  })
  it('anyEmoji opens a free pick that sends one emoji and ignores words', () => {
    const toggle = vi.fn()
    render(<EmojiReactions me="reader" names={{}} marks={[]} anyEmoji onToggle={toggle} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add any emoji' }))
    const field = screen.getByRole('textbox', { name: 'Pick any emoji' })
    fireEvent.change(field, { target: { value: 'hi' } }); expect(toggle).not.toHaveBeenCalled()
    fireEvent.change(field, { target: { value: 'hi🫶🏽' } }); expect(toggle).toHaveBeenCalledWith('🫶🏽', true)
    expect(screen.queryByRole('textbox')).toBeNull()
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

// UNDER 360 PX THE ROW IS FIVE AND A MORE CHIP (cowitness#13, the owner's decision: "On screens under 360 px the reaction row
// now shows five reactions and a More chip that opens the rest. Wider screens are unchanged."). Six quick picks and the
// + wrapped their last chip onto a line of its own on a 320 px phone. The width rule is one sheet in the page's head;
// jsdom draws no media queries, so these tests read the marks the sheet acts on and the sheet itself.
describe('the reaction row on a narrow screen', () => {
  const row = () => screen.getByRole('group')
  const chips = () => [...row().children]
  it('marks every reaction after the fifth as overflow and ends with a More chip', () => {
    render(<EmojiReactions me="reader" names={{}} marks={[]} anyEmoji onToggle={vi.fn()} />)
    const all = chips()
    expect(all).toHaveLength(8) // six quick picks, the +, More
    expect(all.slice(0, 5).every((c) => !c.hasAttribute('data-overflow'))).toBe(true)
    expect(all.slice(5, 7).every((c) => c.hasAttribute('data-overflow'))).toBe(true)
    const more = screen.getByRole('button', { name: 'More reactions' })
    expect(all[7]).toBe(more)
    expect(more).toHaveAttribute('data-reaction-more')
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(more.textContent).toBe('More')
    expect(more.style.minHeight).toBe('44px')
  })
  it('More opens the rest, then goes away', () => {
    render(<EmojiReactions me="reader" names={{}} marks={[]} onToggle={vi.fn()} />)
    expect(row()).not.toHaveAttribute('data-open')
    fireEvent.click(screen.getByRole('button', { name: 'More reactions' }))
    expect(row()).toHaveAttribute('data-open')
    expect(screen.queryByRole('button', { name: 'More reactions' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Add 🙏' })).toBeInTheDocument()
  })
  it('five or fewer reactions draw no More chip and mark nothing', () => {
    render(<EmojiReactions me="reader" names={{ writer: 'Writer' }} marks={[{ by: 'writer', emoji: '🥹' }]} existingOnly onToggle={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'More reactions' })).toBeNull()
    expect(document.querySelector('[data-overflow]')).toBeNull()
  })
  it('the sheet hides overflow only under 360 px, and More only from 360 px, so wider screens are unchanged', () => {
    render(<EmojiReactions me="reader" names={{}} marks={[]} onToggle={vi.fn()} />)
    const sheet = document.getElementById('cowitness-reaction-row')
    expect(sheet?.parentElement).toBe(document.head)
    const css = sheet?.textContent ?? ''
    expect(css).toMatch(/@media \(max-width: 359\.98px\)\s*\{\s*\[data-reaction-row\]:not\(\[data-open\]\) > \[data-overflow\]\s*\{\s*display: none !important;?\s*\}\s*\}/)
    expect(css).toMatch(/@media \(min-width: 360px\)\s*\{\s*\[data-reaction-row\] > \[data-reaction-more\]\s*\{\s*display: none !important;?\s*\}\s*\}/)
    expect(row()).toHaveAttribute('data-reaction-row')
  })
})
