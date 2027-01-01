'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  ArrowRight,
  CalendarCheck2,
  FileLock2,
  Moon,
  ShieldCheck,
  Sun,
  Wallet,
} from 'lucide-react';
import { QHRMLogo } from '@/components/QHRMLogo';
import { useWorkspace } from '@/components/WorkspaceProvider';

function LoginContent() {
  const searchParams = useSearchParams();
  const { dark, toggleDark } = useWorkspace();
  const error = searchParams.get('error');
  const returnTo = searchParams.get('returnTo') ?? '/';

  const loginHref = `/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`;

  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      {/* Left Editorial Enterprise Stage (Desktop) */}
      <section className="stage-grid hidden flex-col justify-between p-10 xl:p-14 lg:flex">
        <div>
          <QHRMLogo size="md" inverted subtitle="Quản trị Nhân sự & Tiền lương" />
        </div>

        <div className="my-auto max-w-xl space-y-8 py-8">
          <div className="space-y-4">
            <h1
              className="text-4xl font-bold leading-[1.12] tracking-[-0.03em] xl:text-[2.75rem]"
              style={{ color: 'var(--stage-ink)' }}
            >
              Nhân sự rõ ràng.
              <br />
              Tiền lương chuẩn xác.
            </h1>
            <p className="max-w-md text-base leading-relaxed" style={{ color: 'var(--stage-ink-muted)' }}>
              Mọi tác vụ chấm công, nghỉ phép, hồ sơ hợp đồng và phiếu lương được gom gọn trong một không gian làm việc nhẹ nhàng cho cả doanh nghiệp.
            </p>
          </div>

          {/* Grounded 3-Tile Bento Capability Preview */}
          <div className="grid grid-cols-2 gap-3">
            <div
              className="col-span-2 flex items-start gap-3.5 rounded-2xl p-4"
              style={{ background: 'var(--stage-surface)', border: '1px solid var(--stage-border)' }}
            >
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{ background: 'rgba(78, 161, 255, 0.16)', color: '#74b7ff' }}
              >
                <Wallet className="h-5 w-5" />
              </span>
              <div>
                <p className="text-sm font-semibold" style={{ color: 'var(--stage-ink)' }}>
                  Tính lương & thuế tự động chuẩn Việt Nam
                </p>
                <p className="mt-0.5 text-xs leading-relaxed" style={{ color: 'var(--stage-ink-muted)' }}>
                  Tự động áp dụng bảo hiểm bắt buộc, giảm trừ gia cảnh và xuất phiếu lương PDF bảo mật cho từng nhân viên.
                </p>
              </div>
            </div>

            <div
              className="rounded-2xl p-4"
              style={{ background: 'var(--stage-surface)', border: '1px solid var(--stage-border)' }}
            >
              <CalendarCheck2 className="h-5 w-5" style={{ color: '#4ade80' }} />
              <p className="mt-3 text-sm font-semibold" style={{ color: 'var(--stage-ink)' }}>
                Chấm công 1 chạm
              </p>
              <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--stage-ink-muted)' }}>
                Gửi đơn nghỉ phép, tăng ca và xác nhận công tháng ngay trên điện thoại hoặc máy tính.
              </p>
            </div>

            <div
              className="rounded-2xl p-4"
              style={{ background: 'var(--stage-surface)', border: '1px solid var(--stage-border)' }}
            >
              <FileLock2 className="h-5 w-5" style={{ color: '#fbbf24' }} />
              <p className="mt-3 text-sm font-semibold" style={{ color: 'var(--stage-ink)' }}>
                Hồ sơ riêng tư
              </p>
              <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--stage-ink-muted)' }}>
                Hợp đồng lao động, giấy tờ và phiếu lương được mã hóa bảo vệ tuyệt đối.
              </p>
            </div>
          </div>
        </div>

        <p className="text-xs" style={{ color: 'var(--stage-ink-muted)' }}>
          © {new Date().getFullYear()} QTS Group — Nền tảng QHRM
        </p>
      </section>

      {/* Right Focused Sign-In Column */}
      <section
        className="relative flex flex-col justify-between px-6 py-8 sm:px-12"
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

        <div className="mx-auto my-auto w-full max-w-sm space-y-7 py-10">
          <div className="space-y-2">
            <h2 className="text-2xl font-bold tracking-[-0.025em] sm:text-3xl">
              Đăng nhập vào QHRM
            </h2>
            <p className="text-sm leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
              Sử dụng tài khoản nội bộ công ty để truy cập không gian làm việc của bạn.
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
                <p className="font-semibold">Không thể hoàn tất đăng nhập</p>
                <p className="mt-0.5 text-xs opacity-90">{error}</p>
              </div>
            </div>
          )}

          <div className="space-y-4">
            <a
              href={loginHref}
              className="btn-primary min-h-[48px] w-full text-sm font-semibold shadow-sm"
            >
              <span>Tiếp tục với tài khoản công ty</span>
              <ArrowRight className="h-4 w-4" />
            </a>

            <div
              className="flex items-start gap-3 rounded-xl p-4 text-xs leading-relaxed"
              style={{ background: 'var(--surface-canvas)', color: 'var(--ink-secondary)' }}
            >
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--status-success)' }} />
              <p>
                Phiên đăng nhập được bảo vệ tự động. Bạn chỉ cần đăng nhập một lần cho toàn bộ ứng dụng nội bộ.
              </p>
            </div>
          </div>
        </div>

        <p className="text-center text-xs lg:text-left" style={{ color: 'var(--ink-tertiary)' }}>
          Cần hỗ trợ tài khoản? Liên hệ bộ phận Nhân sự hoặc IT nội bộ của bạn.
        </p>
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
