import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { drawCameras, drawWithScreen, encodeSnap, previewUrl, snapFile } from './snap-compose.js'
import { INSET_RADIUS, containRect, coverSource, insetRect, panelLayout } from './snap-frames.js'
import type { Frame } from './dual-camera.js'
import { DEFAULT_THEME } from './theme.js'

// jsdom has no 2d context and no JPEG encoder, so both are stood in for; what is under test is
// what gets drawn where, what gets let go of, and how many times the pixels are encoded.
type Op = { op: string; args: unknown[] }
type Stub = { width: number; height: number; toBlobCalls: number; toDataUrlCalls: number }

describe('composing', () => {
  let ops: Op[]
  let canvases: Stub[]
  let encode: (cb: (b: Blob | null) => void) => void
  const created = document.createElement.bind(document)

  const frame = (width: number, height: number, name: string): Frame =>
    ({ image: name as unknown as CanvasImageSource, width, height, release: vi.fn() })

  beforeEach(() => {
    ops = []
    canvases = []
    encode = (cb) => cb(new Blob(['j'], { type: 'image/jpeg' }))
    const record = (op: string) => (...args: unknown[]) => { ops.push({ op, args }) }
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag !== 'canvas') return created(tag)
      const c: Stub & Record<string, unknown> = {
        width: 300, height: 150, toBlobCalls: 0, toDataUrlCalls: 0,
        getContext: () => ({
          drawImage: record('drawImage'), roundRect: record('roundRect'), rect: record('rect'),
          beginPath: record('beginPath'), clip: record('clip'), save: record('save'),
          translate: record('translate'), scale: record('scale'),
          restore: record('restore'), stroke: record('stroke'), fillRect: record('fillRect'),
          set fillStyle(v: string) { ops.push({ op: 'fillStyle', args: [v] }) },
          set imageSmoothingQuality(_v: string) { /* a hint, nothing to assert */ },
          set lineWidth(v: number) { ops.push({ op: 'lineWidth', args: [v] }) },
          set strokeStyle(v: string) { ops.push({ op: 'strokeStyle', args: [v] }) },
        }),
        toBlob: (cb: (b: Blob | null) => void) => { c.toBlobCalls++; encode(cb) },
        toDataURL: () => { c.toDataUrlCalls++; return 'data:image/jpeg;base64,p' },
      }
      canvases.push(c as unknown as Stub)
      return c
    }) as typeof document.createElement)
  })
  afterEach(() => vi.restoreAllMocks())

  it('draws the cameras onto a canvas and encodes nothing yet', () => {
    const back = frame(1080, 1920, 'back')
    const front = frame(1280, 720, 'front')
    const canvas = drawCameras({ back, front })
    expect(canvases[0]).toEqual(expect.objectContaining({ width: 1080, height: 1920, toBlobCalls: 0 }))
    const draw = ops.filter((o) => o.op === 'drawImage')
    const from = coverSource({ width: 1080, height: 1920 }, { width: 1080, height: 1920 })
    expect(draw[0].args).toEqual(['back', from.x, from.y, from.width, from.height, 0, 0, 1080, 1920])
    // The selfie was taken sideways (1280x720), so its box is sideways too, never cropped to portrait.
    const box = insetRect({ width: 1080, height: 1920 }, { width: 1280, height: 720 })
    expect(box.width).toBeGreaterThan(box.height)
    expect(ops.filter((o) => o.op === 'roundRect')[0].args)
      .toEqual([box.x, box.y, box.width, box.height, Math.round(box.width * INSET_RADIUS)])
    expect(back.release).toHaveBeenCalledTimes(1)
    expect(front.release).toHaveBeenCalledTimes(1)
    expect(canvas).toBe(canvases[0] as unknown as HTMLCanvasElement)
  })

  it('draws the selfie mirrored, the way it looked on screen before the shutter', () => {
    drawCameras({ back: frame(1080, 1920, 'back'), front: frame(720, 1280, 'front') })
    const box = insetRect({ width: 1080, height: 1920 }, { width: 720, height: 1280 })
    const i = ops.findIndex((o) => o.op === 'drawImage' && o.args[0] === 'front')
    const before = ops.slice(0, i).map((o) => [o.op, ...o.args])
    expect(before).toContainEqual(['translate', box.x * 2 + box.width, 0])
    expect(before).toContainEqual(['scale', -1, 1])
  })

  it('edges the selfie in the colour it is given, the theme\'s bg where the camera renders', () => {
    drawCameras({ back: frame(1080, 1920, 'back'), front: frame(720, 1280, 'front') }, '#0f0e0d')
    expect(ops.filter((o) => o.op === 'strokeStyle').map((o) => o.args[0])).toEqual(['#0f0e0d'])
  })

  it('edges the selfie in the default bg when no colour is given', () => {
    drawCameras({ back: frame(1080, 1920, 'back'), front: frame(720, 1280, 'front') })
    expect(ops.filter((o) => o.op === 'strokeStyle').map((o) => o.args[0])).toEqual([DEFAULT_THEME.bg])
  })

  it('draws the back frame alone when there is no selfie', () => {
    drawCameras({ back: frame(1080, 1920, 'back'), front: null })
    expect(ops.filter((o) => o.op === 'drawImage')).toHaveLength(1)
    expect(ops.some((o) => o.op === 'clip')).toBe(false)
  })

  it('lays a screenshot beside the CAMERA CANVAS, so those pixels are never re-encoded', () => {
    const cameras = drawCameras({ back: frame(1080, 1920, 'back'), front: null })
    const encodesBefore = canvases[0].toBlobCalls
    ops.length = 0
    const screen = frame(1170, 2532, 'screen')
    drawWithScreen(cameras, screen)
    const panels = panelLayout({ width: 1080, height: 1920 }, { width: 1170, height: 2532 })
    expect(canvases[1]).toEqual(expect.objectContaining({ width: panels.frame.width, height: panels.frame.height }))
    const draws = ops.filter((o) => o.op === 'drawImage')
    expect(draws).toHaveLength(2)
    // The camera canvas itself is the source, not a jpeg decoded back from one.
    // Whole canvas in, whole panel out: a source rect of anything else silently crops the cameras.
    expect(draws[0].args).toEqual([cameras, 0, 0, 1080, 1920,
      panels.camera.x, panels.camera.y, panels.camera.width, panels.camera.height])
    // The whole screenshot, every edge of it, into the panel shaped like it.
    const into = containRect({ width: 1170, height: 2532 }, panels.screenshot)
    expect(draws[1].args).toEqual(['screen', 0, 0, 1170, 2532, into.x, into.y, into.width, into.height])
    expect(screen.release).toHaveBeenCalledTimes(1)
    expect(canvases[0].toBlobCalls).toBe(encodesBefore)
  })

  it('draws a landscape desktop screenshot whole, never cropped to the photo\'s portrait shape', () => {
    const cameras = drawCameras({ back: frame(1080, 1920, 'back'), front: null })
    ops.length = 0
    drawWithScreen(cameras, frame(2880, 1620, 'screen'), '#123456')
    const shot = ops.filter((o) => o.op === 'drawImage')[1]
    // Source rect is the whole screenshot.
    expect(shot.args.slice(0, 5)).toEqual(['screen', 0, 0, 2880, 1620])
    // Destination keeps 16:9.
    const [w, h] = [shot.args[7] as number, shot.args[8] as number]
    expect(Math.abs(w / h / (16 / 9) - 1)).toBeLessThan(0.02)
    // And it is stacked under the photo at the photo's full width, not squeezed beside it.
    expect(w).toBe(canvases[1].width)
  })

  it('encodes the pixels exactly once, when the snap is finally taken', async () => {
    const cameras = drawCameras({ back: frame(1080, 1920, 'back'), front: null })
    const out = await encodeSnap(cameras)
    expect(out.type).toBe('image/jpeg')
    expect(canvases[0].toBlobCalls).toBe(1)
  })

  it('reports an encode that produced nothing rather than sending an empty snap', async () => {
    const cameras = drawCameras({ back: frame(1080, 1920, 'back'), front: null })
    encode = (cb) => cb(null)
    await expect(encodeSnap(cameras)).rejects.toThrow('encode failed')
  })

  it('previews from the same canvas without touching the pixels that get sent', () => {
    const cameras = drawCameras({ back: frame(1080, 1920, 'back'), front: null })
    expect(previewUrl(cameras)).toBe('data:image/jpeg;base64,p')
    expect(canvases[0].toBlobCalls).toBe(0)
  })
})

describe('snapFile', () => {
  it('names the composed bytes as a jpeg the snap path already knows how to send', () => {
    const file = snapFile(new Blob(['j'], { type: 'image/jpeg' }))
    expect(file.type).toBe('image/jpeg')
    expect(file.name).toMatch(/\.jpg$/)
    expect(file.lastModified).toBeGreaterThan(0)
  })
})
