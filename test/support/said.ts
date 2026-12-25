// What an element says in words, without the faces drawn beside names: a face is a picture of the person named next to
// it (hidden from a screen reader), and its letters are not part of the sentence.
export function said(el: Element): string {
  const copy = el.cloneNode(true) as Element
  for (const face of copy.querySelectorAll('.ss-face')) face.remove()
  return copy.textContent ?? ''
}
