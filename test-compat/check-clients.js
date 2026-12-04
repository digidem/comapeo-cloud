#!/usr/bin/env node
// Exits with 1 if a release of CoMapeo Mobile or Desktop, from the oldest
// supported one on, shipped a version of @comapeo/core that no client in
// ./clients has. Exits with 2 if it could not check, for example because
// GitHub could not be reached.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { OLDEST, REPOS, findBackend } from './app-backend.js'

const clientsDir = path.join(import.meta.dirname, 'clients')
const covered = new Set(
  fs
    .readdirSync(clientsDir)
    .filter((f) => f.endsWith('.json'))
    .map(
      (file) =>
        JSON.parse(fs.readFileSync(path.join(clientsDir, file), 'utf8'))
          .manifest.dependencies['@comapeo/core'],
    ),
)

const missing = []
let checked = 0
try {
  for (const app of /** @type {const} */ (['mobile', 'desktop'])) {
    for (const tag of releaseTags(app)) {
      const { lock } = await findBackend(app, tag)
      const core = lock.packages['node_modules/@comapeo/core']?.version
      if (!core) throw new Error(`No @comapeo/core in ${app} ${tag}`)
      checked++
      if (!covered.has(core)) {
        missing.push(`${app} ${tag} ships @comapeo/core ${core}`)
      }
    }
  }
} catch (err) {
  console.error('Could not check the app releases:', err)
  process.exit(2)
}
if (missing.length > 0) {
  console.error(
    `No client in test-compat/clients for:\n  ${missing.join('\n  ')}\nAdd one with: node test-compat/add-client.js <app> <tag>`,
  )
  process.exit(1)
} else {
  console.log(
    `Checked ${checked} releases, from mobile ${OLDEST.mobile} and desktop ${OLDEST.desktop} on`,
  )
}

/**
 * Tags and not GitHub releases, because some releases only have a tag.
 *
 * @param {import('./app-backend.js').App} app
 */
function releaseTags(app) {
  return execFileSync(
    'git',
    [
      'ls-remote',
      '--tags',
      '--refs',
      `https://github.com/digidem/${REPOS[app]}`,
    ],
    { encoding: 'utf8' },
  )
    .split('\n')
    .map((line) => line.split('refs/tags/')[1] ?? '')
    .filter(
      (tag) =>
        /^v\d+(\.\d+)+$/u.test(tag) && compareTags(tag, OLDEST[app]) >= 0,
    )
    .sort(compareTags)
}

/**
 * @param {string} a
 * @param {string} b
 */
function compareTags(a, b) {
  return a.localeCompare(b, 'en', { numeric: true })
}
