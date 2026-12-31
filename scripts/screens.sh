#!/bin/sh
# The built app in a real browser: sh scripts/screens.sh [what to pass on to Playwright]
# On a busy computer, WORKERS=2 runs fewer browsers at once.
cd "$(dirname "$0")/.."
export COMPOSE_FILE=compose.yaml:compose.test.yaml
docker compose up -d --no-deps mail
docker compose up -d --no-deps --force-recreate --wait web-test || { docker compose logs --tail 40 web-test; exit 1; }
docker compose up -d --no-deps --force-recreate --wait livekit-test || { docker compose logs --tail 40 livekit-test; exit 1; }
docker compose run --rm --no-deps -T browser npx playwright test ${WORKERS:+--workers=$WORKERS} "$@" </dev/null
