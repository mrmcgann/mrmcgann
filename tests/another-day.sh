#!/bin/bash
# Runs tests as if it were another day, so one that goes by the date is found before that day comes: a test with a day written in
# it passes until that day's three months gone, or it's a weekend, or the clocks change, and then nothing can be released until
# it's put right. (Four of the database's and one of the website's were found this way at the end of December 2026.)
#
#   bash tests/another-day.sh "2027-06-15 12:00"                            the database's, on a Postgres of its own
#   bash tests/another-day.sh "2027-06-15 12:00" npm run test:unit          anything else that's run by Node
#   (cd web && bash ../tests/another-day.sh "2027-04-04 02:15" npx ng test --watch=false)
#
# Linux, with the packages faketime and (for the database's, run as root) postgresql-16. .NET's and Gradle's wait on the real clock,
# so they can't be run like this.
set -euo pipefail
day="$1"; shift
lib=$(ls /usr/lib/*/faketime/libfaketimeMT.so.1 | head -1)
ahead="+$(( $(date -d "$day" +%s) - $(date +%s) ))"
on_that_day() { LD_PRELOAD=$lib FAKETIME=$ahead DONT_FAKE_MONOTONIC=1 "$@"; }
if [ $# -gt 0 ]; then on_that_day "$@"; exit; fi

cd "$(dirname "$0")/.."
bin=$(ls -d /usr/lib/postgresql/*/bin | tail -1)
data=$(mktemp -d /tmp/another-day.XXXXXX)
chown postgres "$data"
finish() { su postgres -c "$bin/pg_ctl -D $data/pg -m immediate stop" > /dev/null 2>&1 || true; rm -rf "$data"; }
trap finish EXIT
su postgres -c "$bin/initdb -D $data/pg -A trust -U postgres" > /dev/null
su postgres -c "LD_PRELOAD=$lib FAKETIME=$ahead DONT_FAKE_MONOTONIC=1 $bin/pg_ctl -D $data/pg -l $data/log -o '-k $data -p 5439 -c fsync=off' -w start" > /dev/null
echo "It's $(psql -h "$data" -p 5439 -U postgres -Atc "select to_char(now(), 'FMDay FMDD FMMonth YYYY, HH24:MI')")"
PGHOST=$data PGPORT=5439 PGUSER=postgres on_that_day node tests/db/auction.test.mjs
