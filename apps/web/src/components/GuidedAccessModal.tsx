'use client';

import { useEffect, useRef, useState } from 'react';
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
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!error) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, [error, onClose]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!reason.trim()) return;
    setSubmitting(true);
    try {
      await onSubmit(reason.trim());
      setSubmitted(true);
      closeTimerRef.current = setTimeout(() => {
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
            role="dialog"
            aria-modal="true"
            aria-label="Yêu cầu cấp quyền truy cập"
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
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                  style={{ background: 'var(--status-warning-bg)', color: 'var(--status-warning)' }}
                >
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold tracking-[-0.015em]">
                    Bạn cần được cấp quyền cho tính năng này
                  </h3>
                  <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                    Gửi yêu cầu nhanh để quản trị viên duyệt mở quyền cho bạn
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="pressable flex h-9 w-9 items-center justify-center rounded-xl"
                style={{ color: 'var(--ink-tertiary)' }}
                aria-label="Đóng"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div
              className="mt-4 rounded-xl p-3.5 text-sm leading-relaxed"
              style={{ background: 'var(--surface-canvas)', color: 'var(--ink-primary)' }}
            >
              <p>{error.message}</p>
            </div>

            {submitted ? (
              <div
                className="mt-5 flex items-center gap-2.5 rounded-xl p-4 text-sm font-medium"
                style={{ background: 'var(--status-success-bg)', color: 'var(--status-success)' }}
              >
                <CheckCircle2 className="h-5 w-5 shrink-0" />
                Đã gửi yêu cầu thành công. Quản trị viên sẽ xem xét sớm nhất.
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="mt-4 space-y-3">
                <label className="block text-sm font-medium" style={{ color: 'var(--ink-secondary)' }}>
                  Lý do cần mở quyền
                </label>
                <textarea
                  rows={3}
                  required
                  minLength={5}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Ví dụ: Cần truy cập bảng lương để hỗ trợ kiểm tra kỳ lương tháng này..."
                  className="field-input"
                />
                <div className="flex justify-end gap-2 pt-1">
                  <button type="button" onClick={onClose} className="btn-secondary">
                    Để sau
                  </button>
                  <button type="submit" disabled={submitting} className="btn-primary">
                    <Send className="h-4 w-4" />
                    {submitting ? 'Đang gửi...' : 'Gửi yêu cầu'}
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
