#!/bin/sh
# Builds the finished images, and with "push" uploads them: sh scripts/images.sh [push]
# The version is the one in compose.run.yaml. That file goes up too, so all of Winky starts without any file:
#   docker compose -f oci://docker.io/zackriver/winky up -d --wait -y
set -eu
cd "$(dirname "$0")/.."
unset COMPOSE_FILE
run="docker compose -f compose.run.yaml"
$run build api tables web
[ "${1:-}" = push ] || exit 0
images=$($run config --images | grep '^zackriver/' | sort -u)
for image in $images; do
  docker tag "$image" "${image%:*}:latest"
  docker push "$image"
  docker push "${image%:*}:latest"
done
version=${image##*:}
$run publish -y --with-env "zackriver/winky:$version"
$run publish -y --with-env zackriver/winky:latest
