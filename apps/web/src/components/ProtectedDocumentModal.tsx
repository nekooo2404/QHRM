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

/**
 * True Copy-Protected Document Viewer:
 * Displays ONLY server-rendered rasterized PNG page images with dynamic watermark
 * (actor email + timestamp + IP) baked directly into pixels — zero selectable text or raw file URL.
 */
export function ProtectedDocumentModal({ doc, apiCtx, onClose }: Props) {
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [renderer, setRenderer] = useState('');
  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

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

    apiFetchProtectedImage(`/api/v1/core-hr/documents/${doc.id}/pages/${page}`, apiCtx)
      .then((res) => {
        if (!active) {
          URL.revokeObjectURL(res.objectUrl);
          return;
        }
        createdUrl = res.objectUrl;
        setImgUrl(res.objectUrl);
        setTotalPages(res.totalPages);
        setRenderer(res.renderer);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [doc, page, apiCtx]);

  if (!doc) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'var(--surface-scrim)', backdropFilter: 'blur(6px)' }}
      onClick={onClose}
    >
      <div
        className="apple-sheet relative flex max-h-[92vh] w-full max-w-3xl select-none flex-col overflow-hidden rounded-2xl"
        onContextMenu={(e) => e.preventDefault()}
        onCopy={(e) => e.preventDefault()}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between gap-3 border-b px-5 py-3.5"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--accent-primary)' }}>
              <ShieldCheck className="h-3.5 w-3.5" />
              Server-Watermarked PNG Viewer ({doc.algorithm} · {renderer || 'rasterizer'})
            </div>
            <h3 className="mt-0.5 text-sm font-semibold">{doc.fileName}</h3>
          </div>
          <div className="flex items-center gap-2">
            {totalPages > 1 && (
              <div className="inline-flex items-center gap-1 rounded-xl px-2 py-1 text-xs tabular-nums" style={{ background: 'var(--surface-subtle)' }}>
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="p-0.5 disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span>
                  {page} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="p-0.5 disabled:opacity-40"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
            <button type="button" onClick={onClose} className="pressable rounded-lg p-1.5" style={{ color: 'var(--ink-tertiary)' }}>
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4" style={{ background: 'var(--surface-canvas)' }}>
          {loading ? (
            <div className="flex h-[520px] items-center justify-center text-sm" style={{ color: 'var(--ink-secondary)' }}>
              Đang giải mã từ RustFS S3 + Vault KMS và đóng dấu Watermark trên server...
            </div>
          ) : imgUrl ? (
            <img
              src={imgUrl}
              alt={doc.fileName}
              draggable={false}
              className="mx-auto w-full max-w-[740px] rounded-xl shadow-sm pointer-events-none"
            />
          ) : null}
        </div>

        <div
          className="border-t px-5 py-2.5 text-xs"
          style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}
        >
          {doc.copyProtected
            ? 'Nội dung đã rasterize thành ảnh PNG đóng dấu Watermark động trực tiếp trên server — vô hiệu hóa copy text, kéo thả và tải bản gốc.'
            : 'Tài khoản HR Admin / Company Owner có quyền tải bản gốc từ bảng hồ sơ kèm nhật ký kiểm toán IP bất biến.'}
        </div>
      </div>
    </div>
  );
}
