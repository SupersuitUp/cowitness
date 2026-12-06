import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'

// jsdom cannot decode video: metadata and the poster frame are stubbed, the rest is real.
vi.mock('./video-meta.js', async (orig) => ({
  ...(await orig<typeof import('./video-meta.js')>()),
  readVideoMeta: vi.fn(async () => ({ durationSec: 30, width: 3840, height: 2160 })),
  capturePoster: vi.fn(async () => new Blob(['poster'], { type: 'image/jpeg' })),
}))
vi.mock('./config.js', () => ({ clientConfig: () => ({ apiBase: '/api/x/snaps', uploadUrls: { photo: '/api/x/photos/upload-url', video: '/api/x/videos/upload-url' } }) }))

import { sendVideoBytes } from './upload.js'
import type { ShrinkResult } from './shrink-video.js'

type Call = { url: string; method: string; body?: unknown }
let calls: Call[]
let progress: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null }

class FakeXHR {
  upload = { onprogress: null as ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  status = 200
  private req = { method: '', url: '' }
  open(method: string, url: string) { this.req = { method, url } }
  setRequestHeader() {}
  send(body: unknown) {
    calls.push({ ...this.req, body }); progress = this.upload
    setTimeout(() => { this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 2 }); this.onload?.() }, 0)
  }
}

beforeEach(() => {
  calls = []
  vi.stubGlobal('XMLHttpRequest', FakeXHR)
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body })
    if (url === '/api/x/videos/upload-url') {
      return new Response(JSON.stringify({ photoId: 'v1', videoUrl: 'https://put/v1', posterUrl: 'https://put/poster', requiredHeaders: { video: {}, poster: {} } }))
    }
    return new Response('{}')
  }))
})
afterEach(() => vi.unstubAllGlobals())

const MB = 1_000_000
const phoneClip = () => {
  const f = new File(['moov'], 'IMG_0001.MOV', { type: 'video/quicktime', lastModified: 1_790_000_000_000 })
  Object.defineProperty(f, 'size', { value: 84 * MB })
  return f
}

describe('sendVideoBytes shrinks on the phone first', () => {
  it('asks for a ticket for the small MP4 and puts the small file, not the original', async () => {
    const small = new File(['small'], 'IMG_0001.mp4', { type: 'video/mp4' })
    const shrink = vi.fn(async (): Promise<ShrinkResult> => ({ file: small, shrunk: true, meta: { durationSec: 30.02, width: 1920, height: 1080 } }))
    const sent = await sendVideoBytes(phoneClip(), { shrink })
    expect(shrink).toHaveBeenCalledWith(expect.any(File), { durationSec: 30, width: 3840, height: 2160 }, expect.anything())
    expect(calls[0]).toEqual({ url: '/api/x/videos/upload-url', method: 'POST', body: { contentType: 'video/mp4', size: small.size } })
    expect(calls[1]).toEqual({ url: 'https://put/v1', method: 'PUT', body: small })
    // The post is filed with the copy's own shape.
    expect(sent).toEqual({ photoId: 'v1', meta: { durationSec: 30.02, width: 1920, height: 1080 } })
  })

  it('sends the phone\'s own file when the copy is not made', async () => {
    const clip = phoneClip()
    const shrink = vi.fn(async (f: File): Promise<ShrinkResult> => ({ file: f, shrunk: false, reason: 'unsupported' }))
    const sent = await sendVideoBytes(clip, { shrink })
    expect(calls[0].body).toEqual({ contentType: 'video/quicktime', size: 84 * MB })
    expect(calls[1].body).toBe(clip)
    expect(sent.meta).toEqual({ durationSec: 30, width: 3840, height: 2160 })
  })

  it('counts the shrinking as the first part of the progress', async () => {
    const seen: number[] = []
    const small = new File(['small'], 'IMG_0001.mp4', { type: 'video/mp4' })
    const shrink = vi.fn(async (_f: File, _m: unknown, o: { onProgress?(p: number): void }): Promise<ShrinkResult> => {
      o.onProgress?.(1)
      return { file: small, shrunk: true, meta: { durationSec: 30, width: 1920, height: 1080 } }
    })
    await sendVideoBytes(phoneClip(), { shrink, onProgress: (p) => seen.push(p) })
    expect(seen[0]).toBeCloseTo(0.3)
    expect(seen[seen.length - 1]).toBeCloseTo(0.65)
    expect(progress).toBeTruthy()
  })
})
