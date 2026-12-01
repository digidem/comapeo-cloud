#!/usr/bin/env node
// Checks that the latest CoMapeo Mobile release ships a version of
// @comapeo/core that a client in ./clients covers. When it does not, prints
// what is missing and, if GITHUB_OUTPUT is set, writes `tag` and `core` to it.
//
// Usage: node test-compat/check-releases.js [mobile release tag]
import fs from 'node:fs'
import path from 'node:path'

import { fetchJson, findBackend } from './mobile-backend.js'

const tag =
  process.argv[2] ??
  (
    await fetchJson(
      'https://api.github.com/repos/digidem/comapeo-mobile/releases/latest',
    )
  )?.tag_name
if (!tag) throw new Error('Could not find the latest comapeo-mobile release')

const { url, lock } = await findBackend(tag)
const core = lock.packages['node_modules/@comapeo/core']?.version
if (!core) throw new Error(`No @comapeo/core in ${url}`)

const clientsDir = path.join(import.meta.dirname, 'clients')
const covered = new Set(
  fs
    .readdirSync(clientsDir)
    .map(
      (name) =>
        JSON.parse(fs.readFileSync(path.join(clientsDir, name), 'utf8'))
          .manifest.dependencies['@comapeo/core'],
    ),
)

if (covered.has(core)) {
  console.log(
    `CoMapeo Mobile ${tag} ships @comapeo/core ${core}, which is covered`,
  )
} else {
  console.log(
    `CoMapeo Mobile ${tag} ships @comapeo/core ${core}, which no client covers`,
  )
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `tag=${tag}\ncore=${core}\n`)
  }
}
