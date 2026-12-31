#!/bin/bash
# The database both cities begin with, made once: a Postgres of its own (so another can copy it), holding the made-up Tyrebiter the update
# rehearsals use (tests/updates/db.sh makes that). Each rehearsal has a copy of it.
#   bash tests/updates/db.sh && bash tests/cities/db.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
WORK=${CITIES_WORK:-$PWD/web/dist/cities}
BIN=${PGBIN:-/usr/lib/postgresql/16/bin}
FROM=${UPDATES_DB:-tyrebiter_updates}
export PGHOST=${PGHOST:-/tmp} PGPORT=${PGPORT:-5432} PGUSER=${PGUSER:-postgres}
as() { if [ "$(id -u)" = 0 ]; then runuser -u postgres -- "$@"; else "$@"; fi; }
mkdir -p "$WORK"
[ "$(id -u)" != 0 ] || chown postgres "$WORK"
if [ -d "$WORK/base" ]; then as "$BIN/pg_ctl" -D "$WORK/base" -m immediate stop > /dev/null 2>&1 || true; rm -rf "$WORK/base"; fi
as "$BIN/initdb" -D "$WORK/base" -U postgres -A trust --no-sync > /dev/null
cat >> "$WORK/base/postgresql.conf" <<'CONF'
wal_level = replica
max_wal_senders = 10
wal_keep_size = 256MB
hot_standby = on
max_connections = 200
shared_buffers = 192MB
max_wal_size = 512MB
fsync = off
autovacuum_naptime = 5min
wal_receiver_status_interval = 1s
wal_receiver_timeout = 6s
wal_sender_timeout = 6s
wal_retrieve_retry_interval = 1s
CONF
printf 'local all all trust\nhost all all 127.0.0.1/32 trust\nhost replication all 127.0.0.1/32 trust\n' > "$WORK/base/pg_hba.conf"
as "$BIN/pg_ctl" -D "$WORK/base" -l "$WORK/base.log" -w -o "-p 5449 -k /tmp -c listen_addresses=127.0.0.1" start > /dev/null
pg_dumpall --roles-only --no-role-passwords | grep -v '^CREATE ROLE postgres;\|^ALTER ROLE postgres ' | psql -h /tmp -p 5449 -U postgres -d postgres -q -v ON_ERROR_STOP=0 > /dev/null 2>&1 || true
psql -h /tmp -p 5449 -U postgres -d postgres -qc "create database tyrebiter"
pg_dump "$FROM" | psql -h /tmp -p 5449 -U postgres -d tyrebiter -q -v ON_ERROR_STOP=1 > /dev/null
psql -h /tmp -p 5449 -U postgres -d tyrebiter -qc "analyze" -c "checkpoint"
as "$BIN/pg_ctl" -D "$WORK/base" -m fast -w stop > /dev/null
rm -rf "$WORK/site" && cp -r web/dist/web "$WORK/site"
echo "Ready: $(du -sh "$WORK/base" | cut -f1) in $WORK"
