const RAW = 'https://raw.githubusercontent.com/digidem'

/**
 * Up to v13 the backend is a folder in the app. From v14 it is built from
 * @comapeo/core-react-native, at the version the app pins.
 *
 * @param {string} mobileTag
 */
export async function findBackend(mobileTag) {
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
 * @param {string} url
 * @returns {Promise<any>}
 */
export async function fetchJson(url) {
  /** @type {Record<string, string>} */
  const headers = {}
  if (process.env.GITHUB_TOKEN && new URL(url).hostname === 'api.github.com') {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
  }
  const res = await fetch(url, { headers })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`${res.status} fetching ${url}`)
  return res.json()
}
