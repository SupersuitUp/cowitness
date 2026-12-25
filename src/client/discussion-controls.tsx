'use client'

import '@supersuit/components/reactions/styles.css'
import { useState, type CSSProperties, type TextareaHTMLAttributes } from 'react'
import { Reactions } from '@supersuit/components/reactions'
import { Face } from '@supersuit/components/face'
import { DISCUSSION_EMOJIS, isSingleEmoji, readEmoji } from '../discussion.js'
import { fieldOn, useCowitnessTheme, type ThemeTokens } from './theme.js'
import { faceOf, tonesOf } from './people.js'

// Controlled components: the host retains permissions, transport, attachments and notifications.
export function DiscussionInput(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const theme = useCowitnessTheme()
  const { ink: INK, serif: SERIF, hairline: HAIRLINE } = theme
  return <textarea rows={2} {...props}
    className={props.className ?? 'w-full resize-none rounded-2xl px-4 py-3 text-[17px] leading-relaxed'}
    style={{ backgroundColor: fieldOn(theme), color: INK, fontFamily: SERIF, border: `1px solid ${HAIRLINE}`, ...props.style, fontSize: '17px', minHeight: '44px' }} />
}

export function DiscussionSend({ busy, canSend, onSend, style }: {
  busy: boolean; canSend: boolean; onSend(): void; style?: CSSProperties
}) {
  const { ink: INK, onInk: ON_INK } = useCowitnessTheme()
  return <button type="button" disabled={busy || !canSend} onClick={onSend}
    className="rounded-full px-5 text-sm font-medium disabled:opacity-40"
    style={{ backgroundColor: INK, color: ON_INK, ...style, minHeight: 44 }}>{busy ? 'Sending' : 'Send'}</button>
}

/** A + that becomes a field for the phone's own emoji keyboard and hands back exactly one emoji; anything else typed is
 *  ignored. @deprecated `EmojiReactions` with `anyEmoji` holds this pick in its tray. Kept for a host with a row of its own. */
export function EmojiFreePick({ onPick, busy, style, accent: accentProp, hairline: hairlineProp, label = 'Add any emoji' }: {
  onPick(emoji: string): void; busy?: boolean; style?: CSSProperties; accent?: string; hairline?: string; label?: string
}) {
  const theme = useCowitnessTheme()
  const accent = accentProp ?? theme.accent
  const hairline = hairlineProp ?? theme.hairline
  const [picking, setPicking] = useState(false)
  const [draft, setDraft] = useState('')
  const close = () => { setPicking(false); setDraft('') }
  if (!picking) return <button type="button" disabled={busy} aria-label={label} title="Any emoji" onClick={() => setPicking(true)}
    className="rounded-full border px-0 text-xl disabled:opacity-40"
    style={{ borderColor: hairline, ...style, minHeight: 44, minWidth: 44 }}>+</button>
  return <input autoFocus type="text" value={draft} disabled={busy} aria-label="Pick any emoji" placeholder="Any emoji"
    enterKeyHint="done" autoComplete="off" autoCorrect="off" spellCheck={false}
    onChange={(e) => {
      const emoji = readEmoji(e.target.value)
      if (!emoji) { setDraft(e.target.value); return }
      close(); onPick(emoji)
    }}
    onBlur={close} onKeyDown={(e) => { if (e.key === 'Escape') close() }}
    className="rounded-full border px-3 text-xl"
    style={{ borderColor: accent, ...style, minHeight: 44, width: 120, fontSize: 20 }} />
}

// The colours the library's part reads, for a look that is not the library's own theme. A look made of the library's
// variables (LIBRARY_THEME) needs none: the page already holds them, by day and by night.
function lookOf(t: ThemeTokens, accent?: string, onMedia?: boolean): Record<string, string> {
  if (onMedia) return { '--foreground': '#ffffff', '--muted-foreground': '#ffffffcc', '--accent-ink': '#ffffff', '--ring': '#ffffff' }
  const own: Record<string, string> = accent && !accent.includes('--accent-ink') ? { '--accent-ink': accent } : {}
  if (t.ink.includes('--foreground')) return own
  return { '--foreground': t.ink, '--muted-foreground': t.muted, '--accent-ink': t.accent, '--border': t.hairline, '--popover': fieldOn(t), '--ring': t.ink, ...own }
}

/** What people gave a thing, and one small way to give one: the component library's `Reactions`, with the six quick picks
 *  every host shares. At rest it is only what was given and a smiley; the picks wait in a tray (0.10.0). */
export function EmojiReactions({ me, names, marks, busy, existingOnly, addOnly, anyEmoji, onToggle, quiet, picksShown, onMedia, label, reactLabel, accent }: {
  me: string; names: Record<string, string>; marks: { by: string; emoji: string }[]
  busy?: boolean; onToggle(emoji: string, value: boolean): void
  /** Only what was given, with no way to add one here. */
  existingOnly?: boolean
  /** The smiley alone, for the end of a line that is already there (a message's name). Draw what was given with
   *  `existingOnly` under the words. */
  addOnly?: boolean
  /** The tray ends in a + that opens the phone's own emoji keyboard and accepts one emoji (us-template#7). Opt-in, because a
   *  host whose server still checks the six would refuse the pick; turn it on once the host validates with isSingleEmoji. */
  anyEmoji?: boolean
  /** Under a message, where the row repeats: the smiley alone, never the word React. */
  quiet?: boolean
  /** The picks stay on the page. For a screen that is there to react, never under something being read. */
  picksShown?: boolean
  /** Over a picture or a video, which is dark in every look: white. */
  onMedia?: boolean
  /** The row's name for a screen reader. Default "Reactions". */
  label?: string
  /** The smiley's name for a screen reader. Default "React". */
  reactLabel?: string
  accent?: string
  /** @deprecated No effect since 0.10.0: nothing here has an outline. */
  hairline?: string
  /** @deprecated No effect since 0.10.0. */
  style?: CSSProperties
}) {
  const theme = useCowitnessTheme()
  // Between two people the tint already says whose it is. With more, the chip carries the faces of the others who gave it.
  const many = Object.keys(names).length > 2
  const tones = many ? tonesOf(names) : {}
  return <div style={{ display: 'contents', ...lookOf(theme, accent, onMedia) } as CSSProperties}>
    <Reactions me={me} names={names} marks={marks.filter((r) => isSingleEmoji(r.emoji))} quick={DISCUSSION_EMOJIS} busy={busy} onToggle={onToggle}
      {...(many ? { face: (id: string) => <Face person={faceOf(names, id)} tone={tones[id]} size={20} short /> } : {})}
      givenOnly={existingOnly} addOnly={addOnly} quiet={quiet} picksShown={picksShown} readEmoji={anyEmoji ? readEmoji : undefined}
      words={{ ...(label ? { given: label } : {}), ...(reactLabel ? { react: reactLabel } : {}) }} />
  </div>
}

// Raw strings preserve hosts' existing keys and formats. Storage is optional; a stale successful
// send may only clear the exact draft it sent, never newer words written while it was in flight.
export function readDiscussionDraft(key: string): string | null {
  try { return window.sessionStorage.getItem(key) } catch { return null }
}
export function writeDiscussionDraft(key: string, text: string): void {
  try { window.sessionStorage.setItem(key, text) } catch { /* optional storage */ }
}
export function clearDiscussionDraft(key: string, ifText?: string): void {
  try {
    if (ifText === undefined || window.sessionStorage.getItem(key) === ifText) window.sessionStorage.removeItem(key)
  } catch { /* optional storage */ }
}
