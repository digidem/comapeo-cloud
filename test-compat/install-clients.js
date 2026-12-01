#!/usr/bin/env node
// Installs each client in ./clients into ./installed. With --latest, also
// installs the latest release of @comapeo/core, as ./installed/npm-latest.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const clientsDir = path.join(import.meta.dirname, 'clients')
const installedDir = path.join(import.meta.dirname, 'installed')

fs.rmSync(installedDir, { recursive: true, force: true })

for (const file of fs.readdirSync(clientsDir)) {
  if (!file.endsWith('.json')) continue
  const { manifest, lock } = JSON.parse(
    fs.readFileSync(path.join(clientsDir, file), 'utf8'),
  )
  const dir = path.join(installedDir, path.basename(file, '.json'))
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest))
  fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify(lock))
  npm(dir, 'ci')
}

if (process.argv.includes('--latest')) {
  // No lockfile: this client is what a fresh install of the release gets
  const latestDir = path.join(installedDir, 'npm-latest')
  fs.mkdirSync(latestDir, { recursive: true })
  fs.writeFileSync(
    path.join(latestDir, 'package.json'),
    JSON.stringify({
      private: true,
      dependencies: { '@comapeo/core': 'latest' },
    }),
  )
  npm(latestDir, 'install', '--no-package-lock')
}

/**
 * @param {string} cwd
 * @param {string[]} args
 */
function npm(cwd, ...args) {
  console.log(`Installing ${path.basename(cwd)}`)
  // The native addons that the test loads ship prebuilt
  execFileSync(
    'npm',
    [...args, '--ignore-scripts', '--no-audit', '--no-fund'],
    { cwd, stdio: 'inherit' },
  )
}
