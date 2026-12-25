'use client'

import '@supersuit/components/voice-field/styles.css'
import { deviceVoiceStore, forgetMemberDrafts, VoiceField, type VoiceSend, type VoiceStore } from '@supersuit/components/voice-field'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { applyDiscussionPatch, canDeleteMessage, type Discussion as Talk, type DiscussionPatch, type Message } from '../discussion-thread.js'
import { COMMENT_IMAGES_MAX } from '../shared-rules.js'
import type { CommentImage } from '../types.js'
import { clientConfig } from './config.js'
import { EmojiReactions } from './discussion-controls.js'
import { formatWhen as defaultWhen } from './format-when.js'
import { PhotoInput } from './photo-input.js'
import { forget, indexedDbVault, memoryVault, newRecordingId, type VaultStore } from './recording-vault.js'
import { useCowitnessTheme } from './theme.js'
import { postJson, putWithProgress } from './upload.js'
import { peaksOf } from './voice-bubble.js'
import { fieldToast, transcriberAt, useVoiceFieldLook, VoiceReplyBubble } from './voice-reply.js'
export { transcriberAt }

// THE CONVERSATION UNDER A SHARED ITEM (a simulation, a bio, an expense, a day): anyone who sees the
// item reacts with any one emoji on it and on each message, and writes back, voice first. A voice
// reply is kept: it plays, and its transcript is written under it when it arrives. The reply bar is
// the component library's voice field (@supersuit/components/voice-field) with
// keepAudio on: a take waits in the box with play and remove, Send files it (ticket, bytes, filing),
// and the field lets the take go from the phone only once the filing answered. Each message has
// its own address on the page (#m-<id>), which is what a notice opens. `apiBase` is the item's
// discussion route; names arrive as props, so this file never holds them. Moved from the Cofounders
// template's discussion and widened to kept voice and any group.
//
// On any screen (the approved voice note design): the discussion is a reading column at most 640 px wide, from the page's edge (it was centered until 0.10.0); a
// posted voice note is one bubble (voice-bubble.tsx) with its transcript inside; and the box asks "Send the recording
// too", ticked by default, as the owner asked. With `transcribeUrl` the words fill in under
// the take, and a ticked Send files the note WITH those words, so it is never transcribed twice; unticked, only the
// words are sent and the take leaves the phone.

interface PickedPicture { key: string; file: File; preview: string; sent?: CommentImage }

/** The vault a voice reply waits in when the app has no CowitnessProvider naming one. */
const DISCUSSION_VAULT = 'cowitness-discussion-recordings'
const POLL_MS = 4000
const POLL_MAX_MS = 5 * 60 * 1000
const noteKey = (apiBase: string) => `discussion:${apiBase}`
const NOT_SENT = 'Not sent yet. It is kept on this phone; tap Send to try again.'
const newMessageId = () => `m-${newRecordingId().slice(2)}`

function vaultDbName(name?: string): string {
  if (name) return name
  try { return clientConfig().vaultName ?? DISCUSSION_VAULT } catch { return DISCUSSION_VAULT }
}
const vaultOf = (name?: string): VaultStore => indexedDbVault(vaultDbName(name)) ?? memoryVault()

/**
 * A kept voice reply, sent the way a spoken reaction is: a ticket, the bytes straight to storage, then
 * the filing. `messageId` is the vault record's own id, so a resend after a lost answer is filed once.
 * `with.peaks` is the waveform read from the take; `with.text` the words read over with it (filed written down).
 * Any failure throws, and the caller keeps the recording on the phone.
 */
export async function sendDiscussionVoice(apiBase: string, blob: Blob, durationSec: number, messageId: string, extra: { text?: string; peaks?: number[] } = {}): Promise<Talk> {
  const contentType = blob.type || 'audio/webm'
  const issued = await postJson(`${apiBase}/voice/upload-url`, { messageId, contentType, size: blob.size, durationSec })
  if (!issued.ok) throw new Error(`ticket refused (${issued.status})`)
  const t = (await issued.json()) as { uploaded?: true; url?: string; requiredHeaders?: Record<string, string> }
  if (!t.uploaded) await putWithProgress(t.url!, blob, t.requiredHeaders ?? {})
  const filed = await postJson(`${apiBase}/voice`, { messageId, contentType, durationSec, ...(extra.peaks ? { peaks: extra.peaks } : {}), ...(extra.text ? { text: extra.text } : {}) })
  if (!filed.ok) throw new Error(`filing refused (${filed.status})`)
  return ((await filed.json()) as { discussion: Talk }).discussion
}


export function Discussion({ apiBase, discussion, me, names, noun, told, voice = 'kept', vaultName, composer, formatWhen = defaultWhen, compact, transcribeUrl, startAfterFirst, pinned, imageSrc, sendImage, imageViewer, onChange }: {
  apiBase: string; discussion: Talk; me: string; names: Record<string, string>
  /** The item, after "this": "simulation", "bio", "expense". */
  noun: string
  /** The line under the reply bar saying who hears about a reply: "Everyone who sees it is told." */
  told: string
  /** kept: the microphone records a voice reply that is kept and written down. words: a take turns into words in the
   *  box to read over, and the recording is never kept or sent (needs `transcribeUrl`). none: no microphone. */
  voice?: 'kept' | 'words' | 'none'
  /** The phone's vault a voice reply waits in until the server has it. Absent: the provider's, else the package's own. */
  vaultName?: string
  /** The app's own reply bar in place of this one. `send` writes back and answers whether it went through. */
  composer?: (send: (text: string, spoken?: boolean) => Promise<boolean>) => ReactNode
  formatWhen?: (iso: string) => string
  /** For a card: the item's reactions and how many replies, nothing else. */
  compact?: boolean
  /** An app route that turns raw audio into `{ text }`. Given, a voice reply's words fill in under the take in the box. */
  transcribeUrl?: string
  /** The item's own words are the conversation's first message and the app draws them above (a question): the
   *  conversation starts after it, and the compact count leaves it out. Every other message keeps its address. */
  startAfterFirst?: boolean
  /** One message drawn first, under `label` (an answer marked This helped), and not again in its place. A message no
   *  longer in the conversation, or the first one past `startAfterFirst`, pins nothing. */
  pinned?: { id: string; label: string
    /** The one reaction that pinned it, when the label says it in words ("Helped Bo"): that person's own mark is not
     *  drawn again under the message. Everyone else's is. */
    mark?: { by: string; emoji: string } }
  /** The address of a picture a message carries. Absent: the message says how many it has. */
  imageSrc?: (image: CommentImage) => string
  /** Uploads one picked picture, start to finish, and answers what the message carries; a throw's words are shown. Given
   *  (with the host's `commentImages`), a reply may carry up to four pictures. Absent: no reply offers one. */
  sendImage?: (file: File) => Promise<CommentImage>
  /** The app's own full-screen view of one picture, drawn while it is open. Given, a tap on a picture opens it. */
  imageViewer?: (image: CommentImage, onClose: () => void) => ReactNode
  /** Called with the conversation as drawn, at the start and after every change, for a page that shows more about it. */
  onChange?: (d: Talk) => void
}) {
  const { ink: INK, onInk: ON_INK, muted: MUTED, hairline: HAIRLINE, danger: DANGER, accent: ACCENT } = useCowitnessTheme()
  // The app's look on the library's box: its ink to press, its hairline round the box, its own red to record.
  const fieldLook = useVoiceFieldLook()
  // What the page shows: the server's discussion, with this person's change drawn the instant they make it (by the same
  // pure rules the server applies), then replaced by what the server says it became. A refused or failed change goes
  // back to how it was, with why.
  const [d, setD] = useState<Talk>(discussion)
  const confirmed = useRef<Talk>(discussion)
  const latest = useRef(0)
  useEffect(() => { confirmed.current = discussion; setD(discussion) }, [discussion])
  const changed = useRef(onChange)
  changed.current = onChange
  useEffect(() => { changed.current?.(d) }, [d])
  const [reply, setReply] = useState('')
  const [sending, setSending] = useState(false)
  const [hint, setHint] = useState('')
  const [note, setNote] = useState('')
  // A delete asks once, in place, before it goes: "Delete it" or "Keep it".
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [onPhone, setOnPhone] = useState(false)
  useEffect(() => { setOnPhone(true) }, [])
  const vault = useRef<VaultStore | null>(null)
  const vaultNow = () => (vault.current ??= vaultOf(vaultName))
  // The voice field's own store (drafts and takes), beside the vault and never inside it: a database of a different shape.
  const voiceStore = useRef<VoiceStore | null>(null)
  const voiceStoreNow = () => (voiceStore.current ??= deviceVoiceStore(`${vaultDbName(vaultName)}-voice-field`))
  const keepsVoice = voice === 'kept' && !compact
  const wordsOnly = voice === 'words' && !compact
  // In words mode, whether what is in the box came from a take: the reply is then filed as spoken.
  const spoken = useRef(false)
  // Pictures picked for the next message. `sent` is set once one is uploaded, so a Send tried again never uploads it twice.
  const [pics, setPics] = useState<PickedPicture[]>([])
  const picsNow = useRef(pics)
  picsNow.current = pics
  useEffect(() => () => { for (const p of picsNow.current) URL.revokeObjectURL(p.preview) }, [])
  const picker = useRef<HTMLInputElement>(null)
  const room = COMMENT_IMAGES_MAX - pics.length
  const pick = (files: File[]) => {
    const images = files.filter((f) => !f.type || f.type.startsWith('image/'))
    setHint(images.length > room ? `Up to ${COMMENT_IMAGES_MAX} pictures in one message.` : '')
    setPics((now) => [...now, ...images.slice(0, room).map((file) => ({ key: newRecordingId(), file, preview: URL.createObjectURL(file) }))])
  }
  const unpick = (gone: PickedPicture) => { URL.revokeObjectURL(gone.preview); setHint(''); setPics((now) => now.filter((p) => p.key !== gone.key)) }
  // The id a message with pictures was last sent under: the same message sent again after a lost answer keeps it, so it is
  // filed once and its pictures are never refused as already sent.
  const lastTry = useRef<{ what: string; id: string } | null>(null)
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
    const wasSpoken = spoken.current
    const ok = await change({ kind: 'reply', text, id: newMessageId(), ...(wasSpoken ? { spoken: true } : {}) }, () => { setReply(''); spoken.current = false })
    if (!ok) setReply((now) => (now.trim() ? now : text))
    setSending(false)
  }
  // The pictures go up one after another, before anything is written. One that does not go up leaves the words and the
  // pictures in the box and says why.
  async function uploaded(): Promise<CommentImage[] | null> {
    const out: CommentImage[] = []
    if (pics.length) setNote(pics.length === 1 ? 'Sending your picture…' : 'Sending your pictures…')
    for (const p of pics) {
      try {
        const sent = p.sent ?? await sendImage!(p.file)
        out.push(sent)
        setPics((now) => now.map((x) => (x.key === p.key ? { ...x, sent } : x)))
      } catch (err) {
        setNote('')
        setHint(`Not sent: ${err instanceof Error && err.message ? err.message : 'a picture did not go up. Try again.'}`)
        return null
      }
    }
    setNote('')
    return out
  }
  async function sendPictures(text: string, images: CommentImage[]): Promise<void> {
    const what = JSON.stringify([text.trim(), images.map((x) => x.id)])
    if (lastTry.current?.what !== what) lastTry.current = { what, id: newMessageId() }
    const ok = await change({ kind: 'reply', text, id: lastTry.current.id, images, ...(spoken.current && text.trim() ? { spoken: true } : {}) }, () => setReply(''))
    if (!ok) { setReply((now) => (now.trim() ? now : text)); return }
    for (const p of pics) URL.revokeObjectURL(p.preview)
    setPics([])
    spoken.current = false
    lastTry.current = null
  }
  const onItem = (emoji: string, value: boolean) => void change({ kind: 'react', emoji, value })
  const onMessage = (at: string | number) => (emoji: string, value: boolean) => {
    void change({ kind: 'react', emoji, value, message: at })
  }

  // Send from the voice field: each kept take is filed as a voice reply (its key is the message id, so a resend
  // after a lost answer is filed once), then any words as a typed reply. A failure throws, and the field keeps the
  // takes on the phone and in the box.
  // With a transcriber the words in the box were written from the take, so they go with the last note as its
  // transcript; with none, typed words are a reply of their own, as before. Unticked, the field hands no audio.
  async function sendFromField(sent?: VoiceSend) {
    const text = (sent?.text ?? reply).trim()
    const audio = sent?.audio ?? []
    let images: CommentImage[] = []
    if (pics.length) {
      setHint('')
      setSending(true)
      const up = await uploaded()
      if (!up) { setSending(false); throw new Error('a picture did not go up') }
      images = up
    }
    if (!audio.length) {
      if (images.length) { await sendPictures(sent?.text ?? reply, images); setSending(false) } else if (text) await sendTyped()
      return
    }
    const withNote = transcribeUrl && text ? text : undefined
    setSending(true)
    setNote('Sending your voice reply…')
    try {
      for (const [i, a] of audio.entries()) {
        const peaks = await peaksOf(a.blob)
        const words = i === audio.length - 1 ? withNote : undefined
        server(await sendDiscussionVoice(apiBase, a.blob, Math.max(1, Math.floor(a.ms / 1000)), a.key, { ...(peaks ? { peaks } : {}), ...(words ? { text: words } : {}) }))
        latest.current += 1
      }
      setNote('')
    } catch (err) {
      setNote(NOT_SENT)
      throw err
    } finally { setSending(false) }
    if (withNote) setReply('')
    // The pictures are a message of their own after the voice reply, with any words the note did not carry.
    if (images.length) { setSending(true); await sendPictures(withNote ? '' : text, images); setSending(false) } else if (!withNote && text) await sendTyped()
  }

  // A voice reply an earlier version's recorder kept in the vault carries no member, so it cannot be sent under whoever is
  // signed in now: on a shared device that posted one person's voice under another's name (SupersuitUp/cowitness#12).
  // Nobody can prove whose it is, so it is let go unsent. Nothing new is written there now.
  const dropped = useRef(false)
  useEffect(() => {
    if (!keepsVoice || dropped.current) return
    dropped.current = true
    void (async () => {
      const store = vaultNow()
      for (const rec of await store.all().catch(() => [])) {
        if (rec.noteId === noteKey(apiBase)) await forget(store, rec.id).catch(() => {})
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

  const itemRow = <EmojiReactions me={me} names={names} marks={d.reactions} anyEmoji onToggle={onItem} label={`Reactions to this ${noun}`} />
  // Which messages are drawn, in order, each with its place in the whole conversation (a message with no id is
  // addressed by that place, so skipping or moving a row never points a reaction at another message).
  const rows = d.messages.map((x, i) => ({ x, i })).filter(({ i }) => !(startAfterFirst && i === 0))
  const pinAt = pinned ? rows.findIndex(({ x }) => x.id === pinned.id) : -1
  if (pinAt > 0) rows.unshift(...rows.splice(pinAt, 1))
  if (compact) {
    const n = rows.length
    return (
      <section aria-label={`Conversation about this ${noun}`} className="mt-3">
        {itemRow}
        {n > 0 && <p className="mt-2 text-sm" style={{ color: MUTED }}>{n === 1 ? '1 reply' : `${n} replies`}</p>}
      </section>
    )
  }

  return (
    <section aria-label={`Conversation about this ${noun}`} className="mt-6" style={{ maxWidth: '640px' }}>
      {itemRow}

      {rows.length > 0 && (
        <ul className="mt-4">
          {rows.map(({ x, i }, n) => {
            const key = x.id ?? String(i)
            const at = x.id ?? i
            const name = names[x.by] ?? x.by
            const isPinned = n === 0 && pinAt >= 0
            const said = isPinned ? pinned!.mark : undefined
            const marks = (x.reactions ?? []).filter((m) => !(said && m.by === said.by && m.emoji === said.emoji))
            return (
              <li key={key} id={`m-${key}`} className="py-3" style={{ borderTop: `1px solid ${HAIRLINE}` }} {...(isPinned ? { 'data-pinned': '' } : {})}>
                {isPinned && <p className="mb-1 text-[14px] font-semibold" style={{ color: ACCENT }}>{pinned!.label}</p>}
                {/* The way to react stands at the end of the name's line, so a message nobody reacted to has no row for it. */}
                <div data-who="" className="flex items-center justify-between gap-3">
                  <p className="min-w-0 truncate text-sm" style={{ color: MUTED }}>
                    <span className="font-semibold" style={{ color: INK }}>{name}</span>{onPhone ? <span className="ml-2 text-[13px]">{formatWhen(x.at)}</span> : ''}
                  </p>
                  <EmojiReactions me={me} names={names} marks={marks} anyEmoji addOnly reactLabel="React to this message" onToggle={onMessage(at)} />
                </div>
                {x.quote && <blockquote className="mt-1 whitespace-pre-wrap pl-3 text-sm" style={{ color: MUTED, borderLeft: `2px solid ${HAIRLINE}` }}>{x.quote}</blockquote>}
                {x.recording && x.id
                  ? <VoiceBody message={x} name={name} mine={x.by === me} src={`${apiBase}/voice/${x.id}/audio`} onRetry={() => { void retry(x) }} />
                  : x.text && <p className="mt-1 whitespace-pre-wrap text-base" style={{ color: INK }}>{x.text}</p>}
                {x.images?.length ? <Pictures images={x.images} src={imageSrc} name={name} viewer={imageViewer} /> : null}
                {(marks.length > 0 || canDeleteMessage(x, me)) && <div {...(marks.length ? { 'data-given': '' } : {})} className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <EmojiReactions me={me} names={names} marks={marks} existingOnly onToggle={onMessage(at)} />
                  {canDeleteMessage(x, me) && (confirmDelete === key
                    ? <>
                        <button type="button" onClick={() => { setConfirmDelete(null); void change({ kind: 'delete', message: x.id }) }} className="px-2 text-sm font-semibold" style={{ color: DANGER, minHeight: 44 }}>Delete it</button>
                        <button type="button" onClick={() => setConfirmDelete(null)} className="px-2 text-sm" style={{ color: MUTED, minHeight: 44 }}>Keep it</button>
                      </>
                    : <button type="button" onClick={() => setConfirmDelete(key)} className="px-2 text-sm" style={{ color: MUTED, minHeight: 44 }}>Delete voice note</button>)}
                </div>}
              </li>
            )
          })}
        </ul>
      )}

      <div className="mt-4">
        {composer
          ? composer(send)
          : <>
              {pics.length > 0 && (
                <ul className="mb-2 flex flex-wrap gap-2" aria-label="Pictures to send">
                  {pics.map((p) => (
                    <li key={p.key} className="relative overflow-hidden rounded-xl" style={{ width: 80, height: 80, backgroundColor: HAIRLINE }}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL */}
                      <img src={p.preview} alt="" className="h-full w-full object-cover" />
                      <button type="button" onClick={() => unpick(p)} disabled={sending} aria-label="Remove this picture" className="absolute top-0 right-0 flex items-start justify-end p-1" style={{ width: 44, height: 44 }}>
                        <span aria-hidden="true" className="flex items-center justify-center rounded-full text-sm" style={{ width: 26, height: 26, backgroundColor: INK, color: ON_INK }}>✕</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="cw-voice-reply" style={fieldLook}>
              <VoiceField key={me} store={voiceStoreNow()} id={`discussion:${apiBase}`} member={me} label={`Write a reply about this ${noun}`} placeholder="Say it, or type a reply…"
                multiline value={reply} onChange={(v) => { setReply(v); if (!v.trim()) spoken.current = false }} {...(keepsVoice ? { attachRecording: 'ask' as const } : {})} newKey={newMessageId}
                {...((keepsVoice || wordsOnly) && transcribeUrl ? { transcribe: transcriberAt(transcribeUrl) } : {})}
                {...(wordsOnly ? { onHeard: () => { spoken.current = true } } : {})}
                onSend={(sent) => sendFromField(sent)} sendDisabled={sending || (!reply.trim() && !pics.length)}
                tools={sendImage && <>
                  <PhotoInput ref={picker} label="Choose pictures" accept="image/*" onFiles={pick} />
                  <button type="button" onClick={() => picker.current?.click()} disabled={sending || room <= 0} aria-label="Add a picture" title="Add a picture"
                    className="inline-flex items-center justify-center rounded-full disabled:opacity-40" style={{ color: MUTED, width: 44, height: 44 }}>
                    <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
                      <rect x="3" y="5" width="18" height="14" rx="3" /><circle cx="9" cy="10" r="1.6" /><path d="M4 17l5-5 4 4 3-3 4 4" />
                    </svg>
                  </button>
                </>}
                toast={fieldToast(setNote)} {...(keepsVoice || (wordsOnly && transcribeUrl) ? {} : { Mic: NoMic })} />
              </div>
            </>}
        {note && <p aria-live="polite" className="mt-2 text-sm" style={{ color: MUTED }}>{note}</p>}
        <p className="mt-2 text-sm" style={{ color: MUTED }}>{told}</p>
      </div>
      {hint && <p role="alert" className="mt-3 text-sm" style={{ color: DANGER }}>{hint}</p>}
    </section>
  )
}

// A kept voice reply: one bubble that plays in every state, with its transcript inside it once it arrives.
function VoiceBody({ message: x, name, mine, src, onRetry }: { message: Message; name: string; mine: boolean; src: string; onRetry(): void }) {
  return <div className="mt-1"><VoiceReplyBubble text={x.text} recording={x.recording!} name={name} mine={mine} src={src} onRetry={onRetry} /></div>
}

// The pictures a message carries, at their own shape, so nothing jumps as they load.
function Pictures({ images, src, name, viewer }: { images: CommentImage[]; src?: (image: CommentImage) => string; name: string; viewer?: (image: CommentImage, onClose: () => void) => ReactNode }) {
  const { muted, hairline } = useCowitnessTheme()
  const [open, setOpen] = useState<CommentImage | null>(null)
  const close = useCallback(() => setOpen(null), [])
  const count = images.length === 1 ? '1 picture' : `${images.length} pictures`
  if (!src) return <p className="mt-1 text-sm" style={{ color: muted }}>{count}</p>
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {images.map((im, i) => {
        const maxWidth = images.length === 1 ? '100%' : 'calc(50% - 4px)'
        const picture = (
          // eslint-disable-next-line @next/next/no-img-element -- the app's own address for it
          <img key={im.id} src={src(im)} width={im.width} height={im.height} loading="lazy"
            alt={images.length === 1 ? `Picture from ${name}` : `Picture ${i + 1} of ${images.length} from ${name}`}
            className="h-auto rounded-xl" style={{ maxWidth: viewer ? '100%' : maxWidth, maxHeight: '60dvh', width: 'auto', backgroundColor: hairline }} />
        )
        return viewer
          ? <button key={im.id} type="button" aria-label={images.length === 1 ? 'Open the picture' : `Open picture ${i + 1} of ${images.length}`} onClick={() => setOpen(im)} style={{ maxWidth }}>{picture}</button>
          : picture
      })}
      {open && viewer?.(open, close)}
    </div>
  )
}

// Where the discussion keeps no voice, the field draws no microphone.
function NoMic() { return null }

/** Sign-out: forget every unsent reply (words and kept recordings) this member left on this device, in every discussion.
 *  Other members' stay. `vaultName` is the one the app gives <Discussion>, if it gives one. */
export async function forgetDiscussionDrafts(me: string, vaultName?: string): Promise<void> {
  await forgetMemberDrafts(deviceVoiceStore(`${vaultDbName(vaultName)}-voice-field`), me)
}
