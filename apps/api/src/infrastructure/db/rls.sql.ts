/**
 * Authoritative list of all tenant-scoped PostgreSQL tables protected by
 * ENABLE + FORCE ROW LEVEL SECURITY (`enterprise_id = current_setting('app.current_enterprise_id')`).
 * DDL & migrations live exclusively in versioned SQL files under `apps/api/drizzle/`.
 */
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
  'sso_inbound_idempotency',
  'vn_public_holidays',
  'attendance_periods',
  'payroll_adjustments',
  'rbac_roles',
  'employee_role_assignments',
  'approval_delegations',
  'approval_workflow_rules',
  'notifications',
  'notification_channel_configs',
  'push_subscriptions',
  'work_locations',
  'shift_roster_assignments',
] as const;
