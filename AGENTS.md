# QHrm — Skills, Plugins & Engineering Guide

Tài liệu ghi nhớ toàn bộ **Skills**, **Plugins**, và **Quy chuẩn kỹ thuật** bắt buộc cho dự án **QHrm (Multi-Tenant Enterprise HRM)** để duy trì chất lượng đồng nhất giữa các phiên làm việc.

---

## 1. Plugins

| Plugin | Mục đích & Cách dùng |
| :--- | :--- |
| **`qiaomu-ui-learn`** (`qiaomu-ui-learn-agy`) | Bắt buộc dùng `ui_learn_search` tra cứu catalog thiết kế, component anatomy (macOS Source List, Sheet, Drawer, Scrim) trước khi dựng hoặc nâng cấp UI. Dùng `open_ui_learn` khi cần duyệt trực quan và `ui_learn_notes` khi lưu ghi chú UI. |
| **`github`** (`antigravity-plugins-official/plugin/github`) *(Khuyến nghị cài)* | Thao tác trực tiếp với repo `https://github.com/nekooo2404/QHRM` (PR, Issues, GitHub Actions, Review). |

---

## 2. Skills theo từng giai đoạn

### A. Phân tích Yêu cầu & Đặc tả Quy trình
- **`/grill-me`** (`grilling` — [`mattpocock/skills`](https://github.com/mattpocock/skills)): Phỏng vấn sâu theo cây thiết kế (design tree) trước khi chốt kiến trúc hoặc phân hệ lớn; không giả định ngầm.
- **`/loop-me`** ([`mattpocock/skills`](https://github.com/mattpocock/skills)): Đặc tả các quy trình HR lặp lại định kỳ trong `workflows/*.md` theo cấu trúc `Trigger → Automated Work (Push Right) → Checkpoint → Decision Brief`.

### B. Backend, Kiến trúc, Domain & Chất lượng Code
- **`/domain-modeling`** ([`mattpocock/skills`](https://github.com/mattpocock/skills)): Duy trì ngôn ngữ miền chuẩn trong `GLOSSARY.md` (đồng bộ từ vựng với `D:\hoapuiii\Code\SSO\GLOSSARY.md`) và ghi lại quyết định khó đảo ngược trong `docs/adr/*.md`.
- **`/domain-driven-design`** ([`wondelai/skills`](https://github.com/wondelai/skills)): Tách rõ 4 Bounded Contexts (`iam`, `core-hr`, `attendance-leave`, `payroll`), không dùng chung model chéo context, đặt Anti-Corruption Layer trước tích hợp ngoài (SSO, Vault, S3).
- **`/clean-architecture`** ([`wondelai/skills`](https://github.com/wondelai/skills)): Dependency Rule hướng vào trong (`domain` thuần TypeScript không import NestJS/Drizzle → `application` → `infrastructure` → `presentation`).
- **`/codebase-design`** ([`mattpocock/skills`](https://github.com/mattpocock/skills)): Thiết kế deep modules, interface gọn, seam rõ ràng để test được tại ranh giới.
- **`/tdd`** ([`mattpocock/skills`](https://github.com/mattpocock/skills)): Bắt buộc Red → Green theo vertical slice; dùng giá trị kỳ vọng tính tay/độc lập (không viết test tautological).
- **`/clean-code`** ([`wondelai/skills`](https://github.com/wondelai/skills)), **`/improve-code-quality`** ([`wondelai/skills`](https://github.com/wondelai/skills)), **`/improve-codebase-architecture`** ([`mattpocock/skills`](https://github.com/mattpocock/skills)): Kiểm soát mùi code, timeout mọi outbound call, khóa race condition, bảo vệ tính bền vững production.
- **Mở rộng chuyên sâu Backend, Kiến trúc & Chất lượng Code**:
  - **`typescript-advanced-types`** ([`wshobson/agents`](https://github.com/wshobson/agents)): Discriminated unions, branded types (`EnterpriseId`, `EmployeeId`), generics chặt cho công thức lương & RBAC.
  - **`guarding-architecture`** ([`riekelt/principal-engineer`](https://github.com/riekelt/principal-engineer)): Bảo vệ ranh giới kiến trúc, chống rò rỉ logic giữa 4 Bounded Contexts (`iam`, `core-hr`, `attendance-leave`, `payroll`).
  - **`architecture-decision-records`** ([`wshobson/agents`](https://github.com/wshobson/agents)): Chuẩn hóa viết & bảo trì quyết định kiến trúc trong `docs/adr/*.md`.
  - **`hexagonal-architecture`** ([`affaan-m/ECC`](https://github.com/affaan-m/ECC)): Ports & Adapters cho Anti-Corruption Layer trước SSO, HashiCorp Vault, RustFS S3 và SMTP.
  - **`api-and-interface-design`** ([`addyosmani/agent-skills`](https://github.com/addyosmani/agent-skills)) & **`api-design-principles`** ([`wshobson/agents`](https://github.com/wshobson/agents)): Thiết kế REST API nhất quán, pagination, versioning & contract bền vững cho enterprise.
  - **`nodejs-backend-patterns`** ([`wshobson/agents`](https://github.com/wshobson/agents)): Streaming binary (PDF bảng lương / hồ sơ mã hóa), quản lý bộ nhớ, concurrency & graceful shutdown.
  - **`error-handling-patterns`** ([`wshobson/agents`](https://github.com/wshobson/agents)): Phân tầng Domain Error vs HTTP Exception, không nuốt lỗi, không rò stack trace nhạy cảm.
  - **`openapi-spec-generation`** ([`wshobson/agents`](https://github.com/wshobson/agents)): Sinh đặc tả OpenAPI 3.1 chuẩn kết nối với `D:\hoapuiii\Code\SSO` và đối tác ngoài.
  - **`api-idempotency-retry`** ([`samber/developer-platform-skills`](https://github.com/samber/developer-platform-skills)): Thiết kế `Idempotency-Key` & retry an toàn cho chốt lương, đồng bộ SSO và gửi email hàng loạt.
  - **`zod`** ([`pproenca/dot-skills`](https://github.com/pproenca/dot-skills)): Schema validation end-to-end dùng chung `@qhrm/shared` giữa NestJS API và Next.js Web.
  - **`redis-core`** ([`redis/agent-skills`](https://github.com/redis/agent-skills)) & **`bullmq-specialist`** ([`sickn33/agentic-awesome-skills`](https://github.com/sickn33/agentic-awesome-skills)): Caching, distributed lock, rate-limit và hàng đợi BullMQ xử lý gửi email chấm công & bảng lương PDF có mật khẩu hàng loạt.

### C. Frontend, UI/UX & Chuẩn Web Hiện đại
- **`/hallmark`** ([`nutlope/hallmark`](https://github.com/nutlope/hallmark)): Chống AI slop, khóa hệ thống design token trong `apps/web/src/app/globals.css`, cấm hardcode màu inline, cấm tiêu đề nghiêng, kiểm tra responsive.
- **`/impeccable`** ([`pbakaus/impeccable`](https://github.com/pbakaus/impeccable)), **`/anti-ui-slop`** ([`uizze.com`](https://uizze.com)), **`/frontend-design`** ([`anthropics/skills`](https://github.com/anthropics/skills)): Giữ thẩm mỹ Modern Enterprise SaaS sắc nét, bảng dữ liệu mật độ thông tin tốt, không dùng bố cục rập khuôn.
- **`/apple-design`** ([`emilkowalski/skills`](https://github.com/emilkowalski/skills)) & **`/ios-hig-design`** ([`wondelai/skills`](https://github.com/wondelai/skills)): Thanh bên bán trong suốt (`backdrop-filter`), chuyển động lò xo không nảy quá đà (`bounce: 0`), phản hồi chạm tức thì, optical tracking & `tabular-nums` cho số tiền VND/giờ công, tôn trọng `prefers-reduced-motion` và `prefers-reduced-transparency`.
- **`/modern-web-guidance`** ([`GoogleChrome/modern-web-guidance`](https://github.com/GoogleChrome/modern-web-guidance)): Tra cứu `npx -y modern-web-guidance@latest search/retrieve` trước khi làm HTML/CSS/form/dialog/accessibility (ví dụ `:user-invalid`, semantic labels, ARIA).
- **Mở rộng chuyên sâu Frontend, UI/UX & Chuẩn Web Hiện đại**:
  - **`shadcn`** ([`shadcn-ui/ui`](https://github.com/shadcn-ui/ui)) & **`building-components`** ([`vercel/components.build`](https://github.com/vercel/components.build)): Hệ thống UI primitives accessible (Dialog, Sheet, Command, Combobox, DataTable) và chuẩn thiết kế component React composable.
  - **`frontend-ui-engineering`** ([`addyosmani/agent-skills`](https://github.com/addyosmani/agent-skills)) & **`react-doctor`** ([`millionco/react-doctor`](https://github.com/millionco/react-doctor)): Kiến trúc UI frontend thực chiến, quản lý state phức tạp và diệt triệt để re-render thừa trong bảng nhân sự/chấm công/lương lớn.
  - **`tailwind-design-system`** ([`wshobson/agents`](https://github.com/wshobson/agents)) & **`tailwind-4-docs`** ([`lombiq/tailwind-agent-skills`](https://github.com/lombiq/tailwind-agent-skills)): Hệ thống design token Tailwind CSS v4 (`@theme`, semantic variables, light/dark mode).
  - **`tanstack-query-best-practices`** ([`deckardger/tanstack-agent-skills`](https://github.com/deckardger/tanstack-agent-skills)) & **`tanstack-table`** ([`tanstack-skills/tanstack-skills`](https://github.com/tanstack-skills/tanstack-skills)): Server state caching theo tenant, optimistic UI và Data Grid mật độ cao (lọc đa điều kiện, sắp xếp, ghim cột, phân trang server-side).
  - **`i18n`** ([`lobehub/lobehub`](https://github.com/lobehub/lobehub)): Chuẩn hóa đa ngôn ngữ **VI / EN** type-safe cho Next.js App Router.
  - **`accessibility`** ([`addyosmani/web-quality-skills`](https://github.com/addyosmani/web-quality-skills)), **`accessibility-engineering`** ([`addyosmani/agent-skills`](https://github.com/addyosmani/agent-skills)) & **`web-quality-audit`** ([`addyosmani/web-quality-skills`](https://github.com/addyosmani/web-quality-skills)): Kiểm toán WCAG 2.2, keyboard navigation, focus trap, Core Web Vitals và semantic HTML chuẩn production.
  - **`playwright-best-practices`** ([`currents-dev/playwright-best-practices-skill`](https://github.com/currents-dev/playwright-best-practices-skill)): Kiểm thử E2E Playwright ổn định (chống flaky) cho luồng chốt công, duyệt phép, tải PDF lương.

### D. Stack Chuyên sâu (Cài từ `skills.sh` cho Production QHrm)
- **NestJS & Testing**:
  - **`nestjs-best-practices`** ([`Kadajett/agent-nestjs-skills`](https://github.com/Kadajett/agent-nestjs-skills)): Chuẩn DI, Guards, Pipes, Exception Filters, Modular Monolith.
  - **`nestjs-production`** & **`nestjs-auth`** ([`nestjs/agent-skills`](https://github.com/nestjs/agent-skills)): Production hardening và OIDC/JWT Auth Guard cho NestJS.
  - **`vitest`** ([`antfu/skills`](https://github.com/antfu/skills)): Chuẩn viết unit & integration tests với Vitest.
- **PostgreSQL, RLS & Drizzle ORM**:
  - **`supabase-postgres-best-practices`** ([`supabase/agent-skills`](https://github.com/supabase/agent-skills)): Tối ưu PostgreSQL RLS, index, connection pooling & hiệu năng đa tenant.
  - **`drizzle`** ([`lobehub/lobehub`](https://github.com/lobehub/lobehub)): Schema, relation, transaction & typed queries với Drizzle ORM.
  - **`database-migrations`** ([`affaan-m/ECC`](https://github.com/affaan-m/ECC)): Migration an toàn zero-downtime (expand-contract) khi đã có dữ liệu khách hàng thật.
- **Next.js App Router**:
  - **`nextjs-app-router-patterns`** ([`wshobson/agents`](https://github.com/wshobson/agents)): Đa trang App Router, layouts, Server/Client boundaries & caching.
- **Bảo mật, Docker Production & Observability**:
  - **`security-audit`** ([`cloudflare/security-audit-skill`](https://github.com/cloudflare/security-audit-skill)) & **`security-and-hardening`** ([`addyosmani/agent-skills`](https://github.com/addyosmani/agent-skills)): Kiểm toán & gia cố bảo mật API, auth, phân quyền và chống rò rỉ đa tenant.
  - **`multi-stage-dockerfile`** ([`github/awesome-copilot`](https://github.com/github/awesome-copilot)) & **`docker-compose-patterns`** ([`docker/skills`](https://github.com/docker/skills)): Build image tối ưu non-root và cấu hình Compose chuẩn production.
  - **`database-observability`** ([`grafana/skills`](https://github.com/grafana/skills)): Giám sát PostgreSQL đồng bộ với stack Prometheus/Grafana của `D:\hoapuiii\Code\SSO`.

### E. Kiểm thử E2E & Xác minh Giao diện
- **`/webapp-testing`** ([`anthropics/skills`](https://github.com/anthropics/skills)): Kiểm chứng trực tiếp ứng dụng web trên trình duyệt (console errors, network, tương tác thật, persistence sau reload, ảnh chụp bằng chứng).

---

## 3. Ràng buộc Kiến trúc Bất biến của QHrm

1. **Multi-Tenant PostgreSQL RLS**: Mọi request nghiệp vụ chạy dưới role `qhrm_app` (`NOSUPERUSER NOBYPASSRLS`) qua `DatabaseService.withTenantTx(enterpriseId, ...)` với `SET LOCAL app.current_enterprise_id`. Mọi bảng tenant mới bắt buộc thêm migration đánh phiên bản trong `apps/api/drizzle/` và bật `ENABLE + FORCE ROW LEVEL SECURITY`.
2. **Immutable Audit Logs**: Bảng `audit_logs` được bảo vệ bằng trigger `trg_audit_logs_immutable` và thu hồi quyền `UPDATE`/`DELETE` của `qhrm_app`. Mọi thao tác nhạy cảm (hồ sơ mã hóa, công, lương, phân quyền) phải ghi audit kèm `ip_address`.
3. **Encrypted Document Vault (Zero DB Blobs)**: File mềm (`.pdf`, `.doc`, `.docx`) mã hóa AES-256-GCM bằng khóa riêng từng Enterprise từ **HashiCorp Vault** và lưu binary trên **RustFS / S3** (`qhrm-vault`). PostgreSQL chỉ lưu metadata + `object_key` + `kms_key_ref` + `iv_hex` + `auth_tag_hex`.
4. **Enterprise SSO Contract (`D:\hoapuiii\Code\SSO`)**: Giữ tương thích 100% với `HrmSyncController`, `SiloEntitlementController`, `X-HRM-Signature`, `Idempotency-Key`, `sourceVersion` LWW, và Guided Access Request thay cho lỗi `403` thô.

---

## 4. Lệnh Kiểm chứng Chuẩn trước khi Commit / Push

```powershell
# Khởi động hạ tầng thật (PostgreSQL 16 + RustFS S3 + HashiCorp Vault 1.18)
docker compose up -d --wait postgres rustfs vault

# Chạy versioned migrations & seed dữ liệu mẫu
npm run db:migrate
npm run db:seed

# Bộ kiểm thử bắt buộc phải xanh 100%
npm test                 # 29+ pure domain TDD unit tests
npm run test:rls         # PostgreSQL RLS + Immutable Audit + RustFS S3 + Vault KMS integration tests
npm run typecheck        # Typecheck toàn monorepo (@qhrm/shared, @qhrm/api, @qhrm/web)
npm run build            # Production build toàn monorepo
```
