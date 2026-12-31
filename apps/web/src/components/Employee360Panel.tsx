'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle,
  ArrowRightLeft,
  Building2,
  CalendarClock,
  Download,
  ExternalLink,
  Eye,
  FileLock2,
  FileText,
  ShieldCheck,
  UserX,
  Wallet,
} from 'lucide-react';
import type { HrDocumentCategory } from '@qhrm/shared';
import { apiDownloadBlob, apiRequest } from '@/lib/api';
import { CONTRACT_LABELS, PAYROLL_STATUS_LABELS, ROLE_LABELS, formatVnd } from '@/lib/format';
import { useWorkspace } from './WorkspaceProvider';
import { ConfirmActionDialog } from './ConfirmActionDialog';
import { ProtectedDocumentModal } from './ProtectedDocumentModal';
import { TableSkeleton } from './Skeletons';

const DOC_LABELS: Record<HrDocumentCategory, string> = {
  CONTRACT: 'Hợp đồng lao động',
  CONTRACT_ADDENDUM: 'Phụ lục hợp đồng',
  CONTRACT_RENEWAL: 'Gia hạn hợp đồng',
  SALARY_DECISION: 'Quyết định tăng lương',
  APPOINTMENT_DECISION: 'Quyết định bổ nhiệm',
  OFFBOARDING_DOSSIER: 'Hồ sơ nghỉ việc',
  ID_CARD: 'CCCD / Giấy tờ tùy thân',
};

export function Employee360Panel({
  employeeId,
  compact = false,
}: {
  employeeId: string;
  compact?: boolean;
}) {
  const { apiCtx, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'info' | 'docs' | 'attendance' | 'payroll'>('info');
  const [previewDoc, setPreviewDoc] = useState<any>(null);
  const [offboardOpen, setOffboardOpen] = useState(false);
  const [offboardReason, setOffboardReason] = useState('Nhân sự chủ động xin nghỉ việc theo thỏa thuận');

  const { data, isLoading, error } = useQuery({
    queryKey: ['employee-360', employeeId, apiCtx.actorEmail, apiCtx.legalEntityId],
    queryFn: () => apiRequest<any>(`/api/v1/core-hr/employees/${employeeId}/profile-360`, apiCtx),
  });

  if (isLoading) return <TableSkeleton rows={5} />;
  if (error || !data) {
    return (
      <div className="apple-card p-6 text-sm" style={{ color: 'var(--status-danger)' }}>
        {error instanceof Error ? error.message : 'Không tải được hồ sơ nhân viên 360°.'}
      </div>
    );
  }

  const emp = data.employee;

  async function handleOffboard() {
    try {
      await apiRequest(`/api/v1/core-hr/employees/${emp.id}/offboard`, apiCtx, {
        method: 'POST',
        body: JSON.stringify({ terminationReason: offboardReason }),
      });
      toast.success(`Đã hoàn tất thủ tục nghỉ việc cho ${emp.fullName} và đồng bộ SSO Outbox.`);
      setOffboardOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['employee-360', employeeId] });
      await queryClient.invalidateQueries({ queryKey: ['employees'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="apple-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="rounded-md px-2 py-0.5 text-xs font-semibold tabular-nums"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}
              >
                {emp.employeeCode}
              </span>
              <span
                className="rounded-full px-2.5 py-0.5 text-xs font-semibold"
                style={{
                  background: emp.status === 'ACTIVE' ? 'var(--status-success-bg)' : 'var(--status-danger-bg)',
                  color: emp.status === 'ACTIVE' ? 'var(--status-success)' : 'var(--status-danger)',
                }}
              >
                {emp.status}
              </span>
              <span className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                {emp.legalEntityCode} · {emp.departmentName}
              </span>
            </div>
            <h2 className="mt-2 text-xl font-semibold tracking-[-0.02em]">{emp.fullName}</h2>
            <p className="text-sm" style={{ color: 'var(--ink-secondary)' }}>
              {emp.jobTitle} · {ROLE_LABELS[emp.role] ?? emp.role} · {emp.email}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {compact && (
              <Link
                href={`/employees/${emp.id}`}
                className="pressable inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
                style={{ background: 'var(--surface-subtle)' }}
              >
                Mở trang riêng <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            )}
            {emp.status === 'ACTIVE' && data.canDownloadRaw && (
              <button
                type="button"
                onClick={() => setOffboardOpen(true)}
                className="pressable inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
                style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
              >
                <UserX className="h-3.5 w-3.5" />
                Cho nghỉ việc (Offboard)
              </button>
            )}
          </div>
        </div>

        {/* Compliance Pill */}
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
          {data.compliance.isCompliant ? (
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium"
              style={{ background: 'var(--status-success-bg)', color: 'var(--status-success)' }}
            >
              <ShieldCheck className="h-3.5 w-3.5" /> Đủ hồ sơ bắt buộc
            </span>
          ) : (
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium"
              style={{ background: 'var(--status-warning-bg)', color: 'var(--status-warning)' }}
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              Thiếu hồ sơ: {data.compliance.missingCategories.map((c: HrDocumentCategory) => DOC_LABELS[c]).join(', ')}
            </span>
          )}
        </div>
      </div>

      {/* 360° Sub-Tabs */}
      <div className="inline-flex flex-wrap rounded-xl p-1" style={{ background: 'var(--surface-subtle)' }}>
        {[
          { id: 'info', label: 'Thông tin & HĐ', icon: Building2 },
          { id: 'docs', label: `Kho Hồ sơ (${data.documents.length})`, icon: FileLock2 },
          { id: 'attendance', label: 'Công & Phép', icon: CalendarClock },
          { id: 'payroll', label: `Lương & Điều chuyển (${data.payslips.length})`, icon: Wallet },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as typeof tab)}
              className="pressable inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
              style={{
                background: active ? 'var(--surface-elevated)' : 'transparent',
                color: active ? 'var(--ink-primary)' : 'var(--ink-secondary)',
              }}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === 'info' && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="apple-card space-y-2 p-5 text-sm">
            <h3 className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--ink-tertiary)' }}>
              Định danh & Tài khoản ngân hàng (UNC)
            </h3>
            <InfoRow label="Số CCCD" value={emp.nationalId} mono />
            <InfoRow label="Số điện thoại" value={emp.phone} mono />
            <InfoRow label="Ngày vào làm" value={emp.hireDate} mono />
            <InfoRow label="Người phụ thuộc" value={String(emp.dependentsCount)} mono />
            <InfoRow label="Ngân hàng" value={`${emp.bankName || 'VCB'} · ${emp.bankBranch || 'CN TP.HCM'}`} />
            <InfoRow label="Số tài khoản" value={emp.bankAccountNumber || 'Chưa cập nhật'} mono />
          </div>

          <div className="apple-card space-y-2.5 p-5 text-sm">
            <h3 className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--ink-tertiary)' }}>
              Hợp đồng lao động ({data.contracts.length})
            </h3>
            {data.contracts.map((c: any) => (
              <div key={c.id} className="rounded-xl p-3 text-xs" style={{ background: 'var(--surface-canvas)' }}>
                <div className="flex items-center justify-between">
                  <span className="font-semibold">{c.contractNumber}</span>
                  <span className="rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}>
                    {c.status}
                  </span>
                </div>
                <p className="mt-1" style={{ color: 'var(--ink-secondary)' }}>
                  {CONTRACT_LABELS[c.contractType] ?? c.contractType} · {c.startDate} → {c.endDate ?? 'Không xác định'}
                </p>
                {c.baseSalaryVnd > 0 && (
                  <p className="mt-1 font-semibold tabular-nums" style={{ color: 'var(--accent-primary)' }}>
                    Lương cơ bản: {formatVnd(c.baseSalaryVnd)}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'docs' && (
        <div className="apple-card divide-y p-4" style={{ borderColor: 'var(--border-hairline)' }}>
          {data.documents.length === 0 ? (
            <p className="py-6 text-center text-sm" style={{ color: 'var(--ink-tertiary)' }}>
              Nhân sự chưa có tệp hồ sơ mã hóa nào trong Vault.
            </p>
          ) : (
            data.documents.map((d: any) => (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <div>
                  <p className="font-medium">{d.fileName}</p>
                  <p className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                    {DOC_LABELS[d.category as HrDocumentCategory] ?? d.category} · {d.algorithm} · {d.byteLength} bytes
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const meta = await apiRequest<any>(`/api/v1/core-hr/documents/${d.id}/preview`, apiCtx);
                        setPreviewDoc(meta);
                      } catch (err) {
                        handleApiError(err);
                      }
                    }}
                    className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium"
                    style={{ background: 'var(--surface-subtle)' }}
                  >
                    <Eye className="h-3.5 w-3.5" /> Xem bảo vệ (PNG)
                  </button>
                  {data.canDownloadRaw && (
                    <button
                      type="button"
                      onClick={() =>
                        apiDownloadBlob(`/api/v1/core-hr/documents/${d.id}/download`, apiCtx, d.fileName).catch(handleApiError)
                      }
                      className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-white"
                      style={{ background: 'var(--accent-primary)' }}
                    >
                      <Download className="h-3.5 w-3.5" /> Tải gốc
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'attendance' && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="apple-card p-5">
            <h3 className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--ink-tertiary)' }}>
              Quỹ phép năm
            </h3>
            {data.leaveBalances.map((b: any) => (
              <div key={b.id} className="mt-3 rounded-xl p-3 text-xs tabular-nums" style={{ background: 'var(--surface-canvas)' }}>
                <p className="font-semibold">Năm {b.year}</p>
                <p className="mt-1" style={{ color: 'var(--ink-secondary)' }}>
                  Tiêu chuẩn: {b.entitledDays} · Thâm niên: +{b.seniorityDays} · Đã dùng: {b.usedDays} · Chờ duyệt: {b.pendingDays}
                </p>
              </div>
            ))}
          </div>
          <div className="apple-card p-5">
            <h3 className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--ink-tertiary)' }}>
              Chấm công gần đây ({data.recentAttendance.length})
            </h3>
            <div className="mt-3 space-y-2 text-xs tabular-nums">
              {data.recentAttendance.map((a: any) => (
                <div key={a.id} className="flex items-center justify-between rounded-xl px-3 py-2" style={{ background: 'var(--surface-canvas)' }}>
                  <span>{a.workDate}</span>
                  <span>
                    {a.checkInTime ?? '—'} → {a.checkOutTime ?? '—'} ({a.workedHours}h)
                  </span>
                  <span className="font-semibold">{a.status}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'payroll' && (
        <div className="space-y-4">
          <div className="apple-card p-5">
            <h3 className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--ink-tertiary)' }}>
              Lịch sử Phiếu lương ({data.payslips.length})
            </h3>
            <div className="mt-3 space-y-2">
              {data.payslips.map((s: any) => (
                <div key={s.id} className="flex items-center justify-between rounded-xl px-4 py-3 text-sm" style={{ background: 'var(--surface-canvas)' }}>
                  <div>
                    <p className="font-semibold">
                      Tháng {s.periodMonth}/{s.periodYear}
                    </p>
                    <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                      {PAYROLL_STATUS_LABELS[s.runStatus] ?? s.runStatus}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="tabular-nums font-semibold" style={{ color: 'var(--accent-primary)' }}>
                      {formatVnd(s.netPayVnd)}
                    </span>
                    <Link
                      href={`/payroll/payslips/${s.id}`}
                      className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium"
                      style={{ background: 'var(--surface-elevated)' }}
                    >
                      <FileText className="h-3.5 w-3.5" /> Mở link phiếu
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {data.transfers.length > 0 && (
            <div className="apple-card p-5">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--ink-tertiary)' }}>
                <ArrowRightLeft className="h-3.5 w-3.5" /> Lịch sử Điều chuyển Pháp nhân ({data.transfers.length})
              </h3>
              <div className="mt-3 space-y-2 text-xs">
                {data.transfers.map((tr: any) => (
                  <div key={tr.id} className="rounded-xl p-3" style={{ background: 'var(--surface-canvas)' }}>
                    <span className="font-semibold">{tr.effectiveDate}</span> · {tr.reason} (Duyệt bởi {tr.approvedBy})
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <ProtectedDocumentModal doc={previewDoc} apiCtx={apiCtx} onClose={() => setPreviewDoc(null)} />

      <ConfirmActionDialog
        open={offboardOpen}
        title={`Xác nhận cho nghỉ việc: ${emp.fullName}`}
        description="Thao tác này sẽ chuyển trạng thái nhân sự sang TERMINATED, chấm dứt HĐLĐ hiệu lực, tự động phát sự kiện EMPLOYEE_TERMINATED tới SSO Outbox để thu hồi tài khoản đăng nhập, và đánh dấu yêu cầu hồ sơ nghỉ việc bắt buộc."
        confirmLabel="Xác nhận Offboard"
        confirmKeyword="OFFBOARD"
        tone="danger"
        onCancel={() => setOffboardOpen(false)}
        onConfirm={handleOffboard}
      />
    </div>
  );
}

function InfoRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between border-b py-1.5" style={{ borderColor: 'var(--border-hairline)' }}>
      <span className="text-xs" style={{ color: 'var(--ink-secondary)' }}>{label}</span>
      <span className={`text-xs font-medium ${mono ? 'tabular-nums' : ''}`}>{value}</span>
    </div>
  );
}
