# Contributing

Thank you for helping. For anything larger than a small fix, please open an issue first so that we can agree the approach before you spend time on it.

[docs/development.md](./docs/development.md) explains how to set up, run and test the server, and how continuous integration (CI) fits together. In short:

- Run `npm test` before opening a pull request. If you change the `Dockerfile` or production dependencies, also run the image smoke test described there.
- Pull request titles follow [Conventional Commits](https://www.conventionalcommits.org/), for example `fix(sync): …`. Pull requests are squash-merged, and the release notes are built from their titles.
- Fill in "Notes for deployers" in the pull request template: what someone running a server will notice or need to do. [docs/versioning.md](./docs/versioning.md) says what counts as a breaking change.

To report a security problem, see [SECURITY.md](./SECURITY.md) instead.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public License version 3](./LICENSE) or any later version.
