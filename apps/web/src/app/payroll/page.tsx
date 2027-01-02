'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Banknote,
  Calculator,
  Check,
  ChevronDown,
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
  Sigma,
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
import { SlideOverSheet } from '@/components/SlideOverSheet';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { PageHeader } from '@/components/PageHeader';
import { TableSkeleton } from '@/components/Skeletons';
import { PayrollFormulasTab, SalaryAdvancesTab } from '@/components/PayrollWave2Tabs';

const NEXT_STEP: Partial<Record<PayrollRunStatus, { target: PayrollRunStatus; label: string }>> = {
  CALCULATED: { target: 'REVIEWED', label: 'Xác nhận đã kiểm tra' },
  REVIEWED: { target: 'APPROVED', label: 'Phê duyệt bảng lương' },
  APPROVED: { target: 'LOCKED', label: 'Chốt bảng lương' },
};

const WORKFLOW_STEPS: Array<{ status: PayrollRunStatus; label: string }> = [
  { status: 'CALCULATED', label: '1. Đã tính' },
  { status: 'REVIEWED', label: '2. Kiểm tra' },
  { status: 'APPROVED', label: '3. Phê duyệt' },
  { status: 'LOCKED', label: '4. Đã chốt' },
];

const ADJUSTMENT_LABELS: Record<PayrollAdjustmentType, string> = {
  BONUS: 'Thưởng KPI / Dự án',
  COMMISSION: 'Hoa hồng kinh doanh',
  RETRO_PAY: 'Truy lĩnh kỳ trước',
  ADVANCE_RECOVERY: 'Thu hồi tạm ứng',
  DEDUCTION: 'Khấu trừ khác',
};

const ADJ_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Chờ áp dụng',
  APPLIED: 'Đã tính vào lương',
  CANCELLED: 'Đã hủy',
};

export default function PayrollPage() {
  const { apiCtx, bootstrap, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();
  const legalEntities = bootstrap?.legalEntities ?? [];

  const [tab, setTab] = useState<'runs' | 'formulas' | 'advances' | 'adjustments' | 'settlement'>('runs');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [activePayslip, setActivePayslip] = useState<PayslipViewItem | null>(null);

  // Slide-over sheets
  const [calcSheetOpen, setCalcSheetOpen] = useState(false);
  const [adjSheetOpen, setAdjSheetOpen] = useState(false);
  const [pwdSheetOpen, setPwdSheetOpen] = useState(false);
  const [showEmailPreview, setShowEmailPreview] = useState(false);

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
    enabled: adjSheetOpen && Boolean(adjForm.legalEntityId || legalEntities[0]?.id),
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
        Bạn chưa có quyền truy cập mục Tiền lương. Hãy liên hệ quản trị viên để được cấp quyền.
      </div>
    );
  }

  const payslips = slipsData?.payslips ?? [];
  const adjustments = adjustmentsData ?? [];
  const adjEmployees = empListForAdj?.employees ?? [];
  const nextStep = selectedRun ? NEXT_STEP[selectedRun.status as PayrollRunStatus] : undefined;

  const currentStepIdx = selectedRun
    ? WORKFLOW_STEPS.findIndex((s) => s.status === selectedRun.status)
    : -1;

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
      toast.success(`Đã tính xong bảng lương tháng ${calcMonth}/${calcYear}.`);
      setSelectedRunId(created.id);
      setCalcSheetOpen(false);
      setTab('runs');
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
      toast.success('Đã cập nhật lại số liệu lương theo công và khoản thưởng mới nhất.');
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
      toast.error('Vui lòng chọn đơn vị và nhân viên.');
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
      toast.success('Đã thêm khoản thưởng / khấu trừ. Hệ thống sẽ tự động cộng trừ khi tính lương.');
      setAdjForm({ ...adjForm, amountVnd: 0, reason: '' });
      setAdjSheetOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['payroll-adjustments'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleCancelAdjustment(id: string) {
    if (!window.confirm('Bạn có chắc muốn hủy khoản thưởng / khấu trừ này?')) return;
    try {
      await apiRequest(`/api/v1/payroll/adjustments/${id}`, apiCtx, { method: 'DELETE' });
      toast.success('Đã hủy khoản điều chỉnh.');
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
      toast.success(`Đã chuyển trạng thái sang "${PAYROLL_STATUS_LABELS[targetStatus] ?? targetStatus}".`);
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
      toast.success('Đã lưu cài đặt mật khẩu mở file PDF phiếu lương.');
      setPwdSheetOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['payroll-runs'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleSendPayslipEmails(runId: string) {
    try {
      const res = await apiRequest<{ queuedCount: number }>(
        `/api/v1/payroll/runs/${runId}/send-payslip-emails`,
        apiCtx,
        { method: 'POST' },
      );
      toast.success(`Đang gửi phiếu lương PDF bảo mật tới ${res.queuedCount} nhân viên.`);
      setConfirmSendEmailRunId(null);
      await queryClient.invalidateQueries({ queryKey: ['payroll-runs'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tiền lương & Phiếu lương"
        description="Tính lương tự động theo ngày công, quản lý thưởng phạt và gửi phiếu lương cho nhân viên."
        actions={
          tab === 'adjustments' ? (
            <button type="button" onClick={() => setAdjSheetOpen(true)} className="btn-primary">
              <Plus className="h-4 w-4" />
              Thêm thưởng / khấu trừ
            </button>
          ) : (
            <>
              <button type="button" onClick={() => setPwdSheetOpen(true)} className="btn-secondary">
                <KeyRound className="h-4 w-4" />
                Mật khẩu PDF
              </button>
              <button type="button" onClick={() => setCalcSheetOpen(true)} className="btn-primary">
                <Calculator className="h-4 w-4" />
                Tính kỳ lương mới
              </button>
            </>
          )
        }
      />

      {/* Accessible Segmented Tabs */}
      <SegmentedTabs
        ariaLabel="Chế độ xem Tiền lương"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'runs', label: 'Bảng lương', count: runs.length },
          { id: 'formulas', label: 'Công thức lương', icon: Sigma },
          { id: 'advances', label: 'Tạm ứng lương', icon: Banknote },
          { id: 'adjustments', label: 'Thưởng & Khấu trừ', icon: SlidersHorizontal },
          { id: 'settlement', label: 'Quyết toán thuế năm' },
        ]}
      />

      {tab === 'formulas' && <PayrollFormulasTab legalEntities={legalEntities} />}
      {tab === 'advances' && <SalaryAdvancesTab />}

      {/* TAB 1: Payroll Runs */}
      {tab === 'runs' && (
        <div className="space-y-5">
          {runs.length === 0 ? (
            <div className="apple-card flex flex-col items-center justify-center gap-3 py-14 text-center">
              <Calculator className="h-8 w-8 opacity-40" />
              <div>
                <p className="text-base font-semibold">Chưa có kỳ lương nào</p>
                <p className="mt-1 text-sm" style={{ color: 'var(--ink-secondary)' }}>
                  Nhấn &ldquo;Tính kỳ lương mới&rdquo; để hệ thống tự động tính lương, bảo hiểm và thuế TNCN.
                </p>
              </div>
              <button type="button" onClick={() => setCalcSheetOpen(true)} className="btn-primary">
                <Calculator className="h-4 w-4" />
                Tính kỳ lương đầu tiên
              </button>
            </div>
          ) : (
            <>
              {/* Period Switcher Pills */}
              <div className="flex flex-wrap gap-2">
                {runs.map((run) => {
                  const active = selectedRun?.id === run.id;
                  return (
                    <button
                      key={run.id}
                      type="button"
                      onClick={() => setSelectedRunId(run.id)}
                      className="pressable rounded-xl px-4 py-2.5 text-left text-sm"
                      style={{
                        background: active ? 'var(--accent-primary)' : 'var(--surface-elevated)',
                        color: active ? '#ffffff' : 'var(--ink-primary)',
                        boxShadow: active ? 'none' : 'var(--shadow-card)',
                      }}
                    >
                      <div className="font-semibold">
                        Tháng {run.periodMonth}/{run.periodYear}
                        {run.runType === 'THIRTEENTH_MONTH' ? ' · Tháng 13' : ''}
                      </div>
                      <div className="text-xs opacity-80">
                        {run.legalEntityCode} · {PAYROLL_STATUS_LABELS[run.status] ?? run.status}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Selected Run Overview + Stepper */}
              {selectedRun && (
                <div className="apple-card space-y-5 p-6">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <h2 className="text-lg font-semibold">
                        {selectedRun.legalEntityName} — Tháng {selectedRun.periodMonth}/{selectedRun.periodYear}
                      </h2>
                      <p className="mt-0.5 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                        Công chuẩn: {selectedRun.standardWorkDays} ngày · So với kỳ trước:{' '}
                        <strong>
                          {selectedRun.variancePct >= 0 ? `+${selectedRun.variancePct}%` : `${selectedRun.variancePct}%`}
                        </strong>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {(selectedRun.status === 'DRAFT' || selectedRun.status === 'CALCULATED') && (
                        <button
                          type="button"
                          onClick={() => handleRecalculateRun(selectedRun.id)}
                          className="btn-secondary min-h-[38px] text-xs"
                        >
                          <RefreshCw className="h-3.5 w-3.5" /> Tính lại
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setConfirmSendEmailRunId(selectedRun.id)}
                        className="btn-secondary min-h-[38px] text-xs"
                      >
                        <Send className="h-3.5 w-3.5" /> Gửi phiếu lương
                      </button>
                      {selectedRun.status === 'LOCKED' ? (
                        <span
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
                          style={{ background: 'var(--status-success-bg)', color: 'var(--status-success)' }}
                        >
                          <Lock className="h-3.5 w-3.5" /> Bảng lương đã chốt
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
                            className="btn-primary min-h-[38px] text-xs"
                          >
                            {nextStep.target === 'LOCKED' ? <Lock className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                            {nextStep.label}
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  {/* Clean 4-Step Visual Progress Bar */}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {WORKFLOW_STEPS.map((step, idx) => {
                      const done = currentStepIdx >= idx;
                      const current = currentStepIdx === idx;
                      return (
                        <div
                          key={step.status}
                          className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium"
                          style={{
                            background: current
                              ? 'var(--accent-soft)'
                              : done
                                ? 'var(--status-success-bg)'
                                : 'var(--surface-canvas)',
                            color: current
                              ? 'var(--accent-primary)'
                              : done
                                ? 'var(--status-success)'
                                : 'var(--ink-tertiary)',
                          }}
                        >
                          {done && <Check className="h-3.5 w-3.5 shrink-0" />}
                          <span>{step.label}</span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Key Totals */}
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="rounded-xl p-4" style={{ background: 'var(--surface-canvas)' }}>
                      <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>Tổng thu nhập trước khấu trừ</p>
                      <p className="tabular-nums mt-1 text-xl font-semibold">{formatVnd(selectedRun.totalGrossVnd)}</p>
                    </div>
                    <div className="rounded-xl p-4" style={{ background: 'var(--surface-canvas)' }}>
                      <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>Tổng thực chi cho nhân viên</p>
                      <p className="tabular-nums mt-1 text-xl font-semibold" style={{ color: 'var(--accent-primary)' }}>
                        {formatVnd(selectedRun.totalNetVnd)}
                      </p>
                    </div>
                    <div className="rounded-xl p-4" style={{ background: 'var(--surface-canvas)' }}>
                      <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>Bảo hiểm & công đoàn công ty đóng</p>
                      <p className="tabular-nums mt-1 text-xl font-semibold">{formatVnd(selectedRun.totalEmployerCostVnd)}</p>
                    </div>
                  </div>

                  {/* Clean Export Strip */}
                  <div className="flex flex-wrap items-center gap-2 border-t pt-4" style={{ borderColor: 'var(--border-hairline)' }}>
                    <span className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
                      Xuất file Excel:
                    </span>
                    <select
                      value={bankTemplate}
                      onChange={(e) => setBankTemplate(e.target.value as BankUncTemplate)}
                      className="min-h-[36px] rounded-xl px-2.5 text-xs outline-none"
                      style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                    >
                      <option value="VCB">Vietcombank</option>
                      <option value="TCB">Techcombank</option>
                      <option value="BIDV">BIDV</option>
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        apiDownloadBlob(
                          `/api/v1/payroll/runs/${selectedRun.id}/export/bank-unc?bank=${bankTemplate}`,
                          apiCtx,
                          `ChuyenKhoan_${bankTemplate}.xlsx`,
                        )
                          .then(() => toast.success(`Đã tải file chuyển khoản ${bankTemplate}.`))
                          .catch(handleApiError)
                      }
                      className="btn-secondary min-h-[36px] px-3 py-1 text-xs"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" style={{ color: 'var(--status-success)' }} /> File chuyển khoản
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        apiDownloadBlob(
                          `/api/v1/payroll/runs/${selectedRun.id}/export/bhxh-d02lt`,
                          apiCtx,
                          'BHXH_D02-LT.xlsx',
                        )
                          .then(() => toast.success('Đã tải báo cáo BHXH mẫu D02-LT.'))
                          .catch(handleApiError)
                      }
                      className="btn-secondary min-h-[36px] px-3 py-1 text-xs"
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
                          .then(() => toast.success('Đã tải tờ khai thuế TNCN 05/KK-TNCN.'))
                          .catch(handleApiError)
                      }
                      className="btn-secondary min-h-[36px] px-3 py-1 text-xs"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" style={{ color: 'var(--status-warning)' }} /> Tờ khai thuế TNCN
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        apiDownloadBlob(
                          `/api/v1/payroll/runs/${selectedRun.id}/export/accounting-journal?standard=TT200`,
                          apiCtx,
                          `ButToan_TT200_${selectedRun.periodYear}_${String(selectedRun.periodMonth).padStart(2, '0')}.xlsx`,
                        )
                          .then(() => toast.success('Đã tải bảng hạch toán kế toán Thông tư 200.'))
                          .catch(handleApiError)
                      }
                      className="btn-secondary min-h-[36px] px-3 py-1 text-xs"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} /> Bút toán TT200
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        apiDownloadBlob(
                          `/api/v1/payroll/runs/${selectedRun.id}/export/accounting-journal?standard=TT133`,
                          apiCtx,
                          `ButToan_TT133_${selectedRun.periodYear}_${String(selectedRun.periodMonth).padStart(2, '0')}.xlsx`,
                        )
                          .then(() => toast.success('Đã tải bảng hạch toán kế toán Thông tư 133.'))
                          .catch(handleApiError)
                      }
                      className="btn-secondary min-h-[36px] px-3 py-1 text-xs"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" style={{ color: 'var(--ink-secondary)' }} /> Bút toán TT133
                    </button>
                  </div>
                </div>
              )}

              {/* Payslips Table */}
              <div className="apple-card overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-4" style={{ borderColor: 'var(--border-hairline)' }}>
                  <h3 className="text-sm font-semibold">Chi tiết từng nhân viên ({payslips.length})</h3>
                  {(data?.payslipEmails?.length ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowEmailPreview((v) => !v)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      <Mail className="h-3.5 w-3.5" />
                      Đã gửi {data.payslipEmails.length} email phiếu lương
                      <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showEmailPreview ? 'rotate-180' : ''}`} />
                    </button>
                  )}
                </div>

                {showEmailPreview && (data?.payslipEmails?.length ?? 0) > 0 && (
                  <div className="border-b px-5 py-4 text-xs" style={{ borderColor: 'var(--border-hairline)', background: 'var(--surface-canvas)' }}>
                    <p className="font-semibold">Mẫu email gần nhất gửi tới {data.payslipEmails[0].to}</p>
                    <p className="mt-1" style={{ color: 'var(--ink-secondary)' }}>
                      Tiêu đề: {data.payslipEmails[0].subject} · Đính kèm: {data.payslipEmails[0].attachmentFileName}
                    </p>
                  </div>
                )}

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b text-xs font-medium" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                        <th className="px-5 py-3">Nhân viên</th>
                        <th className="px-4 py-3 text-right">Thu nhập</th>
                        <th className="px-4 py-3 text-right">Bảo hiểm</th>
                        <th className="px-4 py-3 text-right">Thuế TNCN</th>
                        <th className="px-4 py-3 text-right">Thực nhận</th>
                        <th className="px-5 py-3 text-right">Phiếu lương</th>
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
                            <td className="px-5 py-3">
                              <div className="font-medium">{s.employeeName}</div>
                              <div className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                                {s.employeeCode} · {s.departmentName}
                                {adjNet !== 0 ? ` · Điều chỉnh ${adjNet > 0 ? '+' : ''}${formatVnd(adjNet)}` : ''}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums">{formatVnd(s.grossIncomeVnd)}</td>
                            <td className="px-4 py-3 text-right tabular-nums" style={{ color: 'var(--status-danger)' }}>
                              -{formatVnd(empIns)}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums" style={{ color: 'var(--status-danger)' }}>
                              -{formatVnd(s.pitVnd)}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums font-semibold" style={{ color: 'var(--accent-primary)' }}>
                              {formatVnd(s.netPayVnd)}
                            </td>
                            <td className="px-5 py-3 text-right">
                              <div className="inline-flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setActivePayslip(s)}
                                  className="btn-secondary min-h-[36px] px-3 py-1 text-xs"
                                >
                                  <FileText className="h-3.5 w-3.5" /> Xem
                                </button>
                                <Link
                                  href={`/payroll/payslips/${s.id}`}
                                  className="pressable flex h-9 w-9 items-center justify-center rounded-xl"
                                  style={{ background: 'var(--surface-subtle)' }}
                                  title="Mở trang riêng"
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
                                  className="btn-primary min-h-[36px] px-3 py-1 text-xs"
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
        </div>
      )}

      {/* TAB 2: Adjustments */}
      {tab === 'adjustments' && (
        <div className="apple-card overflow-hidden">
          <div className="border-b px-5 py-4" style={{ borderColor: 'var(--border-hairline)' }}>
            <h2 className="text-sm font-semibold">Danh sách khoản thưởng & khấu trừ ({adjustments.length})</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b text-xs font-medium" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                  <th className="px-5 py-3">Nhân viên & Kỳ lương</th>
                  <th className="px-4 py-3">Nội dung</th>
                  <th className="px-4 py-3 text-right">Số tiền</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-5 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {adjustments.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-12 text-center text-sm" style={{ color: 'var(--ink-tertiary)' }}>
                      Chưa có khoản thưởng, truy lĩnh hoặc khấu trừ nào. Nhấn &ldquo;Thêm thưởng / khấu trừ&rdquo; ở góc trên.
                    </td>
                  </tr>
                ) : (
                  adjustments.map((a: any) => (
                    <tr key={a.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                      <td className="px-5 py-3">
                        <div className="font-medium">{a.employeeName}</div>
                        <div className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                          {a.employeeCode} · Tháng {a.periodMonth}/{a.periodYear}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="font-semibold">
                          {ADJUSTMENT_LABELS[a.adjustmentType as PayrollAdjustmentType] ?? a.adjustmentType}
                          <span className="ml-1.5 font-normal" style={{ color: 'var(--ink-tertiary)' }}>
                            ({a.taxTreatment === 'TAXABLE' ? 'Chịu thuế' : 'Miễn thuế'})
                          </span>
                        </div>
                        <div className="mt-0.5" style={{ color: 'var(--ink-secondary)' }}>{a.reason}</div>
                      </td>
                      <td
                        className="px-4 py-3 text-right tabular-nums font-semibold"
                        style={{ color: a.direction === 'DEDUCTION' ? 'var(--status-danger)' : 'var(--status-success)' }}
                      >
                        {a.direction === 'DEDUCTION' ? '-' : '+'}
                        {formatVnd(a.amountVnd)}
                      </td>
                      <td className="px-4 py-3 text-xs">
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
                          {ADJ_STATUS_LABELS[a.status] ?? a.status}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-right">
                        {a.status !== 'CANCELLED' && (
                          <button
                            type="button"
                            onClick={() => handleCancelAdjustment(a.id)}
                            className="pressable inline-flex h-9 w-9 items-center justify-center rounded-xl"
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
      )}

      {/* TAB 3: Annual Tax Settlement */}
      {tab === 'settlement' && (
        <div className="apple-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4" style={{ borderColor: 'var(--border-hairline)' }}>
            <div>
              <h2 className="text-sm font-semibold">Quyết toán thuế thu nhập cá nhân năm {calcYear}</h2>
              <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                Tự động tổng hợp thu nhập và thuế đã khấu trừ suốt cả năm
              </p>
            </div>
            <input
              type="number"
              value={calcYear}
              onChange={(e) => setCalcYear(Number(e.target.value))}
              className="field-input tabular-nums w-28"
              aria-label="Chọn năm quyết toán"
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b text-xs font-medium" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                  <th className="px-5 py-3">Nhân viên</th>
                  <th className="px-4 py-3 text-right">Thu nhập tính thuế</th>
                  <th className="px-4 py-3 text-right">Thuế phải nộp</th>
                  <th className="px-4 py-3 text-right">Đã khấu trừ</th>
                  <th className="px-5 py-3 text-right">Chênh lệch</th>
                </tr>
              </thead>
              <tbody>
                {(settlementData?.settlements ?? []).map((row: any) => (
                  <tr key={row.employeeId} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                    <td className="px-5 py-3">
                      <div className="font-medium">{row.employeeName}</div>
                      <div className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                        {row.employeeCode} · {row.monthsCounted} tháng
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatVnd(row.annualTaxableIncomeVnd)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatVnd(row.annualPitDueVnd)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatVnd(row.totalPitWithheldVnd)}</td>
                    <td
                      className="px-5 py-3 text-right tabular-nums font-semibold"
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
                          : 'Đã cân bằng'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Slide-Over Sheet: Calculate New Payroll Run */}
      <SlideOverSheet
        open={calcSheetOpen}
        title="Tính kỳ lương mới"
        description="Hệ thống tự động lấy dữ liệu công đã tổng hợp, khoản thưởng khấu trừ, bảo hiểm và thuế TNCN."
        onClose={() => setCalcSheetOpen(false)}
        width="md"
        footer={
          <>
            <button type="button" onClick={() => setCalcSheetOpen(false)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" form="calc-payroll-form" className="btn-primary">
              <Calculator className="h-4 w-4" />
              Tính lương ngay
            </button>
          </>
        }
      >
        <form id="calc-payroll-form" onSubmit={handleCalculateRun} className="space-y-4">
          {legalEntities.length > 1 && (
            <Field label="Công ty thành viên">
              <select
                value={calcLeId || legalEntities[0]?.id || ''}
                onChange={(e) => setCalcLeId(e.target.value)}
                className="field-input"
              >
                {legalEntities.map((le) => (
                  <option key={le.id} value={le.id}>
                    {le.name} (Vùng {le.regionCode})
                  </option>
                ))}
              </select>
            </Field>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Tháng">
              <input type="number" min={1} max={12} required value={calcMonth} onChange={(e) => setCalcMonth(Number(e.target.value))} className="field-input tabular-nums" />
            </Field>
            <Field label="Năm">
              <input type="number" min={2024} max={2035} required value={calcYear} onChange={(e) => setCalcYear(Number(e.target.value))} className="field-input tabular-nums" />
            </Field>
          </div>
          <Field label="Loại kỳ lương">
            <select value={calcType} onChange={(e) => setCalcType(e.target.value as PayrollRunType)} className="field-input">
              <option value="MONTHLY">Lương tháng định kỳ</option>
              <option value="THIRTEENTH_MONTH">Lương tháng 13</option>
            </select>
          </Field>
          <Field label="Cách tính lương">
            <select value={calcMode} onChange={(e) => setCalcMode(e.target.value as PayrollCalculationMode)} className="field-input">
              <option value="GROSS_TO_NET">Từ lương thỏa thuận (Gross → Net)</option>
              <option value="NET_TO_GROSS">Từ lương thực nhận (Net → Gross)</option>
            </select>
          </Field>
        </form>
      </SlideOverSheet>

      {/* Slide-Over Sheet: Add Adjustment */}
      <SlideOverSheet
        open={adjSheetOpen}
        title="Thêm khoản thưởng hoặc khấu trừ"
        description="Khoản này sẽ tự động được cộng hoặc trừ khi bạn tính lương của tháng tương ứng."
        onClose={() => setAdjSheetOpen(false)}
        width="lg"
        footer={
          <>
            <button type="button" onClick={() => setAdjSheetOpen(false)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" form="add-adjustment-form" className="btn-primary">
              Lưu khoản điều chỉnh
            </button>
          </>
        }
      >
        <form id="add-adjustment-form" onSubmit={handleCreateAdjustment} className="grid gap-4 sm:grid-cols-2">
          {legalEntities.length > 1 && (
            <Field label="Công ty thành viên">
              <select
                value={adjForm.legalEntityId || legalEntities[0]?.id || ''}
                onChange={(e) => setAdjForm({ ...adjForm, legalEntityId: e.target.value, employeeId: '' })}
                className="field-input"
              >
                {legalEntities.map((le) => (
                  <option key={le.id} value={le.id}>{le.name}</option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Nhân viên">
            <select
              value={adjForm.employeeId || adjEmployees[0]?.id || ''}
              onChange={(e) => setAdjForm({ ...adjForm, employeeId: e.target.value })}
              className="field-input"
            >
              {adjEmployees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.employeeCode} — {emp.fullName}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Tháng áp dụng">
            <input type="number" min={1} max={12} required value={adjForm.periodMonth} onChange={(e) => setAdjForm({ ...adjForm, periodMonth: Number(e.target.value) })} className="field-input tabular-nums" />
          </Field>
          <Field label="Năm áp dụng">
            <input type="number" min={2024} max={2035} required value={adjForm.periodYear} onChange={(e) => setAdjForm({ ...adjForm, periodYear: Number(e.target.value) })} className="field-input tabular-nums" />
          </Field>
          <Field label="Loại khoản">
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
              className="field-input"
            >
              {(Object.keys(ADJUSTMENT_LABELS) as PayrollAdjustmentType[]).map((k) => (
                <option key={k} value={k}>{ADJUSTMENT_LABELS[k]}</option>
              ))}
            </select>
          </Field>
          <Field label="Áp dụng thuế TNCN">
            <select
              disabled={adjForm.direction === 'DEDUCTION'}
              value={adjForm.taxTreatment}
              onChange={(e) => setAdjForm({ ...adjForm, taxTreatment: e.target.value as PayrollAdjustmentTaxTreatment })}
              className="field-input"
            >
              <option value="TAXABLE">Tính vào thu nhập chịu thuế</option>
              <option value="NON_TAXABLE">Không tính thuế / Trừ sau thuế</option>
            </select>
          </Field>
          <div className="sm:col-span-2">
            <Field label="Số tiền (VNĐ)">
              <input
                type="number"
                required
                min={1_000}
                step={50_000}
                value={adjForm.amountVnd || ''}
                onChange={(e) => setAdjForm({ ...adjForm, amountVnd: Number(e.target.value) })}
                placeholder="VD: 3000000"
                className="field-input tabular-nums"
              />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Diễn giải (hiện trên phiếu lương nhân viên)">
              <input
                required
                minLength={3}
                value={adjForm.reason}
                onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })}
                placeholder="VD: Thưởng hoàn thành dự án Quý 4"
                className="field-input"
              />
            </Field>
          </div>
        </form>
      </SlideOverSheet>

      {/* Slide-Over Sheet: PDF Password Rule */}
      <SlideOverSheet
        open={pwdSheetOpen}
        title="Mật khẩu mở file PDF phiếu lương"
        description="Thiết lập quy tắc mật khẩu mặc định để bảo vệ riêng tư khi gửi phiếu lương qua email."
        onClose={() => setPwdSheetOpen(false)}
        width="md"
        footer={
          <>
            <button type="button" onClick={() => setPwdSheetOpen(false)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" form="pwd-policy-form" className="btn-primary">
              Lưu cài đặt
            </button>
          </>
        }
      >
        <form id="pwd-policy-form" onSubmit={handleSavePolicy} className="space-y-4">
          <Field label="Quy tắc mật khẩu">
            <select value={rule} onChange={(e) => setRule(e.target.value as PayslipPasswordRule)} className="field-input">
              <option value="CCCD">Số CCCD của nhân viên (khuyên dùng)</option>
              <option value="PHONE">Số điện thoại của nhân viên</option>
              <option value="EMPLOYEE_CODE">Mã nhân viên</option>
              <option value="CUSTOM_PREFIX_CCCD">Ký tự riêng + 6 số cuối CCCD</option>
            </select>
          </Field>
          {rule === 'CUSTOM_PREFIX_CCCD' ? (
            <Field label="Ký tự mở đầu">
              <input value={customPrefix} onChange={(e) => setCustomPrefix(e.target.value)} placeholder="VD: QTS@" className="field-input" />
            </Field>
          ) : (
            <Field label="Ghi chú hướng dẫn trong email (để trống = tự động)">
              <input value={customHint} onChange={(e) => setCustomHint(e.target.value)} placeholder="Nhập gợi ý cách mở file..." className="field-input" />
            </Field>
          )}
        </form>
      </SlideOverSheet>

      <PayslipSheet
        payslip={activePayslip}
        periodLabel={selectedRun ? `Tháng ${selectedRun.periodMonth}/${selectedRun.periodYear}` : ''}
        legalEntityName={selectedRun?.legalEntityName ?? ''}
        onClose={() => setActivePayslip(null)}
      />

      <ConfirmActionDialog
        open={Boolean(confirmLockRunId)}
        title="Chốt bảng lương kỳ này"
        description="Sau khi chốt, bảng lương và toàn bộ phiếu lương sẽ được khóa cố định để đảm bảo minh bạch và không thể chỉnh sửa lại."
        confirmLabel="Xác nhận chốt bảng lương"
        confirmKeyword="CHOT LUONG"
        tone="danger"
        onCancel={() => setConfirmLockRunId(null)}
        onConfirm={() => {
          if (confirmLockRunId) return executeTransition(confirmLockRunId, 'LOCKED');
        }}
      />

      <ConfirmActionDialog
        open={Boolean(confirmSendEmailRunId)}
        title="Gửi phiếu lương qua email"
        description={`Hệ thống sẽ tạo file PDF có mật khẩu bảo vệ và gửi riêng tới email của từng nhân viên (${payslips.length} người).`}
        confirmLabel="Gửi ngay"
        tone="warning"
        onCancel={() => setConfirmSendEmailRunId(null)}
        onConfirm={() => {
          if (confirmSendEmailRunId) return handleSendPayslipEmails(confirmSendEmailRunId);
        }}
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
