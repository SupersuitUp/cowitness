'use client'

import type { CSSProperties, MouseEvent } from 'react'
import { useCowitnessTheme } from './theme.js'

// THE SMALL ACTIONS UNDER A REPLY, AS ICONS. "Heart", "Discard recording" and "Paste" were plain words under every
// bubble, and a thread read as clutter beside the reaction chips above it. Each is now a 48 x 44 chip, the reaction chips' own size, in the
// reaction chips' own look (a hairline ring, the accent ring when pressed), with an inline icon and its words kept as
// the button's accessible name and hover title. One component, so every app that draws these actions draws the same
// chip; an app passes the icon and the words and keeps its own handler.

export type ReplyActionIcon = 'heart' | 'discard' | 'paste'

function Icon({ icon, filled }: { icon: ReplyActionIcon; filled: boolean }) {
  const common = { 'aria-hidden': true as const, width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, focusable: 'false' as const }
  if (icon === 'heart') return <svg {...common}><path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z" fill={filled ? 'currentColor' : 'none'} /></svg>
  // A bin: the recording goes away (only its own author sees this).
  if (icon === 'discard') return <svg {...common}><path d="M4.5 7h15" /><path d="M9.5 7V5h5v2" /><path d="M6.5 7l1 12.5h9l1-12.5" /><path d="M10.5 11v5" /><path d="M13.5 11v5" /></svg>
  // A clipboard with an arrow going into it: what was copied goes into the box (a bare clipboard reads as notes).
  return <svg {...common}><path d="M9 4.5H7.5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-12a2 2 0 0 0-2-2H15" /><path d="M9.5 3h5v3h-5z" /><g data-icon-part="arrow-in"><path d="M12 9.5v7" /><path d="M9 13.5l3 3 3-3" /></g></svg>
}

export function ReplyAction({ icon, label, pressed, onClick, onMouseDown, disabled, accent: accentProp, hairline: hairlineProp, color: colorProp, style, worded }: {
  icon: ReplyActionIcon
  /** The words a screen reader says and a pointer's hover shows ("Heart", "Discard recording", "Paste"). Drawn only
   *  when the action is worded. */
  label: string
  /** Draw the label beside the icon, in a pill. Paste is worded unless this is false: alone under a reply box, an icon
   *  with no word did not say what it does (cofounders-template#28). Heart and the bin sit beside a message, icon only. */
  worded?: boolean
  /** For a toggle (a heart): on draws it filled in the accent. Absent: not a toggle, and no pressed state is announced. */
  pressed?: boolean
  onClick(): void
  /** Paste keeps the box focused by refusing the mousedown's focus, so the keyboard stays up. */
  onMouseDown?(e: MouseEvent<HTMLButtonElement>): void
  disabled?: boolean
  accent?: string; hairline?: string
  /** The icon's colour when not pressed. Defaults to the theme's muted. */
  color?: string
  style?: CSSProperties
}) {
  const theme = useCowitnessTheme()
  const accent = accentProp ?? theme.accent
  const hairline = hairlineProp ?? theme.hairline
  const color = colorProp ?? theme.muted
  const on = pressed === true
  const words = worded ?? icon === 'paste'
  // The caller's style first: the pressed colours and the reaction chip's own size (48 x 44) always win. A worded action
  // is a pill as tall as the chip and never narrower than it, its word after the icon.
  const size = words ? { width: 'auto', height: 44, minHeight: 44, minWidth: 48, padding: '0 14px 0 12px', gap: 6 } : { width: 48, height: 44, minHeight: 44, minWidth: 44, padding: 0 }
  return <button type="button" aria-label={label} title={label} aria-pressed={pressed === undefined ? undefined : on}
    disabled={disabled} onMouseDown={onMouseDown} onClick={onClick}
    className="inline-flex shrink-0 items-center justify-center rounded-full border focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-40"
    style={{ background: 'transparent', ...style, borderColor: on ? accent : hairline, color: on ? accent : color, outlineColor: accent, ...size }}>
    <Icon icon={icon} filled={on} />
    {words && <span aria-hidden="true" style={{ fontSize: 15, lineHeight: '20px' }}>{label}</span>}
  </button>
}
