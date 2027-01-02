'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  FileSignature,
  KeyRound,
  Plus,
  Send,
  ShieldCheck,
} from 'lucide-react';
import type { DocumentTemplateCategory, LifecycleChecklistType } from '@qhrm/shared';
import { apiRequest } from '@/lib/api';
import { useWorkspace } from './WorkspaceProvider';
import { SlideOverSheet } from './SlideOverSheet';

const TEMPLATE_CAT_LABELS: Record<DocumentTemplateCategory, string> = {
  PROBATION_CONTRACT: 'Hợp đồng thử việc',
  LABOR_CONTRACT: 'Hợp đồng lao động',
  SALARY_ADDENDUM: 'Phụ lục điều chỉnh lương',
  APPOINTMENT_DECISION: 'Quyết định bổ nhiệm',
  TERMINATION_DECISION: 'Quyết định thôi việc',
  HANDOVER_MINUTES: 'Biên bản bàn giao',
};

const TEAM_LABELS: Record<string, string> = {
  HR: 'Nhân sự (HR)',
  IT: 'Công nghệ (IT)',
  ADMIN: 'Hành chính',
  MANAGER: 'Quản lý',
  EMPLOYEE: 'Nhân viên',
};

export function EsignContractsTab({ employees }: { employees: any[] }) {
  const { apiCtx, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();

  const [issueSheetOpen, setIssueSheetOpen] = useState(false);
  const [signTarget, setSignTarget] = useState<any>(null);
  const [otpInput, setOtpInput] = useState('');
  const [busyOtp, setBusyOtp] = useState(false);

  const [issueForm, setIssueForm] = useState({
    employeeId: '',
    templateId: '',
    documentTitle: '',
    category: 'LABOR_CONTRACT' as DocumentTemplateCategory,
    effectiveDate: new Date().toISOString().slice(0, 10),
  });

  const { data: templates = [] } = useQuery({
    queryKey: ['doc-templates', apiCtx.actorEmail],
    queryFn: () => apiRequest<any[]>('/api/v1/core-hr/document-templates', apiCtx),
  });

  const { data: envelopes = [] } = useQuery({
    queryKey: ['esign-envelopes', apiCtx.actorEmail, apiCtx.legalEntityId],
    queryFn: () => apiRequest<any[]>('/api/v1/core-hr/esign-envelopes', apiCtx),
  });

  function openIssueSheet() {
    const firstTpl = templates[0];
    setIssueForm({
      employeeId: employees[0]?.id ?? '',
      templateId: firstTpl?.id ?? '',
      documentTitle: firstTpl?.name ?? 'Hợp đồng lao động chính thức',
      category: (firstTpl?.category as DocumentTemplateCategory) ?? 'LABOR_CONTRACT',
      effectiveDate: new Date().toISOString().slice(0, 10),
    });
    setIssueSheetOpen(true);
  }

  async function handleIssueEnvelope(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/v1/core-hr/esign-envelopes', apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          employeeId: issueForm.employeeId,
          templateId: issueForm.templateId || undefined,
          documentTitle: issueForm.documentTitle.trim(),
          category: issueForm.category,
          effectiveDate: issueForm.effectiveDate,
        }),
      });
      toast.success('Đã sinh văn bản tự động và gửi thông báo ký OTP cho nhân sự!');
      setIssueSheetOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['esign-envelopes'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleSendOtp(envelopeId: string) {
    setBusyOtp(true);
    try {
      const res = await apiRequest<{ sentTo: string }>(
        `/api/v1/core-hr/esign-envelopes/${envelopeId}/send-otp`,
        apiCtx,
        { method: 'POST' },
      );
      toast.success(`Đã gửi mã OTP 6 số tới email ${res.sentTo} (hiệu lực 10 phút).`);
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyOtp(false);
    }
  }

  async function handleSignOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!signTarget || !otpInput.trim()) return;
    setBusyOtp(true);
    try {
      const updated = await apiRequest<{ status: string }>(
        `/api/v1/core-hr/esign-envelopes/${signTarget.id}/sign`,
        apiCtx,
        {
          method: 'POST',
          body: JSON.stringify({ otpCode: otpInput.trim() }),
        },
      );
      toast.success(
        updated.status === 'SIGNED'
          ? 'Đã ký hoàn tất 2 bên, niêm phong SHA-256 và lưu mã hóa vào Kho hồ sơ Vault!'
          : 'Đã ký bước nhân viên thành công! Chuyển sang bước đại diện công ty ký.',
      );
      setOtpInput('');
      setSignTarget(null);
      await queryClient.invalidateQueries({ queryKey: ['esign-envelopes'] });
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyOtp(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Sinh Hợp đồng / Quyết định &amp; Ký điện tử OTP</h2>
          <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Tự động đổ dữ liệu nhân sự vào mẫu chuẩn BLLĐ 2019, xác thực OTP 2 bên qua SMTP thật và tự động niêm phong PDF SHA-256 vào Kho hồ sơ mã hóa Vault.
          </p>
        </div>
        <button type="button" onClick={openIssueSheet} className="btn-primary">
          <Plus className="h-4 w-4" />
          Phát hành hợp đồng / quyết định
        </button>
      </div>

      {/* Built-in Templates Strip */}
      <div className="grid gap-3 md:grid-cols-3">
        {templates.map((tpl: any) => (
          <div key={tpl.id} className="apple-card p-4 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs font-semibold" style={{ color: 'var(--accent-primary)' }}>
                {tpl.code}
              </span>
              <span className="badge badge-neutral">
                {TEMPLATE_CAT_LABELS[tpl.category as DocumentTemplateCategory] ?? tpl.category}
              </span>
            </div>
            <p className="text-sm font-semibold">{tpl.name}</p>
            <p className="line-clamp-2 text-xs" style={{ color: 'var(--ink-tertiary)' }}>
              Tự động điền tên, CCCD, chức danh, mức lương, MST pháp nhân.
            </p>
          </div>
        ))}
      </div>

      {/* Envelopes List */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Hồ sơ đang ký &amp; đã niêm phong ({envelopes.length})</h3>
        {envelopes.length === 0 ? (
          <div className="apple-card p-8 text-center space-y-2">
            <FileSignature className="mx-auto h-7 w-7" style={{ color: 'var(--accent-primary)' }} />
            <p className="text-sm font-semibold">Chưa có văn bản ký điện tử nào</p>
            <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              Bấm &ldquo;Phát hành hợp đồng / quyết định&rdquo; để sinh văn bản tự động từ hồ sơ nhân viên trong 1 click.
            </p>
          </div>
        ) : (
          <div className="grid gap-3">
            {envelopes.map((env: any) => (
              <div key={env.id} className="apple-card flex flex-wrap items-center justify-between gap-4 p-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{env.documentTitle}</span>
                    <span
                      className={`badge ${
                        env.status === 'SIGNED'
                          ? 'badge-success'
                          : env.status === 'PENDING_EMPLOYER_OTP'
                            ? 'badge-info'
                            : 'badge-warning'
                      }`}
                    >
                      {env.status === 'SIGNED'
                        ? 'Đã ký & Niêm phong Vault'
                        : env.status === 'PENDING_EMPLOYER_OTP'
                          ? 'Chờ Công ty ký OTP'
                          : 'Chờ Nhân viên ký OTP'}
                    </span>
                  </div>
                  <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                    Nhân sự: <strong>{env.employeeName}</strong> ({env.employeeCode}) · {env.legalEntityName}
                  </p>
                  {env.sha256Hash && (
                    <p className="flex items-center gap-1 font-mono text-[11px]" style={{ color: 'var(--status-success)' }}>
                      <ShieldCheck className="h-3.5 w-3.5" />
                      SHA-256: {env.sha256Hash.slice(0, 24)}...
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {env.status !== 'SIGNED' && (
                    <button
                      type="button"
                      onClick={() => {
                        setSignTarget(env);
                        setOtpInput('');
                      }}
                      className="btn-primary px-3 py-1.5 text-xs"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Xem &amp; Ký OTP
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Issue Envelope Slide-over */}
      <SlideOverSheet
        open={issueSheetOpen}
        onClose={() => setIssueSheetOpen(false)}
        title="Phát hành Hợp đồng / Quyết định điện tử"
        description="Hệ thống tự động trích xuất đầy đủ thông tin từ hồ sơ nhân viên & pháp nhân."
      >
        <form onSubmit={handleIssueEnvelope} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium">Nhân viên nhận văn bản *</label>
            <select
              required
              className="field-input"
              value={issueForm.employeeId}
              onChange={(e) => setIssueForm({ ...issueForm, employeeId: e.target.value })}
            >
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.employeeCode} — {e.lastName} {e.firstName} ({e.jobTitle})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Mẫu văn bản</label>
            <select
              className="field-input"
              value={issueForm.templateId}
              onChange={(e) => {
                const tpl = templates.find((t: any) => t.id === e.target.value);
                setIssueForm({
                  ...issueForm,
                  templateId: e.target.value,
                  documentTitle: tpl ? tpl.name : issueForm.documentTitle,
                  category: (tpl?.category as DocumentTemplateCategory) ?? issueForm.category,
                });
              }}
            >
              {templates.map((t: any) => (
                <option key={t.id} value={t.id}>
                  {t.code} — {t.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Tiêu đề văn bản *</label>
            <input
              required
              className="field-input"
              value={issueForm.documentTitle}
              onChange={(e) => setIssueForm({ ...issueForm, documentTitle: e.target.value })}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Ngày hiệu lực</label>
            <input
              type="date"
              className="field-input"
              value={issueForm.effectiveDate}
              onChange={(e) => setIssueForm({ ...issueForm, effectiveDate: e.target.value })}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setIssueSheetOpen(false)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" className="btn-primary">
              Sinh văn bản &amp; Gửi ký OTP
            </button>
          </div>
        </form>
      </SlideOverSheet>

      {/* OTP Sign Preview Sheet */}
      <SlideOverSheet
        open={Boolean(signTarget)}
        onClose={() => setSignTarget(null)}
        title={signTarget?.documentTitle ?? 'Ký điện tử OTP'}
        description="Kiểm tra nội dung văn bản, bấm gửi mã OTP về email và nhập 6 số xác nhận."
        width="lg"
      >
        {signTarget && (
          <div className="space-y-4">
            <pre
              className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-xl p-4 font-sans text-xs leading-relaxed"
              style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-hairline)' }}
            >
              {signTarget.renderedBody}
            </pre>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl p-3" style={{ background: 'var(--accent-soft)' }}>
              <span className="text-xs font-medium" style={{ color: 'var(--accent-primary)' }}>
                Bước hiện tại:{' '}
                {signTarget.status === 'PENDING_EMPLOYEE_OTP'
                  ? 'Người lao động ký OTP'
                  : 'Đại diện doanh nghiệp ký hoàn tất & niêm phong Vault'}
              </span>
              <button
                type="button"
                disabled={busyOtp}
                onClick={() => void handleSendOtp(signTarget.id)}
                className="btn-secondary px-3 py-1.5 text-xs"
              >
                <Send className="h-3.5 w-3.5" />
                Gửi mã OTP qua Email
              </button>
            </div>

            <form onSubmit={handleSignOtp} className="flex flex-wrap items-center gap-2">
              <input
                required
                maxLength={6}
                pattern="\d{6}"
                placeholder="Nhập mã OTP 6 chữ số..."
                className="field-input max-w-[220px] font-mono tracking-widest"
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
              <button type="submit" disabled={busyOtp || otpInput.length !== 6} className="btn-primary">
                <CheckCircle2 className="h-4 w-4" />
                Xác nhận ký OTP
              </button>
            </form>
          </div>
        )}
      </SlideOverSheet>
    </div>
  );
}

export function LifecycleChecklistsTab({ employees }: { employees: any[] }) {
  const { apiCtx, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [form, setForm] = useState({
    employeeId: '',
    checklistType: 'ONBOARDING' as LifecycleChecklistType,
    targetDate: new Date().toISOString().slice(0, 10),
  });

  const { data: checklists = [] } = useQuery({
    queryKey: ['lifecycle-checklists', apiCtx.actorEmail, apiCtx.legalEntityId],
    queryFn: () => apiRequest<any[]>('/api/v1/core-hr/checklists', apiCtx),
  });

  const { data: alertsData } = useQuery({
    queryKey: ['lifecycle-alerts', apiCtx.actorEmail, apiCtx.legalEntityId],
    queryFn: () => apiRequest<{ alerts: any[] }>('/api/v1/core-hr/lifecycle-alerts', apiCtx),
  });

  const alerts = alertsData?.alerts ?? [];

  async function handleCreateChecklist(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/v1/core-hr/checklists', apiCtx, {
        method: 'POST',
        body: JSON.stringify(form),
      });
      toast.success('Đã khởi tạo Checklist liên phòng ban (HR · IT · Hành chính · Quản lý).');
      setSheetOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['lifecycle-checklists'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleToggleTask(taskId: string, currentStatus: string) {
    const nextStatus = currentStatus === 'DONE' ? 'TODO' : 'DONE';
    try {
      await apiRequest(`/api/v1/core-hr/checklists/tasks/${taskId}`, apiCtx, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await queryClient.invalidateQueries({ queryKey: ['lifecycle-checklists'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Checklist Onboarding / Offboarding &amp; Cảnh báo hạn HĐ</h2>
          <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Tự động phân bổ đầu việc liên phòng ban (HR, IT, Hành chính, Quản lý) khi tiếp nhận nhân sự mới hoặc bàn giao nghỉ việc.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setForm({
              employeeId: employees[0]?.id ?? '',
              checklistType: 'ONBOARDING',
              targetDate: new Date().toISOString().slice(0, 10),
            });
            setSheetOpen(true);
          }}
          className="btn-primary"
        >
          <Plus className="h-4 w-4" />
          Tạo Checklist mới
        </button>
      </div>

      {/* Active Checklists */}
      {checklists.length === 0 ? (
        <div className="apple-card p-8 text-center space-y-2">
          <ClipboardList className="mx-auto h-7 w-7" style={{ color: 'var(--accent-primary)' }} />
          <p className="text-sm font-semibold">Chưa có Checklist Onboarding / Offboarding nào</p>
        </div>
      ) : (
        <div className="grid gap-4">
          {checklists.map((c: any) => (
            <div key={c.id} className="apple-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className={`badge ${c.checklistType === 'ONBOARDING' ? 'badge-info' : 'badge-warning'}`}>
                      {c.checklistType}
                    </span>
                    <span className="text-sm font-semibold">{c.title}</span>
                  </div>
                  <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                    Ngày mục tiêu: {c.targetDate} · Tiến độ: {c.doneCount}/{c.totalCount} ({c.progressPct}%)
                  </p>
                </div>
                <span className={`badge ${c.status === 'COMPLETED' ? 'badge-success' : 'badge-neutral'}`}>
                  {c.status === 'COMPLETED' ? 'Hoàn tất' : 'Đang thực hiện'}
                </span>
              </div>

              <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ background: 'var(--surface-subtle)' }}>
                <div
                  className="h-full rounded-full transition-all"
                  style={{ width: `${c.progressPct}%`, background: 'var(--accent-primary)' }}
                />
              </div>

              <div className="space-y-2">
                {c.tasks.map((task: any) => {
                  const done = task.status === 'DONE';
                  return (
                    <label
                      key={task.id}
                      className="flex cursor-pointer items-start gap-3 rounded-xl p-2.5 text-xs"
                      style={{ background: 'var(--surface-canvas)' }}
                    >
                      <input
                        type="checkbox"
                        checked={done}
                        onChange={() => void handleToggleTask(task.id, task.status)}
                        className="mt-0.5"
                      />
                      <div className="flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="badge badge-neutral">{TEAM_LABELS[task.ownerTeam] ?? task.ownerTeam}</span>
                          <span className={done ? 'line-through opacity-60 font-medium' : 'font-medium'}>
                            {task.title}
                          </span>
                        </div>
                        {task.description && (
                          <p className="mt-0.5" style={{ color: 'var(--ink-tertiary)' }}>
                            {task.description}
                          </p>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 30-day Contract / Probation Expiry & Compliance Radar */}
      {alerts.length > 0 && (
        <div className="apple-card p-5 space-y-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" style={{ color: 'var(--status-warning)' }} />
            <h3 className="text-sm font-semibold">Cảnh báo hạn Hợp đồng &amp; Hồ sơ thiếu ({alerts.length})</h3>
          </div>
          <div className="divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
            {alerts.map((a: any, idx: number) => (
              <div key={`${a.employeeId}-${idx}`} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                <div>
                  <span className="font-semibold">{a.employeeName}</span>{' '}
                  <span style={{ color: 'var(--ink-tertiary)' }}>({a.employeeCode} · {a.legalEntityName})</span>
                  <p className="mt-0.5" style={{ color: 'var(--ink-secondary)' }}>{a.detail}</p>
                </div>
                <span className={`badge ${a.severity === 'HIGH' ? 'badge-danger' : 'badge-warning'}`}>
                  {a.severity === 'HIGH' ? 'Khẩn cấp' : 'Cần xử lý'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <SlideOverSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Khởi tạo Checklist Onboarding / Offboarding"
        description="Hệ thống tự sinh bộ đầu việc chuẩn cho HR, IT, Hành chính và Quản lý trực tiếp."
      >
        <form onSubmit={handleCreateChecklist} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium">Nhân viên *</label>
            <select
              required
              className="field-input"
              value={form.employeeId}
              onChange={(e) => setForm({ ...form, employeeId: e.target.value })}
            >
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.employeeCode} — {e.lastName} {e.firstName}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Loại quy trình</label>
              <select
                className="field-input"
                value={form.checklistType}
                onChange={(e) => setForm({ ...form, checklistType: e.target.value as LifecycleChecklistType })}
              >
                <option value="ONBOARDING">Onboarding (Tiếp nhận mới)</option>
                <option value="OFFBOARDING">Offboarding (Bàn giao nghỉ việc)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Ngày mục tiêu</label>
              <input
                type="date"
                required
                className="field-input"
                value={form.targetDate}
                onChange={(e) => setForm({ ...form, targetDate: e.target.value })}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setSheetOpen(false)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" className="btn-primary">
              Tạo Checklist
            </button>
          </div>
        </form>
      </SlideOverSheet>
    </div>
  );
}
