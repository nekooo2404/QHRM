'use client';

import { AlertCircle, RefreshCw } from 'lucide-react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="apple-card mx-auto my-12 max-w-lg p-6 text-center">
      <div
        className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl"
        style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
      >
        <AlertCircle className="h-6 w-6" />
      </div>
      <h2 className="mt-4 text-lg font-semibold">Đã xảy ra sự cố không mong muốn</h2>
      <p className="mt-1.5 text-sm" style={{ color: 'var(--ink-secondary)' }}>
        {error.message || 'Vui lòng thử tải lại màn hình.'}
      </p>
      <button
        type="button"
        onClick={reset}
        className="pressable mt-5 inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-white"
        style={{ background: 'var(--accent-primary)' }}
      >
        <RefreshCw className="h-4 w-4" />
        Thử tải lại
      </button>
    </div>
  );
}
