import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const serverPath = new URL('../src/server.js', import.meta.url).pathname

/**
 * @param {import('node:test').TestContext} t
 * @param {Record<string, string>} env
 */
async function startServer(t, env) {
  // A temporary cwd, so that a .env file in the checkout is not read
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'comapeo-cloud-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const storageDir = path.join(dir, 'data')
  const child = spawn(process.execPath, [serverPath], {
    cwd: dir,
    env: { PATH: process.env.PATH, STORAGE_DIR: storageDir, PORT: '0', ...env },
  })
  t.after(() => child.kill())
  let output = ''
  child.stdout.setEncoding('utf8').on('data', (chunk) => (output += chunk))
  child.stderr.setEncoding('utf8').on('data', (chunk) => (output += chunk))
  return { child, storageDir, output: () => output }
}

test('refuses to start with a bearer token shorter than 32 characters', async (t) => {
  const { child, storageDir, output } = await startServer(t, {
    SERVER_BEARER_TOKEN: 'a'.repeat(31),
  })
  const [code] = await once(child, 'exit')

  assert.equal(code, 1)
  assert.match(output(), /SERVER_BEARER_TOKEN/u)
  assert.match(output(), /32 characters/u)
  assert.doesNotMatch(output(), /a{31}/u, 'does not log the token')
  await assert.rejects(fs.access(storageDir), 'writes nothing to storage')
})

test('starts without a bearer token and says the API is off', async (t) => {
  const { child, output } = await startServer(t, {})
  const exited = once(child, 'exit').then(() => {
    throw new Error(`Server exited:\n${output()}`)
  })
  const listening = (async () => {
    while (!output().includes('Server listening')) {
      await once(child.stdout, 'data')
    }
  })()
  await Promise.race([listening, exited])

  assert.match(output(), /SERVER_BEARER_TOKEN is not set/u)
})
