import { render } from '@testing-library/react'
import { PickedPreview } from './picked-preview'

const photo = (name = 'snap.jpg') => ({ id: 'a', file: new File(['x'], name, { type: 'image/jpeg' }), src: 'blob:fixture' })

// The one-picture preview in the New snap sheet is a square. A composed snap with a screenshot
// can be any shape (a landscape capture stacked under a photo is tall, a phone screenshot beside
// one is wide), and cover-cropping it to the square hid half of what was about to be sent.
it('shows the whole picture when asked to contain, so a tall or wide composite is not cropped', () => {
  const { container } = render(<PickedPreview photo={photo()} fit="contain" />)
  const img = container.querySelector('img')!
  expect(img.className).toContain('object-contain')
  expect(img.className).not.toContain('object-cover')
})

it('fills its tile by default, for the row of small picked thumbnails', () => {
  const { container } = render(<PickedPreview photo={photo()} />)
  expect(container.querySelector('img')!.className).toContain('object-cover')
})
