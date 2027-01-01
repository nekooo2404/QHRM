-- Migration 0006: Phase B — 100% Self-Service Enterprise Operations
-- Adds:
--   1. Org master-data unique constraints (legal_entities, departments)
--   2. 4-zone Vietnam regional minimum wages (Nghị định 74/2024/NĐ-CP) on statutory_policies
--   3. attendance_periods (real monthly attendance aggregation, lock/close, reopen with audit)
--   4. paid_leave_days on attendance_confirmations
--   5. payroll_adjustments (bonuses, retro pay, commissions, advance recovery, deductions)
--   6. Adjustment breakdown columns on payslips
--   7. ENABLE + FORCE ROW LEVEL SECURITY + qhrm_app grants on all new tenant tables

-- 1. Unique constraints for org master data
CREATE UNIQUE INDEX IF NOT EXISTS uq_legal_entities_enterprise_code
  ON legal_entities (enterprise_id, code);

CREATE UNIQUE INDEX IF NOT EXISTS uq_departments_enterprise_entity_code
  ON departments (enterprise_id, legal_entity_id, code);

-- 2. 4-zone regional minimum wages & decree notes on statutory_policies
ALTER TABLE statutory_policies
  ADD COLUMN IF NOT EXISTS regional_min_wage_zone_1_vnd BIGINT NOT NULL DEFAULT 4960000,
  ADD COLUMN IF NOT EXISTS regional_min_wage_zone_2_vnd BIGINT NOT NULL DEFAULT 4410000,
  ADD COLUMN IF NOT EXISTS regional_min_wage_zone_3_vnd BIGINT NOT NULL DEFAULT 3860000,
  ADD COLUMN IF NOT EXISTS regional_min_wage_zone_4_vnd BIGINT NOT NULL DEFAULT 3450000,
  ADD COLUMN IF NOT EXISTS notes TEXT;

UPDATE statutory_policies
SET regional_min_wage_zone_1_vnd = regional_min_wage_vnd
WHERE regional_min_wage_zone_1_vnd = 4960000
  AND regional_min_wage_vnd IS NOT NULL
  AND regional_min_wage_vnd > 0;

-- 3. Monthly attendance periods table (OPEN -> CLOSED -> REOPENED)
CREATE TABLE IF NOT EXISTS attendance_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
  period VARCHAR(16) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN',
  standard_work_days INTEGER NOT NULL DEFAULT 22,
  aggregated_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  closed_by VARCHAR(180),
  reopened_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_periods_enterprise_entity_period
  ON attendance_periods (enterprise_id, legal_entity_id, period);

-- 4. Paid leave days on attendance_confirmations for accurate payroll transfer
ALTER TABLE attendance_confirmations
  ADD COLUMN IF NOT EXISTS paid_leave_days NUMERIC(5, 2) NOT NULL DEFAULT 0.00;

-- 5. Payroll adjustments table (bonuses, retro pay, commissions, deductions)
CREATE TABLE IF NOT EXISTS payroll_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  period_year INTEGER NOT NULL,
  period_month INTEGER NOT NULL,
  adjustment_type VARCHAR(32) NOT NULL,
  direction VARCHAR(16) NOT NULL,
  tax_treatment VARCHAR(16) NOT NULL DEFAULT 'TAXABLE',
  amount_vnd BIGINT NOT NULL,
  reason TEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  applied_payroll_run_id UUID REFERENCES payroll_runs(id) ON DELETE SET NULL,
  created_by VARCHAR(180) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payroll_adjustments_period
  ON payroll_adjustments (enterprise_id, legal_entity_id, period_year, period_month, status);

-- 6. Transparent adjustment breakdown columns on payslips
ALTER TABLE payslips
  ADD COLUMN IF NOT EXISTS taxable_adjustment_vnd BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS non_taxable_adjustment_vnd BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deduction_adjustment_vnd BIGINT NOT NULL DEFAULT 0;

-- 7. Mandatory Multi-Tenant PostgreSQL RLS + qhrm_app privileges on all new tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['attendance_periods', 'payroll_adjustments']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%I ON %I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_%I ON %I
         USING (enterprise_id::text = NULLIF(current_setting(''app.current_enterprise_id'', true), ''''))
         WITH CHECK (enterprise_id::text = NULLIF(current_setting(''app.current_enterprise_id'', true), ''''))',
      tbl,
      tbl
    );
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE attendance_periods TO qhrm_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE payroll_adjustments TO qhrm_app;
