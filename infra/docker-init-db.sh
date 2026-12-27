#!/bin/bash
# Runs once, when the Docker database volume is empty.
set -euo pipefail
snapshot=/snapshot/repairtech_ai.dump
if [ -s "$snapshot" ]; then
  echo "RepairTech: restoring data snapshot"
  pg_restore --no-owner --no-privileges --exit-on-error --single-transaction \
    -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$snapshot"
else
  echo "RepairTech: no snapshot, creating an empty schema"
  psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f /setup/schema.sql
fi
psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f /setup/roles.sql
