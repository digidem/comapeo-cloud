const RAW = 'https://raw.githubusercontent.com/digidem'

/** @typedef {'mobile' | 'desktop'} App */

/** @type {Record<App, string>} */
export const REPOS = {
  mobile: 'comapeo-mobile',
  desktop: 'comapeo-desktop',
}

/**
 * The oldest release of each app that the server supports, as listed in
 * docs/versioning.md. Change them together, and only in a major release.
 *
 * @type {Record<App, string>}
 */
export const OLDEST = { mobile: 'v8.3', desktop: 'v3.0' }

/**
 * Finds the manifest and lockfile that @comapeo/core shipped with in an app
 * release.
 *
 * @param {App} app
 * @param {string} tag
 */
export async function findBackend(app, tag) {
  return app === 'desktop' ? findDesktopBackend(tag) : findMobileBackend(tag)
}

/**
 * Desktop runs core in its main process, from the app's own lockfile.
 *
 * @param {string} tag
 */
async function findDesktopBackend(tag) {
  const url = `${RAW}/comapeo-desktop/${tag}`
  const [manifest, lock] = await Promise.all([
    fetchJson(`${url}/package.json`),
    fetchJson(`${url}/package-lock.json`),
  ])
  if (!manifest || !lock) throw new Error(`No lockfile at ${url}`)
  return { url, manifest, lock }
}

/**
 * Up to v13 the backend is a folder in the app. From v14 it is built from
 * @comapeo/core-react-native, at the version the app pins.
 *
 * @param {string} tag
 */
async function findMobileBackend(tag) {
  const inApp = `${RAW}/comapeo-mobile/${tag}/src/backend`
  const manifest = await fetchJson(`${inApp}/package.json`)
  if (manifest) {
    const lock = await fetchJson(`${inApp}/package-lock.json`)
    if (!lock) throw new Error(`No lockfile at ${inApp}`)
    return { url: inApp, manifest, lock }
  }
  const appLock = await fetchJson(
    `${RAW}/comapeo-mobile/${tag}/package-lock.json`,
  )
  const reactNativeVersion =
    appLock?.packages['node_modules/@comapeo/core-react-native']?.version
  if (!reactNativeVersion) {
    throw new Error(`Could not find the backend of comapeo-mobile ${tag}`)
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
 * @param {string} url
 * @returns {Promise<any>}
 */
async function fetchJson(url) {
  const res = await fetch(url)
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`${res.status} fetching ${url}`)
  return res.json()
}
