-- Migration 0010: Wave 2 — Lifecycle Document Templates, Built-in OTP e-Sign Vault Seal, Onboarding/Offboarding Checklists,
-- No-code Safe AST Payroll Formulas & Salary Advances
-- Strictly enables + forces PostgreSQL RLS on all 6 new tenant tables and grants privileges to `qhrm_app`.

-- 1. Contract & Decision Document Templates
CREATE TABLE IF NOT EXISTS document_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID REFERENCES legal_entities(id) ON DELETE CASCADE,
  code VARCHAR(48) NOT NULL,
  name VARCHAR(160) NOT NULL,
  category VARCHAR(40) NOT NULL,
  body_template TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by VARCHAR(180) NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (enterprise_id, code)
);

-- 2. Built-in OTP e-Sign Envelopes (sealed with SHA-256 into encrypted Vault `hr_documents`)
CREATE TABLE IF NOT EXISTS esign_envelopes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  template_id UUID REFERENCES document_templates(id) ON DELETE SET NULL,
  document_title VARCHAR(200) NOT NULL,
  category VARCHAR(40) NOT NULL,
  rendered_body TEXT NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'PENDING_EMPLOYEE_OTP',
  provider_code VARCHAR(24) NOT NULL DEFAULT 'INTERNAL_OTP',
  sha256_hash VARCHAR(64),
  vault_document_id UUID REFERENCES hr_documents(id) ON DELETE SET NULL,
  employee_otp_hash VARCHAR(128),
  employee_otp_expires_at TIMESTAMPTZ,
  employee_signed_at TIMESTAMPTZ,
  employee_signed_ip VARCHAR(64),
  employer_signer_email VARCHAR(180),
  employer_otp_hash VARCHAR(128),
  employer_otp_expires_at TIMESTAMPTZ,
  employer_signed_at TIMESTAMPTZ,
  employer_signed_ip VARCHAR(64),
  audit_trail_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by VARCHAR(180) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_esign_envelopes_employee_status
  ON esign_envelopes (enterprise_id, employee_id, status, created_at DESC);

-- 3. Onboarding & Offboarding Cross-Department Checklists
CREATE TABLE IF NOT EXISTS lifecycle_checklists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  checklist_type VARCHAR(24) NOT NULL,
  title VARCHAR(200) NOT NULL,
  target_date DATE NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN',
  created_by VARCHAR(180) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS lifecycle_checklist_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  checklist_id UUID NOT NULL REFERENCES lifecycle_checklists(id) ON DELETE CASCADE,
  owner_team VARCHAR(24) NOT NULL,
  title VARCHAR(200) NOT NULL,
  description TEXT,
  due_date DATE,
  status VARCHAR(24) NOT NULL DEFAULT 'TODO',
  completed_by VARCHAR(180),
  completed_at TIMESTAMPTZ,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_lifecycle_tasks_checklist
  ON lifecycle_checklist_tasks (enterprise_id, checklist_id, sort_order);

-- 4. No-code Safe AST Payroll Formula Components
CREATE TABLE IF NOT EXISTS payroll_formula_components (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID REFERENCES legal_entities(id) ON DELETE CASCADE,
  code VARCHAR(48) NOT NULL,
  name VARCHAR(160) NOT NULL,
  direction VARCHAR(16) NOT NULL DEFAULT 'ADDITION',
  tax_treatment VARCHAR(16) NOT NULL DEFAULT 'TAXABLE',
  expression TEXT NOT NULL,
  description TEXT,
  priority INTEGER NOT NULL DEFAULT 10,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by VARCHAR(180) NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (enterprise_id, code)
);

-- 5. Salary Advances (with accrued cap & automatic payroll deduction link)
CREATE TABLE IF NOT EXISTS salary_advances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  period_year INTEGER NOT NULL,
  period_month INTEGER NOT NULL,
  requested_amount_vnd BIGINT NOT NULL,
  max_eligible_vnd BIGINT NOT NULL,
  accrued_ratio_pct INTEGER NOT NULL DEFAULT 50,
  reason TEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  decided_by VARCHAR(180),
  decided_at TIMESTAMPTZ,
  rejection_reason TEXT,
  payroll_adjustment_id UUID REFERENCES payroll_adjustments(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_salary_advances_period
  ON salary_advances (enterprise_id, period_year, period_month, employee_id);

-- Grant DML privileges to non-superuser runtime role `qhrm_app`
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  document_templates,
  esign_envelopes,
  lifecycle_checklists,
  lifecycle_checklist_tasks,
  payroll_formula_components,
  salary_advances
TO qhrm_app;

-- Enable & Force PostgreSQL Row-Level Security on all 6 new tenant tables
DO $$
DECLARE
  t TEXT;
  wave2_tenant_tables TEXT[] := ARRAY[
    'document_templates',
    'esign_envelopes',
    'lifecycle_checklists',
    'lifecycle_checklist_tasks',
    'payroll_formula_components',
    'salary_advances'
  ];
BEGIN
  FOREACH t IN ARRAY wave2_tenant_tables LOOP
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
