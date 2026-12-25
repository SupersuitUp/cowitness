'use client'

import '@supersuit/components/face/styles.css'
import { Face } from '@supersuit/components/face'
import { useEffect, useState } from 'react'
import type { Member, MemberNames } from '../types.js'
import type { SnapRow } from '../format.js'
import { householdStreakOf, streaksOf, zonedStreaksOf, type Streak, type StreakZones } from '../streak.js'
import { clientFeatures } from './config.js'
import { useCowitnessTheme } from './theme.js'
import { faceOf, listOf, otherIn, tonesOf } from './people.js'

const streakWord = (n: number) => `${n}-day streak`

const BLANK = '\u00a0'

// One person's days in a row, with their face; `who` null is everyone together. Faded: alive, not shared yet today.
// `s` null: the count is not known yet, and its place is kept.
function Pill({ label, s, who, names, tone }: { label: string; s: Streak | null; who: string | null; names: MemberNames; tone?: number }) {
  const { serif: SERIF, ink: INK, muted: MUTED } = useCowitnessTheme()
  return (
    <li className="flex min-w-0 flex-1 basis-0 flex-col items-center gap-0.5 px-1 text-center">
      <span className="flex items-center gap-1 text-[24px] leading-tight" style={{ color: INK, fontFamily: SERIF, fontWeight: 500, opacity: s && s.count > 0 && !s.postedToday ? 0.6 : 1 }}>
        <span aria-hidden className="text-[18px]">{s && s.count > 0 ? '🔥' : ''}</span>{s ? s.count : BLANK}
      </span>
      <span className="flex max-w-full items-center justify-center gap-1.5 text-[13px]" style={{ color: MUTED }}>
        {who && <Face person={faceOf(names, who)} tone={tone} size={20} short />}
        <span className="truncate">{label}</span>
      </span>
    </li>
  )
}

// Days in a row each of you shared a snap, and days in a row you both did. A streak whose owner
// has not shared yet today is faded: still alive. Missing today ends it at midnight only when its grace
// day is already used or the rule has `graceDays: 0`; otherwise tomorrow still saves it. Counted only after mount,
// because the day is read from a clock the server does not have; the first paint keeps the strip's place, with everyone in
// it and the counts blank, so nothing under it moves when the counts arrive.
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

export function StreakStrip({ rows, me, names, shares = true, timeZone }: { rows: SnapRow[]; me: Member; names: MemberNames; shares?: boolean; timeZone?: StreakZones }) {
  const { muted: MUTED } = useCowitnessTheme()
  const rule = clientFeatures().streak
  const [now, setNow] = useState<Date | null>(null)
  useEffect(() => setNow(new Date()), [])
  // An app with the streak off (streak: false) shows none, whatever rows it is handed.
  if (!shares || rule === false) return null
  const graceDays = rule.graceDays ?? GRACE_DAYS
  if (rule.kind === 'household') {
    const h = now && householdStreakOf(rows, now, { ...rule, graceDays })
    return (
      <section aria-label="Streak" aria-busy={now ? undefined : true} className="px-[var(--ss-gutter,1rem)]">
        <ul className="flex"><Pill label="Days in a row" s={h && { count: h.count, postedToday: h.capturedToday }} who={null} names={names} /></ul>
        <p className="mt-1.5 text-center text-[14px]" style={{ color: MUTED }}>
          {!h ? BLANK : h.capturedToday ? 'Something was shared today.' : h.count > 0 ? `Share something today to keep the ${h.count}-day streak.` : 'Share something today to start a streak.'}
          {h?.skipUsedThisWeek ? ' One free skip used this week.' : ''}
        </p>
      </section>
    )
  }
  const keys = Object.keys(names)
  const s = !now ? null : timeZone ? zonedStreaksOf(rows, now, keys, timeZone, 0, graceDays) : streaksOf(rows, now, keys, 0, graceDays)
  // Everyone else, in the order the server named them: one pill each, so a group of three or more sees every person
  // (the strip once drew exactly one other, which hid the third member of a continent). Two people read as before.
  const others: Member[] = keys.filter((k) => k !== me)
  if (!others.length) others.push(otherIn(names, me))
  const mine = s && s[me]
  const tones = tonesOf(names)
  const waiting = others.filter((o) => !s?.[o]?.postedToday).map((o) => names[o])
  const shared = others.length === 1
    ? (waiting.length ? `Waiting on ${waiting[0]}.` : `${names[others[0]]} did too.`)
    : (waiting.length ? `Waiting on ${listOf(waiting)}.` : 'Everyone else did too.')
  return (
    <section aria-label="Streaks" aria-busy={now ? undefined : true} className="px-[var(--ss-gutter,1rem)]">
      <ul className="flex gap-1">
        <Pill label="You" s={mine} who={me} names={names} tone={tones[me]} />
        {others.map((o) => <Pill key={o} label={names[o]} s={s && s[o]} who={o} names={names} tone={tones[o]} />)}
        <Pill label="Together" s={s && s.together} who={null} names={names} />
      </ul>
      <p className="mt-1.5 text-center text-[14px]" style={{ color: MUTED }}>
        {!mine ? BLANK : mine.postedToday
          ? `You shared today. ${shared}`
          : mine.count > 0
            ? `Share a moment today to keep your ${streakWord(mine.count)}.`
            : 'Share a moment today to start a streak.'}
      </p>
    </section>
  )
}
