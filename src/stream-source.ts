// Which source a video plays from, and why. Pure so it can be unit-tested without a real
// <video> element or a loaded hls.js: capability checks are passed in as parameters instead
// of being asked for in here. `native` means the browser's own HLS support (Safari/iOS),
// `hlsjs` means hls.js is doing the work, `mp4` means the plain fallback file — either because
// there is no stream at all, or because neither native nor hls.js playback is available.
export interface PickSourceInput {
  streamUrl?: string
  videoUrl?: string
  canPlayHlsNatively: boolean
  hlsSupported: boolean
}
export type SourceKind = 'native' | 'hlsjs' | 'mp4'
export interface PickedSource { kind: SourceKind; url: string | undefined }

export function pickSource({ streamUrl, videoUrl, canPlayHlsNatively, hlsSupported }: PickSourceInput): PickedSource {
  if (streamUrl && canPlayHlsNatively) return { kind: 'native', url: streamUrl }
  if (streamUrl && hlsSupported) return { kind: 'hlsjs', url: streamUrl }
  return { kind: 'mp4', url: videoUrl }
}
