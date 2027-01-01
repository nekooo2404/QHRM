'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertCircle, Lock, ShieldCheck } from 'lucide-react';

function LoginContent() {
  const searchParams = useSearchParams();
  const error = searchParams.get('error');
  const returnTo = searchParams.get('returnTo') ?? '/';

  const loginHref = `/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`;

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-12">
      <div className="apple-card w-full max-w-md space-y-6 p-7">
        <div className="space-y-2 text-center">
          <div
            className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl text-lg font-bold text-white"
            style={{ background: 'var(--accent-primary)' }}
          >
            Q
          </div>
          <h1 className="text-xl font-semibold tracking-[-0.02em]">QHrm Enterprise</h1>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
            Hệ thống Quản trị Nhân sự & Tiền lương Đa Pháp nhân tích hợp Enterprise SSO (Keycloak OIDC + PKCE)
          </p>
        </div>

        {error && (
          <div
            className="flex items-start gap-2.5 rounded-xl p-3.5 text-xs"
            style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">Đăng nhập SSO không thành công</p>
              <p className="mt-0.5 opacity-90">{error}</p>
            </div>
          </div>
        )}

        <a
          href={loginHref}
          className="pressable flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-white"
          style={{ background: 'var(--accent-primary)' }}
        >
          <Lock className="h-4 w-4" />
          Đăng nhập bằng Enterprise SSO (OIDC)
        </a>

        <div
          className="space-y-2 rounded-xl p-4 text-xs"
          style={{ background: 'var(--surface-canvas)', color: 'var(--ink-secondary)' }}
        >
          <div className="flex items-center gap-2 font-semibold" style={{ color: 'var(--ink-primary)' }}>
            <ShieldCheck className="h-4 w-4" style={{ color: 'var(--status-success)' }} />
            Bảo mật phiên chuẩn Doanh nghiệp
          </div>
          <ul className="list-disc space-y-1 pl-4">
            <li>Xác thực OIDC Authorization Code + PKCE (S256) qua Keycloak JWKS.</li>
            <li>Phiên lưu trong Cookie HttpOnly mã hóa AES-256-GCM (không lộ token ra trình duyệt).</li>
            <li>Cô lập dữ liệu Enterprise ở tầng PostgreSQL Row-Level Security.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}

export default function EnterpriseLoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginContent />
    </Suspense>
  );
}
