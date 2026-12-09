import { Type } from '@sinclair/typebox'
import { Value } from '@sinclair/typebox/value'

import crypto from 'node:crypto'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { HOSTS, detectSystem } from './telemetry-system.js'

/** @import { Static } from '@sinclair/typebox' */
/** @import { FastifyInstance, FastifyBaseLogger } from 'fastify' */
/** @import { Host, SystemSources } from './telemetry-system.js' */

export const TELEMETRY_ENDPOINT = 'https://metrics.comapeo.app/v1'
// Must match SERVER_AUTH_TOKEN on the metrics worker. It ships in a public image, so it filters spam and is not a secret.
export const TELEMETRY_TOKEN = '9acca83f42e3505b5b3f64da0294eeba'
export const TELEMETRY_DOCS_URL =
  'https://github.com/digidem/comapeo-cloud/blob/main/docs/telemetry.md'

const ID_FILE_NAME = 'telemetry-id'
const STATE_FILE_NAME = 'telemetry-state.json'
// Bump when the stored shape changes: a file that does not match StateSchema is discarded
const STATE_VERSION = 1

const SYNC_ROUTE = '/sync/:projectPublicId'
const PROJECT_PUBLIC_ID_REGEX = /^[0-9A-Za-z]{52}$/u
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u

const HOUR_MS = 60 * 60 * 1000
const FIRST_SEND_AFTER_MS = HOUR_MS
const SEND_EVERY_MS = 24 * HOUR_MS
// Hourly checks against the wall clock, because Fly freezes timers while a machine is suspended
const CHECK_EVERY_MS = HOUR_MS
const SEND_TIMEOUT_MS = 10_000
const MAX_PENDING_AGE_MONTHS = 3
const MAX_REPORTED_CLIENTS = 20
// Sync is unauthenticated, so bound what a stranger can make the server store
const MAX_STORED_CLIENTS = 100

const KNOWN_APP_NAMES = new Set(['CoMapeo-Mobile', 'CoMapeo-Desktop'])
const PLATFORMS = new Set(['android', 'ios', 'windows', 'macos', 'linux'])
const VERSION_PATTERN = '[0-9A-Za-z.+\\-]{1,32}'
const APP_TOKEN_REGEX = new RegExp(
  `^([A-Za-z][A-Za-z0-9\\-]{0,31})/(${VERSION_PATTERN}) \\(([a-z]+)\\)(?:\\s|$)`,
  'u',
)
const CORE_TOKEN_REGEX = new RegExp(
  `(?:^|\\s)comapeo-core/(${VERSION_PATTERN})(?=\\s|$)`,
  'u',
)

const ClientSchema = Type.Object({
  core_version: Type.String(),
  app_name: Type.Union([Type.String(), Type.Null()]),
  app_version: Type.Union([Type.String(), Type.Null()]),
  platform: Type.Union([Type.String(), Type.Null()]),
})
/** @typedef {Static<typeof ClientSchema>} Client */

const ReportedClientSchema = Type.Composite([
  ClientSchema,
  Type.Object({ projects_bucket: Type.String() }),
])
/** @typedef {Static<typeof ReportedClientSchema>} ReportedClient */

const ReportPropertiesSchema = Type.Object({
  report_month: Type.String(),
  core_version: Type.String(),
  node_version: Type.String(),
  arch: Type.Union([
    Type.Literal('x64'),
    Type.Literal('arm64'),
    Type.Literal('other'),
  ]),
  libc: Type.Union([Type.String(), Type.Null()]),
  distribution: Type.Union([
    Type.Literal('docker'),
    Type.Literal('npm'),
    Type.Literal('source'),
  ]),
  host: Type.Union(HOSTS.map((host) => Type.Literal(host))),
  kubernetes: Type.Boolean(),
  project_count: Type.Number(),
  projects_synced_bucket: Type.String(),
  clients: Type.Array(ReportedClientSchema),
  allowed_projects_set: Type.Boolean(),
  sync_timeout_set: Type.Boolean(),
  server_errors_bucket: Type.String(),
})
/** @typedef {Static<typeof ReportPropertiesSchema>} ReportProperties */

const EnvelopeSchema = Type.Object({
  event_id: Type.String(),
  stream: Type.Literal('server'),
  event_name: Type.Literal('server_report'),
  subject_id: Type.String(),
  subject_period: Type.Null(),
  session_id: Type.Null(),
  timestamp: Type.Number(),
  schema_version: Type.Literal(2),
  context: Type.Record(Type.String(), Type.Union([Type.String(), Type.Null()])),
  properties: ReportPropertiesSchema,
})
/** @typedef {Static<typeof EnvelopeSchema>} Envelope */

const StateSchema = Type.Object({
  version: Type.Literal(STATE_VERSION),
  month: Type.String({ pattern: '^\\d{4}-\\d{2}$' }),
  projects: Type.Array(Type.String()),
  clients: Type.Array(
    Type.Composite([
      ClientSchema,
      Type.Object({ projects: Type.Array(Type.String()) }),
    ]),
  ),
  serverErrors: Type.Number(),
  pending: Type.Array(EnvelopeSchema),
  countingSince: Type.Number(),
  lastAttemptAt: Type.Union([Type.Number(), Type.Null()]),
  lastSentAt: Type.Union([Type.Number(), Type.Null()]),
})
/** @typedef {Static<typeof StateSchema>} State */

const IngestResultSchema = Type.Object({
  accepted: Type.Number(),
  rejected: Type.Number(),
})

/**
 * @typedef {object} Environment
 * @prop {string} cloudVersion
 * @prop {string} coreVersion
 * @prop {string} nodeVersion
 * @prop {string} arch
 * @prop {string} os
 * @prop {string | null} osVersion
 * @prop {string | null} libc
 * @prop {'docker' | 'npm' | 'source'} distribution
 * @prop {Host} host
 * @prop {boolean} kubernetes
 * @prop {boolean} allowedProjectsSet
 * @prop {boolean} syncTimeoutSet
 */

/**
 * @typedef {object} TelemetryOptions
 * @prop {string} storageDir
 * @prop {Environment} environment
 * @prop {() => Promise<Array<{ projectId: string }>>} listProjects
 * @prop {FastifyBaseLogger} log
 * @prop {string} [endpoint]
 * @prop {string} [token]
 */

/**
 * Adds the hooks that count sync connections and server errors, and sends a
 * report once a day. Only `server.js` calls this: the plugin never reports.
 *
 * @param {FastifyInstance} fastify
 * @param {Omit<TelemetryOptions, 'listProjects' | 'log'>} options
 */
export function addTelemetry(fastify, options) {
  const telemetry = new Telemetry({
    ...options,
    listProjects: () => fastify.comapeo.listProjects(),
    log: fastify.log,
  })
  fastify.log.info(
    `Sending anonymous telemetry to Awana Digital, see ${TELEMETRY_DOCS_URL}. Set TELEMETRY=false to turn this off.`,
  )
  fastify.addHook('onRequest', (req, _reply, done) => {
    if (
      req.routeOptions.url === SYNC_ROUTE &&
      req.headers.upgrade?.toLowerCase() === 'websocket'
    ) {
      const { projectPublicId } = /** @type {{ projectPublicId: string }} */ (
        req.params
      )
      telemetry.recordSync(projectPublicId, req.headers['user-agent'])
    }
    done()
  })
  fastify.addHook('onResponse', (_req, reply, done) => {
    if (reply.statusCode >= 500) telemetry.recordServerError()
    done()
  })
  fastify.addHook('onReady', (done) => {
    telemetry.start()
    done()
  })
  fastify.addHook('onClose', async () => {
    await telemetry.close()
  })
  return telemetry
}

/**
 * Reads files and runs synchronously, so call it once at startup.
 *
 * @param {Pick<NodeJS.Process, 'env' | 'arch' | 'platform' | 'versions'>} proc
 * @param {{ cloudVersion: string, coreVersion: string, allowedProjectsSet: boolean, syncTimeoutSet: boolean }} options
 * @param {Pick<SystemSources, 'readFile' | 'glibcVersion'> & { modulePath?: string }} [sources] for tests
 * @returns {Environment}
 */
export function readEnvironment(
  proc,
  options,
  { modulePath = fileURLToPath(import.meta.url), ...sources } = {},
) {
  return {
    ...options,
    ...detectSystem({ platform: proc.platform, env: proc.env, ...sources }),
    nodeVersion: proc.versions.node,
    arch: proc.arch,
    distribution: distributionOf(proc.env, modulePath),
  }
}

/**
 * @param {Record<string, string | undefined>} env
 * @param {string} modulePath
 */
function distributionOf(env, modulePath) {
  if (env.COMAPEO_CLOUD_DISTRIBUTION === 'docker') return 'docker'
  // npm and npx always install into node_modules, a checkout never does
  return modulePath.split(path.sep).includes('node_modules') ? 'npm' : 'source'
}

export class Telemetry {
  #storageDir
  #environment
  #listProjects
  #log
  #endpoint
  #token
  /** @type {string | undefined} */
  #subjectId
  /** @type {State | undefined} */
  #state
  /** @type {Promise<void>} */
  #queue = Promise.resolve()
  #writeQueued = false
  /** @type {ReturnType<typeof setInterval> | undefined} */
  #timer
  /** @type {Set<Promise<void>>} */
  #inFlight = new Set()
  #abortController = new AbortController()
  #closed = false

  /** @param {TelemetryOptions} options */
  constructor({
    storageDir,
    environment,
    listProjects,
    log,
    endpoint = TELEMETRY_ENDPOINT,
    token = TELEMETRY_TOKEN,
  }) {
    this.#storageDir = storageDir
    this.#environment = environment
    this.#listProjects = listProjects
    this.#log = log
    this.#endpoint = endpoint
    this.#token = token
  }

  /** Loads state and starts the timers, without waiting for either. */
  start() {
    this.#enqueue(async () => {
      this.#subjectId = await this.#loadSubjectId()
      this.#state = await this.#loadState()
      await this.#rollOver()
      this.#persist()
    })
    this.#timer = setInterval(() => {
      this.#enqueue(async () => {
        await this.#rollOver()
        this.#sendIfDue()
      })
    }, CHECK_EVERY_MS)
    this.#timer.unref()
  }

  /**
   * @param {string} projectPublicId
   * @param {string | undefined} userAgent
   */
  recordSync(projectPublicId, userAgent) {
    if (!PROJECT_PUBLIC_ID_REGEX.test(projectPublicId)) return
    const client = parseUserAgent(userAgent)
    this.#enqueue(async () => {
      const projects = await this.#listProjects()
      if (!projects.some((p) => p.projectId === projectPublicId)) return
      await this.#rollOver()
      const state = this.#requireState()
      let changed = addToSet(state.projects, projectPublicId)
      let entry = state.clients.find((c) => sameClient(c, client))
      if (!entry) {
        const key =
          state.clients.length < MAX_STORED_CLIENTS ? client : OTHER_CLIENT
        entry = state.clients.find((c) => sameClient(c, key))
        if (!entry) {
          entry = { ...key, projects: [] }
          state.clients.push(entry)
        }
      }
      changed = addToSet(entry.projects, projectPublicId) || changed
      if (changed) this.#persist()
      this.#sendIfDue()
    })
  }

  recordServerError() {
    this.#enqueue(async () => {
      await this.#rollOver()
      this.#requireState().serverErrors++
      this.#persist()
      this.#sendIfDue()
    })
  }

  /** Builds and sends the reports now; the timers call this. */
  async send() {
    /** @type {Envelope[]} */
    let lines = []
    let attemptAt = 0
    await this.#enqueue(async () => {
      await this.#rollOver()
      const state = this.#requireState()
      attemptAt = Date.now()
      const current = buildEnvelope({
        subjectId: this.#requireSubjectId(),
        state,
        environment: this.#environment,
        projectCount: (await this.#listProjects()).length,
        now: attemptAt,
      })
      lines = [...state.pending, current]
      state.lastAttemptAt = attemptAt
      this.#persist()
    })
    if (this.#closed || lines.length === 0) return
    this.#log.info({ telemetryReports: lines }, 'Sending telemetry report')
    try {
      const response = await fetch(this.#endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-ndjson',
          Authorization: `Bearer ${this.#token}`,
        },
        body: lines.map((line) => JSON.stringify(line) + '\n').join(''),
        signal: AbortSignal.any([
          AbortSignal.timeout(SEND_TIMEOUT_MS),
          this.#abortController.signal,
        ]),
      })
      if (!response.ok) {
        await response.body?.cancel()
        this.#log.debug(
          'telemetry report not accepted, status %d',
          response.status,
        )
        return
      }
      // The metrics service answers 202 even when it rejects lines
      const result = await response.json()
      if (
        !Value.Check(IngestResultSchema, result) ||
        result.rejected !== 0 ||
        result.accepted !== lines.length
      ) {
        this.#log.debug({ result }, 'telemetry report not accepted')
        return
      }
    } catch (err) {
      this.#log.debug({ err }, 'telemetry report failed')
      return
    }
    const sent = new Set(lines.map((line) => line.event_id))
    await this.#enqueue(async () => {
      const state = this.#requireState()
      state.pending = state.pending.filter((p) => !sent.has(p.event_id))
      state.lastSentAt = attemptAt
      this.#persist()
    })
  }

  /** Resolves when queued state updates and any scheduled send have finished. */
  async idle() {
    /** @type {Promise<void> | undefined} */
    let queue
    while (queue !== this.#queue || this.#inFlight.size > 0) {
      queue = this.#queue
      await Promise.all(this.#inFlight)
      await queue
    }
  }

  /** Stops the timers and any request in flight, and waits for state to be written. */
  async close() {
    this.#closed = true
    clearInterval(this.#timer)
    this.#abortController.abort()
    await this.idle()
  }

  /** Call only from inside the queue, so that two checks cannot both start a send. */
  #sendIfDue() {
    const state = this.#requireState()
    const now = Date.now()
    if (this.#closed || !isDue(state, now)) return
    state.lastAttemptAt = now
    this.#persist()
    const sending = this.send()
      .catch((err) => {
        this.#log.debug({ err }, 'telemetry report failed')
      })
      .finally(() => this.#inFlight.delete(sending))
    this.#inFlight.add(sending)
  }

  /**
   * @param {() => Promise<void>} fn
   * @returns {Promise<void>}
   */
  #enqueue(fn) {
    this.#queue = this.#queue.then(fn).catch((err) => {
      this.#log.debug({ err }, 'telemetry state update failed')
    })
    return this.#queue
  }

  #persist() {
    if (this.#writeQueued) return
    this.#writeQueued = true
    this.#enqueue(async () => {
      this.#writeQueued = false
      await writeFileAtomic(
        path.join(this.#storageDir, STATE_FILE_NAME),
        JSON.stringify(this.#requireState()),
      )
    })
  }

  async #rollOver() {
    const state = this.#requireState()
    const month = monthOf(Date.now())
    if (state.month === month) return
    const finalReport = buildEnvelope({
      subjectId: this.#requireSubjectId(),
      state,
      environment: this.#environment,
      projectCount: (await this.#listProjects()).length,
      now: endOfMonth(state.month),
    })
    this.#state = {
      ...emptyState(month, state.countingSince),
      lastAttemptAt: state.lastAttemptAt,
      lastSentAt: state.lastSentAt,
      pending: [...state.pending, finalReport].filter(
        (p) =>
          monthsBetween(p.properties.report_month, month) <=
          MAX_PENDING_AGE_MONTHS,
      ),
    }
    this.#persist()
  }

  /** @returns {Promise<string>} */
  async #loadSubjectId() {
    const file = path.join(this.#storageDir, ID_FILE_NAME)
    try {
      const id = (await fsPromises.readFile(file, 'utf8')).trim()
      if (UUID_REGEX.test(id)) return id
    } catch (err) {
      if (!isNotFoundError(err)) throw err
    }
    const id = crypto.randomUUID()
    await writeFileAtomic(file, id + '\n')
    return id
  }

  /** @returns {Promise<State>} */
  async #loadState() {
    try {
      const json = await fsPromises.readFile(
        path.join(this.#storageDir, STATE_FILE_NAME),
        'utf8',
      )
      const state = JSON.parse(json)
      if (Value.Check(StateSchema, state)) return state
      this.#log.debug('telemetry state file not recognised, starting afresh')
    } catch (err) {
      if (!isNotFoundError(err)) {
        this.#log.debug({ err }, 'telemetry state unreadable, starting afresh')
      }
    }
    return emptyState(monthOf(Date.now()), Date.now())
  }

  #requireState() {
    if (!this.#state) throw new Error('telemetry state not loaded')
    return this.#state
  }

  #requireSubjectId() {
    if (!this.#subjectId) throw new Error('telemetry ID not loaded')
    return this.#subjectId
  }
}

/** @type {Client} */
const OTHER_CLIENT = {
  core_version: 'other',
  app_name: null,
  app_version: null,
  platform: null,
}

/**
 * @param {string | undefined} userAgent
 * @returns {Client}
 */
export function parseUserAgent(userAgent = '') {
  const core_version = CORE_TOKEN_REGEX.exec(userAgent)?.[1] ?? 'unknown'
  const [, name = '', version = '', platform = ''] =
    APP_TOKEN_REGEX.exec(userAgent) ?? []
  if (!PLATFORMS.has(platform)) {
    return { core_version, app_name: null, app_version: null, platform: null }
  }
  if (!KNOWN_APP_NAMES.has(name)) {
    // A third-party client could put its name in its version too
    return { core_version, app_name: 'other', app_version: null, platform }
  }
  return { core_version, app_name: name, app_version: version, platform }
}

/**
 * @param {object} options
 * @param {string} options.subjectId
 * @param {State} options.state
 * @param {Environment} options.environment
 * @param {number} options.projectCount
 * @param {number} options.now
 * @returns {Envelope}
 */
export function buildEnvelope({
  subjectId,
  state,
  environment,
  projectCount,
  now,
}) {
  /** @type {ReportProperties} */
  const properties = {
    report_month: state.month,
    core_version: environment.coreVersion,
    node_version: environment.nodeVersion,
    arch:
      environment.arch === 'x64' || environment.arch === 'arm64'
        ? environment.arch
        : 'other',
    libc: environment.libc,
    distribution: environment.distribution,
    host: environment.host,
    kubernetes: environment.kubernetes,
    project_count: projectCount,
    projects_synced_bucket: syncedProjectsBucket(state.projects.length),
    clients: reportedClients(state.clients),
    allowed_projects_set: environment.allowedProjectsSet,
    sync_timeout_set: environment.syncTimeoutSet,
    server_errors_bucket: serverErrorsBucket(state.serverErrors),
  }
  return {
    event_id: eventId(subjectId, properties),
    stream: 'server',
    event_name: 'server_report',
    subject_id: subjectId,
    subject_period: null,
    session_id: null,
    timestamp: now,
    schema_version: 2,
    context: {
      app_id: 'comapeo-cloud',
      app_name: 'comapeo-cloud',
      app_version: environment.cloudVersion,
      build_version: null,
      platform: 'server',
      environment: environment.cloudVersion.includes('-')
        ? 'pre'
        : 'production',
      os: environment.os,
      os_version: environment.osVersion,
      app_locale: null,
      device_locales: null,
      country: null,
    },
    properties,
  }
}

/**
 * @param {State['clients']} clients
 * @returns {ReportedClient[]}
 */
function reportedClients(clients) {
  const stored = clients.filter((c) => c.projects.length > 0)
  const storedOther = stored.filter((c) => sameClient(c, OTHER_CLIENT))
  const sorted = stored
    .filter((c) => !sameClient(c, OTHER_CLIENT))
    .sort(
      (a, b) =>
        b.projects.length - a.projects.length ||
        clientKey(a).localeCompare(clientKey(b)),
    )
  const kept = sorted.slice(0, MAX_REPORTED_CLIENTS)
  const rest = [...sorted.slice(MAX_REPORTED_CLIENTS), ...storedOther]
  /** @type {ReportedClient[]} */
  const reported = kept.map((c) => ({
    core_version: c.core_version,
    app_name: c.app_name,
    app_version: c.app_version,
    platform: c.platform,
    projects_bucket: clientProjectsBucket(c.projects.length),
  }))
  if (rest.length > 0) {
    reported.push({
      ...OTHER_CLIENT,
      projects_bucket: clientProjectsBucket(
        new Set(rest.flatMap((c) => c.projects)).size,
      ),
    })
  }
  return reported
}

/**
 * A v8 UUID from a hash, so that an unchanged report sent again has the same ID.
 *
 * @param {string} subjectId
 * @param {ReportProperties} properties
 */
function eventId(subjectId, properties) {
  const bytes = crypto
    .createHash('sha256')
    .update(JSON.stringify([subjectId, properties]))
    .digest()
    .subarray(0, 16)
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-')
}

/** @param {number} n */
function syncedProjectsBucket(n) {
  if (n <= 1) return String(n)
  if (n <= 5) return '2to5'
  if (n <= 20) return '6to20'
  return '21plus'
}

/** @param {number} n */
function clientProjectsBucket(n) {
  if (n <= 1) return '1'
  if (n <= 5) return '2to5'
  return '6plus'
}

/** @param {number} n */
function serverErrorsBucket(n) {
  if (n === 0) return '0'
  if (n <= 10) return '1to10'
  if (n <= 100) return '11to100'
  return '101plus'
}

/** @param {number} ms */
function monthOf(ms) {
  return new Date(ms).toISOString().slice(0, 7)
}

/** @param {string} month */
function endOfMonth(month) {
  const [year = 0, monthNumber = 0] = month.split('-').map(Number)
  return Date.UTC(year, monthNumber, 1) - 1
}

/**
 * @param {string} from
 * @param {string} to
 */
function monthsBetween(from, to) {
  const [fromYear = 0, fromMonth = 0] = from.split('-').map(Number)
  const [toYear = 0, toMonth = 0] = to.split('-').map(Number)
  return (toYear - fromYear) * 12 + (toMonth - fromMonth)
}

/**
 * @param {State} state
 * @param {number} now
 */
function isDue(state, now) {
  // A failed send waits for the next day, not the next request
  if (
    state.lastAttemptAt !== null &&
    now - state.lastAttemptAt < SEND_EVERY_MS
  ) {
    return false
  }
  if (state.lastSentAt === null) {
    return now - state.countingSince >= FIRST_SEND_AFTER_MS
  }
  return now - state.lastSentAt >= SEND_EVERY_MS
}

/**
 * @param {string} month
 * @param {number} countingSince
 * @returns {State}
 */
function emptyState(month, countingSince) {
  return {
    version: STATE_VERSION,
    month,
    projects: [],
    clients: [],
    serverErrors: 0,
    pending: [],
    countingSince,
    lastAttemptAt: null,
    lastSentAt: null,
  }
}

/** @param {Client} client */
function clientKey(client) {
  return JSON.stringify([
    client.core_version,
    client.app_name,
    client.app_version,
    client.platform,
  ])
}

/**
 * @param {Client} a
 * @param {Client} b
 */
function sameClient(a, b) {
  return clientKey(a) === clientKey(b)
}

/**
 * @param {string[]} set
 * @param {string} value
 */
function addToSet(set, value) {
  if (set.includes(value)) return false
  set.push(value)
  return true
}

/**
 * @param {string} file
 * @param {string} data
 */
async function writeFileAtomic(file, data) {
  const tmp = `${file}.tmp`
  await fsPromises.writeFile(tmp, data)
  await fsPromises.rename(tmp, file)
}

/** @param {unknown} err */
function isNotFoundError(err) {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    err.code === 'ENOENT'
  )
}
