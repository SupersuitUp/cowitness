#!/usr/bin/env node
// Properties of the BUILT package that no unit test can see, because the tests run the sources:
//   1. every file that starts with 'use client' in src/ still starts with it in dist/;
//   2. the server entry still refuses to load in a browser bundle (import 'server-only' first);
//   3. nothing outside dist/server/ mentions server-only, and nothing outside dist/client/ imports React,
//      so the root entry stays safe to import anywhere.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SRC = join(ROOT, 'src')
const DIST = join(ROOT, 'dist')
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p] })
const clientFirst = (text) => /^['"]use client['"]/.test(text.trimStart())
const bad = []

for (const src of walk(SRC).filter((p) => /\.tsx?$/.test(p) && !/\.test\.tsx?$/.test(p))) {
  if (!clientFirst(readFileSync(src, 'utf8'))) continue
  const out = join(DIST, relative(SRC, src)).replace(/\.tsx?$/, '.js')
  if (!clientFirst(readFileSync(out, 'utf8'))) bad.push(`${relative(ROOT, out)} lost its 'use client'`)
}
if (!/^import ['"]server-only['"];?/.test(readFileSync(join(DIST, 'server/index.js'), 'utf8').trimStart())) {
  bad.push("dist/server/index.js does not start with import 'server-only'")
}
for (const file of walk(DIST).filter((p) => p.endsWith('.js'))) {
  const rel = relative(DIST, file)
  const text = readFileSync(file, 'utf8')
  if (!rel.startsWith(`server${sep}`) && /server-only/.test(text)) bad.push(`dist/${rel} mentions server-only outside the server entry`)
  if (!rel.startsWith(`client${sep}`) && /from ['"]react(\/|['"])/.test(text)) bad.push(`dist/${rel} imports React outside the client entry`)
}
// 4. the photo date writer loads through require too (a CommonJS script, like an app's backfill run
//    with tsx), with no server-only guard in its way.
try {
  const exif = createRequire(import.meta.url)('@supersuit/cowitness/exif') // the package's own name: Node resolves it to this package
  if (['insertExifDate', 'hasExifDate', 'exifDateParts'].some((n) => typeof exif[n] !== 'function')) bad.push('@supersuit/cowitness/exif does not export insertExifDate, hasExifDate and exifDateParts')
} catch (e) { bad.push(`@supersuit/cowitness/exif does not load through require: ${e.message.split('\n')[0]}`) }
// 5. the root entry loads through require too (supersuit-dev's sibling report, cowitness#18): a .ts script run
//    with tsx in an app without "type": "module" is CommonJS, and Node 22+ can require an ES module that has
//    no top-level await. Without a default condition the root threw ERR_PACKAGE_PATH_NOT_EXPORTED.
try {
  const root = createRequire(import.meta.url)('@supersuit/cowitness')
  if (typeof root.exifDateParts !== 'function') bad.push('@supersuit/cowitness does not export exifDateParts through require')
} catch (e) { bad.push(`@supersuit/cowitness does not load through require: ${e.message.split('\n')[0]}`) }
for (const b of bad) console.error(b)
if (bad.length) process.exit(1)
console.log('dist: client files keep use client, the server entry is guarded, the root entry is plain')
