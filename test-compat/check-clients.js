#!/usr/bin/env node
// Fails if a CoMapeo Mobile release, from the oldest one in ./clients on,
// shipped a version of @comapeo/core that no client has.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { findBackend } from './mobile-backend.js'

const clientsDir = path.join(import.meta.dirname, 'clients')
const files = fs.readdirSync(clientsDir).filter((f) => f.endsWith('.json'))
const covered = new Set(
  files.map(
    (file) =>
      JSON.parse(fs.readFileSync(path.join(clientsDir, file), 'utf8')).manifest
        .dependencies['@comapeo/core'],
  ),
)
const [oldest] = files
  .map((file) => file.slice('mobile-'.length, -'.json'.length))
  .sort(compareTags)
if (!oldest) throw new Error('No clients in test-compat/clients')

// Tags and not GitHub releases, because some releases only have a tag
const tags = execFileSync(
  'git',
  [
    'ls-remote',
    '--tags',
    '--refs',
    'https://github.com/digidem/comapeo-mobile',
  ],
  { encoding: 'utf8' },
)
  .split('\n')
  .map((line) => line.split('refs/tags/')[1] ?? '')
  .filter((tag) => /^v\d+(\.\d+)+$/u.test(tag) && compareTags(tag, oldest) >= 0)

const missing = []
for (const tag of tags.sort(compareTags)) {
  const { lock } = await findBackend(tag)
  const core = lock.packages['node_modules/@comapeo/core'].version
  if (!covered.has(core)) missing.push(`${tag} ships @comapeo/core ${core}`)
}
if (missing.length > 0) {
  console.error(
    `No client in test-compat/clients for:\n  ${missing.join('\n  ')}\nAdd one with: node test-compat/add-client.js <tag>`,
  )
  process.exit(1)
}
console.log(`Checked ${tags.length} releases from ${oldest} on`)

/**
 * @param {string} a
 * @param {string} b
 */
function compareTags(a, b) {
  return a.localeCompare(b, 'en', { numeric: true })
}
