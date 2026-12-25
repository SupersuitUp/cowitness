'use client'

import { useInsertionEffect, useState, type CSSProperties, type TextareaHTMLAttributes } from 'react'
import { DISCUSSION_EMOJIS, isSingleEmoji } from '../discussion.js'
import { fieldOn, useCowitnessTheme } from './theme.js'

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

/** The last grapheme typed into the free pick, so a keyboard that inserts beside earlier text still works. */
function lastGrapheme(text: string): string {
  const Seg = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter
  if (!Seg) return text.trim()
  const parts = [...new Seg(undefined, { granularity: 'grapheme' }).segment(text.trim())]
  return parts.length ? parts[parts.length - 1].segment : ''
}

// A + that becomes a field for the phone's own emoji keyboard and hands back exactly one emoji.
// Exported so a host with its own reaction row (a game, a card) gets the same pick without
// rebuilding it; anything typed that is not one emoji is ignored.
export function EmojiFreePick({ onPick, busy, style, accent: accentProp, hairline: hairlineProp, label = 'Add any emoji', overflow }: {
  onPick(emoji: string): void; busy?: boolean; style?: CSSProperties; accent?: string; hairline?: string; label?: string
  /** In a reaction row, past the fifth chip: hidden behind More on a screen under 360 px. */
  overflow?: boolean
}) {
  const theme = useCowitnessTheme()
  const accent = accentProp ?? theme.accent
  const hairline = hairlineProp ?? theme.hairline
  const [picking, setPicking] = useState(false)
  const [draft, setDraft] = useState('')
  const close = () => { setPicking(false); setDraft('') }
  if (!picking) return <button type="button" data-overflow={overflow ? '' : undefined} disabled={busy} aria-label={label} title="Any emoji" onClick={() => setPicking(true)}
    className="rounded-full border px-0 text-xl disabled:opacity-40"
    style={{ borderColor: hairline, ...style, minHeight: 44, minWidth: 44 }}>+</button>
  return <input autoFocus type="text" data-overflow={overflow ? '' : undefined} value={draft} disabled={busy} aria-label="Pick any emoji" placeholder="Any emoji"
    enterKeyHint="done" autoComplete="off" autoCorrect="off" spellCheck={false}
    onChange={(e) => {
      const emoji = lastGrapheme(e.target.value)
      if (!isSingleEmoji(emoji)) { setDraft(e.target.value); return }
      close(); onPick(emoji)
    }}
    onBlur={close} onKeyDown={(e) => { if (e.key === 'Escape') close() }}
    className="rounded-full border px-3 text-xl"
    style={{ borderColor: accent, ...style, minHeight: 44, width: 120, fontSize: 20 }} />
}

// The six quick picks come first, then any other emoji someone has already used here, in the
// order it first appeared, so a free pick is visible and tappable by everyone. `anyEmoji` adds a
// free pick: a + that opens the phone's own emoji keyboard and accepts one emoji (us-template#7).
// It is opt-in because a host whose server still checks the six would refuse the pick; turn it on
// once the host validates with isSingleEmoji.
export function EmojiReactions({ me, names, marks, busy, existingOnly, anyEmoji, onToggle, style, accent: accentProp, hairline: hairlineProp }: {
  me: string; names: Record<string, string>; marks: { by: string; emoji: string }[];
  busy?: boolean; existingOnly?: boolean; anyEmoji?: boolean; onToggle(emoji: string, value: boolean): void; style?: CSSProperties
  accent?: string; hairline?: string
}) {
  const theme = useCowitnessTheme()
  const accent = accentProp ?? theme.accent
  const hairline = hairlineProp ?? theme.hairline
  const quick = DISCUSSION_EMOJIS as readonly string[]
  const extras = [...new Set(marks.map((r) => r.emoji))].filter((e) => !quick.includes(e) && isSingleEmoji(e))
  const [open, setOpen] = useState(false)
  useReactionRowSheet()
  const chips = [...quick, ...extras].flatMap((emoji) => {
    const people = [...new Set(marks.filter((r) => r.emoji === emoji).map((r) => r.by))]
    if (existingOnly && !people.length) return []
    const mine = people.includes(me)
    return [(overflow: boolean) => <button key={emoji} type="button" disabled={busy} aria-pressed={mine} data-overflow={overflow ? '' : undefined}
      aria-label={existingOnly ? `${emoji} from ${people.map((m) => names[m] ?? m).join(', ')}` : `${mine ? 'Remove' : 'Add'} ${emoji}`}
      title={people.map((m) => names[m] ?? m).join(', ')} onClick={() => onToggle(emoji, !mine)}
      className={`rounded-full border text-xl disabled:opacity-40 ${people.length ? 'px-2.5' : 'px-0'}`}
      style={{ borderColor: mine ? accent : hairline, ...(mine ? { backgroundColor: theme.accentTint } : {}), ...style, minHeight: 44, minWidth: 44 }}>
      {emoji}{people.length > 0 && <span className="ml-1 text-sm">{people.length}</span>}
    </button>]
  })
  if (anyEmoji && !existingOnly) chips.push((overflow) => <EmojiFreePick key="any" overflow={overflow} busy={busy} accent={accent} hairline={hairline} style={style}
    onPick={(emoji) => { if (!marks.some((r) => r.by === me && r.emoji === emoji)) onToggle(emoji, true) }} />)
  const more = chips.length > NARROW_SHOWN && !open
  return <div className="flex flex-wrap gap-1" role="group" aria-label={existingOnly ? 'Reactions' : 'Choose a reaction'}
    data-reaction-row="" data-open={open ? '' : undefined}>
    {chips.map((chip, i) => chip(i >= NARROW_SHOWN))}
    {more && <button type="button" data-reaction-more="" aria-label="More reactions" aria-expanded={false} onClick={() => setOpen(true)}
      className="rounded-full border px-3 text-sm disabled:opacity-40"
      style={{ borderColor: hairline, ...style, minHeight: 44, minWidth: 44 }}>More</button>}
  </div>
}

// UNDER 360 PX THE ROW IS FIVE AND A MORE CHIP (cowitness#13, the owner's decision: "On screens under 360 px the reaction row
// now shows five reactions and a More chip that opens the rest. Wider screens are unchanged."). Six quick picks and the +
// wrapped their last chip onto a line of their own on a 320 px phone. The width is a media query in one sheet in the page's
// head (as the karaoke word states are), never a measurement of the row, so it holds at every width with no reflow loop.
const NARROW_SHOWN = 5
const ROW_SHEET_ID = 'cowitness-reaction-row'
export const REACTION_ROW_CSS = '@media (max-width: 359.98px) { [data-reaction-row]:not([data-open]) > [data-overflow] { display: none !important; } }\n'
  + '@media (min-width: 360px) { [data-reaction-row] > [data-reaction-more] { display: none !important; } }'
function useReactionRowSheet() {
  useInsertionEffect(() => {
    if (typeof document === 'undefined' || document.getElementById(ROW_SHEET_ID)) return
    const el = document.createElement('style')
    el.id = ROW_SHEET_ID
    el.textContent = REACTION_ROW_CSS
    document.head.appendChild(el)
  }, [])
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
