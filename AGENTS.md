# AGENTS.md

`@comapeo/cloud` is the self-hosted server that CoMapeo apps sync with over websockets. It ships as a Docker image (`ghcr.io/digidem/comapeo-cloud`) and as an npm package that `@comapeo/core` uses in its end-to-end tests.

## Commands

Use the Node version in `.nvmrc`.

- `npm test` runs Prettier, ESLint, the TypeScript check and the tests. Run it before committing; `npm run format` fixes formatting.
- `node --test test/<file>.js` runs one test file.
- `SERVER_BEARER_TOKEN=dev-token npm start` runs the server on port 8080, storing data in `./data`.
- `docker build --tag comapeo-cloud:ci . && .github/scripts/smoke-test-image.sh comapeo-cloud:ci` builds and smoke-tests the image. Run it after changing the `Dockerfile`, `.dockerignore`, `src/server.js` or production dependencies.

## Rules

- `test/fixtures/response-fields-1.0.json` lists the response fields promised since 1.0.0. If `test/response-fields.js` fails, keep the old field in the response; only a major release may change the list.
- Keep the `name:` of every job in `.github/workflows/ci.yml` as it is. The names are required checks, and `e2e (fly)` is also looked up by `.github/scripts/tested-image.sh`.
- Some strings are shared between workflows and must change together: the candidate image tag `pr-<number>-<head sha>` (`ci.yml`, `release.yml`), the Fly app prefix `comapeo-cloud-ci-<run id>-` (`ci.yml`, `compat-watch.yml`, `fly-cleanup.yml`), and the `first-party-release` event (`release.yml`, `bump-core.yml` and core's workflows).
- `.dockerignore` is an allowlist. A new file the server needs at runtime outside `src/` must be added to both it and the `Dockerfile`.
- In the image, `/usr/src/app/data` is the only directory the server can write to, and the README documents it as the volume path.
- `/healthcheck` is defined in `src/server.js`, not in the exported plugin. The image's `HEALTHCHECK`, `fly.toml` and the test scripts depend on it, and the smoke test counts the `Gracefully closed fastify` log line.
- `test-compat/client.js` runs unchanged on every core version in `test-compat/clients.json`, so it may only use APIs that the oldest one has.
- The Node major version is set in `.nvmrc`, the `Dockerfile` and `@types/node` together.
- Environment variables are defined in the schema in `src/server.js`. When one changes, update the table in `README.md`.
- Commit and pull request titles follow Conventional Commits (`fix(docker): …`). Release notes are built from them and from the "Notes for deployers" section of each pull request, so fill that section in for a person running a server.
- `npm test` checks that `test-compat/clients.json` and the table of supported client versions in `docs/versioning.md` list the same core versions. When the oldest supported app version changes, also update the "Compatibility with CoMapeo apps" section of `README.md`.
- [docs/versioning.md](./docs/versioning.md) lists what self-hosters are promised won't change outside a major release. Check a change against it, and say in the pull request if it is breaking.
- Leave `version` in `package.json` and publishing to the release workflow.

## Further reading

- [docs/development.md](./docs/development.md): code layout, running each kind of test, and how continuous integration (CI) fits together. Read it before changing a workflow or a CI script.
- [docs/releasing.md](./docs/releasing.md): releases, failed publishes and security patches. Read it before touching `release.yml` or `tested-image.sh`.
- [docs/compatibility-testing.md](./docs/compatibility-testing.md): which app and core versions are tested against the server, and how those lists are kept current. Read it before changing `test-compat/`, the e2e jobs or `compat-watch.yml`.
