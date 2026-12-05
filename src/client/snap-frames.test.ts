import { describe, expect, it } from 'vitest'
import { INSET_MARGIN, INSET_SHARE, containRect, coverSource, frameSize, insetRect, panelLayout, type Size } from './snap-frames.js'

describe('frameSize', () => {
  it('keeps a frame the camera already fits inside the upload cap', () => {
    expect(frameSize({ width: 1080, height: 1920 })).toEqual({ width: 1080, height: 1920 })
  })

  it('caps the long edge like every other upload, keeping the aspect', () => {
    expect(frameSize({ width: 6000, height: 4000 })).toEqual({ width: 4096, height: 2731 })
  })
})

describe('insetRect', () => {
  it('sits top-left, sized off the short edge so a portrait and a landscape frame agree', () => {
    const portrait = insetRect({ width: 1080, height: 1920 })
    const landscape = insetRect({ width: 1920, height: 1080 })
    expect(portrait.width).toBe(landscape.width)
    expect(portrait.height).toBe(landscape.height)
    expect(portrait.width).toBe(Math.round(1080 * INSET_SHARE))
    expect(portrait.x).toBe(Math.round(1080 * INSET_MARGIN))
    expect(portrait.y).toBe(portrait.x)
  })

  it('takes the selfie\'s own shape: a selfie taken sideways sits sideways, the same size turned', () => {
    const upright = insetRect({ width: 1920, height: 1080 })
    const sideways = insetRect({ width: 1920, height: 1080 }, { width: 1280, height: 720 })
    expect(sideways.width).toBe(upright.height)
    expect(sideways.height).toBe(upright.width)
    expect(insetRect({ width: 1920, height: 1080 }, { width: 720, height: 1280 })).toEqual(upright)
  })

  it('is portrait, taller than it is wide', () => {
    const r = insetRect({ width: 1080, height: 1920 })
    expect(r.height).toBeGreaterThan(r.width)
  })

  it('leaves the inset inside the frame even when the frame is tiny', () => {
    const r = insetRect({ width: 240, height: 180 })
    expect(r.x + r.width).toBeLessThanOrEqual(240)
    expect(r.y + r.height).toBeLessThanOrEqual(180)
  })
})

describe('coverSource', () => {
  it('takes the whole source when the aspects already agree', () => {
    expect(coverSource({ width: 1200, height: 1600 }, { width: 300, height: 400 }))
      .toEqual({ x: 0, y: 0, width: 1200, height: 1600 })
  })

  it('crops the sides of a source wider than the destination, evenly', () => {
    // 1600x900 into a 3:4 hole: keep 675 wide, centred.
    expect(coverSource({ width: 1600, height: 900 }, { width: 300, height: 400 }))
      .toEqual({ x: 463, y: 0, width: 675, height: 900 })
  })

  it('crops the top and bottom of a source taller than the destination, evenly', () => {
    // 900x1600 into a square: keep 900 tall, centred.
    expect(coverSource({ width: 900, height: 1600 }, { width: 400, height: 400 }))
      .toEqual({ x: 0, y: 350, width: 900, height: 900 })
  })
})

describe('panelLayout', () => {
  it('puts two tall panels side by side, so a portrait screenshot fits its own', () => {
    const l = panelLayout({ width: 1080, height: 1920 })
    expect(l.frame).toEqual({ width: 2160, height: 1920 })
    expect(l.camera).toEqual({ x: 0, y: 0, width: 1080, height: 1920 })
    expect(l.screenshot).toEqual({ x: 1080, y: 0, width: 1080, height: 1920 })
  })

  it('stacks two wide panels, because side by side would crush both', () => {
    const l = panelLayout({ width: 1920, height: 1080 })
    expect(l.frame).toEqual({ width: 1920, height: 2160 })
    expect(l.camera).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
    expect(l.screenshot).toEqual({ x: 0, y: 1080, width: 1920, height: 1080 })
  })

  it('stacks a square pair, which shows both bigger on a phone than a 2:1 strip', () => {
    const l = panelLayout({ width: 1000, height: 1000 })
    expect(l.frame).toEqual({ width: 1000, height: 2000 })
    expect(l.screenshot.y).toBe(1000)
  })

  it('caps the doubled frame like every other upload', () => {
    const l = panelLayout({ width: 3000, height: 4000 })
    expect(Math.max(l.frame.width, l.frame.height)).toBeLessThanOrEqual(4096)
  })
})

// A screenshot of ANY shape must look right in the snap, not only one the shape of a phone
// screenshot: the panel follows the screenshot, never the camera.
describe('panelLayout with a screenshot of any shape', () => {
  const ratio = (s: Size) => s.width / s.height
  const cameras: Record<string, Size> = {
    'portrait 3:4 photo': { width: 3024, height: 4032 },
    'landscape 4:3 photo': { width: 4032, height: 3024 },
    'portrait 9:16 photo': { width: 1080, height: 1920 },
  }
  const screens: Record<string, Size> = {
    'iPhone 9:19.5': { width: 1179, height: 2556 },
    'desktop 16:9': { width: 2880, height: 1620 },
    'square 1:1': { width: 1200, height: 1200 },
    'iPad 3:4': { width: 1668, height: 2224 },
    'panorama 4:1': { width: 4000, height: 1000 },
    'long scroll 1:4': { width: 1000, height: 4000 },
    'tiny 3:2': { width: 120, height: 80 },
    'huge 16:10': { width: 6016, height: 3760 },
  }
  for (const [cn, camera] of Object.entries(cameras)) {
    for (const [sn, screen] of Object.entries(screens)) {
      it(`${sn} beside a ${cn}: both whole, nothing cropped or stretched`, () => {
        const l = panelLayout(camera, screen)
        // The screenshot panel has the screenshot's own shape, so drawn whole it fills it.
        expect(Math.abs(ratio(l.screenshot) / ratio(screen) - 1)).toBeLessThan(0.02)
        // The camera panel keeps the camera's shape, so the selfie corner is never cut.
        expect(Math.abs(ratio(l.camera) / ratio(camera) - 1)).toBeLessThan(0.02)
        // The two panels tile the frame exactly, along one seam.
        expect(l.camera.width * l.camera.height + l.screenshot.width * l.screenshot.height)
          .toBe(l.frame.width * l.frame.height)
        expect(Math.max(l.frame.width, l.frame.height)).toBeLessThanOrEqual(4096)
        // Shown whole on a 375px-wide phone (70dvh tall), the screenshot is never a sliver.
        const scale = Math.min(375 / l.frame.width, 568 / l.frame.height)
        expect(Math.max(l.screenshot.width, l.screenshot.height) * scale).toBeGreaterThan(150)
      })
    }
  }

  it('stacks a landscape desktop screenshot under a portrait photo rather than cropping it to portrait', () => {
    const l = panelLayout({ width: 3024, height: 4032 }, { width: 2880, height: 1620 })
    expect(l.screenshot.y).toBe(l.camera.height)
    expect(l.screenshot.width).toBe(l.frame.width)
  })

  it('keeps a phone screenshot side by side with a portrait photo', () => {
    const l = panelLayout({ width: 3024, height: 4032 }, { width: 1179, height: 2556 })
    expect(l.screenshot.x).toBe(l.camera.width)
    expect(l.screenshot.height).toBe(l.frame.height)
  })
})

describe('containRect', () => {
  it('fits a wide source inside a box whole, centred', () => {
    expect(containRect({ width: 1600, height: 900 }, { x: 10, y: 20, width: 400, height: 400 }))
      .toEqual({ x: 10, y: 108, width: 400, height: 225 })
  })

  it('fills the box exactly when the aspects agree', () => {
    expect(containRect({ width: 100, height: 400 }, { x: 0, y: 0, width: 300, height: 1200 }))
      .toEqual({ x: 0, y: 0, width: 300, height: 1200 })
  })
})
