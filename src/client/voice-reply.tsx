'use client'

import '@supersuit/components/voice-field/styles.css'
import { defaultWords, deviceVoiceStore, VoiceField, type Transcribe, type VoiceSend, type VoiceStore } from '@supersuit/components/voice-field'
import { useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Comment, Recording } from '../types.js'
import { NOTHING_HEARD } from '../shared-rules.js'
import { clientConfig } from './config.js'
import { sendReaction } from './reaction-send.js'
import { newRecordingId } from './recording-vault.js'
import { fieldOn, useCowitnessTheme } from './theme.js'
import { peaksOf, VoiceBubble } from './voice-bubble.js'

// EVERY CO-WITNESS REPLY BOX IS THE COMPONENT LIBRARY'S VOICE FIELD (the owner: "all cowitnesses need the
// components"), and every posted voice reply is one bubble with its words inside (the approved voice-desktop
// design). The shared discussion (discussion.tsx) and the conversation under a moment (an app's renderThread slot, which
// draws its own messages so they look like the app's other conversations) both take their box and their bubble from
// here, so an app never builds a reply box or a recorder of its own.

/** The app's look on the library's box: its ink to press, its hairline round the box, its own red to record, and a
 *  fill that lifts the box off the page (fieldOn), never the page's own colour. */
export function useVoiceFieldLook(): CSSProperties {
  const theme = useCowitnessTheme()
  const { ink, muted, hairline, danger, onInk, placeholder, accent, bg } = theme
  return {
    '--vf-field': fieldOn(theme), '--vf-card': bg, '--vf-text': ink, '--vf-mute': muted, '--vf-placeholder': placeholder,
    '--vf-line': hairline, '--vf-border': hairline, '--vf-accent': ink, '--vf-filled': ink, '--vf-on-filled': onInk,
    '--vf-rec': accent, '--vf-rec-text': danger,
  } as CSSProperties
}

/**
 * A posted voice reply: one bubble that plays in every state, with what was said inside it once it is written down,
 * "Writing down what was said…" while it is, or why it could not be, with Try again for its author.
 */
export function VoiceReplyBubble({ text, recording: rec, name, mine, src, onRetry }: {
  text: string; recording: Recording; name: string; mine: boolean; src: string; onRetry?(): void
}) {
  const { ink: INK, muted: MUTED } = useCowitnessTheme()
  const words = text
    ? <p className="whitespace-pre-wrap" style={{ margin: 0, fontSize: 15, lineHeight: '22px', color: INK, overflowWrap: 'anywhere' }}>{text}</p>
    : rec.status === 'transcribing'
    ? <p className="text-sm" style={{ margin: 0, color: MUTED }}>Writing down what was said…</p>
    : rec.status === 'failed'
    ? <p className="text-sm" style={{ margin: 0, color: MUTED }}>
        {rec.reason === NOTHING_HEARD || !rec.reason ? 'No words came through.' : `Could not write down what was said: ${rec.reason}.`}
        {mine && onRetry && <button type="button" onClick={onRetry} className="ml-2 underline underline-offset-2" style={{ color: INK, minHeight: 44, marginTop: -12, marginBottom: -12, verticalAlign: 'middle' }}>Try again</button>}
      </p>
    : null
  return <VoiceBubble src={src} label={`voice reply from ${name}`} durationSec={rec.durationSec} peaks={rec.peaks}>{words}</VoiceBubble>
}

/** The field's transcriber over an app route that takes the raw audio and answers `{ text }`. A refusal (4xx) keeps
 *  the take with why; an unreachable route or a 5xx throws, so the field keeps it and tries again. */
export function transcriberAt(url: string): Transcribe {
  return async (_key, blob) => {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': (blob.type || 'audio/webm').split(';')[0] }, body: blob })
    const out = (await res.json().catch(() => ({}))) as { text?: unknown; error?: unknown }
    if (res.ok) return { text: typeof out.text === 'string' ? out.text : '' }
    if (res.status >= 500 || res.status === 429) throw new Error(`transcriber answered ${res.status}`)
    // Only a reason about the recording itself (too long, wrong kind) is the person's to read; a closed or missing
    // route's word ("private", "not found") is not, so it reads as plain words.
    const own = [400, 413, 415, 422].includes(res.status) && typeof out.error === 'string' && out.error.trim()
    return { refused: own || 'this app could not write it down' }
  }
}

/** The voice field's own store (drafts and takes), beside the recording vault and never inside it. */
export const replyStoreName = (vaultName: string) => `${vaultName}-voice-field`

/**
 * The reply box under a moment: the voice field, with "Send the recording too" ticked by default. A kept take goes up as
 * a spoken reply (ticket, bytes, filing, under the take's own key, so a resend after a lost answer is filed once) with
 * its waveform and, where the app gives `transcribeUrl` in its CowitnessProvider config, the words read over in the box,
 * so it is filed written down. Unticked, or with nothing recorded, the words go as a typed reply. The draft and its takes
 * belong to the member who made them (`member`), so the next person on the same phone opens an empty box.
 */
export function SnapReplyField({ snapId, me, onSent, label = 'Reply', placeholder = 'Say it, or type a reply…', store: given, value, onChange }: {
  snapId: string; me: string; onSent(next: Comment[]): void
  label?: string; placeholder?: string
  /** The words in the box, for an app that also fills it another way (a Paste button). Absent, the box keeps its own. */
  value?: string; onChange?(next: string): void
  /** The voice field's store; absent, the device's own beside the app's vault. */
  store?: VoiceStore
}) {
  const look = useVoiceFieldLook()
  const { muted: MUTED } = useCowitnessTheme()
  const cfg = clientConfig()
  const store = useRef<VoiceStore | null>(given ?? null)
  const storeNow = () => (store.current ??= deviceVoiceStore(replyStoreName(cfg.vaultName)))
  const [own, setOwn] = useState('')
  const reply = value ?? own
  const setReply = (next: string) => { if (value === undefined) setOwn(next); onChange?.(next) }
  const [sending, setSending] = useState(false)
  const [note, setNote] = useState('')

  async function typed(text: string) {
    const res = await fetch(`${cfg.apiBase}/${snapId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'comment', text }) })
    if (!res.ok) throw new Error(`reply refused (${res.status})`)
    onSent(((await res.json()) as { comments?: Comment[] }).comments ?? [])
  }

  // A failure throws, and the field keeps the words and the takes in the box and on the phone.
  async function send(sent?: VoiceSend) {
    const text = (sent?.text ?? reply).trim()
    const audio = sent?.audio ?? []
    const withNote = cfg.transcribeUrl && text ? text : undefined
    setSending(true); setNote(audio.length ? 'Sending your voice reply…' : '')
    try {
      for (const [i, a] of audio.entries()) {
        const peaks = await peaksOf(a.blob)
        const words = i === audio.length - 1 ? withNote : undefined
        onSent(await sendReaction(snapId, a.blob, Math.max(1, Math.floor(a.ms / 1000)), a.key, me, { ...(peaks ? { peaks } : {}), ...(words ? { text: words } : {}) }))
      }
      // With no transcriber the words in the box were typed beside the take: a reply of their own.
      if (text && !(audio.length && withNote)) await typed(text)
      setReply(''); setNote('')
    } catch (err) {
      setNote('Not sent yet. It is kept on this phone; tap Send to try again.')
      throw err
    } finally { setSending(false) }
  }

  return (
    // The approved reading column: at most 640 px, whatever width the app's page gives it.
    <div data-snap-reply="" style={{ maxWidth: '640px' }}>
      <div className="cw-voice-reply" style={look}>
        <VoiceField key={me} store={storeNow()} id={`snap:${snapId}`} member={me} label={label} placeholder={placeholder}
          multiline value={reply} onChange={setReply} attachRecording="ask" newKey={newRecordingId}
          {...(cfg.transcribeUrl ? { transcribe: transcriberAt(cfg.transcribeUrl) } : {})}
          onSend={(s) => send(s)} sendDisabled={sending || !reply.trim()} toast={fieldToast(setNote)} />
      </div>
      {note && <p aria-live="polite" className="mt-2 text-sm" style={{ color: MUTED }}>{note}</p>}
    </div>
  )
}

// The box already shows a kept take with "Will send when you're back online"; the note under it does not say it again.
const KEPT = defaultWords.kept()
/** A voice field's toast as a note under it, less the kept-take line the box already shows. */
export const fieldToast = (set: (text: string) => void) => (t: { text: string }) => { if (t.text !== KEPT) set(t.text) }

/** For an app's thread slot: a message's recording as the approved bubble, or null when it has none. */
export function commentVoice(c: Comment, o: { name: string; me: string; src: string | null; onRetry?(): void }): ReactNode {
  if (!c.recording || !o.src) return null
  return <VoiceReplyBubble text={c.text} recording={c.recording} name={o.name} mine={c.by === o.me} src={o.src} onRetry={o.onRetry} />
}
