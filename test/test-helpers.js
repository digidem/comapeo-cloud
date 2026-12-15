import { valueOf } from '@comapeo/core/schema.js'
import {
  KeyManager,
  keyToPublicId as projectKeyToPublicId,
} from '@comapeo/crypto'
import { generate } from '@mapeo/mock-data'
import { Ajv } from 'ajv'
import addFormats from 'ajv-formats'
import createFastifyV4 from 'fastify-v4'
import RAM from 'random-access-memory'

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { createServer } from '../src/app.js'

/** @import { MapeoManager } from '@comapeo/core' */
/** @import { TestContext } from 'node:test' */
/** @import { FastifyInstance } from 'fastify' */
/** @import { ServerOptions } from '../src/app.js' */
/** @import { MapeoProject } from '@comapeo/core' */

export const BEARER_TOKEN = Buffer.from('swordfish').toString('base64')

const TEST_SERVER_DEFAULTS = {
  serverName: 'test server',
  serverBearerToken: BEARER_TOKEN,
}

/**
 * @returns {ConstructorParameters<typeof MapeoManager>[0]}
 */
export function getManagerOptions() {
  const comapeoCoreUrl = new URL(
    '../node_modules/@comapeo/core/',
    import.meta.url,
  )
  const projectMigrationsFolder = new URL('./drizzle/project', comapeoCoreUrl)
    .pathname
  const clientMigrationsFolder = new URL('./drizzle/client', comapeoCoreUrl)
    .pathname
  return {
    rootKey: randomBytes(16),
    projectMigrationsFolder,
    clientMigrationsFolder,
    dbFolder: ':memory:',
    coreStorage: () => new RAM(),
    fastify: createFastifyV4(),
  }
}

/**
 * @param {TestContext} t
 * @param {Partial<ServerOptions>} [serverOptions]
 * @returns {FastifyInstance & { deviceId: string }}
 */
export function createTestServer(t, serverOptions) {
  const managerOptions = getManagerOptions()
  const km = new KeyManager(managerOptions.rootKey)
  const server = createServer({
    ...omit(managerOptions, 'fastify'),
    ...TEST_SERVER_DEFAULTS,
    ...serverOptions,
  })
  const assertResponsesMatchSchemas = checkResponsesMatchSchemas(server)
  t.after(async () => {
    try {
      await server.close()
    } finally {
      assertResponsesMatchSchemas()
    }
  })
  Object.defineProperty(server, 'deviceId', {
    get() {
      return km.getIdentityKeypair().publicKey.toString('hex')
    },
  })
  // @ts-expect-error
  return server
}

/**
 * Fastify serialises a response to fit its schema without validating it, so a
 * handler that returns the wrong shape gets it coerced. This checks every JSON
 * response of the test server against its schema, and that serialising changed
 * nothing except filling in the schema's defaults. Responses with a status the
 * route has no schema for are not checked.
 *
 * @param {FastifyInstance} server
 * @returns {() => void} Throws if any response so far did not match
 */
function checkResponsesMatchSchemas(server) {
  /** @type {WeakMap<object, unknown>} */
  const expectedBodies = new WeakMap()
  /** @type {string[]} */
  const problems = []

  server.addHook('preSerialization', async (req, reply, payload) => {
    /** @type {Record<string, object> | undefined} */
    const schemas = /** @type {any} */ (req.routeOptions.schema?.response)
    const status = reply.statusCode
    const schema = schemas?.[status] ?? schemas?.[`${String(status)[0]}xx`]
    if (!schema) return payload

    const expected = JSON.parse(JSON.stringify(payload))
    // Core adds `forks` to every doc, and the doc schemas leave it out on purpose
    for (const doc of [expected.data].flat()) {
      if (doc && typeof doc === 'object') delete doc.forks
    }
    const validate = getValidator(schema)
    if (!validate(expected)) {
      const route = `${req.method} ${req.routeOptions.url} ${status}`
      for (const { instancePath, message } of validate.errors ?? []) {
        problems.push(`${route}: ${instancePath || '/'} ${message}`)
      }
    }
    expectedBodies.set(reply, expected)
    return payload
  })

  server.addHook('onSend', async (req, reply, body) => {
    if (expectedBodies.has(reply) && typeof body === 'string') {
      try {
        assert.deepEqual(JSON.parse(body), expectedBodies.get(reply))
      } catch (err) {
        const route = `${req.method} ${req.routeOptions.url}`
        problems.push(`${route}: serialising changed the response\n${err}`)
      }
    }
    return body
  })

  return () =>
    assert.deepEqual(problems, [], 'responses do not match their schemas')
}

/** @type {WeakMap<object, import('ajv').ValidateFunction>} */
const validators = new WeakMap()

/** @param {object} schema */
function getValidator(schema) {
  let validate = validators.get(schema)
  if (!validate) {
    // One instance per schema: core's schemas have an `$id`, and the list and
    // single-document routes both contain the same one.
    const ajv = new Ajv({ strict: false, useDefaults: true })
    addFormats.default(ajv)
    validate = ajv.compile(schema)
    validators.set(schema, validate)
  }
  return validate
}

export const randomHex = (length = 32) =>
  Buffer.from(randomBytes(length)).toString('hex')

export const randomAddProjectBody = () => ({
  projectName: randomHex(16),
  projectKey: randomHex(),
  encryptionKeys: {
    auth: randomHex(),
    config: randomHex(),
    data: randomHex(),
    blobIndex: randomHex(),
    blob: randomHex(),
  },
})

export const randomProjectPublicId = () => projectKeyToPublicId(randomBytes(32))

/**
 * @template {object} T
 * @template {keyof T} K
 * @param {T} obj
 * @param {K} key
 * @returns {Omit<T, K>}
 */
export function omit(obj, key) {
  const result = { ...obj }
  delete result[key]
  return result
}

/**
 * @template T
 * @param {number} retries
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function runWithRetries(retries, fn) {
  for (let i = 0; i < retries - 1; i++) {
    try {
      return await fn()
    } catch {
      await delay(500)
    }
  }
  return fn()
}

export function generateAlert() {
  const [result] = generateAlerts(1, ['Point'])
  assert(result)
  return result
}

const SUPPORTED_GEOMETRY_TYPES = /** @type {const} */ ([
  'Point',
  'MultiPoint',
  'LineString',
  'MultiLineString',
  'Polygon',
  'MultiPolygon',
])

/**
 * @param {number} count
 * @param {ReadonlyArray<typeof SUPPORTED_GEOMETRY_TYPES[number]>} [geometryTypes]
 */
export function generateAlerts(
  count,
  geometryTypes = SUPPORTED_GEOMETRY_TYPES,
) {
  if (count < geometryTypes.length) {
    throw new Error(
      'test setup: count must be at least as large as geometryTypes',
    )
  }
  // Hacky, but should get the job done ensuring we have all geometry types in the test
  const alerts = []
  for (const geometryType of geometryTypes) {
    /** @type {import('@comapeo/core/schema.js').RemoteDetectionAlert | undefined} */
    let alert
    while (!alert || alert.geometry.type !== geometryType) {
      ;[alert] = generate('remoteDetectionAlert', { count: 1 })
    }
    alerts.push(alert)
  }
  // eslint-disable-next-line prefer-spread
  alerts.push.apply(
    alerts,
    generate('remoteDetectionAlert', { count: count - alerts.length }),
  )
  return alerts.map((alert) => valueOf(alert))
}

/**
 * Import preset from config and return one of them that could be used for tests
 * @param {MapeoProject} project
 * @returns {Promise<ReturnType<MapeoProject["preset"]["getMany"]>>}
 */
export async function generatePreset(project) {
  await project.$importCategories({
    filePath: fileURLToPath(import.meta.resolve('@comapeo/default-categories')),
  })

  const presets = await project.preset.getMany()

  assert(presets.length, 'presets got created')

  return presets
}

/**
 * Generate a new observation
 * @returns {import('@comapeo/core/schema.js').ObservationValue}
 */
export function generateObservation() {
  const observationDoc = generate('observation', { count: 1 })[0]
  assert(observationDoc)
  return valueOf(observationDoc)
}

/**
 * Generate a new track
 * @returns {import('@comapeo/core/schema.js').TrackValue}
 */
export function generateTrack() {
  const trackDoc = generate('track', { count: 1 })[0]
  assert(trackDoc)
  return valueOf(trackDoc)
}
