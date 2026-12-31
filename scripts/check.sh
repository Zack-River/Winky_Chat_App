#!/bin/sh
# Everything a step must pass: sh scripts/check.sh <step>
# On a busy computer, WORKERS=2 does one thing at a time, with fewer browsers at once.
cd "$(dirname "$0")/.."
export COMPOSE_FILE=compose.yaml:compose.test.yaml
run="docker compose run --rm --no-deps -T"
out=$(mktemp -d)
chmod 777 "$out" # The containers write here as user 1000, who may be someone else on this machine
failed=0
start=$(date +%s)
calm() { [ -z "$WORKERS" ] || { wait "$1"; echo $? >"$out/$1"; }; }
result() { if [ -f "$out/$1" ]; then return "$(cat "$out/$1")"; else wait "$1"; fi; }
took() { times="$times $1 $(($(date +%s) - start))s"; }
$run api npm run -s check </dev/null >"$out/static" 2>&1 & static=$!
calm $static
$run -v "$out:/out" -e NO_COLOR=1 api npx vitest run --reporter=default --reporter=json --outputFile.json=/out/api.json </dev/null >"$out/tests" 2>&1 & tests=$!
calm $tests
$run web npm run -s check </dev/null >"$out/web" 2>&1 & web=$!
calm $web
# Whole devices against a running server, with its own database.
(
  # Empty each time, so earlier checks do not slow this one down.
  docker compose exec -T postgres dropdb -U winky --if-exists --force winky_devices
  docker compose exec -T postgres createdb -U winky winky_devices
  docker compose up -d --no-deps --wait web-test && docker compose up -d --no-deps --force-recreate --wait livekit-test
  docker compose up -d --no-deps --force-recreate --wait api-test || { docker compose logs --tail 40 api-test; exit 1; }
  $run -v "$out:/out" -e NO_COLOR=1 web npx vitest run --reporter=default --reporter=json --outputFile.json=/out/devices.json </dev/null
) >"$out/devices" 2>&1 & devices=$!
result $static; code=$?; took api-style; [ $code = 0 ] || { failed=1; grep -v 'npm notice\|Container' "$out/static" | tail -40; }
result $tests; code=$?; took api-tests; [ $code = 0 ] || { failed=1; grep -E 'FAIL|Error:|❯ (src|test)|Expected|Received|^ +[-+] ' "$out/tests" | cut -c1-300 | head -${LINES_SHOWN:-70}; }
result $web; code=$?; took web-style; [ $code = 0 ] || { failed=1; grep -v 'npm notice\|Container' "$out/web" | tail -40; }
result $devices; code=$?; took devices; [ $code = 0 ] || { failed=1; grep -E 'FAIL|Error|❯ (src|test)|Expected|Received|^ +[-+] ' "$out/devices" | cut -c1-300 | head -${LINES_SHOWN:-70}; }
if [ -f web/playwright.config.ts ]; then
  sh scripts/screens.sh >"$out/screens" 2>&1 || { failed=1; grep -vE '^ *$|^\[|npm notice|attachment #|────|test-results|Container' "$out/screens" | cut -c1-300 | tail -${LINES_SHOWN:-150}; }
  more="web/results.json"
fi
node scripts/step.mjs "$1" "$out/api.json" "$out/devices.json" $more || failed=1
[ $failed = 0 ] && echo "step $1: finished" || echo "step $1: not finished"
echo "finished at:$times"
exit $failed
