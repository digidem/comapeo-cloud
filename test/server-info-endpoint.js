import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

import { createTestServer } from './test-helpers.js'

test('server info endpoint', async (t) => {
  const serverName = 'test server'
  const server = createTestServer(t, { serverName })

  const response = await server.inject({
    method: 'GET',
    url: '/info',
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), {
    data: {
      deviceId: server.deviceId,
      name: serverName,
      versions: {
        '@comapeo/cloud': readVersion('../package.json'),
        '@comapeo/core': readVersion(
          '../node_modules/@comapeo/core/package.json',
        ),
      },
    },
  })
})

/**
 * @param {string} relativePath
 * @returns {string}
 */
function readVersion(relativePath) {
  return JSON.parse(
    fs.readFileSync(new URL(relativePath, import.meta.url), 'utf8'),
  ).version
}
