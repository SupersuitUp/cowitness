'use client'

import '@supersuit/components/button/styles.css'
import { Button, ButtonRow } from '@supersuit/components/button'
import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { PHOTO_LABEL, PHOTOS_LABEL, SEND_LABEL, VIDEO_LABEL } from '../share-labels.js'
import { SNAP_CAPTION_MAX } from '../snap-rules.js'
import { BottomSheet } from './bottom-sheet.js'
import { PhotoInput } from './photo-input.js'
import { SnapCamera } from './snap-camera.js'
import { openStream } from './dual-camera.js'
import { askForMotion } from './upright.js'
import { PickedPreview } from './picked-preview.js'
import { postSnap, postSnapItems, type SentSnap } from './snap-upload.js'
import { SNAP_ITEMS_MAX } from '../pluma-rules.js'
import type { TagChoice } from '../types.js'
import { clientFeatures } from './config.js'
import { VoiceNote } from './voice-note.js'
import { sendVoiceSnap, voiceSnapKey } from './voice-snap.js'
import { formatClock } from './recorder.js'
import { forget, indexedDbVault, keepMeta, keepNoteId, memoryVault } from './recording-vault.js'
import { sharesToAny, useLinkedApps } from './linked-apps.js'
import { fieldOn, useCowitnessTheme } from './theme.js'
import { CameraIcon, MicIcon, PhotosIcon, VideoIcon } from './icons.js'

// Two ways to a snap and one way to send it. Take a photo opens the camera and Choose a photo
// opens the library; both happen inside the tap, or iOS refuses them. Either one ends as files,
// and the sheet rises on them, for an optional caption and Send. With the carousels option there is ONE library
// picker, "Share one or more photos or videos", which takes several at once (up to SNAP_ITEMS_MAX, photos and videos
// mixed): a Photo button beside a Video button read as two kinds of post, and nobody could tell which made a gallery.
// Picked items show as a strip to reorder or trim,
// and go as ONE snap whose first item leads and whose rest the snap draws as a carousel. One item
// is sent exactly as a single snap always was. Each option the app turned on
// adds its own piece (a voice note, "just us", a tag) and with every option off nothing is added.
// "Just us" is offered only to a person the app says shares (`shares`), because the server refuses it
// from anyone else. With linked apps, each app the person has linked is offered as "Also share to",
// unticked every time the sheet opens, and never beside "just us", which stays here.
export function AddSnap({ tagChoices = [], languages, shares = false, stack = false }: {
  tagChoices?: TagChoice[]; languages?: readonly string[]; shares?: boolean
  /** From 1024 px, three ways stand one under another: this sits in a narrow column. Two share its line. */
  stack?: boolean
} = {}) {
  const theme = useCowitnessTheme()
  const { serif: SERIF, ink: INK, muted: MUTED, hairline: HAIRLINE, danger: DANGER, placeholder: PLACEHOLDER } = theme
  const FIELD = fieldOn(theme)
  const router = useRouter()
  const f = clientFeatures()
  const [justUs, setJustUs] = useState(false)
  const [tag, setTag] = useState('')
  const [also, setAlso] = useState<string[]>([])
  const linkedTo = (useLinkedApps(sharesToAny()).apps ?? []).filter((a) => a.shareTo && a.sending)
  const [voice, setVoice] = useState<{ blob: Blob; durationSec: number; id: string } | null>(null)
  const [recording, setRecording] = useState(false)
  const [language, setLanguage] = useState('auto')
  // A voice note whose send failed is held for the next visit, with what was typed for it. One that
  // was never sent is not: closing the sheet throws it away.
  const heldForResend = useRef(false)
  const photos = useRef<HTMLInputElement>(null)
  const videos = useRef<HTMLInputElement>(null)
  const more = useRef<HTMLInputElement>(null)
  // What was picked, in the order it will be posted. Each item keeps its own id for its preview.
  const [items, setItems] = useState<{ id: string; file: File }[]>([])
  const [trimmed, setTrimmed] = useState(false)
  const nextId = useRef(0)
  const file = items.length === 1 ? items[0].file : null
  const [caption, setCaption] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'failed'>('idle')
  // The back camera, asked for in the tap that opens the capture layer. Null: the layer is shut.
  const [camera, setCamera] = useState<Promise<MediaStream> | null>(null)
  const [progress, setProgress] = useState(0)
  // What an earlier Send of this same pick already stored, so trying again files it rather than
  // uploading it twice. A new pick, or closing the sheet, forgets it.
  const sent = useRef<SentSnap[] | null>(null)
  // Bytes the capture layer drew are already a normalized jpeg; running them through the upload
  // path's re-encode would be a second lossy generation on pixels that have been through one.
  const drawn = useRef<File | null>(null)

  // Everything the camera needs a gesture for happens here, the way the microphone is asked for
  // in the Witness tap: the permission and the stream both belong to this tap, not to an effect.
  // The FRONT camera opens first, because the selfie is the first of the two shots.
  // The motion sensor is asked for in the same tap: it is how a landscape snap comes out landscape.
  const openCamera = () => {
    void askForMotion()
    const opening = openStream('user')
    opening.catch(() => {})
    setCamera(opening)
  }

  // A snap the camera composed goes to the same sheet a picked photo goes to, with nothing
  // stored yet to reuse.
  const withIds = (files: File[]) => files.map((f) => ({ id: `pick-${nextId.current++}`, file: f }))
  // Any change to what is picked forgets what an earlier Send stored: the post is a different one now.
  const change = (next: { id: string; file: File }[]) => { sent.current = null; setItems(next) }
  const capped = (next: { id: string; file: File }[]) => { setTrimmed(next.length > SNAP_ITEMS_MAX); change(next.slice(0, SNAP_ITEMS_MAX)) }

  const captured = (taken: File) => { setCamera(null); drawn.current = taken; setTrimmed(false); change(withIds([taken])) }

  // A fresh pick from the home starts a new post; "Add more" on the open sheet adds to it.
  // With carousels off a snap is one picture, as it always was.
  const picked = (files: File[]) => { drawn.current = null; capped(withIds(f.carousels ? files : files.slice(0, 1))) }
  const added = (files: File[]) => capped([...items, ...withIds(files)])
  const remove = (i: number) => { setTrimmed(false); change(items.filter((_, j) => j !== i)) }
  const earlier = (i: number) => { const next = [...items]; [next[i - 1], next[i]] = [next[i], next[i - 1]]; change(next) }

  const pickInstead = () => { setCamera(null); photos.current?.click() }

  const close = () => {
    setItems([]); setTrimmed(false); setCaption(''); setState('idle'); setProgress(0); sent.current = null; drawn.current = null
    if (voice && !heldForResend.current) void forget(indexedDbVault() ?? memoryVault(), voice.id).catch(() => {})
    heldForResend.current = false
    setVoice(null); setJustUs(false); setTag(''); setAlso([])
  }

  // A voice note is already held in the phone's vault; what was typed for it is kept beside it
  // before the send, so a send that fails is resent later as it was meant. Let go once filed.
  const sendVoice = async (v: { blob: Blob; durationSec: number; id: string }, extra: { justUs?: boolean; tags?: string[]; alsoShareTo?: string[] }) => {
    const store = indexedDbVault() ?? memoryVault()
    const meta = { caption, language, ...extra }
    await keepMeta(store, v.id, meta)
    await sendVoiceSnap(v.blob, v.durationSec, v.id, meta, { onNewId: (fresh) => keepNoteId(store, v.id, voiceSnapKey(fresh)) })
    await forget(store, v.id)
  }

  const send = async () => {
    if ((!items.length && !voice) || state === 'sending') return
    setState('sending')
    const extra = { ...(justUs ? { justUs: true } : {}), ...(tag ? { tags: [tag] } : {}), ...(also.length && !justUs ? { alsoShareTo: also } : {}) }
    try {
      if (voice) await sendVoice(voice, extra)
      else if (file) await postSnap(file, caption, {
        onProgress: setProgress, composed: drawn.current === file,
        ...(sent.current?.[0] ? { sent: sent.current[0] } : {}),
        onSent: (s) => { sent.current = [s] },
        ...(Object.keys(extra).length ? { extra } : {}),
      })
      else if (items.length > 1) await postSnapItems(items.map((it) => it.file), caption, {
        onProgress: setProgress, composed: (f) => drawn.current === f,
        ...(sent.current ? { sent: sent.current } : {}),
        onSent: (s) => { sent.current = s },
        ...(Object.keys(extra).length ? { extra } : {}),
      })
      close()
      router.refresh()
    } catch {
      if (voice) heldForResend.current = true
      setState('failed')
    }
  }

  return (
    <>
      {/* The ways to share one thing, on one line. The word on each is short, and its full name is what a screen reader
          hears. Four do not fit a phone's width with their words whole, so they are two lines of two. */}
      {(() => {
        const ways = [
          f.doubleCamera && <Button key="camera" look="main" icon={<CameraIcon />} aria-label="Double camera photo" onClick={openCamera}>Camera</Button>,
          f.carousels && <Button key="photos" icon={<PhotosIcon />} aria-label="Share one or more photos or videos" onClick={() => photos.current?.click()}>{PHOTOS_LABEL}</Button>,
          !f.carousels && <Button key="photo" icon={<PhotosIcon />} onClick={() => photos.current?.click()}>{PHOTO_LABEL}</Button>,
          !f.carousels && <Button key="video" icon={<VideoIcon />} onClick={() => videos.current?.click()}>{VIDEO_LABEL}</Button>,
          f.voiceSnaps && <Button key="voice" icon={<MicIcon />} aria-label="Voice note" onClick={() => setRecording(true)}>Voice</Button>,
        ].filter(Boolean)
        const EDGE = 'mx-[var(--ss-gutter,1rem)]'
        return ways.length > 3
          ? <div className={`${EDGE} flex flex-col gap-2`}><ButtonRow>{ways.slice(0, 2)}</ButtonRow><ButtonRow>{ways.slice(2)}</ButtonRow></div>
          : <ButtonRow className={`${EDGE}${stack && ways.length > 2 ? ' lg:flex-col' : ''}`}>{ways}</ButtonRow>
      })()}
      {camera && (
        <SnapCamera stream={camera} onCapture={captured} onClose={() => setCamera(null)} onPickInstead={pickInstead} />
      )}
      {f.carousels ? (
        <PhotoInput ref={photos} label="Choose photos or videos" accept="image/*,video/*" multiple onFiles={picked} />
      ) : (
        <>
          <PhotoInput ref={photos} label="Choose a photo" accept="image/*" multiple={false} onFiles={picked} />
          <PhotoInput ref={videos} label="Choose a video" accept="video/*" multiple={false} onFiles={picked} />
        </>
      )}
      {f.carousels && <PhotoInput ref={more} label="Add more photos or videos" accept="image/*,video/*" multiple onFiles={added} />}
      {recording && (
        <BottomSheet title="Voice note" onClose={() => setRecording(false)}>
          <VoiceNote onCancel={() => setRecording(false)} onRecorded={(r) => { setRecording(false); sent.current = null; heldForResend.current = false; setVoice(r) }} />
        </BottomSheet>
      )}
      {(items.length > 0 || voice) && (
        <BottomSheet title="New moment" onClose={close} locked={state === 'sending'}>
          {items.length > 1 ? (
            <>
              <ul aria-label="Picked" className="-mx-1 mt-3 flex gap-2 overflow-x-auto px-1 pb-1" style={{ scrollbarWidth: 'none' }}>
                {items.map((it, i) => (
                  <li key={it.id} className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl" style={{ backgroundColor: HAIRLINE }}>
                    <PickedPreview photo={it} />
                    <button
                      type="button" aria-label={`Remove ${i + 1} of ${items.length}`} onClick={() => remove(i)} disabled={state === 'sending'}
                      className="absolute right-0 top-0 flex h-9 w-9 items-start justify-end p-1"
                    >
                      <span aria-hidden className="flex h-6 w-6 items-center justify-center rounded-full text-[14px] leading-none text-white" style={{ backgroundColor: 'rgba(42,35,27,.72)' }}>×</span>
                    </button>
                    {i > 0 && (
                      <button
                        type="button" aria-label={`Move ${i + 1} of ${items.length} earlier`} onClick={() => earlier(i)} disabled={state === 'sending'}
                        className="absolute bottom-0 left-0 flex h-9 w-9 items-end justify-start p-1"
                      >
                        <span aria-hidden className="flex h-6 w-6 items-center justify-center rounded-full text-[14px] leading-none text-white" style={{ backgroundColor: 'rgba(42,35,27,.72)' }}>‹</span>
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-center text-sm" style={{ color: MUTED }}>{`${items.length} in one post. The first one leads.`}</p>
            </>
          ) : (
            <div className="relative mx-auto mt-3 aspect-square w-40 overflow-hidden rounded-xl" style={{ backgroundColor: HAIRLINE }}>
              {file ? <PickedPreview photo={items[0]} fit="contain" /> : voice && (
                <span className="flex h-full w-full items-center justify-center text-[28px]" style={{ color: INK, fontFamily: SERIF }}>{formatClock(voice.durationSec)}</span>
              )}
            </div>
          )}
          {trimmed && <p className="mt-2 text-center text-sm" style={{ color: MUTED }}>{`A post holds up to ${SNAP_ITEMS_MAX}. The first ${SNAP_ITEMS_MAX} are kept.`}</p>}
          {f.carousels && items.length > 0 && items.length < SNAP_ITEMS_MAX && state !== 'sending' && (
            <button
              type="button" onClick={() => more.current?.click()}
              className="mx-auto mt-2 flex h-11 items-center justify-center px-4 text-[15px] font-medium" style={{ color: INK }}
            >
              Add more
            </button>
          )}
          {voice && languages?.length ? (
            <select
              aria-label="Language" value={language} onChange={(e) => setLanguage(e.target.value)}
              className="mx-auto mt-3 block h-11 rounded-2xl px-3 text-base" style={{ color: INK, border: `1px solid ${HAIRLINE}` }}
            >
              <option value="auto">Any language</option>
              {languages.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          ) : null}
          <label htmlFor="snap-caption" className="sr-only">Caption</label>
          <textarea
            id="snap-caption"
            value={caption}
            maxLength={SNAP_CAPTION_MAX}
            onChange={(e) => { setCaption(e.target.value); if (state === 'failed') setState('idle') }}
            placeholder="Add a caption, if you want"
            rows={2}
            className="mt-4 w-full resize-none rounded-2xl px-4 py-3 text-[17px] leading-relaxed focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-[color:var(--ring,currentColor)] placeholder:text-[color:var(--cowitness-placeholder)]"
            style={{ backgroundColor: FIELD, color: INK, fontFamily: SERIF, border: `1px solid ${HAIRLINE}`, ['--cowitness-placeholder' as string]: PLACEHOLDER }}
          />
          {f.justUs && shares && (
            <button
              type="button" role="switch" aria-checked={justUs} aria-label="Just us" onClick={() => { setJustUs(!justUs); setAlso([]) }}
              className="mt-3 flex h-11 w-full items-center justify-between text-sm" style={{ color: INK }}
            >
              <span>Just us</span><span style={{ color: MUTED }}>{justUs ? 'Only the people who share see this' : 'Off'}</span>
            </button>
          )}
          {!justUs && linkedTo.map((a) => {
            const on = also.includes(a.id)
            return (
              <button
                key={a.id} type="button" role="switch" aria-checked={on} aria-label={`Also share to ${a.name}`}
                onClick={() => setAlso(on ? also.filter((x) => x !== a.id) : [...also, a.id])}
                className="mt-3 flex h-11 w-full items-center justify-between text-sm" style={{ color: INK }}
              >
                <span>Also share to {a.name}</span><span style={{ color: MUTED }}>{on ? 'Yes, under your name' : 'Off'}</span>
              </button>
            )
          })}
          {f.tags && tagChoices.length > 0 && (
            <label className="mt-3 block text-sm" style={{ color: INK }}>
              Tag
              <select
                aria-label="Tag" value={tag} onChange={(e) => setTag(e.target.value)}
                className="mt-1 h-11 w-full rounded-2xl px-3 text-base" style={{ border: `1px solid ${HAIRLINE}` }}
              >
                <option value="">None</option>
                {tagChoices.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </label>
          )}
          <div className="mt-3 flex items-center justify-between">
            <span aria-live="polite" className="text-sm" style={{ color: state === 'failed' ? DANGER : MUTED }}>
              {state === 'failed' ? 'Not sent. Try again.' : state === 'sending' && progress > 0 ? `Sending ${Math.round(progress * 100)}%` : ''}
            </span>
            <Button look="main" onClick={send} disabled={state === 'sending'}>{state === 'sending' ? 'Sending' : SEND_LABEL}</Button>
          </div>
        </BottomSheet>
      )}
    </>
  )
}
