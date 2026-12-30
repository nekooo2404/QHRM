export const TENANT_SCOPED_TABLES = [
  'legal_entities',
  'departments',
  'employees',
  'employment_contracts',
  'entity_transfers',
  'hr_documents',
  'work_shifts',
  'attendance_records',
  'attendance_confirmations',
  'leave_balances',
  'approval_requests',
  'statutory_policies',
  'payslip_password_policies',
  'payroll_runs',
  'payslips',
  'sso_outbox_events',
  'sso_access_requests',
  'email_dispatch_logs',
  'audit_logs',
] as const;

export const INITIAL_SCHEMA_SQL = `
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS enterprises (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(64) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  tax_code VARCHAR(32),
  governance_mode VARCHAR(32) NOT NULL DEFAULT 'SINGLE_APP_OWNER',
  subscription_state VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
  seat_limit INTEGER NOT NULL DEFAULT 100,
  expires_at TIMESTAMPTZ NOT NULL,
  grace_ends_at TIMESTAMPTZ NOT NULL,
  allowed_modules JSONB NOT NULL,
  allowed_email_domains JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS legal_entities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  code VARCHAR(32) NOT NULL,
  name VARCHAR(200) NOT NULL,
  tax_code VARCHAR(32) NOT NULL,
  address TEXT,
  region_code VARCHAR(8) NOT NULL DEFAULT 'I',
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (enterprise_id, code)
);

CREATE TABLE IF NOT EXISTS departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
  parent_id UUID,
  code VARCHAR(32) NOT NULL,
  name VARCHAR(160) NOT NULL,
  manager_employee_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (enterprise_id, legal_entity_id, code)
);

CREATE TABLE IF NOT EXISTS employees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id),
  department_id UUID REFERENCES departments(id),
  employee_code VARCHAR(48) NOT NULL,
  email VARCHAR(180) NOT NULL,
  first_name VARCHAR(100) NOT NULL,
  last_name VARCHAR(100) NOT NULL,
  job_title VARCHAR(140) NOT NULL,
  role VARCHAR(32) NOT NULL DEFAULT 'EMPLOYEE',
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
  hire_date DATE NOT NULL,
  dependents_count INTEGER NOT NULL DEFAULT 0,
  source_version INTEGER NOT NULL DEFAULT 1,
  national_id VARCHAR(32) NOT NULL DEFAULT '079290000000',
  phone VARCHAR(32) NOT NULL DEFAULT '0909000000',
  sso_subject VARCHAR(128),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (enterprise_id, employee_code),
  UNIQUE (enterprise_id, email)
);

CREATE TABLE IF NOT EXISTS employment_contracts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  contract_number VARCHAR(64) NOT NULL,
  contract_type VARCHAR(32) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE,
  base_salary_vnd BIGINT NOT NULL,
  insurance_salary_vnd BIGINT NOT NULL,
  taxable_allowance_vnd BIGINT NOT NULL DEFAULT 0,
  non_taxable_allowance_vnd BIGINT NOT NULL DEFAULT 0,
  prior_fixed_term_count INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (enterprise_id, contract_number)
);

CREATE TABLE IF NOT EXISTS entity_transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  from_legal_entity_id UUID NOT NULL REFERENCES legal_entities(id),
  to_legal_entity_id UUID NOT NULL REFERENCES legal_entities(id),
  effective_date DATE NOT NULL,
  reason TEXT NOT NULL,
  approved_by VARCHAR(180) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hr_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  category VARCHAR(48) NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  uploaded_by VARCHAR(180) NOT NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  algorithm VARCHAR(32) NOT NULL DEFAULT 'AES-256-GCM',
  iv_hex VARCHAR(64) NOT NULL,
  auth_tag_hex VARCHAR(64) NOT NULL,
  ciphertext_base64 TEXT NOT NULL,
  sha256 VARCHAR(64) NOT NULL,
  byte_length INTEGER NOT NULL,
  preview_summary TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS work_shifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id),
  code VARCHAR(32) NOT NULL,
  name VARCHAR(120) NOT NULL,
  start_time VARCHAR(8) NOT NULL,
  end_time VARCHAR(8) NOT NULL,
  break_minutes INTEGER NOT NULL DEFAULT 60,
  grace_minutes INTEGER NOT NULL DEFAULT 15,
  standard_hours NUMERIC(4,2) NOT NULL DEFAULT 8.00
);

CREATE TABLE IF NOT EXISTS attendance_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date DATE NOT NULL,
  shift_id UUID REFERENCES work_shifts(id),
  check_in_time VARCHAR(8),
  check_out_time VARCHAR(8),
  check_in_at TIMESTAMPTZ,
  check_out_at TIMESTAMPTZ,
  worked_hours NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  late_minutes INTEGER NOT NULL DEFAULT 0,
  early_leave_minutes INTEGER NOT NULL DEFAULT 0,
  ot_weekday_hours NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  ot_weekend_hours NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  ot_holiday_hours NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  ot_night_hours NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  status VARCHAR(24) NOT NULL DEFAULT 'PRESENT',
  note TEXT,
  updated_by VARCHAR(180),
  UNIQUE (enterprise_id, employee_id, work_date)
);

CREATE TABLE IF NOT EXISTS attendance_confirmations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  period VARCHAR(16) NOT NULL,
  worked_days NUMERIC(5,2) NOT NULL DEFAULT 22.00,
  late_minutes INTEGER NOT NULL DEFAULT 0,
  ot_hours NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  approved_early_late_count INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'PENDING_CONFIRMATION',
  email_sent_at TIMESTAMPTZ,
  confirmed_at TIMESTAMPTZ,
  claim_reason TEXT,
  UNIQUE (enterprise_id, employee_id, period)
);

CREATE TABLE IF NOT EXISTS leave_balances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  year INTEGER NOT NULL,
  entitled_days NUMERIC(5,2) NOT NULL DEFAULT 12.00,
  seniority_days NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  carried_over_days NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  used_days NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  pending_days NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  UNIQUE (enterprise_id, employee_id, year)
);

CREATE TABLE IF NOT EXISTS approval_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  request_type VARCHAR(32) NOT NULL,
  leave_category VARCHAR(32),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  days_or_hours NUMERIC(5,2) NOT NULL,
  reason TEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING_MANAGER',
  steps_json JSONB NOT NULL DEFAULT '["LINE_MANAGER"]'::jsonb,
  current_step_index INTEGER NOT NULL DEFAULT 0,
  manager_decided_by VARCHAR(180),
  hr_decided_by VARCHAR(180),
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS statutory_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  effective_from DATE NOT NULL,
  base_salary_cap_vnd BIGINT NOT NULL,
  regional_min_wage_vnd BIGINT NOT NULL,
  personal_deduction_vnd BIGINT NOT NULL,
  dependent_deduction_vnd BIGINT NOT NULL,
  employee_bhxh_rate NUMERIC(5,4) NOT NULL,
  employee_bhyt_rate NUMERIC(5,4) NOT NULL,
  employee_bhtn_rate NUMERIC(5,4) NOT NULL,
  employer_bhxh_rate NUMERIC(5,4) NOT NULL,
  employer_bhyt_rate NUMERIC(5,4) NOT NULL,
  employer_bhtn_rate NUMERIC(5,4) NOT NULL,
  employer_kpcd_rate NUMERIC(5,4) NOT NULL,
  tax_brackets_json JSONB NOT NULL,
  UNIQUE (enterprise_id, effective_from)
);

CREATE TABLE IF NOT EXISTS payslip_password_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL UNIQUE REFERENCES enterprises(id) ON DELETE CASCADE,
  rule VARCHAR(32) NOT NULL DEFAULT 'CCCD',
  custom_prefix VARCHAR(32),
  custom_hint TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payroll_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id),
  period_year INTEGER NOT NULL,
  period_month INTEGER NOT NULL,
  standard_work_days INTEGER NOT NULL DEFAULT 22,
  policy_id UUID NOT NULL REFERENCES statutory_policies(id),
  policy_effective_from DATE NOT NULL DEFAULT '2024-07-01',
  status VARCHAR(24) NOT NULL DEFAULT 'DRAFT',
  total_gross_vnd BIGINT NOT NULL DEFAULT 0,
  total_net_vnd BIGINT NOT NULL DEFAULT 0,
  total_employer_cost_vnd BIGINT NOT NULL DEFAULT 0,
  previous_net_vnd BIGINT NOT NULL DEFAULT 0,
  locked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (enterprise_id, legal_entity_id, period_year, period_month)
);

CREATE TABLE IF NOT EXISTS payslips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id),
  payroll_run_id UUID NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES employees(id),
  worked_days NUMERIC(5,2) NOT NULL,
  paid_leave_days NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  base_salary_vnd BIGINT NOT NULL,
  prorated_salary_vnd BIGINT NOT NULL,
  overtime_pay_vnd BIGINT NOT NULL DEFAULT 0,
  taxable_allowance_vnd BIGINT NOT NULL DEFAULT 0,
  non_taxable_allowance_vnd BIGINT NOT NULL DEFAULT 0,
  gross_income_vnd BIGINT NOT NULL,
  employee_bhxh_vnd BIGINT NOT NULL,
  employee_bhyt_vnd BIGINT NOT NULL,
  employee_bhtn_vnd BIGINT NOT NULL,
  employer_insurance_vnd BIGINT NOT NULL,
  taxable_income_vnd BIGINT NOT NULL,
  pit_vnd BIGINT NOT NULL,
  net_pay_vnd BIGINT NOT NULL,
  snapshot_json JSONB NOT NULL,
  UNIQUE (enterprise_id, payroll_run_id, employee_id)
);

CREATE TABLE IF NOT EXISTS sso_outbox_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  tenant_slug VARCHAR(64) NOT NULL,
  operation_id VARCHAR(128) NOT NULL UNIQUE,
  employee_code VARCHAR(48) NOT NULL,
  source_version INTEGER NOT NULL,
  event_type VARCHAR(32) NOT NULL,
  payload_json JSONB NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_retry_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS sso_access_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  requester_email VARCHAR(180) NOT NULL,
  module_code VARCHAR(48) NOT NULL,
  action VARCHAR(120) NOT NULL,
  reason TEXT NOT NULL,
  route_to VARCHAR(32) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'SUBMITTED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS email_dispatch_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  email_type VARCHAR(32) NOT NULL,
  recipient_email VARCHAR(180) NOT NULL,
  subject TEXT NOT NULL,
  body_text TEXT NOT NULL,
  attachment_file_name VARCHAR(255),
  password_hint TEXT,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  actor_email VARCHAR(180) NOT NULL,
  actor_role VARCHAR(32) NOT NULL,
  action VARCHAR(120) NOT NULL,
  resource_type VARCHAR(64) NOT NULL,
  resource_id VARCHAR(128),
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Idempotent forward-upgrade column guards so pre-existing databases safely receive new columns
ALTER TABLE employees ADD COLUMN IF NOT EXISTS national_id VARCHAR(32) NOT NULL DEFAULT '079290000000';
ALTER TABLE employees ADD COLUMN IF NOT EXISTS phone VARCHAR(32) NOT NULL DEFAULT '0909000000';
ALTER TABLE employment_contracts ADD COLUMN IF NOT EXISTS prior_fixed_term_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS check_in_time VARCHAR(8);
ALTER TABLE attendance_records ADD COLUMN IF NOT EXISTS check_out_time VARCHAR(8);
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS steps_json JSONB NOT NULL DEFAULT '["LINE_MANAGER"]'::jsonb;
ALTER TABLE approval_requests ADD COLUMN IF NOT EXISTS current_step_index INTEGER NOT NULL DEFAULT 0;
ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS policy_effective_from DATE NOT NULL DEFAULT '2024-07-01';
ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS previous_net_vnd BIGINT NOT NULL DEFAULT 0;

-- Narrow SECURITY DEFINER identity resolver so the runtime non-superuser role (qhrm_app)
-- can resolve an authenticated email/subject to its Enterprise BEFORE entering RLS-scoped transactions,
-- without ever granting qhrm_app BYPASSRLS privileges.
CREATE OR REPLACE FUNCTION resolve_actor_identity(p_email TEXT)
RETURNS TABLE (
  employee_id UUID,
  enterprise_id UUID,
  enterprise_slug VARCHAR,
  legal_entity_id UUID,
  department_id UUID,
  email VARCHAR,
  first_name VARCHAR,
  last_name VARCHAR,
  role VARCHAR,
  job_title VARCHAR
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    e.id AS employee_id,
    e.enterprise_id,
    ent.slug AS enterprise_slug,
    e.legal_entity_id,
    e.department_id,
    e.email,
    e.first_name,
    e.last_name,
    e.role,
    e.job_title
  FROM employees e
  JOIN enterprises ent ON ent.id = e.enterprise_id
  WHERE LOWER(e.email) = LOWER(p_email)
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION list_local_demo_personas()
RETURNS TABLE (
  email VARCHAR,
  first_name VARCHAR,
  last_name VARCHAR,
  role VARCHAR,
  job_title VARCHAR,
  enterprise_id UUID,
  enterprise_name VARCHAR,
  legal_entity_id UUID
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    e.email,
    e.first_name,
    e.last_name,
    e.role,
    e.job_title,
    ent.id AS enterprise_id,
    ent.name AS enterprise_name,
    e.legal_entity_id
  FROM employees e
  JOIN enterprises ent ON ent.id = e.enterprise_id
  WHERE LOWER(e.email) IN (
    'owner@qtsgroup.vn',
    'hr@qtstech.vn',
    'payroll@qtstech.vn',
    'nam.le@qtstech.vn',
    'linh.pham@qtstech.vn',
    'founder@saigoncoffee.vn'
  )
  ORDER BY ent.slug, e.employee_code;
$$;
`;

export function buildRlsPolicySql(): string {
  const statements: string[] = [
    `GRANT USAGE ON SCHEMA public TO qhrm_app;`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO qhrm_app;`,
    `GRANT EXECUTE ON FUNCTION resolve_actor_identity(TEXT) TO qhrm_app;`,
    `GRANT EXECUTE ON FUNCTION list_local_demo_personas() TO qhrm_app;`,
  ];

  for (const table of TENANT_SCOPED_TABLES) {
    statements.push(`
ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;
ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ${table}_enterprise_isolation ON ${table};
CREATE POLICY ${table}_enterprise_isolation ON ${table}
  USING (enterprise_id = NULLIF(current_setting('app.current_enterprise_id', true), '')::uuid)
  WITH CHECK (enterprise_id = NULLIF(current_setting('app.current_enterprise_id', true), '')::uuid);
`);
  }

  return statements.join('\n');
}
