import { describe, it, expect } from 'vitest'
import { rewriteMedia, LEVEL_PLAYLIST } from './hls.js'

const MEDIA_PLAYLIST = `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-PLAYLIST-TYPE:VOD
#EXT-X-MAP:URI="medium.m4s",BYTERANGE="1345@0"
#EXTINF:6.033333,
#EXT-X-BYTERANGE:977312@1345
medium.m4s
#EXTINF:6.000000,
#EXT-X-BYTERANGE:965577@978657
medium.m4s
#EXT-X-ENDLIST
`

describe('LEVEL_PLAYLIST', () => {
  it('matches the four rendition/master playlist names', () => {
    for (const name of ['master.m3u8', 'medium.m3u8', 'high.m3u8', 'low.m3u8']) {
      expect(LEVEL_PLAYLIST.test(name)).toBe(true)
    }
  })

  it('does not match a media segment or anything else', () => {
    for (const name of ['medium.m4s', 'chapter-1.jpg', 'master.m3u9', 'x.m3u8']) {
      expect(LEVEL_PLAYLIST.test(name)).toBe(false)
    }
  })
})

describe('rewriteMedia', () => {
  const signedUrlFor = (name: string) => `https://storage.example/${name}?X-Goog-Signature=abc%2F123&X-Goog-Expires=21600&a=b`

  it('replaces both the MAP URI and every segment URI with the signed url', () => {
    const out = rewriteMedia(MEDIA_PLAYLIST, signedUrlFor)
    const signed = signedUrlFor('medium.m4s')
    const lines = out.split('\n')
    expect(lines[5]).toBe(`#EXT-X-MAP:URI="${signed}",BYTERANGE="1345@0"`)
    expect(lines[8]).toBe(signed)
    expect(lines[11]).toBe(signed)
  })

  it('leaves every other tag and every byte range untouched', () => {
    const out = rewriteMedia(MEDIA_PLAYLIST, signedUrlFor)
    const lines = out.split('\n')
    expect(lines[0]).toBe('#EXTM3U')
    expect(lines[1]).toBe('#EXT-X-VERSION:7')
    expect(lines[2]).toBe('#EXT-X-TARGETDURATION:6')
    expect(lines[3]).toBe('#EXT-X-MEDIA-SEQUENCE:0')
    expect(lines[4]).toBe('#EXT-X-PLAYLIST-TYPE:VOD')
    expect(lines[6]).toBe('#EXTINF:6.033333,')
    expect(lines[7]).toBe('#EXT-X-BYTERANGE:977312@1345')
    expect(lines[9]).toBe('#EXTINF:6.000000,')
    expect(lines[10]).toBe('#EXT-X-BYTERANGE:965577@978657')
    expect(lines[12]).toBe('#EXT-X-ENDLIST')
  })

  it('signs each distinct file once, even though it is referenced three times', () => {
    let calls = 0
    rewriteMedia(MEDIA_PLAYLIST, (name) => {
      calls += 1
      return `https://storage.example/${name}`
    })
    expect(calls).toBe(1)
  })

  it('produces a validly quoted MAP attribute even though the signed url contains & % and =', () => {
    const out = rewriteMedia(MEDIA_PLAYLIST, signedUrlFor)
    const mapLine = out.split('\n')[5]
    expect(mapLine).toBe(
      '#EXT-X-MAP:URI="https://storage.example/medium.m4s?X-Goog-Signature=abc%2F123&X-Goog-Expires=21600&a=b",BYTERANGE="1345@0"',
    )
    // Exactly two double quotes bracket the URI, and the closing BYTERANGE attribute survives.
    expect(mapLine.match(/"/g)?.length).toBe(4)
  })

  it('rewrites a master playlist that only names variant playlists, not media files', () => {
    const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nmedium.m3u8\n'
    const out = rewriteMedia(master, (name) => `https://signed/${name}`)
    expect(out).toBe('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nhttps://signed/medium.m3u8\n')
  })
})
