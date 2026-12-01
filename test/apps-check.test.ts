// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
// @ts-expect-error a plain .mjs script with no types
import { pinnedVersion, releasesAfter, surveyApps } from '../scripts/apps-check.mjs'

// These tests make git repositories and spawn node, which a loaded machine can slow down.
vi.setConfig({ testTimeout: 60_000 })

const ROOT = resolve(__dirname, '..')
const CHANGELOG = '# Changelog\n\n## 0.3.12 (x)\n\n## 0.3.11 (x)\n\n## 0.3.10 (x)\n\n## 0.3.6 (x)\n\n## 0.2.1 (x)\n'

// A throwaway folder of apps: one current with a template, one a version behind, one vendored and
// far behind with no template, one library that only lists the package as a peer, one that does
// not use it at all.
function machine() {
  const dir = mkdtempSync(join(tmpdir(), 'apps-check-'))
  writeFileSync(join(dir, 'CHANGELOG.md'), CHANGELOG)
  const app = (name: string, deps: Record<string, string>, opts: { template?: boolean; peer?: boolean } = {}) => {
    const repo = join(dir, name)
    mkdirSync(repo)
    execFileSync('git', ['init', '-q'], { cwd: repo })
    if (opts.template) execFileSync('git', ['remote', 'add', 'template', 'https://example.com/t.git'], { cwd: repo })
    writeFileSync(join(repo, 'package.json'), JSON.stringify(opts.peer ? { name, peerDependencies: deps } : { name, dependencies: deps }))
    return repo
  }
  const current = app('alpha-app', { '@supersuit/cowitness': '^0.3.12' }, { template: true })
  const oneBehind = app('beta-app', { '@supersuit/cowitness': '^0.3.11' }, { template: true })
  app('gamma-app', { '@supersuit/cowitness': 'file:vendor/cowitness-0.2.1.tgz' })
  app('delta-lib', { '@supersuit/cowitness': '^0.3.0' }, { peer: true })
  app('epsilon-app', { react: '^19.0.0' })
  const tpl = app('alpha-template', { '@supersuit/cowitness': '^0.3.12' }, { template: true })
  const registry = join(dir, 'repos.json')
  writeFileSync(registry, JSON.stringify({ repos: [current, oneBehind, tpl], templates: [tpl] }))
  return { dir, registry, changelog: join(dir, 'CHANGELOG.md') }
}

describe('which version each app pins', () => {
  it('reads a range, an exact pin and a vendored tarball', () => {
    expect(pinnedVersion('^0.3.12')).toEqual({ version: '0.3.12', vendored: false })
    expect(pinnedVersion('~0.3.6')).toEqual({ version: '0.3.6', vendored: false })
    expect(pinnedVersion('0.3.6')).toEqual({ version: '0.3.6', vendored: false })
    expect(pinnedVersion('file:vendor/supersuit-cowitness-0.3.6.tgz')).toEqual({ version: '0.3.6', vendored: true })
    expect(pinnedVersion('workspace:*')).toEqual({ version: null, vendored: false })
  })

  it('counts the releases since a pin from the changelog', () => {
    expect(releasesAfter(CHANGELOG, '0.3.12')).toBe(0)
    expect(releasesAfter(CHANGELOG, '0.3.11')).toBe(1)
    expect(releasesAfter(CHANGELOG, '0.3.6')).toBe(3)
    expect(releasesAfter(CHANGELOG, '0.2.1')).toBe(4)
  })
})

describe('the survey of apps built on the module', () => {
  it('finds registered apps and their unregistered siblings, and flags only what drifted', () => {
    const { dir, registry } = machine()
    const r = surveyApps({ registry, roots: [], changelog: CHANGELOG })
    const by = Object.fromEntries(r.apps.map((a: { name: string }) => [a.name, a]))
    expect(Object.keys(by).sort()).toEqual(['alpha-app', 'alpha-template', 'beta-app', 'gamma-app'])
    expect(by['alpha-app']).toMatchObject({ version: '0.3.12', behind: 0, template: true, registered: true, kind: 'app', flags: [] })
    expect(by['alpha-template']).toMatchObject({ kind: 'template', flags: [] })
    expect(by['beta-app']).toMatchObject({ version: '0.3.11', behind: 1, flags: [] })
    expect(by['gamma-app']).toMatchObject({ version: '0.2.1', vendored: true, behind: 4, template: false, registered: false })
    expect(by['gamma-app'].flags).toEqual(['4 versions behind', 'no template'])
    expect(r.latest).toBe('0.3.12')
    expect(r.apps.every((a: { path: string }) => a.path.startsWith(dir))).toBe(true)
  })

  it('exits 1 and names each flagged app on the command line, 0 when nothing drifted', () => {
    const { registry, changelog } = machine()
    const run = spawnSync('node', ['scripts/apps-check.mjs', '--registry', registry, '--changelog', changelog, '--no-siblings'], { cwd: ROOT, encoding: 'utf8' })
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('beta-app')
    const all = spawnSync('node', ['scripts/apps-check.mjs', '--registry', registry, '--changelog', changelog], { cwd: ROOT, encoding: 'utf8' })
    expect(all.status).toBe(1)
    expect(all.stdout).toMatch(/DRIFT gamma-app {2}0\.2\.1 vendored .*4 versions behind, no template/)
  })

  it('refuses an unknown flag with exit 2', () => {
    const run = spawnSync('node', ['scripts/apps-check.mjs', '--nope'], { cwd: ROOT, encoding: 'utf8' })
    expect(run.status).toBe(2)
  })
})
