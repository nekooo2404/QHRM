-- Non-superuser application role so PostgreSQL Row-Level Security (RLS) is strictly enforced.
-- Migrations run as qhrm_admin; runtime app queries and RLS integration tests run as qhrm_app.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'qhrm_app') THEN
    CREATE ROLE qhrm_app LOGIN PASSWORD 'qhrm_app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END
$$;

GRANT CONNECT ON DATABASE qhrm TO qhrm_app;
GRANT USAGE ON SCHEMA public TO qhrm_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO qhrm_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO qhrm_app;
