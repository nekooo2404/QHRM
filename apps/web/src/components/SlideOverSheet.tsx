'use client';

import { useEffect, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';

interface SlideOverSheetProps {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: 'md' | 'lg' | 'xl';
}

const WIDTH_CLASS: Record<NonNullable<SlideOverSheetProps['width']>, string> = {
  md: 'max-w-md',
  lg: 'max-w-xl',
  xl: 'max-w-2xl',
};

/**
 * Apple HIG slide-over sheet: keeps primary screens calm by moving creation &
 * advanced forms into a focused, interruptible right-hand sheet (Escape to close).
 */
export function SlideOverSheet({
  open,
  title,
  description,
  onClose,
  children,
  footer,
  width = 'lg',
}: SlideOverSheetProps) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex justify-end"
          style={{ background: 'var(--surface-scrim)', backdropFilter: 'blur(4px)' }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
        >
          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className={`apple-sheet flex h-full w-full ${WIDTH_CLASS[width]} flex-col`}
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', bounce: 0, duration: 0.32 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-start justify-between gap-4 border-b px-6 py-4"
              style={{ borderColor: 'var(--border-hairline)' }}
            >
              <div>
                <h2 className="text-lg font-semibold tracking-[-0.015em]">{title}</h2>
                {description && (
                  <p className="mt-0.5 text-sm" style={{ color: 'var(--ink-secondary)' }}>
                    {description}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="pressable flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{ background: 'var(--surface-subtle)', color: 'var(--ink-secondary)' }}
                aria-label="Đóng"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>

            {footer && (
              <div
                className="flex items-center justify-end gap-2.5 border-t px-6 py-4"
                style={{ borderColor: 'var(--border-hairline)', background: 'var(--surface-elevated)' }}
              >
                {footer}
              </div>
            )}
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
