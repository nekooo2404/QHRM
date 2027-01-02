'use client';

import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ShieldCheck, X } from 'lucide-react';
import { apiFetchProtectedImage, type ApiContextHeaders } from '@/lib/api';

interface Props {
  doc: {
    id: string;
    fileName: string;
    category: string;
    algorithm: string;
    canDownloadRaw: boolean;
    copyProtected: boolean;
    totalPages: number;
    watermarkText: string;
  } | null;
  apiCtx: ApiContextHeaders;
  onClose: () => void;
}

export function ProtectedDocumentModal({ doc, apiCtx, onClose }: Props) {
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!doc) return;
    setPage(1);
    setTotalPages(doc.totalPages || 1);
  }, [doc]);

  useEffect(() => {
    if (!doc) return;
    let active = true;
    let createdUrl: string | null = null;
    setLoading(true);
    setLoadError(null);

    apiFetchProtectedImage(`/api/v1/core-hr/documents/${doc.id}/pages/${page}`, apiCtx)
      .then((res) => {
        if (!active) {
          URL.revokeObjectURL(res.objectUrl);
          return;
        }
        createdUrl = res.objectUrl;
        setImgUrl(res.objectUrl);
        setTotalPages(res.totalPages);
      })
      .catch((err) => {
        if (active) {
          setImgUrl(null);
          setLoadError(err instanceof Error ? err.message : 'Không thể tải trang tài liệu bảo vệ.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [doc, page, apiCtx]);

  useEffect(() => {
    if (!doc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [doc, onClose]);

  if (!doc) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'var(--surface-scrim)', backdropFilter: 'blur(6px)' }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={doc.fileName}
        className="apple-sheet relative flex max-h-[92vh] w-full max-w-3xl select-none flex-col overflow-hidden rounded-2xl"
        onContextMenu={(e) => e.preventDefault()}
        onCopy={(e) => e.preventDefault()}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between gap-3 border-b px-5 py-4"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div className="min-w-0">
            <h3 className="truncate text-base font-semibold">{doc.fileName}</h3>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs" style={{ color: 'var(--ink-secondary)' }}>
              <ShieldCheck className="h-3.5 w-3.5" style={{ color: 'var(--status-success)' }} />
              Tài liệu được bảo vệ bản quyền và gắn dấu người xem
            </p>
          </div>
          <div className="flex items-center gap-2">
            {totalPages > 1 && (
              <div className="inline-flex items-center gap-1 rounded-xl px-2 py-1 text-xs tabular-nums" style={{ background: 'var(--surface-subtle)' }}>
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="flex h-8 w-8 items-center justify-center rounded-lg disabled:opacity-40"
                  aria-label="Trang trước"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="px-1 font-medium">
                  {page} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="flex h-8 w-8 items-center justify-center rounded-lg disabled:opacity-40"
                  aria-label="Trang sau"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              className="pressable flex h-10 w-10 items-center justify-center rounded-xl"
              style={{ background: 'var(--surface-subtle)', color: 'var(--ink-secondary)' }}
              aria-label="Đóng"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4" style={{ background: 'var(--surface-canvas)' }}>
          {loading ? (
            <div className="flex h-[520px] items-center justify-center text-sm" style={{ color: 'var(--ink-secondary)' }}>
              Đang mở tài liệu bảo mật...
            </div>
          ) : loadError ? (
            <div className="flex h-[320px] items-center justify-center text-center text-sm" style={{ color: 'var(--status-danger)' }}>
              {loadError}
            </div>
          ) : imgUrl ? (
            <img
              src={imgUrl}
              alt={doc.fileName}
              draggable={false}
              className="pointer-events-none mx-auto w-full max-w-[740px] rounded-xl shadow-sm"
            />
          ) : null}
        </div>

        <div
          className="border-t px-5 py-3 text-xs"
          style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}
        >
          {doc.copyProtected
            ? 'Tài liệu hiển thị ở chế độ chỉ xem để bảo mật thông tin nội bộ.'
            : 'Bạn có quyền tải bản gốc trực tiếp từ danh sách hồ sơ khi cần.'}
        </div>
      </div>
    </div>
  );
}
