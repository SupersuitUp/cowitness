import { afterAll, beforeAll, describe, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { render } from '@testing-library/react'
import { golden } from './golden.js'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))

import { CowitnessHome } from '../../src/client/cowitness-home.js'
import { SnapDetail } from '../../src/client/snap-detail.js'
import { SnapsArchive } from '../../src/client/snaps-archive.js'
import { StreakStrip } from '../../src/client/streak-strip.js'
import { AddSnap } from '../../src/client/add-snap.js'
import { snapRow } from '../../src/format.js'
import type { SnapView } from '../../src/types.js'

const NAMES = { ana: 'Ana', ben: 'Ben' }
const view = (id: string, by: string, o: Partial<SnapView> = {}): SnapView => ({
  id, by, caption: 'a caption', kind: 'photo', takenAt: '2026-09-30T08:00:00', width: 3, height: 4,
  paths: { original: 'o', display: 'd', thumb: 't' }, witnessedAt: null, hiddenAt: null,
  createdAt: '2026-09-30T09:00:00.000Z', thumbUrl: 'https://img/t', displayUrl: 'https://img/d', ...o,
})
const snaps = [
  view('s1', 'ben'),
  view('s2', 'ana', { witnessedAt: '2026-09-30T10:00:00.000Z', createdAt: '2026-09-29T09:00:00.000Z' }),
  view('s3', 'ana', { kind: 'video', video: { path: 'v', posterPath: null, durationSec: 7, contentType: 'video/mp4' }, thumbUrl: null, displayUrl: null, videoUrl: 'https://img/v', posterUrl: null }),
  view('s4', 'ben', { hiddenAt: '2026-09-30T11:00:00.000Z' }),
]
const rows = snaps.map((s) => snapRow(s, s.thumbUrl))

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.parse('2026-09-30T20:00:00.000Z')) })
afterAll(() => { vi.useRealTimers() })

// Until 0.10.0 this file proved that an app with every option off drew exactly what 0.1.3 drew. 0.10.0 changed the look
// of every screen on purpose, so that promise is retired for screens (CHANGELOG, 0.10.0). The recording was made once
// more, from 0.10.0, and holds from here on: with every option off, a later version draws these screens exactly as
// 0.10.0 does, so an option that is off never shows. The server's golden (server.test.ts) is still 0.1.3's own, untouched.
describe('options off: every screen is as 0.10.0 draws it', () => {
  it('reproduces the recorded screens', () => {
    const html = (el: ReactElement) => render(el).container.innerHTML
    golden('screens', {
      home: html(<CowitnessHome rows={rows.slice(0, 1)} streak={rows} witnessed={1} queue={[snaps[0]]} me="ana" names={NAMES} />),
      homeEmpty: html(<CowitnessHome rows={[]} streak={[]} witnessed={0} queue={[]} me="ana" names={NAMES} />),
      detailMine: html(<SnapDetail snap={{ ...snaps[1], comments: [{ id: 'c1', by: 'ben', text: 'lovely', at: '2026-09-30T10:00:00.000Z' }] }} me="ana" names={NAMES} />),
      detailVideo: html(<SnapDetail snap={snaps[2]} me="ben" names={NAMES} />),
      archive: html(<SnapsArchive rows={rows} me="ana" names={NAMES} />),
      archiveEmpty: html(<SnapsArchive rows={[]} me="ana" names={NAMES} />),
      streak: html(<StreakStrip rows={rows} me="ana" names={NAMES} />),
      addSnap: html(<AddSnap />),
    })
  })
})
