import { keyToPublicId as projectKeyToPublicId } from '@comapeo/crypto'
import { WebSocket } from 'ws'

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  setTimeout as delay,
  setImmediate as nextLoop,
} from 'node:timers/promises'

import { detectSystem } from '../src/telemetry-system.js'
import {
  Telemetry,
  addTelemetry,
  buildEnvelope,
  parseUserAgent,
  readEnvironment,
} from '../src/telemetry.js'
import {
  createTestServer,
  randomAddProjectBody,
  randomProjectPublicId,
} from './test-helpers.js'

/** @import { TestContext } from 'node:test' */
/** @import { Environment, Envelope, State } from '../src/telemetry.js' */

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const NOV_15 = Date.parse('2026-11-15T12:00:00Z')
const NOV_30_LATE = Date.parse('2026-11-30T22:00:00Z')
const DEC_2 = Date.parse('2026-12-02T09:00:00Z')

const FIXTURE_PATH = new URL('./fixtures/server-report.json', import.meta.url)

/** @type {Environment} */
const ENVIRONMENT = {
  cloudVersion: '1.0.0',
  coreVersion: '8.1.0',
  nodeVersion: '24.22.3',
  arch: 'x64',
  os: 'debian',
  osVersion: '13',
  libc: 'glibc 2.41',
  distribution: 'docker',
  host: 'unknown',
  kubernetes: false,
  allowedProjectsSet: false,
  syncTimeoutSet: false,
}

test('root onRequest hooks run for the sync websocket route', async (t) => {
  const server = createTestServer(t)
  /** @type {string[]} */
  const seen = []
  server.addHook('onRequest', (req, _reply, done) => {
    seen.push(`${req.routeOptions.url} ${req.headers['user-agent'] ?? ''}`)
    done()
  })
  const body = randomAddProjectBody()
  const projectPublicId = projectKeyToPublicId(
    Buffer.from(body.projectKey, 'hex'),
  )
  await server.inject({ method: 'PUT', url: '/projects', body })
  await server.inject({ method: 'GET', url: '/info' })

  const ws = await connectSync(t, server, projectPublicId, 'comapeo-core/8.1.0')
  assert.equal(ws.readyState, ws.OPEN)

  assert.deepEqual(seen, [
    '/projects lightMyRequest',
    '/info lightMyRequest',
    '/sync/:projectPublicId comapeo-core/8.1.0',
  ])
})

test('the server counts sync connections and server errors, and the report names nothing', async (t) => {
  const endpoint = await startEndpoint(t)
  const storageDir = await tempDir(t)
  const serverName = 'Riverside Monitoring Server'
  const server = createTestServer(t, { serverName })
  server.get('/boom', async () => {
    throw new Error('boom')
  })
  const telemetry = addTelemetry(server, {
    storageDir,
    environment: ENVIRONMENT,
    endpoint: endpoint.url,
  })

  const body = randomAddProjectBody()
  const projectPublicId = projectKeyToPublicId(
    Buffer.from(body.projectKey, 'hex'),
  )
  await server.inject({ method: 'PUT', url: '/projects', body })
  const { deviceId } = (
    await server.inject({ method: 'GET', url: '/info' })
  ).json().data
  await server.inject({ method: 'GET', url: '/boom' })
  await server.inject({ method: 'GET', url: '/boom' })

  await connectSync(
    t,
    server,
    projectPublicId,
    'CoMapeo-Mobile/15.0.0 (android) comapeo-core/8.1.0',
  )
  await connectSync(t, server, projectPublicId, 'comapeo-core/7.4.0')
  // A project the server does not hold is never counted or stored
  const unknownProject = randomProjectPublicId()
  const res = await server.inject({
    method: 'GET',
    url: '/sync/' + unknownProject,
    headers: { connection: 'upgrade', upgrade: 'websocket' },
  })
  assert.equal(res.statusCode, 404)

  await telemetry.send()
  const [request] = endpoint.requests
  assert(request)
  assert.equal(request.headers['content-type'], 'application/x-ndjson')
  assert.match(request.headers.authorization ?? '', /^Bearer \S+$/u)
  assert.equal(request.lines.length, 1)
  const report = request.lines[0]
  assert(report)
  assert.equal(report.properties.project_count, 1)
  assert.equal(report.properties.projects_synced_bucket, '1')
  assert.equal(report.properties.server_errors_bucket, '1to10')
  assert.deepEqual(report.properties.clients, [
    {
      core_version: '7.4.0',
      app_name: null,
      app_version: null,
      platform: null,
      projects_bucket: '1',
    },
    {
      core_version: '8.1.0',
      app_name: 'CoMapeo-Mobile',
      app_version: '15.0.0',
      platform: 'android',
      projects_bucket: '1',
    },
  ])

  const address = server.server.address()
  assert(address && typeof address === 'object')
  const forbidden = [
    serverName,
    body.projectName,
    deviceId,
    projectPublicId,
    unknownProject,
    body.projectKey,
    os.hostname(),
    'localhost',
    '127.0.0.1',
    `:${address.port}`,
    storageDir,
  ]
  for (const value of forbidden) {
    assert(!request.body.includes(value), `report contains ${value}`)
  }
  assertOnlyKnownFields(report)

  const state = await fsPromises.readFile(
    path.join(storageDir, 'telemetry-state.json'),
    'utf8',
  )
  assert(state.includes(projectPublicId), 'project IDs stay on the server')
  assert(!state.includes(unknownProject))
})

test('the envelope matches the fixture', async () => {
  const fixture = JSON.parse(await fsPromises.readFile(FIXTURE_PATH, 'utf8'))
  const [a, b] = [randomProjectPublicId(), randomProjectPublicId()]
  const envelope = buildEnvelope({
    subjectId: fixture.subject_id,
    state: {
      version: 1,
      month: '2026-11',
      projects: [a, b],
      clients: [
        { ...parseUserAgent('comapeo-core/7.4.0'), projects: [a] },
        {
          ...parseUserAgent(
            'CoMapeo-Mobile/15.0.0 (android) comapeo-core/8.1.0',
          ),
          projects: [a, b],
        },
      ],
      serverErrors: 3,
      pending: [],
      countingSince: 0,
      lastAttemptAt: null,
      lastSentAt: null,
    },
    environment: {
      ...ENVIRONMENT,
      os: 'debian',
      osVersion: '12',
      nodeVersion: '24.22.3',
      libc: 'glibc 2.36',
      distribution: 'docker',
      host: 'fly',
      kubernetes: false,
      allowedProjectsSet: true,
    },
    projectCount: 2,
    now: fixture.timestamp,
  })
  assert.deepEqual(JSON.parse(JSON.stringify(envelope)), fixture)
  assert(!('sent_at' in envelope))
  assertOnlyKnownFields(envelope)
})

test('an unchanged report keeps its event ID, a changed one does not', () => {
  const input = {
    subjectId: crypto.randomUUID(),
    state: emptyState('2026-11'),
    environment: ENVIRONMENT,
    projectCount: 1,
    now: NOV_15,
  }
  const first = buildEnvelope(input)
  assert.equal(
    buildEnvelope({ ...input, now: NOV_15 + DAY }).event_id,
    first.event_id,
  )
  assert.notEqual(
    buildEnvelope({ ...input, projectCount: 2 }).event_id,
    first.event_id,
  )
  assert.match(first.event_id, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab]/u)
})

test('context marks prerelease versions as pre', () => {
  const envelope = buildEnvelope({
    subjectId: crypto.randomUUID(),
    state: emptyState('2026-11'),
    environment: { ...ENVIRONMENT, cloudVersion: '1.0.0-next.2' },
    projectCount: 0,
    now: NOV_15,
  })
  assert.equal(envelope.context.environment, 'pre')
  assert.equal(envelope.context.app_version, '1.0.0-next.2')
})

test('User-Agent parsing', () => {
  const none = { app_name: null, app_version: null, platform: null }
  /** @type {Array<[string, object]>} */
  const cases = [
    ['', { core_version: 'unknown', ...none }],
    ['comapeo-core/8.1.0', { core_version: '8.1.0', ...none }],
    [
      'CoMapeo-Mobile/15.0.0 (android) comapeo-core/8.1.0',
      {
        core_version: '8.1.0',
        app_name: 'CoMapeo-Mobile',
        app_version: '15.0.0',
        platform: 'android',
      },
    ],
    [
      'CoMapeo-Desktop/4.0.0-rc.1 (macos) comapeo-core/8.2.0-next.0',
      {
        core_version: '8.2.0-next.0',
        app_name: 'CoMapeo-Desktop',
        app_version: '4.0.0-rc.1',
        platform: 'macos',
      },
    ],
    [
      'Riverside-Field-App/2.1.0 (linux) comapeo-core/8.1.0',
      {
        core_version: '8.1.0',
        app_name: 'other',
        app_version: null,
        platform: 'linux',
      },
    ],
    // Malformed: bad platform, missing parentheses, over-long or odd version
    [
      'CoMapeo-Mobile/15.0.0 (beos) comapeo-core/8.1.0',
      { core_version: '8.1.0', ...none },
    ],
    ['CoMapeo-Mobile/15.0.0 android', { core_version: 'unknown', ...none }],
    [`comapeo-core/${'1'.repeat(33)}`, { core_version: 'unknown', ...none }],
    ['comapeo-core/8.1.0;drop', { core_version: 'unknown', ...none }],
    ['xcomapeo-core/8.1.0', { core_version: 'unknown', ...none }],
    ['Mozilla/5.0 (X11; Linux x86_64)', { core_version: 'unknown', ...none }],
    ['node', { core_version: 'unknown', ...none }],
  ]
  assert.deepEqual(parseUserAgent(), { core_version: 'unknown', ...none })
  for (const [userAgent, expected] of cases) {
    assert.deepEqual(parseUserAgent(userAgent), expected, String(userAgent))
  }
})

test('first report is sent an hour after start, then every 24 hours', async (t) => {
  const { endpoint, infoLogs, start } = await setup(t, { now: NOV_15 })
  const telemetry = await start()
  await settle(telemetry)

  t.mock.timers.tick(HOUR - 1)
  await settle(telemetry)
  assert.equal(endpoint.requests.length, 0)

  t.mock.timers.tick(1)
  await endpoint.waitForRequests(1)

  t.mock.timers.tick(DAY - 1)
  await settle(telemetry)
  assert.equal(endpoint.requests.length, 1)
  t.mock.timers.tick(1)
  await endpoint.waitForRequests(2)

  assert.deepEqual(
    endpoint.requests.map((r) => r.lines.map((l) => l.properties.report_month)),
    [['2026-11'], ['2026-11']],
  )
  // The metrics service dedupes on event_id and the day of timestamp
  assert.deepEqual(
    endpoint.requests.map((r) => r.lines[0]?.timestamp),
    [NOV_15 + HOUR, NOV_15 + 25 * HOUR],
  )
  assert.equal(
    endpoint.requests[0]?.lines[0]?.event_id,
    endpoint.requests[1]?.lines[0]?.event_id,
  )
  // Deployers can't see debug logs, so each send is printed at info
  assert.deepEqual(
    infoLogs.map(([obj]) => obj),
    endpoint.requests.map((r) => ({ telemetryReports: r.lines })),
  )
})

test('counts survive a restart', async (t) => {
  const { endpoint, projects, start } = await setup(t, { now: NOV_15 })
  const [a, b] = projects
  const first = await start()
  first.recordSync(a, 'comapeo-core/8.1.0')
  first.recordSync(b, 'comapeo-core/8.1.0')
  first.recordServerError()
  await first.close()

  const second = await start()
  await second.send()
  const [report] = endpoint.requests[0]?.lines ?? []
  assert(report)
  assert.equal(report.properties.projects_synced_bucket, '2to5')
  assert.equal(report.properties.server_errors_bucket, '1to10')
  assert.deepEqual(report.properties.clients, [
    {
      core_version: '8.1.0',
      app_name: null,
      app_version: null,
      platform: null,
      projects_bucket: '2to5',
    },
  ])
})

test('rollover while stopped sends the previous month once', async (t) => {
  const { endpoint, projects, start } = await setup(t, { now: NOV_15 })
  const first = await start()
  first.recordSync(projects[0], 'comapeo-core/8.1.0')
  await first.close()

  t.mock.timers.setTime(DEC_2)
  const second = await start()
  t.mock.timers.tick(HOUR)
  await endpoint.waitForRequests(1)
  await settle(second)
  t.mock.timers.tick(DAY)
  await endpoint.waitForRequests(2)

  assert.deepEqual(reportMonths(endpoint), [
    ['2026-11', '2026-12'],
    ['2026-12'],
  ])
  const [nov, dec] = endpoint.requests[0]?.lines ?? []
  assert.equal(nov?.properties.projects_synced_bucket, '1')
  assert.equal(dec?.properties.projects_synced_bucket, '0')
  assert(nov && nov.timestamp < Date.parse('2026-12-01T00:00:00Z'))
  assert(nov.timestamp >= Date.parse('2026-11-30T00:00:00Z'))
  await second.close()
})

test('rollover while suspended: a sync on waking starts the new month and sends', async (t) => {
  const { endpoint, projects, start } = await setup(t, { now: NOV_30_LATE })
  const telemetry = await start()
  telemetry.recordSync(projects[0], 'comapeo-core/8.1.0')
  await settle(telemetry)
  assert.equal(endpoint.requests.length, 0)

  // Timers are frozen while suspended, so the clock jumps without them firing
  t.mock.timers.setTime(DEC_2)
  telemetry.recordSync(projects[1], 'comapeo-core/8.1.0')
  await endpoint.waitForRequests(1)
  await settle(telemetry)
  t.mock.timers.tick(DAY)
  await endpoint.waitForRequests(2)

  assert.deepEqual(reportMonths(endpoint), [
    ['2026-11', '2026-12'],
    ['2026-12'],
  ])
  const [nov, dec] = endpoint.requests[0]?.lines ?? []
  assert.equal(nov?.properties.projects_synced_bucket, '1')
  assert.equal(dec?.properties.projects_synced_bucket, '1')
})

test('a request after 25 hours of suspension sends, without the timers firing', async (t) => {
  const { endpoint, projects, start } = await setup(t, { now: NOV_15 })
  const telemetry = await start()
  telemetry.recordSync(projects[0], 'comapeo-core/8.1.0')
  await settle(telemetry)

  t.mock.timers.setTime(NOV_15 + 25 * HOUR)
  telemetry.recordSync(projects[1], 'comapeo-core/8.1.0')
  await endpoint.waitForRequests(1)
  await settle(telemetry)

  // Not again until a day after that send
  t.mock.timers.setTime(NOV_15 + 48 * HOUR)
  telemetry.recordServerError()
  await settle(telemetry)
  assert.equal(endpoint.requests.length, 1)

  t.mock.timers.setTime(NOV_15 + 50 * HOUR)
  telemetry.recordServerError()
  await endpoint.waitForRequests(2)
  await settle(telemetry)
  const [first, second] = endpoint.requests
  assert.equal(first?.lines[0]?.properties.projects_synced_bucket, '2to5')
  assert.equal(second?.lines[0]?.properties.server_errors_bucket, '1to10')
})

test('a failed send is not retried by requests until a day later', async (t) => {
  let fail = true
  const { endpoint, projects, start } = await setup(t, {
    now: NOV_15,
    status: () => (fail ? 503 : 202),
  })
  const telemetry = await start()
  t.mock.timers.setTime(NOV_15 + 2 * HOUR)
  telemetry.recordSync(projects[0], 'comapeo-core/8.1.0')
  await endpoint.waitForRequests(1)
  await settle(telemetry)
  fail = false

  t.mock.timers.setTime(NOV_15 + 20 * HOUR)
  telemetry.recordSync(projects[1], 'comapeo-core/8.1.0')
  await settle(telemetry)
  assert.equal(endpoint.requests.length, 1)

  t.mock.timers.setTime(NOV_15 + 26 * HOUR)
  telemetry.recordSync(projects[1], 'comapeo-core/8.1.0')
  await endpoint.waitForRequests(2)
  assert.equal(endpoint.requests[1]?.status, 202)
})

test('a restart does not send early', async (t) => {
  const { endpoint, start } = await setup(t, { now: NOV_15 })
  const first = await start()
  t.mock.timers.tick(HOUR)
  await endpoint.waitForRequests(1)
  await first.close()

  t.mock.timers.setTime(NOV_15 + 3 * HOUR)
  const second = await start()
  t.mock.timers.tick(HOUR)
  await settle(second)
  assert.equal(endpoint.requests.length, 1)
  t.mock.timers.tick(21 * HOUR)
  await endpoint.waitForRequests(2)
})

test('operating system and version', () => {
  /** @type {Array<[string | null, string, string | null]>} */
  const cases = [
    ['ID=debian\nVERSION_ID="12"\n', 'debian', '12'],
    ['NAME="Ubuntu"\nID=ubuntu\nVERSION_ID="24.04"\n', 'ubuntu', '24.04'],
    ['ID=alpine\nVERSION_ID=3.20.3\n', 'alpine', '3.20.3'],
    ["ID='opensuse-leap'\nVERSION_ID='15.6'\n", 'opensuse', '15.6'],
    ['ID=amzn\nVERSION_ID="2023"\n', 'amzn', '2023'],
    ['ID=arch\n', 'arch', null],
    ['ID=debian\nVERSION_ID="12 (bookworm)"\n', 'debian', null],
    ['ID=nixos\nVERSION_ID="24.11"\n', 'linux', null],
    [null, 'linux', null],
  ]
  for (const [osRelease, os, osVersion] of cases) {
    const system = detectSystem({
      platform: 'linux',
      env: {},
      readFile: fakeFiles(osRelease ? { '/etc/os-release': osRelease } : {}),
      glibcVersion: () => '2.36',
    })
    assert.equal(system.os, os, String(osRelease))
    assert.equal(system.osVersion, osVersion, String(osRelease))
  }
  const fallback = detectSystem({
    platform: 'linux',
    env: {},
    readFile: fakeFiles({ '/usr/lib/os-release': 'ID=fedora\nVERSION_ID=41' }),
    glibcVersion: () => '2.40',
  })
  assert.deepEqual([fallback.os, fallback.osVersion], ['fedora', '41'])

  /** @type {Array<[NodeJS.Platform, string]>} */
  const platforms = [
    ['darwin', 'macos'],
    ['win32', 'windows'],
    ['freebsd', 'other'],
  ]
  for (const [platform, os] of platforms) {
    const system = detectSystem({
      platform,
      env: {},
      readFile: fakeFiles({ '/etc/os-release': 'ID=debian\nVERSION_ID=12' }),
      glibcVersion: () => '2.36',
    })
    assert.deepEqual(
      [system.os, system.osVersion, system.libc],
      [os, null, null],
    )
  }
})

test('libc', () => {
  /** @type {Array<[() => string | undefined, string | null]>} */
  const cases = [
    [() => '2.36', 'glibc 2.36'],
    [() => '2.41.9000', 'glibc 2.41'],
    [() => 'unexpected', null],
    // Node reports no glibc version on musl
    [() => void 0, 'musl'],
  ]
  for (const [version, libc] of cases) {
    const system = detectSystem({
      platform: 'linux',
      env: {},
      readFile: fakeFiles({}),
      glibcVersion: version,
    })
    assert.equal(system.libc, libc)
  }
})

test('host from platform environment variables', () => {
  /** @type {Array<[Record<string, string>, string]>} */
  const cases = [
    [{ FLY_APP_NAME: 'a', FLY_REGION: 'lhr' }, 'fly'],
    [{ RAILWAY_PROJECT_ID: 'a' }, 'railway'],
    [{ RENDER: 'true' }, 'render'],
    [{ DYNO: 'web.1' }, 'heroku'],
    [{ K_SERVICE: 'a' }, 'cloud_run'],
    [{ WEBSITE_SITE_NAME: 'a' }, 'azure_app_service'],
    [{ ECS_CONTAINER_METADATA_URI_V4: 'http://169.254.170.2/v4/x' }, 'aws_ecs'],
    [{ FLY_APP_NAME: 'a', DYNO: 'web.1' }, 'fly'],
  ]
  for (const [env, host] of cases) {
    // Platform variables win over the machine's own markers
    const readFile = fakeFiles({
      '/sys/class/dmi/id/sys_vendor': 'Amazon EC2\n',
    })
    for (const platform of /** @type {const} */ (['linux', 'darwin'])) {
      const system = detectSystem({ platform, env, readFile, glibcVersion })
      assert.equal(system.host, host, JSON.stringify(env))
    }
  }
})

test('host from machine markers, and unknown otherwise', () => {
  const dmi = '/sys/class/dmi/id/'
  /** @type {Array<[Record<string, string>, string]>} */
  const cases = [
    [{ [dmi + 'sys_vendor']: 'Amazon EC2\n' }, 'aws'],
    [
      { '/sys/hypervisor/uuid': 'ec2e1916-9099-7caf-fd21-012345abcdef\n' },
      'aws',
    ],
    [
      {
        [dmi + 'sys_vendor']: 'Google\n',
        [dmi + 'product_name']: 'Google Compute Engine\n',
      },
      'gcp',
    ],
    [
      {
        [dmi + 'sys_vendor']: 'Microsoft Corporation\n',
        [dmi + 'product_name']: 'Virtual Machine\n',
        [dmi + 'chassis_asset_tag']: '7783-7084-3265-9085-8269-3286-77\n',
      },
      'azure',
    ],
    [{ [dmi + 'sys_vendor']: 'Hetzner\n' }, 'hetzner'],
    [{ [dmi + 'sys_vendor']: 'DigitalOcean\n' }, 'digitalocean'],
    [{ [dmi + 'sys_vendor']: 'Linode\n' }, 'linode'],
    [{ [dmi + 'sys_vendor']: 'Akamai\n' }, 'linode'],
    [{ [dmi + 'chassis_asset_tag']: 'OracleCloud.com\n' }, 'oracle'],
    [{ [dmi + 'sys_vendor']: 'Scaleway\n' }, 'scaleway'],
    [
      { '/proc/device-tree/model': 'Raspberry Pi 4 Model B Rev 1.4\0' },
      'raspberry_pi',
    ],
    // Plain Hyper-V is not Azure without Azure's asset tag
    [
      {
        [dmi + 'sys_vendor']: 'Microsoft Corporation\n',
        [dmi + 'product_name']: 'Virtual Machine\n',
      },
      'unknown',
    ],
    [{ [dmi + 'sys_vendor']: 'OpenStack Foundation\n' }, 'unknown'],
    [{ [dmi + 'sys_vendor']: 'QEMU\n' }, 'unknown'],
    [{}, 'unknown'],
  ]
  for (const [files, host] of cases) {
    const system = detectSystem({
      platform: 'linux',
      env: {},
      readFile: fakeFiles(files),
      glibcVersion,
    })
    assert.equal(system.host, host, JSON.stringify(files))
  }
  const mac = detectSystem({
    platform: 'darwin',
    env: {},
    readFile: fakeFiles({ [dmi + 'sys_vendor']: 'Hetzner\n' }),
    glibcVersion,
  })
  assert.equal(mac.host, 'unknown', 'machine markers are only read on Linux')
})

test('kubernetes', () => {
  for (const [env, kubernetes] of /** @type {const} */ ([
    [{ KUBERNETES_SERVICE_HOST: '10.0.0.1' }, true],
    [{}, false],
  ])) {
    const system = detectSystem({
      platform: 'linux',
      env,
      readFile: fakeFiles({}),
      glibcVersion,
    })
    assert.equal(system.kubernetes, kubernetes)
  }
})

test('readEnvironment combines detection with versions and distribution', () => {
  const environment = readEnvironment(
    {
      env: { COMAPEO_CLOUD_DISTRIBUTION: 'docker', FLY_APP_NAME: 'x' },
      arch: 'arm64',
      platform: 'linux',
      versions: { ...process.versions, node: '24.22.3' },
    },
    {
      cloudVersion: '1.0.0',
      coreVersion: '8.1.0',
      allowedProjectsSet: false,
      syncTimeoutSet: true,
    },
    {
      readFile: fakeFiles({ '/etc/os-release': 'ID=debian\nVERSION_ID="13"' }),
      glibcVersion: () => '2.41',
    },
  )
  assert.deepEqual(environment, {
    cloudVersion: '1.0.0',
    coreVersion: '8.1.0',
    allowedProjectsSet: false,
    syncTimeoutSet: true,
    os: 'debian',
    osVersion: '13',
    libc: 'glibc 2.41',
    host: 'fly',
    kubernetes: false,
    nodeVersion: '24.22.3',
    arch: 'arm64',
    distribution: 'docker',
  })
})

test('readEnvironment tells the Docker image, npm and a source checkout apart', () => {
  const installed = path.join('srv', 'node_modules', '@comapeo', 'cloud')
  const checkout = path.join('home', 'dev', 'comapeo-cloud')
  for (const [env, dir, expected] of /** @type {const} */ ([
    [{ COMAPEO_CLOUD_DISTRIBUTION: 'docker' }, checkout, 'docker'],
    [{}, installed, 'npm'],
    [{}, checkout, 'source'],
  ])) {
    const { distribution } = readEnvironment(
      { env, arch: 'x64', platform: 'linux', versions: process.versions },
      {
        cloudVersion: '1.0.0',
        coreVersion: '8.1.0',
        allowedProjectsSet: false,
        syncTimeoutSet: false,
      },
      {
        readFile: fakeFiles({}),
        glibcVersion,
        modulePath: path.join(dir, 'src', 'telemetry.js'),
      },
    )
    assert.equal(distribution, expected)
  }
})

test('rollover with a failing endpoint keeps the previous month until it is accepted', async (t) => {
  let fail = true
  const { endpoint, projects, start } = await setup(t, {
    now: NOV_30_LATE,
    status: () => (fail ? 503 : 202),
  })
  const telemetry = await start()
  telemetry.recordSync(projects[0], 'comapeo-core/8.1.0')
  t.mock.timers.tick(HOUR)
  await endpoint.waitForRequests(1)
  await settle(telemetry)

  t.mock.timers.tick(DAY)
  await endpoint.waitForRequests(2)
  await settle(telemetry)
  fail = false
  t.mock.timers.tick(DAY)
  await endpoint.waitForRequests(3)
  await settle(telemetry)
  t.mock.timers.tick(DAY)
  await endpoint.waitForRequests(4)

  assert.deepEqual(reportMonths(endpoint), [
    ['2026-11'],
    ['2026-11', '2026-12'],
    ['2026-11', '2026-12'],
    ['2026-12'],
  ])
  const accepted = endpoint.requests.filter((r) => r.status === 202)
  const novAccepted = accepted.flatMap((r) =>
    r.lines.filter((l) => l.properties.report_month === '2026-11'),
  )
  assert.equal(novAccepted.length, 1)
})

test('a 202 that rejects lines keeps the pending report; one that accepts all clears it', async (t) => {
  /** @type {(lines: Envelope[]) => string} */
  let reply = (lines) =>
    JSON.stringify({
      accepted: lines.length - 1,
      rejected: 1,
      errors: [{ line: 1, message: 'Invalid key: Expected "server"' }],
    })
  const { endpoint, projects, start, debugLogs } = await setup(t, {
    now: NOV_30_LATE,
    reply: (lines) => reply(lines),
  })
  const telemetry = await start()
  telemetry.recordSync(projects[0], 'comapeo-core/8.1.0')
  await settle(telemetry)
  t.mock.timers.setTime(DEC_2)
  await telemetry.send()
  assert(debugLogs.some((msg) => msg.includes('telemetry report not accepted')))

  reply = () => 'not json'
  t.mock.timers.setTime(DEC_2 + DAY)
  await telemetry.send()

  reply = acceptAll
  t.mock.timers.setTime(DEC_2 + 2 * DAY)
  await telemetry.send()
  t.mock.timers.setTime(DEC_2 + 3 * DAY)
  await telemetry.send()

  assert.deepEqual(reportMonths(endpoint), [
    ['2026-11', '2026-12'],
    ['2026-11', '2026-12'],
    ['2026-11', '2026-12'],
    ['2026-12'],
  ])
})

test('pending reports older than three months are dropped', async (t) => {
  const { endpoint, projects, start } = await setup(t, {
    now: NOV_15,
    status: () => 503,
  })
  const telemetry = await start()
  telemetry.recordSync(projects[0], 'comapeo-core/8.1.0')
  for (const month of ['2026-12', '2027-01', '2027-02', '2027-03']) {
    t.mock.timers.setTime(Date.parse(`${month}-15T12:00:00Z`))
    await telemetry.send()
  }
  assert.deepEqual(reportMonths(endpoint).at(-1), [
    '2026-12',
    '2027-01',
    '2027-02',
    '2027-03',
  ])
})

test('a hanging endpoint does not delay shutdown', async (t) => {
  const hanging = await startEndpoint(t, () => null)
  const { start } = await setup(t, { now: NOV_15, endpoint: hanging.url })
  const telemetry = await start()
  const sending = telemetry.send()
  await hanging.waitForRequests(1)
  const closedAt = performance.now()
  await telemetry.close()
  await sending
  assert(
    performance.now() - closedAt < 1000,
    'close did not wait for the request',
  )
})

test('an unreachable endpoint is logged at debug and nothing throws', async (t) => {
  const unreachable = await setup(t, {
    now: NOV_15,
    endpoint: 'http://127.0.0.1:9/v1',
  })
  const other = await unreachable.start()
  await other.send()
  await other.close()
  assert(
    unreachable.debugLogs.some((msg) =>
      msg.includes('telemetry report failed'),
    ),
  )
})

test('more than 20 clients: the 20 with most projects and one other entry', async (t) => {
  const { endpoint, projects, start } = await setup(t, {
    now: NOV_15,
    projectCount: 8,
  })
  const telemetry = await start()
  // Client i syncs with i + 1 projects for the first eight, one each after
  for (let i = 0; i < 25; i++) {
    const count = i < 8 ? i + 1 : 1
    for (const project of projects.slice(0, count)) {
      telemetry.recordSync(project, `comapeo-core/8.0.${i}`)
    }
  }
  await telemetry.send()
  const clients = endpoint.requests[0]?.lines[0]?.properties.clients
  assert(clients)
  assert.equal(clients.length, 21)
  assert.deepEqual(
    clients.slice(0, 3).map((c) => c.core_version),
    ['8.0.7', '8.0.6', '8.0.5'],
  )
  assert.equal(clients[0]?.projects_bucket, '6plus')
  assert.deepEqual(clients.at(-1), {
    core_version: 'other',
    app_name: null,
    app_version: null,
    platform: null,
    projects_bucket: '1',
  })
})

test('clients beyond what is stored still make a single other entry', async (t) => {
  const { endpoint, projects, start, storageDir } = await setup(t, {
    now: NOV_15,
    projectCount: 8,
  })
  const telemetry = await start()
  for (let i = 0; i < 150; i++) {
    for (const project of projects.slice(0, i >= 140 ? 8 : 1)) {
      telemetry.recordSync(project, `comapeo-core/8.0.${i}`)
    }
  }
  await telemetry.send()
  const clients = endpoint.requests[0]?.lines[0]?.properties.clients
  assert(clients)
  assert.equal(clients.length, 21)
  assert.equal(clients.filter((c) => c.core_version === 'other').length, 1)
  assert.equal(clients.at(-1)?.projects_bucket, '6plus')
  const state = JSON.parse(
    await fsPromises.readFile(
      path.join(storageDir, 'telemetry-state.json'),
      'utf8',
    ),
  )
  assert.equal(state.clients.length, 101)
})

test('a state file with malformed entries is discarded, and a valid one is kept', async (t) => {
  const fixture = JSON.parse(await fsPromises.readFile(FIXTURE_PATH, 'utf8'))
  const valid = { ...emptyState('2026-11'), pending: [fixture] }
  /** @type {Array<[string, unknown]>} */
  const cases = [
    ['valid', valid],
    ['pending null', { ...valid, pending: [null] }],
    ['pending empty object', { ...valid, pending: [{}] }],
    [
      'pending without properties',
      { ...valid, pending: [{ ...fixture, properties: {} }] },
    ],
    ['client null', { ...valid, clients: [null] }],
    ['client empty object', { ...valid, clients: [{}] }],
    ['project not a string', { ...valid, projects: [5] }],
  ]
  for (const [name, state] of cases) {
    await t.test(name, async (t) => {
      const { endpoint, projects, storageDir, start } = await setup(t, {
        now: NOV_15,
      })
      await fsPromises.writeFile(
        path.join(storageDir, 'telemetry-state.json'),
        JSON.stringify(state),
      )
      const telemetry = await start()
      telemetry.recordSync(projects[0], 'comapeo-core/8.1.0')
      await telemetry.send()
      const lines = endpoint.requests[0]?.lines ?? []
      assert.equal(lines.at(-1)?.properties.projects_synced_bucket, '1')
      assert.deepEqual(lines.slice(0, -1), state === valid ? [fixture] : [])
    })
  }
})

test('state is written atomically, with only the expected files', async (t) => {
  const { projects, start, storageDir } = await setup(t, { now: NOV_15 })
  const telemetry = await start()
  telemetry.recordSync(projects[0], 'comapeo-core/8.1.0')
  await telemetry.close()
  assert.deepEqual((await fsPromises.readdir(storageDir)).sort(), [
    'telemetry-id',
    'telemetry-state.json',
  ])
  const id = (
    await fsPromises.readFile(path.join(storageDir, 'telemetry-id'), 'utf8')
  ).trim()
  assert.match(id, /^[0-9a-f-]{36}$/u)

  const again = await start()
  await again.send()
  await again.close()
  const idAfter = (
    await fsPromises.readFile(path.join(storageDir, 'telemetry-id'), 'utf8')
  ).trim()
  assert.equal(idAfter, id, 'the identifier is stable')
})

test('server.js: TELEMETRY=false creates no files and logs nothing about telemetry', async (t) => {
  const { files, output } = await runServer(t, { TELEMETRY: 'false' })
  assert.deepEqual(files, ['core', 'db', 'root-key'])
  assert(!output.includes('telemetry'))
})

test('server.js: telemetry is on by default and says so', async (t) => {
  const { files, output } = await runServer(t, {})
  assert(files.includes('telemetry-id'))
  assert(output.includes('Set TELEMETRY=false to turn this off'))
})

/**
 * @param {TestContext} t
 * @param {object} options
 * @param {number} options.now
 * @param {() => number} [options.status]
 * @param {(lines: Envelope[]) => string} [options.reply]
 * @param {string} [options.endpoint]
 * @param {number} [options.projectCount]
 */
async function setup(
  t,
  { now, status, reply, endpoint: url, projectCount = 2 },
) {
  /** @type {Telemetry[]} */
  const started = []
  // Registered first so that instances close before their directory is removed
  t.after(() => Promise.all(started.map((s) => s.close())))
  const endpoint = await startEndpoint(t, status, reply)
  const storageDir = await tempDir(t)
  const projects = Array.from({ length: projectCount }, randomProjectPublicId)
  /** @type {string[]} */
  const debugLogs = []
  /** @type {unknown[][]} */
  const infoLogs = []
  const log = /** @type {any} */ ({
    debug: (/** @type {unknown[]} */ ...args) =>
      debugLogs.push(args.map((a) => String(a)).join(' ')),
    info: (/** @type {unknown[]} */ ...args) => infoLogs.push(args),
    warn() {},
    error() {},
  })
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now })
  const start = async () => {
    const telemetry = new Telemetry({
      storageDir,
      environment: ENVIRONMENT,
      listProjects: async () => projects.map((projectId) => ({ projectId })),
      log,
      endpoint: url ?? endpoint.url,
    })
    telemetry.start()
    started.push(telemetry)
    await telemetry.idle()
    return telemetry
  }
  return {
    endpoint,
    storageDir,
    debugLogs,
    infoLogs,
    start,
    projects: /** @type {[string, string, ...string[]]} */ (projects),
  }
}

/**
 * @param {TestContext} t
 * @param {() => number | null} [status] null leaves the request hanging
 * @param {(lines: Envelope[]) => string} [reply]
 */
async function startEndpoint(t, status = () => 202, reply = acceptAll) {
  /** @type {Array<{ headers: http.IncomingHttpHeaders, body: string, lines: Envelope[], status: number | null }>} */
  const requests = []
  const received = new EventEmitter()
  const server = http.createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const code = status()
    /** @type {Envelope[]} */
    const lines = body
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
    requests.push({ headers: req.headers, body, lines, status: code })
    received.emit('request')
    if (code !== null) res.writeHead(code).end(reply(lines))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const address = server.address()
  assert(address && typeof address === 'object')
  return {
    url: `http://127.0.0.1:${address.port}/v1`,
    requests,
    /** @param {number} n */
    async waitForRequests(n) {
      while (requests.length < n) await once(received, 'request')
    },
  }
}

/** @param {Record<string, string>} files */
function fakeFiles(files) {
  return (/** @type {string} */ path) => files[path] ?? null
}

function glibcVersion() {
  return '2.36'
}

/** @param {Envelope[]} lines */
function acceptAll(lines) {
  return JSON.stringify({ accepted: lines.length, rejected: 0, errors: [] })
}

/** @param {Telemetry} telemetry */
async function settle(telemetry) {
  await nextLoop()
  await telemetry.idle()
}

/** @param {{ requests: Array<{ lines: Envelope[] }> }} endpoint */
function reportMonths(endpoint) {
  return endpoint.requests.map((r) =>
    r.lines.map((l) => l.properties.report_month),
  )
}

/** @param {Envelope} envelope */
function assertOnlyKnownFields(envelope) {
  assert.deepEqual(Object.keys(envelope), [
    'event_id',
    'stream',
    'event_name',
    'subject_id',
    'subject_period',
    'session_id',
    'timestamp',
    'schema_version',
    'context',
    'properties',
  ])
  assert.deepEqual(Object.keys(envelope.context), [
    'app_id',
    'app_name',
    'app_version',
    'build_version',
    'platform',
    'environment',
    'os',
    'os_version',
    'app_locale',
    'device_locales',
    'country',
  ])
  assert.deepEqual(Object.keys(envelope.properties), [
    'report_month',
    'core_version',
    'node_version',
    'arch',
    'libc',
    'distribution',
    'host',
    'kubernetes',
    'project_count',
    'projects_synced_bucket',
    'clients',
    'allowed_projects_set',
    'sync_timeout_set',
    'server_errors_bucket',
  ])
  for (const client of envelope.properties.clients) {
    assert.deepEqual(Object.keys(client), [
      'core_version',
      'app_name',
      'app_version',
      'platform',
      'projects_bucket',
    ])
  }
}

/**
 * @param {string} month
 * @returns {State}
 */
function emptyState(month) {
  return {
    version: 1,
    month,
    projects: [],
    clients: [],
    serverErrors: 0,
    pending: [],
    countingSince: 0,
    lastAttemptAt: null,
    lastSentAt: null,
  }
}

/** @param {TestContext} t */
async function tempDir(t) {
  const dir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'telemetry-'))
  t.after(() => fsPromises.rm(dir, { recursive: true, force: true }))
  return dir
}

/**
 * @param {TestContext} t
 * @param {import('fastify').FastifyInstance} server
 * @param {string} projectPublicId
 * @param {string} userAgent
 */
async function connectSync(t, server, projectPublicId, userAgent) {
  if (!server.server.listening) await server.listen()
  const address = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.server.address()).port}`
  const ws = new WebSocket(
    address.replace(/^http/u, 'ws') + '/sync/' + projectPublicId,
    { headers: { 'User-Agent': userAgent } },
  )
  t.after(() => ws.terminate())
  await once(ws, 'open')
  return ws
}

/**
 * Runs src/server.js until it listens, then stops it.
 *
 * @param {TestContext} t
 * @param {Record<string, string>} env
 */
async function runServer(t, env) {
  const storageDir = await tempDir(t)
  const child = spawn(
    process.execPath,
    [new URL('../src/server.js', import.meta.url).pathname],
    {
      cwd: storageDir,
      env: {
        PATH: process.env.PATH,
        SERVER_BEARER_TOKEN: 'test',
        PORT: '0',
        STORAGE_DIR: storageDir,
        ...env,
      },
    },
  )
  t.after(() => child.kill('SIGKILL'))
  let output = ''
  child.stdout.on('data', (chunk) => (output += chunk))
  child.stderr.on('data', (chunk) => (output += chunk))
  // core's own Fastify instance logs as core-media
  const listening = () =>
    output
      .split('\n')
      .some(
        (line) =>
          line.includes('Server listening') && !line.includes('core-media'),
      )
  while (!listening()) {
    if (child.exitCode !== null) throw new Error(output)
    await once(child.stdout, 'data')
  }
  // Telemetry loads its state without delaying startup
  for (let i = 0; i < 50 && env.TELEMETRY !== 'false'; i++) {
    if (fs.existsSync(path.join(storageDir, 'telemetry-state.json'))) break
    await delay(20)
  }
  child.kill('SIGTERM')
  await once(child, 'exit')
  assert(output.includes('Gracefully closed fastify'), output)
  return { files: (await fsPromises.readdir(storageDir)).sort(), output }
}
