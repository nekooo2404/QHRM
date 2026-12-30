# 0001 — Hybrid Enterprise/LegalEntity Multi-Tenancy with PostgreSQL RLS

QHrm uses a shared PostgreSQL schema with mandatory Row-Level Security (RLS) keyed by `enterprise_id`, while modeling subsidiaries and branches as `LegalEntity` records scoped inside each `Enterprise`. This supports both SaaS multi-enterprise isolation and holding-company multi-entity operations without schema-per-tenant migration overhead.

## Considered Options

- **Application-level `WHERE enterprise_id = ?` only**: rejected because a single omitted filter leaks data across Enterprises.
- **Schema-per-Enterprise**: rejected because running Drizzle migrations and pooling connections across many Enterprises adds operational complexity without stronger guarantees than RLS + non-superuser DB role.

## Consequences

- Every application request executes inside a `TenantContext` (`AsyncLocalStorage`) that runs `SET LOCAL app.current_enterprise_id = <uuid>` at transaction start.
- Integration tests must run against a real PostgreSQL instance using a non-superuser role (`qhrm_app`) so RLS policies are genuinely enforced and proven in CI.
- Cross-entity reporting and `EntityTransfer` operate strictly within a single `Enterprise` boundary.
