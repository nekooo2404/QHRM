-- Migration 0012: Security, Auth, Payroll & OTP Hardening (Audit Batch 1+2)
-- 1. Enforce e.status = 'ACTIVE' inside resolve_actor_identity() so TERMINATED employees cannot authenticate
-- 2. Allow MONTHLY and THIRTEENTH_MONTH payroll runs to coexist in the same period_year + period_month
-- 3. Add OTP brute-force attempt counters to esign_envelopes

-- 1. Fix SECURITY DEFINER resolve_actor_identity to strictly require ACTIVE employees
CREATE OR REPLACE FUNCTION resolve_actor_identity(p_email TEXT)
RETURNS TABLE (
  employee_id UUID,
  enterprise_id UUID,
  enterprise_slug VARCHAR,
  enterprise_name VARCHAR,
  legal_entity_id UUID,
  department_id UUID,
  email VARCHAR,
  display_name TEXT,
  role VARCHAR,
  employee_code VARCHAR
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    e.id AS employee_id,
    e.enterprise_id,
    ent.slug AS enterprise_slug,
    ent.name AS enterprise_name,
    e.legal_entity_id,
    e.department_id,
    e.email,
    (e.last_name || ' ' || e.first_name) AS display_name,
    e.role,
    e.employee_code
  FROM employees e
  INNER JOIN enterprises ent ON ent.id = e.enterprise_id
  WHERE lower(e.email) = lower(p_email)
    AND e.status = 'ACTIVE'
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION resolve_actor_identity(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION resolve_actor_identity(TEXT) TO qhrm_app;

-- 2. Replace payroll_runs unique constraint so MONTHLY and THIRTEENTH_MONTH can coexist in Month 12
ALTER TABLE payroll_runs
  DROP CONSTRAINT IF EXISTS payroll_runs_enterprise_id_legal_entity_id_period_year_peri_key;

ALTER TABLE payroll_runs
  DROP CONSTRAINT IF EXISTS payroll_runs_enterprise_id_legal_entity_id_period_year_period_month_key;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'payroll_runs_enterprise_entity_period_type_uq'
  ) THEN
    ALTER TABLE payroll_runs
      ADD CONSTRAINT payroll_runs_enterprise_entity_period_type_uq
      UNIQUE (enterprise_id, legal_entity_id, period_year, period_month, run_type);
  END IF;
END $$;

-- 3. Add OTP brute-force attempt tracking columns to esign_envelopes
ALTER TABLE esign_envelopes
  ADD COLUMN IF NOT EXISTS employee_otp_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS employer_otp_attempts INTEGER NOT NULL DEFAULT 0;
