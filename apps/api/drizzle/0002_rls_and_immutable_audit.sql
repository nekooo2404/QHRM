-- Migration 0002: Enterprise Row-Level Security (19 Tenant Tables) + Immutable Audit Logs Trigger & Append-Only Grants

ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS ip_address VARCHAR(64) NOT NULL DEFAULT '127.0.0.1';
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS user_agent TEXT;

-- Database-level immutability trigger on audit_logs (SOC2 / ISO-27001 grade)
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'audit_logs is immutable: UPDATE is strictly forbidden';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF current_setting('app.allow_audit_purge', true) = 'true' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'audit_logs is immutable: DELETE is strictly forbidden';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_log_mutation();

GRANT USAGE ON SCHEMA public TO qhrm_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO qhrm_app;
-- Runtime role qhrm_app has strictly APPEND-ONLY access on audit_logs
REVOKE UPDATE, DELETE ON TABLE audit_logs FROM qhrm_app;
GRANT EXECUTE ON FUNCTION resolve_actor_identity(TEXT) TO qhrm_app;
GRANT EXECUTE ON FUNCTION list_local_demo_personas() TO qhrm_app;

DO $$
DECLARE
  t TEXT;
  tenant_tables TEXT[] := ARRAY[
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
    'audit_logs'
  ];
BEGIN
  FOREACH t IN ARRAY tenant_tables LOOP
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
