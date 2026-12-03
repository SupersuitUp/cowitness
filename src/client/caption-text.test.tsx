import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { CaptionText } from './caption-text'
afterEach(cleanup)
const U = 'https://github.com/a/b/commit/a6938303d'
it('draws the linked words as a link that opens in a new tab, the rest as text', () => {
  render(<CaptionText caption="the gate is live" links={[{ start: 0, end: 8, url: U }]} />)
  const a = screen.getByRole('link', { name: 'the gate' })
  expect(a).toHaveAttribute('href', U)
  expect(a).toHaveAttribute('target', '_blank')
  expect(a).toHaveAttribute('rel', 'noreferrer noopener')
  expect(screen.getByText(/is live/)).toBeInTheDocument()
})
it('never draws a javascript link', () => {
  render(<CaptionText caption="abc" links={[{ start: 0, end: 3, url: 'javascript:alert(1)' }]} />)
  expect(screen.queryByRole('link')).toBeNull()
})
