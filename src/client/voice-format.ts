import { pickMimeType } from './recorder.js'

/** The format this browser records Co-witness audio in (the recording itself is the component library's heldMicTake),
 *  or '' where it cannot record at all. The one place Co-witness asks the browser about recording. Kept out of
 *  recorder.ts, which is a byte-for-byte port (scripts/port/task13.json). */
export const voiceFormat = (): string => pickMimeType((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t))
