# Releasing

A release publishes the Docker image to `ghcr.io/digidem/comapeo-cloud` and the npm package `@comapeo/cloud` at the same version. It is driven by `.github/workflows/release.yml`, which uses [optic](https://github.com/nearform-actions/optic-release-automation-action), and nothing is published until one of the approvers has approved it. The image that is published is the one continuous integration (CI) tested for the release pull request, copied by digest, not a rebuild.

## Cutting a release

<<<<<<< HEAD

1. Check that CI on `main` is green, including `e2e (fly)`, and that there is no open [`compat-watch`](https://github.com/digidem/comapeo-cloud/issues?q=is%3Aissue+is%3Aopen+label%3Acompat-watch) issue. Such an issue does not block a release, but it means that core `main` or a released server no longer works with this server's `main`, so find out why first. Also check that `test-compat/clients.json` covers the latest CoMapeo Mobile and Desktop releases. If an app has shipped a version of `@comapeo/core` that is not there, add it first (see [development.md](./development.md#client-compatibility-test)).
2. Start the workflow from `main` and choose the size of the version bump. [versioning.md](./versioning.md) defines what makes a release major, minor or patch.
   \=======
3. Check that CI on `main` is green, including `e2e (fly)`, and that `test-compat/clients.json` covers the latest CoMapeo Mobile and Desktop releases. If an app has shipped a version of `@comapeo/core` that is not there, add it first (see [development.md](./development.md#client-compatibility-test)).
4. Start the workflow from `main` and choose the size of the version bump:

> > > > > > > origin/ci/compat-watch

```sh
gh workflow run release.yml --ref main -f semver=minor
```

`auto` lets optic choose the bump from the commit types, which know nothing of that policy, so choose it yourself for anything but a patch. Optic bumps the version in `package.json`, pushes a `release/v<version>` branch, creates a draft GitHub release with generated notes, and opens a pull request titled `[OPTIC-RELEASE-AUTOMATION] release/v<version>`.

3. Wait for CI on the release pull request. This is the one kind of pull request that runs `e2e (fly)`, so it takes longer than usual. `test` fails if a newer release of `@comapeo/core` in the same major version is out than the one in `package-lock.json`; merge the pull request that upgrades core, then update the branch. If `main` moves in the meantime, update the branch; CI runs again on the new head.
4. Write the notes for deployers at the top of the draft release (see [Release notes](#release-notes)). Leave the pull request's title and description alone: optic reads both when publishing, and the publish job only runs while the title keeps its prefix.
5. Squash-merge the pull request. The `publish` job starts and waits for approval.
6. An approver opens the run's page, chooses "Review deployments" and approves the `release` environment (see [Approval](#approval)). The job then publishes the image tags, then the npm package, then the GitHub release.

After a release that is not a prerelease, a weekly workflow in `@comapeo/core` adds it to core's list of servers to test against (see [compatibility-testing.md](./compatibility-testing.md#the-lists-and-who-keeps-them-current)). Core's release pull requests fail until it is there, so to release core sooner, run `gh workflow run server-images.yml -R digidem/comapeo-core`.

To abandon a release before merging, close the pull request. Optic deletes the draft release and the branch.

## Release notes

Optic fills the draft release with a list of pull request titles. That list is a record for developers; it does not tell someone running a server what to do. Before merging the release pull request, edit the draft release and put a section for deployers above the generated list:

- what they must do when upgrading, if anything;
- what they will notice;
- anything deprecated, as [versioning.md](./versioning.md#deprecations) describes.

The material comes from the "Notes for deployers" section of each pull request in the release. If none of them has anything, say "Nothing to do when upgrading" so that it is clear the question was asked. Delete lines from the generated list that are noise, such as the previous release's own pull request.

For a major release, or one with a lot to explain, draft the notes in `docs/release-notes/<version>.md` in an ordinary pull request first, so that they can be reviewed, then paste them into the draft release. [release-notes/1.0.0.md](./release-notes/1.0.0.md) is the first of these.

For a stable release that follows prereleases, the generated list may only reach back to the last prerelease. The deployer section should cover everything since the last stable release.

## Prereleases

Choose `prerelease`, `prepatch`, `preminor` or `premajor`. The version becomes `X.Y.Z-next.N`. The image is tagged with that version and `next`, the npm package is published under the `next` dist-tag, and the GitHub release is marked as a prerelease. `latest` is left alone on both registries, which makes a prerelease the safe way to try out a change to the release workflow itself.

## Approval

The approvers are the required reviewers of the `release` environment, listed under Settings → Environments → `release` in the repository.

This approval is the only control on who can publish. Pull requests need no approving review, so anyone with write access can start a release and merge its pull request, but only an approver can let the `publish` job run. An approver can approve a release they started themselves.

Before approving, check that:

- the run is for a pull request opened by `optic-release-automation[bot]` and merged into `main`, and you were expecting it;
- the version is the one intended, and for a prerelease it ends in `-next.N`;
- the release pull request changed only `package.json` and `package-lock.json`;
- CI passed on the pull request's last commit, including `e2e (fly)`;
- the draft release has notes for deployers, and the version bump matches [versioning.md](./versioning.md).

The job repeats the mechanical checks itself and stops if any fail: that the merge commit has the same files as the tested head, that the candidate image was attested by `ci.yml` for this pull request, and that the attesting run was on the head commit and passed with `e2e (fly)`. You can run the image check yourself with `gh` and Docker logged in:

```sh
.github/scripts/tested-image.sh ghcr.io/digidem/comapeo-cloud-ci:pr-<number>-<head sha> <number> <head sha>
```

Rejecting the run publishes nothing, but the version bump is already on `main` and the draft release remains. Either re-run the job once the concern is dealt with, or delete the draft release and cut the next version.

## If a release fails partway

The job publishes in a fixed order: image tags, then npm, then the GitHub release. The image goes first because a tag can be moved back and an npm version can never be reused. Re-running the `publish` job is safe at any point; it needs approval again each time. A re-run uses the workflow and scripts from the original merge commit, so it helps with a failure that has passed (a registry or network error, a missing permission or setting) but not with a bug in `release.yml` or `tested-image.sh`. For that, see below the table.

| Where it stopped                     | What is published              | What to do                                                                                                                                                |
| ------------------------------------ | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Before "Tag the tested image"        | Nothing                        | Re-run the job once the cause is fixed. If the checks fail because the image was never tested for that commit, don't work around them; cut a new release. |
| After the image tags, before npm     | Image only, including `latest` | Re-run the job. Tagging again with the same digest changes nothing, and npm then publishes.                                                               |
| After npm, before the GitHub release | Image and npm                  | Re-run the job. Optic sees the version is already on npm, skips it and publishes the release.                                                             |

If a re-run can't succeed, because the fault is in the workflow itself, abandon that version: fix the workflow in an ordinary pull request, delete the draft GitHub release, and cut the next version, which goes through the fixed workflow. A version number is skipped, which does no harm.

If the image tags were already published, they are ahead of npm in the meantime. Move `latest` and the shorter version tags back to the previous release by copying them from its version tag (for a prerelease, move `next` instead). The abandoned version's own tag can stay, or be deleted from the package's page on GitHub.

```sh
docker buildx imagetools create \
  --tag ghcr.io/digidem/comapeo-cloud:latest \
  --tag ghcr.io/digidem/comapeo-cloud:<previous major> \
  --tag ghcr.io/digidem/comapeo-cloud:<previous major.minor> \
  ghcr.io/digidem/comapeo-cloud:<previous version>
```

None of these recovery steps has been needed yet, so they are untested.

A broken version that did reach npm can't be replaced. Deprecate it with `npm deprecate` and release a patch.

## Security patch releases

Nothing rebuilds a published image, so a fix in the base image or a dependency reaches self-hosters only through a new release. The `image-scan.yml` workflow scans `ghcr.io/digidem/comapeo-cloud:latest` every Monday and fails if it finds a high or critical vulnerability that has a fix available. Results also appear under code scanning in the repository's Security tab.

A failed scan is the prompt to cut a patch release by hand:

1. Find where the fix comes from. The base images in the `Dockerfile` are pinned by digest, so a fix in Debian or Node needs the digest updated; a fix in an npm package needs the lockfile updated. Dependabot will usually have a pull request open for either.
2. Merge that update, after running `e2e (fly)` on it by hand as described in [development.md](./development.md#dependency-updates).
3. Cut a `patch` release as above.
4. Re-run the scan (`gh workflow run image-scan.yml`) to confirm it passes against the new `latest`.

## What the flow depends on

These live in settings, not in the code, and the workflows fail in unhelpful ways if they change:

- the `release` environment and its required reviewers;
- the branch ruleset on `main`, described in [development.md](./development.md#how-ci-fits-together);
- npm trusted publishing for `@comapeo/cloud`, which lets the workflow publish without a stored token;
- the `FLY_API_TOKEN` repository secret, used by `e2e (fly)`;
- the optic GitHub app, which opens the release pull request;
- both container packages being public, so that Fly and self-hosters can pull them.
