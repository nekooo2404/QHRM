'use client';

import { useRef, type ComponentType } from 'react';

export interface SegmentedTabItem<T extends string> {
  id: T;
  label: string;
  count?: number;
  badge?: string;
  badgeTone?: 'warning' | 'danger' | 'accent';
  icon?: ComponentType<{ className?: string }>;
}

interface SegmentedTabsProps<T extends string> {
  items: SegmentedTabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
}

/**
 * Accessible Segmented Control / Tablist grounded in qiaomu-ui-learn (Segmented Control + Tabs):
 * supports Left/Right keyboard navigation, aria-selected, and crisp concentric pill geometry.
 */
export function SegmentedTabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
}: SegmentedTabsProps<T>) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function handleKeyDown(e: React.KeyboardEvent, idx: number) {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const nextIdx = (idx + 1) % items.length;
      onChange(items[nextIdx].id);
      tabRefs.current[nextIdx]?.focus();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prevIdx = (idx - 1 + items.length) % items.length;
      onChange(items[prevIdx].id);
      tabRefs.current[prevIdx]?.focus();
    }
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="inline-flex max-w-full flex-wrap gap-1 rounded-[14px] p-1"
      style={{ background: 'var(--surface-subtle)' }}
    >
      {items.map((item, idx) => {
        const Icon = item.icon;
        const active = item.id === value;
        const badgeStyle =
          item.badgeTone === 'danger'
            ? { background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }
            : item.badgeTone === 'warning'
              ? { background: 'var(--status-warning-bg)', color: 'var(--status-warning)' }
              : { background: 'var(--accent-soft)', color: 'var(--accent-primary)' };

        return (
          <button
            key={item.id}
            ref={(el) => {
              tabRefs.current[idx] = el;
            }}
            role="tab"
            type="button"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className="pressable inline-flex min-h-[38px] items-center gap-1.5 rounded-[10px] px-3.5 py-1.5 text-sm font-medium"
            style={{
              background: active ? 'var(--surface-elevated)' : 'transparent',
              color: active ? 'var(--ink-primary)' : 'var(--ink-secondary)',
              boxShadow: active ? 'var(--shadow-card)' : 'none',
            }}
          >
            {Icon && <Icon className="h-4 w-4 shrink-0" />}
            <span>{item.label}</span>
            {typeof item.count === 'number' && (
              <span
                className="tabular-nums text-xs"
                style={{ color: active ? 'var(--ink-secondary)' : 'var(--ink-tertiary)' }}
              >
                {item.count}
              </span>
            )}
            {item.badge && (
              <span
                className="tabular-nums rounded-full px-1.5 py-0.5 text-[11px] font-semibold"
                style={badgeStyle}
              >
                {item.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
