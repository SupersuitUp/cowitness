import { describe, expect, it } from 'vitest'
import { DEFAULT_FEATURES, circleOf, resolveFeatures } from './features.js'

describe('resolveFeatures', () => {
  it('turns nothing on by default: each other, the double camera, the per-person streak', () => {
    expect(resolveFeatures()).toEqual({
      witnessing: 'each-other', voiceSnaps: false, justUs: false, tags: false, doubleCamera: true, prompts: false,
      streak: { kind: 'each-and-together' }, home: 'open', links: false, receipts: false, plumaPosts: false, memberKeys: false, carousels: false, wide: false,
      autoAdvance: false, reviewAtEnd: false, commentReactions: false, tileReactions: false, sharedDiscussion: false,
    })
    expect(resolveFeatures({})).toEqual(DEFAULT_FEATURES)
  })
  it('refuses a plumaPosts that is not true or false', () => {
    expect(resolveFeatures({ plumaPosts: true }).plumaPosts).toBe(true)
    expect(() => resolveFeatures({ plumaPosts: 'yes' as unknown as boolean })).toThrow(/plumaPosts/)
  })
  it('member keys are off by default, and refuse a value that is not true or false', () => {
    expect(resolveFeatures({ memberKeys: true }).memberKeys).toBe(true)
    expect(() => resolveFeatures({ memberKeys: 'yes' as unknown as boolean })).toThrow(/memberKeys/)
  })
  it('carousels are off by default, and refuse a value that is not true or false', () => {
    expect(resolveFeatures({ carousels: true }).carousels).toBe(true)
    expect(() => resolveFeatures({ carousels: 'yes' as unknown as boolean })).toThrow(/carousels/)
  })
  it('commentReactions is off by default, and refuses a value that is not true or false', () => {
    expect(resolveFeatures({ commentReactions: true }).commentReactions).toBe(true)
    expect(() => resolveFeatures({ commentReactions: 'yes' as unknown as boolean })).toThrow(/commentReactions/)
  })
  it('wide is off by default, and refuses a value that is not true or false', () => {
    expect(resolveFeatures({ wide: true }).wide).toBe(true)
    expect(() => resolveFeatures({ wide: 'yes' as unknown as boolean })).toThrow(/wide/)
  })
  it('autoAdvance and reviewAtEnd are off by default, and refuse a value that is not true or false (#9)', () => {
    expect(resolveFeatures({ autoAdvance: true }).autoAdvance).toBe(true)
    expect(resolveFeatures({ reviewAtEnd: true }).reviewAtEnd).toBe(true)
    expect(() => resolveFeatures({ autoAdvance: 'yes' as unknown as boolean })).toThrow(/autoAdvance/)
    expect(() => resolveFeatures({ reviewAtEnd: 1 as unknown as boolean })).toThrow(/reviewAtEnd/)
  })
  it('links are off by default, and on names this app and each linked app with the way moments go', () => {
    const links = {
      self: 'family', apps: [
        { id: 'couple', name: 'Couple', api: 'https://couple.example/api/snaps', page: 'https://couple.example/links', shareTo: true, shareFrom: true },
      ],
    }
    expect(resolveFeatures({ links }).links).toEqual(links)
    expect(resolveFeatures({ links: false }).links).toBe(false)
  })
  it('refuses a link setting it cannot use, naming what is wrong', () => {
    const app = { id: 'couple', name: 'Couple', api: 'https://couple.example/api/snaps', shareTo: true }
    expect(() => resolveFeatures({ links: true as never })).toThrow(/links must be false or/)
    expect(() => resolveFeatures({ links: { self: 'Bad Id', apps: [app] } })).toThrow(/links.self/)
    expect(() => resolveFeatures({ links: { self: 'family', apps: [{ ...app, id: 'family' }] } })).toThrow(/own id/)
    expect(() => resolveFeatures({ links: { self: 'family', apps: [app, app] } })).toThrow(/twice/)
    expect(() => resolveFeatures({ links: { self: 'family', apps: [{ ...app, name: '' }] } })).toThrow(/name/)
    // A key travels to this address, so it is https (or this machine, for development).
    expect(() => resolveFeatures({ links: { self: 'family', apps: [{ ...app, api: 'http://couple.example/api' }] } })).toThrow(/https/)
    expect(resolveFeatures({ links: { self: 'family', apps: [{ ...app, api: 'http://localhost:3000/api' }] } }).links).toBeTruthy()
    expect(() => resolveFeatures({ links: { self: 'family', apps: [{ ...app, shareTo: false }] } })).toThrow(/shareTo or shareFrom/)
  })
  it('the home is open snaps by default, or the last day when the app asks, and nothing else', () => {
    expect(resolveFeatures({ home: 'today' }).home).toBe('today')
    expect(resolveFeatures({ home: 'open-or-recent' }).home).toBe('open-or-recent')
    expect(() => resolveFeatures({ home: 'week' as never })).toThrow(/home must be open, today or open-or-recent/)
  })
  it('keeps what a host turned on and ignores what it left undefined', () => {
    expect(resolveFeatures({ voiceSnaps: true, justUs: undefined })).toMatchObject({ voiceSnaps: true, justUs: false })
  })
  it('refuses a household streak with a zone, a start or a skip count it cannot use', () => {
    const household = { kind: 'household' as const, timeZone: 'America/Los_Angeles', since: '2026-09-01', freeSkipsPerWeek: 1 as const }
    expect(resolveFeatures({ streak: household }).streak).toEqual(household)
    expect(() => resolveFeatures({ streak: { ...household, timeZone: 'Nowhere/Else' } })).toThrow(/time zone/)
    expect(() => resolveFeatures({ streak: { ...household, since: '9/1/2026' } })).toThrow(/since/)
    expect(() => resolveFeatures({ streak: { ...household, freeSkipsPerWeek: 2 as never } })).toThrow(/freeSkipsPerWeek/)
  })
  it('takes streak: false to switch the streak off, and refuses any other non-rule', () => {
    expect(resolveFeatures({ streak: false }).streak).toBe(false)
    expect(() => resolveFeatures({ streak: true as never })).toThrow(/streak/)
    expect(() => resolveFeatures({ streak: null as never })).toThrow(/streak/)
  })
  it('refuses an option name it does not know, naming it and listing the ones it does', () => {
    expect(() => resolveFeatures({ justus: true } as never)).toThrow(/justus/)
    expect(() => resolveFeatures({ justus: true } as never)).toThrow(/witnessing, voiceSnaps, justUs, tags, doubleCamera, prompts, streak, home, links, receipts/)
  })
  it('receipts are off by default, and only true or false', () => {
    expect(resolveFeatures({ receipts: true }).receipts).toBe(true)
    expect(() => resolveFeatures({ receipts: 'yes' as never })).toThrow(/receipts must be true or false/)
  })
  it('refuses a witnessing kind it does not know', () => {
    expect(() => resolveFeatures({ witnessing: 'everyone' as never })).toThrow(/witnessing/)
  })
})

describe('circleOf', () => {
  it('sorts people into who shares and who witnesses; both is in each', () => {
    const c = circleOf('audience', [{ key: 'ana', role: 'shares' }, { key: 'ben', role: 'both' }, { key: 'cy', role: 'witnesses' }])
    expect([...c.sharers].sort()).toEqual(['ana', 'ben'])
    expect([...c.witnesses].sort()).toEqual(['ben', 'cy'])
    expect(c.witnessing).toBe('audience')
  })
})
