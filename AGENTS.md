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
- **`/grill-me`** (`grilling`): Phỏng vấn sâu theo cây thiết kế (design tree) trước khi chốt kiến trúc hoặc phân hệ lớn; không giả định ngầm.
- **`/loop-me`**: Đặc tả các quy trình HR lặp lại định kỳ trong `workflows/*.md` theo cấu trúc `Trigger → Automated Work (Push Right) → Checkpoint → Decision Brief`.

### B. Backend, Kiến trúc, Domain & Chất lượng Code
- **`/domain-modeling`**: Duy trì ngôn ngữ miền chuẩn trong `GLOSSARY.md` (đồng bộ từ vựng với `D:\hoapuiii\Code\SSO\GLOSSARY.md`) và ghi lại quyết định khó đảo ngược trong `docs/adr/*.md`.
- **`/domain-driven-design`**: Tách rõ 4 Bounded Contexts (`iam`, `core-hr`, `attendance-leave`, `payroll`), không dùng chung model chéo context, đặt Anti-Corruption Layer trước tích hợp ngoài (SSO, Vault, S3).
- **`/clean-architecture`**: Dependency Rule hướng vào trong (`domain` thuần TypeScript không import NestJS/Drizzle → `application` → `infrastructure` → `presentation`).
- **`/codebase-design`**: Thiết kế deep modules, interface gọn, seam rõ ràng để test được tại ranh giới.
- **`/tdd`**: Bắt buộc Red → Green theo vertical slice; dùng giá trị kỳ vọng tính tay/độc lập (không viết test tautological).
- **`/clean-code`**, **`/improve-code-quality`**, **`/improve-codebase-architecture`**: Kiểm soát mùi code, timeout mọi outbound call, khóa race condition, bảo vệ tính bền vững production.

### C. Frontend, UI/UX & Chuẩn Web Hiện đại
- **`/hallmark`**: Chống AI slop, khóa hệ thống design token trong `apps/web/src/app/globals.css`, cấm hardcode màu inline, cấm tiêu đề nghiêng, kiểm tra responsive.
- **`/impeccable`**, **`/anti-ui-slop`**, **`/frontend-design`**: Giữ thẩm mỹ Modern Enterprise SaaS sắc nét, bảng dữ liệu mật độ thông tin tốt, không dùng bố cục rập khuôn.
- **`/apple-design`** & **`/ios-hig-design`**: Thanh bên bán trong suốt (`backdrop-filter`), chuyển động lò xo không nảy quá đà (`bounce: 0`), phản hồi chạm tức thì, optical tracking & `tabular-nums` cho số tiền VND/giờ công, tôn trọng `prefers-reduced-motion` và `prefers-reduced-transparency`.
- **`/modern-web-guidance`**: Tra cứu `npx -y modern-web-guidance@latest search/retrieve` trước khi làm HTML/CSS/form/dialog/accessibility (ví dụ `:user-invalid`, semantic labels, ARIA).

### D. Stack Chuyên sâu (Cài từ `skills.sh` cho Production QHrm)
- **NestJS & Testing**:
  - **`nestjs-best-practices`** (`kadajett/agent-nestjs-skills`): Chuẩn DI, Guards, Pipes, Exception Filters, Modular Monolith.
  - **`nestjs-production`** & **`nestjs-auth`** (`nestjs/agent-skills`): Production hardening và OIDC/JWT Auth Guard cho NestJS.
  - **`vitest`** (`antfu/skills`): Chuẩn viết unit & integration tests với Vitest.
- **PostgreSQL, RLS & Drizzle ORM**:
  - **`supabase-postgres-best-practices`** (`supabase/agent-skills`): Tối ưu PostgreSQL RLS, index, connection pooling & hiệu năng đa tenant.
  - **`drizzle`** (`lobehub/lobehub`): Schema, relation, transaction & typed queries với Drizzle ORM.
  - **`database-migrations`** (`affaan-m/ecc`): Migration an toàn zero-downtime (expand-contract) khi đã có dữ liệu khách hàng thật.
- **Next.js App Router**:
  - **`nextjs-app-router-patterns`** (`wshobson/agents`): Đa trang App Router, layouts, Server/Client boundaries & caching.
- **Bảo mật, Docker Production & Observability**:
  - **`security-audit`** (`cloudflare/security-audit-skill`) & **`security-and-hardening`** (`addyosmani/agent-skills`): Kiểm toán & gia cố bảo mật API, auth, phân quyền và chống rò rỉ đa tenant.
  - **`multi-stage-dockerfile`** (`github/awesome-copilot`) & **`docker-compose-patterns`** (`docker/skills`): Build image tối ưu non-root và cấu hình Compose chuẩn production.
  - **`database-observability`** (`grafana/skills`): Giám sát PostgreSQL đồng bộ với stack Prometheus/Grafana của `D:\hoapuiii\Code\SSO`.

### E. Kiểm thử E2E & Xác minh Giao diện
- **`/webapp-testing`**: Kiểm chứng trực tiếp ứng dụng web trên trình duyệt (console errors, network, tương tác thật, persistence sau reload, ảnh chụp bằng chứng).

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
