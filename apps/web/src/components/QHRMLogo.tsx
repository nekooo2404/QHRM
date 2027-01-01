'use client';

interface QHRMLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  subtitle?: string;
  inverted?: boolean;
}

const SIZE_MAP = {
  sm: { box: 'h-8 w-8 rounded-xl', svg: 'h-4 w-4', text: 'text-base' },
  md: { box: 'h-9 w-9 rounded-xl', svg: 'h-5 w-5', text: 'text-base' },
  lg: { box: 'h-11 w-11 rounded-2xl', svg: 'h-6 w-6', text: 'text-xl' },
};

/**
 * Crisp geometric QHRM monogram — concentric ring + architectural tail.
 */
export function QHRMLogo({
  size = 'md',
  showWordmark = true,
  subtitle,
  inverted = false,
}: QHRMLogoProps) {
  const s = SIZE_MAP[size];

  return (
    <span className="inline-flex items-center gap-2.5 min-w-0">
      <span
        className={`flex shrink-0 items-center justify-center ${s.box}`}
        style={{
          background: inverted ? 'rgba(255, 255, 255, 0.14)' : 'var(--accent-primary)',
          border: inverted ? '1px solid rgba(255, 255, 255, 0.22)' : 'none',
          color: '#ffffff',
        }}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" fill="none" className={s.svg}>
          <circle cx="11.5" cy="11.5" r="6.25" stroke="currentColor" strokeWidth="2.4" />
          <path d="M15.8 15.8L20 20" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="11.5" cy="11.5" r="1.8" fill="currentColor" />
        </svg>
      </span>
      {showWordmark && (
        <span className="min-w-0">
          <span
            className={`block font-bold leading-tight tracking-[-0.025em] ${s.text}`}
            style={{ color: inverted ? 'var(--stage-ink)' : 'var(--ink-primary)' }}
          >
            QHRM
          </span>
          {subtitle && (
            <span
              className="block truncate text-xs"
              style={{ color: inverted ? 'var(--stage-ink-muted)' : 'var(--ink-tertiary)' }}
            >
              {subtitle}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
