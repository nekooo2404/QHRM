'use client';

import { useState } from 'react';

interface QHRMLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  subtitle?: string;
}

const SIZE_MAP = {
  sm: { px: 32, text: 'text-base' },
  md: { px: 36, text: 'text-base' },
  lg: { px: 44, text: 'text-xl' },
};

/**
 * Official QTS Group brand mark shared with QTS SSO (/qts-logo.png), paired with QHRM wordmark.
 */
export function QHRMLogo({
  size = 'md',
  showWordmark = true,
  subtitle,
}: QHRMLogoProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const s = SIZE_MAP[size];

  return (
    <span className="inline-flex min-w-0 items-center gap-2.5">
      <span
        role="img"
        aria-label="Logo QTS"
        style={{ width: s.px, height: s.px }}
        className="inline-flex shrink-0 items-center justify-center"
      >
        {imgFailed ? (
          <span
            className="flex h-full w-full items-center justify-center rounded-xl text-sm font-bold text-white"
            style={{ background: 'var(--accent-primary)' }}
          >
            Q
          </span>
        ) : (
          <img
            src="/qts-logo.png"
            alt=""
            width={s.px}
            height={s.px}
            className="h-full w-full object-contain"
            onError={() => setImgFailed(true)}
          />
        )}
      </span>
      {showWordmark && (
        <span className="min-w-0">
          <span
            className={`block font-bold leading-tight tracking-[-0.025em] ${s.text}`}
            style={{ color: 'var(--ink-primary)' }}
          >
            QHRM
          </span>
          {subtitle && (
            <span
              className="block truncate text-xs"
              style={{ color: 'var(--ink-tertiary)' }}
            >
              {subtitle}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
