import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ReplyAction, type ReplyActionIcon } from './reply-action.js'
import { CowitnessThemeContext, resolveTheme } from './theme.js'
afterEach(cleanup)

// The plain-word actions under a reply ("Heart", "Discard recording", "Paste") are small icon buttons that read like the
// reaction chips: a name for a screen reader and a hover title, and no visible words.
describe('a reply action', () => {
  const cases: [ReplyActionIcon, string][] = [['heart', 'Heart'], ['discard', 'Discard recording'], ['paste', 'Paste']]
  it.each(cases)('%s has an accessible name and title, an icon, and no visible words unless it is paste', (icon, label) => {
    const click = vi.fn()
    render(<ReplyAction icon={icon} label={label} onClick={click} />)
    const b = screen.getByRole('button', { name: label })
    expect(b).toHaveAttribute('aria-label', label)
    expect(b).toHaveAttribute('title', label)
    expect(b.textContent?.trim()).toBe(icon === 'paste' ? label : '')
    const svg = b.querySelector('svg')
    expect(svg).not.toBeNull()
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    fireEvent.click(b); expect(click).toHaveBeenCalledTimes(1)
  })
  it('is a 44 px round chip with the reaction chips\' hairline border', () => {
    render(<CowitnessThemeContext.Provider value={resolveTheme({ hairline: '#cccccc', accent: '#ff0000' })}><ReplyAction icon="discard" label="Discard recording" onClick={() => {}} /></CowitnessThemeContext.Provider>)
    const b = screen.getByRole('button', { name: 'Discard recording' })
    expect(b.style.minHeight).toBe('44px')
    expect(b.style.minWidth).toBe('44px')
    expect(b.className).toContain('rounded-full')
    expect(b.className).toContain('border')
    expect(b.style.borderColor).toBe('rgb(204, 204, 204)')
  })
  it('a pressed heart says so, takes the accent border and fills its heart', () => {
    render(<ReplyAction icon="heart" label="Heart" pressed accent="#ff0000" hairline="#cccccc" onClick={() => {}} />)
    const b = screen.getByRole('button', { name: 'Heart' })
    expect(b).toHaveAttribute('aria-pressed', 'true')
    expect(b.style.borderColor).toBe('rgb(255, 0, 0)')
    expect(b.querySelector('path')).toHaveAttribute('fill', 'currentColor')
    cleanup()
    render(<ReplyAction icon="heart" label="Heart" pressed={false} accent="#ff0000" hairline="#cccccc" onClick={() => {}} />)
    const off = screen.getByRole('button', { name: 'Heart' })
    expect(off).toHaveAttribute('aria-pressed', 'false')
    expect(off.style.borderColor).toBe('rgb(204, 204, 204)')
    expect(off.querySelector('path')).toHaveAttribute('fill', 'none')
  })
  it('is exactly the reaction chip\'s size (48 x 44), with a visible keyboard focus ring', () => {
    render(<ReplyAction icon="heart" label="Heart" onClick={() => {}} />)
    const b = screen.getByRole('button', { name: 'Heart' })
    expect(b.style.width).toBe('48px')
    expect(b.style.height).toBe('44px')
    expect(b.className).toContain('focus-visible:outline-2')
    expect(b.className).toContain('focus-visible:outline-offset-2')
  })
  it('a caller\'s style cannot override the pressed colours or the size', () => {
    render(<ReplyAction icon="heart" label="Heart" pressed accent="#ff0000" hairline="#cccccc" style={{ borderColor: '#00ff00', width: 10 }} onClick={() => {}} />)
    const b = screen.getByRole('button', { name: 'Heart' })
    expect(b.style.borderColor).toBe('rgb(255, 0, 0)')
    expect(b.style.width).toBe('48px')
  })
  it('the paste icon carries an arrow into the clipboard, so it reads as paste and not as notes', () => {
    const { container } = render(<ReplyAction icon="paste" label="Paste" onClick={() => {}} />)
    expect(container.querySelector('[data-icon-part="arrow-in"]')).not.toBeNull()
  })
  it('an action that is not a toggle carries no pressed state', () => {
    render(<ReplyAction icon="paste" label="Paste" onClick={() => {}} />)
    expect(screen.getByRole('button', { name: 'Paste' })).not.toHaveAttribute('aria-pressed')
  })
  it('the three icons are three different drawings', () => {
    const drawn = cases.map(([icon, label]) => {
      const { container, unmount } = render(<ReplyAction icon={icon} label={label} onClick={() => {}} />)
      const d = [...container.querySelectorAll('path,rect,line,polyline')].map((p) => p.outerHTML).join('')
      unmount(); return d
    })
    expect(new Set(drawn).size).toBe(3)
    expect(drawn.every((d) => d.length > 0)).toBe(true)
  })
  // PASTE CARRIES ITS WORD (cofounders-template#28, the owner's decision: "Paste gets its word beside the icon"). Alone
  // under the reply box, a round clipboard chip with no word said nothing about what it does. Heart and the bin sit
  // beside a message and keep their icon-only chip.
  it('paste draws its word beside the icon, in a pill at least the chip\'s size', () => {
    render(<ReplyAction icon="paste" label="Paste" onClick={() => {}} />)
    const b = screen.getByRole('button', { name: 'Paste' })
    expect(b.querySelector('svg')).not.toBeNull()
    expect(b.textContent?.trim()).toBe('Paste')
    expect(b.style.width).toBe('auto')
    expect(b.style.minWidth).toBe('48px')
    expect(b.style.height).toBe('44px')
    expect(b.className).toContain('rounded-full')
  })
  it('a caller may draw the word on any action, or take it off paste', () => {
    render(<ReplyAction icon="heart" label="Heart" worded onClick={() => {}} />)
    expect(screen.getByRole('button', { name: 'Heart' }).textContent?.trim()).toBe('Heart')
    cleanup()
    render(<ReplyAction icon="paste" label="Paste" worded={false} onClick={() => {}} />)
    const b = screen.getByRole('button', { name: 'Paste' })
    expect(b.textContent?.trim()).toBe('')
    expect(b.style.width).toBe('48px')
  })
  it('is exported from the client entry', async () => {
    const entry = await import('./index.js')
    expect(entry.ReplyAction).toBe(ReplyAction)
  })
})
