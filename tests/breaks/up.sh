#!/bin/bash
# The API, the website and a stand-in for the edge, on one machine, with a cable on every line between them that can be cut, stuck
# or slowed (README.md). Build both first:
#   (cd api && dotnet build) && (cd web && npx ng build)
#   BREAKS_DB=tyrebiter_look bash tests/breaks/up.sh        (then http://127.0.0.1:8090; Ctrl+C stops all of it)
# BREAKS_PG is where Postgres answers: its socket's file, or an address and port.
set -euo pipefail
cd "$(dirname "$0")/../.."
trap 'kill 0' EXIT
# what the edge says to each of ours, so they believe it about when a bid reached it
export EDGE_SECRET=${BREAKS_EDGE_SECRET:-the-edge-here}
node tests/breaks/cable.mjs "5434=${BREAKS_PG:-/tmp/.s.PGSQL.5432}" 5435="${BREAKS_PG:-/tmp/.s.PGSQL.5432}" 5081=127.0.0.1:5080 5091=127.0.0.1:5090 4301=127.0.0.1:4300 &
sleep 1
# (test mode: nobody's texted, emailed or charged, and the secrets are the test's own, which mean nothing anywhere else)
(
  export ASPNETCORE_ENVIRONMENT=Development Logging__LogLevel__Default=Warning Site__TestMode=true Site__SiteUrl=http://127.0.0.1:8090
  export ConnectionStrings__Database="Host=127.0.0.1;Port=5434;Username=tyrebiter_api;Database=${BREAKS_DB:-tyrebiter}"
  export Auth__JwtSecret=${BREAKS_JWT_SECRET:-$(printf 'k%.0s' $(seq 48))} Cron__Secret=${BREAKS_CRON_SECRET:-look-at-the-clock-here} Edge__Secret=$EDGE_SECRET
  cd api/src/Tyrebiter.Api && exec dotnet bin/Debug/net10.0/Tyrebiter.Api.dll --urls http://127.0.0.1:5080
) &
# live prices, on their own as they are in production, with a line of their own to the database
(
  export ASPNETCORE_ENVIRONMENT=Development Logging__LogLevel__Default=Warning Server__Only=live Edge__Secret=$EDGE_SECRET
  export ConnectionStrings__Database="Host=127.0.0.1;Port=5435;Username=tyrebiter_api;Database=${BREAKS_DB:-tyrebiter}"
  cd api/src/Tyrebiter.Api && exec dotnet bin/Debug/net10.0/Tyrebiter.Api.dll --urls http://127.0.0.1:5090
) &
API_ORIGIN=http://127.0.0.1:5081 SITE_URL=http://127.0.0.1:8090 PORT=4300 node web/dist/web/server/server.mjs &
API=127.0.0.1:5081 WEB=127.0.0.1:4301 LIVE=127.0.0.1:5091 node tests/breaks/edge.mjs &
wait
