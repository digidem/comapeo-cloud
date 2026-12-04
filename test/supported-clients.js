import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

test('the supported client versions are the ones the compatibility test covers', () => {
  const versioning = fs.readFileSync(
    new URL('../docs/versioning.md', import.meta.url),
    'utf8',
  )
  const section = versioning
    .split('## Supported client versions')[1]
    ?.split('\n## ')[0]
  assert(
    section,
    'docs/versioning.md has a "Supported client versions" section',
  )
  const promised = [...section.matchAll(/^\| (\d+\.\d+\.\d+) +\|/gmu)].map(
    ([, version]) => version,
  )
  /** @type {Array<{ core: string }>} */
  const clients = JSON.parse(
    fs.readFileSync(
      new URL('../test-compat/clients.json', import.meta.url),
      'utf8',
    ),
  )
  assert.deepEqual(
    [...new Set(promised)].sort(),
    [...new Set(clients.map(({ core }) => core))].sort(),
    'The core versions in docs/versioning.md and test-compat/clients.json differ',
  )
})
