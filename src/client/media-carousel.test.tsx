import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MediaCarousel } from './media-carousel'
afterEach(cleanup)
const snap = { id: 'p', by: 'ana', kind: 'photo', displayUrl: 'd0', thumbUrl: 't0', more: [{ kind: 'photo', displayUrl: 'd1', thumbUrl: 't1' }, { kind: 'video', displayUrl: 'poster2', thumbUrl: 'poster2', posterUrl: 'poster2', videoUrl: 'v2' }] } as never
it('shows every picture in order, a count and one dot each', () => {
  render(<MediaCarousel snap={snap} label="Moment from Ana" />)
  expect(screen.getAllByRole('img').map((i) => i.getAttribute('src'))).toEqual(['d0', 'd1'])
  expect(screen.getByText('1 / 3')).toBeInTheDocument()
  expect(screen.getAllByTestId('carousel-dot')).toHaveLength(3)
  expect(document.querySelector('video')).toHaveAttribute('poster', 'poster2')
})
it('the count follows the scroll', () => {
  render(<MediaCarousel snap={snap} label="Moment from Ana" />)
  const strip = screen.getByTestId('carousel-strip')
  Object.defineProperty(strip, 'clientWidth', { value: 390 })
  strip.scrollLeft = 390
  fireEvent.scroll(strip)
  expect(screen.getByText('2 / 3')).toBeInTheDocument()
})
it('a clip plays once on tap; a re-render does not play it again', () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  render(<MediaCarousel snap={snap} label="Moment from Ana" />)
  fireEvent.click(screen.getByRole('button', { name: 'Play' }))
  expect(play).toHaveBeenCalledTimes(1)
  const strip = screen.getByTestId('carousel-strip')
  Object.defineProperty(strip, 'clientWidth', { value: 390 })
  strip.scrollLeft = 390
  fireEvent.scroll(strip)
  expect(screen.getByText('2 / 3')).toBeInTheDocument()
  expect(play).toHaveBeenCalledTimes(1)
  play.mockRestore()
})
it('a clip with no poster draws the dark no-poster tile', () => {
  const s = { id: 'p', by: 'a', kind: 'photo', displayUrl: 'd0', more: [{ kind: 'video', displayUrl: null, videoUrl: 'v' }] } as never
  render(<MediaCarousel snap={s} label="x" />)
  expect(document.querySelector('video')!.style.backgroundColor).not.toBe('')
})
// Reported from a phone: an 8-picture post showed ONE dot. The dots were drawn in the
// hairline colour on the hairline card, so only the active one could be seen.
it('every dot can be seen on the card: never the card colour, the active one larger', () => {
  const eight = { id: 'p', by: 'a', kind: 'photo', displayUrl: 'd0', more: Array.from({ length: 7 }, (_, i) => ({ kind: 'photo', displayUrl: `d${i + 1}` })) } as never
  render(<MediaCarousel snap={eight} label="x" />)
  const dots = screen.getAllByTestId('carousel-dot')
  expect(dots).toHaveLength(8)
  for (const d of dots) expect(d.style.backgroundColor).not.toBe('rgb(236, 236, 236)')
  expect(parseFloat(dots[0]!.style.width)).toBeGreaterThan(parseFloat(dots[1]!.style.width))
  // The count sits under the picture with the dots, never laid over a letterboxed photo's edge.
  expect(screen.getByText('1 / 8').closest('[data-testid="carousel-strip"]')).toBeNull()
  expect(screen.getByText('1 / 8').className).not.toMatch(/absolute/)
})
it('a tap on a dot goes to that picture, and each dot says which picture it is', () => {
  render(<MediaCarousel snap={snap} label="Moment from Ana" />)
  const strip = screen.getByTestId('carousel-strip')
  Object.defineProperty(strip, 'clientWidth', { value: 390 })
  const third = screen.getByRole('button', { name: 'Show picture 3 of 3' })
  expect(screen.getByRole('button', { name: 'Show picture 1 of 3' })).toHaveAttribute('aria-current', 'true')
  fireEvent.click(third)
  expect(strip.scrollLeft).toBe(780)
  expect(third).toHaveAttribute('aria-current', 'true')
  expect(screen.getByText('3 / 3')).toBeInTheDocument()
})
// A wide picture beside a tall one sits in the middle of its slide, never stuck to the top with the
// empty band below it (a report from a phone: a landscape photo in a carousel with a portrait one).
it('every slide centres its picture or clip vertically', () => {
  render(<MediaCarousel snap={snap} label="Moment from Ana" />)
  const slides = [...screen.getByTestId('carousel-strip').children] as HTMLElement[]
  expect(slides).toHaveLength(3)
  for (const s of slides) expect(s.className.split(/\s+/)).toEqual(expect.arrayContaining(['flex', 'items-center', 'justify-center']))
})
