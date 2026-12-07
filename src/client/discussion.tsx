'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { applyDiscussionPatch, type Discussion as Talk, type DiscussionPatch, type Message } from '../discussion-thread.js'
import { NOTHING_HEARD } from '../shared-rules.js'
import { REACTION_MAX_SEC } from '../snap-rules.js'
import { clientConfig } from './config.js'
import { CompactAudio } from './compact-audio.js'
import { DiscussionInput, DiscussionSend, EmojiReactions } from './discussion-controls.js'
import { formatWhen as defaultWhen } from './format-when.js'
import { AUDIO_BITS_PER_SECOND, MIC_CONSTRAINTS, formatClock, pickMimeType } from './recorder.js'
import { audioOf, beginRecording, endRecording, forget, indexedDbVault, isEmpty, keepChunk, memoryVault, newRecordingId, type VaultStore } from './recording-vault.js'
import { useCowitnessTheme } from './theme.js'
import { postJson, putWithProgress } from './upload.js'

// THE CONVERSATION UNDER A SHARED ITEM (a simulation, a bio, an expense, a day): anyone who sees the
// item reacts with any one emoji on it and on each message, and writes back, voice first. A voice
// reply is kept: it plays, and its transcript is written under it when it arrives. Each message has
// its own address on the page (#m-<id>), which is what a notice opens. `apiBase` is the item's
// discussion route; names arrive as props, so this file never holds them. Moved from the Cofounders
// template's discussion and widened to kept voice and any group.

/** The vault a voice reply waits in when the app has no CowitnessProvider naming one. */
const DISCUSSION_VAULT = 'cowitness-discussion-recordings'
const POLL_MS = 4000
const POLL_MAX_MS = 5 * 60 * 1000
const noteKey = (apiBase: string) => `discussion:${apiBase}`
const newMessageId = () => `m-${newRecordingId().slice(2)}`

function vaultOf(name?: string): VaultStore {
  let db = name
  if (!db) { try { db = clientConfig().vaultName } catch { db = DISCUSSION_VAULT } }
  return indexedDbVault(db) ?? memoryVault()
}

/**
 * A kept voice reply, sent the way a spoken reaction is: a ticket, the bytes straight to storage, then
 * the filing. `messageId` is the vault record's own id, so a resend after a lost answer is filed once.
 * Any failure throws, and the caller keeps the recording on the phone.
 */
export async function sendDiscussionVoice(apiBase: string, blob: Blob, durationSec: number, messageId: string): Promise<Talk> {
  const contentType = blob.type || 'audio/webm'
  const issued = await postJson(`${apiBase}/voice/upload-url`, { messageId, contentType, size: blob.size, durationSec })
  if (!issued.ok) throw new Error(`ticket refused (${issued.status})`)
  const t = (await issued.json()) as { uploaded?: true; url?: string; requiredHeaders?: Record<string, string> }
  if (!t.uploaded) await putWithProgress(t.url!, blob, t.requiredHeaders ?? {})
  const filed = await postJson(`${apiBase}/voice`, { messageId, contentType, durationSec })
  if (!filed.ok) throw new Error(`filing refused (${filed.status})`)
  return ((await filed.json()) as { discussion: Talk }).discussion
}

export function Discussion({ apiBase, discussion, me, names, noun, told, voice = 'kept', vaultName, composer, formatWhen = defaultWhen, compact }: {
  apiBase: string; discussion: Talk; me: string; names: Record<string, string>
  /** The item, after "this": "simulation", "bio", "expense". */
  noun: string
  /** The line under the reply bar saying who hears about a reply: "Everyone who sees it is told." */
  told: string
  /** kept: the microphone records a voice reply that is kept and written down. none: no microphone. */
  voice?: 'kept' | 'none'
  /** The phone's vault a voice reply waits in until the server has it. Absent: the provider's, else the package's own. */
  vaultName?: string
  /** The app's own reply bar in place of this one. `send` writes back and answers whether it went through. */
  composer?: (send: (text: string, spoken?: boolean) => Promise<boolean>) => ReactNode
  formatWhen?: (iso: string) => string
  /** For a card: the item's reactions and how many replies, nothing else. */
  compact?: boolean
}) {
  const { ink: INK, muted: MUTED, hairline: HAIRLINE, danger: DANGER } = useCowitnessTheme()
  // What the page shows: the server's discussion, with this person's change drawn the instant they make it (by the same
  // pure rules the server applies), then replaced by what the server says it became. A refused or failed change goes
  // back to how it was, with why.
  const [d, setD] = useState<Talk>(discussion)
  const confirmed = useRef<Talk>(discussion)
  const latest = useRef(0)
  useEffect(() => { confirmed.current = discussion; setD(discussion) }, [discussion])
  const [reply, setReply] = useState('')
  const [sending, setSending] = useState(false)
  const [hint, setHint] = useState('')
  const [note, setNote] = useState('')
  const [reactingTo, setReactingTo] = useState<string | null>(null)
  const [onPhone, setOnPhone] = useState(false)
  useEffect(() => { setOnPhone(true) }, [])
  const vault = useRef<VaultStore | null>(null)
  const vaultNow = () => (vault.current ??= vaultOf(vaultName))
  const keepsVoice = voice === 'kept' && !compact
  const server = (next: Talk) => { confirmed.current = next; setD(next) }

  async function change(body: DiscussionPatch, done?: () => void): Promise<boolean> {
    setHint('')
    let drawn: Talk
    try { drawn = applyDiscussionPatch(d, me, body, new Date().toISOString()) } catch (err) { setHint(err instanceof Error ? err.message : 'That did not go through. Try again.'); return false }
    setD(drawn)
    done?.()
    // Only the newest change's answer is drawn, so two quick taps never land in the wrong order.
    const mine = ++latest.current
    const undo = (why: string) => { if (mine === latest.current) { setD(confirmed.current); setHint(why) }; return false }
    try {
      const res = await fetch(apiBase, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const out = (await res.json().catch(() => ({}))) as { discussion?: Talk; error?: string }
      if (!res.ok) return undo(out.error ?? 'That did not go through. Try again.')
      if (out.discussion?.itemId) { confirmed.current = out.discussion; if (mine === latest.current) setD(out.discussion) }
      return true
    } catch { return undo('No connection. Try again.') }
  }

  const send = (text: string, spoken?: boolean) => change({ kind: 'reply', text, id: newMessageId(), ...(spoken ? { spoken: true } : {}) })
  async function sendTyped() {
    const text = reply
    setSending(true)
    // The box empties with the message drawn; a send that fails puts the words back, so nothing typed is lost.
    const ok = await change({ kind: 'reply', text, id: newMessageId() }, () => setReply(''))
    if (!ok) setReply((now) => (now.trim() ? now : text))
    setSending(false)
  }
  const onItem = (emoji: string, value: boolean) => void change({ kind: 'react', emoji, value })
  const onMessage = (key: string, at: string | number) => (emoji: string, value: boolean) => {
    if (reactingTo === key) setReactingTo(null)
    void change({ kind: 'react', emoji, value, message: at })
  }

  async function sendVoice(rec: { blob: Blob; durationSec: number; id: string }) {
    setNote('Sending your voice reply…')
    try {
      server(await sendDiscussionVoice(apiBase, rec.blob, rec.durationSec, rec.id))
      latest.current += 1
      setNote('')
      void forget(vaultNow(), rec.id).catch(() => {})
    } catch {
      setNote('Not sent yet. It is kept on this phone and goes the next time this page opens.')
    }
  }

  // A voice reply this phone kept because the server never confirmed it is sent on the next visit,
  // and let go only once the server has it.
  const resent = useRef(false)
  useEffect(() => {
    if (!keepsVoice || resent.current) return
    resent.current = true
    void (async () => {
      const store = vaultNow()
      for (const rec of await store.all().catch(() => [])) {
        if (rec.noteId !== noteKey(apiBase) || !rec.stopped || isEmpty(rec)) continue
        try {
          server(await sendDiscussionVoice(apiBase, audioOf(rec), rec.durationSec, rec.id))
          latest.current += 1
          await forget(store, rec.id)
        } catch { /* still held; the next visit tries again */ }
      }
    })()
  }, [keepsVoice, apiBase])

  // Words are written in a little after a voice reply is filed: check back while any are pending, for five minutes.
  const waiting = !compact && d.messages.some((x) => x.recording?.status === 'transcribing')
  useEffect(() => {
    if (!waiting) return
    const started = Date.now()
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      if (cancelled || Date.now() - started > POLL_MAX_MS) return
      const mine = latest.current
      try {
        const res = await fetch(apiBase)
        const out = res.ok ? ((await res.json()) as { discussion?: Talk }) : {}
        if (!cancelled && mine === latest.current && out.discussion?.itemId) server(out.discussion)
      } catch { /* the next tick tries again */ } finally {
        if (!cancelled) timer = setTimeout(tick, POLL_MS)
      }
    }
    timer = setTimeout(tick, POLL_MS)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [waiting, apiBase])

  async function retry(x: Message) {
    if (!x.id) return
    setHint('')
    const id = x.id
    setD((now) => ({ ...now, messages: now.messages.map((m) => (m.id === id && m.recording ? { ...m, recording: { path: m.recording.path, contentType: m.recording.contentType, durationSec: m.recording.durationSec, status: 'transcribing' as const, startedAt: new Date().toISOString() } } : m)) }))
    const mine = ++latest.current
    try {
      const res = await fetch(`${apiBase}/voice/${id}/transcribe`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      const out = (await res.json().catch(() => ({}))) as { discussion?: Talk; error?: string }
      if (!res.ok) throw new Error(out.error ?? 'That did not go through. Try again.')
      if (out.discussion?.itemId) { confirmed.current = out.discussion; if (mine === latest.current) setD(out.discussion) }
    } catch (err) {
      if (mine === latest.current) setD(confirmed.current)
      setHint(err instanceof Error ? err.message : 'That did not go through. Try again.')
    }
  }

  const itemRow = (
    <div role="group" aria-label={`Reactions to this ${noun}`}>
      <EmojiReactions me={me} names={names} marks={d.reactions} busy={false} anyEmoji onToggle={onItem} />
    </div>
  )
  if (compact) {
    const n = d.messages.length
    return (
      <section aria-label={`Conversation about this ${noun}`} className="mt-3">
        {itemRow}
        {n > 0 && <p className="mt-2 text-sm" style={{ color: MUTED }}>{n === 1 ? '1 reply' : `${n} replies`}</p>}
      </section>
    )
  }

  return (
    <section aria-label={`Conversation about this ${noun}`} className="mt-6">
      {itemRow}

      {d.messages.length > 0 && (
        <ul className="mt-4">
          {d.messages.map((x, i) => {
            const key = x.id ?? String(i)
            const at = x.id ?? i
            const name = names[x.by] ?? x.by
            return (
              <li key={key} id={`m-${key}`} className="py-3" style={{ borderTop: `1px solid ${HAIRLINE}` }}>
                <p className="text-sm" style={{ color: MUTED }}>
                  <span className="font-semibold" style={{ color: INK }}>{name}</span>{onPhone ? ` · ${formatWhen(x.at)}` : ''}
                </p>
                {x.recording && x.id
                  ? <VoiceBody message={x} name={name} mine={x.by === me} src={`${apiBase}/voice/${x.id}/audio`} onRetry={() => { void retry(x) }} />
                  : <p className="mt-1 whitespace-pre-wrap text-base" style={{ color: INK }}>{x.text}</p>}
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  {reactingTo === key
                    ? <EmojiReactions me={me} names={names} marks={x.reactions ?? []} busy={false} anyEmoji onToggle={onMessage(key, at)} />
                    : <>
                        {(x.reactions ?? []).length > 0 && <EmojiReactions me={me} names={names} marks={x.reactions ?? []} busy={false} existingOnly onToggle={onMessage(key, at)} />}
                        <button type="button" onClick={() => setReactingTo(key)} className="px-2 text-sm" style={{ color: MUTED, minHeight: 44 }}>React to this message</button>
                      </>}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <div className="mt-4">
        {composer
          ? composer(send)
          : <div className="rounded-3xl p-3" style={{ border: `1px solid ${HAIRLINE}` }}>
              <div className="flex items-center gap-3">
                {voice === 'kept' && <VoiceReply vault={vaultNow} noteId={noteKey(apiBase)} onRecorded={(rec) => { void sendVoice(rec) }} />}
                <DiscussionInput aria-label={`Write a reply about this ${noun}`} placeholder="Or type a reply…" value={reply}
                  onChange={(e) => setReply(e.target.value)} rows={1} />
                <DiscussionSend busy={sending} canSend={!!reply.trim()} onSend={() => void sendTyped()} />
              </div>
              {voice === 'kept' && <p className="mt-2 text-sm" style={{ color: MUTED }}>One tap to talk. Tap the square to send.</p>}
            </div>}
        {note && <p aria-live="polite" className="mt-2 text-sm" style={{ color: MUTED }}>{note}</p>}
        <p className="mt-2 text-sm" style={{ color: MUTED }}>{told}</p>
      </div>
      {hint && <p role="alert" className="mt-3 text-sm" style={{ color: DANGER }}>{hint}</p>}
    </section>
  )
}

// A kept voice reply: it plays in every state, and its transcript is written under it once it arrives.
function VoiceBody({ message: x, name, mine, src, onRetry }: { message: Message; name: string; mine: boolean; src: string; onRetry(): void }) {
  const { ink: INK, muted: MUTED } = useCowitnessTheme()
  const rec = x.recording!
  return (
    <div className="mt-1">
      <CompactAudio src={src} label={`voice reply from ${name}`} durationSec={rec.durationSec} />
      {x.text
        ? <p className="mt-2 whitespace-pre-wrap text-base" style={{ color: INK }}>
            <small className="block text-xs" style={{ color: MUTED }}>Transcript</small>{x.text}
          </p>
        : rec.status === 'transcribing'
        ? <p className="mt-2 text-sm" style={{ color: MUTED }}>Writing down what was said…</p>
        : rec.status === 'failed'
        ? <p className="mt-2 text-sm" style={{ color: MUTED }}>
            {rec.reason === NOTHING_HEARD || !rec.reason ? 'No words came through.' : `Could not write down what was said: ${rec.reason}.`}
            {mine && <button type="button" onClick={onRetry} className="ml-2 underline underline-offset-2" style={{ color: INK, minHeight: 44 }}>Try again</button>}
          </p>
        : null}
    </div>
  )
}

// The microphone, first in the reply bar. One tap starts; the square stops it and sends it. Every
// second goes into the phone's vault as it is made, under the id it is filed with, so a dropped
// connection or a closed tab loses nothing. The permission is asked on the first tap, never before.
function VoiceReply({ vault, noteId, onRecorded }: { vault: () => VaultStore; noteId: string; onRecorded(rec: { blob: Blob; durationSec: number; id: string }): void }) {
  const { ink: INK, onInk: ON_INK, accent: ACCENT, danger: DANGER } = useCowitnessTheme()
  const [state, setState] = useState<'idle' | 'recording' | 'failed'>('idle')
  const [sec, setSec] = useState(0)
  const rec = useRef<{ r: MediaRecorder; stream: MediaStream; id: string; started: number } | null>(null)
  const mounted = useRef(true)

  // Walk away from what is being recorded: nothing handed back, the microphone off, the held copy forgotten.
  const discard = () => {
    const cur = rec.current
    rec.current = null
    if (!cur) return
    cur.r.ondataavailable = null
    cur.r.onstop = null
    try { if (cur.r.state === 'recording') cur.r.stop() } catch { /* already stopped */ }
    cur.stream.getTracks().forEach((t) => t.stop())
    void forget(vault(), cur.id).catch(() => {})
  }
  const stop = () => { if (rec.current?.r.state === 'recording') rec.current.r.stop(); setState('idle') }
  useEffect(() => {
    if (state !== 'recording') return
    const t = setInterval(() => {
      const now = rec.current ? (Date.now() - rec.current.started) / 1000 : 0
      setSec(now)
      if (now >= REACTION_MAX_SEC) stop()
    }, 250)
    return () => clearInterval(t)
  }, [state])
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; discard() } }, [])

  const start = async () => {
    let stream: MediaStream | null = null
    let id: string | null = null
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: MIC_CONSTRAINTS })
      if (!mounted.current) { stream.getTracks().forEach((t) => t.stop()); return }
      const mimeType = pickMimeType((t) => MediaRecorder.isTypeSupported(t))
      const r = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: AUDIO_BITS_PER_SECOND })
      id = newRecordingId()
      const started = Date.now()
      const chunks: Blob[] = []
      const store = vault()
      await beginRecording(store, { id, noteId, mimeType: r.mimeType || mimeType })
      const opened = stream
      r.ondataavailable = (e) => { chunks.push(e.data); void keepChunk(store, id!, e.data, (Date.now() - started) / 1000) }
      r.onstop = () => {
        const durationSec = Math.max(1, Math.round((Date.now() - started) / 1000))
        opened.getTracks().forEach((t) => t.stop())
        rec.current = null
        void endRecording(store, id!, durationSec)
        onRecorded({ blob: new Blob(chunks, { type: r.mimeType || mimeType }), durationSec, id: id! })
      }
      rec.current = { r, stream, id, started }
      r.start(1000)
      setSec(0)
      setState('recording')
    } catch {
      stream?.getTracks().forEach((t) => t.stop())
      if (id) void forget(vault(), id).catch(() => {})
      if (mounted.current) setState('failed')
    }
  }

  if (state === 'recording') {
    return (
      <div className="flex flex-1 flex-col gap-2 rounded-2xl p-3" style={{ backgroundColor: INK, color: ON_INK }}>
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: DANGER }} />
          <span aria-live="polite" className="flex-1 text-sm tabular-nums">{formatClock(sec)} · Saved on this phone</span>
          <button type="button" aria-label="Stop and send" onClick={stop} className="flex shrink-0 items-center justify-center rounded-full"
            style={{ width: 56, height: 56, backgroundColor: ON_INK }}>
            <span aria-hidden="true" className="block h-[18px] w-[18px] rounded-[3px]" style={{ backgroundColor: DANGER }} />
          </button>
        </div>
        <button type="button" onClick={() => { discard(); setState('idle') }} className="self-start text-sm underline underline-offset-2" style={{ minHeight: 44 }}>Cancel</button>
      </div>
    )
  }
  return (
    <div className="flex shrink-0 flex-col items-center">
      <button type="button" aria-label="Record a voice reply" onClick={() => { void start() }} className="flex items-center justify-center rounded-full"
        style={{ width: 56, height: 56, backgroundColor: ACCENT, color: ON_INK }}>
        <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </svg>
      </button>
      {state === 'failed' && <p role="alert" className="mt-1 max-w-[10rem] text-xs" style={{ color: DANGER }}>The microphone did not open. Check the permission and try again.</p>}
    </div>
  )
}
