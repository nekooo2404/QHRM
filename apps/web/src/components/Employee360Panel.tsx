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
  FileSignature,
  FileText,
  Pencil,
  ShieldCheck,
  UserX,
  Wallet,
} from 'lucide-react';
import type { ContractType, HrDocumentCategory, SystemRole } from '@qhrm/shared';
import { apiDownloadBlob, apiRequest } from '@/lib/api';
import {
  CONTRACT_LABELS,
  CONTRACT_STATUS_LABELS,
  EMPLOYEE_STATUS_LABELS,
  PAYROLL_STATUS_LABELS,
  ROLE_LABELS,
  formatFileSize,
  formatVnd,
} from '@/lib/format';
import { useWorkspace } from './WorkspaceProvider';
import { ConfirmActionDialog } from './ConfirmActionDialog';
import { ProtectedDocumentModal } from './ProtectedDocumentModal';
import { SlideOverSheet } from './SlideOverSheet';
import { SegmentedTabs } from './SegmentedTabs';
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

const ATTENDANCE_STATUS_LABELS: Record<string, string> = {
  PRESENT: 'Đúng giờ',
  LATE: 'Đi muộn',
  MISSING_CHECKOUT: 'Quên chấm ra',
  ABSENT: 'Vắng mặt',
  LEAVE: 'Nghỉ phép',
};

export function Employee360Panel({
  employeeId,
  compact = false,
}: {
  employeeId: string;
  compact?: boolean;
}) {
  const { apiCtx, bootstrap, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'info' | 'docs' | 'attendance' | 'payroll'>('info');
  const [previewDoc, setPreviewDoc] = useState<any>(null);
  const [offboardOpen, setOffboardOpen] = useState(false);
  const [offboardReason] = useState('Nhân sự chủ động xin nghỉ việc theo thỏa thuận');

  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState({
    firstName: '',
    lastName: '',
    jobTitle: '',
    departmentId: '',
    role: 'EMPLOYEE' as SystemRole,
    dependentsCount: 0,
    nationalId: '',
    phone: '',
    bankName: 'VCB',
    bankAccountNumber: '',
    bankBranch: '',
  });

  const [renewOpen, setRenewOpen] = useState(false);
  const [renewForm, setRenewForm] = useState({
    contractNumber: '',
    contractType: 'FIXED_TERM_12M' as ContractType,
    startDate: new Date().toISOString().slice(0, 10),
    endDate: '',
    baseSalaryVnd: 15_000_000,
    insuranceSalaryVnd: '',
    taxableAllowanceVnd: 0,
    nonTaxableAllowanceVnd: 0,
  });

  const { data, isLoading, error } = useQuery({
    queryKey: ['employee-360', employeeId, apiCtx.actorEmail, apiCtx.legalEntityId],
    queryFn: () => apiRequest<any>(`/api/v1/core-hr/employees/${employeeId}/profile-360`, apiCtx),
  });

  const { data: deptList } = useQuery({
    queryKey: ['entity-departments', data?.employee?.legalEntityId, apiCtx.actorEmail],
    enabled: Boolean(editOpen && data?.employee?.legalEntityId),
    queryFn: () =>
      apiRequest<any[]>(
        `/api/v1/core-hr/departments?legalEntityId=${data.employee.legalEntityId}`,
        apiCtx,
      ),
  });

  if (isLoading) return <TableSkeleton rows={5} />;
  if (error || !data) {
    return (
      <div className="apple-card p-6 text-sm" style={{ color: 'var(--status-danger)' }}>
        {error instanceof Error ? error.message : 'Không tải được hồ sơ nhân viên.'}
      </div>
    );
  }

  const emp = data.employee;
  const activeContract = data.contracts.find((c: any) => c.status === 'ACTIVE') ?? data.contracts[0] ?? null;

  function openEditModal() {
    setEditForm({
      firstName: emp.firstName ?? '',
      lastName: emp.lastName ?? '',
      jobTitle: emp.jobTitle ?? '',
      departmentId: emp.departmentId ?? '',
      role: emp.role as SystemRole,
      dependentsCount: emp.dependentsCount ?? 0,
      nationalId: emp.nationalId ?? '',
      phone: emp.phone ?? '',
      bankName: emp.bankName || 'VCB',
      bankAccountNumber: emp.bankAccountNumber ?? '',
      bankBranch: emp.bankBranch ?? '',
    });
    setEditOpen(true);
  }

  function openRenewModal() {
    const today = new Date();
    const startIso = today.toISOString().slice(0, 10);
    const priorCount = activeContract?.priorFixedTermCount ?? 0;
    const isCurrentFixed =
      activeContract?.contractType === 'FIXED_TERM_12M' ||
      activeContract?.contractType === 'FIXED_TERM_36M';
    const effectiveFixed = isCurrentFixed ? Math.max(1, priorCount) : priorCount;
    const suggestedType: ContractType =
      activeContract?.contractType === 'INDEFINITE' || effectiveFixed >= 2
        ? 'INDEFINITE'
        : activeContract?.contractType === 'PROBATION'
          ? 'FIXED_TERM_12M'
          : 'FIXED_TERM_36M';
    const nextEnd =
      suggestedType === 'INDEFINITE'
        ? ''
        : new Date(
            Date.UTC(
              today.getUTCFullYear() + (suggestedType === 'FIXED_TERM_36M' ? 3 : 1),
              today.getUTCMonth(),
              today.getUTCDate(),
            ),
          )
            .toISOString()
            .slice(0, 10);

    setRenewForm({
      contractNumber: '',
      contractType: suggestedType,
      startDate: startIso,
      endDate: nextEnd,
      baseSalaryVnd: activeContract?.baseSalaryVnd || 15_000_000,
      insuranceSalaryVnd: activeContract?.insuranceSalaryVnd ? String(activeContract.insuranceSalaryVnd) : '',
      taxableAllowanceVnd: activeContract?.taxableAllowanceVnd ?? 0,
      nonTaxableAllowanceVnd: activeContract?.nonTaxableAllowanceVnd ?? 0,
    });
    setRenewOpen(true);
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest(`/api/v1/core-hr/employees/${emp.id}`, apiCtx, {
        method: 'PATCH',
        body: JSON.stringify({
          firstName: editForm.firstName,
          lastName: editForm.lastName,
          jobTitle: editForm.jobTitle,
          departmentId: editForm.departmentId || null,
          role: editForm.role,
          dependentsCount: Number(editForm.dependentsCount),
          nationalId: editForm.nationalId,
          phone: editForm.phone,
          bankName: editForm.bankName,
          bankAccountNumber: editForm.bankAccountNumber,
          bankBranch: editForm.bankBranch,
        }),
      });
      toast.success(`Đã cập nhật hồ sơ của ${editForm.lastName} ${editForm.firstName}.`);
      setEditOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['employee-360', employeeId] });
      await queryClient.invalidateQueries({ queryKey: ['employees'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleRenewContract(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest(`/api/v1/core-hr/employees/${emp.id}/contracts/renew`, apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          contractNumber: renewForm.contractNumber.trim() || undefined,
          contractType: renewForm.contractType,
          startDate: renewForm.startDate,
          endDate: renewForm.contractType === 'INDEFINITE' ? null : renewForm.endDate || null,
          baseSalaryVnd: Number(renewForm.baseSalaryVnd),
          insuranceSalaryVnd: renewForm.insuranceSalaryVnd
            ? Number(renewForm.insuranceSalaryVnd)
            : undefined,
          taxableAllowanceVnd: Number(renewForm.taxableAllowanceVnd || 0),
          nonTaxableAllowanceVnd: Number(renewForm.nonTaxableAllowanceVnd || 0),
        }),
      });
      toast.success(`Đã tái ký ${CONTRACT_LABELS[renewForm.contractType]} cho ${emp.fullName}.`);
      setRenewOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['employee-360', employeeId] });
      await queryClient.invalidateQueries({ queryKey: ['employees'] });
      await queryClient.invalidateQueries({ queryKey: ['overview'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleOffboard() {
    try {
      await apiRequest(`/api/v1/core-hr/employees/${emp.id}/offboard`, apiCtx, {
        method: 'POST',
        body: JSON.stringify({ terminationReason: offboardReason }),
      });
      toast.success(`Đã hoàn tất thủ tục nghỉ việc cho ${emp.fullName}.`);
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
                className="rounded-full px-2.5 py-0.5 text-xs font-medium"
                style={{
                  background: emp.status === 'ACTIVE' ? 'var(--status-success-bg)' : 'var(--status-danger-bg)',
                  color: emp.status === 'ACTIVE' ? 'var(--status-success)' : 'var(--status-danger)',
                }}
              >
                {EMPLOYEE_STATUS_LABELS[emp.status] ?? emp.status}
              </span>
              {emp.ssoAccountStatus && (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium"
                  style={{
                    background:
                      emp.ssoAccountStatus === 'LINKED'
                        ? 'var(--accent-soft)'
                        : emp.ssoAccountStatus === 'SYNC_FAILED'
                          ? 'var(--status-danger-bg)'
                          : 'var(--status-warning-bg)',
                    color:
                      emp.ssoAccountStatus === 'LINKED'
                        ? 'var(--accent-primary)'
                        : emp.ssoAccountStatus === 'SYNC_FAILED'
                          ? 'var(--status-danger)'
                          : 'var(--status-warning)',
                  }}
                >
                  <ShieldCheck className="h-3 w-3" />
                  {emp.ssoAccountStatus === 'LINKED'
                    ? 'SSO đã liên kết'
                    : emp.ssoAccountStatus === 'SYNCING'
                      ? 'Đang đồng bộ SSO'
                      : emp.ssoAccountStatus === 'SYNC_FAILED'
                        ? 'Lỗi đồng bộ SSO'
                        : 'Chưa liên kết SSO'}
                </span>
              )}
              <span className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                {emp.legalEntityCode} · {emp.departmentName}
              </span>
            </div>
            <h2 className="mt-2 text-xl font-semibold tracking-[-0.02em]">{emp.fullName}</h2>
            <p className="mt-0.5 text-sm" style={{ color: 'var(--ink-secondary)' }}>
              {emp.jobTitle} · {ROLE_LABELS[emp.role] ?? emp.role}
            </p>
            <p className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>{emp.email}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {compact && (
              <Link href={`/employees/${emp.id}`} className="btn-secondary min-h-[36px] px-3 py-1.5 text-xs">
                Mở trang riêng <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            )}
            {data.canDownloadRaw && (
              <>
                <a
                  href={`${bootstrap?.ssoWorkspaceHubUrl ?? 'https://sso.qtsgroup.vn'}/#/users`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-secondary min-h-[36px] px-3 py-1.5 text-xs"
                >
                  <ShieldCheck className="h-3.5 w-3.5" /> Bảo mật / Mật khẩu SSO
                </a>
                <button type="button" onClick={openEditModal} className="btn-secondary min-h-[36px] px-3 py-1.5 text-xs">
                  <Pencil className="h-3.5 w-3.5" /> Chỉnh sửa
                </button>
              </>
            )}
            {emp.status === 'ACTIVE' && data.canDownloadRaw && (
              <>
                <button type="button" onClick={openRenewModal} className="btn-primary min-h-[36px] px-3 py-1.5 text-xs">
                  <FileSignature className="h-3.5 w-3.5" /> Tái ký hợp đồng
                </button>
                <button
                  type="button"
                  onClick={() => setOffboardOpen(true)}
                  className="pressable inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
                  style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
                >
                  <UserX className="h-3.5 w-3.5" /> Cho nghỉ việc
                </button>
              </>
            )}
          </div>
        </div>

        {/* Compliance Pill */}
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
          {data.compliance.isCompliant ? (
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium"
              style={{ background: 'var(--status-success-bg)', color: 'var(--status-success)' }}
            >
              <ShieldCheck className="h-3.5 w-3.5" /> Đã nộp đủ hồ sơ bắt buộc
            </span>
          ) : (
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium"
              style={{ background: 'var(--status-warning-bg)', color: 'var(--status-warning)' }}
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              Còn thiếu: {data.compliance.missingCategories.map((c: HrDocumentCategory) => DOC_LABELS[c]).join(', ')}
            </span>
          )}
        </div>
      </div>

      {/* Accessible 360 Sub-Tabs */}
      <SegmentedTabs
        ariaLabel="Chi tiết hồ sơ nhân viên"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'info', label: 'Thông tin & Hợp đồng', icon: Building2 },
          { id: 'docs', label: 'Giấy tờ', count: data.documents.length, icon: FileLock2 },
          { id: 'attendance', label: 'Công & Phép', icon: CalendarClock },
          { id: 'payroll', label: 'Lương', count: data.payslips.length, icon: Wallet },
        ]}
      />

      {tab === 'info' && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="apple-card space-y-2 p-5 text-sm">
            <h3 className="text-sm font-semibold">Thông tin cá nhân & Ngân hàng</h3>
            <InfoRow label="Số CCCD" value={emp.nationalId} mono />
            <InfoRow label="Số điện thoại" value={emp.phone} mono />
            <InfoRow label="Ngày vào làm" value={emp.hireDate} mono />
            <InfoRow label="Người phụ thuộc" value={`${emp.dependentsCount} người`} mono />
            <InfoRow label="Ngân hàng" value={`${emp.bankName || 'VCB'}${emp.bankBranch ? ` · ${emp.bankBranch}` : ''}`} />
            <InfoRow label="Số tài khoản" value={emp.bankAccountNumber || 'Chưa cập nhật'} mono />
          </div>

          <div className="apple-card space-y-3 p-5 text-sm">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Hợp đồng lao động ({data.contracts.length})</h3>
              {emp.status === 'ACTIVE' && data.canDownloadRaw && (
                <button
                  type="button"
                  onClick={openRenewModal}
                  className="text-xs font-medium hover:underline"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  + Tái ký mới
                </button>
              )}
            </div>
            {data.contracts.map((c: any) => (
              <div key={c.id} className="rounded-xl p-3.5 text-xs" style={{ background: 'var(--surface-canvas)' }}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{c.contractNumber}</span>
                  <span
                    className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                    style={{
                      background: c.status === 'ACTIVE' ? 'var(--status-success-bg)' : 'var(--surface-subtle)',
                      color: c.status === 'ACTIVE' ? 'var(--status-success)' : 'var(--ink-secondary)',
                    }}
                  >
                    {CONTRACT_STATUS_LABELS[c.status] ?? c.status}
                  </span>
                </div>
                <p className="mt-1 tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                  {CONTRACT_LABELS[c.contractType] ?? c.contractType} · {c.startDate} → {c.endDate ?? 'Không thời hạn'}
                </p>
                {c.baseSalaryVnd > 0 && (
                  <p className="mt-1.5 font-semibold tabular-nums" style={{ color: 'var(--accent-primary)' }}>
                    Lương cơ bản: {formatVnd(c.baseSalaryVnd)} · Đóng BH: {formatVnd(c.insuranceSalaryVnd)}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'docs' && (
        <div className="apple-card divide-y p-5" style={{ borderColor: 'var(--border-hairline)' }}>
          {data.documents.length === 0 ? (
            <p className="py-6 text-center text-sm" style={{ color: 'var(--ink-tertiary)' }}>
              Nhân viên chưa có tệp hồ sơ nào được tải lên.
            </p>
          ) : (
            data.documents.map((d: any) => (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div>
                  <p className="font-medium">{d.fileName}</p>
                  <p className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                    {DOC_LABELS[d.category as HrDocumentCategory] ?? d.category} · {formatFileSize(d.byteLength)}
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
                    className="btn-secondary min-h-[36px] px-3 py-1 text-xs"
                  >
                    <Eye className="h-3.5 w-3.5" /> Xem tài liệu
                  </button>
                  {data.canDownloadRaw && (
                    <button
                      type="button"
                      onClick={() =>
                        apiDownloadBlob(`/api/v1/core-hr/documents/${d.id}/download`, apiCtx, d.fileName).catch(handleApiError)
                      }
                      className="btn-primary min-h-[36px] px-3 py-1 text-xs"
                    >
                      <Download className="h-3.5 w-3.5" /> Tải bản gốc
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
            <h3 className="text-sm font-semibold">Ngày phép năm</h3>
            {data.leaveBalances.map((b: any) => (
              <div key={b.id} className="mt-3 rounded-xl p-3.5 text-xs tabular-nums" style={{ background: 'var(--surface-canvas)' }}>
                <p className="text-sm font-semibold">Năm {b.year}</p>
                <p className="mt-1" style={{ color: 'var(--ink-secondary)' }}>
                  Tiêu chuẩn: {b.entitledDays} · Thâm niên: +{b.seniorityDays} · Đã dùng: {b.usedDays} · Chờ duyệt: {b.pendingDays}
                </p>
              </div>
            ))}
          </div>
          <div className="apple-card p-5">
            <h3 className="text-sm font-semibold">Chấm công gần đây ({data.recentAttendance.length})</h3>
            <div className="mt-3 space-y-2 text-xs tabular-nums">
              {data.recentAttendance.map((a: any) => (
                <div key={a.id} className="flex items-center justify-between rounded-xl px-3.5 py-2.5" style={{ background: 'var(--surface-canvas)' }}>
                  <span>{a.workDate}</span>
                  <span>
                    {a.checkInTime ?? '--:--'} → {a.checkOutTime ?? '--:--'} ({a.workedHours}h)
                  </span>
                  <span className="font-medium">{ATTENDANCE_STATUS_LABELS[a.status] ?? a.status}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'payroll' && (
        <div className="space-y-4">
          <div className="apple-card p-5">
            <h3 className="text-sm font-semibold">Lịch sử phiếu lương ({data.payslips.length})</h3>
            <div className="mt-3 space-y-2">
              {data.payslips.length === 0 ? (
                <p className="py-4 text-sm" style={{ color: 'var(--ink-tertiary)' }}>Chưa có phiếu lương nào.</p>
              ) : (
                data.payslips.map((s: any) => (
                  <div key={s.id} className="flex items-center justify-between rounded-xl px-4 py-3 text-sm" style={{ background: 'var(--surface-canvas)' }}>
                    <div>
                      <p className="font-semibold">Tháng {s.periodMonth}/{s.periodYear}</p>
                      <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                        {PAYROLL_STATUS_LABELS[s.runStatus] ?? s.runStatus}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="tabular-nums font-semibold" style={{ color: 'var(--accent-primary)' }}>
                        {formatVnd(s.netPayVnd)}
                      </span>
                      <Link href={`/payroll/payslips/${s.id}`} className="btn-secondary min-h-[36px] px-3 py-1 text-xs">
                        <FileText className="h-3.5 w-3.5" /> Mở phiếu
                      </Link>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {data.transfers.length > 0 && (
            <div className="apple-card p-5">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                <ArrowRightLeft className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                Lịch sử điều chuyển ({data.transfers.length})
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

      {/* Slide-Over Sheet: Edit Profile */}
      <SlideOverSheet
        open={editOpen}
        title="Chỉnh sửa hồ sơ nhân viên"
        description={`Mã nhân viên: ${emp.employeeCode}`}
        onClose={() => setEditOpen(false)}
        width="lg"
        footer={
          <>
            <button type="button" onClick={() => setEditOpen(false)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" form="edit-employee-form" className="btn-primary">
              Lưu thay đổi
            </button>
          </>
        }
      >
        <form id="edit-employee-form" onSubmit={handleSaveProfile} className="grid gap-4 sm:grid-cols-2">
          <Field label="Họ và tên đệm">
            <input required value={editForm.lastName} onChange={(e) => setEditForm({ ...editForm, lastName: e.target.value })} className="field-input" />
          </Field>
          <Field label="Tên">
            <input required value={editForm.firstName} onChange={(e) => setEditForm({ ...editForm, firstName: e.target.value })} className="field-input" />
          </Field>
          <Field label="Chức danh">
            <input required value={editForm.jobTitle} onChange={(e) => setEditForm({ ...editForm, jobTitle: e.target.value })} className="field-input" />
          </Field>
          <Field label="Phòng ban">
            <select value={editForm.departmentId} onChange={(e) => setEditForm({ ...editForm, departmentId: e.target.value })} className="field-input">
              <option value="">— Chưa chọn phòng ban —</option>
              {(deptList ?? []).map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Quyền sử dụng">
            <select value={editForm.role} onChange={(e) => setEditForm({ ...editForm, role: e.target.value as SystemRole })} className="field-input">
              <option value="EMPLOYEE">Nhân viên</option>
              <option value="LINE_MANAGER">Quản lý trực tiếp</option>
              <option value="ENTITY_HR_ADMIN">Quản lý Nhân sự</option>
              <option value="PAYROLL_ADMIN">Chuyên viên Tiền lương</option>
              <option value="TENANT_ADMIN">Quản trị Tập đoàn</option>
            </select>
          </Field>
          <Field label="Số người phụ thuộc (giảm trừ thuế)">
            <input type="number" min={0} max={20} value={editForm.dependentsCount} onChange={(e) => setEditForm({ ...editForm, dependentsCount: Number(e.target.value) })} className="field-input tabular-nums" />
          </Field>
          <Field label="Số CCCD">
            <input required value={editForm.nationalId} onChange={(e) => setEditForm({ ...editForm, nationalId: e.target.value })} className="field-input tabular-nums" />
          </Field>
          <Field label="Số điện thoại">
            <input required value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} className="field-input tabular-nums" />
          </Field>
          <Field label="Ngân hàng nhận lương">
            <select value={editForm.bankName} onChange={(e) => setEditForm({ ...editForm, bankName: e.target.value })} className="field-input">
              {['VCB', 'TCB', 'BIDV', 'ACB', 'VPB', 'MB', 'OTHER'].map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
          </Field>
          <Field label="Số tài khoản">
            <input value={editForm.bankAccountNumber} onChange={(e) => setEditForm({ ...editForm, bankAccountNumber: e.target.value })} className="field-input tabular-nums" />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Chi nhánh ngân hàng">
              <input value={editForm.bankBranch} onChange={(e) => setEditForm({ ...editForm, bankBranch: e.target.value })} className="field-input" />
            </Field>
          </div>
        </form>
      </SlideOverSheet>

      {/* Slide-Over Sheet: Contract Renewal */}
      <SlideOverSheet
        open={renewOpen}
        title="Tái ký hợp đồng lao động"
        description={
          activeContract
            ? `Hợp đồng hiện tại: ${activeContract.contractNumber} (${CONTRACT_LABELS[activeContract.contractType]})`
            : 'Tạo hợp đồng lao động mới cho nhân viên'
        }
        onClose={() => setRenewOpen(false)}
        width="lg"
        footer={
          <>
            <button type="button" onClick={() => setRenewOpen(false)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" form="renew-contract-form" className="btn-primary">
              Xác nhận tái ký
            </button>
          </>
        }
      >
        <form id="renew-contract-form" onSubmit={handleRenewContract} className="grid gap-4 sm:grid-cols-2">
          <Field label="Loại hợp đồng mới">
            <select
              value={renewForm.contractType}
              onChange={(e) => setRenewForm({ ...renewForm, contractType: e.target.value as ContractType })}
              className="field-input"
            >
              <option value="PROBATION">Thử việc</option>
              <option value="FIXED_TERM_12M">Hợp đồng 12 tháng</option>
              <option value="FIXED_TERM_36M">Hợp đồng 36 tháng</option>
              <option value="INDEFINITE">Không xác định thời hạn</option>
            </select>
          </Field>
          <Field label="Số hợp đồng (để trống sẽ tự tạo)">
            <input
              value={renewForm.contractNumber}
              onChange={(e) => setRenewForm({ ...renewForm, contractNumber: e.target.value })}
              placeholder="VD: HĐLĐ-2027-001"
              className="field-input"
            />
          </Field>
          <Field label="Ngày bắt đầu hiệu lực">
            <input type="date" required value={renewForm.startDate} onChange={(e) => setRenewForm({ ...renewForm, startDate: e.target.value })} className="field-input tabular-nums" />
          </Field>
          <Field label="Ngày hết hạn">
            <input
              type="date"
              disabled={renewForm.contractType === 'INDEFINITE'}
              required={renewForm.contractType !== 'INDEFINITE'}
              value={renewForm.contractType === 'INDEFINITE' ? '' : renewForm.endDate}
              onChange={(e) => setRenewForm({ ...renewForm, endDate: e.target.value })}
              className="field-input tabular-nums"
            />
          </Field>
          <Field label="Lương cơ bản mới (VNĐ)">
            <input type="number" required min={1_000_000} step={500_000} value={renewForm.baseSalaryVnd} onChange={(e) => setRenewForm({ ...renewForm, baseSalaryVnd: Number(e.target.value) })} className="field-input tabular-nums" />
          </Field>
          <Field label="Lương đóng bảo hiểm (để trống = tự động)">
            <input type="number" min={0} step={500_000} value={renewForm.insuranceSalaryVnd} onChange={(e) => setRenewForm({ ...renewForm, insuranceSalaryVnd: e.target.value })} className="field-input tabular-nums" />
          </Field>
          <Field label="Phụ cấp chịu thuế (VNĐ)">
            <input type="number" min={0} step={100_000} value={renewForm.taxableAllowanceVnd} onChange={(e) => setRenewForm({ ...renewForm, taxableAllowanceVnd: Number(e.target.value) })} className="field-input tabular-nums" />
          </Field>
          <Field label="Phụ cấp miễn thuế (VNĐ)">
            <input type="number" min={0} step={100_000} value={renewForm.nonTaxableAllowanceVnd} onChange={(e) => setRenewForm({ ...renewForm, nonTaxableAllowanceVnd: Number(e.target.value) })} className="field-input tabular-nums" />
          </Field>
        </form>
      </SlideOverSheet>

      <ProtectedDocumentModal doc={previewDoc} apiCtx={apiCtx} onClose={() => setPreviewDoc(null)} />

      <ConfirmActionDialog
        open={offboardOpen}
        title={`Xác nhận cho nghỉ việc: ${emp.fullName}`}
        description="Hệ thống sẽ kết thúc hợp đồng lao động hiện tại và tự động thu hồi quyền đăng nhập công ty của nhân viên này."
        confirmLabel="Xác nhận cho nghỉ việc"
        confirmKeyword="NGHI VIEC"
        tone="danger"
        onCancel={() => setOffboardOpen(false)}
        onConfirm={handleOffboard}
      />
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
        {label}
      </span>
      {children}
    </label>
  );
}

function InfoRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between border-b py-2" style={{ borderColor: 'var(--border-hairline)' }}>
      <span className="text-xs" style={{ color: 'var(--ink-secondary)' }}>{label}</span>
      <span className={`text-xs font-medium ${mono ? 'tabular-nums' : ''}`}>{value}</span>
    </div>
  );
}
