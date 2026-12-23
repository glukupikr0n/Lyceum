#!/usr/bin/env bash
# 사용법: PGHOST 등을 설정한 뒤 tests/run_schema_test.sh
set -euo pipefail
cd "$(dirname "$0")/.."
dropdb --if-exists lykeion_test && createdb lykeion_test
psql -d lykeion_test -qX -v ON_ERROR_STOP=1 \
  -f tests/supabase_shim.sql -f supabase/schema.sql \
  -f tests/slug_rename_seed.sql -f supabase/schema.sql -f tests/slug_rename_check.sql -f tests/schema_test.sql
dropdb lykeion_test
for role in anon authenticated service_role; do dropuser "$role"; done
