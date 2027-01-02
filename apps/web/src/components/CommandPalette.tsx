'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Award,
  CalendarClock,
  Clock,
  Globe,
  LayoutDashboard,
  Moon,
  Search,
  Settings,
  Sun,
  UserCircle,
  Users,
  Wallet,
} from 'lucide-react';
import { useWorkspace } from './WorkspaceProvider';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

interface CommandItem {
  id: string;
  label: string;
  hint: string;
  group: 'Đi tới màn hình' | 'Thao tác nhanh';
  icon: typeof Search;
  keywords: string;
  run: () => void;
}

/**
 * Keyboard-first Command Palette (Ctrl+K / ⌘K):
 * Per emil-design-eng & Raycast discipline, keyboard-invoked launchers open and close
 * instantaneously with zero animation delay so repeated power-user access stays razor fast.
 */
export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const router = useRouter();
  const { dark, toggleDark, locale, setLocale, bootstrap } = useWorkspace();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const isEmployeeOnly = bootstrap?.actor.role === 'EMPLOYEE';

  const items = useMemo<CommandItem[]>(() => {
    const go = (path: string) => {
      onClose();
      router.push(path);
    };

    const nav: CommandItem[] = [
      {
        id: 'go-ess',
        label: 'Không gian của tôi',
        hint: 'Chấm công, phép & phiếu lương',
        group: 'Đi tới màn hình',
        icon: UserCircle,
        keywords: 'ess ca nhan cham cong phep phieu luong',
        run: () => go('/ess'),
      },
      {
        id: 'go-dashboard',
        label: 'Tổng quan hôm nay',
        hint: 'Trang chủ QHRM',
        group: 'Đi tới màn hình',
        icon: LayoutDashboard,
        keywords: 'tong quan dashboard home trang chu',
        run: () => go('/'),
      },
      ...(!isEmployeeOnly
        ? [
            {
              id: 'go-employees',
              label: 'Nhân sự & Hồ sơ',
              hint: 'Danh sách, phòng ban & giấy tờ',
              group: 'Đi tới màn hình' as const,
              icon: Users,
              keywords: 'nhan su nhan vien ho so hop dong phong ban',
              run: () => go('/employees'),
            },
            {
              id: 'go-attendance',
              label: 'Chấm công & Nghỉ phép',
              hint: 'Duyệt đơn, ca làm việc & chốt công',
              group: 'Đi tới màn hình' as const,
              icon: CalendarClock,
              keywords: 'cham cong duyet don nghi phep tang ca chot cong ca lam viec',
              run: () => go('/attendance'),
            },
            {
              id: 'go-performance',
              label: 'Đánh giá KPI & Thử việc 60 ngày',
              hint: 'Kỳ KPI, xếp loại thưởng & tái ký HĐ chính thức',
              group: 'Đi tới màn hình' as const,
              icon: Award,
              keywords: 'kpi danh gia thu viec 60 ngay xep loai thuong hieu suat',
              run: () => go('/performance'),
            },
            {
              id: 'go-payroll',
              label: 'Tiền lương & Phiếu lương',
              hint: 'Tính lương, thưởng & quyết toán thuế',
              group: 'Đi tới màn hình' as const,
              icon: Wallet,
              keywords: 'luong bang luong thuong khau tru quyet toan thue',
              run: () => go('/payroll'),
            },
            {
              id: 'go-settings',
              label: 'Cài đặt doanh nghiệp',
              hint: 'Công ty, phòng ban & bảo hiểm',
              group: 'Đi tới màn hình' as const,
              icon: Settings,
              keywords: 'cai dat phap nhan phong ban chinh sach bhxh thue',
              run: () => go('/settings'),
            },
          ]
        : []),
    ];

    const actions: CommandItem[] = [
      {
        id: 'act-checkin',
        label: 'Chấm công hôm nay',
        hint: 'Mở chấm công nhanh',
        group: 'Thao tác nhanh',
        icon: Clock,
        keywords: 'check in check out cham cong nhanh vao ca ra ca',
        run: () => go('/ess'),
      },
      {
        id: 'act-theme',
        label: dark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối',
        hint: dark ? 'Chế độ sáng' : 'Chế độ tối',
        group: 'Thao tác nhanh',
        icon: dark ? Sun : Moon,
        keywords: 'giao dien sang toi dark light theme',
        run: () => {
          toggleDark();
          onClose();
        },
      },
      {
        id: 'act-locale',
        label: locale === 'vi' ? 'Chuyển ngôn ngữ sang Tiếng Anh (EN)' : 'Chuyển ngôn ngữ sang Tiếng Việt (VI)',
        hint: locale === 'vi' ? 'English' : 'Tiếng Việt',
        group: 'Thao tác nhanh',
        icon: Globe,
        keywords: 'ngon ngu language viet anh vi en',
        run: () => {
          setLocale(locale === 'vi' ? 'en' : 'vi');
          onClose();
        },
      },
    ];

    return [...nav, ...actions];
  }, [dark, isEmployeeOnly, locale, onClose, router, setLocale, toggleDark]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.keywords.includes(q) ||
        i.hint.toLowerCase().includes(q),
    );
  }, [items, query]);

  useEffect(() => {
    setActiveIndex(0);
    if (!open) setQuery('');
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((idx) => (filtered.length ? (idx + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((idx) => (filtered.length ? (idx - 1 + filtered.length) % filtered.length : 0));
      } else if (e.key === 'Enter' && filtered[activeIndex]) {
        e.preventDefault();
        filtered[activeIndex].run();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, filtered, onClose, open]);

  if (!open) return null;

  const grouped: Array<{ title: CommandItem['group']; entries: Array<{ item: CommandItem; flatIndex: number }> }> = [];
  let flatIdx = 0;
  for (const g of ['Đi tới màn hình', 'Thao tác nhanh'] as const) {
    const entries = filtered
      .filter((i) => i.group === g)
      .map((item) => ({ item, flatIndex: flatIdx++ }));
    if (entries.length > 0) grouped.push({ title: g, entries });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]"
      style={{ background: 'var(--surface-scrim)', backdropFilter: 'blur(6px)' }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Tìm nhanh QHRM"
        className="apple-sheet w-full max-w-lg overflow-hidden rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center gap-3 border-b px-4 py-3.5"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <Search className="h-4 w-4 shrink-0" style={{ color: 'var(--ink-tertiary)' }} />
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="qhrm-command-list"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm màn hình hoặc thao tác nhanh trong QHRM..."
            className="w-full bg-transparent text-sm outline-none"
          />
          <kbd
            className="rounded-md px-1.5 py-0.5 text-[11px] font-medium"
            style={{ background: 'var(--surface-subtle)', color: 'var(--ink-tertiary)' }}
          >
            ESC
          </kbd>
        </div>

        <div id="qhrm-command-list" role="listbox" className="max-h-[380px] overflow-y-auto p-2.5 space-y-3">
          {grouped.length === 0 ? (
            <p className="py-8 text-center text-sm" style={{ color: 'var(--ink-tertiary)' }}>
              Không tìm thấy kết quả phù hợp.
            </p>
          ) : (
            grouped.map((section) => (
              <div key={section.title} className="space-y-1">
                <p className="px-2.5 py-1 text-xs font-medium" style={{ color: 'var(--ink-tertiary)' }}>
                  {section.title}
                </p>
                {section.entries.map(({ item, flatIndex }) => {
                  const Icon = item.icon;
                  const active = flatIndex === activeIndex;
                  return (
                    <button
                      key={item.id}
                      role="option"
                      aria-selected={active}
                      type="button"
                      onMouseEnter={() => setActiveIndex(flatIndex)}
                      onClick={item.run}
                      className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm"
                      style={{
                        background: active ? 'var(--accent-soft)' : 'transparent',
                        color: active ? 'var(--accent-primary)' : 'var(--ink-primary)',
                      }}
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="truncate font-medium">{item.label}</span>
                      </span>
                      <span
                        className="hidden shrink-0 text-xs sm:inline"
                        style={{ color: active ? 'var(--accent-primary)' : 'var(--ink-tertiary)' }}
                      >
                        {item.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
