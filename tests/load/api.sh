#!/bin/bash
# The API as production runs it (a Release build, one server), on the full-size database, answering on port 5080 until it's stopped.
#   dotnet build -c Release api/src/Tyrebiter.Api && bash tests/load/api.sh        (any setting as K=V: Db__Pool=16)
# Test mode, so nobody's texted, emailed or charged; the secrets are the test's own, and mean nothing anywhere else.
set -euo pipefail
cd "$(dirname "$0")/../../api/src/Tyrebiter.Api/bin/Release/net10.0"
for setting in "$@"; do export "${setting?}"; done
export ASPNETCORE_ENVIRONMENT=${ASPNETCORE_ENVIRONMENT:-Development} Logging__LogLevel__Default=${Logging__LogLevel__Default:-Warning}
export ConnectionStrings__Database=${ConnectionStrings__Database:-"Host=${LOAD_PGHOST:-/tmp};Port=${LOAD_PGPORT:-5433};Username=tyrebiter_api;Database=${LOAD_PGDATABASE:-tyrebiter_scale}"}
export Auth__JwtSecret=${LOAD_JWT_SECRET:-$(printf 'k%.0s' $(seq 48))} Cron__Secret=${LOAD_CRON_SECRET:-look-at-the-clock-here} Site__TestMode=true Site__SiteUrl=http://127.0.0.1:4300
# as much memory as one of production's has for it (infra/run.tf: 2 GB)
export DOTNET_gcServer=${DOTNET_gcServer:-1} DOTNET_GCHeapHardLimit=${DOTNET_GCHeapHardLimit:-0x60000000}
exec dotnet Tyrebiter.Api.dll --urls "${LOAD_API:-http://127.0.0.1:5080}" --contentRoot .
