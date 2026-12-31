#!/bin/sh
# Everything a step must pass: sh scripts/check.sh <step>
cd "$(dirname "$0")/.."
export COMPOSE_FILE=compose.yaml:compose.test.yaml
run="docker compose run --rm --no-deps -T"
out=$(mktemp -d)
chmod 777 "$out" # The containers write here as user 1000, who may be someone else on this machine
failed=0
start=$(date +%s)
took() { times="$times $1 $(($(date +%s) - start))s"; }
$run api npm run -s check </dev/null >"$out/static" 2>&1 & static=$!
$run -v "$out:/out" -e NO_COLOR=1 api npx vitest run --reporter=default --reporter=json --outputFile.json=/out/api.json </dev/null >"$out/tests" 2>&1 & tests=$!
$run web npm run -s check </dev/null >"$out/web" 2>&1 & web=$!
# Whole devices against a running server, with its own database.
(
  docker compose exec -T postgres createdb -U winky winky_devices 2>/dev/null
  docker compose up -d --no-deps --wait web-test && docker compose up -d --no-deps --force-recreate --wait livekit-test
  docker compose up -d --no-deps --force-recreate --wait api-test || { docker compose logs --tail 40 api-test; exit 1; }
  $run -v "$out:/out" -e NO_COLOR=1 web npx vitest run --reporter=default --reporter=json --outputFile.json=/out/devices.json </dev/null
) >"$out/devices" 2>&1 & devices=$!
wait $static; code=$?; took api-style; [ $code = 0 ] || { failed=1; grep -v 'npm notice\|Container' "$out/static" | tail -40; }
wait $tests; code=$?; took api-tests; [ $code = 0 ] || { failed=1; grep -E 'FAIL|Error:|❯ (src|test)|Expected|Received|^ +[-+] ' "$out/tests" | cut -c1-300 | head -${LINES_SHOWN:-70}; }
wait $web; code=$?; took web-style; [ $code = 0 ] || { failed=1; grep -v 'npm notice\|Container' "$out/web" | tail -40; }
wait $devices; code=$?; took devices; [ $code = 0 ] || { failed=1; grep -E 'FAIL|Error|❯ (src|test)|Expected|Received|^ +[-+] ' "$out/devices" | cut -c1-300 | head -${LINES_SHOWN:-70}; }
if [ -f web/playwright.config.ts ]; then
  sh scripts/screens.sh >"$out/screens" 2>&1 || { failed=1; grep -vE '^ *$|^\[|npm notice|attachment #|────|test-results|Container' "$out/screens" | cut -c1-300 | tail -${LINES_SHOWN:-150}; }
  more="web/results.json"
fi
node scripts/step.mjs "$1" "$out/api.json" "$out/devices.json" $more || failed=1
[ $failed = 0 ] && echo "step $1: finished" || echo "step $1: not finished"
echo "finished at:$times"
exit $failed
