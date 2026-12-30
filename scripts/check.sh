#!/bin/sh
# Everything a step must pass: sh scripts/check.sh <step>
cd "$(dirname "$0")/.."
run="docker compose run --rm --no-deps -T"
out=$(mktemp -d)
chmod 777 "$out" # The containers write here as user 1000, who may be someone else on this machine
failed=0
$run api npm run -s check </dev/null >"$out/static" 2>&1 & static=$!
$run -v "$out:/out" -e NO_COLOR=1 api npx vitest run --reporter=default --reporter=json --outputFile.json=/out/api.json </dev/null >"$out/tests" 2>&1 & tests=$!
if [ -d web ]; then $run web npm run -s check </dev/null >"$out/web" 2>&1 & web=$!; fi
wait $static || { failed=1; grep -v 'npm notice\|Container' "$out/static" | tail -40; }
wait $tests || { failed=1; grep -E 'FAIL|Error:|❯ (src|test)|Expected|Received|^ +[-+] ' "$out/tests" | cut -c1-300 | head -${LINES_SHOWN:-70}; }
if [ -d web ]; then wait $web || { failed=1; grep -v 'npm notice\|Container' "$out/web" | tail -40; }; fi
if [ -f web/playwright.config.ts ]; then
  sh scripts/screens.sh >"$out/screens" 2>&1 || { failed=1; cut -c1-300 "$out/screens" | tail -${LINES_SHOWN:-70}; }
  more="web/results.json"
fi
node scripts/step.mjs "$1" "$out/api.json" $more || failed=1
[ $failed = 0 ] && echo "step $1: finished" || echo "step $1: not finished"
exit $failed
