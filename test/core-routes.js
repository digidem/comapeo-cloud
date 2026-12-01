import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import test from 'node:test'

import { createTestServer } from './test-helpers.js'

test("core's own routes are not served publicly", async (t) => {
  const server = createTestServer(t)
  await server.listen()

  const projectPublicId = await server.comapeo.createProject({ name: 'p' })
  const project = await server.comapeo.getProject(projectPublicId)
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'comapeo-cloud-test-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const filePath = path.join(dir, 'original.jpg')
  await fs.writeFile(filePath, 'not really a photo')
  const blob = await project.$blobs.create(
    { original: filePath },
    { mimeType: 'image/jpeg' },
  )
  const blobUrl = new URL(
    await project.$blobs.getUrl({ ...blob, variant: 'original' }),
  )

  assert.equal(blobUrl.hostname, '127.0.0.1')
  assert.equal((await fetch(blobUrl)).status, 200)

  for (const url of [blobUrl.pathname, '/maps/style.json']) {
    const response = await server.inject({ method: 'GET', url })
    assert.equal(response.statusCode, 404, url)
  }
})
