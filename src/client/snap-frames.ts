import { fitWithin } from './reencode.js'

/** How much of the frame's short edge the selfie takes. */
export const INSET_SHARE = 0.28
/** How far the selfie sits from the top-left corner, also as a share of the short edge. */
export const INSET_MARGIN = 0.04
/** The selfie box's shape, width over height, when the selfie was taken upright. A selfie taken
 * sideways gets the same box turned, so it is never cropped back to portrait. */
export const INSET_ASPECT = 3 / 4
/** The selfie's corner rounding, as a share of its width. */
export const INSET_RADIUS = 0.08

export interface Size { width: number; height: number }
export interface Rect { x: number; y: number; width: number; height: number }

// The composed snap is the back camera's own frame, capped exactly as any other upload is.
export function frameSize(back: Size): Size {
  return fitWithin(back.width, back.height)
}

// Where the selfie sits. Sized off the SHORT edge, so a frame the phone hands over landscape
// and the same frame portrait put the same-looking selfie in the corner; sizing off the width
// would make it swell whenever the phone was turned.
export function insetRect(frame: Size, selfie?: Size): Rect {
  const short = Math.min(frame.width, frame.height)
  const across = Math.max(1, Math.round(short * INSET_SHARE))
  const along = Math.max(1, Math.round(across / INSET_ASPECT))
  const margin = Math.round(short * INSET_MARGIN)
  const sideways = !!selfie && selfie.width > selfie.height
  return { x: margin, y: margin, width: sideways ? along : across, height: sideways ? across : along }
}

// The part of a source to draw so it fills a hole of a different shape without stretching
// anybody's face: the overhanging edge is cropped, evenly, so the middle stays the middle.
export function coverSource(source: Size, dest: Size): Rect {
  const sourceAspect = source.width / source.height
  const destAspect = dest.width / dest.height
  if (sourceAspect > destAspect) {
    const width = Math.round(source.height * destAspect)
    return { x: Math.round((source.width - width) / 2), y: 0, width, height: source.height }
  }
  const height = Math.round(source.width / destAspect)
  return { x: 0, y: Math.round((source.height - height) / 2), width: source.width, height }
}

/** The composed frame and the two panels inside it, when a screenshot is part of the snap. */
export interface Panels { frame: Size; camera: Rect; screenshot: Rect }

/** The box a snap is looked at in: a phone's width by the 70dvh the feed and detail allow, about 2:3. */
export const VIEW_ASPECT = 2 / 3

// How much of a 2:3 viewing box a frame of this shape fills when shown whole (object-contain).
function viewFill(frame: Size): number {
  const aspect = frame.width / frame.height
  return aspect > VIEW_ASPECT ? VIEW_ASPECT / aspect : aspect / VIEW_ASPECT
}

// A screenshot shrunk into a corner is unreadable, and it is the densest of the three pictures,
// so with one in the snap the composite stops being a photo with corners and becomes two panels.
//
// EACH PANEL KEEPS ITS OWN PICTURE'S SHAPE. The screenshot panel used to copy the camera's
// shape and the screenshot was cover-cropped into it, which only looked right for a phone
// screenshot beside a phone photo: a landscape desktop screenshot lost two thirds of its width,
// and a square or a panorama lost its edges. Now the panels meet along one shared edge (side by
// side share a height, stacked share a width) and the screenshot panel is the screenshot's own
// aspect, so nothing in it is cut away whatever device it came from.
//
// Which seam is the one that shows both pictures biggest on a phone: the arrangement whose
// composed frame fills more of a 2:3 viewing box. A tall screenshot beside a tall photo goes
// side by side; a wide screenshot, or any screenshot with a wide photo, stacks.
export function panelLayout(camera: Size, screen: Size = camera): Panels {
  const sa = screen.width / screen.height
  const beside: Size = { width: camera.width + camera.height * sa, height: camera.height }
  const stacked: Size = { width: camera.width, height: camera.height + camera.width / sa }
  const sideBySide = viewFill(beside) >= viewFill(stacked)
  const raw = sideBySide ? beside : stacked
  const frame = fitWithin(Math.max(2, Math.round(raw.width)), Math.max(2, Math.round(raw.height)))
  if (sideBySide) {
    const camWidth = Math.min(frame.width - 1, Math.max(1, Math.round(camera.width * frame.height / camera.height)))
    return {
      frame,
      camera: { x: 0, y: 0, width: camWidth, height: frame.height },
      screenshot: { x: camWidth, y: 0, width: frame.width - camWidth, height: frame.height },
    }
  }
  const camHeight = Math.min(frame.height - 1, Math.max(1, Math.round(camera.height * frame.width / camera.width)))
  return {
    frame,
    camera: { x: 0, y: 0, width: frame.width, height: camHeight },
    screenshot: { x: 0, y: camHeight, width: frame.width, height: frame.height - camHeight },
  }
}

// Where a source lands inside a box when shown WHOLE: as large as fits, centred, the aspect kept.
// Used for the screenshot, whose every edge may be the part that matters (a timestamp, a total).
export function containRect(source: Size, box: Rect): Rect {
  const scale = Math.min(box.width / source.width, box.height / source.height)
  const width = Math.max(1, Math.round(source.width * scale))
  const height = Math.max(1, Math.round(source.height * scale))
  return {
    x: box.x + Math.round((box.width - width) / 2),
    y: box.y + Math.round((box.height - height) / 2),
    width,
    height,
  }
}
