import { describe, expect, it, vi } from 'vitest'
import { planShrink, shrinkVideo, webCodecsEngine, SHRINK_KEEP_RATIO, type ShrinkEngine } from './shrink-video.js'

const MB = 1_000_000
const sized = (bytes: number, name = 'IMG_0001.MOV', type = 'video/quicktime') => {
  const f = new File(['x'], name, { type, lastModified: 1_790_000_000_000 })
  Object.defineProperty(f, 'size', { value: bytes })
  return f
}
const blob = (bytes: number) => {
  const b = new Blob(['y'], { type: 'video/mp4' })
  Object.defineProperty(b, 'size', { value: bytes })
  return b
}
// An iPhone's 4K clip: 30 s at about 22 Mbps.
const fourK = { durationSec: 30, width: 3840, height: 2160 }

describe('planShrink', () => {
  it('brings a 4K clip down to 1920 on the long edge, in its own orientation', () => {
    expect(planShrink(fourK, 84 * MB)).toEqual({ shrink: true, width: 1920, height: 1080 })
    expect(planShrink({ durationSec: 30, width: 2160, height: 3840 }, 84 * MB)).toEqual({ shrink: true, width: 1080, height: 1920 })
  })

  it('keeps a 1080p clip at its size, and still shrinks its bytes', () => {
    expect(planShrink({ durationSec: 30, width: 1920, height: 1080 }, 31 * MB)).toEqual({ shrink: true, width: 1920, height: 1080 })
  })

  it('leaves a clip that is already small as it is', () => {
    // 10 s of 720p at 2 Mbps: the small copy would save almost nothing.
    expect(planShrink({ durationSec: 10, width: 1280, height: 720 }, 2.6 * MB)).toEqual({ shrink: false, reason: 'already-small' })
  })

  it('gives the encoder even dimensions', () => {
    const p = planShrink({ durationSec: 30, width: 3841, height: 2161 }, 84 * MB)
    expect(p.shrink && p.width % 2 === 0 && p.height % 2 === 0).toBe(true)
  })
})

describe('shrinkVideo', () => {
  const read = (durationSec = 30.02) => vi.fn(async () => ({ durationSec, width: 1920, height: 1080 }))

  it('sends the small H.264 copy when it is checked and clearly smaller', async () => {
    const engine = vi.fn<ShrinkEngine>(async () => blob(14 * MB))
    const original = sized(84 * MB)
    const r = await shrinkVideo(original, fourK, { engine, readMeta: read() })
    expect(engine).toHaveBeenCalledWith(original, { width: 1920, height: 1080, videoBps: 3_500_000, maxFps: 30 }, undefined)
    expect(r.shrunk).toBe(true)
    expect(r.file.type).toBe('video/mp4')
    expect(r.file.name).toBe('IMG_0001.mp4')
    expect(r.file.size).toBe(1)
    // When it was filmed still sorts the post among that day's.
    expect(r.file.lastModified).toBe(original.lastModified)
    expect(r.meta).toEqual({ durationSec: 30.02, width: 1920, height: 1080 })
  })

  it('passes the encoder\'s progress through', async () => {
    const seen: number[] = []
    const engine: ShrinkEngine = async (_f, _t, onProgress) => { onProgress?.(0.5); onProgress?.(1); return blob(14 * MB) }
    await shrinkVideo(sized(84 * MB), fourK, { engine, readMeta: read(), onProgress: (p) => seen.push(p) })
    expect(seen).toEqual([0.5, 1])
  })

  it('sends the original when the browser cannot make the copy', async () => {
    const original = sized(84 * MB)
    const r = await shrinkVideo(original, fourK, { engine: async () => null, readMeta: read() })
    expect(r).toEqual({ file: original, shrunk: false, reason: 'unsupported' })
  })

  it('sends the original when making the copy fails partway', async () => {
    const original = sized(84 * MB)
    const r = await shrinkVideo(original, fourK, { engine: async () => { throw new Error('encoder died') }, readMeta: read() })
    expect(r).toEqual({ file: original, shrunk: false, reason: 'failed' })
  })

  it('sends the original when the copy does not run as long', async () => {
    const original = sized(84 * MB)
    const r = await shrinkVideo(original, fourK, { engine: async () => blob(14 * MB), readMeta: read(12) })
    expect(r).toEqual({ file: original, shrunk: false, reason: 'mismatch' })
  })

  it('sends the original when the copy will not play', async () => {
    const original = sized(84 * MB)
    const r = await shrinkVideo(original, fourK, { engine: async () => blob(14 * MB), readMeta: async () => null })
    expect(r).toEqual({ file: original, shrunk: false, reason: 'mismatch' })
  })

  it('sends the original when the copy saves too little', async () => {
    const original = sized(84 * MB)
    const r = await shrinkVideo(original, fourK, { engine: async () => blob(84 * MB * SHRINK_KEEP_RATIO + 1), readMeta: read() })
    expect(r).toEqual({ file: original, shrunk: false, reason: 'not-smaller' })
  })

  it('never starts the encoder for a clip that is already small', async () => {
    const engine = vi.fn<ShrinkEngine>(async () => blob(1))
    const original = sized(2.6 * MB)
    const r = await shrinkVideo(original, { durationSec: 10, width: 1280, height: 720 }, { engine })
    expect(engine).not.toHaveBeenCalled()
    expect(r).toEqual({ file: original, shrunk: false, reason: 'already-small' })
  })
})

describe('webCodecsEngine', () => {
  it('makes no copy in a browser without WebCodecs', async () => {
    expect(typeof VideoEncoder).toBe('undefined')
    expect(await webCodecsEngine(sized(84 * MB), { width: 1920, height: 1080, videoBps: 3_500_000, maxFps: 30 })).toBeNull()
  })
})
