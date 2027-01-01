'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Calculator,
  CheckCircle2,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  KeyRound,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type {
  BankUncTemplate,
  PayrollAdjustmentDirection,
  PayrollAdjustmentTaxTreatment,
  PayrollAdjustmentType,
  PayrollCalculationMode,
  PayrollRunStatus,
  PayrollRunType,
  PayslipPasswordRule,
} from '@qhrm/shared';
import { apiDownloadBlob, apiRequest } from '@/lib/api';
import { PAYROLL_STATUS_LABELS, formatVnd } from '@/lib/format';
import { useWorkspace } from '@/components/WorkspaceProvider';
import { PayslipSheet, type PayslipViewItem } from '@/components/PayslipSheet';
import { ConfirmActionDialog } from '@/components/ConfirmActionDialog';
import { TableSkeleton } from '@/components/Skeletons';

const NEXT_STEP: Partial<Record<PayrollRunStatus, { target: PayrollRunStatus; label: string }>> = {
  CALCULATED: { target: 'REVIEWED', label: 'Xác nhận kiểm soát (REVIEWED)' },
  REVIEWED: { target: 'APPROVED', label: 'Phê duyệt bảng lương (APPROVED)' },
  APPROVED: { target: 'LOCKED', label: 'Chốt bất biến & Phát hành (LOCKED)' },
};

const ADJUSTMENT_LABELS: Record<PayrollAdjustmentType, string> = {
  BONUS: 'Thưởng KPI / Dự án',
  COMMISSION: 'Hoa hồng kinh doanh',
  RETRO_PAY: 'Truy lĩnh kỳ trước',
  ADVANCE_RECOVERY: 'Thu hồi tạm ứng',
  DEDUCTION: 'Khấu trừ khác',
};

export default function PayrollPage() {
  const { apiCtx, bootstrap, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();
  const legalEntities = bootstrap?.legalEntities ?? [];

  const [tab, setTab] = useState<'runs' | 'adjustments' | 'settlement'>('runs');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [activePayslip, setActivePayslip] = useState<PayslipViewItem | null>(null);

  // Calculate new run controls
  const [calcLeId, setCalcLeId] = useState('');
  const [calcYear, setCalcYear] = useState(new Date().getUTCFullYear());
  const [calcMonth, setCalcMonth] = useState(new Date().getUTCMonth() + 1);
  const [calcMode, setCalcMode] = useState<PayrollCalculationMode>('GROSS_TO_NET');
  const [calcType, setCalcType] = useState<PayrollRunType>('MONTHLY');
  const [bankTemplate, setBankTemplate] = useState<BankUncTemplate>('VCB');

  // Payroll Adjustments form state
  const [adjForm, setAdjForm] = useState({
    legalEntityId: '',
    employeeId: '',
    periodYear: new Date().getUTCFullYear(),
    periodMonth: new Date().getUTCMonth() + 1,
    adjustmentType: 'BONUS' as PayrollAdjustmentType,
    direction: 'ADDITION' as PayrollAdjustmentDirection,
    taxTreatment: 'TAXABLE' as PayrollAdjustmentTaxTreatment,
    amountVnd: 0,
    reason: '',
  });

  // Password policy form state
  const [rule, setRule] = useState<PayslipPasswordRule>('CCCD');
  const [customPrefix, setCustomPrefix] = useState('QTS@');
  const [customHint, setCustomHint] = useState('');

  // 2-step confirmation modals
  const [confirmLockRunId, setConfirmLockRunId] = useState<string | null>(null);
  const [confirmSendEmailRunId, setConfirmSendEmailRunId] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['payroll-runs', apiCtx.actorEmail, apiCtx.legalEntityId],
    queryFn: () => apiRequest<any>('/api/v1/payroll/runs', apiCtx),
    retry: false,
  });

  const { data: adjustmentsData } = useQuery({
    queryKey: ['payroll-adjustments', apiCtx.actorEmail, apiCtx.legalEntityId],
    enabled: tab === 'adjustments',
    queryFn: () => apiRequest<any[]>('/api/v1/payroll/adjustments', apiCtx),
  });

  const { data: empListForAdj } = useQuery({
    queryKey: ['payroll-adj-employees', adjForm.legalEntityId || legalEntities[0]?.id, apiCtx.actorEmail],
    enabled: tab === 'adjustments' && Boolean(adjForm.legalEntityId || legalEntities[0]?.id),
    queryFn: () =>
      apiRequest<{ employees: any[] }>(
        `/api/v1/core-hr/employees?page=1&pageSize=100&status=ACTIVE&legalEntityId=${adjForm.legalEntityId || legalEntities[0]?.id}`,
        apiCtx,
      ),
  });

  useEffect(() => {
    if (error) handleApiError(error);
  }, [error, handleApiError]);

  const runs: any[] = data?.runs ?? [];
  const selectedRun = runs.find((r) => r.id === selectedRunId) ?? runs[0] ?? null;

  useEffect(() => {
    if (data?.passwordPolicy) {
      setRule(data.passwordPolicy.rule ?? 'CCCD');
      setCustomPrefix(data.passwordPolicy.customPrefix ?? 'QTS@');
      setCustomHint(data.passwordPolicy.customHint ?? '');
    }
  }, [data?.passwordPolicy]);

  const { data: slipsData } = useQuery({
    queryKey: ['payroll-slips', selectedRun?.id, apiCtx.actorEmail],
    enabled: Boolean(selectedRun?.id),
    queryFn: () =>
      apiRequest<{ payslips: PayslipViewItem[] }>(
        `/api/v1/payroll/runs/${selectedRun!.id}/payslips`,
        apiCtx,
      ),
  });

  const { data: settlementData } = useQuery({
    queryKey: ['annual-settlement', calcYear, apiCtx.actorEmail, apiCtx.legalEntityId],
    enabled: tab === 'settlement',
    queryFn: () => apiRequest<any>(`/api/v1/payroll/annual-settlement?year=${calcYear}`, apiCtx),
  });

  if (isLoading) return <TableSkeleton rows={6} />;
  if (error) {
    return (
      <div className="apple-card p-6 text-sm" style={{ color: 'var(--ink-secondary)' }}>
        Phân hệ Bảng lương yêu cầu quyền <strong>PAYROLL_ADMIN / TENANT_ADMIN</strong> và gói dịch vụ đã bật module <strong>PAYROLL</strong>.
      </div>
    );
  }

  const payslips = slipsData?.payslips ?? [];
  const adjustments = adjustmentsData ?? [];
  const adjEmployees = empListForAdj?.employees ?? [];
  const nextStep = selectedRun ? NEXT_STEP[selectedRun.status as PayrollRunStatus] : undefined;

  async function handleCalculateRun(e: React.FormEvent) {
    e.preventDefault();
    const targetLe = calcLeId || legalEntities[0]?.id || '';
    if (!targetLe) return;
    try {
      const created = await apiRequest<any>('/api/v1/payroll/runs/calculate', apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          legalEntityId: targetLe,
          periodYear: calcYear,
          periodMonth: calcMonth,
          calculationMode: calcMode,
          runType: calcType,
        }),
      });
      toast.success(`Đã tính xong kỳ lương T${calcMonth}/${calcYear} (${calcMode} · ${calcType}).`);
      setSelectedRunId(created.id);
      await queryClient.invalidateQueries({ queryKey: ['payroll-runs'] });
      await queryClient.invalidateQueries({ queryKey: ['payroll-adjustments'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleRecalculateRun(runId: string) {
    try {
      const recalculated = await apiRequest<any>(`/api/v1/payroll/runs/${runId}/recalculate`, apiCtx, {
        method: 'POST',
      });
      toast.success('Đã tính lại kỳ lương với dữ liệu công & khoản điều chỉnh mới nhất.');
      setSelectedRunId(recalculated.id);
      await queryClient.invalidateQueries({ queryKey: ['payroll-runs'] });
      await queryClient.invalidateQueries({ queryKey: ['payroll-slips'] });
      await queryClient.invalidateQueries({ queryKey: ['payroll-adjustments'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleCreateAdjustment(e: React.FormEvent) {
    e.preventDefault();
    const targetLe = adjForm.legalEntityId || legalEntities[0]?.id || '';
    const targetEmp = adjForm.employeeId || adjEmployees[0]?.id || '';
    if (!targetLe || !targetEmp) {
      toast.error('Vui lòng chọn Pháp nhân và Nhân sự.');
      return;
    }
    try {
      await apiRequest('/api/v1/payroll/adjustments', apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          ...adjForm,
          legalEntityId: targetLe,
          employeeId: targetEmp,
          periodYear: Number(adjForm.periodYear),
          periodMonth: Number(adjForm.periodMonth),
          amountVnd: Number(adjForm.amountVnd),
        }),
      });
      toast.success('Đã thêm khoản điều chỉnh lương (PENDING). Sẽ tự động cộng/trừ khi Tính/Tính lại kỳ lương.');
      setAdjForm({ ...adjForm, amountVnd: 0, reason: '' });
      await queryClient.invalidateQueries({ queryKey: ['payroll-adjustments'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleCancelAdjustment(id: string) {
    try {
      await apiRequest(`/api/v1/payroll/adjustments/${id}`, apiCtx, { method: 'DELETE' });
      toast.success('Đã hủy khoản điều chỉnh lương.');
      await queryClient.invalidateQueries({ queryKey: ['payroll-adjustments'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function executeTransition(runId: string, targetStatus: PayrollRunStatus) {
    try {
      await apiRequest(`/api/v1/payroll/runs/${runId}/transition`, apiCtx, {
        method: 'POST',
        body: JSON.stringify({ targetStatus }),
      });
      toast.success(`Đã chuyển trạng thái kỳ lương sang ${targetStatus}.`);
      setConfirmLockRunId(null);
      await queryClient.invalidateQueries({ queryKey: ['payroll-runs'] });
      await queryClient.invalidateQueries({ queryKey: ['payroll-slips'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleSavePolicy(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/v1/payroll/password-policy', apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          rule,
          customPrefix: rule === 'CUSTOM_PREFIX_CCCD' ? customPrefix : undefined,
          customHint: customHint.trim() || undefined,
        }),
      });
      toast.success('Đã lưu quy tắc mật khẩu PDF phiếu lương.');
      await queryClient.invalidateQueries({ queryKey: ['payroll-runs'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleSendPayslipEmails(runId: string) {
    try {
      const res = await apiRequest<{ queuedCount: number; queueMode: string }>(
        `/api/v1/payroll/runs/${runId}/send-payslip-emails`,
        apiCtx,
        { method: 'POST' },
      );
      toast.success(
        `Đã đẩy ${res.queuedCount} email kèm PDF tiếng Việt mã hóa mật khẩu vào hàng đợi nền (${res.queueMode}).`,
      );
      setConfirmSendEmailRunId(null);
      await queryClient.invalidateQueries({ queryKey: ['payroll-runs'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  return (
    <div className="space-y-6">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-xl p-1" style={{ background: 'var(--surface-subtle)' }}>
          <button
            type="button"
            onClick={() => setTab('runs')}
            className="pressable rounded-lg px-3.5 py-1.5 text-sm font-medium"
            style={{
              background: tab === 'runs' ? 'var(--surface-elevated)' : 'transparent',
              color: tab === 'runs' ? 'var(--ink-primary)' : 'var(--ink-secondary)',
            }}
          >
            Kỳ lương & Tháng 13 ({runs.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('adjustments')}
            className="pressable inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium"
            style={{
              background: tab === 'adjustments' ? 'var(--surface-elevated)' : 'transparent',
              color: tab === 'adjustments' ? 'var(--ink-primary)' : 'var(--ink-secondary)',
            }}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" /> Điều chỉnh Lương (Thưởng / Khấu trừ)
          </button>
          <button
            type="button"
            onClick={() => setTab('settlement')}
            className="pressable rounded-lg px-3.5 py-1.5 text-sm font-medium"
            style={{
              background: tab === 'settlement' ? 'var(--surface-elevated)' : 'transparent',
              color: tab === 'settlement' ? 'var(--ink-primary)' : 'var(--ink-secondary)',
            }}
          >
            Quyết toán Thuế TNCN năm (05/QTT)
          </button>
        </div>
      </div>

      {tab === 'adjustments' ? (
        <div className="space-y-5">
          <form onSubmit={handleCreateAdjustment} className="apple-card space-y-4 p-5">
            <div>
              <h2 className="text-sm font-semibold">Tạo Khoản Điều chỉnh Lương (Payroll Adjustment)</h2>
              <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                Thưởng KPI, hoa hồng, truy lĩnh chịu/miễn thuế TNCN hoặc thu hồi tạm ứng sau thuế. Khoản PENDING tự động áp dụng khi Tính/Tính lại kỳ lương.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-4 text-xs">
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Pháp nhân</span>
                <select
                  value={adjForm.legalEntityId || legalEntities[0]?.id || ''}
                  onChange={(e) => setAdjForm({ ...adjForm, legalEntityId: e.target.value, employeeId: '' })}
                  className="w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                >
                  {legalEntities.map((le) => (
                    <option key={le.id} value={le.id}>{le.code} — {le.name}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Nhân sự</span>
                <select
                  value={adjForm.employeeId || adjEmployees[0]?.id || ''}
                  onChange={(e) => setAdjForm({ ...adjForm, employeeId: e.target.value })}
                  className="w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                >
                  {adjEmployees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.employeeCode} — {emp.fullName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Kỳ lương (Tháng / Năm)</span>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={adjForm.periodMonth}
                    onChange={(e) => setAdjForm({ ...adjForm, periodMonth: Number(e.target.value) })}
                    className="tabular-nums w-1/2 rounded-xl px-2.5 py-2 text-sm outline-none"
                    style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                  />
                  <input
                    type="number"
                    min={2024}
                    max={2035}
                    value={adjForm.periodYear}
                    onChange={(e) => setAdjForm({ ...adjForm, periodYear: Number(e.target.value) })}
                    className="tabular-nums w-1/2 rounded-xl px-2.5 py-2 text-sm outline-none"
                    style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                  />
                </div>
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Loại điều chỉnh</span>
                <select
                  value={adjForm.adjustmentType}
                  onChange={(e) => {
                    const nextType = e.target.value as PayrollAdjustmentType;
                    const isDed = nextType === 'ADVANCE_RECOVERY' || nextType === 'DEDUCTION';
                    setAdjForm({
                      ...adjForm,
                      adjustmentType: nextType,
                      direction: isDed ? 'DEDUCTION' : 'ADDITION',
                      taxTreatment: isDed ? 'NON_TAXABLE' : adjForm.taxTreatment,
                    });
                  }}
                  className="w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                >
                  {(Object.keys(ADJUSTMENT_LABELS) as PayrollAdjustmentType[]).map((k) => (
                    <option key={k} value={k}>{ADJUSTMENT_LABELS[k]}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Chiều & Thuế TNCN</span>
                <select
                  disabled={adjForm.direction === 'DEDUCTION'}
                  value={adjForm.taxTreatment}
                  onChange={(e) => setAdjForm({ ...adjForm, taxTreatment: e.target.value as PayrollAdjustmentTaxTreatment })}
                  className="w-full rounded-xl px-3 py-2 text-sm outline-none disabled:opacity-60"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                >
                  <option value="TAXABLE">Chịu thuế TNCN (Taxable)</option>
                  <option value="NON_TAXABLE">Miễn thuế / Sau thuế (Non-Taxable)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Số tiền (VNĐ)</span>
                <input
                  type="number"
                  required
                  min={1_000}
                  step={50_000}
                  value={adjForm.amountVnd || ''}
                  onChange={(e) => setAdjForm({ ...adjForm, amountVnd: Number(e.target.value) })}
                  placeholder="VD: 3000000"
                  className="tabular-nums w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span style={{ color: 'var(--ink-secondary)' }}>Diễn giải / Lý do (hiển thị trên Phiếu lương)</span>
                <input
                  required
                  minLength={3}
                  value={adjForm.reason}
                  onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })}
                  placeholder="VD: Thưởng hoàn thành dự án Q4 / Thu hồi tạm ứng đợt 1"
                  className="w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              </label>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                className="pressable inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium text-white"
                style={{ background: 'var(--accent-primary)' }}
              >
                <Plus className="h-3.5 w-3.5" /> Thêm Khoản điều chỉnh
              </button>
            </div>
          </form>

          <div className="apple-card overflow-hidden">
            <div className="border-b px-5 py-3.5" style={{ borderColor: 'var(--border-hairline)' }}>
              <h3 className="text-sm font-semibold">Danh sách Khoản Điều chỉnh Lương ({adjustments.length})</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-xs uppercase tracking-[0.04em]" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                    <th className="px-4 py-2.5">Nhân sự / Kỳ</th>
                    <th className="px-4 py-2.5">Loại & Lý do</th>
                    <th className="px-4 py-2.5 text-right">Số tiền</th>
                    <th className="px-4 py-2.5">Trạng thái</th>
                    <th className="px-4 py-2.5 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {adjustments.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                        Chưa có khoản thưởng, truy lĩnh hay khấu trừ nào.
                      </td>
                    </tr>
                  ) : (
                    adjustments.map((a: any) => (
                      <tr key={a.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                        <td className="px-4 py-2.5">
                          <div className="font-medium">{a.employeeName}</div>
                          <div className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                            {a.employeeCode} · {a.legalEntityCode} · T{a.periodMonth}/{a.periodYear}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-xs">
                          <div className="font-semibold">
                            {ADJUSTMENT_LABELS[a.adjustmentType as PayrollAdjustmentType] ?? a.adjustmentType} ({a.taxTreatment})
                          </div>
                          <div style={{ color: 'var(--ink-secondary)' }}>{a.reason}</div>
                        </td>
                        <td
                          className="px-4 py-2.5 text-right tabular-nums font-semibold"
                          style={{ color: a.direction === 'DEDUCTION' ? 'var(--status-danger)' : 'var(--status-success)' }}
                        >
                          {a.direction === 'DEDUCTION' ? '-' : '+'}
                          {formatVnd(a.amountVnd)}
                        </td>
                        <td className="px-4 py-2.5 text-xs">
                          <span
                            className="rounded-full px-2.5 py-0.5 font-medium"
                            style={{
                              background:
                                a.status === 'APPLIED'
                                  ? 'var(--status-success-bg)'
                                  : a.status === 'CANCELLED'
                                    ? 'var(--surface-subtle)'
                                    : 'var(--status-warning-bg)',
                              color:
                                a.status === 'APPLIED'
                                  ? 'var(--status-success)'
                                  : a.status === 'CANCELLED'
                                    ? 'var(--ink-tertiary)'
                                    : 'var(--status-warning)',
                            }}
                          >
                            {a.status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {a.status !== 'CANCELLED' && (
                            <button
                              type="button"
                              onClick={() => handleCancelAdjustment(a.id)}
                              className="pressable rounded-lg p-1.5"
                              style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
                              title="Hủy khoản điều chỉnh"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : tab === 'settlement' ? (
        <div className="apple-card overflow-hidden">
          <div className="flex items-center justify-between border-b px-5 py-3.5" style={{ borderColor: 'var(--border-hairline)' }}>
            <div>
              <h2 className="text-sm font-semibold">Quyết toán Thuế TNCN năm {calcYear} (Thông tư 111/2013/TT-BTC)</h2>
              <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                Tự động cộng dồn thu nhập chịu thuế, BH bắt buộc, 12 tháng giảm trừ gia cảnh và đối chiếu thuế đã khấu trừ.
              </p>
            </div>
            <input
              type="number"
              value={calcYear}
              onChange={(e) => setCalcYear(Number(e.target.value))}
              className="tabular-nums w-24 rounded-xl px-3 py-1.5 text-xs outline-none"
              style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b text-xs uppercase tracking-[0.04em]" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                  <th className="px-4 py-3">Nhân sự</th>
                  <th className="px-4 py-3 text-right">TN tính thuế năm</th>
                  <th className="px-4 py-3 text-right">Thuế phải nộp</th>
                  <th className="px-4 py-3 text-right">Đã khấu trừ</th>
                  <th className="px-4 py-3 text-right">Chênh lệch Quyết toán</th>
                </tr>
              </thead>
              <tbody>
                {(settlementData?.settlements ?? []).map((row: any) => (
                  <tr key={row.employeeId} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                    <td className="px-4 py-3">
                      <div className="font-medium">{row.employeeName}</div>
                      <div className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                        {row.employeeCode} · {row.monthsCounted} kỳ
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatVnd(row.annualTaxableIncomeVnd)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatVnd(row.annualPitDueVnd)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatVnd(row.totalPitWithheldVnd)}</td>
                    <td
                      className="px-4 py-3 text-right tabular-nums font-semibold"
                      style={{
                        color:
                          row.settlementDeltaVnd < 0
                            ? 'var(--status-success)'
                            : row.settlementDeltaVnd > 0
                              ? 'var(--status-danger)'
                              : 'var(--ink-secondary)',
                      }}
                    >
                      {row.settlementDeltaVnd < 0
                        ? `Hoàn thuế ${formatVnd(Math.abs(row.settlementDeltaVnd))}`
                        : row.settlementDeltaVnd > 0
                          ? `Nộp thêm ${formatVnd(row.settlementDeltaVnd)}`
                          : 'Cân bằng (0 ₫)'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <>
          {/* Calculate New Payroll Run Bar */}
          <form onSubmit={handleCalculateRun} className="apple-card grid gap-3 p-4 sm:grid-cols-6">
            <select
              value={calcLeId || legalEntities[0]?.id || ''}
              onChange={(e) => setCalcLeId(e.target.value)}
              className="rounded-xl px-3 py-2 text-xs outline-none sm:col-span-2"
              style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
            >
              {legalEntities.map((le) => (
                <option key={le.id} value={le.id}>
                  {le.code} — {le.name} (Vùng {le.regionCode})
                </option>
              ))}
            </select>
            <div className="flex gap-1.5">
              <input
                type="number"
                min={1}
                max={12}
                value={calcMonth}
                onChange={(e) => setCalcMonth(Number(e.target.value))}
                className="tabular-nums w-1/2 rounded-xl px-2.5 py-2 text-xs outline-none"
                style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                aria-label="Tháng"
              />
              <input
                type="number"
                min={2024}
                max={2035}
                value={calcYear}
                onChange={(e) => setCalcYear(Number(e.target.value))}
                className="tabular-nums w-1/2 rounded-xl px-2.5 py-2 text-xs outline-none"
                style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                aria-label="Năm"
              />
            </div>
            <select
              value={calcMode}
              onChange={(e) => setCalcMode(e.target.value as PayrollCalculationMode)}
              className="rounded-xl px-2.5 py-2 text-xs outline-none"
              style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
            >
              <option value="GROSS_TO_NET">Gross → Net</option>
              <option value="NET_TO_GROSS">Net → Gross (TT111)</option>
            </select>
            <select
              value={calcType}
              onChange={(e) => setCalcType(e.target.value as PayrollRunType)}
              className="rounded-xl px-2.5 py-2 text-xs outline-none"
              style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
            >
              <option value="MONTHLY">Lương tháng</option>
              <option value="THIRTEENTH_MONTH">Lương tháng 13</option>
            </select>
            <button
              type="submit"
              className="pressable inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-white"
              style={{ background: 'var(--accent-primary)' }}
            >
              <Calculator className="h-3.5 w-3.5" /> Tính kỳ lương
            </button>
          </form>

          {/* Runs Selector */}
          <div className="flex flex-wrap gap-2">
            {runs.map((run) => {
              const active = selectedRun?.id === run.id;
              return (
                <button
                  key={run.id}
                  type="button"
                  onClick={() => setSelectedRunId(run.id)}
                  className="pressable rounded-xl px-4 py-2 text-left text-sm"
                  style={{
                    background: active ? 'var(--accent-primary)' : 'var(--surface-elevated)',
                    color: active ? '#ffffff' : 'var(--ink-primary)',
                    boxShadow: active ? 'none' : 'var(--shadow-card)',
                  }}
                >
                  <div className="font-semibold">
                    {run.legalEntityCode} · T{run.periodMonth}/{run.periodYear}
                    {run.runType === 'THIRTEENTH_MONTH' ? ' (T13)' : ''}
                  </div>
                  <div className="text-xs opacity-80">
                    {PAYROLL_STATUS_LABELS[run.status]} · {run.calculationMode === 'NET_TO_GROSS' ? 'Net→Gross' : 'Gross→Net'}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Password Policy + Queued Encrypted PDF Email Dispatch */}
          <form onSubmit={handleSavePolicy} className="apple-card space-y-3 p-5">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
              <h3 className="text-sm font-semibold">Mật khẩu PDF Tiếng Việt (BeVietnamPro) & Hàng đợi gửi Email 1-1</h3>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <select
                value={rule}
                onChange={(e) => setRule(e.target.value as PayslipPasswordRule)}
                className="rounded-xl px-3 py-2 text-sm outline-none"
                style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
              >
                <option value="CCCD">Mặc định: Số CCCD (12 số)</option>
                <option value="PHONE">Số điện thoại nhân sự</option>
                <option value="EMPLOYEE_CODE">Mã nhân viên</option>
                <option value="CUSTOM_PREFIX_CCCD">Tiền tố tùy biến + 6 số cuối CCCD</option>
              </select>
              {rule === 'CUSTOM_PREFIX_CCCD' ? (
                <input
                  value={customPrefix}
                  onChange={(e) => setCustomPrefix(e.target.value)}
                  placeholder="Tiền tố (vd: QTS@)"
                  className="rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              ) : (
                <input
                  value={customHint}
                  onChange={(e) => setCustomHint(e.target.value)}
                  placeholder="Câu hướng dẫn mật khẩu (trống = tự động)"
                  className="rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              )}
              <div className="flex gap-2">
                <button type="submit" className="pressable flex-1 rounded-xl px-3 py-2 text-xs font-medium" style={{ background: 'var(--surface-subtle)' }}>
                  Lưu quy tắc
                </button>
                <button
                  type="button"
                  disabled={!selectedRun}
                  onClick={() => selectedRun && setConfirmSendEmailRunId(selectedRun.id)}
                  className="pressable inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-white"
                  style={{ background: 'var(--accent-primary)' }}
                >
                  <Send className="h-3.5 w-3.5" /> Gửi Email PDF
                </button>
              </div>
            </div>
          </form>

          {/* Selected Run Executive Brief */}
          {selectedRun && (
            <div className="apple-card space-y-5 p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--accent-primary)' }}>
                    Monthly Payroll Brief · Policy hiệu lực {selectedRun.policyEffectiveFrom}
                  </p>
                  <h2 className="mt-1 text-lg font-semibold">
                    {selectedRun.legalEntityName} — Tháng {selectedRun.periodMonth}/{selectedRun.periodYear}
                  </h2>
                  <p className="mt-0.5 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                    Công chuẩn: {selectedRun.standardWorkDays} ngày · Biến động Net so kỳ LOCKED trước:{' '}
                    <strong>{selectedRun.variancePct >= 0 ? `+${selectedRun.variancePct}%` : `${selectedRun.variancePct}%`}</strong>
                    {selectedRun.notes ? ` · ${selectedRun.notes}` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(selectedRun.status === 'DRAFT' || selectedRun.status === 'CALCULATED') && (
                    <button
                      type="button"
                      onClick={() => handleRecalculateRun(selectedRun.id)}
                      className="pressable inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      <RefreshCw className="h-3.5 w-3.5" /> Tính lại
                    </button>
                  )}
                  {selectedRun.status === 'LOCKED' ? (
                    <span className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold" style={{ background: 'var(--status-success-bg)', color: 'var(--status-success)' }}>
                      <Lock className="h-3.5 w-3.5" /> Đã chốt bất biến (LOCKED)
                    </span>
                  ) : (
                    nextStep && (
                      <button
                        type="button"
                        onClick={() =>
                          nextStep.target === 'LOCKED'
                            ? setConfirmLockRunId(selectedRun.id)
                            : executeTransition(selectedRun.id, nextStep.target)
                        }
                        className="pressable inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-medium text-white"
                        style={{ background: 'var(--accent-primary)' }}
                      >
                        {nextStep.target === 'LOCKED' ? <Lock className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}
                        {nextStep.label}
                      </button>
                    )
                  )}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl p-4" style={{ background: 'var(--surface-canvas)' }}>
                  <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>Tổng thu nhập Gross</p>
                  <p className="tabular-nums mt-1 text-xl font-semibold">{formatVnd(selectedRun.totalGrossVnd)}</p>
                </div>
                <div className="rounded-xl p-4" style={{ background: 'var(--surface-canvas)' }}>
                  <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>Tổng thực lĩnh Net</p>
                  <p className="tabular-nums mt-1 text-xl font-semibold" style={{ color: 'var(--accent-primary)' }}>{formatVnd(selectedRun.totalNetVnd)}</p>
                </div>
                <div className="rounded-xl p-4" style={{ background: 'var(--surface-canvas)' }}>
                  <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>BHXH/BHYT/BHTN/KPCĐ DN đóng</p>
                  <p className="tabular-nums mt-1 text-xl font-semibold">{formatVnd(selectedRun.totalEmployerCostVnd)}</p>
                </div>
              </div>

              {/* Vietnam Banking & Statutory Excel Export Strip */}
              <div className="flex flex-wrap items-center gap-2 border-t pt-4" style={{ borderColor: 'var(--border-hairline)' }}>
                <span className="text-xs font-semibold" style={{ color: 'var(--ink-secondary)' }}>
                  Xuất báo cáo Excel chuẩn VN:
                </span>
                <select
                  value={bankTemplate}
                  onChange={(e) => setBankTemplate(e.target.value as BankUncTemplate)}
                  className="rounded-lg px-2 py-1 text-xs outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                >
                  <option value="VCB">UNC Vietcombank (VCB)</option>
                  <option value="TCB">UNC Techcombank (TCB)</option>
                  <option value="BIDV">UNC BIDV</option>
                </select>
                <button
                  type="button"
                  onClick={() =>
                    apiDownloadBlob(
                      `/api/v1/payroll/runs/${selectedRun.id}/export/bank-unc?bank=${bankTemplate}`,
                      apiCtx,
                      `UNC_${bankTemplate}.xlsx`,
                    )
                      .then(() => toast.success(`Đã xuất file chuyển khoản UNC ${bankTemplate}.`))
                      .catch(handleApiError)
                  }
                  className="pressable inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" style={{ color: 'var(--status-success)' }} /> Xuất UNC ({bankTemplate})
                </button>
                <button
                  type="button"
                  onClick={() =>
                    apiDownloadBlob(
                      `/api/v1/payroll/runs/${selectedRun.id}/export/bhxh-d02lt`,
                      apiCtx,
                      'BHXH_D02-LT.xlsx',
                    )
                      .then(() => toast.success('Đã xuất mẫu BHXH D02-LT.'))
                      .catch(handleApiError)
                  }
                  className="pressable inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} /> Mẫu BHXH D02-LT
                </button>
                <button
                  type="button"
                  onClick={() =>
                    apiDownloadBlob(
                      `/api/v1/payroll/runs/${selectedRun.id}/export/pit-05kk`,
                      apiCtx,
                      'TNCN_05KK.xlsx',
                    )
                      .then(() => toast.success('Đã xuất tờ khai thuế TNCN 05/KK-TNCN.'))
                      .catch(handleApiError)
                  }
                  className="pressable inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" style={{ color: 'var(--status-warning)' }} /> Tờ khai 05/KK-TNCN
                </button>
              </div>
            </div>
          )}

          {/* Email Queue Status Preview */}
          {(data?.payslipEmails?.length ?? 0) > 0 && (
            <div className="apple-card p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Mail className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                  Trạng thái hàng đợi Email Phiếu lương ({data.payslipEmails.length})
                </div>
                <span className="rounded-full px-2.5 py-0.5 text-xs font-medium" style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}>
                  {data.payslipEmails[0].status} · {data.payslipEmails[0].provider}
                </span>
              </div>
              <div className="mt-3 rounded-xl p-4 text-xs whitespace-pre-wrap" style={{ background: 'var(--surface-canvas)' }}>
                <strong>To:</strong> {data.payslipEmails[0].to}
                {'\n'}
                <strong>Subject:</strong> {data.payslipEmails[0].subject}
                {'\n'}
                <strong>Attachment:</strong> {data.payslipEmails[0].attachmentFileName} (PDF Unicode Encrypted)
                {'\n\n'}
                {data.payslipEmails[0].bodyText}
              </div>
            </div>
          )}

          {/* Payslips Table */}
          <div className="apple-card overflow-hidden">
            <div className="flex items-center justify-between border-b px-5 py-3.5" style={{ borderColor: 'var(--border-hairline)' }}>
              <h3 className="text-sm font-semibold">Chi tiết Bảng lương & Phiếu lương ({payslips.length})</h3>
              <span className="inline-flex items-center gap-1 text-xs tabular-nums" style={{ color: 'var(--status-success)' }}>
                <CheckCircle2 className="h-3.5 w-3.5" /> Font Unicode BeVietnamPro · Trần BHXH{' '}
                {formatVnd(data?.activePolicy?.baseSalaryCapVnd ?? 46_800_000)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-xs uppercase tracking-[0.04em]" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                    <th className="px-4 py-3">Nhân sự</th>
                    <th className="px-4 py-3 text-right">Gross</th>
                    <th className="px-4 py-3 text-right">BH NLĐ</th>
                    <th className="px-4 py-3 text-right">Thuế TNCN</th>
                    <th className="px-4 py-3 text-right">Thực lĩnh (Net)</th>
                    <th className="px-4 py-3 text-right">Phiếu lương</th>
                  </tr>
                </thead>
                <tbody>
                  {payslips.map((s) => {
                    const empIns = s.employeeBhxhVnd + s.employeeBhytVnd + s.employeeBhtnVnd;
                    const adjNet =
                      (s.taxableAdjustmentVnd ?? 0) +
                      (s.nonTaxableAdjustmentVnd ?? 0) -
                      (s.deductionAdjustmentVnd ?? 0);
                    return (
                      <tr key={s.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                        <td className="px-4 py-3">
                          <div className="font-medium">{s.employeeName}</div>
                          <div className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                            {s.employeeCode} · {s.departmentName}
                            {adjNet !== 0 ? ` · ĐC: ${adjNet > 0 ? '+' : ''}${formatVnd(adjNet)}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">{formatVnd(s.grossIncomeVnd)}</td>
                        <td className="px-4 py-3 text-right tabular-nums" style={{ color: 'var(--status-danger)' }}>-{formatVnd(empIns)}</td>
                        <td className="px-4 py-3 text-right tabular-nums" style={{ color: 'var(--status-danger)' }}>-{formatVnd(s.pitVnd)}</td>
                        <td className="px-4 py-3 text-right tabular-nums font-semibold" style={{ color: 'var(--accent-primary)' }}>{formatVnd(s.netPayVnd)}</td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => setActivePayslip(s)}
                              className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium"
                              style={{ background: 'var(--surface-subtle)' }}
                            >
                              <FileText className="h-3.5 w-3.5" /> Xem
                            </button>
                            <Link
                              href={`/payroll/payslips/${s.id}`}
                              className="pressable inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium"
                              style={{ background: 'var(--surface-subtle)' }}
                              title="Link trực tiếp tới phiếu lương"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </Link>
                            <button
                              type="button"
                              onClick={() =>
                                apiDownloadBlob(
                                  `/api/v1/payroll/payslips/${s.id}/pdf`,
                                  apiCtx,
                                  `PhieuLuong_${s.employeeCode}.pdf`,
                                ).catch(handleApiError)
                              }
                              className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-white"
                              style={{ background: 'var(--accent-primary)' }}
                            >
                              <Download className="h-3.5 w-3.5" /> PDF
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      <PayslipSheet
        payslip={activePayslip}
        periodLabel={selectedRun ? `Tháng ${selectedRun.periodMonth}/${selectedRun.periodYear}` : ''}
        legalEntityName={selectedRun?.legalEntityName ?? ''}
        onClose={() => setActivePayslip(null)}
      />

      <ConfirmActionDialog
        open={Boolean(confirmLockRunId)}
        title="Chốt bất biến Kỳ lương (LOCKED)"
        description="Sau khi chuyển sang trạng thái LOCKED, toàn bộ phiếu lương của kỳ này sẽ bị đóng băng vĩnh viễn và không thể tính lại hoặc sửa đổi. Mọi điều chỉnh phát sinh phải thực hiện ở kỳ lương kế tiếp."
        confirmLabel="Chốt LOCKED bất biến"
        confirmKeyword="LOCK"
        tone="danger"
        onCancel={() => setConfirmLockRunId(null)}
        onConfirm={() => {
          if (confirmLockRunId) return executeTransition(confirmLockRunId, 'LOCKED');
        }}
      />

      <ConfirmActionDialog
        open={Boolean(confirmSendEmailRunId)}
        title="Xác nhận gửi Email PDF Phiếu lương hàng loạt"
        description={`Hệ thống sẽ sinh file PDF tiếng Việt có mật khẩu (quy tắc: ${rule}) và đẩy vào hàng đợi nền BullMQ để gửi tới toàn bộ ${payslips.length} nhân sự trong kỳ lương này.`}
        confirmLabel="Đẩy hàng đợi gửi Email"
        tone="warning"
        onCancel={() => setConfirmSendEmailRunId(null)}
        onConfirm={() => {
          if (confirmSendEmailRunId) return handleSendPayslipEmails(confirmSendEmailRunId);
        }}
      />
    </div>
  );
}
