// Checks that the installed clients can add a server and sync through it.
// See docs/development.md.
//
// Usage: SERVER_IMAGE=<image> node --test test-compat/client-compat.js
import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const exec = promisify(execFile)

const SERVER_IMAGE = process.env.SERVER_IMAGE
assert(SERVER_IMAGE, 'Set SERVER_IMAGE to the image to test')
const installedDir = path.join(import.meta.dirname, 'installed')
const clientScript = path.join(import.meta.dirname, 'client.js')

const clients = fs
  .readdirSync(path.join(import.meta.dirname, 'clients'))
  .filter((file) => file.endsWith('.json'))
  .map((file) => path.basename(file, '.json'))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
if (fs.existsSync(path.join(installedDir, 'npm-latest'))) {
  clients.push('npm-latest')
}

/** @type {Set<string>} */
const containers = new Set()
// Test hooks do not run when the process is interrupted
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    if (containers.size > 0) {
      spawnSync('docker', ['rm', '--force', ...containers])
    }
    process.exit(1)
  })
}

for (const client of clients) {
  test(`${client} can add a server and sync through it`, async (t) => {
    const cwd = path.join(installedDir, client)
    assert(
      fs.existsSync(path.join(cwd, 'node_modules')),
      'Clients are not installed: run `npm run compat:install`',
    )
    const { serverBaseUrl, getLogs } = await startServer(t, SERVER_IMAGE)
    try {
      await exec(process.execPath, [clientScript, serverBaseUrl], {
        cwd,
        timeout: 3 * 60_000,
      })
    } catch (/** @type {any} */ err) {
      assert.fail(
        `${err.killed ? 'Timed out' : 'Failed'}\n${err.stderr}\nServer logs:\n${await getLogs()}`,
      )
    }
  })
}

/**
 * @param {import('node:test').TestContext} t
 * @param {string} image
 */
async function startServer(t, image) {
  const name = 'comapeo-cloud-compat-' + randomBytes(4).toString('hex')
  // Registered first, because a failed `docker run` can leave a container
  t.after(async () => {
    await exec('docker', ['rm', '--force', name]).catch(() => {})
    containers.delete(name)
  })
  containers.add(name)
  await exec('docker', [
    'run',
    '--detach',
    '--name',
    name,
    '--publish',
    '127.0.0.1::8080',
    '--env',
    'SERVER_BEARER_TOKEN=ignored',
    '--env',
    'SERVER_NAME=test server',
    image,
  ])
  const { stdout } = await exec('docker', ['port', name, '8080/tcp'])
  const { port } = new URL('http://' + stdout.split('\n')[0])
  const serverBaseUrl = `http://127.0.0.1:${port}/`

  const getLogs = async () => {
    const { stdout, stderr } = await exec('docker', [
      'logs',
      '--tail',
      '100',
      name,
    ])
    return stdout + stderr
  }

  const deadline = Date.now() + 60_000
  while (!(await isHealthy(serverBaseUrl))) {
    if (Date.now() > deadline) {
      throw new Error(
        `The server did not become healthy. Server logs:\n${await getLogs()}`,
      )
    }
    await delay(500)
  }
  return { serverBaseUrl, getLogs }
}

/** @param {string} serverBaseUrl */
async function isHealthy(serverBaseUrl) {
  try {
    const res = await fetch(new URL('healthcheck', serverBaseUrl), {
      signal: AbortSignal.timeout(5_000),
    })
    return res.ok
  } catch {
    return false
  }
}
