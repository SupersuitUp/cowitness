// Pure HLS playlist rewriting: no storage access, no async. A level playlist names its own
// media file twice — once in #EXT-X-MAP's URI attribute, once per segment line — and both
// name the exact same object, so `signedFor` is called at most once per distinct file name.

// Matches only the four rendition/master playlist names ffmpeg's transcode writes, never a
// media segment (`<level>.m4s`) or anything else.
export const LEVEL_PLAYLIST = /^(master|medium|high|low)\.m3u8$/

const MAP_URI_RE = /(#EXT-X-MAP:URI=")([^"]*)(")/

// Replaces every reference to a media file (the #EXT-X-MAP URI attribute and every bare
// segment line) with a signed URL for that file, leaving every tag, attribute, and byte
// range untouched. `signedFor` is given just the file name (e.g. "medium.m4s"), never a path.
export function rewriteMedia(text: string, signedFor: (name: string) => string): string {
  const cache = new Map<string, string>()
  const signed = (name: string): string => {
    const cached = cache.get(name)
    if (cached !== undefined) return cached
    const url = signedFor(name)
    cache.set(name, url)
    return url
  }
  const lines = text.split('\n')
  const out = lines.map((line) => {
    const mapMatch = MAP_URI_RE.exec(line)
    if (mapMatch) {
      const [full, open, name, close] = mapMatch
      return line.slice(0, mapMatch.index) + open + signed(name) + close + line.slice(mapMatch.index + full.length)
    }
    const trimmed = line.trim()
    // Any non-empty, non-tag line in an HLS playlist is a URI reference.
    if (trimmed && !trimmed.startsWith('#')) return signed(trimmed)
    return line
  })
  return out.join('\n')
}
