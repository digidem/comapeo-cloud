#!/usr/bin/env bash
# Starts the image, checks it serves requests, reports the version in
# package.json and keeps its identity across a restart, then checks it shuts down cleanly on `docker stop`.
#
# Usage: smoke-test-image.sh <image>

set -euo pipefail

image=${1:?usage: smoke-test-image.sh <image>}
name=comapeo-cloud-smoke-$$
volume=$name-data
port=${SMOKE_TEST_PORT:-18080}
stop_timeout=20

cleanup() {
	docker rm -f "$name" >/dev/null 2>&1 || true
	docker volume rm "$volume" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
	echo "::error::$1"
	docker logs "$name" 2>&1 | tail -50 || true
	exit 1
}

wait_for_healthy() {
	for _ in $(seq 1 60); do
		if curl -fsS "http://localhost:$port/healthcheck" >/dev/null 2>&1; then
			return 0
		fi
		if [ "$(docker inspect -f '{{.State.Running}}' "$name")" != true ]; then
			fail 'Container exited before becoming healthy'
		fi
		sleep 1
	done
	fail 'Container did not become healthy within 60s'
}

device_id() {
	curl -fsS "http://localhost:$port/info" | jq -er .data.deviceId
}

docker run --detach --name "$name" \
	--publish "$port:8080" \
	--env SERVER_BEARER_TOKEN=smoke-test \
	--env TELEMETRY=false \
	--volume "$volume:/usr/src/app/data" \
	"$image" >/dev/null

wait_for_healthy
first_id=$(device_id) || fail 'GET /info failed'
echo "Healthy, device ID $first_id"

# Run from the checkout the image was built from
expected_version=$(jq -er .version package.json)
version=$(curl -fsS "http://localhost:$port/info" |
	jq -er '.data.versions["@comapeo/cloud"]') || fail 'No version in GET /info'
[ "$version" = "$expected_version" ] ||
	fail "Image reports version $version, package.json has $expected_version"
echo "Reports version $version"

# The device ID comes from the root key in STORAGE_DIR, so it only survives a
# restart if the data volume, at the path the README documents, is writable.
docker restart --time "$stop_timeout" "$name" >/dev/null
wait_for_healthy
second_id=$(device_id) || fail 'GET /info failed after restart'
[ "$first_id" = "$second_id" ] ||
	fail "Device ID changed across restart: $first_id -> $second_id"
echo 'Device ID survived a restart'

docker stop --time "$stop_timeout" "$name" >/dev/null
exit_code=$(docker inspect -f '{{.State.ExitCode}}' "$name")
# 137 means docker gave up waiting and sent SIGKILL
[ "$exit_code" != 137 ] ||
	fail "Container did not stop within ${stop_timeout}s"
logs=$(docker logs "$name" 2>&1)
# One graceful close from the restart, one from the stop
closes=$(grep -c 'Gracefully closed fastify' <<<"$logs" || true)
[ "$closes" -eq 2 ] ||
	fail "Expected 2 graceful shutdowns in the logs, found $closes"
echo "Stopped cleanly (exit code $exit_code)"
