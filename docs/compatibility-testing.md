# Compatibility testing between CoMapeo apps and the server

CoMapeo apps embed `@comapeo/core` and sync with a CoMapeo Cloud server (`@comapeo/cloud`). The two are released separately, and neither side controls when the other is upgraded: people keep old apps for years, and self-hosted servers are upgraded when someone gets round to it. This page says how we check that the two keep working together, and why it is set up this way. It covers this repository and `@comapeo/core`; core's testing docs link here.

## What we promise

1. A release of core does not break sync with a server version that is already deployed.
2. A release of the server does not break sync for an app version that is still supported.

"Sync" means that an app can add the server to a project, and that two devices that cannot reach each other get each other's observations and photos through it.

## The rule

Each repository tests its own changes against what the other side has already released, using versions written down in the repository, and must pass before it releases. So a released server and a released core have been tested together by whichever of the two was released later, before that release. Nothing needs to test every pair at once.

Three things keep that true:

- The versions tested against are in files in the repository, so a test run can be repeated, and a release on the other side cannot turn an unrelated pull request red. The client test is the exception, in part: a client's core and `@hyperswarm/secret-stream` are fixed, but its other dependencies are installed fresh, so a new release of one of them can break a client with no change here (see [Not covered](#not-covered)).
- Where the other side's releases can be read automatically, those files are updated by automated pull requests, not from memory. The list of app clients is the exception: it is checked by hand when the server is released.
- A release pull request fails if an automated list is out of date. That is the one place that looks up what exists right now, because a release is when it matters.

There is one gap in the rule. An app can ship a core that was not the newest when it was published: mobile v14.0 shipped core 7.5.2 when 7.7.0 was already out. A server released in between was tested against the newest core, not that one. The nightly watch covers this by running every client against the released servers too.

## How the server is run

| Mode       | What it is                                                          | Good for                                                     | Weakness                                                             |
| ---------- | ------------------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------- |
| In-process | The server's npm package inside the test process                    | Tests that need to reach inside the server; fast feedback    | Not the image people deploy                                          |
| Docker     | The image, run on the continuous integration (CI) runner, over http | The real image, any version, no secrets, about a minute each | No encryption in transit, no proxy, no real network                  |
| Fly        | The image deployed to Fly.io, over https and websockets             | Timing, proxies, dropped and half-open connections           | Slower (about 4 minutes), and sometimes fails for reasons of its own |

Docker is the gate: the long lists of versions run there, on every pull request, and a failure is almost always real. Fly is the sample: one pair of versions, the newest on each side, run often. A timing bug that shows up one run in twenty is found by repeating the run rather than by testing more versions, so Fly runs on every merge to `main` and every night as well as before a release. When a Fly run fails, read the log before re-running it. A failure to create or deploy the Fly app is Fly's; a failed test is real until shown otherwise, even if the re-run passes.

## What runs

### In this repository (promise 2)

| Check                        | Server                            | Client                                                                  | Mode   | When                                    | Blocks                                                |
| ---------------------------- | --------------------------------- | ----------------------------------------------------------------------- | ------ | --------------------------------------- | ----------------------------------------------------- |
| Client compatibility         | Candidate image, amd64 and arm64  | Every client in `test-compat/clients.json`: the core in a supported app | Docker | Every pull request, pushes to `main`    | Merge                                                 |
| Latest core                  | Candidate image                   | The newest `@comapeo/core` on npm, as one more client                   | Docker | Release pull requests                   | Release                                               |
| `e2e (docker)`               | Image built from the pull request | Core's own server tests, at the core version in `package-lock.json`     | Docker | Every pull request, pushes to `main`    | Merge                                                 |
| `e2e (fly)`                  | Candidate image, by digest        | The same                                                                | Fly    | Release pull requests, pushes to `main` | Release                                               |
| Server is on the latest core |                                   |                                                                         |        | Every pull request                      | Release, within a core major version; warns otherwise |

The client compatibility test is small on purpose: two devices on the same old core add the server, disconnect from each other, and exchange an observation and a photo. It has to run on every core since 5.2.1, so it uses only what all of them can do. Core's own server tests are much fuller, but only exist for the current core.

### In `@comapeo/core` (promise 1)

| Check                             | Server                                        | Client           | Mode       | When                                 | Blocks                   |
| --------------------------------- | --------------------------------------------- | ---------------- | ---------- | ------------------------------------ | ------------------------ |
| Unit and end-to-end tests         | The `@comapeo/cloud` development dependency   | The pull request | In-process | Every pull request                   | Merge                    |
| Released server images            | Each version in `test-e2e/server-images.json` | The pull request | Docker     | Every pull request, pushes to `main` | Merge                    |
| Server on Fly                     | The newest version in that file               | The pull request | Fly        | Every pull request, pushes to `main` | Merge                    |
| `Server image list is up to date` |                                               |                  |            | Every pull request                   | Release; warns otherwise |

Fly runs on every core pull request because core is where the sync code lives. Here it runs only on release pull requests and `main`, because most changes here do not touch sync, and pull requests from Dependabot and forks cannot use the Fly token.

### The nightly watch

`compat-watch.yml` in this repository runs every night with an image built from `main`:

- core's server tests from core `main`, in docker and on Fly;
- every client, and the newest core on npm, against `main` and against each server in core's `test-e2e/server-images.json`, which covers the gap in the rule.

It is not a required check, and not a step in releasing either: release pull requests test everything a release can affect. When it fails it opens an issue labelled `compat-watch`, assigned to the people named in the workflow, or comments on the one already open, and closes it when a later run passes. See [Upcoming compatibility](#upcoming-compatibility) for what a failure means.

## The lists, and who keeps them current

| List                                 | What is in it                                                                   | Kept current by                                                                                  | Backstop                                                                       |
| ------------------------------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `test-compat/clients.json` (here)    | A client for each core version shipped in a supported mobile or Desktop release | Whoever releases the server, from the checklist in [releasing.md](./releasing.md)                | None: a missing client is noticed at the next server release                   |
| Core in `package-lock.json` (here)   | The core the server is built on, and the version core's tests are taken from    | A pull request opened by `bump-core.yml` when core publishes, or by Dependabot if that is missed | Release pull requests fail while a newer core in the same major version is out |
| `test-e2e/server-images.json` (core) | Server versions that may be deployed                                            | A weekly workflow regenerates it from the server's releases and opens a pull request             | Core's release pull requests fail while it is out of date                      |

The table of supported client versions in [versioning.md](./versioning.md#supported-client-versions) is checked against `test-compat/clients.json` by `npm test`, so the versions we promise and the versions we test cannot drift apart.

## Which versions are in the lists

**Clients.** Every core version that shipped in a CoMapeo Mobile release since v8.3 or a Desktop release since v3.0, as [versioning.md](./versioning.md#supported-client-versions) promises. Each entry also pins `@hyperswarm/secret-stream`, which sets up the encrypted connection, to the version the app shipped, so a release that shipped a core already in the list with a different `secret-stream` gets its own entry: mobile v13.1 and Desktop v3.0 are separate entries for core 7.4.0. A client is removed only when support for it is dropped, which the policy allows only in a major server release after a deprecation. We have no figures for which app versions are in use, so the list follows the policy rather than a guess.

**Servers.** From the oldest supported version, 0.4.0, the newest patch release of each minor version. Prereleases are left out: they exist to try the release workflow, not to run servers people use. A pending release is better covered by the nightly run of both `main` branches, which also has the commits made since the last prerelease.

**Leaving gaps.** Not needed yet: eight clients take about a minute per architecture, and each server is a separate job running in parallel. When the client step passes five minutes, thin it in this order:

1. Pull requests run only the edges: the oldest client, the newest, and the last of each core major version. Release pull requests and the nightly watch still run every client.
2. If that is still too slow, a client can be dropped when a client kept on each side of it has the same versions of the packages that carry the sync protocol (`hypercore`, `corestore`, `@hyperswarm/secret-stream`, `protomux`, `@comapeo/schema`, `ws`).

The oldest and newest of each list are never dropped.

## Upcoming compatibility

"Upcoming" means a pair in which at least one side is not released yet. There are three such pairs:

| Pair                              | Covered by                            |
| --------------------------------- | ------------------------------------- |
| Core `main` with released servers | Core's pull request checks            |
| Server `main` with released cores | This repository's pull request checks |
| Core `main` with server `main`    | Only the nightly watch                |

The third pair is deliberately not a gate. Neither half is out in the world, and gating on it would let unfinished work in one repository block releases of the other. A failure there is a forecast: whichever side releases next will fail its own checks against the other. The watch gives that news early, while the fix can still go on either side. Whoever picks up the issue first works out which side changed.

A core release that no app has shipped yet counts as released from the day it is published: `bump-core.yml` moves the server onto it, and release pull requests here test the newest core on npm whatever the server is built on.

## Not covered

- **Real devices.** Clients run on Node on a CI runner, not in the app, with one substitution (`better-sqlite3` 13 for 11) and without the patches the apps apply to their dependencies.
- **Exact dependency versions.** A client is a version of core and `@hyperswarm/secret-stream`, plus any other overrides its app set. Its other dependencies are the newest that core's version ranges allow today, not what the app locked. Today that changes `protomux` and `ws` by minor or patch versions; `hypercore`, `corestore` and `@comapeo/schema` match what shipped.
- **Old clients on Fly.** Only the current core is tested on Fly.
- **Mixed pairs.** Both devices in a test run the same core. An old and a new app syncing through one server is not tested.
- **Upgrading a server in place.** No test starts an old server, fills its data directory, and then starts the new one on the same data.
- **Servers older than 0.4.0.** Versions 0.2.0 to 0.3.0 were published and are neither supported nor tested.
