#!/bin/sh
# Makes the secrets of this copy once, on its first start. They stay in a volume of their own, and nothing prints them.
set -eu
umask 077
cd /keys
new() { [ -s "$1" ] || { od -An -N"$2" -tx1 /dev/urandom | tr -d ' \n' >"$1.new" && mv "$1.new" "$1"; }; }
new database 24
new app 32
new calls 32
[ -s livekit.yaml ] || { printf 'winky: %s\n' "$(cat calls)" >livekit.new && mv livekit.new livekit.yaml; }
# The servers and the database do not run as root. The call server refuses a file that others may read.
chmod 755 .
chmod 444 database app calls
chmod 600 livekit.yaml
