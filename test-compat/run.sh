#!/usr/bin/env bash
# Checks that each client in clients.json can add a server running
# $SERVER_IMAGE and sync through it. With --latest, also checks the latest
# @comapeo/core on npm. See docs/development.md.
#
# Usage: SERVER_IMAGE=<image> test-compat/run.sh [--latest]
set -euo pipefail
: "${SERVER_IMAGE:?Set SERVER_IMAGE to the image to test}"

here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
server=comapeo-cloud-compat-$$
trap 'docker rm --force "$server" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT

clients=$(jq -c '.[]' "$here/clients.json")
if [ "${1:-}" = --latest ]; then clients+=$'\n{"core":"latest"}'; fi

# Each client creates its own project, so the server must accept them all
docker run --detach --name "$server" --publish 127.0.0.1::8080 \
  --env SERVER_BEARER_TOKEN=ignored-but-at-least-32-characters --env 'SERVER_NAME=test server' \
  --env ALLOWED_PROJECTS=100 "$SERVER_IMAGE" >/dev/null
if ! port=$(docker port "$server" 8080/tcp | head -1) ||
  ! curl --silent --fail --retry 60 --retry-delay 1 --retry-all-errors \
    --output /dev/null "http://$port/healthcheck"; then
  docker logs "$server" 2>&1
  echo "::error::The server did not become healthy"
  exit 1
fi
url="http://$port/"

failed=()
i=0
while read -r client; do
  i=$((i + 1))
  name=$(jq -r '[.core] + (.overrides // {} | to_entries | map("\(.key) \(.value)")) | join(", ")' <<<"$client")
  echo "::group::core $name"
  dir="$work/$i"
  mkdir "$dir"
  # better-sqlite3 13 because older releases of it have no prebuilt binary for
  # the Node version in .nvmrc
  jq '{private: true, dependencies: {"@comapeo/core": .core},
    overrides: ({"better-sqlite3": "13.0.3"} + (.overrides // {}))}' \
    <<<"$client" >"$dir/package.json"
  if (cd "$dir" && npm install --ignore-scripts --no-audit --no-fund --loglevel=error &&
    SERVER_URL=$url node --test --test-force-exit --test-timeout=180000 \
      "$here/client.js"); then
    echo "::endgroup::"
    echo "✔ core $name"
  else
    echo "::endgroup::"
    echo "✘ core $name"
    failed+=("$name")
  fi
done <<<"$clients"

if [ ${#failed[@]} -gt 0 ]; then
  echo "Server logs:"
  docker logs --tail 200 "$server" 2>&1
  printf '::error::Failed with core %s\n' "${failed[@]}"
  exit 1
fi
