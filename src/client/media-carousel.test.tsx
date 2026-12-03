import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { MediaCarousel } from './media-carousel'
afterEach(cleanup)
const snap = { id: 'p', by: 'ana', kind: 'photo', displayUrl: 'd0', thumbUrl: 't0', more: [{ kind: 'photo', displayUrl: 'd1', thumbUrl: 't1' }, { kind: 'video', displayUrl: 'poster2', thumbUrl: 'poster2', posterUrl: 'poster2', videoUrl: 'v2' }] } as never
it('shows every picture in order, a count and one dot each', () => {
  render(<MediaCarousel snap={snap} label="Snap from Ana" />)
  expect(screen.getAllByRole('img').map((i) => i.getAttribute('src'))).toEqual(['d0', 'd1'])
  expect(screen.getByText('1 / 3')).toBeInTheDocument()
  expect(screen.getAllByTestId('carousel-dot')).toHaveLength(3)
  expect(document.querySelector('video')).toHaveAttribute('poster', 'poster2')
})
it('the count follows the scroll', () => {
  render(<MediaCarousel snap={snap} label="Snap from Ana" />)
  const strip = screen.getByTestId('carousel-strip')
  Object.defineProperty(strip, 'clientWidth', { value: 390 })
  strip.scrollLeft = 390
  fireEvent.scroll(strip)
  expect(screen.getByText('2 / 3')).toBeInTheDocument()
})
