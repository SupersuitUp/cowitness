import { describe, expect, it } from 'vitest'
import { dncHash } from './dnc.js'
import { plumaPostRefusal, plumaReplyRefusal } from './post-check.js'

// Moved from the app's own check: the content half of it, which the pluma door now runs itself.
const env = { PLUMA_DNC_HASHES: dncHash('zed quill') }
const U = 'https://github.com/Acme/widgets/commit/a6938303d'
const proof = { url: U, repo: 'widgets', ref: 'a6938303d' }
type Link = { start: number; end: number; url: string }
// The first six characters are linked to the proof, unless a test says otherwise.
const post = (extra: Record<string, unknown>, caption = 'a gate went in', captionLinks: Link[] = [{ start: 0, end: 6, url: U }]) =>
  ({ caption, captionLinks, extra: { key: 'k1', kind: 'shipped', proofs: [proof], ...extra } })
const check = (p: ReturnType<typeof post>, e: Record<string, string | undefined> = env) => plumaPostRefusal(p, { env: e })

describe('the check the pluma door runs on a post before anything is filed', () => {
  it('passes a clean post', () => { expect(check(post({}))).toBeNull() })
  it('fails closed with no do-not-contact list, and refuses a listed name', () => {
    expect(check(post({}), {})).toMatchObject({ status: 503 })
    expect(check(post({}, 'met Zed Quill'))).toEqual({ status: 422, problems: ['names a do-not-contact person'] })
    expect(check(post({ note: 'for zed quill' }))).toMatchObject({ status: 422 })
  })
  it('refuses a post with no words, and proof fields of the wrong shape', () => {
    expect(check(post({}, '   ', []))).toMatchObject({ status: 422 })
    expect(check(post({ proofs: 'none' }))).toMatchObject({ status: 422 })
    expect(check(post({ proofs: [{ url: U }] }))).toMatchObject({ status: 422 })
    expect(check(post({ kind: 3 }))).toMatchObject({ status: 422 })
  })
  it('runs the proof rule, with the records the Pluma says it named', () => {
    expect(check(post({ proofs: [] }, 'a gate went in', []))).toEqual({ status: 422, problems: ['a finished post needs at least one proof'] })
    expect(check(post({ named: ['red-team'] }, 'the red-team skill and red-team again', [{ start: 4, end: 12, url: U }]))).toMatchObject({ status: 422 })
  })
  it('passes a post whose linked words open its proof, and a note with no proof', () => {
    expect(check(post({}, 'the gate is live', [{ start: 0, end: 8, url: U }]))).toBeNull()
    expect(check(post({ kind: 'note', proofs: [] }, 'dreams are off for now', []))).toBeNull()
  })
  it('refuses a post with a superscript mark', () => {
    expect(check(post({}, 'the gate¹', [{ start: 0, end: 8, url: U }]))).toEqual({ status: 422, problems: ['proof marks are retired: link the words instead'] })
  })
  it('a link url that spells a do-not-contact name is refused like any word', () => {
    expect(check(post({}, 'the gate', [{ start: 0, end: 8, url: 'https://example.com/zed-quill' }]))).toEqual({ status: 422, problems: ['names a do-not-contact person'] })
  })
  it('scans every string the raw extra carries, object keys and the key value too', () => {
    const z = 'zed quill'
    for (const extra of [
      { proofs: [{ ...proof, repo: z }] }, { repos: [z] }, { recipe: { model: z } }, { recipe: { prompt: `draw ${z}` } },
      { source: z }, { proofs: [{ ...proof, note: z }] }, { [z]: 1 }, { key: z }, { caption: `with ${z}` },
    ]) expect(check(post(extra)), JSON.stringify(extra)).toMatchObject({ status: 422 })
  })
  it('refuses a bare commit hash in a proof repo, a repos entry or the second line', () => {
    expect(check(post({ proofs: [{ ...proof, repo: 'a6938303d' }] }))).toMatchObject({ status: 422 })
    expect(check(post({ repos: ['a6938303d'] }))).toMatchObject({ status: 422 })
    expect(check(post({ caption: 'see #12' }))).toMatchObject({ status: 422 })
  })
  it('takes a 1,000-character caption whose claims are linked', () => {
    const caption = `the gate is live. ${'and it reads well. '.repeat(51)}`.slice(0, 1000)
    expect(check(post({}, caption, [{ start: 0, end: 8, url: U }]))).toBeNull()
  })
})

describe('picture proof: the post\'s picture is its proof', () => {
  const pic = (extra: Record<string, unknown>, caption = 'I freed myself from the Monday pass', links: Link[] = [], items = 1, e: Record<string, string | undefined> = env) =>
    plumaPostRefusal({ caption, captionLinks: links, extra: { key: 'k1', kind: 'freed', ...extra } }, { env: e, proof: 'picture', items })
  it('passes a finished post with no proofs, one item and a plain caption', () => {
    expect(pic({})).toBeNull()
    expect(pic({ proofs: [] })).toBeNull()
  })
  it('still shape-checks proofs when present, without applying the GitHub rule', () => {
    expect(pic({ proofs: 'none' })).toMatchObject({ status: 422 })
    expect(pic({ proofs: [proof] })).toBeNull()
  })
  it('refuses a commit or an issue number in the words', () => {
    const msg = 'the words carry no commit or issue number under picture proof'
    expect(pic({}, 'done in a1b2c3d')).toEqual({ status: 422, problems: [msg] })
    expect(pic({}, 'closed #12')).toEqual({ status: 422, problems: [msg] })
    expect(pic({ caption: 'see #12' })).toEqual({ status: 422, problems: [msg] })
  })
  // Gary, 2026-12-03: "Pluma post should be able to have hyperlinks"; 2026-12-09, on a Day Ones post refused for its link:
  // "why are links not allowed fix that first". The picture is the proof; a linked phrase points at the page the post is about.
  it('passes linked words: the picture is the proof, and a link opens the page the post is about', () => {
    expect(pic({}, 'the gate is live', [{ start: 0, end: 8, url: U }])).toBeNull()
    expect(pic({}, 'read the page', [{ start: 9, end: 13, url: 'https://wiki.supersuit.co/s/abc/how-it-works/x' }])).toBeNull()
  })
  it('refuses a post with no picture', () => {
    expect(pic({}, 'the gate is live', [], 0)).toEqual({ status: 422, problems: ['a post needs its picture'] })
  })
  it('still runs the do-not-contact check: 422 for a listed name, 503 with no list', () => {
    expect(pic({}, 'met zed quill')).toMatchObject({ status: 422 })
    expect(pic({}, 'a gate went in', [], 1, {})).toMatchObject({ status: 503 })
  })
})

describe("the check on a Pluma's reply", () => {
  it('passes plain words and refuses a listed name or a bare commit hash', () => {
    expect(plumaReplyRefusal('nice one', { env })).toBeNull()
    expect(plumaReplyRefusal('ask zed quill', { env })).toMatchObject({ status: 422 })
    expect(plumaReplyRefusal('fixed in a6938303d', { env })).toMatchObject({ status: 422 })
    expect(plumaReplyRefusal('nice one', { env: {} })).toMatchObject({ status: 503 })
  })
})
