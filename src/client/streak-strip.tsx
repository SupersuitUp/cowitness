'use client'

import { useEffect, useState } from 'react'
import type { Member, MemberNames } from '../types.js'
import type { SnapRow } from '../format.js'
import { householdStreakOf, streaksOf, zonedStreaksOf, type Streak, type StreakZones } from '../streak.js'
import { clientFeatures } from './config.js'
import { useCowitnessTheme } from './theme.js'
import { otherIn } from './people.js'

const streakWord = (n: number) => `${n}-day streak`

function Pill({ label, s }: { label: string; s: Streak }) {
  const { serif: SERIF, ink: INK, muted: MUTED, hairline: HAIRLINE, accentTint: ACCENT_TINT } = useCowitnessTheme()
  return (
    <li className="flex-1 rounded-2xl px-3 py-2 text-center" style={{ backgroundColor: s.count > 0 ? ACCENT_TINT : HAIRLINE }}>
      <span className="block text-2xl" style={{ color: INK, fontFamily: SERIF, fontWeight: 500, opacity: s.count > 0 && !s.postedToday ? 0.55 : 1 }}>
        <span aria-hidden>{s.count > 0 ? '🔥' : ''}</span>{s.count}
      </span>
      <span className="block text-[11px] font-medium tracking-wide uppercase" style={{ color: MUTED }}>{label}</span>
    </li>
  )
}

// Days in a row each of you shared a snap, and days in a row you both did. A streak whose owner
// has not shared yet today is faded: still alive. Missing today ends it at midnight only when its grace
// day is already used or the rule has `graceDays: 0`; otherwise tomorrow still saves it. Rendered only after mount,
// because the day is read from a clock the server does not have.
//
// `timeZone` is the zone the streak is kept in: one named zone for everyone, or the zone each
// member keeps (`{ ana: 'America/Chicago', ben: 'America/New_York' }`), and a day then counts in
// EVERY zone in play rather than only its owner's, so neither of them loses an evening they
// shared. Without it the day is the phone's own calendar day, which is what this screen always
// counted and is right only for an app whose day IS the phone's: a phone an hour east of the zone
// the streak is kept in files an 11pm snap on the next day, opens a gap on every day its owner
// shared only late, and collapses that owner's streak and the together streak with it.
//
// The household streak is one count for everyone who shares, in the app's own time zone. A person
// who does not share (`shares` false) is shown no streak at all: a count over what they can see would
// be wrong, and one over everything would tell them private days exist.
// One missed day is held open through the whole next day, in every app, unless the app's streak
// rule says `graceDays: 0`: a day that ran past midnight is not the end of a streak.
const GRACE_DAYS = 1

const listOf = (xs: string[]) => (xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

export function StreakStrip({ rows, me, names, shares = true, timeZone }: { rows: SnapRow[]; me: Member; names: MemberNames; shares?: boolean; timeZone?: StreakZones }) {
  const { serif: SERIF, muted: MUTED } = useCowitnessTheme()
  const rule = clientFeatures().streak
  const [now, setNow] = useState<Date | null>(null)
  useEffect(() => setNow(new Date()), [])
  // An app with the streak off (streak: false) shows none, whatever rows it is handed.
  if (!now || !shares || rule === false) return null
  const graceDays = rule.graceDays ?? GRACE_DAYS
  if (rule.kind === 'household') {
    const h = householdStreakOf(rows, now, { ...rule, graceDays })
    return (
      <section aria-label="Streak" className="px-4">
        <ul className="flex gap-2"><Pill label="Days in a row" s={{ count: h.count, postedToday: h.capturedToday }} /></ul>
        <p className="mt-2 text-center text-[14px]" style={{ color: MUTED, fontFamily: SERIF }}>
          {h.capturedToday ? 'Something was shared today.' : h.count > 0 ? `Share something today to keep the ${h.count}-day streak.` : 'Share something today to start a streak.'}
          {h.skipUsedThisWeek ? ' One free skip used this week.' : ''}
        </p>
      </section>
    )
  }
  const keys = Object.keys(names)
  const s = timeZone ? zonedStreaksOf(rows, now, keys, timeZone, 0, graceDays) : streaksOf(rows, now, keys, 0, graceDays)
  // Everyone else, in the order the server named them: one pill each, so a group of three or more sees every person
  // (the strip once drew exactly one other, which hid the third member of a continent). Two people read as before.
  const others: Member[] = keys.filter((k) => k !== me)
  if (!others.length) others.push(otherIn(names, me))
  const mine = s[me]
  const waiting = others.filter((o) => !s[o]?.postedToday).map((o) => names[o])
  const shared = others.length === 1
    ? (waiting.length ? `Waiting on ${waiting[0]}.` : `${names[others[0]]} did too.`)
    : (waiting.length ? `Waiting on ${listOf(waiting)}.` : 'Everyone else did too.')
  return (
    <section aria-label="Streaks" className="px-4">
      <ul className="flex gap-2">
        <Pill label="You" s={mine} />
        {others.map((o) => <Pill key={o} label={names[o]} s={s[o]} />)}
        <Pill label="Together" s={s.together} />
      </ul>
      <p className="mt-2 text-center text-[14px]" style={{ color: MUTED, fontFamily: SERIF }}>
        {mine.postedToday
          ? `You shared today. ${shared}`
          : mine.count > 0
            ? `Share a snap today to keep your ${streakWord(mine.count)}.`
            : 'Share a snap today to start a streak.'}
      </p>
    </section>
  )
}
