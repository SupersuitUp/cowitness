// A picture in the server's own HTML starts to load before the page wakes. One that fails in that gap is never heard: the
// error event is over before anyone listens. As the picture's `ref`, this asks for it once more when the page wakes, so the
// error comes again and the screen can say that the picture did not load. A picture that loaded, or is on its way, is left.
export function askAgainIfMissed(img: HTMLImageElement | null): void {
  const src = img?.getAttribute('src')
  if (img && src && img.complete && img.naturalWidth === 0) img.src = src
}
