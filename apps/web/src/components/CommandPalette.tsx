'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import {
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
        label: 'Không gian của tôi (Chấm công · Phép · Phiếu lương)',
        hint: '/ess',
        group: 'Đi tới màn hình',
        icon: UserCircle,
        keywords: 'ess ca nhan cham cong phep phieu luong',
        run: () => go('/ess'),
      },
      {
        id: 'go-dashboard',
        label: 'Tổng quan hôm nay',
        hint: '/',
        group: 'Đi tới màn hình',
        icon: LayoutDashboard,
        keywords: 'tong quan dashboard home trang chu',
        run: () => go('/'),
      },
      ...(!isEmployeeOnly
        ? [
            {
              id: 'go-employees',
              label: 'Danh sách Nhân sự & Hồ sơ',
              hint: '/employees',
              group: 'Đi tới màn hình' as const,
              icon: Users,
              keywords: 'nhan su nhan vien ho so hop dong phong ban',
              run: () => go('/employees'),
            },
            {
              id: 'go-attendance',
              label: 'Chấm công, Duyệt đơn & Chốt công',
              hint: '/attendance',
              group: 'Đi tới màn hình' as const,
              icon: CalendarClock,
              keywords: 'cham cong duyet don nghi phep tang ca chot cong ca lam viec',
              run: () => go('/attendance'),
            },
            {
              id: 'go-payroll',
              label: 'Tính lương, Thưởng & Phiếu lương',
              hint: '/payroll',
              group: 'Đi tới màn hình' as const,
              icon: Wallet,
              keywords: 'luong bang luong thuong khau tru quyet toan thue',
              run: () => go('/payroll'),
            },
            {
              id: 'go-settings',
              label: 'Cài đặt Công ty, Phòng ban & Chính sách',
              hint: '/settings',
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
        hint: 'Đi tới màn hình chấm công nhanh',
        group: 'Thao tác nhanh',
        icon: Clock,
        keywords: 'check in check out cham cong nhanh vao ca ra ca',
        run: () => go('/ess'),
      },
      {
        id: 'act-theme',
        label: dark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối',
        hint: dark ? 'Light mode' : 'Dark mode',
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

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]"
          style={{ background: 'var(--surface-scrim)', backdropFilter: 'blur(6px)' }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Tìm nhanh"
            className="apple-sheet w-full max-w-lg overflow-hidden rounded-2xl"
            initial={{ opacity: 0, scale: 0.97, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -6 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.24 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-center gap-3 border-b px-4 py-3.5"
              style={{ borderColor: 'var(--border-hairline)' }}
            >
              <Search className="h-4 w-4 shrink-0" style={{ color: 'var(--ink-tertiary)' }} />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Nhập tên màn hình hoặc thao tác cần làm..."
                className="w-full bg-transparent text-sm outline-none"
              />
              <kbd
                className="rounded-md px-1.5 py-0.5 text-[11px] font-medium"
                style={{ background: 'var(--surface-subtle)', color: 'var(--ink-tertiary)' }}
              >
                ESC
              </kbd>
            </div>

            <div className="max-h-[360px] overflow-y-auto p-2">
              {filtered.length === 0 ? (
                <p className="py-8 text-center text-sm" style={{ color: 'var(--ink-tertiary)' }}>
                  Không tìm thấy kết quả phù hợp.
                </p>
              ) : (
                filtered.map((item, idx) => {
                  const Icon = item.icon;
                  const active = idx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={item.run}
                      className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors"
                      style={{
                        background: active ? 'var(--accent-soft)' : 'transparent',
                        color: active ? 'var(--accent-primary)' : 'var(--ink-primary)',
                      }}
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="truncate font-medium">{item.label}</span>
                      </span>
                      <span
                        className="shrink-0 text-xs"
                        style={{ color: active ? 'var(--accent-primary)' : 'var(--ink-tertiary)' }}
                      >
                        {item.group === 'Thao tác nhanh' ? item.hint : ''}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
