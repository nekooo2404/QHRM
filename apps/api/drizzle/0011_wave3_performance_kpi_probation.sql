-- Wave 3: Closed-Loop Performance Reviews (KPI) & 60-Day Probation Reviews
-- Multi-Tenant Strict PostgreSQL RLS (ENABLE + FORCE ROW LEVEL SECURITY)

CREATE TABLE IF NOT EXISTS kpi_cycles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID REFERENCES legal_entities(id) ON DELETE CASCADE,
  code VARCHAR(40) NOT NULL,
  name VARCHAR(160) NOT NULL,
  cycle_type VARCHAR(24) NOT NULL DEFAULT 'QUARTERLY',
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  payout_period_year INTEGER NOT NULL,
  payout_period_month INTEGER NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN',
  default_bonus_base_pct NUMERIC(6,2) NOT NULL DEFAULT 15.00,
  grade_multipliers_json JSONB NOT NULL DEFAULT '{"S":1.5,"A":1.2,"B":1.0,"C":0.5,"D":0}'::jsonb,
  created_by VARCHAR(180) NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (enterprise_id, code)
);

CREATE TABLE IF NOT EXISTS kpi_evaluations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
  cycle_id UUID NOT NULL REFERENCES kpi_cycles(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  reviewer_employee_id UUID REFERENCES employees(id) ON DELETE SET NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING_SELF',
  self_score NUMERIC(5,2),
  manager_score NUMERIC(5,2),
  final_score NUMERIC(5,2),
  grade VARCHAR(4),
  bonus_multiplier NUMERIC(4,2),
  recommended_bonus_vnd BIGINT NOT NULL DEFAULT 0,
  approved_bonus_vnd BIGINT NOT NULL DEFAULT 0,
  self_comment TEXT,
  manager_comment TEXT,
  payroll_adjustment_id UUID REFERENCES payroll_adjustments(id) ON DELETE SET NULL,
  synced_to_payroll_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (enterprise_id, cycle_id, employee_id)
);

CREATE INDEX IF NOT EXISTS idx_kpi_evaluations_cycle_emp
  ON kpi_evaluations (enterprise_id, cycle_id, status);

CREATE TABLE IF NOT EXISTS kpi_evaluation_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  evaluation_id UUID NOT NULL REFERENCES kpi_evaluations(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL,
  metric_unit VARCHAR(40) NOT NULL DEFAULT '%',
  target_value VARCHAR(100) NOT NULL,
  actual_value VARCHAR(100),
  weight_pct INTEGER NOT NULL,
  self_score NUMERIC(5,2),
  manager_score NUMERIC(5,2),
  evidence_note TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_kpi_eval_items_eval
  ON kpi_evaluation_items (enterprise_id, evaluation_id, sort_order);

CREATE TABLE IF NOT EXISTS probation_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  probation_contract_id UUID REFERENCES employment_contracts(id) ON DELETE SET NULL,
  probation_start_date DATE NOT NULL,
  probation_end_date DATE NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING_SELF',
  criteria_scores_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  overall_score_pct NUMERIC(5,2),
  self_reflection TEXT,
  manager_feedback TEXT,
  recommendation VARCHAR(32),
  proposed_contract_type VARCHAR(32),
  proposed_base_salary_vnd BIGINT,
  proposed_insurance_salary_vnd BIGINT,
  renewed_contract_id UUID REFERENCES employment_contracts(id) ON DELETE SET NULL,
  issued_esign_envelope_id UUID REFERENCES esign_envelopes(id) ON DELETE SET NULL,
  spawned_checklist_id UUID REFERENCES lifecycle_checklists(id) ON DELETE SET NULL,
  decided_by VARCHAR(180),
  decided_at TIMESTAMPTZ,
  created_by VARCHAR(180) NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_probation_reviews_emp_status
  ON probation_reviews (enterprise_id, employee_id, status);

-- Grant DML privileges to non-superuser application role qhrm_app
GRANT SELECT, INSERT, UPDATE, DELETE ON
  kpi_cycles,
  kpi_evaluations,
  kpi_evaluation_items,
  probation_reviews
TO qhrm_app;

-- Enable & Force Strict Multi-Tenant PostgreSQL RLS
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'kpi_cycles',
    'kpi_evaluations',
    'kpi_evaluation_items',
    'probation_reviews'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', tbl || '_enterprise_isolation', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (enterprise_id = NULLIF(current_setting(''app.current_enterprise_id'', true), '''')::uuid) WITH CHECK (enterprise_id = NULLIF(current_setting(''app.current_enterprise_id'', true), '''')::uuid)',
      tbl || '_enterprise_isolation',
      tbl
    );
  END LOOP;
END $$;
