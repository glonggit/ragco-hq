#!/usr/bin/env bash
# Applies the Supabase stub, all migrations and the seed to a throwaway
# Postgres database, then runs the permission tests.
#
#   DATABASE_URL=postgres://postgres@localhost:5432/postgres npm run test:db
#
# The database named in DATABASE_URL is used only to create and drop
# ragco_hq_test.
set -euo pipefail
cd "$(dirname "$0")/.."

BASE_URL="${DATABASE_URL:-postgres://postgres@localhost:5432/postgres}"
TEST_DB="ragco_hq_test"
TEST_URL="${BASE_URL%/*}/${TEST_DB}"

psql "$BASE_URL" -qX -c "drop database if exists ${TEST_DB}" -c "create database ${TEST_DB}"
trap 'psql "$BASE_URL" -qX -c "drop database if exists ${TEST_DB}" >/dev/null' EXIT

run() { psql "$TEST_URL" -qX -v ON_ERROR_STOP=1 -f "$1" >/dev/null; }

run supabase/tests/supabase_stub.sql
for f in supabase/migrations/*.sql; do
  echo "migrate  $f"
  run "$f"
done
echo "seed     supabase/seed.sql"
run supabase/seed.sql
run supabase/seed.sql   # seeding twice must be harmless

echo "test     supabase/tests/rls_test.sql"
psql "$TEST_URL" -qX -v ON_ERROR_STOP=1 -f supabase/tests/rls_test.sql
