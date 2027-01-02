-- Migration 0013: Employee Identity Fields & Dependents Registry for Automated CCCD / Dependent OCR + Vault
-- Multi-Tenant Strict PostgreSQL RLS (ENABLE + FORCE ROW LEVEL SECURITY)

-- 1. Extend employees with official CCCD identity fields
ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS date_of_birth DATE,
  ADD COLUMN IF NOT EXISTS gender VARCHAR(16),
  ADD COLUMN IF NOT EXISTS permanent_address TEXT,
  ADD COLUMN IF NOT EXISTS national_id_issue_date DATE,
  ADD COLUMN IF NOT EXISTS national_id_issue_place VARCHAR(200);

-- 2. Create employee_dependents registry (PIT family deduction + Vault document link)
CREATE TABLE IF NOT EXISTS employee_dependents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  full_name VARCHAR(180) NOT NULL,
  date_of_birth DATE,
  gender VARCHAR(16),
  relationship VARCHAR(32) NOT NULL DEFAULT 'CHILD',
  national_id VARCHAR(32),
  birth_certificate_no VARCHAR(64),
  tax_code VARCHAR(32),
  deduction_start_month VARCHAR(7),
  deduction_end_month VARCHAR(7),
  vault_document_id UUID REFERENCES hr_documents(id) ON DELETE SET NULL,
  notes TEXT,
  created_by VARCHAR(180) NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_employee_dependents_emp
  ON employee_dependents (enterprise_id, employee_id, created_at DESC);

-- 3. Grant DML privileges to non-superuser application role qhrm_app
GRANT SELECT, INSERT, UPDATE, DELETE ON employee_dependents TO qhrm_app;

-- 4. Enable & Force Strict Multi-Tenant PostgreSQL RLS
ALTER TABLE employee_dependents ENABLE ROW LEVEL SECURITY;
ALTER TABLE employee_dependents FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_policy ON employee_dependents;
CREATE POLICY tenant_isolation_policy ON employee_dependents
  USING (enterprise_id = NULLIF(current_setting('app.current_enterprise_id', true), '')::uuid)
  WITH CHECK (enterprise_id = NULLIF(current_setting('app.current_enterprise_id', true), '')::uuid);
