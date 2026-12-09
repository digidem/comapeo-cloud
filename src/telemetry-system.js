import fs from 'node:fs'

export const HOSTS = /** @type {const} */ ([
  'aws',
  'aws_ecs',
  'azure',
  'azure_app_service',
  'cloud_run',
  'digitalocean',
  'fly',
  'gcp',
  'heroku',
  'hetzner',
  'linode',
  'oracle',
  'railway',
  'raspberry_pi',
  'render',
  'scaleway',
  'unknown',
])

/** @typedef {typeof HOSTS[number]} Host */

/**
 * @typedef {object} System
 * @prop {string} os
 * @prop {string | null} osVersion
 * @prop {string | null} libc
 * @prop {Host} host
 * @prop {boolean} kubernetes
 */

/**
 * @typedef {object} SystemSources
 * @prop {NodeJS.Platform} platform
 * @prop {Record<string, string | undefined>} env
 * @prop {(path: string) => string | null} [readFile]
 * @prop {() => string | undefined} [glibcVersion]
 */

const LINUX_DISTRIBUTIONS = new Set([
  'almalinux',
  'alpine',
  'amzn',
  'arch',
  'centos',
  'debian',
  'fedora',
  'rhel',
  'rocky',
  'ubuntu',
])
const OS_VERSION_REGEX = /^[0-9A-Za-z._-]{1,32}$/u

/** @type {Array<[string, Host]>} Each variable is one the platform documents as always set */
const HOST_ENV_VARS = [
  ['FLY_APP_NAME', 'fly'],
  ['RAILWAY_PROJECT_ID', 'railway'],
  ['RENDER', 'render'],
  ['DYNO', 'heroku'],
  ['K_SERVICE', 'cloud_run'],
  ['WEBSITE_SITE_NAME', 'azure_app_service'],
  ['ECS_CONTAINER_METADATA_URI_V4', 'aws_ecs'],
]

const AZURE_CHASSIS_ASSET_TAG = '7783-7084-3265-9085-8269-3286-77'

/**
 * Works out what the server runs on from local files and environment
 * variables only. Raw values are compared here and never returned.
 *
 * @param {SystemSources} sources
 * @returns {System}
 */
export function detectSystem({
  platform,
  env,
  readFile = readFileOrNull,
  glibcVersion = reportedGlibcVersion,
}) {
  const kubernetes = Boolean(env.KUBERNETES_SERVICE_HOST)
  if (platform !== 'linux') {
    return {
      os:
        { darwin: 'macos', win32: 'windows' }[
          /** @type {string} */ (platform)
        ] ?? 'other',
      osVersion: null,
      libc: null,
      host: hostFromEnv(env) ?? 'unknown',
      kubernetes,
    }
  }
  const { os, osVersion } = linuxDistribution(readFile)
  return {
    os,
    osVersion,
    libc: libcName(glibcVersion()),
    host: hostFromEnv(env) ?? hostFromFiles(readFile) ?? 'unknown',
    kubernetes,
  }
}

/** @param {(path: string) => string | null} readFile */
function linuxDistribution(readFile) {
  const text = readFile('/etc/os-release') ?? readFile('/usr/lib/os-release')
  const fields = text ? parseOsRelease(text) : {}
  const id = fields.ID ?? ''
  let os = 'linux'
  if (LINUX_DISTRIBUTIONS.has(id)) os = id
  else if (/^opensuse(?:-|$)/u.test(id)) os = 'opensuse'
  const version = fields.VERSION_ID ?? ''
  return {
    os,
    // A version without a known distribution says nothing useful
    osVersion:
      os !== 'linux' && OS_VERSION_REGEX.test(version) ? version : null,
  }
}

/**
 * @param {string} text
 * @returns {Record<string, string>}
 */
function parseOsRelease(text) {
  /** @type {Record<string, string>} */
  const fields = {}
  for (const line of text.split('\n')) {
    const match = /^([A-Z0-9_]+)=(.*)$/u.exec(line.trim())
    if (!match?.[1]) continue
    fields[match[1]] = (match[2] ?? '')
      .replace(/^(["'])(.*)\1$/u, '$2')
      .replace(/\\(.)/gu, '$1')
  }
  return fields
}

/** @param {string | undefined} version */
function libcName(version) {
  if (typeof version !== 'string') return 'musl'
  const match = /^(\d+)\.(\d+)/u.exec(version)
  return match ? `glibc ${match[1]}.${match[2]}` : null
}

/**
 * @param {Record<string, string | undefined>} env
 * @returns {Host | undefined}
 */
function hostFromEnv(env) {
  return HOST_ENV_VARS.find(([name]) => env[name])?.[1]
}

/**
 * @param {(path: string) => string | null} readFile
 * @returns {Host | null}
 */
function hostFromFiles(readFile) {
  /** @param {string} name */
  const dmi = (name) => readFile(`/sys/class/dmi/id/${name}`)?.trim() ?? ''
  const vendor = dmi('sys_vendor')
  const assetTag = dmi('chassis_asset_tag')
  if (
    vendor.startsWith('Amazon EC2') ||
    readFile('/sys/hypervisor/uuid')?.startsWith('ec2')
  ) {
    return 'aws'
  }
  if (dmi('product_name').startsWith('Google Compute Engine')) return 'gcp'
  if (assetTag === AZURE_CHASSIS_ASSET_TAG) return 'azure'
  if (vendor === 'Hetzner') return 'hetzner'
  if (vendor === 'DigitalOcean') return 'digitalocean'
  if (vendor === 'Linode' || vendor === 'Akamai') return 'linode'
  if (assetTag === 'OracleCloud.com') return 'oracle'
  if (vendor === 'Scaleway') return 'scaleway'
  if (readFile('/proc/device-tree/model')?.startsWith('Raspberry Pi')) {
    return 'raspberry_pi'
  }
  return null
}

/**
 * @param {string} path
 * @returns {string | null}
 */
function readFileOrNull(path) {
  try {
    return fs.readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

function reportedGlibcVersion() {
  // getReport() builds the report in memory; it writes no file and prints nothing
  const report = /** @type {{ header?: { glibcVersionRuntime?: string } }} */ (
    process.report.getReport()
  )
  return report.header?.glibcVersionRuntime
}
