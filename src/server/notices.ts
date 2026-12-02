import 'server-only'
import { RuleError } from '../errors.js'
import { NOTICE_KINDS, noticesOf, parseNoticePatch, type NoticeKind, type NoticePrefs } from '../notices.js'
import type { CowitnessHost } from './host.js'

// A member key is a document id here, so it must be one.
const asDocId = (m: string) => {
  if (typeof m !== 'string' || !m || m.includes('/') || m === '.' || m === '..') throw new RuleError('not a member', 400)
  return m
}

// Each person's notice switches, one record each in `host.notices.collection`, keyed by member.
// Without `host.notices` there are no switches: everyone hears everything the app tells them, as
// before, and the settings routes answer 404.
export function createNoticeSettings<M extends string>(host: Pick<CowitnessHost<M>, 'db' | 'notices' | 'features'>) {
  const part = host.notices
  const col = () => {
    if (!part) throw new RuleError('not found', 404)
    return host.db().collection(part.collection)
  }
  const defaults = () => part?.defaults ?? {}

  // The kinds this app can tell anyone about: "being tagged" only where tags are on.
  const kinds = (): NoticeKind[] => NOTICE_KINDS.filter((k) => k !== 'tagged' || host.features?.tags === true)

  async function of(m: M): Promise<NoticePrefs> {
    const doc = await col().doc(asDocId(m)).get()
    return noticesOf(doc.exists ? doc.data() : undefined, defaults())
  }

  async function save(m: M, body: unknown): Promise<NoticePrefs> {
    const change = parseNoticePatch(body)
    const ref = col().doc(asDocId(m))
    await ref.set({ ...change, updatedAt: new Date().toISOString() }, { merge: true })
    return noticesOf((await ref.get()).data(), defaults())
  }

  // Of these people, the ones who want this kind of notice. One read for all of them. Call it
  // before telling anyone, after mayHear. With no switches, everyone given.
  async function hears<P extends M>(kind: NoticeKind, people: readonly P[]): Promise<P[]> {
    if (!part || people.length === 0) return [...people]
    const refs = people.map((p) => col().doc(asDocId(p)))
    const docs = await host.db().getAll(...refs)
    return people.filter((_, i) => noticesOf(docs[i]?.exists ? docs[i].data() : undefined, defaults())[kind])
  }

  return { on: !!part, kinds, of, save, hears }
}

export type NoticeSettings<M extends string> = ReturnType<typeof createNoticeSettings<M>>
