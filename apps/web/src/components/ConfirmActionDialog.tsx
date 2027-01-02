'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { AlertTriangle, X } from 'lucide-react';
import { useTranslations } from 'next-intl';

interface Props {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  /** Optional typed keyword (e.g. "LOCK" or "OFFBOARD") required for Step 2 confirmation */
  confirmKeyword?: string;
  tone?: 'danger' | 'warning' | 'primary';
  onCancel: () => void;
  onConfirm: () => Promise<void> | void;
}

/**
 * 2-Step Confirmation Dialog for irreversible Enterprise operations:
 * - Step 1: Review impact warning & check explicit acknowledgment
 * - Step 2: (If confirmKeyword provided) type confirmation word, then execute
 */
export function ConfirmActionDialog({
  open,
  title,
  description,
  confirmLabel,
  confirmKeyword,
  tone = 'danger',
  onCancel,
  onConfirm,
}: Props) {
  const t = useTranslations('common');
  const titleId = useId();
  const [checked, setChecked] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);

  const keywordOk = !confirmKeyword || typed.trim().toUpperCase() === confirmKeyword.toUpperCase();
  const canConfirm = checked && keywordOk && !busy;

  const handleClose = useCallback(() => {
    setChecked(false);
    setTyped('');
    onCancel();
  }, [onCancel]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, handleClose]);

  async function handleProceed() {
    if (!canConfirm) return;
    setBusy(true);
    try {
      await onConfirm();
      setChecked(false);
      setTyped('');
    } finally {
      setBusy(false);
    }
  }

  const accentBg =
    tone === 'danger'
      ? 'var(--status-danger)'
      : tone === 'warning'
        ? 'var(--status-warning)'
        : 'var(--accent-primary)';

  const badgeBg =
    tone === 'danger'
      ? 'var(--status-danger-bg)'
      : tone === 'warning'
        ? 'var(--status-warning-bg)'
        : 'var(--accent-soft)';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'var(--surface-scrim)', backdropFilter: 'blur(6px)' }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={handleClose}
        >
          <motion.div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="apple-sheet w-full max-w-md rounded-2xl p-6"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.28 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                  style={{ background: badgeBg, color: accentBg }}
                >
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <h3 id={titleId} className="text-base font-semibold tracking-[-0.015em]">{title}</h3>
              </div>
              <button
                type="button"
                onClick={handleClose}
                className="pressable rounded-lg p-1"
                style={{ color: 'var(--ink-tertiary)' }}
                aria-label="Đóng"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-3 text-sm leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
              {description}
            </p>

            <div className="mt-4 space-y-3 rounded-xl p-3.5" style={{ background: 'var(--surface-canvas)' }}>
              <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => setChecked(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded"
                />
                <span>{t('confirmIrreversible')}</span>
              </label>

              {confirmKeyword && (
                <div>
                  <label className="mb-1 block text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
                    Nhập chính xác <code className="font-mono font-bold">{confirmKeyword}</code> để xác nhận bước 2:
                  </label>
                  <input
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    placeholder={confirmKeyword}
                    className="w-full rounded-xl px-3 py-2 font-mono text-xs outline-none"
                    style={{
                      background: 'var(--surface-elevated)',
                      border: '1px solid var(--border-strong)',
                    }}
                  />
                </div>
              )}
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={handleClose}
                className="pressable rounded-xl px-3.5 py-2 text-sm font-medium"
                style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                disabled={!canConfirm}
                onClick={handleProceed}
                className="pressable rounded-xl px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-45"
                style={{ background: accentBg }}
              >
                {busy ? '...' : confirmLabel}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
