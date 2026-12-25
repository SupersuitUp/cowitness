'use client'

import { useState, type ReactNode } from 'react'
import type { NoticeKind, NoticePrefs } from '../notices.js'
import { clientConfig } from './config.js'
import { useCowitnessTheme } from './theme.js'

// What each switch is called, unless the app words it its own way (a "moment" rather than a "snap").
export const NOTICE_LABELS: Readonly<Record<NoticeKind, string>> = Object.freeze({
  shared: 'A new snap',
  witnessed: 'Someone witnessed my snap',
  reaction: 'A reaction',
  comment: 'A comment',
  tagged: 'I was tagged',
})

// A person's Settings: a switch for each kind of notice, the app's own extras (its notification
// permission, say) as children, and Sign out. `initial` is what the store answers
// (`{ kinds: store.noticeKinds(), settings: await store.noticeSettings(me) }`); each tap is saved
// at once against `<apiBase>/notices`, and put back if the save fails.
export function NoticeSettings({ initial, labels, onSignOut, children }: {
  initial: { kinds: NoticeKind[]; settings: NoticePrefs }
  labels?: Partial<Record<NoticeKind, string>>
  onSignOut?: () => void | Promise<void>
  children?: ReactNode
}) {
  const { ink: INK, muted: MUTED, hairline: HAIRLINE, accent: ACCENT } = useCowitnessTheme()
  const [settings, setSettings] = useState<NoticePrefs>(initial.settings)
  const [saving, setSaving] = useState<NoticeKind | null>(null)
  const [failed, setFailed] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const label = (k: NoticeKind) => labels?.[k] ?? NOTICE_LABELS[k]

  const flip = async (k: NoticeKind) => {
    if (saving) return
    const value = !settings[k]
    setFailed(false); setSaving(k)
    setSettings((s) => ({ ...s, [k]: value }))
    const res = await fetch(`${clientConfig().apiBase}/notices`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [k]: value }),
    }).catch(() => null)
    const body = res?.ok ? ((await res.json().catch(() => null)) as { settings?: NoticePrefs } | null) : null
    if (body?.settings) setSettings(body.settings)
    else { setSettings((s) => ({ ...s, [k]: !value })); setFailed(true) }
    setSaving(null)
  }

  return (
    <div className="px-[var(--ss-gutter,1rem)]">
      <section aria-label="Notifications" className="rounded-2xl p-4" style={{ border: `1px solid ${HAIRLINE}` }}>
        <h2 className="text-sm" style={{ color: MUTED }}>Notify me about</h2>
        <ul className="mt-1">
          {initial.kinds.map((k) => (
            <li key={k} className="flex min-h-12 items-center justify-between gap-3" style={{ borderBottom: `1px solid ${HAIRLINE}` }}>
              <span id={`notice-${k}`} className="text-[15px]" style={{ color: INK }}>{label(k)}</span>
              <button
                type="button" role="switch" aria-checked={settings[k]} aria-labelledby={`notice-${k}`} disabled={saving !== null}
                onClick={() => { void flip(k) }}
                className="relative h-8 w-14 shrink-0 rounded-full transition-colors disabled:opacity-60"
                style={{ backgroundColor: settings[k] ? ACCENT : HAIRLINE }}
              >
                <span className="absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all" style={{ left: settings[k] ? '1.75rem' : '0.25rem' }} />
              </button>
            </li>
          ))}
        </ul>
        {failed && <p role="alert" className="mt-2 text-sm" style={{ color: MUTED }}>That did not save. Try again.</p>}
        {children}
      </section>
      {onSignOut && (
        <button
          type="button" disabled={signingOut}
          onClick={async () => { setSigningOut(true); try { await onSignOut() } finally { setSigningOut(false) } }}
          className="mt-6 h-12 w-full rounded-2xl text-[15px] disabled:opacity-60" style={{ color: INK, border: `1px solid ${HAIRLINE}` }}
        >
          {signingOut ? 'Signing out' : 'Sign out'}
        </button>
      )}
    </div>
  )
}
