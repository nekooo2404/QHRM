# ADR-0005: Multi-Tenant QHRM ↔ QTS SSO Integration, Unified Login & Hybrid RBAC

- **Status**: Accepted
- **Date**: 2027-01-02
- **Applies to**: `d:\Projects\QHRM` & `D:\Projects\SSO`

## 1. Context & Settled Architecture Decisions (Q1–Q14)

1. **Single Shared Domain + Minimal Login (Q1, Q8)**:
   - QHRM runs on a single shared production domain (`https://hrm.qtsgroup.vn`) isolating all Enterprises via PostgreSQL RLS (`qhrm_app` + `SET LOCAL app.current_enterprise_id`).
   - QHRM `/login` keeps its minimalist single-button UI (*"Đăng nhập bằng tài khoản công ty →"*).
   - Multi-tenant routing delegates unknown sessions to QTS SSO's unified 3-row portal (`https://sso.qtsgroup.vn/?continue_app=hrm`), which supports both Enterprise Email Domain Discovery and manual Unit Slug entry for SMEs using public email providers (`@gmail.com`). Once authenticated (or if an SSO session already exists), SSO redirects back to `https://hrm.qtsgroup.vn/api/auth/login?tenant=<slug>` (strictly validated against `applications.fqdn`).
   - Returning browsers with `qhrm_last_tenant` or launches from SSO Workspace Hub route directly to `/realms/<slug>/protocol/openid-connect/auth`.

2. **Split-Ownership Boundary (Q2, Q3, Q4, Q9, Q10, Q11)**:
   - **QHRM is the sole Source of Truth for Employee Lifecycle** for tenants with product `hrm` enabled: create, update, transfer, and offboard happen in QHRM and replicate to SSO via Transactional Outbox (`USER_CREATED`, `USER_UPDATED`, `USER_DISABLED`, `USER_ENABLED`).
   - **SSO is the sole Source of Truth for Identity Security, Commercial Entitlements & Top-Level Ownership**: MFA, passwords, session revocation, Legal Hold, billing/seats/modules, `Company Owner`, and `App Admin`.
   - When a tenant enables `hrm` in SSO, `PeoplePage` switches HR profile creation/editing to read-only with a direct *"Quản lý nhân sự tại QHRM ↗"* link while preserving all security controls.
   - **Zero-Touch Provisioning**: Enabling `hrm` for a tenant in SSO pushes tenant metadata + OIDC client config + Company Owner to QHRM (`POST /api/v1/internal/sso/tenants/provision`), and entitlement/owner changes push instantaneously (`POST /api/v1/internal/sso/entitlements-push`) backed by a 5-minute background reconciliation loop.
   - **Claim/Link Protection**: QHRM may link/update pre-existing `LOCAL` SSO identities matched by `(tenant_id, email)`, but SSO unconditionally blocks QHRM from locking/deleting any `Company Owner`, `LAST_ADMIN`, or `LEGAL_HOLD` identity.
   - **Onboarding Credentials**: Default to Keycloak activation email; QHRM Employee 360° exposes *"Gửi lại email kích hoạt"* and one-time *"Cấp mật khẩu tạm"* proxied securely to SSO without storing passwords in QHRM.
   - **Company Owner Handoff**: When SSO transfers `Company Owner` from A → B, B automatically receives `TENANT_ADMIN` via JWT claims/push, while A retains full historical HR/payroll records and is automatically demoted from Company Owner privileges.

3. **Hybrid RBAC, Multi-Scope & Governance (Q5, Q6, Q7, Q12, Q13)**:
   - **5 Built-in Role Templates** (*Chủ doanh nghiệp*, *Quản trị HR*, *Chuyên viên C&B*, *Trưởng bộ phận*, *Nhân viên*) + **Custom Roles** per Enterprise.
   - **Multi-Role & Multi-Scope Assignments**: One employee may hold multiple `(role, scope)` bindings (`ENTERPRISE`, `LEGAL_ENTITIES[]`, `DEPARTMENT_SUBTREE`, `SELF`). Effective access is the **Scoped Union** (permissions of each role apply strictly within that binding's scope—never cross-bleeding scopes).
   - **Recursive Department Subtree**: Department/Division Managers automatically oversee all descendant departments (`departments.parent_id` recursive traversal).
   - **Time-Bounded Approval Delegation**: Temporary delegation (`starts_at` → `ends_at`) grants only approval actions within the delegator's department scope (never payroll/PII/admin) and auto-expires.
   - **Company Owner vs App Admin**: Both map to enterprise-wide `TENANT_ADMIN`, except only `Company Owner` may toggle 4-Eyes Payroll Lock policy, modify App Admin assignments, and cannot be demoted by an App Admin.
   - **Configurable 4-Eyes Payroll Lock**: Off by default for SMEs; toggleable per Enterprise (`enterprises.payroll_four_eyes_enabled`) to enforce `calculated_by !== locked_by`.
   - **PII & Compensation Masking**: `LINE_MANAGER` views mask `nationalId`, `bankAccountNumber`, salary, contracts, and encrypted HR documents, exposing only team operational fields.

## 2. Implementation Phases

- **Phase 1 (P0)**: Contract unification (`EMPLOYEE_*` → `USER_*`, Platform OAuth2 `hrm:sync`, `SiloEntitlementSnapshotResponse` ACL, 4 internal SSO endpoints), Multi-Tenant OIDC & Multi-Issuer JWKS, Zero-Touch Provisioning, JWT Owner/AppAdmin claims, SSO `PeoplePage` HRM read-only guard, and `HrmSyncService` safe `LOCAL` identity linking.
- **Phase 2 (P1)**: Hybrid RBAC schema (`roles`, `employee_role_assignments`, `approval_delegations`), Scoped Union policy engine + recursive department subtree, centralized QHRM `/settings` Roles & Permissions UI, and streamlined SSO `PermissionInspectorSheet`.
- **Phase 3 (P2)**: Configurable 4-Eyes Payroll Lock, strict `LINE_MANAGER` PII masking, and live SSO account status + activation/temp-password controls in QHRM Employee 360°.
