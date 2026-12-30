#!/bin/bash
# A fresh full-size database, made by our own database job as production's is, with the sample listings in it.
# Postgres 16 on a port of its own (README.md); the API built first: dotnet build -c Release api/src/Tyrebiter.Api
set -euo pipefail
cd "$(dirname "$0")/../.."
host=${LOAD_PGHOST:-/tmp}; port=${LOAD_PGPORT:-5433}; user=${LOAD_PGUSER:-postgres}; db=${LOAD_PGDATABASE:-tyrebiter_scale}
sql() { psql -h "$host" -p "$port" -U "$user" -v ON_ERROR_STOP=1 -q "$@"; }
sql -c "do \$\$ begin create role tyrebiter_api login noinherit; exception when duplicate_object then null; end \$\$"
sql -c "drop database if exists $db with (force)"
ConnectionStrings__Database="Host=$host;Port=$port;Username=$user;Database=$db" dotnet api/src/Tyrebiter.Api/bin/Release/net10.0/Tyrebiter.Api.dll migrate
sql -d "$db" -c "create extension if not exists pg_stat_statements"
sql -d "$db" -f supabase/seed.sql > /dev/null
node --experimental-strip-types --no-warnings tests/load/build.mjs
