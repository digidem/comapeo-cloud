# Versioning

This is for people who run a CoMapeo Cloud server. It says what a version number tells you before you upgrade, and what we promise not to change without warning. It applies from 1.0.0; the 0.x releases made no such promises.

Versions have three parts, `major.minor.patch`, for example `1.2.3`.

| Release | What it means for you                                                                                                                                                   |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Patch   | Bug fixes and security updates. Nothing to do but upgrade.                                                                                                              |
| Minor   | New features, and notices that something will be removed later. Your deployment keeps working as it is. Read the release notes to see what is new.                      |
| Major   | Something listed under [What counts as a breaking change](#what-counts-as-a-breaking-change) has changed. Read the release notes before upgrading; they say what to do. |

Every release has notes on the [releases page](https://github.com/digidem/comapeo-cloud/releases). When a release needs you to do something, the notes say so at the top.

Versions with a suffix, such as `1.1.0-next.0`, are prereleases for testing. None of this applies to them, and they should not run a server that people depend on.

## What counts as a breaking change

A change to any of these, in a way that could stop a working deployment from working, only happens in a major release.

- **Environment variables.** Removing or renaming one of the variables in the [README](../README.md#configuration), changing what it means, or changing a default in a way that changes how an existing server behaves. A new variable is not a breaking change if leaving it unset keeps the old behaviour.
- **The data directory.** Its default location in the image (`/usr/src/app/data`), the `STORAGE_DIR` variable, and the server's ability to open data written by any earlier release since 1.0.0.
- **Going back.** Within a major version you can return to the release you upgraded from, with the same data directory. A release that changes stored data so that the previous release can no longer read it is a major release, and its notes say that the upgrade is one-way. Take a backup before any upgrade all the same: going back is a promise about how we make changes, and it is not tested automatically.
- **The HTTP API.** Removing or renaming a route, a request parameter or a response field; changing a field's type; changing how requests are authenticated; changing the status or the error `code` returned for a given situation. Adding routes, optional parameters and response fields is not a breaking change, so anything that reads the API should ignore fields it does not recognise. The wording of error messages can change at any time.
- **Which apps can sync.** Dropping a client version from the [supported list](#supported-client-versions).
- **The image.** The platforms it is built for (`linux/amd64` and `linux/arm64`), the user it runs as (user ID 1000), the port it listens on by default (8080), and its ability to start with no command given.
- **The npm package.** The Fastify plugin and the `createServer()` function that `@comapeo/cloud` exports, and their options. The package exists mainly for `@comapeo/core`'s tests; the version of Node.js and of Fastify it needs can change in a minor release, and the release notes will say so.

Everything else can change in any release. That includes the version of Node.js and of the operating system inside the image, the other files in the image, the format and content of log lines, the page served at `/`, and the layout of files inside the data directory.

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

"Supports" means that an app on that version can add the server to a project and sync through it. Continuous integration tests exactly that for each version in the list, and for the latest release of core, before a release is published.

The list changes in two ways.

- **A new app release adds a line.** Its core version is added to the test when the app ships, and this table is updated. If the server needs a change to work with a new app, that goes out in a minor or patch release, and its notes say which app versions need it.
- **An old version is removed only in a major release**, after a [deprecation](#deprecations). We expect to do this rarely, since people in the field often cannot update their apps.

In the other direction, new releases of `@comapeo/core`, and the apps built on it, are expected to sync with every server from 0.4.0 onwards. That is a promise made by core rather than by this server: core tests each release against the newest patch of each server minor version since 0.4.0. [compatibility-testing.md](./compatibility-testing.md) describes both sets of tests.

`GET /info` reports the server's version and its `@comapeo/core` version, so that a mismatch can be diagnosed without access to the server. The supported versions are also summarised in the [README](../README.md#compatibility-with-comapeo-apps); a change to them updates both, together with `test-compat/clients.json`.

## Deprecations

Before anything covered by [What counts as a breaking change](#what-counts-as-a-breaking-change) is removed, it is deprecated: a minor release announces it under a "Deprecated" heading in its notes, saying what will go, what to use in its place and the earliest date it will be removed. The deprecated thing keeps working for the rest of that major version. It is removed no sooner than the next major release, and no sooner than three months after the announcement; for a client version, no sooner than six months.

Where it is possible, the server will also log a warning when it sees a deprecated setting or request.

## Security fixes

Security fixes go out as patch releases of the newest version. Older versions are not patched, so staying on an old major version means going without fixes. If a fix cannot be made without a breaking change, it goes out as a major release with its own instructions.

A published image is never rebuilt. A fix in the base image or in a dependency therefore reaches you only as a new release, and only once you pull it. The latest image is scanned for known vulnerabilities each week, and a serious finding that can be fixed by updating the base image or a dependency leads to a patch release.

## Which image tag to use

| Tag      | What you get                                          | Use it when                                                                                                  |
| -------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `1.2.3`  | Exactly that release, always.                         | You upgrade by hand and want to choose when. Watch the releases page so that you do not miss security fixes. |
| `1.2`    | The newest patch release of 1.2.                      | You want fixes only, and no new features, each time you pull.                                                |
| `1`      | The newest release of version 1.                      | You pull or redeploy automatically. Nothing on this tag should need action from you.                         |
| `latest` | The newest release, including the next major version. | Trying the server out. Not for a server people depend on, because a major release will arrive unannounced.   |
| `next`   | The newest prerelease.                                | Testing a coming release.                                                                                    |

Our recommendation is a full version such as `1.2.3` if someone looks after the server regularly, and `1` if nobody does. A tag only changes what is running when the image is pulled again and the container recreated; nothing updates a running server by itself.
