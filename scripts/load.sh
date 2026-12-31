#!/bin/sh
# Measures the built app with 1, 2 and 3 servers behind one door: sh scripts/load.sh
# It takes about six minutes. Nothing else should run meanwhile, or the times say little.
cd "$(dirname "$0")/.."
unset COMPOSE_FILE
app="docker compose -f compose.servers.yaml"
measure() { $app --profile load run --rm -T --no-deps load node load/load.ts "$@" </dev/null 2>&1 | grep --line-buffered '^{'; }
$app build --quiet
for servers in 1 2 3; do
  SERVERS=$servers $app up -d --wait >/dev/null 2>&1 || exit 1
  sleep 5
  echo "== $servers"
  measure steps ${RATES:-50 100 150 200 300}
done
echo "== one group"
measure crowd
echo "== coming back"
measure catch-up
echo "== a server stops"
one=$($app ps -q api | head -1)
measure stop | while read -r line; do
  echo "$line"
  # Five seconds into the messages, one of the three gets the order to stop.
  case "$line" in *"stop one"*) (sleep 5; docker stop -t 30 "$one" >/dev/null) & ;; esac
done
$app start api >/dev/null 2>&1
