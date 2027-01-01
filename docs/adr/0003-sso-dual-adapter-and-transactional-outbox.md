# 0003 — Dual-Adapter SSO Integration and Transactional Outbox

QHRM integrates with the Enterprise SSO control plane (`D:\hoapuiii\Code\SSO`) behind an explicit `SsoIntegrationPort` with two adapters selected by `SSO_MODE` (`live` | `local`). Outbound identity changes write to a PostgreSQL Transactional Outbox in the same transaction as employee mutations, and inbound sync uses version-guarded last-write-wins (`sourceVersion`) through a single `IdentityLifecycle` module.

## Considered Options

- **Direct synchronous HTTP calls to SSO on employee save**: rejected because SSO downtime or `429 Too Many Requests` throttling would break HR operations or leave QHRM and SSO inconsistent.
- **Live Keycloak/Vault required for local development**: rejected because it slows TDD and local UI iteration.

## Consequences

- `LiveSsoAdapter` speaks the exact SSO contract: Keycloak OIDC JWKS verification, `POST /api/v1/hrm/identity-events` signed with per-tenant `X-HRM-Signature` HMAC + `Idempotency-Key`, `POST /api/v1/hrm/entitlements/snapshot`, and `POST /api/v1/hrm/entitlements/access-requests`.
- `LocalDevSsoAdapter` mirrors the exact same contracts in-process for local development and automated testing.
- Expired Enterprises past their 7-day `Grace Period` enter automatic Read-Only mode, and unauthorized module actions return a structured `ENTITLEMENT_REQUIRED` payload so the UI opens a Guided Access Request dialog instead of a raw `403`.
