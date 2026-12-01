import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import test from 'node:test'

import { createTestServer } from './test-helpers.js'

test("core's blob, icon and map routes are not on the public server", async (t) => {
  const server = createTestServer(t)
  await server.ready()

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
  const icon = await project.$icons.create({
    name: 'icon',
    variants: [
      {
        mimeType: 'image/svg+xml',
        size: 'small',
        blob: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      },
    ],
  })

  const coreUrls = [
    await project.$blobs.getUrl({ ...blob, variant: 'original' }),
    await project.$icons.getIconUrl(icon.docId, {
      mimeType: 'image/svg+xml',
      size: 'small',
    }),
    await server.comapeo.getMapStyleJsonUrl(),
  ].map((url) => new URL(url))

  for (const url of coreUrls) {
    assert.equal(url.hostname, '127.0.0.1')
    assert.equal((await fetch(url)).status, 200, url.pathname)
    const response = await server.inject({ method: 'GET', url: url.pathname })
    assert.equal(response.statusCode, 404, url.pathname)
  }
})
