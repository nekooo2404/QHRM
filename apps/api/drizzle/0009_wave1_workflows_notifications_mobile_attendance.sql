-- Migration 0009: Wave 1 — Dynamic Approval Workflows, Notification Hub, Mobile Geofence Attendance (No Selfie) & Shift Roster Matrix
-- Strictly enables + forces PostgreSQL RLS on all 6 new tenant tables and grants privileges to `qhrm_app`.

-- 1. Dynamic Multi-Level Approval Workflow Rules
CREATE TABLE IF NOT EXISTS approval_workflow_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID REFERENCES legal_entities(id) ON DELETE CASCADE,
  request_type VARCHAR(32) NOT NULL,
  name VARCHAR(160) NOT NULL,
  priority INTEGER NOT NULL DEFAULT 10,
  min_days_or_hours NUMERIC(6, 2),
  max_days_or_hours NUMERIC(6, 2),
  leave_category VARCHAR(32),
  steps_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by VARCHAR(180) NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_approval_workflow_rules_lookup
  ON approval_workflow_rules (enterprise_id, request_type, active, priority DESC);

-- 2. In-App Notification Hub
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  recipient_employee_id UUID REFERENCES employees(id) ON DELETE CASCADE,
  recipient_email VARCHAR(180) NOT NULL,
  category VARCHAR(32) NOT NULL DEFAULT 'SYSTEM',
  title VARCHAR(200) NOT NULL,
  body TEXT NOT NULL,
  action_url VARCHAR(255),
  resource_type VARCHAR(64),
  resource_id VARCHAR(128),
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_unread
  ON notifications (enterprise_id, recipient_email, is_read, created_at DESC);

-- 3. Per-Tenant Outbound Notification Channel Connectors (Zalo ZNS / Telegram / Slack / MS Teams)
CREATE TABLE IF NOT EXISTS notification_channel_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  channel_type VARCHAR(32) NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  endpoint_url TEXT,
  secret_token TEXT,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by VARCHAR(180) NOT NULL DEFAULT 'system',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (enterprise_id, channel_type)
);

-- 4. PWA Web Push Subscriptions
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  employee_id UUID REFERENCES employees(id) ON DELETE CASCADE,
  user_email VARCHAR(180) NOT NULL,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth_key TEXT NOT NULL,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (enterprise_id, endpoint)
);

-- 5. Work Locations for Mobile PWA Check-in (GPS Geofencing + Office IP Allowlist — NO Selfie)
CREATE TABLE IF NOT EXISTS work_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
  code VARCHAR(48) NOT NULL,
  name VARCHAR(160) NOT NULL,
  address TEXT,
  latitude NUMERIC(10, 7),
  longitude NUMERIC(10, 7),
  radius_meters INTEGER NOT NULL DEFAULT 150,
  allowed_ips_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  require_gps BOOLEAN NOT NULL DEFAULT TRUE,
  require_office_ip BOOLEAN NOT NULL DEFAULT FALSE,
  allow_out_of_zone_flagged BOOLEAN NOT NULL DEFAULT TRUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (enterprise_id, code)
);

CREATE INDEX IF NOT EXISTS idx_work_locations_entity_active
  ON work_locations (enterprise_id, legal_entity_id, active);

-- 6. Shift Roster Matrix (Daily Employee Shift & Work Location Assignment)
CREATE TABLE IF NOT EXISTS shift_roster_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  enterprise_id UUID NOT NULL REFERENCES enterprises(id) ON DELETE CASCADE,
  legal_entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  shift_id UUID NOT NULL REFERENCES work_shifts(id) ON DELETE CASCADE,
  work_location_id UUID REFERENCES work_locations(id) ON DELETE SET NULL,
  work_date DATE NOT NULL,
  note TEXT,
  assigned_by VARCHAR(180) NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (enterprise_id, employee_id, work_date)
);

CREATE INDEX IF NOT EXISTS idx_shift_roster_date_range
  ON shift_roster_assignments (enterprise_id, legal_entity_id, work_date);

-- 7. Additive zero-downtime columns on attendance_records (GPS/IP verification, NO Selfie)
ALTER TABLE attendance_records
  ADD COLUMN IF NOT EXISTS work_location_id UUID REFERENCES work_locations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS check_in_lat NUMERIC(10, 7),
  ADD COLUMN IF NOT EXISTS check_in_lng NUMERIC(10, 7),
  ADD COLUMN IF NOT EXISTS check_in_distance_m INTEGER,
  ADD COLUMN IF NOT EXISTS check_in_ip VARCHAR(64),
  ADD COLUMN IF NOT EXISTS check_out_lat NUMERIC(10, 7),
  ADD COLUMN IF NOT EXISTS check_out_lng NUMERIC(10, 7),
  ADD COLUMN IF NOT EXISTS check_out_distance_m INTEGER,
  ADD COLUMN IF NOT EXISTS check_out_ip VARCHAR(64),
  ADD COLUMN IF NOT EXISTS verification_status VARCHAR(32) NOT NULL DEFAULT 'VERIFIED',
  ADD COLUMN IF NOT EXISTS verification_reason TEXT,
  ADD COLUMN IF NOT EXISTS flagged_approved_by VARCHAR(180);

-- 8. Additive zero-downtime columns on approval_requests (Dynamic Workflow link + full step history)
ALTER TABLE approval_requests
  ADD COLUMN IF NOT EXISTS workflow_rule_id UUID REFERENCES approval_workflow_rules(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS decision_history_json JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Grant DML privileges to non-superuser runtime role `qhrm_app`
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  approval_workflow_rules,
  notifications,
  notification_channel_configs,
  push_subscriptions,
  work_locations,
  shift_roster_assignments
TO qhrm_app;

-- Enable & Force PostgreSQL Row-Level Security on all 6 new tenant tables
DO $$
DECLARE
  t TEXT;
  wave1_tenant_tables TEXT[] := ARRAY[
    'approval_workflow_rules',
    'notifications',
    'notification_channel_configs',
    'push_subscriptions',
    'work_locations',
    'shift_roster_assignments'
  ];
BEGIN
  FOREACH t IN ARRAY wave1_tenant_tables LOOP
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
