'use client'

import '@supersuit/components/button/styles.css'
import '@supersuit/components/card/styles.css'
import { Button } from '@supersuit/components/button'
import { Card } from '@supersuit/components/card'
import { useState, type ReactNode } from 'react'
import { PROMPT_TIME_LATEST, PROMPT_TIMES_MAX } from '../prompts.js'
import type { PromptSettings } from '../types.js'
import { clientConfig } from './config.js'
import { formatClockTime } from './format-when.js'
import { useCowitnessTheme } from './theme.js'

const said = (t: string[]) => (t.length < 2 ? t.join('') : `${t.slice(0, -1).join(', ')} and ${t[t.length - 1]}`)

// A person's own reminder times, and "Not today". The app's own notification switch goes inside,
// because reminders reach nobody until notifications are on. Each time is the phone's own time field, one a line.
export function CaptureReminders({ initial, children }: { initial: PromptSettings & { today: string }; children?: ReactNode }) {
  const { ink: INK, muted: MUTED, danger: DANGER, hairline: HAIRLINE } = useCowitnessTheme()
  const [s, setS] = useState<PromptSettings>({ times: initial.times, snoozedUntil: initial.snoozedUntil })
  const [draft, setDraft] = useState<string[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const snoozed = s.snoozedUntil !== null && s.snoozedUntil >= initial.today
  // Whether the save landed, so a refused edit keeps what was typed rather than throwing it away.
  const save = async (body: unknown): Promise<boolean> => {
    setFailed(false)
    const res = await fetch(`${clientConfig().apiBase}/prompts`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
    if (res?.ok) { setS((await res.json()) as PromptSettings); return true }
    setFailed(true)
    return false
  }
  const saveTimes = async () => {
    setSaving(true)
    if (await save({ times: [...new Set(draft!.filter(Boolean))].sort() })) setDraft(null)
    setSaving(false)
  }
  const change = (i: number, v: string) => setDraft((d) => d!.map((t, j) => (j === i ? v : t)))
  return (
    <div className="px-[var(--ss-gutter,1rem)]">
      <Card
        aria-label="Reminders" title="Reminders"
        line={draft ? undefined : snoozed ? 'Paused for today.' : s.times.length ? `At ${said(s.times.map(formatClockTime))}.` : 'None. Pick a time and your phone asks you for a moment.'}
        actions={draft
          ? <><Button look="main" busy={saving} onClick={saveTimes}>Save</Button><Button look="quiet" onClick={() => { setDraft(null); setFailed(false) }}>Cancel</Button></>
          : <>
              <Button size="small" onClick={() => setDraft(s.times.length ? s.times : [''])}>{s.times.length ? 'Change times' : 'Add a time'}</Button>
              {snoozed
                ? <Button size="small" look="quiet" onClick={() => save({ snoozeToday: false })}>Undo</Button>
                : s.times.length > 0 && <Button size="small" look="quiet" onClick={() => save({ snoozeToday: true })}>Not today</Button>}
            </>}
      >
        {draft && (
          <ul className="mt-3 flex flex-col gap-2">
            {draft.map((t, i) => (
              <li key={i} className="flex items-center gap-1">
                <input
                  type="time" aria-label={`Time ${i + 1}`} value={t} max={PROMPT_TIME_LATEST} onChange={(e) => change(i, e.target.value)}
                  className="h-11 min-w-0 flex-1 rounded-xl px-3 text-base" style={{ color: INK, border: `1px solid ${HAIRLINE}`, background: 'transparent' }}
                />
                <button type="button" aria-label={`Remove time ${i + 1}`} className="flex h-11 w-11 shrink-0 items-center justify-center" style={{ color: MUTED }} onClick={() => setDraft(draft.filter((_, j) => j !== i))}>
                  <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
                </button>
              </li>
            ))}
            {draft.length < PROMPT_TIMES_MAX && <li><Button size="small" look="quiet" onClick={() => setDraft([...draft, ''])}>Add another time</Button></li>}
          </ul>
        )}
        {failed && <p role="alert" className="mt-2 text-[14px]" style={{ color: DANGER }}>That did not save. Try again.</p>}
        {children}
      </Card>
    </div>
  )
}
