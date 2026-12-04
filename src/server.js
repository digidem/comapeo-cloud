#!/usr/bin/env node
import { Type } from '@sinclair/typebox'
import envSchema from 'env-schema'

import crypto from 'node:crypto'
import fsPromises from 'node:fs/promises'
import path from 'node:path'

import { createServer } from './app.js'
import { VERSIONS } from './routes.js'
import { addTelemetry, readEnvironment } from './telemetry.js'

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
  SERVER_BEARER_TOKEN: Type.String({
    description:
      'Bearer token for accessing the server, can be any random string',
  }),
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
  TELEMETRY: Type.Boolean({
    description: 'send an anonymous daily report, see docs/telemetry.md',
    default: true,
  }),
})

/** @typedef {import('@sinclair/typebox').Static<typeof schema>} Env */
/** @type {ReturnType<typeof envSchema<Env>>} */
const config = envSchema({ schema, dotenv: true })

const coreStorage = path.join(config.STORAGE_DIR, CORE_DIR_NAME)
const dbFolder = path.join(config.STORAGE_DIR, DB_DIR_NAME)
const rootKeyFile = path.join(config.STORAGE_DIR, ROOT_KEY_FILE_NAME)

// Core may be hoisted beside this package when installed from npm
const migrationsFolder = new URL(
  '../drizzle/',
  import.meta.resolve('@comapeo/core'),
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
if (config.TELEMETRY) {
  addTelemetry(fastify, {
    storageDir: config.STORAGE_DIR,
    environment: readEnvironment(process, {
      cloudVersion: VERSIONS['@comapeo/cloud'],
      coreVersion: VERSIONS['@comapeo/core'],
      allowedProjectsSet: 'ALLOWED_PROJECTS' in config,
      syncTimeoutSet: 'SYNC_INACTIVITY_TIMEOUT_MS' in config,
    }),
  })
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
