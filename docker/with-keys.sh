#!/bin/sh
# Hands the secrets in /keys to the program, unless they were given another way.
set -eu
key() { [ ! -r "/keys/$1" ] || cat "/keys/$1"; }
: "${DATABASE_URL:=postgresql://winky:$(key database)@postgres:5432/winky}"
: "${APP_KEY:=$(key app)}"
: "${LIVEKIT_SECRET:=$(key calls)}"
export DATABASE_URL APP_KEY LIVEKIT_SECRET
exec "$@"
