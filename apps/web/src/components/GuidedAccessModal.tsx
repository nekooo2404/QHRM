'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ShieldAlert, Send, X, CheckCircle2 } from 'lucide-react';
import type { GuidedAccessRequestError } from '@qhrm/shared';

interface Props {
  error: GuidedAccessRequestError | null;
  onClose: () => void;
  onSubmit: (reason: string) => Promise<void>;
}

export function GuidedAccessModal({ error, onClose, onSubmit }: Props) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!reason.trim()) return;
    setSubmitting(true);
    try {
      await onSubmit(reason.trim());
      setSubmitted(true);
      setTimeout(() => {
        setSubmitted(false);
        setReason('');
        onClose();
      }, 1100);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AnimatePresence>
      {error && (
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'var(--surface-scrim)', backdropFilter: 'blur(6px)' }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
        >
          <motion.div
            className="apple-sheet w-full max-w-md rounded-2xl p-6"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className="flex h-10 w-10 items-center justify-center rounded-xl"
                  style={{ background: 'var(--status-warning-bg)', color: 'var(--status-warning)' }}
                >
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold tracking-[-0.015em]">
                    Yêu cầu cấp quyền (Guided Access Request)
                  </h3>
                  <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                    Thay vì lỗi 403 · Điều hướng tới {error.routeTo}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="pressable rounded-lg p-1.5"
                style={{ color: 'var(--ink-tertiary)' }}
                aria-label="Đóng"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              className="mt-4 rounded-xl p-3.5 text-sm leading-relaxed"
              style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}
            >
              <p>{error.message}</p>
              <div className="mt-2 flex flex-wrap gap-2 text-xs" style={{ color: 'var(--ink-secondary)' }}>
                {error.moduleCode && (
                  <span className="rounded-md px-2 py-0.5 font-medium" style={{ background: 'var(--surface-elevated)' }}>
                    Module: {error.moduleCode}
                  </span>
                )}
                <span className="rounded-md px-2 py-0.5 font-medium" style={{ background: 'var(--surface-elevated)' }}>
                  Hành động: {error.action}
                </span>
              </div>
            </div>

            {submitted ? (
              <div
                className="mt-5 flex items-center gap-2.5 rounded-xl p-4 text-sm font-medium"
                style={{ background: 'var(--status-success-bg)', color: 'var(--status-success)' }}
              >
                <CheckCircle2 className="h-5 w-5" />
                Đã gửi Access Request tới SSO Control Plane ({error.routeTo}).
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="mt-4 space-y-3">
                <label className="block text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
                  Lý do đề xuất mở quyền / nâng cấp Entitlement Ceiling
                </label>
                <textarea
                  rows={3}
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Ví dụ: Cần bật phân hệ Bảng lương (PAYROLL) để chạy lương tháng 12/2026..."
                  className="w-full rounded-xl px-3.5 py-2.5 text-sm outline-none"
                  style={{
                    background: 'var(--surface-canvas)',
                    border: '1px solid var(--border-strong)',
                    color: 'var(--ink-primary)',
                  }}
                />
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    className="pressable rounded-xl px-3.5 py-2 text-sm font-medium"
                    style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}
                  >
                    Để sau
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="pressable inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-white"
                    style={{ background: 'var(--accent-primary)' }}
                  >
                    <Send className="h-4 w-4" />
                    {submitting ? 'Đang gửi...' : 'Gửi yêu cầu qua SSO'}
                  </button>
                </div>
              </form>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
