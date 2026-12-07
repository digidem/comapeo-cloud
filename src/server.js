import { Type } from '@sinclair/typebox'
import envSchema from 'env-schema'

import crypto from 'node:crypto'
import fsPromises from 'node:fs/promises'
import path from 'node:path'

import { createServer } from './app.js'

const DEFAULT_STORAGE = path.join(process.cwd(), 'data')
const CORE_DIR_NAME = 'core'
const DB_DIR_NAME = 'db'
const ROOT_KEY_FILE_NAME = 'root-key'

const schema = Type.Object({
  PORT: Type.Number({ default: 8080 }),
  SERVER_NAME: Type.String({
    description: 'name of the server',
    default: 'CoMapeo Server',
  }),
  SERVER_BEARER_TOKEN: Type.Optional(
    Type.String({
      description:
        'Bearer token for the HTTP API, a random string of at least 32 characters. Without it the API is turned off',
      minLength: 32,
    }),
  ),
  STORAGE_DIR: Type.String({
    description: 'path to directory where data is stored',
    default: DEFAULT_STORAGE,
  }),
  ALLOWED_PROJECTS: Type.Optional(
    Type.Integer({
      minimum: 1,
      description: 'number of projects allowed to join the server',
    }),
  ),
  SYNC_INACTIVITY_TIMEOUT_MS: Type.Optional(
    Type.Integer({
      minimum: 1,
      description:
        'close a sync websocket that has received nothing for this long',
    }),
  ),
})

/** @typedef {import('@sinclair/typebox').Static<typeof schema>} Env */
/** @type {Env} */
let config
try {
  config = envSchema({ schema, dotenv: true })
} catch (err) {
  const message = err instanceof Error ? err.message : String(err)
  console.error(`Invalid configuration: ${message}`)
  if (message.includes('SERVER_BEARER_TOKEN')) {
    console.error(
      'Set SERVER_BEARER_TOKEN to a random string of at least 32 characters, such as the output of `openssl rand -base64 32`.',
    )
  }
  process.exit(1)
}

const coreStorage = path.join(config.STORAGE_DIR, CORE_DIR_NAME)
const dbFolder = path.join(config.STORAGE_DIR, DB_DIR_NAME)
const rootKeyFile = path.join(config.STORAGE_DIR, ROOT_KEY_FILE_NAME)

const migrationsFolder = new URL(
  '../node_modules/@comapeo/core/drizzle/',
  import.meta.url,
).pathname
const projectMigrationsFolder = path.join(migrationsFolder, 'project')
const clientMigrationsFolder = path.join(migrationsFolder, 'client')

await Promise.all([
  fsPromises.mkdir(coreStorage, { recursive: true }),
  fsPromises.mkdir(dbFolder, { recursive: true }),
])

/** @type {Buffer} */
let rootKey
try {
  rootKey = await fsPromises.readFile(rootKeyFile)
} catch (err) {
  if (
    typeof err === 'object' &&
    err &&
    'code' in err &&
    err.code !== 'ENOENT'
  ) {
    throw err
  }
  rootKey = crypto.randomBytes(16)
  await fsPromises.writeFile(rootKeyFile, rootKey)
}

if (!rootKey || rootKey.length !== 16) {
  throw new Error('Root key must be 16 bytes')
}

const fastify = createServer(
  {
    serverName: config.SERVER_NAME,
    serverBearerToken: config.SERVER_BEARER_TOKEN,
    allowedProjects: config.ALLOWED_PROJECTS,
    syncInactivityTimeoutMs: config.SYNC_INACTIVITY_TIMEOUT_MS,
    rootKey,
    coreStorage,
    dbFolder,
    projectMigrationsFolder,
    clientMigrationsFolder,
  },
  { logger: true, trustProxy: true },
)
if (!config.SERVER_BEARER_TOKEN) {
  fastify.log.info(
    'SERVER_BEARER_TOKEN is not set, so the HTTP API is turned off. Sync and adding projects work without it.',
  )
}
process.on('unhandledRejection', (err) => {
  fastify.log.error({ err }, 'unhandled promise rejection')
})

// Polled every 30s by Docker and Fly, so don't log each request
fastify.get('/healthcheck', { logLevel: 'silent' }, async () => {})

try {
  await fastify.listen({ port: config.PORT, host: '0.0.0.0' })
} catch (err) {
  fastify.log.error(err)
  process.exit(1)
}

/** @param {NodeJS.Signals} signal*/
async function closeGracefully(signal) {
  console.log(`Received signal to terminate: ${signal}`)
  await fastify.close()
  console.log('Gracefully closed fastify')
  process.kill(process.pid, signal)
}
process.once('SIGINT', closeGracefully)
process.once('SIGTERM', closeGracefully)
