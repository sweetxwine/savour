#!/usr/bin/env bash
# Recreates the test database from the migrations. Needs a local Postgres: set PGHOST/PGPORT/PGUSER.
set -euo pipefail; cd "$(dirname "$0")/../.."
export PGHOST=${PGHOST:-/tmp} PGPORT=${PGPORT:-5499} PGUSER=${PGUSER:-postgres} DB=${SAVOUR_TEST_DB:-savour_test}
psql -qX -d postgres -c "drop database if exists $DB with (force)" -c "create database $DB"
psql -qX -v ON_ERROR_STOP=1 -d "$DB" -f tests/db/stub.sql
for f in supabase/migrations/*.sql; do psql -qX -v ON_ERROR_STOP=1 -1 -d "$DB" -f "$f"; done
