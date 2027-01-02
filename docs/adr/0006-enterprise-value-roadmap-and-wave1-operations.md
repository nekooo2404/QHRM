# ADR-0006: Enterprise Value Roadmap (Waves 1–4) & Wave 1 Operations Architecture

- **Status**: Accepted (2027-01-02)
- **Context**: Following `/grill-me` product & architecture alignment (Q1–Q15), QHRM expands from a solid Multi-Tenant Core HR / Attendance / Vietnam Payroll foundation into a high-retention Enterprise HRM platform packaged into 3 QTS SSO entitlement tiers (`Starter`, `Business`, `Enterprise`).

## Finalized Product Scope & Boundaries

1. **ICP & 3-Tier QTS SSO Entitlement Packaging**:
   - **Starter**: `CORE_HR`, `ATTENDANCE_LEAVE`, `PAYROLL`
   - **Business**: + `MOBILE_ATTENDANCE`, `LIFECYCLE_DOCS`, `WORKFLOW_NOTIFICATIONS`, `FLEX_PAYROLL`, `ANALYTICS`
   - **Enterprise**: + `MULTI_ENTITY`, `PERFORMANCE_KPI`, `HARDWARE_ADMS`, `AI_ASSISTANT`
   - *(Explicitly excluded per product decision: Recruitment / ATS Lite and public careers pages are out of scope.)*
2. **4-Wave Delivery Plan**:
   - **Wave 1 (Daily Operations & Retention)**: Dynamic Multi-Level Approval Workflow Engine, Multi-Channel Notification Hub (In-App Bell + PWA Web Push + real production SMTP `mail.qtsgroup.vn` + per-tenant Zalo ZNS / Telegram / MS Teams / Slack webhooks), Mobile PWA Attendance (**GPS Geofencing + Office IP Allowlist only — NO Selfie capture/photo storage**), Shift Roster Matrix, and Automated Missing Check-in/out Reminders.
   - **Wave 2 (HR, Accounting & Executive Deal Closers)**: Contract/Decision Template Engine + Built-in OTP e-Sign (SHA-256 Seal in Vault + `EContractProviderPort` seam), Cross-Department Onboarding/Offboarding Checklists & Expiry Alerts, No-code Safe AST Payroll Formula Engine + Salary Advance (50% accrued cap), Vietnam TT200/TT133 Accounting Journal Export, and Executive HR & Cost Analytics Dashboard.
   - **Wave 3 (Closed-Loop Performance)**: Monthly/Quarterly KPI & 60-day Probation Reviews feeding payroll bonus multipliers directly into `payroll_adjustments`.
   - **Wave 4 (Hardware & Sovereign AI)**: ADMS Hardware Attendance Sync (ZKTeco/Hikvision) + Provider-Agnostic OCR CCCD & Strict RBAC/RLS AI HR/Payroll Assistant (supporting local LAN Ollama/PaddleOCR and Cloud APIs with PII anonymization).

## Security & Architectural Invariants (Wave 1)

1. **Strict PostgreSQL RLS**: Every new tenant table (`approval_workflow_rules`, `notifications`, `notification_channel_configs`, `push_subscriptions`, `work_locations`, `shift_roster_assignments`) MUST enable and force RLS with `enterprise_id = NULLIF(current_setting('app.current_enterprise_id', true), '')::uuid` and grant DML privileges to `qhrm_app`.
2. **Zero Secrets in Git or API Responses**: Production SMTP credentials (`mail.qtsgroup.vn`) live exclusively in `/opt/qhrm/.env.prod` on the production host; per-tenant webhook tokens stored in `notification_channel_configs` are masked on read.
3. **No Selfie / Biometric Image Capture**: Mobile check-in verifies location strictly via configurable GPS Haversine radius and/or Office IP/CIDR allowlists, flagging out-of-zone check-ins (`FLAGGED_OUT_OF_ZONE`) for Manager/HR exception approval rather than capturing personal photos.
4. **Immutable Audit & Outbound Timeouts**: All workflow, notification channel, work location, roster, and exception-approval mutations append to `audit_logs`. All outbound webhook calls enforce `AbortSignal.timeout(8_000)`.
