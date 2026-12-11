# Releasing

A release publishes the Docker image to `ghcr.io/digidem/comapeo-cloud` and the npm package `@comapeo/cloud` at the same version. It is driven by `.github/workflows/release.yml`, which uses [optic](https://github.com/nearform-actions/optic-release-automation-action), and nothing is published until an approver has approved it. The image that is published is the one continuous integration (CI) tested for the release pull request, copied by digest, not a rebuild.

## Cutting a release

1. Check that CI on `main` is green, including `e2e (fly)`, and that `test-compat/clients.json` covers the latest CoMapeo Mobile and Desktop releases. If an app has shipped a version of `@comapeo/core` that is not there, [add it](./development.md#client-compatibility-test) first. Merge any open pull request that upgrades core: the release pull request fails while a newer core in the same major version is out.
2. Start the workflow from `main` with the size of the version bump, as [versioning.md](./versioning.md) defines it:

   ```sh
   gh workflow run release.yml --ref main -f semver=minor
   ```

   `auto` chooses the bump from the commit types, which know nothing of that policy, so use it only for a patch. Optic pushes a `release/v<version>` branch with the new version in `package.json`, creates a draft GitHub release, and opens a pull request titled `[OPTIC-RELEASE-AUTOMATION] release/v<version>`.

3. Wait for CI on the release pull request. It runs `e2e (fly)`, so it takes longer than usual. If `main` moves in the meantime, update the branch.
4. Write the [notes for deployers](#release-notes) at the top of the draft release. Leave the pull request's title and description alone: optic reads both when publishing, and the publish job only runs while the title keeps its prefix.
5. Squash-merge the pull request. The `publish` job starts and waits for approval.
6. An approver makes the checks under [Approval](#approval), then opens the run's page, chooses "Review deployments" and approves. The job publishes the image, the npm package and the GitHub release.

After publishing, the `notify-core` job tells `@comapeo/core`, which opens a pull request adding the release to its list of servers to test against, unless it is a prerelease. Core's release pull requests fail until that is merged. If `notify-core` failed, re-run it, or run `gh workflow run server-images.yml -R digidem/comapeo-core`.

To abandon a release before merging, close the pull request. Optic deletes the draft release and the branch.

## Release notes

Optic fills the draft release with a list of pull request titles, which does not tell someone running a server what to do. Before merging the release pull request, put a section for deployers above the list:

- what they must do when upgrading, or "Nothing to do when upgrading";
- what they will notice;
- anything deprecated, as [versioning.md](./versioning.md#deprecations) describes.

The material comes from the "Notes for deployers" section of each pull request in the release. After prereleases, the generated list may only reach back to the last one; the deployer section should cover everything since the last stable release. Earlier release pull requests are left out of the list by [`.github/release.yml`](../.github/release.yml); delete any other lines that are noise, and the "New Contributors" section when it names only bots.

For a major release, or one with a lot to explain, draft the notes in `docs/release-notes/<version>.md` in an ordinary pull request first, so that they can be reviewed. [release-notes/1.0.0.md](./release-notes/1.0.0.md) is an example.

## Prereleases

Choose `prerelease`, `prepatch`, `preminor` or `premajor`. The version becomes `X.Y.Z-next.N`. The image is tagged with that version and `next`, the npm package is published under the `next` dist-tag, and the GitHub release is marked as a prerelease. `latest` is left alone on both registries, which makes a prerelease the safe way to try out a change to the release workflow itself. To end a series of prereleases, choose the stable kind it began with: from `1.0.0-next.2`, `major` gives `1.0.0`.

## Approval

Approval is the only control on who can publish. Pull requests need no approving review, so anyone with write access can start a release and merge its pull request, but only a required reviewer of the `release` environment (Settings → Environments in the repository) can let the `publish` job run. An approver can approve a release they started themselves.

Before approving, check that:

- the run is for a pull request opened by `optic-release-automation[bot]` and merged into `main`, and you were expecting it;
- the version is the one intended, matches [versioning.md](./versioning.md), and for a prerelease ends in `-next.N`;
- the release pull request changed only `package.json` and `package-lock.json`;
- the draft release has notes for deployers, and its generated list has no noise left in it.

The job itself checks that the image was tested, and stops if not: that the merge commit has the same files as the pull request's head, that `ci.yml` attested the candidate image for this pull request, and that the run which did so was on the head commit and passed with `e2e (fly)`. To run the image checks yourself, with `gh` and Docker logged in:

```sh
.github/scripts/tested-image.sh ghcr.io/digidem/comapeo-cloud-ci:pr-<number>-<head sha> <number> <head sha>
```

Rejecting the run publishes nothing, but the version bump is already on `main` and the draft release remains. Either re-run the job once the concern is dealt with, or delete the draft release and cut the next version.

## If a release fails partway

The job publishes the image tags, then npm, then the GitHub release. The image goes first because a tag can be moved back and an npm version can never be reused.

Re-running the `publish` job is safe at any point, and needs approval again each time: tagging the image again changes nothing, and optic skips a version that is already on npm. So for a failure that has passed, such as a registry error or a missing permission, fix the cause and re-run. If the job's own checks fail because the image was never tested for that commit, don't work around them; cut a new release.

A re-run uses the workflow and scripts from the original merge commit, so it can't get past a bug in `release.yml` or `tested-image.sh`. In that case fix the workflow in an ordinary pull request, delete the draft GitHub release, and cut the next version. Skipping a version number does no harm.

If the abandoned version's image tags were already published, move `latest` and the shorter version tags back to the previous release (for a prerelease, move `next`). The abandoned version's own tag can stay.

```sh
docker buildx imagetools create \
  --tag ghcr.io/digidem/comapeo-cloud:latest \
  --tag ghcr.io/digidem/comapeo-cloud:<previous major> \
  --tag ghcr.io/digidem/comapeo-cloud:<previous major.minor> \
  ghcr.io/digidem/comapeo-cloud:<previous version>
```

A broken version that did reach npm can't be replaced. Deprecate it with `npm deprecate` and release a patch.

None of these recovery steps has been needed yet, so they are untested.

## Security patch releases

A published image is never rebuilt, so a fix in the base image or a dependency reaches self-hosters only through a new release. `image-scan.yml` scans `ghcr.io/digidem/comapeo-cloud:latest` every Monday and fails if it finds a high or critical vulnerability that has a fix available. Results also appear under code scanning in the repository's Security tab. When it fails, cut a patch release:

1. Find the update that brings the fix: a new digest for a base image in the `Dockerfile`, or a new version in the lockfile. Dependabot will usually have a pull request open for either.
2. Merge that update, after [running `e2e (fly)` on it by hand](./development.md#dependency-updates).
3. Cut a `patch` release as above.
4. Re-run the scan (`gh workflow run image-scan.yml`) to confirm it passes against the new `latest`.

## What the flow depends on

These live in settings, not in the code, and the workflows fail in unhelpful ways if they change:

- the `release` environment and its required reviewers;
- the branch ruleset on `main`, described in [development.md](./development.md#how-ci-fits-together);
- npm trusted publishing for `@comapeo/cloud`, which lets the workflow publish without a stored token;
- the `FLY_API_TOKEN` repository secret, used by `e2e (fly)`, the nightly watch and the Fly cleanup;
- the optic GitHub app, which opens the release pull request;
- the PR bot GitHub app (`PR_BOT_CLIENT_ID` and `PR_BOT_PRIVATE_KEY`), which `notify-core` uses to tell core about a release and `bump-core.yml` uses to open pull requests here, so it must be installed on both repositories;
- both container packages being public, so that Fly and self-hosters can pull them.
