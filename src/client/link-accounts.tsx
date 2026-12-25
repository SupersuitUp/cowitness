'use client'

import { useEffect, useRef, useState } from 'react'
import { clientConfig, clientFeatures } from './config.js'
import { useLinkedApps, type MyLinkedApp } from './linked-apps.js'
import { useCowitnessTheme } from './theme.js'

// Where a person links their account here with their account in another app, once. Each linked app
// is one row, by the way moments go:
//
// - An app that shares HERE (`shareFrom`): "Link my <app> account" makes a key that can post only as
//   this person, and only moments. It is shown once, with a link that carries it to the other app's
//   own link page (in the address after `#`, which never reaches a server), and a copy to paste.
// - An app this one shares TO (`shareTo`): the key from that app is pasted here, or arrives in this
//   page's address from it, and is kept on the server. The address forgets it at once.
//
// Either side can unlink; unlinking here also closes the key at the other app.
const HANDOFF = /^#cowitness-link=([a-z0-9-]+):(\S+)$/

export function LinkAccounts() {
  const { ink: INK, muted: MUTED, hairline: HAIRLINE, onInk: ON_INK } = useCowitnessTheme()
  const links = clientFeatures().links
  const api = clientConfig().apiBase
  const { apps, reload } = useLinkedApps(links !== false)
  const [issued, setIssued] = useState<Record<string, string>>({})
  const [pasted, setPasted] = useState<Record<string, string>>({})
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const handedOver = useRef(false)

  const call = async (method: 'POST' | 'DELETE', path: string, body?: unknown) => {
    setBusy(true); setNote(null)
    const res = await fetch(`${api}/links/${path}`, {
      method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    }).catch(() => null)
    const out = (await res?.json().catch(() => null)) as Record<string, unknown> | null
    setBusy(false)
    if (!res?.ok) { setNote(typeof out?.error === 'string' ? out.error : 'That did not work. Try again.'); return null }
    return out ?? {}
  }
  const hold = async (app: string, key: string) => { if (await call('POST', `hold/${app}`, { key: key.trim() })) reload() }

  // A key handed over from the other app, in this page's address. Taken once, then wiped from the
  // address and its history entry, so it is never left on the screen or in the back stack.
  useEffect(() => {
    if (handedOver.current || links === false) return
    const m = HANDOFF.exec(window.location.hash)
    if (!m) return
    handedOver.current = true
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    if (links.apps.some((a) => a.id === m[1] && a.shareTo)) void hold(m[1], decodeURIComponent(m[2]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (links === false) return null
  if (!apps) return <p className="px-[var(--ss-gutter,1rem)] text-[15px]" style={{ color: MUTED }}>{note ?? ''}</p>

  const row = (a: MyLinkedApp) => (
    <div key={a.id} className="border-b py-4" style={{ borderColor: HAIRLINE }}>
      {a.shareTo && (a.sending ? (
        <div className="flex items-center justify-between">
          <span className="text-[15px]" style={{ color: INK }}>Linked to {a.name}</span>
          <button type="button" disabled={busy} onClick={async () => { if (await call('DELETE', `hold/${a.id}`)) reload() }} aria-label={`Unlink ${a.name}`} className="h-11 px-2 text-sm underline underline-offset-2 disabled:opacity-40" style={{ color: MUTED }}>Unlink</button>
        </div>
      ) : (
        <div>
          <p className="text-[15px]" style={{ color: INK }}>Share your moments to {a.name}</p>
          <p className="mt-1 text-[14px]" style={{ color: MUTED }}>In {a.name}, tap Link my account, then paste its key here.</p>
          <div className="mt-2 flex gap-2">
            <label htmlFor={`key-${a.id}`} className="sr-only">Key from {a.name}</label>
            <input
              id={`key-${a.id}`} value={pasted[a.id] ?? ''} onChange={(e) => setPasted({ ...pasted, [a.id]: e.target.value })}
              autoComplete="off" spellCheck={false} className="h-11 min-w-0 flex-1 rounded-2xl px-3 text-base" style={{ color: INK, border: `1px solid ${HAIRLINE}` }}
            />
            <button type="button" disabled={busy || !(pasted[a.id] ?? '').trim()} onClick={() => { void hold(a.id, pasted[a.id] ?? '') }} aria-label={`Link ${a.name}`} className="h-11 rounded-full px-5 text-sm font-medium disabled:opacity-40" style={{ backgroundColor: INK, color: ON_INK }}>Link</button>
          </div>
        </div>
      ))}
      {a.shareFrom && (issued[a.id] ? (
        <div className={a.shareTo ? 'mt-3' : ''}>
          <p className="text-[15px]" style={{ color: INK }}>Your key for {a.name}</p>
          <p className="mt-1 text-[14px]" style={{ color: MUTED }}>It lets {a.name} post your moments here, as you, and nothing else. It is shown only now.</p>
          <label htmlFor={`issued-${a.id}`} className="sr-only">Link key for {a.name}</label>
          <input id={`issued-${a.id}`} readOnly value={issued[a.id]} onFocus={(e) => e.target.select()} className="mt-2 h-11 w-full rounded-2xl px-3 text-base" style={{ color: INK, border: `1px solid ${HAIRLINE}` }} />
          <div className="mt-2 flex gap-3">
            <button type="button" onClick={() => { void navigator.clipboard?.writeText(issued[a.id]).then(() => setNote('Copied.'), () => {}) }} className="h-11 px-2 text-sm underline underline-offset-2" style={{ color: MUTED }}>Copy</button>
            {a.page && <a href={`${a.page}#cowitness-link=${links.self}:${encodeURIComponent(issued[a.id])}`} className="flex h-11 items-center px-2 text-sm underline underline-offset-2" style={{ color: INK }}>Open {a.name} to finish</a>}
          </div>
        </div>
      ) : a.receiving ? (
        <div className={`flex items-center justify-between ${a.shareTo ? 'mt-3' : ''}`}>
          <span className="text-[15px]" style={{ color: INK }}>{a.name} can share your moments here</span>
          <button type="button" disabled={busy} onClick={async () => { if (await call('DELETE', `issue/${a.id}`)) reload() }} aria-label={`Stop ${a.name}`} className="h-11 px-2 text-sm underline underline-offset-2 disabled:opacity-40" style={{ color: MUTED }}>Unlink</button>
        </div>
      ) : (
        <button
          type="button" disabled={busy}
          onClick={async () => { const out = await call('POST', `issue/${a.id}`); if (typeof out?.key === 'string') { setIssued({ ...issued, [a.id]: out.key }); reload() } }}
          className={`h-12 w-full rounded-2xl text-[15px] disabled:opacity-40 ${a.shareTo ? 'mt-3' : ''}`} style={{ color: INK, border: `1px solid ${HAIRLINE}` }}
        >
          Link my {a.name} account
        </button>
      ))}
    </div>
  )

  return (
    <div className="px-[var(--ss-gutter,1rem)]">
      {apps.map(row)}
      {note && <p aria-live="polite" className="mt-3 text-sm" style={{ color: MUTED }}>{note}</p>}
    </div>
  )
}
