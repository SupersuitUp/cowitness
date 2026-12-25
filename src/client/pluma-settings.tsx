'use client'

import { useEffect, useState } from 'react'
import { BottomSheet } from './bottom-sheet.js'
import { useCowitnessTheme } from './theme.js'

interface Mac { id: string; mac: string; createdAt: string }
interface Words { label: string; line: string; yes: string }
/** What the settings door answers (GET, and POST for one change). */
export interface PlumaSettingsAnswer {
  allowed: boolean
  posting: { on: boolean; at: string | null }
  kinds: Record<string, boolean>
  words: Words
  kindsList?: string[]
  macs: Mac[]
  paired?: { mac: string }
}

const SAVE_FAILED = 'That did not save. Try again.'
const connectedOn = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

// A switch drawn as the other settings draw theirs: a pill, the knob right and filled when on. The button is the
// 44 px tap area; the pill inside it is the look.
function Pill({ on, label, busy, onFlip }: { on: boolean; label: string; busy: boolean; onFlip: () => void }) {
  const { accent: ACCENT, hairline: HAIRLINE } = useCowitnessTheme()
  return (
    <button
      type="button" role="switch" aria-checked={on} aria-label={label} disabled={busy} onClick={onFlip}
      className="flex min-h-11 w-14 shrink-0 items-center justify-center disabled:opacity-60"
    >
      <span className="relative block h-8 w-14 rounded-full transition-colors" style={{ backgroundColor: on ? ACCENT : HAIRLINE }}>
        <span className="absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all" style={{ left: on ? '1.75rem' : '0.25rem' }} />
      </span>
    </button>
  )
}

// A member's own switches for their Pluma's posts, and the Macs paired to them. `initial` is what the
// settings door answers (GET `api`), drawn on the server. Off is one tap and saved at once. On asks
// first, in the app's own words, and only the press of the yes button sends the consent. With `pair`
// (the code in `?pair=`) the yes sheet opens on load, shows the code to check against the Mac, and
// the same yes connects the Mac. A save that fails puts the switch back and says so.
export function PlumaSettings({ api, pairApi, macsApi, initial, pair, kindLabels }: {
  api: string
  pairApi: string
  macsApi: string
  initial: PlumaSettingsAnswer
  pair?: string
  kindLabels?: Readonly<Record<string, string>>
}) {
  const { ink: INK, muted: MUTED, hairline: HAIRLINE, accent: ACCENT, onInk: ON_ACCENT } = useCowitnessTheme()
  const [sw, setSw] = useState(initial)
  const [macs, setMacs] = useState<Mac[]>(initial.macs ?? [])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [sheet, setSheet] = useState<'closed' | 'ask' | 'dead' | 'failed'>('closed')
  // The code in the address, held until it is used or put aside, so a later yes is a plain yes.
  const [code, setCode] = useState<string | undefined>(pair)
  const [connecting, setConnecting] = useState<string | null>(null)
  const [stuck, setStuck] = useState(false)
  const [knownIds, setKnownIds] = useState<string[] | null>(null)
  const [pairMac, setPairMac] = useState<string | null>(null)
  const [connected, setConnected] = useState(false)

  // A pairing code in the address: ask the server who is asking, then open the sheet.
  useEffect(() => {
    if (!pair || initial.allowed === false) return
    let live = true
    void (async () => {
      const res = await fetch(`${pairApi}?code=${encodeURIComponent(pair)}`).catch(() => null)
      if (!live) return
      if (res?.ok) {
        const body = (await res.json().catch(() => null)) as { mac?: string } | null
        if (!live) return
        setPairMac(body?.mac ?? null); setSheet('ask')
      } else setSheet(res && res.status === 404 ? 'dead' : 'failed')
    })()
    return () => { live = false }
  }, [pair, pairApi, initial.allowed])

  useEffect(() => {
    if (!connected) return
    const t = setTimeout(() => setConnected(false), 4000)
    return () => clearTimeout(t)
  }, [connected])

  // After the yes the Mac claims its key a few seconds later: re-read the settings until a Mac with a new id appears.
  useEffect(() => {
    if (connecting === null || knownIds === null) return
    let live = true
    const started = Date.now()
    const timer = setInterval(() => {
      void (async () => {
        const res = await fetch(api).catch(() => null)
        const body = res?.ok ? ((await res.json().catch(() => null)) as PlumaSettingsAnswer | null) : null
        if (!live) return
        if (body?.macs && body.macs.some((m) => !knownIds.includes(m.id))) {
          clearInterval(timer)
          setMacs(body.macs); setConnecting(null); setConnected(true)
        } else if (Date.now() - started >= 60000) {
          clearInterval(timer)
          setConnecting(null); setStuck(true)
        }
      })()
    }, 3000)
    return () => { live = false; clearInterval(timer) }
  }, [connecting, knownIds, api])

  if (initial.allowed === false) return null
  const { words } = sw
  const rowKinds = [...(sw.kindsList ?? []).filter((k) => k in sw.kinds), ...Object.keys(sw.kinds).filter((k) => !(sw.kindsList ?? []).includes(k))]

  async function save(change: Record<string, unknown>, optimistic: PlumaSettingsAnswer): Promise<PlumaSettingsAnswer | null> {
    const before = sw
    setBusy(true); setFailed(false); setSw(optimistic)
    const res = await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) }).catch(() => null)
    const body = res?.ok ? ((await res.json().catch(() => null)) as PlumaSettingsAnswer | null) : null
    setBusy(false)
    if (body?.posting && body.kinds) { setSw((s) => ({ ...s, posting: body.posting, kinds: body.kinds })); return body }
    setSw(before); setFailed(true)
    return null
  }

  const flipPosting = () => {
    if (sw.posting.on) void save({ posting: false }, { ...sw, posting: { on: false, at: sw.posting.at } })
    else setSheet('ask')
  }
  const sayYes = async () => {
    setSheet('closed')
    const used = code
    const body = await save(
      { posting: true, consent: words.label, ...(used ? { pair: used } : {}) },
      { ...sw, posting: { on: true, at: sw.posting.at } },
    )
    if (!body) return
    setCode(undefined)
    if (!used) return
    const fresh = body.macs ?? macs
    const before = macs.map((m) => m.id)
    if (fresh.some((m) => !before.includes(m.id))) { setMacs(fresh); setConnected(true); return }
    setStuck(false); setKnownIds(before); setConnecting(body.paired?.mac ?? pairMac ?? 'your Mac')
  }
  const putAside = () => { setSheet('closed'); setCode(undefined) }
  const flipKind = (k: string) => void save({ kind: k, on: !sw.kinds[k] }, { ...sw, kinds: { ...sw.kinds, [k]: !sw.kinds[k] } })

  const remove = async (m: Mac) => {
    const before = macs
    setFailed(false); setMacs((list) => list.filter((x) => x.id !== m.id))
    const res = await fetch(macsApi, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: m.id }) }).catch(() => null)
    if (!res?.ok) { setMacs(before); setFailed(true) }
  }

  const BUTTON = 'min-h-11 w-full rounded-full text-base'

  return (
    <div className="flex flex-col gap-5 px-[var(--ss-gutter,1rem)]">
      <section aria-label="Pluma posts" className="rounded-2xl p-4" style={{ border: `1px solid ${HAIRLINE}` }}>
        <div className="flex min-h-12 items-center justify-between gap-3">
          <div>
            <p className="text-[15px]" style={{ color: INK }}>Pluma posts</p>
            <p className="text-sm" style={{ color: MUTED }}>{sw.posting.on ? words.label : 'Off. Your Pluma posts nothing here.'}</p>
          </div>
          <Pill on={sw.posting.on} label="Pluma posts" busy={busy} onFlip={flipPosting} />
        </div>
        <p className="mt-2 text-[13px]" style={{ color: MUTED }}>{words.line}</p>
      </section>

      <section aria-label="Kinds of post" className="rounded-2xl p-4" style={{ border: `1px solid ${HAIRLINE}` }}>
        <h2 className="text-sm" style={{ color: MUTED }}>What your Pluma posts</h2>
        <ul className="mt-1">
          {rowKinds.map((k) => (
            <li key={k} className="flex min-h-12 items-center justify-between gap-3" style={{ borderBottom: `1px solid ${HAIRLINE}` }}>
              <span className="text-[15px]" style={{ color: INK }}>{kindLabels?.[k] ?? k}</span>
              <Pill on={sw.kinds[k]} label={k} busy={busy} onFlip={() => flipKind(k)} />
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Connected Macs" className="rounded-2xl p-4" style={{ border: `1px solid ${HAIRLINE}` }}>
        <h2 className="text-sm" style={{ color: MUTED }}>Connected Macs</h2>
        {connecting !== null && <p role="status" className="mt-1 text-sm" style={{ color: MUTED }}>Connecting {connecting}...</p>}
        {stuck && <p role="alert" className="mt-1 text-sm" style={{ color: MUTED }}>Your Mac has not finished connecting. Ask Pluma on your Mac to try again.</p>}
        {connected && <p role="status" className="mt-1 text-sm" style={{ color: INK }}>Connected</p>}
        {macs.length === 0 ? (
          <p className="mt-2 text-[15px]" style={{ color: MUTED }}>No Mac is connected.</p>
        ) : (
          <ul className="mt-1">
            {macs.map((m) => (
              <li key={m.id} className="flex min-h-12 items-center justify-between gap-3" style={{ borderBottom: `1px solid ${HAIRLINE}` }}>
                <div>
                  <p className="text-[15px]" style={{ color: INK }}>{m.mac}</p>
                  <p className="text-sm" style={{ color: MUTED }}>Connected {connectedOn(m.createdAt)}</p>
                </div>
                <button
                  type="button" aria-label={`Remove ${m.mac}`} onClick={() => { void remove(m) }}
                  className="min-h-11 min-w-11 shrink-0 rounded-full px-3 text-[15px]" style={{ color: INK, border: `1px solid ${HAIRLINE}` }}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {failed && <p role="alert" className="px-1 text-sm" style={{ color: MUTED }}>{SAVE_FAILED}</p>}

      {sheet === 'ask' && (
        <BottomSheet title="Let your Pluma post?" onClose={putAside}>
          {code && (
            <div className="mt-3">
              <p className="text-sm" style={{ color: MUTED }}>Check this matches the code on your Mac</p>
              <p
                className="mt-2 rounded-xl py-3 text-center text-3xl font-semibold"
                style={{ fontFamily: 'ui-monospace, Menlo, monospace', letterSpacing: '0.2em', border: `1px solid ${HAIRLINE}` }}
              >{code}</p>
              {pairMac && <p className="mt-3 text-[15px]" style={{ color: INK }}>Connect {pairMac}</p>}
            </div>
          )}
          <p className="mt-4 text-base font-medium" style={{ color: INK }}>{words.label}</p>
          <p className="mt-2 text-[15px]" style={{ color: MUTED }}>{words.line}</p>
          <button type="button" onClick={() => { void sayYes() }} className={`mt-6 ${BUTTON} font-medium`} style={{ backgroundColor: ACCENT, color: ON_ACCENT }}>
            {words.yes}
          </button>
          <button type="button" onClick={putAside} className={`mt-2 ${BUTTON}`} style={{ color: INK, border: `1px solid ${HAIRLINE}` }}>
            Not now
          </button>
        </BottomSheet>
      )}
      {(sheet === 'dead' || sheet === 'failed') && (
        <BottomSheet title="Connect a Mac" onClose={putAside}>
          <p className="mt-3 text-[15px]" style={{ color: INK }}>
            {sheet === 'dead' ? 'This code is no longer active. Ask Pluma on your Mac for a new one.' : 'That did not load. Try again.'}
          </p>
          <button type="button" onClick={putAside} className={`mt-6 ${BUTTON}`} style={{ color: INK, border: `1px solid ${HAIRLINE}` }}>
            Close
          </button>
        </BottomSheet>
      )}
    </div>
  )
}
