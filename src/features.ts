// Which of Cowitness's options an app turned on. Every option is off unless the host says
// otherwise, and the defaults are exactly how the package behaved before options existed.
export type Witnessing = 'each-other' | 'audience'
export type HomeWindow = 'open' | 'today' | 'open-or-recent'
export type HouseholdStreakRule = { kind: 'household'; timeZone: string; since: string; freeSkipsPerWeek: 0 | 1; graceDays?: 0 | 1 }
export type StreakRule = { kind: 'each-and-together'; graceDays?: 0 | 1 } | HouseholdStreakRule

export interface CowitnessFeatures {
  /** each-other: everyone shares and witnesses everyone else. audience: people() says who shares and who witnesses, and each witness has their own seen. */
  witnessing: Witnessing
  /** A voice note can be shared as a snap. */
  voiceSnaps: boolean
  /** A snap can be marked visible to the people who share only. */
  justUs: boolean
  /** A snap can be tagged from a list the app supplies. */
  tags: boolean
  /** The share sheet offers the double camera. */
  doubleCamera: boolean
  /** Capture reminders at each person's own times, one person per reminder. */
  prompts: boolean
  /** each-and-together: a streak per person and one together, in the phone's own day. household: one count for everyone who shares, in one time zone, from a start date. Either kind holds one missed day open through the whole next day (graceDays, default 1; 0 turns it off). false: no streak anywhere, neither drawn nor sent (an app where a broken streak would read as guilt). */
  streak: StreakRule | false
  /** open: the home holds what nobody has witnessed yet, and the shelf what has been. today: the home holds the last 24 hours, witnessed or not, and the shelf everything older. open-or-recent: the home holds everything unwitnessed and everything shared in the last 48 hours, and the shelf what is both witnessed and older. Nothing is ever deleted either way. */
  home: HomeWindow
  /** false: this app shares with no other app. Otherwise this app's own id and the apps a person may link: a moment of their own can go to an app with `shareTo`, and an app with `shareFrom` can send theirs here. */
  links: Links | false
  /** The snap page tells the person who shared it who witnessed it and when, and shows everyone every reaction with who gave it, spoken ones included. */
  receipts: boolean
  /** A member's Pluma can file moments through the app's pluma door (host.pluma). Off: the door answers 404. */
  plumaPosts: boolean
  /**
   * A member connects a computer once and its key (`cwp1_...`) opens the doors the app lists (host.keys): one yes on the
   * app's own connect sheet. The app's routes ask `memberFromKey(host, req, door)`. Off: the keys routes answer 404.
   */
  memberKeys: boolean
  /**
   * A member may pick several photos and videos for one snap (up to SNAP_ITEMS_MAX), drawn as a carousel: the pickers
   * select many, the sheet shows them as a strip, and the photo and video doors take `more`. Off: one picture a snap,
   * exactly as before, and a `more` in a filing is refused 400.
   */
  carousels: boolean
  /**
   * The screens are laid out for a wide window too: from 640 px the archive grid shows 4 tiles a row, from 1024 px 5,
   * so a desktop never draws three tiles each a third of the page. Off: 3 a row at every width, exactly as before.
   */
  wide: boolean
  /**
   * The witness session offers an Auto next switch. It starts off, and each person's choice is kept on their phone. On: a
   * photo moves to the next snap after AUTO_ADVANCE_SEC quiet seconds, shown as a countdown; a video moves when it ends; a
   * voice snap waits for Next. The countdown stops while the person types, talks, reacts or saves. Off: no switch, and
   * the session moves only on Next or a swipe up, exactly as before.
   */
  autoAdvance: boolean
  /**
   * The end of a witness session lists the snaps just witnessed, each one tap from its own page to react or comment, and
   * stays open until Close. Off: "You're all caught up" closes itself after two seconds, exactly as before.
   */
  reviewAtEnd: boolean
  /**
   * Any one emoji on each message under a snap, drawn as a reaction row under it (patch kind 'comment-reaction'). An old
   * heart counts as a ❤️ in the row. Off: the patch is refused as an unknown kind and no row is drawn, exactly as before.
   */
  commentReactions: boolean
  /**
   * Each archive tile with reactions or comments carries a small badge with both counts ("2 reactions, 1 comment").
   * Off: no badge, exactly as before.
   */
  tileReactions: boolean
  /**
   * A moment's conversation is the shared discussion (createDiscussions, host.discussion) instead of the comments on its
   * own record, all of it at once: the moment screen draws <Discussion>; what a witness types, says or reacts with is
   * written there; the old comment patches are refused; and counts, receipts and the new dot read it. Off: a moment
   * keeps its own comments, exactly as before.
   */
  sharedDiscussion: boolean
}

/**
 * One other app built on Cowitness that a person may link to this one. `api` is where that app
 * mounted its handlers (its `<api>/links` routes sit under it), `page` the page its people link
 * from. `shareTo`: people here can share their own moments there. `shareFrom`: people there can
 * share theirs here, each with a key this app issues to them.
 */
export interface LinkedApp { id: string; name: string; api: string; page?: string; shareTo?: boolean; shareFrom?: boolean }
export interface Links { self: string; apps: LinkedApp[] }

export const DEFAULT_FEATURES: Readonly<CowitnessFeatures> = Object.freeze({
  witnessing: 'each-other', voiceSnaps: false, justUs: false, tags: false, doubleCamera: true, prompts: false,
  streak: Object.freeze({ kind: 'each-and-together' }) as StreakRule, home: 'open', links: false, receipts: false, plumaPosts: false, memberKeys: false, carousels: false,
  wide: false, autoAdvance: false, reviewAtEnd: false, commentReactions: false, tileReactions: false,
  sharedDiscussion: false,
})

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/

function knownZone(tz: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false }
}

// A wrong setting is the app's mistake, found when the app starts rather than when a person taps.
// A misspelt option name would leave the option silently off, so it is refused like a wrong value.
const OPTION_NAMES = Object.keys(DEFAULT_FEATURES) as (keyof CowitnessFeatures)[]

export function resolveFeatures(f: Partial<CowitnessFeatures> = {}): CowitnessFeatures {
  const unknown = Object.keys(f).filter((k) => !(OPTION_NAMES as string[]).includes(k))
  if (unknown.length) throw new Error(`cowitness: unknown option ${unknown.join(', ')}; the options are ${OPTION_NAMES.join(', ')}`)
  const set = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) as Partial<CowitnessFeatures>
  const out: CowitnessFeatures = { ...DEFAULT_FEATURES, ...set }
  if (out.witnessing !== 'each-other' && out.witnessing !== 'audience') throw new Error(`cowitness: witnessing must be each-other or audience, not ${String(out.witnessing)}`)
  if (out.home !== 'open' && out.home !== 'today' && out.home !== 'open-or-recent') throw new Error(`cowitness: home must be open, today or open-or-recent, not ${String(out.home)}`)
  if (out.streak === false) {
    // Off: nothing to check.
  } else if (!out.streak || typeof out.streak !== 'object') {
    throw new Error('cowitness: streak must be false or a rule with kind each-and-together or household')
  } else if (out.streak.kind === 'household') {
    if (!knownZone(out.streak.timeZone)) throw new Error(`cowitness: the household streak's time zone ${out.streak.timeZone} is not one this runtime knows`)
    if (!DAY_KEY.test(out.streak.since)) throw new Error('cowitness: the household streak needs since as YYYY-MM-DD')
    if (out.streak.freeSkipsPerWeek !== 0 && out.streak.freeSkipsPerWeek !== 1) throw new Error('cowitness: freeSkipsPerWeek must be 0 or 1')
  } else if (out.streak.kind !== 'each-and-together') {
    throw new Error('cowitness: streak.kind must be each-and-together or household')
  }
  if (out.streak && out.streak.graceDays !== undefined && out.streak.graceDays !== 0 && out.streak.graceDays !== 1) throw new Error('cowitness: streak.graceDays must be 0 or 1')
  if (out.links !== false) checkLinks(out.links)
  if (typeof out.receipts !== 'boolean') throw new Error('cowitness: receipts must be true or false')
  if (typeof out.plumaPosts !== 'boolean') throw new Error('cowitness: plumaPosts must be true or false')
  if (typeof out.memberKeys !== 'boolean') throw new Error('cowitness: memberKeys must be true or false')
  if (typeof out.carousels !== 'boolean') throw new Error('cowitness: carousels must be true or false')
  if (typeof out.wide !== 'boolean') throw new Error('cowitness: wide must be true or false')
  if (typeof out.autoAdvance !== 'boolean') throw new Error('cowitness: autoAdvance must be true or false')
  if (typeof out.reviewAtEnd !== 'boolean') throw new Error('cowitness: reviewAtEnd must be true or false')
  if (typeof out.commentReactions !== 'boolean') throw new Error('cowitness: commentReactions must be true or false')
  if (typeof out.tileReactions !== 'boolean') throw new Error('cowitness: tileReactions must be true or false')
  if (typeof out.sharedDiscussion !== 'boolean') throw new Error('cowitness: sharedDiscussion must be true or false')
  return out
}

const APP_ID = /^[a-z0-9][a-z0-9-]{0,39}$/
// A key travels to `api`, so it is https; plain http only to this machine, for development.
const safeApi = (v: unknown) => {
  if (typeof v !== 'string') return false
  try {
    const u = new URL(v)
    return u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'))
  } catch { return false }
}
function checkLinks(l: Links): void {
  if (!l || typeof l !== 'object' || !Array.isArray(l.apps)) throw new Error('cowitness: links must be false or { self, apps }')
  if (typeof l.self !== 'string' || !APP_ID.test(l.self)) throw new Error('cowitness: links.self must be a lowercase id (letters, digits, dashes)')
  const seen = new Set<string>()
  for (const a of l.apps) {
    if (!a || typeof a.id !== 'string' || !APP_ID.test(a.id)) throw new Error('cowitness: each linked app needs a lowercase id (letters, digits, dashes)')
    if (a.id === l.self) throw new Error(`cowitness: the linked app ${a.id} has this app's own id`)
    if (seen.has(a.id)) throw new Error(`cowitness: the linked app ${a.id} is named twice`)
    seen.add(a.id)
    if (typeof a.name !== 'string' || !a.name.trim()) throw new Error(`cowitness: the linked app ${a.id} needs a name`)
    if (!safeApi(a.api)) throw new Error(`cowitness: the linked app ${a.id} needs an https api address`)
    if (a.page !== undefined && !safeApi(a.page)) throw new Error(`cowitness: the linked app ${a.id} needs an https page address`)
    if (a.shareTo !== true && a.shareFrom !== true) throw new Error(`cowitness: the linked app ${a.id} needs shareTo or shareFrom`)
  }
}

export type Role = 'shares' | 'witnesses' | 'both'
export interface Person<M extends string = string> { key: M; role: Role }

// Who may share and who may witness, read from the app's people. Every rule that takes a Circle
// behaves exactly as it did before options existed when it is given none.
export interface Circle<M extends string = string> { witnessing: Witnessing; sharers: ReadonlySet<M>; witnesses: ReadonlySet<M> }

export function circleOf<M extends string>(witnessing: Witnessing, people: Person<M>[]): Circle<M> {
  return {
    witnessing,
    sharers: new Set(people.filter((p) => p.role !== 'witnesses').map((p) => p.key)),
    witnesses: new Set(people.filter((p) => p.role !== 'shares').map((p) => p.key)),
  }
}
