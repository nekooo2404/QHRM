-- Migration 0008: Hybrid RBAC (Built-in Templates + Custom Roles), Multi-Scope Assignments & Time-Bounded Approval Delegations
-- Strictly enables + forces PostgreSQL RLS on all 3 new tenant tables and grants privileges to `qhrm_app`.

CREATE TABLE IF NOT EXISTS rbac_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  code VARCHAR(64) NOT NULL,
  name VARCHAR(140) NOT NULL,
  description TEXT,
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  base_role VARCHAR(32) NOT NULL DEFAULT 'EMPLOYEE',
  permissions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (enterprise_id, code)
);

CREATE TABLE IF NOT EXISTS employee_role_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES rbac_roles(id) ON DELETE CASCADE,
  scope_type VARCHAR(32) NOT NULL DEFAULT 'SELF',
  legal_entity_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
  assigned_by VARCHAR(180) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_emp_role_assign_enterprise_employee
  ON employee_role_assignments (enterprise_id, employee_id);

CREATE TABLE IF NOT EXISTS approval_delegations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  delegator_employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  delegate_employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
  starts_at DATE NOT NULL,
  ends_at DATE NOT NULL,
  reason TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_at >= starts_at)
);

CREATE INDEX IF NOT EXISTS idx_approval_delegations_active_delegate
  ON approval_delegations (enterprise_id, delegate_employee_id, active, starts_at, ends_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE rbac_roles, employee_role_assignments, approval_delegations TO qhrm_app;

DO $$
DECLARE
  t TEXT;
  new_tenant_tables TEXT[] := ARRAY[
    'rbac_roles',
    'employee_role_assignments',
    'approval_delegations'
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
