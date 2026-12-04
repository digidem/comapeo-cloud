// Checks that two devices can share a project and a photo through a server. Run
// by run.sh with a client folder as the working directory, so that
// @comapeo/core and its dependencies come from that folder.
//
// Usage: SERVER_URL=<server base url> node --test --test-force-exit ../../client.js
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const serverBaseUrl = process.env.SERVER_URL
if (!serverBaseUrl) throw new Error('Set SERVER_URL to the server base URL')

const coreDir = path.resolve('node_modules/@comapeo/core')
const requireFromCore = createRequire(path.join(coreDir, 'package.json'))
const { MapeoManager, roles } = await import(
  pathToFileURL(requireFromCore.resolve('@comapeo/core')).href
)
const createFastify = requireFromCore('fastify')
const { version } = requireFromCore('./package.json')

const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'comapeo-compat-'))
process.on('exit', () => fs.rmSync(storage, { recursive: true, force: true }))
// So that the exit handler also runs when the test times out or is interrupted
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => process.exit(1))
}

// Steps log as they start, so a failure's position shows in the log above it.
// Not every version closes cleanly, hence --test-force-exit.
test(`core ${version} can add a server and sync through it`, async () => {
  log(`@comapeo/core ${version} on Node ${process.version}`)
  const a = await createManager('a')
  const b = await createManager('b')

  const projectId = await a.createProject({ name: 'compat' })
  const projectA = await a.getProject(projectId)
  log('a adds the server')
  await projectA.$member.addServerPeer(serverBaseUrl, {
    dangerouslyAllowInsecureConnections: true,
  })
  if (!(await findServer(projectA))) {
    throw new Error('a does not have the server as a member')
  }

  log('a invites b')
  const { name, port } = await a.startLocalPeerDiscoveryServer()
  // b connects to a, but neither connects until both have a server running
  await b.startLocalPeerDiscoveryServer()
  b.connectLocalPeer({ address: '127.0.0.1', name, port })
  await waitUntil(
    'a and b connect',
    async () => (await areConnected(a, b)) && (await areConnected(b, a)),
  )
  const accepted = new Promise((resolve, reject) => {
    b.invite.on('invite-received', (/** @type {any} */ invite) => {
      Promise.resolve(b.invite.accept(invite)).then(resolve, reject)
    })
  })
  await projectA.$member.invite(b.deviceId, { roleId: roles.MEMBER_ROLE_ID })
  await accepted
  const projectB = await b.getProject(projectId)
  await waitUntil('b learns about the server', async () =>
    Boolean(await findServer(projectB)),
  )

  // From here on, data can only move through the server
  await Promise.all([
    a.stopLocalPeerDiscoveryServer({ force: true }),
    b.stopLocalPeerDiscoveryServer({ force: true }),
  ])
  await waitUntil(
    'a and b disconnect',
    async () => !(await areConnected(a, b)) && !(await areConnected(b, a)),
  )

  const [fromA, fromB] = await Promise.all(
    [projectA, projectB].map((project) =>
      project.observation.create({
        schemaName: 'observation',
        tags: {},
        attachments: [],
      }),
    ),
  )

  const photo = randomBytes(50_000)
  const photoPath = path.join(storage, 'photo.jpg')
  fs.writeFileSync(photoPath, photo)
  const blobId = await projectA.$blobs.create(
    { original: photoPath },
    { mimeType: 'image/jpeg', timestamp: Date.now() },
  )

  log('a and b sync with the server')
  for (const project of [projectA, projectB]) {
    project.$sync.start()
    project.$sync.connectServers()
  }
  await waitUntil('b gets the observation from a', () =>
    hasObservation(projectB, fromA.docId),
  )
  await waitUntil('a gets the observation from b', () =>
    hasObservation(projectA, fromB.docId),
  )
  await waitUntil('b gets the photo from a', async () => {
    const url = await projectB.$blobs.getUrl({ ...blobId, variant: 'original' })
    const res = await fetch(url)
    return res.ok && photo.equals(Buffer.from(await res.arrayBuffer()))
  })
})

/** @param {string} name */
async function createManager(name) {
  const dbFolder = path.join(storage, name, 'db')
  const coreStorage = path.join(storage, name, 'cores')
  fs.mkdirSync(dbFolder, { recursive: true })
  fs.mkdirSync(coreStorage, { recursive: true })
  const fastify = createFastify()
  const manager = new MapeoManager({
    rootKey: randomBytes(16),
    clientMigrationsFolder: path.join(coreDir, 'drizzle/client'),
    projectMigrationsFolder: path.join(coreDir, 'drizzle/project'),
    dbFolder,
    coreStorage,
    fastify,
  })
  // Photos are fetched from this server
  await fastify.listen()
  await manager.setDeviceInfo({ name, deviceType: 'mobile' })
  return manager
}

/** @param {any} project */
async function findServer(project) {
  const members = await project.$member.getMany()
  return members.find(
    (/** @type {any} */ member) => member.deviceType === 'selfHostedServer',
  )
}

/**
 * @param {any} manager
 * @param {any} other
 */
async function areConnected(manager, other) {
  const peers = await manager.listLocalPeers()
  return peers.some(
    (/** @type {any} */ peer) =>
      peer.deviceId === other.deviceId && peer.status === 'connected',
  )
}

/**
 * @param {any} project
 * @param {string} docId
 * @returns {Promise<boolean>}
 */
function hasObservation(project, docId) {
  return project.observation.getByDocId(docId).then(
    () => true,
    () => false,
  )
}

/**
 * @param {string} description
 * @param {() => boolean | Promise<boolean>} check
 */
async function waitUntil(description, check) {
  const deadline = Date.now() + 60_000
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`Timed out: ${description}`)
    await delay(250)
  }
}

/** @param {string} message */
function log(message) {
  console.error(`${new Date().toISOString()} ${message}`)
}
