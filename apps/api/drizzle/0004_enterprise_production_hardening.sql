-- Migration 0004: Enterprise Production Hardening
-- Adds:
-- 1. Email delivery tracking & idempotency (QUEUED/SENT/FAILED/BOUNCED) for BullMQ/Outbox Worker
-- 2. Inbound SSO webhook idempotency deduplication table (RLS-protected)
-- 3. Vietnam Public Holidays (Solar/Lunar/Compensatory) table (RLS-protected)
-- 4. Payroll calculation mode (GROSS_TO_NET / NET_TO_GROSS), run_type (MONTHLY / THIRTEENTH_MONTH / ANNUAL_TAX_SETTLEMENT)
-- 5. Work shifts night/rotating shift metadata
-- 6. Employee bank account fields (for VCB/TCB/BIDV UNC) & offboarding metadata
-- 7. Performance indexes for pagination & high-volume filtering

ALTER TABLE employees ADD COLUMN IF NOT EXISTS bank_name VARCHAR(64) NOT NULL DEFAULT 'VCB';
ALTER TABLE employees ADD COLUMN IF NOT EXISTS bank_account_number VARCHAR(64) NOT NULL DEFAULT '';
ALTER TABLE employees ADD COLUMN IF NOT EXISTS bank_branch VARCHAR(120) NOT NULL DEFAULT 'CN TP.HCM';
ALTER TABLE employees ADD COLUMN IF NOT EXISTS terminated_at TIMESTAMPTZ;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS termination_reason TEXT;

ALTER TABLE work_shifts ADD COLUMN IF NOT EXISTS is_night_shift BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE work_shifts ADD COLUMN IF NOT EXISTS is_rotating BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE work_shifts ADD COLUMN IF NOT EXISTS night_start_time VARCHAR(8) NOT NULL DEFAULT '22:00';
ALTER TABLE work_shifts ADD COLUMN IF NOT EXISTS night_end_time VARCHAR(8) NOT NULL DEFAULT '06:00';
ALTER TABLE work_shifts ADD COLUMN IF NOT EXISTS night_premium_rate NUMERIC(4,2) NOT NULL DEFAULT 0.30;

ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS calculation_mode VARCHAR(24) NOT NULL DEFAULT 'GROSS_TO_NET';
ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS run_type VARCHAR(32) NOT NULL DEFAULT 'MONTHLY';
ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS notes TEXT;

ALTER TABLE email_dispatch_logs ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(180);
ALTER TABLE email_dispatch_logs ADD COLUMN IF NOT EXISTS status VARCHAR(24) NOT NULL DEFAULT 'SENT';
ALTER TABLE email_dispatch_logs ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 1;
ALTER TABLE email_dispatch_logs ADD COLUMN IF NOT EXISTS provider VARCHAR(32) NOT NULL DEFAULT 'smtp';
ALTER TABLE email_dispatch_logs ADD COLUMN IF NOT EXISTS provider_message_id VARCHAR(180);
ALTER TABLE email_dispatch_logs ADD COLUMN IF NOT EXISTS last_error TEXT;
ALTER TABLE email_dispatch_logs ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE UNIQUE INDEX IF NOT EXISTS uq_email_dispatch_enterprise_idempotency
  ON email_dispatch_logs (enterprise_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS sso_inbound_idempotency (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(180) NOT NULL,
  operation_id VARCHAR(128) NOT NULL,
  outcome VARCHAR(32) NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (enterprise_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS vn_public_holidays (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  holiday_date DATE NOT NULL,
  name VARCHAR(160) NOT NULL,
  holiday_type VARCHAR(24) NOT NULL DEFAULT 'SOLAR',
  is_paid BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (enterprise_id, holiday_date)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE sso_inbound_idempotency TO qhrm_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE vn_public_holidays TO qhrm_app;

DO $$
DECLARE
  t TEXT;
  new_tenant_tables TEXT[] := ARRAY[
    'sso_inbound_idempotency',
    'vn_public_holidays'
  ];
BEGIN
  FOREACH t IN ARRAY new_tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', t);
    EXECUTE format('DROP POLICY IF EXISTS %I_enterprise_isolation ON %I;', t, t);
    EXECUTE format(
      'CREATE POLICY %I_enterprise_isolation ON %I USING (enterprise_id = NULLIF(current_setting(''app.current_enterprise_id'', true), '''')::uuid) WITH CHECK (enterprise_id = NULLIF(current_setting(''app.current_enterprise_id'', true), '''')::uuid);',
      t, t
    );
  END LOOP;
END
$$;

CREATE INDEX IF NOT EXISTS idx_employees_ent_le_dept_status
  ON employees (enterprise_id, legal_entity_id, department_id, status);
CREATE INDEX IF NOT EXISTS idx_email_dispatch_ent_status
  ON email_dispatch_logs (enterprise_id, status, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_approval_requests_ent_status
  ON approval_requests (enterprise_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payroll_runs_ent_le_period
  ON payroll_runs (enterprise_id, legal_entity_id, period_year DESC, period_month DESC);
