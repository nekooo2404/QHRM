'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowRight, ShieldCheck } from 'lucide-react';

function LoginContent() {
  const searchParams = useSearchParams();
  const error = searchParams.get('error');
  const returnTo = searchParams.get('returnTo') ?? '/';

  const loginHref = `/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`;

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-12">
      <div className="apple-card w-full max-w-md space-y-6 p-8">
        <div className="space-y-2.5 text-center">
          <div
            className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl text-xl font-bold text-white shadow-sm"
            style={{ background: 'var(--accent-primary)' }}
          >
            Q
          </div>
          <h1 className="text-2xl font-semibold tracking-[-0.025em]">Chào mừng đến với QHrm</h1>
          <p className="text-sm leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
            Chấm công, nghỉ phép, hồ sơ nhân sự và phiếu lương — gọn gàng trong một nơi duy nhất.
          </p>
        </div>

        {error && (
          <div
            className="flex items-start gap-2.5 rounded-xl p-3.5 text-sm"
            style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">Không thể đăng nhập</p>
              <p className="mt-0.5 text-xs opacity-90">{error}</p>
            </div>
          </div>
        )}

        <a
          href={loginHref}
          className="btn-primary w-full py-3 text-base font-semibold"
        >
          <span>Đăng nhập bằng tài khoản công ty</span>
          <ArrowRight className="h-4 w-4" />
        </a>

        <div
          className="flex items-start gap-3 rounded-xl p-4 text-xs leading-relaxed"
          style={{ background: 'var(--surface-canvas)', color: 'var(--ink-secondary)' }}
        >
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--status-success)' }} />
          <p>
            Sử dụng tài khoản nội bộ do công ty cấp. Toàn bộ hồ sơ, chấm công và thông tin lương của bạn đều được bảo mật riêng tư.
          </p>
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
