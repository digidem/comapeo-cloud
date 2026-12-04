# Compatibility testing between CoMapeo apps and the server

CoMapeo apps embed `@comapeo/core` and sync with a CoMapeo Cloud server. The two are released separately, and neither side controls when the other is upgraded: people may be on apps several versions behind, and self-hosted servers may never be upgraded. This document describes how the two are kept working together, in this repository and in core.

There are two promises:

1. A release of core does not break sync with a server version that is already deployed.
2. A release of the server does not break sync for an app version that is still [supported](./versioning.md#supported-client-versions).

"Sync" means that an app can add the server to a project, and that two devices that cannot reach each other get each other's observations and photos through it.

## How the promises are kept

Each repository tests its own changes against what the other side has already released, and must pass before it releases. So any released server and released core have been tested together by whichever was released later.

The versions to test against are lists checked in to each repository. A test run can then be repeated, and a release on the other side cannot make an unrelated pull request fail. [The lists](#the-lists) says how each is kept current.

## What runs

Tests run the server in one of three ways:

- **In-process**: the server's npm package inside the test process. Fast, and tests can reach inside the server, but it is not the image people deploy.
- **Docker**: the image, on the continuous integration (CI) runner, over HTTP. Any version, no secrets, about a minute each, but no proxy and no real network.
- **Fly**: the image deployed to [Fly.io](https://fly.io), over HTTPS. It finds problems with timing, proxies and dropped connections, but takes about four minutes and sometimes fails for reasons of its own.

Docker tests many versions. Fly tests one pair, the newest on each side, and runs often, because a timing bug that shows up one run in twenty is found by repeating the run. When a Fly run fails, read the log before re-running it: a failure to create or deploy the Fly app is Fly's, but a failed test is real until shown otherwise, even if the re-run passes.

Two kinds of test are used. The **client test** (`test-compat/` here) takes old core versions as the apps shipped them. It is small on purpose: two devices on the same core add the server, disconnect from each other, and exchange an observation and a photo. It has to run on every core since 5.2.1, so it uses only what all of them can do. **Core's server tests** (`test-e2e/server.js` in core) are much fuller, but only exist for the current core. [development.md](./development.md#tests) says how to run both.

| When                      | Client                                                                         | Server                                                       | Test                | Blocks          |
| ------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------ | ------------------- | --------------- |
| Pull request here         | Each supported client                                                          | The pull request's image, amd64 and arm64, in Docker         | Client test         | Merging         |
| Pull request here         | The core the server is built on                                                | The pull request's image, in Docker                          | Core's server tests | Merging         |
| Release pull request here | The newest core on npm, as one more client                                     | The release image, in Docker                                 | Client test         | The release     |
| Release pull request here | The core the server is built on, which must be the newest of its major version | The release image, on Fly                                    | Core's server tests | The release     |
| Pull request in core      | The pull request's core                                                        | The `@comapeo/cloud` development dependency, in-process      | Core's server tests | Merging in core |
| Pull request in core      | The pull request's core                                                        | Each server in core's list, in Docker, and the newest on Fly | Core's server tests | Merging in core |
| Each night                | Core `main`                                                                    | Server `main`, in Docker and on Fly                          | Core's server tests | Nothing         |
| Each night                | Each supported client, and the newest core on npm                              | Server `main` and each server in core's list, in Docker      | Client test         | Nothing         |

The checks on pull requests here also run on pushes to `main`, as do the Fly tests. Fly runs on every core pull request because core is where the sync code lives. Here it runs less often because most changes do not touch sync, and pull requests from Dependabot and forks cannot use the Fly token.

### The nightly watch

No pull request tests core `main` with server `main`. That pair is deliberately not a gate: neither half is released, and gating on it would let unfinished work in one repository block releases of the other. The released servers are also only tested against the core that was newest when they came out, and an app may ship an older one.

`compat-watch.yml` runs the last two rows of the table each night to cover both. It blocks nothing. When it fails it opens an issue labelled `compat-watch`, assigned to the people named in the workflow, and closes it when a later run passes. A failure is a forecast that whichever side releases next will fail its own checks, so whoever picks up the issue works out which side changed while the fix can still go on either. A manual run of the workflow does not open or close issues.

## The lists

| List                                 | What is in it                                                         | Kept current by                                                          | If it is out of date                            |
| ------------------------------------ | --------------------------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------- |
| `test-compat/clients.json` (here)    | Each core version shipped in a supported app release                  | Whoever releases the server, as [releasing.md](./releasing.md) says      | Nothing catches it                              |
| Core in `package-lock.json` (here)   | The core the server is built on, and that core's tests are taken from | `bump-core.yml`, which opens a pull request when core publishes          | Release pull requests fail, within a core major |
| `test-e2e/server-images.json` (core) | From 0.4.0, the newest patch of each server minor version             | A workflow in core, which opens a pull request when the server publishes | Core's release pull requests fail               |

Each side tells the other about a release with a `first-party-release` repository event. If one is missed, run the receiving workflow by hand.

`npm test` checks that the clients match the table in [versioning.md](./versioning.md#supported-client-versions), so the versions we promise and the versions we test cannot drift apart. We have no figures for which app versions are in use, so the list follows that policy. [development.md](./development.md#client-compatibility-test) says how to add a client.

Prereleases of the server are left out of core's list; the nightly watch covers a pending release better.

Eight clients take about a minute per architecture. If that passes five minutes, pull requests can run only the oldest client, the newest, and the last of each core major version, with release pull requests and the nightly watch still running them all.

## Not covered

- **Real devices.** Clients run on Node on a CI runner, not in the app, with `better-sqlite3` 13 in place of 11 and without the patches the apps apply to their dependencies.
- **Exact dependency versions.** Apart from core and the overrides in its entry, a client's dependencies are the newest that core's version ranges allow today, not what the app locked. Today that changes `protomux` and `ws` by minor or patch versions.
- **Old clients beyond the one scenario.** The HTTP API, larger syncs and Fly are only tested with the core the server is built on.
- **Mixed pairs.** Both devices in a test run the same core.
- **Core's server tests on arm64.** That image gets the smoke test and the client test only.
- **Upgrading a server in place.** Every test starts with an empty data directory.
- **Servers older than 0.4.0.** Versions 0.2.0 to 0.3.0 were published and are neither supported nor tested.
