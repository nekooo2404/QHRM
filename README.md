# QHRM — Multi-Tenant Enterprise HRM

Web application HRM Multi-Tenant (SaaS + Tập đoàn đa Pháp nhân) thiết kế theo **Clean Architecture + DDD + TDD**, tích hợp trực tiếp với **Enterprise SSO Control Plane** (`D:\hoapuiii\Code\SSO`) và tuân thủ **Luật Lao động Việt Nam**.

## Kiến trúc Monorepo

- `GLOSSARY.md` — Ngôn ngữ miền chuẩn hóa đồng bộ với `SSO/GLOSSARY.md`
- `docs/adr/` — 4 Architecture Decision Records (Hybrid RLS, Modular Monolith, SSO Dual-Adapter & Outbox, Effective-Dated VN Payroll)
- `workflows/` — 4 đặc tả quy trình HR định kỳ theo `/loop-me` (`monthly-attendance-close`, `monthly-payroll-run`, `leave-ot-approval`, `employee-lifecycle-sync`)
- `packages/shared` — Hợp đồng kiểu dữ liệu dùng chung (`SystemRole`, `EntitlementSnapshot`, `HrmIdentityEventPayload`, `GuidedAccessRequestError`)
- `apps/api` — NestJS Modular Monolith với 4 Bounded Contexts (`iam`, `core-hr`, `attendance-leave`, `payroll`), Drizzle ORM + PostgreSQL Row-Level Security (`rls.sql.ts`) và bộ test Vitest TDD
- `apps/web` — Next.js 15 App Router + Tailwind CSS v4 + Framer Motion (Apple HIG Source List Sidebar, Translucent Chrome, Guided Access Request Modal, Printable Vietnam Payslip Sheet)

## Chạy nhanh (Local Dev)

```bash
# 1. Cài đặt & build gói dùng chung
npm install
npm --workspace=@qhrm/shared run build

# 2. Chạy bộ test TDD (22 tests miền thuần)
npm test

# 3. Khởi chạy API (port 4100, SSO_MODE=local mặc định)
npm run dev:api

# 4. Khởi chạy Frontend (port 3100)
npm run dev:web
```

## Chạy PostgreSQL + Kiểm chứng Row-Level Security (RLS)

Khi Docker Desktop đang bật:

```bash
npm run db:up
npm run db:migrate
npm run db:seed
npm run test:rls
```

## Kết nối Live Enterprise SSO (`D:\hoapuiii\Code\SSO`)

Sao chép `apps/api/.env.example` thành `apps/api/.env` và đặt:

```env
SSO_MODE=live
SSO_BASE_URL=https://sso.qtsgroup.vn
SSO_HMAC_SECRET=<per-tenant-vault-hmac-secret>
SSO_OAUTH_CLIENT_ID=qhrm-sync-client
SSO_OAUTH_CLIENT_SECRET=<client-secret>
```
