#!/bin/bash
# The rehearsals' own database, made once: our own database job makes it as production's is made, the sample listings go in, and then a
# small made-up Tyrebiter, the way the launch-day test's big one is (tests/load/build.mjs). Each rehearsal has a copy of it.
#   dotnet build api/src/Tyrebiter.Api && bash tests/updates/db.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
export LOAD_PGHOST=${PGHOST:-/tmp} LOAD_PGPORT=${PGPORT:-5432} LOAD_PGUSER=${PGUSER:-postgres} LOAD_PGDATABASE=${UPDATES_DB:-tyrebiter_updates}
export USERS=2000 BUYERS=1200 STORES=20 LIVE=900 PAST=300 WATCH=3000 VIEWED=2000 SEARCHES=200 NOTICES=1000 EVENTS=500
sql() { psql -h "$LOAD_PGHOST" -p "$LOAD_PGPORT" -U "$LOAD_PGUSER" -v ON_ERROR_STOP=1 -q "$@"; }
sql -c "do \$\$ begin create role tyrebiter_api login noinherit; exception when duplicate_object then null; end \$\$"
sql -c "drop database if exists ${LOAD_PGDATABASE}_now with (force)" -c "drop database if exists $LOAD_PGDATABASE with (force)"
ConnectionStrings__Database="Host=$LOAD_PGHOST;Port=$LOAD_PGPORT;Username=$LOAD_PGUSER;Database=$LOAD_PGDATABASE" dotnet "${UPDATES_API:-api/src/Tyrebiter.Api/bin/Debug/net10.0/Tyrebiter.Api.dll}" migrate
sql -d "$LOAD_PGDATABASE" -c "create extension if not exists pg_stat_statements" || true
sql -d "$LOAD_PGDATABASE" -f supabase/seed.sql > /dev/null
node --experimental-strip-types --no-warnings tests/load/build.mjs
