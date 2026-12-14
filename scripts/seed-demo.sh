#!/bin/bash
# Apply company-specific demo data (supabase/seed/demo/*.sql) to a database.
# STAB-08 (F-02). Usage: scripts/seed-demo.sh "postgresql://..."
set -u
DB_URL="${1:?usage: scripts/seed-demo.sh <database-url>}"
DIR="$(cd "$(dirname "$0")/.." && pwd)/supabase/seed/demo"
fail=0
for f in "$DIR"/*.sql; do
  if psql "$DB_URL" -q -v ON_ERROR_STOP=1 --single-transaction -f "$f" >/dev/null 2>/tmp/seed-demo.err; then
    echo "ok    $(basename "$f")"
  else
    echo "skip  $(basename "$f"): $(grep -m1 ERROR /tmp/seed-demo.err)"; fail=$((fail+1))
  fi
done
echo "done; $fail file(s) skipped"
