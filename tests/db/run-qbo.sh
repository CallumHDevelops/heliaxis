#!/usr/bin/env bash
# Runs tests/db/qbo.sql on a throwaway local Postgres (PGHOST/PGPORT/PGUSER as usual).
set -euo pipefail
cd "$(dirname "$0")/../.."
db=qbo_test_$$
createdb "$db"; export PGDATABASE="$db"; trap 'dropdb "$db"' EXIT
psql -v ON_ERROR_STOP=1 -q "$db" -f tests/db/qbo.sql
