# Versioning

This is what people who run a CoMapeo Cloud server can rely on from one release to the next. It applies from 1.0.0; the 0.x releases made no such promises.

- A **patch** release (1.2.3 to 1.2.4) fixes bugs or security problems. Nothing to do but upgrade.
- A **minor** release (1.2.4 to 1.3.0) adds things, and may announce a [deprecation](#deprecations). Your deployment keeps working as it is.
- A **major** release (1.3.0 to 2.0.0) may make a breaking change. Read its release notes before upgrading; they say what to do.

Every release has notes on the [releases page](https://github.com/digidem/comapeo-cloud/releases). When a release needs you to do something, the notes say so at the top.

Versions with a suffix, such as `1.1.0-next.0`, are prereleases for testing. None of this applies to them, and they should not run a server that people depend on.

## What counts as a breaking change

These only change in a major release:

- **Environment variables.** None of those in the [README](../README.md#configuration) is removed or renamed or changes meaning, and no default changes in a way that changes how an existing server behaves. A new variable is not a breaking change if leaving it unset keeps the old behaviour.
- **Data.** In the image, data is stored in `/usr/src/app/data` by default, and `STORAGE_DIR` moves it. A release can open the data of any earlier release since 1.0.0.
- **Going back.** Within a major version you can return to the release you upgraded from and keep the same data. A release that makes that impossible is a major release, and its notes say that the upgrade is one-way. Going back is not tested automatically, so take a backup before any upgrade.
- **The HTTP API.** Routes, request parameters, response fields and their types, how requests are authenticated, and the status and error `code` returned for a given situation. New routes, optional parameters and response fields are not breaking, so anything that reads the API should ignore fields it does not recognise. The wording of error messages can change at any time.
- **Which apps can sync.** No version is dropped from the [supported list](#supported-client-versions).
- **The image.** It is built for `linux/amd64` and `linux/arm64`, runs as user ID 1000, listens on port 8080 by default and starts with no command given.
- **Running from npm.** `npx @comapeo/cloud` (the `comapeo-cloud` command) starts the same server as the image, configured by the same environment variables.
- **The npm package.** The Fastify plugin and the `createServer()` function that `@comapeo/cloud` exports, and their options. The package exists mainly for `@comapeo/core`'s tests; the versions of Node.js and Fastify it needs can change in a minor release, and the release notes will say so.

The [telemetry report](./telemetry.md) can gain, lose or change fields in a minor release, and that page always lists them. The `TELEMETRY` variable is covered like the others, so `TELEMETRY=false` keeps turning it off.

Everything else can change in any release. That includes the versions of Node.js and the operating system in the image, the other files in the image, the format and content of log lines, the page served at `/`, and the layout of files inside the data directory.

## Supported client versions

CoMapeo apps are built on `@comapeo/core`, and what matters for syncing is the core version inside the app. A server release supports every core version that has shipped in a CoMapeo release since mobile v8.3 and desktop v3.0:

| `@comapeo/core` | Shipped in                 |
| --------------- | -------------------------- |
| 5.2.1           | mobile v8.3                |
| 5.4.1           | mobile v9.0                |
| 5.5.0           | mobile v10.0 to v10.5      |
| 7.1.0           | mobile v12.0 to v12.2      |
| 7.4.0           | mobile v13.x, desktop v3.0 |
| 7.5.2           | mobile v14.0               |
| 7.7.0           | mobile v14.1 and v14.2     |

"Supports" means that an app on that version can add the server to a project and sync through it. That is tested for each version in the list before a server release is published.

When a new app release ships a new core version, it is added to the list. A version is removed only in a major release, after a [deprecation](#deprecations). We expect to do that rarely, since people in the field often cannot update their apps.

In the other direction, new releases of core, and so of the apps, are expected to sync with every server from 0.4.0 onwards. That promise is made and tested by core, not by the server.

## Deprecations

Before anything covered by [What counts as a breaking change](#what-counts-as-a-breaking-change) is removed, a minor release announces it under a "Deprecated" heading in its notes, saying what will go, what to use in its place and the earliest date it will be removed. It keeps working for the rest of that major version. It is removed no sooner than the next major release, and no sooner than three months after the announcement; for a client version, six months.

Where it is possible, the server will also log a warning when it sees a deprecated setting or request.

## Security fixes

Security fixes go out as patch releases of the newest version. Older versions are not patched, so staying on an old major version means going without fixes. If a fix cannot be made without a breaking change, it goes out as a major release with its own instructions.

A published image is never rebuilt, so a fix in the base image or in a dependency reaches you only as a new release, and only once you pull it. The latest image is scanned for known vulnerabilities each week, and a serious finding that an update can fix leads to a patch release.

## Which image tag to use

Each release is tagged with its full version (`1.2.3`), its minor version (`1.2`), its major version (`1`) and `latest`. Prereleases get only their own version and `next`.

- If someone looks after the server regularly, use the full version and change it when you choose to upgrade. Watch the releases page so that you do not miss security fixes.
- If nobody does, use `1`, so that pulling the image again brings fixes and new features but never a breaking change. `1.2` brings fixes only.
- Use `latest` only to try the server out. It moves to a new major version without warning.

A tag only changes what is running when the image is pulled again and the container recreated; nothing updates a running server by itself.
