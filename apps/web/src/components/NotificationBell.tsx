'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Bell,
  CalendarClock,
  CheckCheck,
  CheckCircle2,
  Info,
  Wallet,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useWorkspace } from './WorkspaceProvider';

interface NotificationItem {
  id: string;
  category: string;
  title: string;
  body: string;
  actionUrl: string | null;
  isRead: boolean;
  createdAt: string;
}

function formatRelativeVi(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'Vừa xong';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} phút trước`;
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)} giờ trước`;
  return new Date(iso).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
}

function categoryIcon(category: string) {
  switch (category) {
    case 'APPROVAL':
      return CheckCircle2;
    case 'ATTENDANCE':
      return CalendarClock;
    case 'PAYROLL':
      return Wallet;
    default:
      return Info;
  }
}

export function NotificationBell() {
  const { apiCtx, authenticated } = useWorkspace();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [pushSupported, setPushSupported] = useState(false);
  const [pushPermission, setPushPermission] = useState<string>('default');
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setPushSupported(true);
      setPushPermission(Notification.permission);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const { data } = useQuery({
    queryKey: ['notifications-inbox', apiCtx.actorEmail],
    enabled: authenticated,
    refetchInterval: 45_000,
    queryFn: () =>
      apiRequest<{ unreadCount: number; items: NotificationItem[] }>(
        '/api/v1/notifications?limit=25',
        apiCtx,
      ),
  });

  const unreadCount = data?.unreadCount ?? 0;
  const items = data?.items ?? [];

  async function handleOpenItem(item: NotificationItem) {
    if (!item.isRead) {
      try {
        await apiRequest(`/api/v1/notifications/${item.id}/read`, apiCtx, { method: 'POST' });
        await queryClient.invalidateQueries({ queryKey: ['notifications-inbox'] });
      } catch {
        // Non-blocking
      }
    }
    setOpen(false);
    if (item.actionUrl) {
      router.push(item.actionUrl);
    }
  }

  async function handleMarkAllRead() {
    try {
      await apiRequest('/api/v1/notifications/read-all', apiCtx, { method: 'POST' });
      await queryClient.invalidateQueries({ queryKey: ['notifications-inbox'] });
    } catch {
      toast.error('Không thể đánh dấu đã đọc.');
    }
  }

  async function handleEnableBrowserPush() {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    const perm = await Notification.requestPermission();
    setPushPermission(perm);
    if (perm === 'granted') {
      toast.success('Đã bật thông báo trình duyệt thành công.');
    } else if (perm === 'denied') {
      toast.info('Trình duyệt đang chặn thông báo. Bạn có thể mở lại trong cài đặt trình duyệt.');
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="pressable relative flex h-10 w-10 items-center justify-center rounded-xl"
        style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}
        aria-label={`Thông báo${unreadCount > 0 ? ` (${unreadCount} chưa đọc)` : ''}`}
        aria-expanded={open}
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span
            className="absolute -right-1 -top-1 flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums text-white"
            style={{ background: 'var(--status-danger)' }}
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Hộp thư thông báo"
          className="absolute right-0 top-12 z-50 w-[340px] overflow-hidden rounded-2xl sm:w-[380px]"
          style={{
            background: 'var(--surface-elevated)',
            boxShadow: 'var(--shadow-sheet)',
            border: '1px solid var(--border-strong)',
          }}
        >
          <div
            className="flex items-center justify-between gap-2 border-b px-4 py-3"
            style={{ borderColor: 'var(--border-hairline)' }}
          >
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold">Thông báo</span>
              {unreadCount > 0 && (
                <span className="badge badge-info tabular-nums">{unreadCount} mới</span>
              )}
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium hover:underline"
                style={{ color: 'var(--accent-primary)' }}
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Đọc tất cả
              </button>
            )}
          </div>

          {pushSupported && pushPermission === 'default' && (
            <div
              className="flex items-center justify-between gap-2 border-b px-4 py-2 text-xs"
              style={{
                borderColor: 'var(--border-hairline)',
                background: 'var(--accent-soft)',
                color: 'var(--accent-primary)',
              }}
            >
              <span>Nhận thông báo duyệt đơn ngay khi mở trình duyệt</span>
              <button
                type="button"
                onClick={handleEnableBrowserPush}
                className="shrink-0 rounded-lg px-2.5 py-1 font-semibold text-white"
                style={{ background: 'var(--accent-primary)' }}
              >
                Bật ngay
              </button>
            </div>
          )}

          <div className="max-h-[380px] overflow-y-auto divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
            {items.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                Chưa có thông báo nào. Khi có đơn cần duyệt, nhắc chấm công hoặc bảng lương mới, bạn sẽ thấy ngay tại đây.
              </div>
            ) : (
              items.map((item) => {
                const Icon = categoryIcon(item.category);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void handleOpenItem(item)}
                    className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors"
                    style={{
                      background: item.isRead ? 'transparent' : 'var(--accent-soft)',
                    }}
                  >
                    <span
                      className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                      style={{
                        background: 'var(--surface-subtle)',
                        color: 'var(--accent-primary)',
                      }}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold">{item.title}</span>
                        <span className="shrink-0 text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
                          {formatRelativeVi(item.createdAt)}
                        </span>
                      </div>
                      <p className="m-0 line-clamp-2 text-xs leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                        {item.body}
                      </p>
                    </div>
                    {!item.isRead && (
                      <span
                        className="mt-2 h-2 w-2 shrink-0 rounded-full"
                        style={{ background: 'var(--accent-primary)' }}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
