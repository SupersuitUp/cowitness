'use client'

import { heldMicTake, memoryStore, openMic, type LiveTake } from '@supersuit/components/voice-field'
import { useEffect, useRef, useState } from 'react'
import { AUDIO_BITS_PER_SECOND, MIC_CONSTRAINTS, RECORD_MAX_SEC, formatClock } from './recorder.js'
import { voiceFormat } from './voice-format.js'
import { beginRecording, endRecording, forget, indexedDbVault, keepChunk, memoryVault, newRecordingId } from './recording-vault.js'
import { voiceSnapKey } from './voice-snap.js'
import { useCowitnessTheme } from './theme.js'

// One big button: tap to record, tap to stop. The recording itself is the component library's (openMic and heldMicTake
// from @supersuit/components/voice-field), so Co-witness keeps no recorder of its own. Every second of sound also goes
// into the phone's own vault as it is made, under the id it will be filed with, so a dropped connection or a closed app
// never loses it. The vault key says what it is: a voice snap by default, a reaction when the app says so.
// Cancel is drawn only for a caller that gives it somewhere to go.
//
// A recording the person walks away from (Cancel, or the sheet closing) is gone: the microphone is turned off, nothing
// is handed back and nothing stays held. The microphone is turned off on every path that opened it, including a
// permission prompt that answers after the sheet has gone.
//
// @deprecated for a reply: a reply box is SnapReplyField (voice-reply.tsx), the library's voice field with "Send the
// recording too". VoiceNote stays for the voice snap (add-snap.tsx) and for apps that still import it.
export function VoiceNote({ onRecorded, onCancel, vaultKey = voiceSnapKey, maxSec = RECORD_MAX_SEC }: {
  onRecorded(rec: { blob: Blob; durationSec: number; id: string }): void; onCancel?(): void; vaultKey?: (id: string) => string; maxSec?: number
}) {
  const { serif: SERIF, ink: INK, muted: MUTED, hairline: HAIRLINE, onInk: ON_INK, accent: ACCENT } = useCowitnessTheme()
  const [state, setState] = useState<'idle' | 'recording' | 'failed'>('idle')
  const [sec, setSec] = useState(0)
  const rec = useRef<{ take: LiveTake; stream: MediaStream; id: string; started: number } | null>(null)
  const vault = useRef(indexedDbVault() ?? memoryVault())
  const store = useRef(memoryStore())
  const mounted = useRef(true)
  const micOff = (s: MediaStream | null) => s?.getTracks().forEach((t) => t.stop())

  // Walk away from whatever is being recorded: no handler left to hand it back, the microphone off, the held copy forgotten.
  const discard = () => {
    const cur = rec.current
    rec.current = null
    if (!cur) return
    void cur.take.cancel().catch(() => {})
    micOff(cur.stream)
    void forget(vault.current, cur.id)
  }

  useEffect(() => {
    if (state !== 'recording') return
    const t = setInterval(() => {
      const now = rec.current ? (Date.now() - rec.current.started) / 1000 : 0
      setSec(now)
      if (now >= maxSec) stop()
    }, 250)
    return () => clearInterval(t)
  }, [state, maxSec])
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; discard() }
  }, [])

  const start = async () => {
    let stream: MediaStream | null = null
    let id: string | null = null
    try {
      stream = await openMic(MIC_CONSTRAINTS)
      if (!mounted.current) { micOff(stream); return }
      const mimeType = voiceFormat()
      if (!mimeType) throw new Error('this browser cannot record audio')
      id = newRecordingId()
      const held = id
      await beginRecording(vault.current, { id, noteId: vaultKey(id), mimeType })
      if (!mounted.current) { micOff(stream); void forget(vault.current, id); return }
      const started = Date.now()
      const take = await heldMicTake(stream, {
        bitsPerSecond: AUDIO_BITS_PER_SECOND, mimeType,
        onChunk: (c) => { void keepChunk(vault.current, held, c, (Date.now() - started) / 1000) },
      })(store.current, id, 'voice-note')
      if (!mounted.current) { void take.cancel(); micOff(stream); void forget(vault.current, id); return }
      rec.current = { take, stream, id, started }
      setState('recording')
    } catch {
      micOff(stream)
      if (id) void forget(vault.current, id).catch(() => {})
      if (mounted.current) setState('failed')
    }
  }
  const stop = () => {
    const cur = rec.current
    setState('idle')
    if (!cur) return
    rec.current = null
    void cur.take.stop().then((r) => {
      micOff(cur.stream)
      const durationSec = Math.max(1, Math.round((Date.now() - cur.started) / 1000))
      void endRecording(vault.current, cur.id, durationSec)
      void store.current.del('blobs', r.key)
      onRecorded({ blob: r.blob, durationSec, id: cur.id })
    }).catch(() => { micOff(cur.stream); if (mounted.current) setState('failed') })
  }

  return (
    <div className="flex flex-col items-center gap-3 py-4">
      <button
        type="button" onClick={state === 'recording' ? stop : start}
        className="flex h-20 w-20 items-center justify-center rounded-full text-sm font-medium"
        style={{ backgroundColor: state === 'recording' ? ACCENT : INK, color: ON_INK }}
      >
        {state === 'recording' ? 'Stop' : 'Record'}
      </button>
      <p aria-live="polite" className="text-sm" style={{ color: state === 'failed' ? ACCENT : MUTED, fontFamily: SERIF }}>
        {state === 'failed' ? 'The microphone did not open. Check the permission and try again.' : state === 'recording' ? formatClock(sec) : 'Tap to record a voice note'}
      </p>
      {onCancel && (
        <button type="button" onClick={() => { discard(); onCancel() }} className="h-11 px-3 text-sm" style={{ color: MUTED, borderBottom: `1px solid ${HAIRLINE}` }}>Cancel</button>
      )}
    </div>
  )
}
