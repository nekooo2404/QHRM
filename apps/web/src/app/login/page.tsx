'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowRight, Moon, Sun } from 'lucide-react';
import { QHRMLogo } from '@/components/QHRMLogo';
import { useWorkspace } from '@/components/WorkspaceProvider';

function LoginContent() {
  const searchParams = useSearchParams();
  const { dark, toggleDark } = useWorkspace();
  const error = searchParams.get('error');
  const returnTo = searchParams.get('returnTo') ?? '/';

  const loginHref = `/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`;

  return (
    <div
      className="grid min-h-screen lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]"
      style={{ background: 'var(--surface-elevated)' }}
    >
      {/* Left Minimal Theme-Aware Editorial Panel (Desktop) */}
      <section
        className="relative hidden flex-col justify-between overflow-hidden border-r p-10 xl:p-14 lg:flex"
        style={{
          background: 'var(--stage-bg)',
          borderColor: 'var(--border-hairline)',
        }}
      >
        {/* Bespoke Light & Dark Liquid Glass architectural artwork */}
        <img
          src="/images/login-hero-light.jpg"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover object-right transition-opacity duration-500"
          style={{ opacity: dark ? 0 : 1 }}
        />
        <img
          src="/images/login-hero-dark.jpg"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover object-right transition-opacity duration-500"
          style={{ opacity: dark ? 1 : 0 }}
        />
        {/* Soft left-side readability veil so headline stays razor-sharp at any viewport width */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'linear-gradient(96deg, var(--stage-veil) 0%, var(--stage-veil-mid) 50%, transparent 86%)',
          }}
        />

        <div className="relative z-10">
          <QHRMLogo size="md" subtitle="Quản trị Nhân sự & Tiền lương" />
        </div>

        <div className="relative z-10 my-auto max-w-md">
          <h1 className="text-4xl font-bold leading-[1.14] tracking-[-0.03em] xl:text-[2.75rem]">
            Nhân sự rõ ràng.
            <br />
            Tiền lương chuẩn xác.
          </h1>
        </div>

        <p className="relative z-10 text-xs" style={{ color: 'var(--ink-tertiary)' }}>
          © {new Date().getFullYear()} QTS Group
        </p>
      </section>

      {/* Right Focused Sign-In Column */}
      <section
        className="flex flex-col justify-between px-6 py-8 sm:px-12"
        style={{ background: 'var(--surface-elevated)' }}
      >
        <div className="flex items-center justify-between">
          <div className="lg:hidden">
            <QHRMLogo size="sm" />
          </div>
          <div className="ml-auto">
            <button
              type="button"
              onClick={toggleDark}
              className="pressable flex h-10 w-10 items-center justify-center rounded-xl"
              style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}
              aria-label="Đổi giao diện Sáng / Tối"
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <div className="mx-auto my-auto w-full max-w-sm space-y-6 py-10">
          <div className="space-y-2">
            <h2 className="text-2xl font-bold tracking-[-0.025em] sm:text-3xl">
              Đăng nhập vào QHRM
            </h2>
            <p className="text-sm leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
              Sử dụng tài khoản nội bộ công ty để tiếp tục.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-xl p-4 text-sm"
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
            className="btn-primary min-h-[48px] w-full text-sm font-semibold"
          >
            <span>Đăng nhập bằng tài khoản công ty</span>
            <ArrowRight className="h-4 w-4" />
          </a>
        </div>

        <div className="h-4" aria-hidden="true" />
      </section>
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
