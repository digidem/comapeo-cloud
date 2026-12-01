#!/usr/bin/env node
// Adds a client for a CoMapeo Mobile release to ./clients, with the versions
// of @comapeo/core and its dependencies that shipped in that release. The
// manifest and lockfile are kept in one JSON file, not as package.json and
// package-lock.json, so that dependency scanners don't report versions that
// are old on purpose.
//
// Usage: node test-compat/add-client.js <mobile release tag, e.g. v14.1>
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const RAW = 'https://raw.githubusercontent.com/digidem'
// Older releases shipped better-sqlite3 11, which has no prebuilt binary for
// the Node version the tests run on. Later releases ship this version.
const BETTER_SQLITE3 = '13.0.3'

const tag = process.argv[2]
if (!tag) {
  console.error('Usage: node test-compat/add-client.js <mobile release tag>')
  process.exit(1)
}

const source = await findBackend(tag)
const sourcePackages = source.lock.packages
const coreVersion = sourcePackages['node_modules/@comapeo/core']?.version
if (!coreVersion) throw new Error(`No @comapeo/core in ${source.url}`)

/** @type {Record<string, unknown>} */
const overrides = { ...source.manifest.overrides }
const shippedSqlite = sourcePackages['node_modules/better-sqlite3']?.version
if (shippedSqlite && Number(shippedSqlite.split('.')[0]) < 13) {
  overrides['better-sqlite3'] = BETTER_SQLITE3
}

const manifest = {
  name: `compat-client-mobile-${tag}`,
  private: true,
  dependencies: { '@comapeo/core': coreVersion },
  ...(Object.keys(overrides).length > 0 && { overrides }),
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comapeo-compat-'))
writeJson(path.join(dir, 'package.json'), manifest)
// npm keeps the versions in an existing lockfile where it still can
writeJson(path.join(dir, 'package-lock.json'), source.lock)
execFileSync(
  'npm',
  ['install', '--package-lock-only', '--omit=dev', '--ignore-scripts'],
  { cwd: dir, stdio: 'inherit' },
)
const lock = JSON.parse(
  fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8'),
)
fs.rmSync(dir, { recursive: true })

const changed = findChangedVersions(
  sourcePackages,
  lock.packages,
  new Set(Object.keys(overrides)),
)
if (changed.length > 0) {
  console.error(
    `These versions differ from what shipped in ${tag}:\n  ${changed.join('\n  ')}`,
  )
  process.exit(1)
}

const file = path.join(import.meta.dirname, 'clients', `mobile-${tag}.json`)
writeJson(file, { source: source.url, manifest, lock })
console.log(`Added ${path.relative(process.cwd(), file)}: core ${coreVersion}`)

/**
 * Up to v13 the backend is a folder in the app. From v14 it is built from
 * @comapeo/core-react-native, at the version the app pins.
 *
 * @param {string} mobileTag
 */
async function findBackend(mobileTag) {
  const inApp = `${RAW}/comapeo-mobile/${mobileTag}/src/backend`
  const manifest = await fetchJson(`${inApp}/package.json`)
  if (manifest) {
    const lock = await fetchJson(`${inApp}/package-lock.json`)
    if (!lock) throw new Error(`No lockfile at ${inApp}`)
    return { url: inApp, manifest, lock }
  }
  const appLock = await fetchJson(
    `${RAW}/comapeo-mobile/${mobileTag}/package-lock.json`,
  )
  const reactNativeVersion =
    appLock?.packages['node_modules/@comapeo/core-react-native']?.version
  if (!reactNativeVersion) {
    throw new Error(`Could not find the backend of comapeo-mobile ${mobileTag}`)
  }
  const url = `${RAW}/comapeo-core-react-native/v${reactNativeVersion}/backend`
  const [backendManifest, lock] = await Promise.all([
    fetchJson(`${url}/package.json`),
    fetchJson(`${url}/package-lock.json`),
  ])
  if (!backendManifest || !lock) throw new Error(`No backend at ${url}`)
  return { url, manifest: backendManifest, lock }
}

/**
 * @param {Record<string, { version?: string }>} shipped
 * @param {Record<string, { version?: string }>} installed
 * @param {Set<string>} overridden
 */
function findChangedVersions(shipped, installed, overridden) {
  /** @type {Map<string, Set<string | undefined>>} */
  const shippedVersions = new Map()
  for (const [location, { version }] of Object.entries(shipped)) {
    const name = packageName(location)
    if (!shippedVersions.has(name)) shippedVersions.set(name, new Set())
    shippedVersions.get(name)?.add(version)
  }
  const changed = []
  for (const [location, { version }] of Object.entries(installed)) {
    const name = packageName(location)
    if (!name || overridden.has(name)) continue
    // A package that was not shipped at all is a dependency of an override
    const versions = shippedVersions.get(name)
    if (versions && !versions.has(version)) {
      changed.push(
        `${location}: ${version} (shipped: ${[...versions].join(', ')})`,
      )
    }
  }
  return changed
}

/** @param {string} location */
function packageName(location) {
  return location.split('node_modules/').pop() ?? ''
}

/**
 * @param {string} url
 * @returns {Promise<any>}
 */
async function fetchJson(url) {
  const res = await fetch(url)
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`${res.status} fetching ${url}`)
  return res.json()
}

/**
 * @param {string} file
 * @param {unknown} value
 */
function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n')
}
