'use client';

import { useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  Camera,
  CheckCircle2,
  FileScan,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Upload,
  AlertCircle,
} from 'lucide-react';
import type {
  DependentRelationship,
  EmployeeGender,
  OcrDocumentType,
  OcrExtractionSource,
} from '@qhrm/shared';
import { apiRequest, type ApiContextHeaders } from '@/lib/api';

export interface OcrExtractedFields {
  documentType: OcrDocumentType;
  source: OcrExtractionSource;
  confidence: number;
  nationalId: string | null;
  oldNationalId: string | null;
  fullName: string | null;
  lastName: string | null;
  firstName: string | null;
  dateOfBirth: string | null;
  gender: EmployeeGender | null;
  permanentAddress: string | null;
  issueDate: string | null;
  issuePlace: string | null;
  birthCertificateNo: string | null;
  suggestedRelationship: DependentRelationship | null;
  warnings: string[];
}

export interface ScannedImageFile {
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  contentBase64: string;
  previewDataUrl: string;
}

const SOURCE_BADGES: Record<OcrExtractionSource, { label: string; tone: 'success' | 'accent' | 'warning' }> = {
  CCCD_QR: { label: 'QR Bộ Công An', tone: 'success' },
  VISION_AI: { label: 'Vision AI', tone: 'success' },
  CCCD_MRZ: { label: 'MRZ Mặt sau', tone: 'accent' },
  LOCAL_TESSERACT: { label: 'OCR Tiếng Việt', tone: 'accent' },
  MANUAL_FALLBACK: { label: 'Sẵn sàng lưu Vault', tone: 'warning' },
};

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function inferImageMime(file: File): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (ALLOWED_IMAGE_MIMES.has(file.type)) {
    return file.type as 'image/jpeg' | 'image/png' | 'image/webp';
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return null;
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function IdentityOcrScannerCard({
  documentType,
  apiCtx,
  employeeId,
  saveToVaultImmediately = false,
  onScanned,
  onClear,
  onError,
}: {
  documentType: OcrDocumentType;
  apiCtx: ApiContextHeaders;
  employeeId?: string;
  saveToVaultImmediately?: boolean;
  onScanned: (payload: {
    extracted: OcrExtractedFields;
    file: ScannedImageFile;
    vaultDocument: { id: string; fileName: string; category: string; byteLength: number } | null;
  }) => void;
  onClear?: () => void;
  onError?: (err: unknown) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const [scanning, setScanning] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [result, setResult] = useState<OcrExtractedFields | null>(null);
  const [savedVaultDoc, setSavedVaultDoc] = useState<{ id: string; fileName: string } | null>(null);

  const isDependent = documentType === 'DEPENDENT_DOC';

  async function processFile(file: File) {
    const mimeType = inferImageMime(file);
    if (!mimeType) {
      toast.error('Chỉ hỗ trợ ảnh định dạng JPG, PNG hoặc WebP.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error('Dung lượng ảnh vượt quá giới hạn 10 MB.');
      return;
    }

    setScanning(true);
    try {
      const dataUrl = await readDataUrl(file);
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      setPreviewUrl(dataUrl);
      setFileName(file.name);

      const res = await apiRequest<{
        extracted: OcrExtractedFields;
        vaultDocument: { id: string; fileName: string; category: string; byteLength: number } | null;
      }>('/api/v1/core-hr/ocr/scan-identity', apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          documentType,
          fileName: file.name,
          mimeType,
          contentBase64: base64,
          ...(employeeId ? { employeeId } : {}),
          saveToVault: Boolean(employeeId && saveToVaultImmediately),
        }),
      });

      setResult(res.extracted);
      setSavedVaultDoc(res.vaultDocument ? { id: res.vaultDocument.id, fileName: res.vaultDocument.fileName } : null);

      onScanned({
        extracted: res.extracted,
        file: {
          fileName: file.name,
          mimeType,
          contentBase64: base64,
          previewDataUrl: dataUrl,
        },
        vaultDocument: res.vaultDocument,
      });

      if (res.extracted.confidence > 0) {
        const badge = SOURCE_BADGES[res.extracted.source].label;
        toast.success(
          `Đã tự động điền thông tin từ ${badge}${res.vaultDocument ? ' và lưu mã hóa vào Vault' : ''}.`,
        );
      } else {
        toast.info('Ảnh đã sẵn sàng lưu mã hóa Vault — bạn có thể tự nhập các trường còn thiếu.');
      }
    } catch (err) {
      setPreviewUrl(null);
      setFileName(null);
      setResult(null);
      if (onError) onError(err);
      else toast.error(err instanceof Error ? err.message : 'Không thể quét ảnh tài liệu.');
    } finally {
      setScanning(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (cameraInputRef.current) cameraInputRef.current.value = '';
    }
  }

  function handleReset() {
    setPreviewUrl(null);
    setFileName(null);
    setResult(null);
    setSavedVaultDoc(null);
    onClear?.();
  }

  const badgeMeta = result ? SOURCE_BADGES[result.source] : null;

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const dropped = e.dataTransfer.files?.[0];
        if (dropped) void processFile(dropped);
      }}
      className="rounded-2xl border p-4 transition-colors"
      style={{
        background: dragging ? 'var(--accent-soft)' : 'var(--surface-canvas)',
        borderColor: dragging ? 'var(--accent-primary)' : 'var(--border-hairline)',
      }}
      aria-live="polite"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
            style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}
          >
            {scanning ? <Loader2 className="h-5 w-5 animate-spin" /> : <FileScan className="h-5 w-5" />}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold">
                {isDependent ? 'Quét Giấy khai sinh / CCCD người phụ thuộc' : 'Quét ảnh CCCD tự động điền hồ sơ'}
              </p>
              <span
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}
              >
                <Sparkles className="h-3 w-3" /> QR + OCR nội bộ
              </span>
            </div>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-secondary)' }}>
              {isDependent
                ? 'Chụp hoặc tải ảnh Giấy khai sinh / CCCD (JPG, PNG, WebP) để tự điền họ tên, ngày sinh, số định danh và mã hóa lưu Vault.'
                : 'Chụp mặt trước CCCD gắn chip (có mã QR) hoặc tải ảnh từ máy để tự điền Họ tên, Số CCCD, Ngày sinh, Địa chỉ & lưu mã hóa AES-256.'}
            </p>
          </div>
        </div>

        {previewUrl && !scanning && (
          <button
            type="button"
            onClick={handleReset}
            className="btn-secondary min-h-[34px] px-2.5 py-1 text-xs"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Quét ảnh khác
          </button>
        )}
      </div>

      {/* Hidden native inputs */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        className="hidden"
        disabled={scanning}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void processFile(f);
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        disabled={scanning}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void processFile(f);
        }}
      />

      {!previewUrl ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={scanning}
            onClick={() => cameraInputRef.current?.click()}
            className="btn-primary min-h-[38px] px-3.5 py-1.5 text-xs"
          >
            <Camera className="h-4 w-4" /> Chụp ảnh
          </button>
          <button
            type="button"
            disabled={scanning}
            onClick={() => fileInputRef.current?.click()}
            className="btn-secondary min-h-[38px] px-3.5 py-1.5 text-xs"
          >
            <Upload className="h-4 w-4" /> Chọn ảnh từ máy
          </button>
          <span className="text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
            hoặc kéo thả ảnh vào khung này (tối đa 10 MB)
          </span>
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-start">
          {/* Thumbnail */}
          <div
            className="relative h-24 w-36 shrink-0 overflow-hidden rounded-xl border"
            style={{ borderColor: 'var(--border-hairline)', background: 'var(--surface-elevated)' }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previewUrl} alt={fileName ?? 'Ảnh giấy tờ đã quét'} className="h-full w-full object-cover" />
          </div>

          {/* Scan status & extracted summary */}
          <div className="min-w-0 flex-1 space-y-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate font-medium">{fileName}</span>
              {scanning && (
                <span className="inline-flex items-center gap-1" style={{ color: 'var(--accent-primary)' }}>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Đang đọc QR & OCR...
                </span>
              )}
              {badgeMeta && result && !scanning && (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium tabular-nums"
                  style={{
                    background:
                      badgeMeta.tone === 'success'
                        ? 'var(--status-success-bg)'
                        : badgeMeta.tone === 'warning'
                          ? 'var(--status-warning-bg)'
                          : 'var(--accent-soft)',
                    color:
                      badgeMeta.tone === 'success'
                        ? 'var(--status-success)'
                        : badgeMeta.tone === 'warning'
                          ? 'var(--status-warning)'
                          : 'var(--accent-primary)',
                  }}
                >
                  <CheckCircle2 className="h-3 w-3" />
                  {badgeMeta.label}
                  {result.confidence > 0 ? ` · ${Math.round(result.confidence * 100)}%` : ''}
                </span>
              )}
              {savedVaultDoc && (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                  style={{ background: 'var(--status-success-bg)', color: 'var(--status-success)' }}
                >
                  <ShieldCheck className="h-3 w-3" /> Đã lưu mã hóa Vault
                </span>
              )}
            </div>

            {result && !scanning && result.warnings.length > 0 && (
              <div
                className="flex items-start gap-1.5 rounded-xl px-3 py-2 text-[11px]"
                style={{ background: 'var(--status-warning-bg)', color: 'var(--status-warning)' }}
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{result.warnings[0]}</span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
