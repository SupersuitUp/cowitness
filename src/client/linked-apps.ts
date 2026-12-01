'use client'
import { useCallback, useEffect, useState } from 'react'
import { clientConfig, clientFeatures } from './config.js'

// One linked app as the signed-in person sees it: `sending` once they keep a key for it (they can
// share their moments there), `receiving` once they issued a key to it (it can share theirs here).
export interface MyLinkedApp { id: string; name: string; page?: string; shareTo: boolean; shareFrom: boolean; sending: boolean; receiving: boolean }

// The person's linked apps, asked of the server once per mount, and only when the app has links on
// (and `wanted`). Null until the answer arrives, and on any failure: nothing is offered then.
export function useLinkedApps(wanted = true): { apps: MyLinkedApp[] | null; reload(): void } {
  const links = clientFeatures().links
  const on = wanted && links !== false
  const [apps, setApps] = useState<MyLinkedApp[] | null>(null)
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!on) return
    let gone = false
    void fetch(`${clientConfig().apiBase}/links`)
      .then(async (r) => (r.ok ? ((await r.json()) as { apps?: MyLinkedApp[] }).apps ?? null : null))
      .catch(() => null)
      .then((a) => { if (!gone) setApps(a) })
    return () => { gone = true }
  }, [on, n])
  const reload = useCallback(() => setN((x) => x + 1), [])
  return { apps: on ? apps : null, reload }
}

// The name an app id is shown as, from the app's own settings.
export const linkedAppName = (id: string): string => {
  const l = clientFeatures().links
  return (l && l.apps.find((a) => a.id === id)?.name) || id
}

// Whether the app has any app its people can share to, so a screen need not ask the server otherwise.
export const sharesToAny = (): boolean => {
  const l = clientFeatures().links
  return l !== false && l.apps.some((a) => a.shareTo === true)
}
