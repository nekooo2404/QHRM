-- Migration 0007: Multi-Tenant OIDC Client Metadata, Scoped Actor Resolution & 4-Eyes Payroll Policy Flag
-- Zero-downtime additive columns on `enterprises` + tenant-scoped SECURITY DEFINER lookup.

ALTER TABLE enterprises
  ADD COLUMN IF NOT EXISTS oidc_issuer_url TEXT,
  ADD COLUMN IF NOT EXISTS oidc_client_id VARCHAR(128),
  ADD COLUMN IF NOT EXISTS oidc_jwks_url TEXT,
  ADD COLUMN IF NOT EXISTS oidc_client_secret_ref TEXT,
  ADD COLUMN IF NOT EXISTS hmac_secret_ref TEXT,
  ADD COLUMN IF NOT EXISTS payroll_four_eyes_enabled BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_employees_enterprise_sso_subject
  ON employees (enterprise_id, sso_subject)
  WHERE sso_subject IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_employees_enterprise_email_lower
  ON employees (enterprise_id, LOWER(email));

-- Scoped actor identity lookup: prevents cross-tenant email collision by binding strictly
-- to `enterprise_slug` (when provided) and prioritizing immutable Keycloak `sso_subject`.
CREATE OR REPLACE FUNCTION resolve_actor_identity_scoped(
  p_enterprise_slug TEXT,
  p_sso_subject TEXT,
  p_email TEXT
)
RETURNS TABLE (
  employee_id UUID,
  enterprise_id UUID,
  enterprise_slug VARCHAR(64),
  legal_entity_id UUID,
  department_id UUID,
  email VARCHAR(180),
  first_name VARCHAR(100),
  last_name VARCHAR(100),
  role VARCHAR(32),
  job_title VARCHAR(140),
  sso_subject VARCHAR(128)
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
    e.job_title,
    e.sso_subject
  FROM employees e
  JOIN enterprises ent ON ent.id = e.enterprise_id
  WHERE e.status = 'ACTIVE'
    AND (p_enterprise_slug IS NULL OR LOWER(ent.slug) = LOWER(p_enterprise_slug))
    AND (
      (p_sso_subject IS NOT NULL AND e.sso_subject = p_sso_subject)
      OR (p_email IS NOT NULL AND LOWER(e.email) = LOWER(p_email))
    )
  ORDER BY
    CASE WHEN p_sso_subject IS NOT NULL AND e.sso_subject = p_sso_subject THEN 0 ELSE 1 END,
    e.created_at ASC
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION resolve_actor_identity_scoped(TEXT, TEXT, TEXT) TO qhrm_app;
