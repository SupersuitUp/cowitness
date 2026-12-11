import { describe, expect, it } from 'vitest'
import { pickSource } from './stream-source.js'

describe('pickSource', () => {
  it('plays native when the video element can play HLS itself (Safari/iOS)', () => {
    expect(pickSource({
      streamUrl: '/api/us/stream/p1/master.m3u8', videoUrl: 'https://video/p1.mp4',
      canPlayHlsNatively: true, hlsSupported: true,
    })).toEqual({ kind: 'native', url: '/api/us/stream/p1/master.m3u8' })
  })

  it('plays via hls.js when native HLS is unavailable but hls.js is supported', () => {
    expect(pickSource({
      streamUrl: '/api/us/stream/p1/master.m3u8', videoUrl: 'https://video/p1.mp4',
      canPlayHlsNatively: false, hlsSupported: true,
    })).toEqual({ kind: 'hlsjs', url: '/api/us/stream/p1/master.m3u8' })
  })

  it('falls back to the mp4 when there is a stream but neither native nor hls.js can play it', () => {
    expect(pickSource({
      streamUrl: '/api/us/stream/p1/master.m3u8', videoUrl: 'https://video/p1.mp4',
      canPlayHlsNatively: false, hlsSupported: false,
    })).toEqual({ kind: 'mp4', url: 'https://video/p1.mp4' })
  })

  it('plays the mp4 when the video has no stream at all', () => {
    expect(pickSource({
      videoUrl: 'https://video/p1.mp4', canPlayHlsNatively: true, hlsSupported: true,
    })).toEqual({ kind: 'mp4', url: 'https://video/p1.mp4' })
  })
})
