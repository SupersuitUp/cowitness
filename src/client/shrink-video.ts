import { fitWithin } from './reencode.js'
import { readVideoMeta, type VideoMeta } from './video-meta.js'

// A phone video goes up small. An iPhone films 4K HEVC at about 22 Mbps (170 MB a minute) and 1080p at about
// 8 Mbps; on a phone's cellular uplink that is minutes per clip. The phone re-encodes it first, on its own video
// hardware (WebCodecs), to what a phone screen shows well: at most 1920 on the long edge, H.264 at 3.5 Mbps, 30
// frames a second, the sound copied as it was. That is about 27 MB a minute, and an H.264 MP4 also plays on every
// phone and browser, which an iPhone's HEVC .mov does not.
//
// The original goes up instead whenever the small copy is not clearly better or not certainly right: a browser
// with no WebCodecs, a track the browser cannot decode or encode, a copy that would drop the sound, a copy whose
// length does not match, or one that saves less than 40%. A clip that is already small is kept as it was. So the
// worst case is exactly what every app did before this: the phone's own file, unchanged.
export const SHRINK_LONG_EDGE = 1920
export const SHRINK_VIDEO_BPS = 3_500_000
export const SHRINK_AUDIO_BPS = 160_000
export const SHRINK_MAX_FPS = 30
/** The small copy is used only when it is at most this share of the original. */
export const SHRINK_KEEP_RATIO = 0.6
/** How far the small copy's length may drift from the original's, in seconds. */
export const SHRINK_DURATION_SLACK_SEC = 0.75

export type ShrinkPlan =
  | { shrink: true; width: number; height: number }
  | { shrink: false; reason: 'already-small' }

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

/** The size the small copy will come out near, in bytes. */
export const estimatedBytes = (durationSec: number) => Math.round(((SHRINK_VIDEO_BPS + SHRINK_AUDIO_BPS) * durationSec) / 8)

// Whether a clip is worth shrinking, decided from what readVideoMeta saw and the file's size, before any work.
export function planShrink(meta: VideoMeta, size: number): ShrinkPlan {
  if (estimatedBytes(meta.durationSec) > size * SHRINK_KEEP_RATIO) return { shrink: false, reason: 'already-small' }
  const fit = fitWithin(meta.width, meta.height, SHRINK_LONG_EDGE)
  return { shrink: true, width: even(fit.width), height: even(fit.height) }
}

/** What the engine is asked for: display-oriented size, with the rotation baked into the pixels. */
export interface ShrinkTarget { width: number; height: number; videoBps: number; maxFps: number }

/**
 * Re-encodes a video to an H.264 MP4. Resolves null when it cannot do so without losing anything: no WebCodecs,
 * a track it cannot decode or encode, or a track it would have to leave out.
 */
export type ShrinkEngine = (file: File, target: ShrinkTarget, onProgress?: (fraction: number) => void) => Promise<Blob | null>

export interface ShrinkResult {
  file: File
  /** True when `file` is the small copy; false when it is the original. */
  shrunk: boolean
  /** The small copy's own length and size, read back from it. */
  meta?: VideoMeta
  reason?: 'already-small' | 'unsupported' | 'failed' | 'mismatch' | 'not-smaller'
}

export interface ShrinkOptions {
  onProgress?(fraction: number): void
  engine?: ShrinkEngine
  /** Reads the small copy back, to check it before it replaces the original. */
  readMeta?: (file: File) => Promise<VideoMeta | null>
}

const mp4Name = (name: string) => `${name.replace(/\.[^.]+$/, '') || 'video'}.mp4`

export async function shrinkVideo(file: File, meta: VideoMeta, opts: ShrinkOptions = {}): Promise<ShrinkResult> {
  const keep = (reason: ShrinkResult['reason']): ShrinkResult => ({ file, shrunk: false, reason })
  const plan = planShrink(meta, file.size)
  if (!plan.shrink) return keep(plan.reason)
  const engine = opts.engine ?? webCodecsEngine
  let blob: Blob | null
  try {
    blob = await engine(file, { width: plan.width, height: plan.height, videoBps: SHRINK_VIDEO_BPS, maxFps: SHRINK_MAX_FPS }, opts.onProgress)
  } catch {
    return keep('failed')
  }
  if (!blob) return keep('unsupported')
  if (blob.size > file.size * SHRINK_KEEP_RATIO) return keep('not-smaller')
  // The time the original was filmed sorts the post among that day's; the copy carries it too.
  const small = new File([blob], mp4Name(file.name), { type: 'video/mp4', lastModified: file.lastModified })
  // The copy must play and run as long as the original, or the original goes up instead.
  const seen = await (opts.readMeta ?? readVideoMeta)(small).catch(() => null)
  if (!seen || Math.abs(seen.durationSec - meta.durationSec) > SHRINK_DURATION_SLACK_SEC) return keep('mismatch')
  return { file: small, shrunk: true, meta: seen }
}

// The real engine, Mediabunny over WebCodecs, loaded only when a video is sent. iOS Safari has had WebCodecs'
// VideoEncoder and VideoDecoder since 16.4.
export const webCodecsEngine: ShrinkEngine = async (file, target, onProgress) => {
  if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') return null
  const mb = await import('mediabunny')
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS })
  try {
    // A 60 fps clip comes down to 30; a slower one keeps its own rate rather than gaining repeated frames.
    const fps = (await (await input.getPrimaryVideoTrack())?.computePacketStats(120))?.averagePacketRate ?? 0
    const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new mb.BufferTarget() })
    const conversion = await mb.Conversion.init({
      input,
      output,
      video: {
        codec: 'avc',
        width: target.width,
        height: target.height,
        fit: 'contain',
        // Bakes the phone's rotation into the pixels, and the full-frame crop makes every frame go through a
        // drawing pass. That pass is what turns an iPhone's HDR (HLG) frames into ordinary colour, so the copy
        // never comes out grey or blown out on a screen that shows it as standard video.
        allowTransformationMetadata: false,
        crop: { left: 0, top: 0, width: 1 << 16, height: 1 << 16 },
        ...(fps > target.maxFps + 1 ? { frameRate: target.maxFps } : {}),
        bitrate: target.videoBps,
        forceTranscode: true,
      },
      // The sound is copied as it is: an iPhone records AAC, which an MP4 holds.
      audio: {},
    })
    // A track it would leave out (no decoder, no encoder) means the copy would be missing something.
    if (!conversion.isValid || conversion.discardedTracks.length > 0) return null
    if (onProgress) conversion.onProgress = (p) => onProgress(Math.max(0, Math.min(1, p)))
    await conversion.execute()
    const buffer = (output.target as InstanceType<typeof mb.BufferTarget>).buffer
    return buffer ? new Blob([buffer], { type: 'video/mp4' }) : null
  } finally {
    input.dispose()
  }
}
