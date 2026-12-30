# Employee Lifecycle Sync & Contract Expiry

Hybrid event-and-schedule loop synchronizing **Employee** identity with SSO **Core HRM** and alerting HR ahead of probation and **Employment Contract** expirations.

## Trigger

- **Event**: Employee created, core profile updated, transferred across **Legal Entities**, or terminated in QHrm; OR inbound identity event received from SSO **Core HRM**.
- **Schedule**: Daily at `08:00` (`Asia/Ho_Chi_Minh`) scanning contracts expiring in `30`, `15`, or `7` days.

## Automated Work (Push Right)

### Identity Sync Path (No Human Checkpoint on Happy Path)
1. On QHrm mutation: increments `sourceVersion`, writes an `HrmIdentityEventRequest` payload to the PostgreSQL **Transactional Outbox** in the same transaction.
2. Outbox worker signs payload with per-Enterprise HMAC (`X-HRM-Signature`), attaches `Idempotency-Key` and OAuth2 JWT (`SCOPE_hrm:sync`), and posts to SSO `/api/v1/hrm/identity-events`.
3. Retries transient failures respecting `Retry-After` (`429`) and exponential backoff; moves permanently failing items to `DLQ`.
4. On inbound SSO event: verifies HMAC + `Idempotency-Key`, applies version-guarded LWW (`incoming.sourceVersion > current.sourceVersion`) via `IdentityLifecycle`.

### Contract Expiry Path
1. Identifies active **Employment Contracts** and probation periods expiring within 30/15/7 days per **Legal Entity**.
2. Prepares renewal draft metadata (current contract type, tenure, next statutory contract type under Vietnam Labor Law).

## Checkpoint

- **Contract Expiry**: `ENTITY_HR_ADMIN` & `LINE_MANAGER` review expiring contracts brief and choose `Renew Contract` or `Initiate Offboarding`.
- **Sync DLQ**: `TENANT_ADMIN` / `ENTITY_HR_ADMIN` notified only if an outbox event reaches `DLQ`, with 1-click `Retry`.

## Brief

- Expiring contracts grouped by urgency (`≤7 days`, `≤15 days`, `≤30 days`) with **Employee**, **Legal Entity**, contract end date, and recommended next contract type.
- Outbox health badge (`Synced` / `Retrying` / `DLQ count`) with direct link to SSO Sync Monitor.
