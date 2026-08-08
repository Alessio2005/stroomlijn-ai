#!/usr/bin/env bash
# ============================================================
#  Stroomlijn-platform starten — één commando.
#
#  Snelkoppeling naar `npm run dev:start`. Dat script controleert
#  de configuratie, start PostgreSQL, Redis en de n8n-motor (via
#  docker compose op niet-Windows), draait de migraties, verifieert
#  row level security, start het Control Plane (:4000) en het
#  dashboard (:3000), wacht tot /api/health/deep groen is en opent
#  dan de browser.
#
#  Ctrl+C stopt API en dashboard. `npm run dev:stop` stopt ook de motor.
# ============================================================
set -euo pipefail
cd "$(dirname "$0")"
exec node scripts/start-platform.mjs "$@"
