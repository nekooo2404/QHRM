#!/bin/sh
set -eu

# Production PostgreSQL non-superuser RLS application role initializer.
# Reads QHRM_APP_DB_PASSWORD from container environment (never hardcoded).

if [ -z "${QHRM_APP_DB_PASSWORD:-}" ]; then
  echo "FATAL: QHRM_APP_DB_PASSWORD must be set in .env.prod" >&2
  exit 1
fi

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" \
  -v app_pw="$QHRM_APP_DB_PASSWORD" \
  -v db_name="$POSTGRES_DB" <<'EOSQL'
SELECT format(
  'CREATE ROLE qhrm_app LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS',
  :'app_pw'
)
WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'qhrm_app')\gexec

SELECT format('GRANT CONNECT ON DATABASE %I TO qhrm_app', :'db_name')\gexec
GRANT USAGE ON SCHEMA public TO qhrm_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO qhrm_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO qhrm_app;
EOSQL
