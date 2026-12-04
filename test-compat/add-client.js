#!/usr/bin/env node
// Adds a client for a CoMapeo Mobile or Desktop release to ./clients, with the
// versions of @comapeo/core and its dependencies that shipped in that release.
// See docs/development.md.
//
// Usage: node test-compat/add-client.js <mobile|desktop> <release tag, e.g. v14.1>
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { REPOS, findBackend } from './app-backend.js'

// Older releases shipped better-sqlite3 11, which has no prebuilt binary for
// the Node version the tests run on. Later releases ship this version.
const BETTER_SQLITE3 = '13.0.3'

const [app, tag] = process.argv.slice(2)
if (!(app === 'mobile' || app === 'desktop') || !tag) {
  console.error(
    `Usage: node test-compat/add-client.js <${Object.keys(REPOS).join('|')}> <release tag>`,
  )
  process.exit(1)
}

const source = await findBackend(app, tag)
const sourcePackages = source.lock.packages
const coreVersion = sourcePackages['node_modules/@comapeo/core']?.version
if (!coreVersion) throw new Error(`No @comapeo/core in ${source.url}`)

/** @type {Record<string, unknown>} */
const overrides = { ...source.manifest.overrides }
/** @type {string[]} */
let replaced = []
const shippedSqlite = sourcePackages['node_modules/better-sqlite3']?.version
if (shippedSqlite && Number(shippedSqlite.split('.')[0]) < 13) {
  overrides['better-sqlite3'] = BETTER_SQLITE3
  // Version 13 also brings in node-addon-api
  replaced = ['node_modules/better-sqlite3', 'node_modules/node-addon-api']
}

const manifest = {
  name: `compat-client-${app}-${tag}`,
  private: true,
  dependencies: { '@comapeo/core': coreVersion },
  ...(Object.keys(overrides).length > 0 && { overrides }),
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comapeo-compat-'))
writeJson(path.join(dir, 'package.json'), manifest)
// npm keeps the versions in an existing lockfile where it still can
writeJson(path.join(dir, 'package-lock.json'), source.lock)
execFileSync('npm', ['install', '--package-lock-only'], {
  cwd: dir,
  stdio: 'inherit',
})
const lock = JSON.parse(
  fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8'),
)
fs.rmSync(dir, { recursive: true })

const changed = Object.keys(lock.packages).filter(
  (location) =>
    location !== '' &&
    !replaced.includes(location) &&
    lock.packages[location].version !== sourcePackages[location]?.version,
)
if (changed.length > 0) {
  console.error(
    `These packages differ from what shipped in ${app} ${tag}:\n  ${changed.join('\n  ')}`,
  )
  process.exit(1)
}

const file = path.join(import.meta.dirname, 'clients', `${app}-${tag}.json`)
writeJson(file, { source: source.url, manifest, lock })
console.log(`Added ${path.relative(process.cwd(), file)}: core ${coreVersion}`)

/**
 * @param {string} file
 * @param {unknown} value
 */
function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n')
}
