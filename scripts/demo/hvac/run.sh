#!/usr/bin/env bash
# ARCH-008 — load the HVAC demo company's data into a database in one transaction.
#   scripts/demo/hvac/run.sh "postgresql://…"        (default: the local stack)
# The company (slug hvac-demo) and the HVAC starter pack must exist first —
# locally: scripts/onboard-tenant.ts with starter_pack "hvac"; in production:
# 00-company.sql, then Settings → Starter pack as the owner. Runs once per company.
set -euo pipefail
cd "$(dirname "$0")"
DB="${1:-postgresql://postgres:postgres@127.0.0.1:54322/vyara}"
{
  echo "BEGIN;"
  cat 10-helpers.sql 20-people.sql 30-masters.sql 40-projects.sql 50-sales.sql 60-commercial.sql 70-service.sql 80-tasks.sql 90-finish.sql 95-drawings.sql 96-site-photos.sql 97-site-reports.sql
  echo "COMMIT;"
} | psql "$DB" -v ON_ERROR_STOP=1 -q -P pager=off
