#!/usr/bin/env node
// Which apps on this machine are built on @supersuit/cowitness, which version each pins, and which
// have drifted: more than one release behind, or with no `template` remote to bring them updates.
// So an app that stops taking updates is seen, rather than found by accident months later.
//
// Where the apps come from (nothing about them is written in this public repository):
//   - the living-template registry (~/.living-template/repos.json), every repository it lists;
//   - the folders beside those repositories, one level deep, so an app the nightly does not know
//     about (made by hand, or vendoring a copy of the package) is still found;
//   - any --root folder given, one level deep.
// An app is a package.json whose `dependencies` name the package. A library that lists it only as
// a peer or dev dependency is not an app.
//
// "Behind" counts the releases in this repository's CHANGELOG.md newer than the app's pin.
//
//   node scripts/apps-check.mjs [--registry <file>] [--root <dir>]... [--no-siblings] [--changelog <file>] [--json]
//   exit 0 nothing drifted, 1 something did (each one is listed), 2 bad arguments
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tryGit } from './git.mjs'

const PACKAGE = '@supersuit/cowitness'
const HERE = resolve(dirname(new URL(import.meta.url).pathname), '..')
const VERSION = /(\d+)\.(\d+)\.(\d+)/

const cmp = (a, b) => {
  const x = a.match(VERSION).slice(1).map(Number)
  const y = b.match(VERSION).slice(1).map(Number)
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]
  return 0
}

// The version a dependency spec pins: a range or exact version, or a vendored tarball's name.
export function pinnedVersion(spec) {
  const s = String(spec ?? '')
  const vendored = s.startsWith('file:')
  const m = vendored ? basename(s).match(VERSION) : s.match(/^[\^~=v]*\s*(\d+\.\d+\.\d+)/)
  return { version: m ? (vendored ? m[0] : m[1]) : null, vendored }
}

const releases = (changelog) => [...new Set([...changelog.matchAll(/^##\s+v?(\d+\.\d+\.\d+)/gm)].map((m) => m[1]))]

export function releasesAfter(changelog, version) {
  return releases(changelog).filter((r) => cmp(r, version) > 0).length
}

const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null } }
const isDir = (p) => { try { return statSync(p).isDirectory() } catch { return false } }

function children(dir) {
  if (!isDir(dir)) return []
  return readdirSync(dir).filter((n) => !n.startsWith('.') && n !== 'node_modules').map((n) => join(dir, n)).filter(isDir)
}

export function surveyApps({ registry, roots = [], siblings = true, changelog }) {
  const reg = registry && existsSync(registry) ? readJson(registry) ?? {} : {}
  const registered = new Set((reg.repos ?? []).map((p) => resolve(p)))
  const templates = new Set((reg.templates ?? []).map((p) => resolve(p)))
  const latest = releases(changelog).sort(cmp).at(-1) ?? null
  const candidates = new Set(registered)
  const scanRoots = [...roots.map((r) => resolve(r)), ...(siblings ? [...registered].map((p) => dirname(p)) : [])]
  for (const root of new Set(scanRoots)) for (const c of children(root)) candidates.add(c)

  const apps = []
  for (const path of [...candidates].sort()) {
    const pkg = readJson(join(path, 'package.json'))
    const spec = pkg?.dependencies?.[PACKAGE]
    if (!spec || pkg.name === PACKAGE) continue
    const { version, vendored } = pinnedVersion(spec)
    const behind = version ? releasesAfter(changelog, version) : null
    const template = tryGit(path, 'remote', 'get-url', 'template').ok
    const flags = []
    if (behind === null) flags.push(`pins ${spec}, which names no version`)
    else if (behind > 1) flags.push(`${behind} versions behind`)
    if (!template) flags.push('no template')
    apps.push({
      name: basename(path), path, spec, version, vendored, behind, template,
      registered: registered.has(path), kind: templates.has(path) ? 'template' : 'app', flags,
    })
  }
  return { latest, apps }
}

function parseArgs(argv) {
  const o = { registry: join(homedir(), '.living-template', 'repos.json'), roots: [], siblings: true, json: false, changelog: join(HERE, 'CHANGELOG.md') }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--registry' && argv[i + 1]) o.registry = argv[++i]
    else if (a === '--root' && argv[i + 1]) o.roots.push(argv[++i])
    else if (a === '--no-siblings') o.siblings = false
    else if (a === '--changelog' && argv[i + 1]) o.changelog = argv[++i]
    else if (a === '--json') o.json = true
    else throw new Error(`unknown argument ${a}`)
  }
  return o
}

function main() {
  let o
  try { o = parseArgs(process.argv.slice(2)) } catch (err) {
    console.error(`apps-check: ${err.message}`)
    console.error('usage: node scripts/apps-check.mjs [--registry <file>] [--root <dir>]... [--no-siblings] [--changelog <file>] [--json]')
    process.exit(2)
  }
  const r = surveyApps({ ...o, changelog: readFileSync(o.changelog, 'utf8') })
  const drifted = r.apps.filter((a) => a.flags.length)
  if (o.json) {
    console.log(JSON.stringify(r, null, 2))
  } else {
    console.log(`${PACKAGE}: latest release ${r.latest}; ${r.apps.length} apps and templates on this machine use it`)
    for (const a of r.apps) {
      const pin = `${a.version ?? a.spec}${a.vendored ? ' vendored' : ''}`
      const where = [a.kind, a.registered ? 'nightly' : 'not in the nightly', a.template ? 'template remote' : null].filter(Boolean).join(', ')
      console.log(`  ${a.flags.length ? 'DRIFT' : 'ok   '} ${a.name}  ${pin}  (${where})${a.flags.length ? `  ${a.flags.join(', ')}` : ''}`)
    }
    console.log(drifted.length ? `${drifted.length} drifted. A template takes a patch on its own; an app with no template is brought current by hand.` : 'Nothing drifted.')
  }
  process.exit(drifted.length ? 1 : 0)
}

// Run, or imported by the tests? Real paths on both sides, so a path reached through a symlink still runs.
const real = (p) => { try { return realpathSync(p) } catch { return p } }
if (process.argv[1] && pathToFileURL(real(new URL(import.meta.url).pathname)).href === pathToFileURL(real(resolve(process.argv[1]))).href) main()
