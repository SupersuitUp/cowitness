'use client'

import '@supersuit/components/button/styles.css'
import '@supersuit/components/switch-row/styles.css'
import { Button } from '@supersuit/components/button'
import { SwitchList, SwitchRow } from '@supersuit/components/switch-row'
import { useRef, useState, type ReactNode } from 'react'
import type { NoticeKind, NoticePrefs } from '../notices.js'
import { clientConfig } from './config.js'
import { SectionLabel } from './section-label.js'

// What each switch is called, unless the app words it its own way (a "moment" rather than a "snap").
export const NOTICE_LABELS: Readonly<Record<NoticeKind, string>> = Object.freeze({
  shared: 'A new snap',
  witnessed: 'Someone witnessed my snap',
  reaction: 'A reaction',
  comment: 'A comment',
  tagged: 'I was tagged',
})

// A person's Settings: a switch for each kind of notice, the app's own extras (its notification
// permission, say) as children, and Sign out, last and apart. `initial` is what the store answers
// (`{ kinds: store.noticeKinds(), settings: await store.noticeSettings(me) }`); each tap is saved
// at once against `<apiBase>/notices`, and put back if the save fails, which is said on the row it happened to.
// The switches are the component library's: the whole row is the switch.
export const NOTICE_SAVE_FAILED = 'That did not save. Try again.'

export function NoticeSettings({ initial, labels, onSignOut, children }: {
  initial: { kinds: NoticeKind[]; settings: NoticePrefs }
  labels?: Partial<Record<NoticeKind, string>>
  onSignOut?: () => void | Promise<void>
  children?: ReactNode
}) {
  const [settings, setSettings] = useState<NoticePrefs>(initial.settings)
  // One save at a time, as before. Held in a ref too, so a second tap in the same moment is dropped before the screen
  // has drawn the first.
  const saving = useRef(false)
  const [failed, setFailed] = useState<NoticeKind | null>(null)
  const [signingOut, setSigningOut] = useState(false)
  const label = (k: NoticeKind) => labels?.[k] ?? NOTICE_LABELS[k]

  const flip = async (k: NoticeKind) => {
    if (saving.current) return
    saving.current = true
    const value = !settings[k]
    setFailed(null)
    setSettings((s) => ({ ...s, [k]: value }))
    const res = await fetch(`${clientConfig().apiBase}/notices`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [k]: value }),
    }).catch(() => null)
    const body = res?.ok ? ((await res.json().catch(() => null)) as { settings?: NoticePrefs } | null) : null
    if (body?.settings) setSettings(body.settings)
    else { setSettings((s) => ({ ...s, [k]: !value })); setFailed(k) }
    saving.current = false
  }

  return (
    <div className="px-[var(--ss-gutter,1rem)]">
      <section aria-label="Notifications">
        <SectionLabel className="mb-2.5 px-1">Notify me about</SectionLabel>
        <SwitchList label="Notify me about">
          {initial.kinds.map((k) => (
            <SwitchRow key={k} label={label(k)} checked={settings[k]} onChange={() => { void flip(k) }}
              {...(failed === k ? { status: { state: 'failed' as const, words: NOTICE_SAVE_FAILED } } : {})} />
          ))}
        </SwitchList>
        {children}
      </section>
      {onSignOut && (
        <Button
          look="second" wide className="mt-8" busy={signingOut} busyWords="Signing out"
          onClick={async () => { setSigningOut(true); try { await onSignOut() } finally { setSigningOut(false) } }}
        >
          Sign out
        </Button>
      )}
    </div>
  )
}
