// Checks that two devices can share a project through a server. Run by
// client-compat.js in a child process, with a client folder as the working
// directory, so that @comapeo/core and its dependencies come from that folder.
//
// Usage: node ../../client.js <server base url>
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const serverBaseUrl = process.argv[2]
if (!serverBaseUrl) throw new Error('Usage: node client.js <server base url>')

const coreDir = path.resolve('node_modules/@comapeo/core')
const requireFromCore = createRequire(path.join(coreDir, 'package.json'))
const { MapeoManager, roles } = await import(
  pathToFileURL(requireFromCore.resolve('@comapeo/core')).href
)
const createFastify = requireFromCore('fastify')
const { version } = requireFromCore('./package.json')

const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'comapeo-compat-'))
process.on('exit', () => fs.rmSync(storage, { recursive: true, force: true }))

log(`@comapeo/core ${version} on Node ${process.version}`)
const a = await createManager('a')
const b = await createManager('b')

const projectId = await a.createProject({ name: 'compat' })
const projectA = await a.getProject(projectId)
log('a adds the server')
await projectA.$member.addServerPeer(serverBaseUrl, {
  dangerouslyAllowInsecureConnections: true,
})
const serverDeviceId = (await findServer(projectA))?.deviceId
if (!serverDeviceId) throw new Error('a does not have the server as a member')

log('a invites b')
const servers = [
  await a.startLocalPeerDiscoveryServer(),
  await b.startLocalPeerDiscoveryServer(),
]
b.connectLocalPeer({ address: '127.0.0.1', ...servers[0] })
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

log('a uploads to the server')
await syncWithServer(projectA)
if (await hasObservation(projectB, fromA.docId)) {
  throw new Error('b has the observation before syncing with the server')
}

log('b syncs with the server')
await syncWithServer(projectB)
await waitUntil('b gets the observation from a', () =>
  hasObservation(projectB, fromA.docId),
)

log('a downloads from the server')
await syncWithServer(projectA)
await waitUntil('a gets the observation from b', () =>
  hasObservation(projectA, fromB.docId),
)

log('ok')
// Not every version closes cleanly, and nothing is left to check
process.exit(0)

/** @param {string} name */
async function createManager(name) {
  const dbFolder = path.join(storage, name, 'db')
  const coreStorage = path.join(storage, name, 'cores')
  fs.mkdirSync(dbFolder, { recursive: true })
  fs.mkdirSync(coreStorage, { recursive: true })
  const manager = new MapeoManager({
    rootKey: crypto.getRandomValues(Buffer.alloc(16)),
    clientMigrationsFolder: path.join(coreDir, 'drizzle/client'),
    projectMigrationsFolder: path.join(coreDir, 'drizzle/project'),
    dbFolder,
    coreStorage,
    fastify: createFastify(),
  })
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

/** @param {any} project */
async function syncWithServer(project) {
  project.$sync.start()
  project.$sync.connectServers()
  await waitUntil('sync with the server finishes', () => {
    const state = project.$sync.getState().remoteDeviceSyncState[serverDeviceId]
    return Boolean(
      state &&
      state.initial.want === 0 &&
      state.initial.wanted === 0 &&
      state.data.want === 0 &&
      state.data.wanted === 0,
    )
  })
  project.$sync.disconnectServers()
  project.$sync.stop()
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
