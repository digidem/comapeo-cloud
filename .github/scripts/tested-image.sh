#!/usr/bin/env bash
# Prints the digest of the image CI built and tested for a pull request head.
# Fails unless ci.yml attested the image for that PR, in a run on that head
# commit that passed, including the Fly e2e tests.
#
# Usage: tested-image.sh <image:tag> <pr number> <head sha>
set -euo pipefail

image=$1
pr=$2
export HEAD_SHA=$3
repo=${GITHUB_REPOSITORY:-digidem/comapeo-cloud}

digest=$(docker buildx imagetools inspect "$image" --format '{{.Manifest.Digest}}')

run_url=$(gh attestation verify "oci://${image%:*}@$digest" \
	--repo "$repo" \
	--signer-workflow "$repo/.github/workflows/ci.yml" \
	--source-ref "refs/pull/$pr/merge" \
	--format json \
	--jq '.[0].verificationResult.signature.certificate.runInvocationURI')
run_id=$(basename "${run_url%/attempts/*}")

# The attestation names the PR but not the head commit, and the tag can be
# moved, so the run is what ties this digest to the tests that passed
passed=$(gh run view "$run_id" --repo "$repo" --json headSha,conclusion,jobs --jq '
	.headSha == env.HEAD_SHA and
	.conclusion == "success" and
	any(.jobs[]; .name == "e2e (fly)" and .conclusion == "success")')

if [ "$passed" != true ]; then
	echo "::error::CI run $run_id did not pass on $HEAD_SHA with e2e (fly)" >&2
	exit 1
fi

echo "$image is $digest, tested in CI run $run_id" >&2
echo "$digest"
