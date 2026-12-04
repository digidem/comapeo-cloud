import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

import { OLDEST } from '../test-compat/app-backend.js'

const versioning = fs.readFileSync(
  new URL('../docs/versioning.md', import.meta.url),
  'utf8',
)
const section = versioning
  .split('## Supported client versions')[1]
  ?.split('\n## ')[0]
assert(section, 'docs/versioning.md has a "Supported client versions" section')

test('the supported client versions are the ones the compatibility test covers', () => {
  const promised = [...section.matchAll(/^\| (\d+\.\d+\.\d+) +\|/gmu)].map(
    ([, version]) => version,
  )
  const clientsDir = new URL('../test-compat/clients/', import.meta.url)
  const tested = fs
    .readdirSync(clientsDir)
    .filter((file) => file.endsWith('.json'))
    .map(
      (file) =>
        JSON.parse(fs.readFileSync(new URL(file, clientsDir), 'utf8')).manifest
          .dependencies['@comapeo/core'],
    )
  assert.deepEqual(
    [...new Set(promised)].sort(),
    [...new Set(tested)].sort(),
    'The core versions in docs/versioning.md and test-compat/clients differ',
  )
})

test('the oldest supported app releases match docs/versioning.md', () => {
  assert.match(
    section,
    new RegExp(
      `since mobile ${OLDEST.mobile.replaceAll('.', '\\.')} and desktop ${OLDEST.desktop.replaceAll('.', '\\.')}`,
      'u',
    ),
  )
})
