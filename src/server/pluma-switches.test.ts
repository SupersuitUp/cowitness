import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (fn: () => Promise<unknown>) => { void fn() } }))
import { createCowitnessHandlers } from './handlers.js'
import { createCowitnessStore } from './store.js'
import { changePlumaSettings, defaultPlumaCheck, readSwitches } from './index.js'
import { fakeHost, type M } from '../../test/support/fake-host.js'
import { dncHash } from '../pluma/dnc.js'

const WORDS = { label: 'Your Pluma posts here', line: 'Only your wins.', yes: 'Yes, my Pluma posts' }
const KINDS = ['shipped', 'freed', 'codified']
const ENV = { PLUMA_DNC_HASHES: dncHash('zed quill') }
const NOW = new Date('2026-12-03T10:00:00.000Z')
const check = vi.fn()
let who: M | null = 'ana'

function setup(o: { postingDefault?: boolean; collections?: { posting: string; kinds: string }; plumaPosts?: boolean; app?: boolean; yesTo?: unknown } = {}) {
  const switches = { kinds: KINDS, words: WORDS, postingDefault: o.postingDefault ?? false, ...(o.collections ? { collections: o.collections } : {}), ...('yesTo' in o ? { yesTo: o.yesTo } : {}) }
  const { host, f } = fakeHost({ features: { plumaPosts: o.plumaPosts ?? true }, pluma: { member: async () => 'ana' as M, ...(o.app === false ? {} : { check }), switches, collection: 'pl', env: ENV, proof: 'picture', pairUrl: (c: string) => `https://app.example.com/cowitness/settings?pair=${c}` } as never })
  host.member = vi.fn(async () => who) as never
  const h = createCowitnessHandlers(host, createCowitnessStore(host))
  return { host, f, h }
}
const req = (body?: unknown) => new Request('https://app.example.com/api/snaps/pluma/settings', body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) })
const post = (body: unknown) => new Request('https://app.example.com/api/snaps/agent/pluma', { method: 'POST', body: JSON.stringify(body) })

beforeEach(() => { check.mockReset(); check.mockResolvedValue(null); who = 'ana' })

describe('readSwitches', () => {
  it('reads an absent posting record as the default, off and on, and every kind on', async () => {
    const off = setup({ postingDefault: false })
    expect(await readSwitches(off.host, 'ana')).toEqual({ posting: { on: false, at: null }, kinds: { shipped: true, freed: true, codified: true } })
    expect((await readSwitches(setup({ postingDefault: true }).host, 'ana')).posting).toEqual({ on: true, at: null })
  })
  it('reads a record whose on is not true as off, and ignores a kind the app does not list', async () => {
    const { host, f } = setup({ postingDefault: true })
    f.seed('pl', { 'posting:ana': { member: 'ana', on: 'yes', at: 't' }, 'kinds:ana': { author: 'ana', kinds: { shipped: false, nope: false } } })
    expect(await readSwitches(host, 'ana')).toEqual({ posting: { on: false, at: 't' }, kinds: { shipped: false, freed: true, codified: true } })
  })
})

describe('changePlumaSettings', () => {
  it('refuses on without the exact words (403) and saves nothing', async () => {
    const { host, f } = setup()
    await expect(changePlumaSettings(host, 'ana', { posting: true }, NOW)).rejects.toMatchObject({ status: 403, message: 'your Pluma posts only after your own yes in the app' })
    await expect(changePlumaSettings(host, 'ana', { posting: true, consent: 'yes' }, NOW)).rejects.toMatchObject({ status: 403 })
    expect(f.raw('pl', 'posting:ana')).toBeUndefined()
  })
  it('turns on with the yes and keeps what was said, off at once, and sets a kind', async () => {
    const { host, f } = setup()
    const on = await changePlumaSettings(host, 'ana', { posting: true, consent: WORDS.label }, NOW)
    expect(on.posting).toEqual({ on: true, at: NOW.toISOString() })
    expect(f.raw('pl', 'posting:ana')).toEqual({ member: 'ana', on: true, at: NOW.toISOString(), said: WORDS.label })
    expect((await changePlumaSettings(host, 'ana', { kind: 'freed', on: false }, NOW)).kinds.freed).toBe(false)
    expect((await changePlumaSettings(host, 'ana', { posting: false }, NOW)).posting.on).toBe(false)
    expect(f.raw('pl', 'posting:ana')).toEqual({ member: 'ana', on: false, at: NOW.toISOString() })
  })
  it('refuses a kind not listed and a body it cannot read (400)', async () => {
    const { host } = setup()
    await expect(changePlumaSettings(host, 'ana', { kind: 'gossip', on: true })).rejects.toMatchObject({ status: 400 })
    await expect(changePlumaSettings(host, 'ana', {})).rejects.toMatchObject({ status: 400 })
  })
  it('with collections keeps the Cofounders documents: id <m>, the same shapes, kinds merged', async () => {
    const { host, f } = setup({ collections: { posting: 'old_posting', kinds: 'old_kinds' } })
    await changePlumaSettings(host, 'ana', { posting: true, consent: WORDS.label }, NOW)
    await changePlumaSettings(host, 'ana', { kind: 'shipped', on: false }, NOW)
    expect(f.raw('old_posting', 'ana')).toEqual({ member: 'ana', on: true, at: NOW.toISOString(), said: WORDS.label })
    // (the in-memory double merges one level, so a second kind's nested merge is Firestore's own, not asserted here)
    expect(f.raw('old_kinds', 'ana')).toEqual({ author: 'ana', kinds: { shipped: false } })
    expect(f.raw('pl', 'posting:ana')).toBeUndefined()
  })
  it('reads a stored Cofounders record as it was', async () => {
    const { host, f } = setup({ postingDefault: true, collections: { posting: 'old_posting', kinds: 'old_kinds' } })
    f.seed('old_posting', { ana: { member: 'ana', on: false, at: 't' } })
    f.seed('old_kinds', { ana: { author: 'ana', kinds: { codified: false } } })
    expect(await readSwitches(host, 'ana')).toEqual({ posting: { on: false, at: 't' }, kinds: { shipped: true, freed: true, codified: false } })
  })
})

describe('defaultPlumaCheck', () => {
  const input = (kind: unknown) => ({ what: 'post' as const, caption: 'x', captionLinks: [], extra: { key: 'k', kind } as never })
  it('refuses a post while posting is off (409 not-on)', async () => {
    expect(await defaultPlumaCheck(setup().host, 'ana', input('shipped'))).toEqual({ status: 409, refused: 'not-on' })
  })
  it('refuses a kind not listed (422) and a kind switched off (409 kind-off)', async () => {
    const { host } = setup({ postingDefault: true })
    expect(await defaultPlumaCheck(host, 'ana', input('gossip'))).toMatchObject({ status: 422 })
    await changePlumaSettings(host, 'ana', { kind: 'freed', on: false })
    expect(await defaultPlumaCheck(host, 'ana', input('freed'))).toEqual({ status: 409, refused: 'kind-off' })
    expect(await defaultPlumaCheck(host, 'ana', input('shipped'))).toBeNull()
  })
  it('checks a reply with the reply check', async () => {
    const { host } = setup()
    expect(await defaultPlumaCheck(host, 'ana', { what: 'reply', text: 'thanks' })).toBeNull()
    expect(await defaultPlumaCheck(host, 'ana', { what: 'reply', text: 'met zed quill' })).toMatchObject({ status: 422 })
  })
})

describe('the pluma file door with the default check', () => {
  const body = { kind: 'photo', photoId: 'p1', caption: 'a plain line', extra: { key: 'k1', kind: 'freed' } }
  it('refuses 409 not-on with posting off, and never runs host.pluma.check', async () => {
    const { h, host } = setup()
    const r = await h.agent.pluma.file.POST(post(body))
    expect(r.status).toBe(409)
    expect(await r.json()).toEqual({ refused: 'not-on' })
    expect(check).not.toHaveBeenCalled()
    expect(host.media.filePhoto).not.toHaveBeenCalled()
  })
  it('runs host.pluma.check after the default check passes, and files with no check set at all', async () => {
    const { h } = setup({ postingDefault: true })
    check.mockResolvedValue({ status: 409, refused: 'paused' })
    expect((await h.agent.pluma.file.POST(post(body))).status).toBe(409)
    expect(check).toHaveBeenCalledTimes(1)
    check.mockResolvedValue(null)
    expect((await h.agent.pluma.file.POST(post(body))).status).toBe(201)
    expect((await setup({ postingDefault: true, app: false }).h.agent.pluma.file.POST(post({ ...body, photoId: 'p2', extra: { key: 'k2', kind: 'freed' } }))).status).toBe(201)
  })
})

describe('the settings door', () => {
  it('answers 403 with no session (an agent key is no session), and 404 when plumaPosts is off', async () => {
    who = null
    const { h } = setup()
    expect((await h.pluma.settings.GET(req())).status).toBe(403)
    expect((await h.pluma.settings.POST(req({ posting: false }))).status).toBe(403)
    who = 'ana'
    expect((await setup({ plumaPosts: false }).h.pluma.settings.GET(req())).status).toBe(404)
  })
  it('GET answers allowed, the switches, the words, the kinds list and the connected Macs', async () => {
    const r = await setup().h.pluma.settings.GET(req())
    expect(await r.json()).toEqual({ allowed: true, posting: { on: false, at: null }, kinds: { shipped: true, freed: true, codified: true }, words: WORDS, kindsList: KINDS, macs: [] })
  })
  it('POST takes one change as the session member and answers the same shape; a yes with an unknown pair saves nothing (403)', async () => {
    const { h, f } = setup()
    expect((await h.pluma.settings.POST(req({ posting: true }))).status).toBe(403)
    expect(f.raw('pl', 'posting:ana')).toBeUndefined()
    expect((await h.pluma.settings.POST(req({ posting: true, consent: WORDS.label, pair: 'ABCD-EFGH' }))).status).toBe(403)
    expect(f.raw('pl', 'posting:ana')).toBeUndefined()
    const r = await h.pluma.settings.POST(req({ posting: true, consent: WORDS.label }))
    expect(r.status).toBe(200)
    expect((await r.json()).posting.on).toBe(true)
    expect((await (await h.pluma.settings.POST(req({ kind: 'freed', on: false }))).json()).kinds.freed).toBe(false)
    expect((await h.pluma.settings.POST(req({ nope: 1 }))).status).toBe(400)
  })
})

describe('start-up with plumaPosts on', () => {
  const build = (sw: unknown, collection: unknown = 'pl') => () => createCowitnessStore(fakeHost({ features: { plumaPosts: true }, pluma: { member: async () => 'ana', switches: sw, collection, pairUrl: () => 'u' } as never }).host)
  const good = { kinds: KINDS, words: WORDS, postingDefault: false }
  it('names each missing part', () => {
    expect(build(good)).not.toThrow()
    expect(build(undefined)).toThrow(/pluma\.switches\.kinds/)
    expect(build({ ...good, kinds: [] })).toThrow(/pluma\.switches\.kinds/)
    expect(build({ ...good, words: { label: 'a', line: 'b' } })).toThrow(/pluma\.switches\.words with label, line and yes/)
    expect(build({ ...good, postingDefault: undefined })).toThrow(/pluma\.switches\.postingDefault/)
    expect(build(good, '')).toThrow(/pluma\.collection/)
    expect(() => createCowitnessStore(fakeHost({ features: { plumaPosts: true }, pluma: { switches: good, collection: 'pl' } as never }).host)).toThrow(/pluma\.pairUrl/)
  })
})

describe('switches.yesTo: which yes still counts', () => {
  const OLD = 'Your Pluma posts your wins'
  const stored = (said?: string) => ({ 'posting:ana': { member: 'ana', on: true, at: 't', ...(said === undefined ? {} : { said }) } })
  const body = { kind: 'photo', photoId: 'p1', caption: 'a plain line', extra: { key: 'k1', kind: 'freed' } }
  const read = async (h: ReturnType<typeof setup>['h']) => (await (await h.pluma.settings.GET(req())).json()).posting

  it.each([['a yes to other words', OLD], ['a yes with no words kept', undefined]])('%s reads as off in settings, at the check and at the post door, and is not changed', async (_name, said) => {
    const { host, f, h } = setup({ yesTo: [WORDS.label], postingDefault: true })
    f.seed('pl', stored(said))
    expect(await read(h)).toEqual({ on: false, at: 't' })
    expect((await readSwitches(host, 'ana')).posting.on).toBe(false)
    for (const door of [h.agent.pluma.check, h.agent.pluma.file]) {
      const r = await door.POST(post(body))
      expect(r.status).toBe(409)
      expect(await r.json()).toEqual({ refused: 'not-on' })
    }
    expect(f.raw('snaps', 'p1')).toBeUndefined()
    expect(f.raw('pl', 'posting:ana')).toEqual(stored(said)['posting:ana'])
  })
  it('a yes to the current words counts, and so does one to older words the app still lists', async () => {
    const { h, f } = setup({ yesTo: [WORDS.label, OLD] })
    f.seed('pl', stored(OLD))
    expect(await read(h)).toEqual({ on: true, at: 't' })
    f.seed('pl', stored(WORDS.label))
    expect(await read(h)).toEqual({ on: true, at: 't' })
    expect((await h.agent.pluma.file.POST(post(body))).status).toBe(201)
  })
  it('without yesTo every stored yes counts, whatever its words, as before', async () => {
    const { host, f } = setup()
    for (const said of [OLD, undefined]) {
      f.seed('pl', stored(said))
      expect((await readSwitches(host, 'ana')).posting).toEqual({ on: true, at: 't' })
    }
  })
  it('a stored off stays off, and with no record the default applies', async () => {
    const { host, f } = setup({ yesTo: [WORDS.label], postingDefault: true })
    expect((await readSwitches(host, 'ana')).posting).toEqual({ on: true, at: null })
    f.seed('pl', { 'posting:ana': { member: 'ana', on: false, at: 't', said: WORDS.label } })
    expect((await readSwitches(host, 'ana')).posting).toEqual({ on: false, at: 't' })
  })
  it('reads an app\'s own collections the same way', async () => {
    const { host, f } = setup({ yesTo: [WORDS.label], collections: { posting: 'old_posting', kinds: 'old_kinds' } })
    f.seed('old_posting', { ana: { member: 'ana', on: true, at: 't' } })
    expect((await readSwitches(host, 'ana')).posting.on).toBe(false)
  })
  it('turning it on again gives the current yes, and the next post is filed', async () => {
    const { f, h } = setup({ yesTo: [WORDS.label] })
    f.seed('pl', stored(OLD))
    expect((await h.agent.pluma.file.POST(post(body))).status).toBe(409)
    const on = await h.pluma.settings.POST(req({ posting: true, consent: WORDS.label }))
    expect((await on.json()).posting.on).toBe(true)
    expect(f.raw('pl', 'posting:ana')).toMatchObject({ on: true, said: WORDS.label })
    expect((await h.agent.pluma.file.POST(post(body))).status).toBe(201)
  })
  it.each([[[OLD]], [[]], [WORDS.label], [[WORDS.label, 3]]])('refuses a host whose yesTo is %j, where a new yes would never count or cannot be read', (yesTo) => {
    expect(() => setup({ yesTo })).toThrow('pluma.switches.yesTo')
  })
})
