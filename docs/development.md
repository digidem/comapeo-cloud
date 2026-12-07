# Development

This is for people working on `@comapeo/cloud`. To run a server, start with the [README](../README.md). Releases are covered in [releasing.md](./releasing.md).

## Setup

You need the Node version in `.nvmrc` and, for the image tests, Docker.

```sh
npm ci
SERVER_BEARER_TOKEN=dev-token-of-at-least-32-characters npm start
```

The server listens on port 8080 and stores its data in `./data`. The environment variables are listed in the [README](../README.md#configuration) and can also be put in a `.env` file. `npm ci` installs a pre-commit hook that runs ESLint and Prettier on staged files.

## How the code is laid out

The source is plain JavaScript with types in JSDoc comments, checked by TypeScript.

- `src/app.js` is what the npm package exports: a Fastify 5 plugin, and `createServer()`, which returns a Fastify instance with the plugin registered. `@comapeo/core`'s tests start the server with `createServer()`.
- `src/server.js` is what the Docker image runs. It reads the environment, creates the storage directories and root key, and calls `createServer()`.
- `src/routes.js` has the routes.
- `src/comapeo-plugin.js` gives core its own Fastify 4 instance on a random port on 127.0.0.1, because core's blob, icon and map plugins need Fastify 4. The attachment and icon routes proxy to it.
- `src/datatypes` is generated from core's schemas by `gen-typebox.js`, and committed. `npm run build`, `npm pack` and `npm publish` regenerate it unformatted, so run `npm run format` afterwards; if neither the schemas nor the generator have changed, that leaves no diff.

## Tests

```sh
npm test
```

This runs Prettier, ESLint, the TypeScript check and the tests in `test/`. The tests use Node's built-in test runner against an in-memory server, so they need no setup. To run one file, use `node --test test/sync-endpoint.js`.

The tests below go further. The last two check that the server keeps working with the apps; [compatibility-testing.md](./compatibility-testing.md) explains which versions are tested against which, and why.

### Image smoke test

```sh
docker build --tag comapeo-cloud:ci .
.github/scripts/smoke-test-image.sh comapeo-cloud:ci
```

The script starts the container with a named volume as its data directory and checks `/healthcheck`, that `/info` reports the version in `package.json`, that the device ID survives a restart (which shows the data directory is writable), and that the server shuts down gracefully. It needs `curl` and `jq`, and uses port 18080 unless `SMOKE_TEST_PORT` is set.

### `@comapeo/core`'s end-to-end tests

Core's `test-e2e/server.js` is the main check that apps can sync with this server, and continuous integration (CI) runs it on every pull request. To run it against your working copy, pack this repository and install the result over core's copy of `@comapeo/cloud`. Core has its own `.nvmrc`.

```sh
# in comapeo-cloud
npm pack --pack-destination /tmp
npm run format   # packing rebuilds src/datatypes unformatted

# in a checkout of comapeo-core
npm ci
npm install --no-save /tmp/comapeo-cloud-*.tgz
```

Then, in core, run the tests in one of three ways:

```sh
# The server in-process, from the installed package
node --test --test-force-exit test-e2e/server.js

# The server in Docker, from an image built here
LOCAL_SERVER_IMAGE=comapeo-cloud:ci node --test --test-force-exit test-e2e/server.js

# The server deployed to Fly, from an image in a registry
REMOTE_TEST_SERVER=true REMOTE_SERVER_IMAGE=<image> node --test --test-force-exit test-e2e/server.js
```

The Fly run needs `flyctl` logged in with access to the `digidem` Fly organisation. It creates a Fly app for each test and destroys it afterwards, and needs an image Fly can pull; the summary of a CI run gives the digest of the candidate it built, as `ghcr.io/digidem/comapeo-cloud-ci@sha256:<digest>`. It is simpler to let CI do it for a branch, with `gh workflow run ci.yml --ref <branch>`.

### Client compatibility test

```sh
SERVER_IMAGE=comapeo-cloud:ci npm run compat
```

This checks that old versions of the apps can still sync through the server, using an image built as for the smoke test. It starts the image and, for each entry in `test-compat/clients.json`, installs that version of `@comapeo/core` in a temporary folder and runs `test-compat/client.js` with it. Two devices create a project and add the server, disconnect from each other, and must then get an observation and a photo from the other device through the server. Add `-- --latest` to also test the newest core on npm. A client is close to what an app runs, not the same; [compatibility-testing.md](./compatibility-testing.md#not-covered) lists the differences.

To add a client when an app release ships a new version of core or of `@hyperswarm/secret-stream`:

1. Find the versions the app shipped, in its lockfile at the release tag:
   - Mobile up to v13: `src/backend/package-lock.json` in `comapeo-mobile`.
   - Mobile from v14: `backend/package-lock.json` in `comapeo-core-react-native`, at the version of `@comapeo/core-react-native` in the app's own lockfile.
   - Desktop: `package-lock.json` in `comapeo-desktop`.
2. Add an entry to `test-compat/clients.json` with that core version. In its `overrides`, pin `@hyperswarm/secret-stream` to the app's version, and copy any override the app's `package.json` sets on a package that carries the sync protocol (`protomux`, `ws`, `hypercore`, `corestore`, `@comapeo/schema`). If two apps shipped the same core with different pins, each gets an entry, as mobile v13.1 and Desktop v3.0 do for core 7.4.0.
3. If the client fails to install or start because the newest version of some other dependency breaks that core, pin it too. The entry for core 5.2.1 pins `drizzle-orm` for that reason.
4. Add a row to the table in [versioning.md](./versioning.md#supported-client-versions). `npm test` fails while the two lists differ.

## How CI fits together

`.github/workflows/ci.yml` runs on every pull request, on pushes to `main` and on manual runs.

| Job                                | What it does                                                                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test`                             | `npm test`. Also checks that `src/datatypes` matches core's schemas and, on release pull requests, that the server is built on the latest core.   |
| `docker (amd64)`, `docker (arm64)` | Builds the image on a native runner, runs the smoke test and the client compatibility test, then pushes it to `ghcr.io/digidem/comapeo-cloud-ci`. |
| `image`                            | Joins the two into one multi-architecture candidate image and attests its digest, which records that this workflow built it.                      |
| `e2e (docker)`                     | Builds the image and runs core's `test-e2e/server.js` against it in Docker.                                                                       |
| `e2e (fly)`                        | Runs core's `test-e2e/server.js` against the candidate image deployed on Fly.                                                                     |

The candidate image is tagged `pr-<number>-<head sha>` for pull requests, and `<event>-<sha>` otherwise. The release workflow publishes that same image by digest, so what is released is what was tested.

Pull requests from forks and from Dependabot get a read-only token and no secrets, so they build and test but push nothing: `image` and `e2e (fly)` are skipped. `e2e (fly)` deploys several Fly apps per run, so of pull requests only release ones run it.

Both e2e jobs take core's tests from the version of `@comapeo/core` in `package-lock.json`, so a new core release is first tested on the pull request that upgrades to it. A change here that needs a matching change to core's tests has to wait for a core release. The jobs fail on a core older than 8.0.1, the first whose tests can run against an image.

Every job name is a required check in the branch ruleset for `main` (a skipped job counts as passing), so renaming a job blocks every pull request until the ruleset is changed to match. The ruleset also allows squash merges only and requires branches to be up to date with `main`. CI builds the head of the pull request, not the merge with `main`, and relies on that last rule for the two to have the same files.

Three other workflows run on a schedule:

- `compat-watch.yml` tests each night what no pull request does, and opens an issue when it fails; see [compatibility-testing.md](./compatibility-testing.md#the-nightly-watch). GitHub stops running scheduled workflows in a repository with no commits for 60 days; re-enable it on the Actions tab if that happens.
- `fly-cleanup.yml` destroys Fly apps left behind by runs that were killed before their own cleanup step.
- `image-scan.yml` scans the latest released image each week; see [releasing.md](./releasing.md#security-patch-releases).

## Dependency updates

Dependabot opens pull requests weekly, as configured in `.github/dependabot.yml`. Its pull requests don't run `e2e (fly)`, so for anything that touches production dependencies or the base image, run it by hand before merging:

```sh
gh workflow run ci.yml --ref <dependabot branch>
```

`@comapeo/core` is handled separately, because a core update can change sync behaviour and the schemas that `src/datatypes` is generated from. When core publishes a release, `bump-core.yml` opens a pull request that upgrades core and regenerates `src/datatypes`. Dependabot is the fallback if that is missed. On its branch you have to run `npm run build:schemas` and `npm run format` yourself and commit any diff; the `test` job fails until you do.

Dependabot won't update the `overrides` in `package.json`; check whether they are still needed at each core upgrade. Major updates of Node are ignored, since moving to a new Node version is done by hand, in `.nvmrc`, the `Dockerfile` and `@types/node` together.
