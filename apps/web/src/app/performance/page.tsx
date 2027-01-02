'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ArrowRightCircle,
  Award,
  CheckCircle2,
  Clock,
  FileSignature,
  Plus,
  Send,
  Sparkles,
  Target,
  UserCheck,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { CONTRACT_LABELS, formatVnd } from '@/lib/format';
import { useWorkspace } from '@/components/WorkspaceProvider';
import { PageHeader } from '@/components/PageHeader';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { SlideOverSheet } from '@/components/SlideOverSheet';
import { TableSkeleton } from '@/components/Skeletons';

const GRADE_STYLE: Record<string, { bg: string; color: string }> = {
  S: { bg: 'var(--status-success-bg)', color: 'var(--status-success)' },
  A: { bg: 'var(--accent-soft)', color: 'var(--accent-primary)' },
  B: { bg: 'var(--surface-subtle)', color: 'var(--ink-primary)' },
  C: { bg: 'var(--status-warning-bg)', color: 'var(--status-warning)' },
  D: { bg: 'var(--status-danger-bg)', color: 'var(--status-danger)' },
};

const EVAL_STATUS_LABEL: Record<string, string> = {
  PENDING_SELF: 'Chờ tự đánh giá',
  PENDING_MANAGER: 'Chờ quản lý chấm',
  CALIBRATED: 'Đã chấm · Chờ chốt',
  FINALIZED: 'Đã chốt KPI',
};

const PROB_REC_LABEL: Record<string, string> = {
  PASS_TO_OFFICIAL: 'Đạt · Ký HĐ chính thức',
  EXTEND_PROBATION: 'Gia hạn đánh giá',
  TERMINATE: 'Không đạt thử việc',
};

export default function PerformancePage() {
  const { apiCtx, bootstrap, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();
  const legalEntities = bootstrap?.legalEntities ?? [];

  const [tab, setTab] = useState<'kpi' | 'probation'>('kpi');
  const [selectedCycleId, setSelectedCycleId] = useState<string>('');

  // Sheets
  const [cycleSheetOpen, setCycleSheetOpen] = useState(false);
  const [reviewEval, setReviewEval] = useState<any>(null);
  const [probSheetOpen, setProbSheetOpen] = useState(false);
  const [decideProb, setDecideProb] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  const now = new Date();
  const defaultYear = now.getUTCFullYear();
  const defaultMonth = now.getUTCMonth() + 1;

  // Create KPI Cycle form
  const [cycleForm, setCycleForm] = useState({
    legalEntityId: '',
    code: `Q${Math.ceil(defaultMonth / 3)}-${defaultYear}`,
    name: `Đánh giá KPI Quý ${Math.ceil(defaultMonth / 3)}/${defaultYear}`,
    cycleType: 'QUARTERLY' as 'MONTHLY' | 'QUARTERLY' | 'SEMI_ANNUAL' | 'ANNUAL',
    startDate: `${defaultYear}-${String(defaultMonth).padStart(2, '0')}-01`,
    endDate: `${defaultYear}-${String(defaultMonth).padStart(2, '0')}-28`,
    payoutPeriodYear: defaultYear,
    payoutPeriodMonth: defaultMonth,
    defaultBonusBasePct: 15,
    autoEnrollActiveEmployees: true,
  });

  // Manager review form
  const [mgrScores, setMgrScores] = useState<Record<string, { score: number; actual: string; note: string }>>({});
  const [mgrComment, setMgrComment] = useState('');
  const [mgrBonusOverride, setMgrBonusOverride] = useState<string>('');

  // Create probation review form
  const [probEmpId, setProbEmpId] = useState('');

  // Decide probation review form
  const [probScores, setProbScores] = useState<Record<string, number>>({});
  const [probFeedback, setProbFeedback] = useState('');
  const [probRec, setProbRec] = useState<'PASS_TO_OFFICIAL' | 'EXTEND_PROBATION' | 'TERMINATE'>('PASS_TO_OFFICIAL');
  const [probContractType, setProbContractType] = useState<'FIXED_TERM_12M' | 'FIXED_TERM_36M' | 'INDEFINITE'>(
    'FIXED_TERM_12M',
  );
  const [probBaseSalary, setProbBaseSalary] = useState<number>(15_000_000);
  const [probInsSalary, setProbInsSalary] = useState<number>(15_000_000);
  const [autoRenewContract, setAutoRenewContract] = useState(true);
  const [autoIssueEsignContract, setAutoIssueEsignContract] = useState(true);
  const [autoSpawnOffboarding, setAutoSpawnOffboarding] = useState(true);

  const { data, isLoading, error } = useQuery({
    queryKey: ['performance-overview', apiCtx.actorEmail, apiCtx.legalEntityId, selectedCycleId],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (selectedCycleId) qs.set('cycleId', selectedCycleId);
      if (apiCtx.legalEntityId && apiCtx.legalEntityId !== 'ALL') {
        qs.set('legalEntityId', apiCtx.legalEntityId);
      }
      return apiRequest<any>(`/api/v1/performance/overview?${qs.toString()}`, apiCtx);
    },
  });

  const { data: empList } = useQuery({
    queryKey: ['perf-employees', apiCtx.actorEmail, apiCtx.legalEntityId],
    queryFn: () => apiRequest<{ employees: any[] }>('/api/v1/core-hr/employees?page=1&pageSize=100', apiCtx),
  });

  const cycles: any[] = data?.cycles ?? [];
  const evaluations: any[] = data?.evaluations ?? [];
  const probationReviews: any[] = data?.probationReviews ?? [];
  const probationCandidates: any[] = data?.probationCandidates ?? [];
  const activeCycle = cycles.find((c) => c.id === (selectedCycleId || data?.activeCycleId)) ?? cycles[0] ?? null;

  async function refreshAll() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['performance-overview'] }),
      queryClient.invalidateQueries({ queryKey: ['ess-performance'] }),
      queryClient.invalidateQueries({ queryKey: ['payroll-adjustments'] }),
      queryClient.invalidateQueries({ queryKey: ['employees'] }),
      queryClient.invalidateQueries({ queryKey: ['esign-envelopes'] }),
      queryClient.invalidateQueries({ queryKey: ['lifecycle-checklists'] }),
    ]);
  }

  async function handleCreateCycle(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const created = await apiRequest<any>('/api/v1/performance/cycles', apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          ...cycleForm,
          legalEntityId: cycleForm.legalEntityId || null,
          payoutPeriodYear: Number(cycleForm.payoutPeriodYear),
          payoutPeriodMonth: Number(cycleForm.payoutPeriodMonth),
          defaultBonusBasePct: Number(cycleForm.defaultBonusBasePct),
        }),
      });
      toast.success(`Đã mở kỳ KPI "${created.name}" (${created.enrolledCount ?? 0} nhân sự).`);
      setSelectedCycleId(created.id);
      setCycleSheetOpen(false);
      await refreshAll();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  }

  function openManagerReview(ev: any) {
    const map: Record<string, { score: number; actual: string; note: string }> = {};
    for (const it of ev.items ?? []) {
      map[it.id] = {
        score: it.managerScore ?? it.selfScore ?? 85,
        actual: it.actualValue ?? '',
        note: it.evidenceNote ?? '',
      };
    }
    setMgrScores(map);
    setMgrComment(ev.managerComment ?? '');
    setMgrBonusOverride(ev.approvedBonusVnd > 0 ? String(ev.approvedBonusVnd) : '');
    setReviewEval(ev);
  }

  async function handleSubmitManagerReview(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewEval) return;
    setBusy(true);
    try {
      const items = (reviewEval.items ?? []).map((it: any) => ({
        id: it.id,
        managerScore: Number(mgrScores[it.id]?.score ?? 80),
        actualValue: mgrScores[it.id]?.actual || undefined,
        evidenceNote: mgrScores[it.id]?.note || undefined,
      }));
      await apiRequest(`/api/v1/performance/evaluations/${reviewEval.id}/manager-review`, apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          items,
          managerComment: mgrComment.trim() || undefined,
          approvedBonusVnd: mgrBonusOverride.trim() ? Number(mgrBonusOverride) : undefined,
          finalizeNow: true,
        }),
      });
      toast.success(`Đã chốt điểm KPI cho ${reviewEval.employeeName}.`);
      setReviewEval(null);
      await refreshAll();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncSingleToPayroll(ev: any) {
    setBusy(true);
    try {
      await apiRequest(`/api/v1/performance/evaluations/${ev.id}/sync-payroll`, apiCtx, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      toast.success(
        `Đã đẩy thưởng KPI ${formatVnd(ev.approvedBonusVnd)} của ${ev.employeeName} sang bảng lương T${ev.payoutPeriodMonth}/${ev.payoutPeriodYear}.`,
      );
      await refreshAll();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncAllCycleToPayroll() {
    if (!activeCycle) return;
    setBusy(true);
    try {
      const res = await apiRequest<{ syncedCount: number; totalAmountVnd: number; payoutPeriod: string }>(
        `/api/v1/performance/cycles/${activeCycle.id}/sync-all-payroll`,
        apiCtx,
        { method: 'POST' },
      );
      if (res.syncedCount === 0) {
        toast.info('Không có phiếu KPI đã chốt nào chưa đẩy sang bảng lương.');
      } else {
        toast.success(
          `Đã đẩy ${res.syncedCount} khoản thưởng KPI (${formatVnd(res.totalAmountVnd)}) sang bảng lương kỳ ${res.payoutPeriod}.`,
        );
      }
      await refreshAll();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateProbationReview(employeeId: string) {
    if (!employeeId) {
      toast.error('Vui lòng chọn nhân viên cần đánh giá thử việc.');
      return;
    }
    setBusy(true);
    try {
      await apiRequest('/api/v1/performance/probation-reviews', apiCtx, {
        method: 'POST',
        body: JSON.stringify({ employeeId }),
      });
      toast.success('Đã mở phiếu đánh giá thử việc 60 ngày và gửi thông báo tới nhân viên.');
      setProbSheetOpen(false);
      await refreshAll();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  }

  function openDecideProbation(pr: any) {
    const scoreMap: Record<string, number> = {};
    for (const c of pr.criteriaScores ?? []) {
      scoreMap[c.key] = c.managerScore ?? c.selfScore ?? 4;
    }
    setProbScores(scoreMap);
    setProbFeedback(pr.managerFeedback ?? '');
    setProbRec('PASS_TO_OFFICIAL');
    setProbContractType((pr.proposedContractType as any) || 'FIXED_TERM_12M');
    setProbBaseSalary(pr.proposedBaseSalaryVnd || pr.currentBaseSalaryVnd || 15_000_000);
    setProbInsSalary(pr.proposedInsuranceSalaryVnd || pr.currentInsuranceSalaryVnd || 15_000_000);
    setAutoRenewContract(true);
    setAutoIssueEsignContract(true);
    setAutoSpawnOffboarding(true);
    setDecideProb(pr);
  }

  async function handleDecideProbation(e: React.FormEvent) {
    e.preventDefault();
    if (!decideProb) return;
    setBusy(true);
    try {
      const criteriaScores = (decideProb.criteriaScores ?? []).map((c: any) => ({
        key: c.key,
        managerScore: Number(probScores[c.key] ?? 4),
      }));
      const res = await apiRequest<any>(`/api/v1/performance/probation-reviews/${decideProb.id}/decide`, apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          criteriaScores,
          managerFeedback: probFeedback.trim(),
          recommendation: probRec,
          proposedContractType: probRec === 'PASS_TO_OFFICIAL' ? probContractType : undefined,
          proposedBaseSalaryVnd: probRec === 'PASS_TO_OFFICIAL' ? Number(probBaseSalary) : undefined,
          proposedInsuranceSalaryVnd: probRec === 'PASS_TO_OFFICIAL' ? Number(probInsSalary) : undefined,
          autoRenewContract,
          autoIssueEsignContract,
          autoSpawnOffboarding,
        }),
      });
      if (probRec === 'PASS_TO_OFFICIAL' && res.renewedContractId) {
        toast.success(
          res.issuedEsignEnvelopeId
            ? 'Đã duyệt ĐẠT thử việc, tự động chuyển HĐ chính thức & phát hành hợp đồng ký OTP!'
            : 'Đã duyệt ĐẠT thử việc & tự động chuyển sang Hợp đồng chính thức!',
        );
      } else if (probRec === 'TERMINATE' && res.spawnedChecklistId) {
        toast.success('Đã hoàn tất đánh giá và tự động tạo Checklist Offboarding liên phòng ban.');
      } else {
        toast.success('Đã lưu kết quả đánh giá thử việc.');
      }
      setDecideProb(null);
      await refreshAll();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title="Đánh giá & KPI" description="Đang tải dữ liệu đánh giá hiệu suất..." />
        <TableSkeleton rows={5} />
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-6">
        <PageHeader title="Đánh giá & KPI" description="Không thể tải dữ liệu đánh giá hiệu suất." />
        <div className="apple-card p-6 text-sm" style={{ color: 'var(--status-danger)' }}>
          {error instanceof Error ? error.message : 'Đã xảy ra lỗi khi tải dữ liệu.'}
        </div>
      </div>
    );
  }

  const previewWeightedScore = reviewEval
    ? Math.round(
        (reviewEval.items ?? []).reduce(
          (sum: number, it: any) => sum + ((Number(mgrScores[it.id]?.score ?? 0) * it.weightPct) / 100),
          0,
        ) * 100,
      ) / 100
    : 0;
  const previewGrade =
    previewWeightedScore >= 90
      ? 'S'
      : previewWeightedScore >= 80
        ? 'A'
        : previewWeightedScore >= 65
          ? 'B'
          : previewWeightedScore >= 50
            ? 'C'
            : 'D';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Đánh giá KPI & Thử việc 60 ngày"
        description="Chu trình khép kín: Tự đánh giá trên ESS → Quản lý chấm & xếp loại → Đẩy tự động sang Thưởng bảng lương hoặc Tái ký HĐ chính thức."
        actions={
          data?.canManagePerformance ? (
            tab === 'kpi' ? (
              <button type="button" onClick={() => setCycleSheetOpen(true)} className="btn-primary">
                <Plus className="h-4 w-4" />
                Mở kỳ KPI mới
              </button>
            ) : (
              <button type="button" onClick={() => setProbSheetOpen(true)} className="btn-primary">
                <Plus className="h-4 w-4" />
                Mở phiếu thử việc
              </button>
            )
          ) : null
        }
      />

      <SegmentedTabs
        ariaLabel="Phân khu Đánh giá & KPI"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'kpi', label: 'Đánh giá KPI & Thưởng', count: evaluations.length, icon: Target },
          {
            id: 'probation',
            label: 'Đánh giá thử việc 60 ngày',
            count: probationReviews.length,
            badge: probationCandidates.length > 0 ? `${probationCandidates.length} chờ mở` : undefined,
            badgeTone: 'warning',
            icon: UserCheck,
          },
        ]}
      />

      {/* TAB 1: KPI CYCLES & EVALUATIONS */}
      {tab === 'kpi' && (
        <div className="space-y-5">
          {cycles.length === 0 ? (
            <div className="apple-card flex flex-col items-center justify-center gap-3 py-14 text-center">
              <Award className="h-8 w-8 opacity-40" />
              <div>
                <p className="text-base font-semibold">Chưa có kỳ đánh giá KPI nào</p>
                <p className="mt-1 text-sm" style={{ color: 'var(--ink-secondary)' }}>
                  Nhấn &ldquo;Mở kỳ KPI mới&rdquo; để khởi tạo phiếu đánh giá tự động cho toàn bộ nhân sự và kết nối thẳng vào bảng lương.
                </p>
              </div>
              {data?.canManagePerformance && (
                <button type="button" onClick={() => setCycleSheetOpen(true)} className="btn-primary">
                  <Plus className="h-4 w-4" />
                  Mở kỳ KPI đầu tiên
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Cycle Pills */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2">
                  {cycles.map((c) => {
                    const active = activeCycle?.id === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSelectedCycleId(c.id)}
                        className="pressable rounded-xl px-4 py-2.5 text-left text-sm"
                        style={{
                          background: active ? 'var(--accent-primary)' : 'var(--surface-elevated)',
                          color: active ? '#ffffff' : 'var(--ink-primary)',
                          boxShadow: active ? 'none' : 'var(--shadow-card)',
                        }}
                      >
                        <div className="font-semibold">{c.name}</div>
                        <div className="text-xs opacity-80 tabular-nums">
                          {c.code} · Chi thưởng T{c.payoutPeriodMonth}/{c.payoutPeriodYear} · {c.finalizedCount}/{c.totalEvaluations} chốt
                        </div>
                      </button>
                    );
                  })}
                </div>

                {data?.canSyncPayroll && activeCycle && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSyncAllCycleToPayroll}
                    className="btn-primary"
                  >
                    <Send className="h-4 w-4" />
                    Đẩy toàn bộ thưởng KPI sang lương T{activeCycle.payoutPeriodMonth}/{activeCycle.payoutPeriodYear}
                  </button>
                )}
              </div>

              {/* Selected Cycle Summary */}
              {activeCycle && (
                <div className="grid gap-3 sm:grid-cols-4">
                  <div className="apple-card p-4">
                    <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>Tổng nhân sự tham gia</p>
                    <p className="tabular-nums mt-1 text-2xl font-bold">{activeCycle.totalEvaluations}</p>
                  </div>
                  <div className="apple-card p-4">
                    <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>Đã chốt điểm & xếp loại</p>
                    <p className="tabular-nums mt-1 text-2xl font-bold" style={{ color: 'var(--accent-primary)' }}>
                      {activeCycle.finalizedCount}
                    </p>
                  </div>
                  <div className="apple-card p-4">
                    <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>Đã đẩy sang bảng lương</p>
                    <p className="tabular-nums mt-1 text-2xl font-bold" style={{ color: 'var(--status-success)' }}>
                      {activeCycle.syncedToPayrollCount}
                    </p>
                  </div>
                  <div className="apple-card p-4">
                    <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>Tổng quỹ thưởng KPI</p>
                    <p className="tabular-nums mt-1 text-2xl font-bold">{formatVnd(activeCycle.totalApprovedBonusVnd)}</p>
                  </div>
                </div>
              )}

              {/* Evaluations Table */}
              <div className="apple-card overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b text-xs font-medium" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                        <th className="px-5 py-3.5">Nhân viên</th>
                        <th className="px-4 py-3.5 text-right">Tự chấm</th>
                        <th className="px-4 py-3.5 text-right">Điểm chốt</th>
                        <th className="px-4 py-3.5 text-center">Xếp loại</th>
                        <th className="px-4 py-3.5 text-right">Thưởng KPI</th>
                        <th className="px-4 py-3.5">Trạng thái</th>
                        <th className="px-5 py-3.5 text-right">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody>
                      {evaluations.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-5 py-10 text-center text-sm" style={{ color: 'var(--ink-tertiary)' }}>
                            Chưa có phiếu đánh giá nào trong kỳ này.
                          </td>
                        </tr>
                      ) : (
                        evaluations.map((ev) => {
                          const gStyle = ev.grade ? GRADE_STYLE[ev.grade] : null;
                          return (
                            <tr key={ev.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                              <td className="px-5 py-3.5">
                                <div className="font-semibold">{ev.employeeName}</div>
                                <div className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                                  {ev.employeeCode} · {ev.jobTitle} {ev.departmentName ? `· ${ev.departmentName}` : ''}
                                </div>
                              </td>
                              <td className="px-4 py-3.5 text-right tabular-nums">
                                {ev.selfScore !== null ? `${ev.selfScore}` : '—'}
                              </td>
                              <td className="px-4 py-3.5 text-right tabular-nums font-semibold">
                                {ev.finalScore !== null ? `${ev.finalScore}` : '—'}
                              </td>
                              <td className="px-4 py-3.5 text-center">
                                {ev.grade && gStyle ? (
                                  <span
                                    className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold"
                                    style={{ background: gStyle.bg, color: gStyle.color }}
                                  >
                                    {ev.grade} {ev.bonusMultiplier !== null ? `(x${ev.bonusMultiplier})` : ''}
                                  </span>
                                ) : (
                                  <span className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>—</span>
                                )}
                              </td>
                              <td className="px-4 py-3.5 text-right tabular-nums font-semibold" style={{ color: 'var(--accent-primary)' }}>
                                {ev.approvedBonusVnd > 0 ? formatVnd(ev.approvedBonusVnd) : '—'}
                              </td>
                              <td className="px-4 py-3.5 text-xs">
                                {ev.payrollAdjustmentId ? (
                                  <span className="badge badge-success">Đã đẩy lương</span>
                                ) : (
                                  <span className={`badge ${ev.status === 'FINALIZED' ? 'badge-info' : 'badge-warning'}`}>
                                    {EVAL_STATUS_LABEL[ev.status] ?? ev.status}
                                  </span>
                                )}
                              </td>
                              <td className="px-5 py-3.5 text-right">
                                <div className="inline-flex flex-wrap justify-end gap-2">
                                  {data?.canManagePerformance && !ev.payrollAdjustmentId && (
                                    <button
                                      type="button"
                                      onClick={() => openManagerReview(ev)}
                                      className="btn-secondary min-h-[34px] px-3 py-1 text-xs"
                                    >
                                      {ev.status === 'FINALIZED' ? 'Sửa điểm' : 'Chấm & Chốt'}
                                    </button>
                                  )}
                                  {data?.canSyncPayroll &&
                                    ev.status === 'FINALIZED' &&
                                    !ev.payrollAdjustmentId &&
                                    ev.approvedBonusVnd > 0 && (
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => handleSyncSingleToPayroll(ev)}
                                        className="btn-primary min-h-[34px] px-3 py-1 text-xs"
                                      >
                                        <ArrowRightCircle className="h-3.5 w-3.5" />
                                        Đẩy lương
                                      </button>
                                    )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 2: 60-DAY PROBATION REVIEWS */}
      {tab === 'probation' && (
        <div className="space-y-5">
          {probationCandidates.length > 0 && (
            <div className="apple-card p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4" style={{ color: 'var(--status-warning)' }} />
                  <h2 className="text-sm font-semibold">
                    Nhân sự đang hợp đồng thử việc cần đánh giá 60 ngày ({probationCandidates.length})
                  </h2>
                </div>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                {probationCandidates.map((cand) => (
                  <div
                    key={cand.employeeId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl p-3.5"
                    style={{ background: 'var(--surface-canvas)' }}
                  >
                    <div>
                      <p className="text-sm font-semibold">
                        {cand.employeeName}{' '}
                        <span className="font-normal text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                          ({cand.employeeCode})
                        </span>
                      </p>
                      <p className="text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                        {cand.jobTitle} · Kết thúc thử việc: <strong>{cand.probationEndDate}</strong> (
                        {cand.compliance.isOverdue
                          ? `Quá hạn ${Math.abs(cand.compliance.daysRemaining)} ngày`
                          : `Còn ${cand.compliance.daysRemaining} ngày`}
                        )
                      </p>
                    </div>
                    {data?.canManagePerformance && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleCreateProbationReview(cand.employeeId)}
                        className="btn-primary min-h-[34px] px-3 py-1 text-xs"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        Mở phiếu 60 ngày
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="apple-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-xs font-medium" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                    <th className="px-5 py-3.5">Nhân viên</th>
                    <th className="px-4 py-3.5">Thời hạn 60 ngày (BLLĐ 2019)</th>
                    <th className="px-4 py-3.5 text-right">Điểm đạt</th>
                    <th className="px-4 py-3.5">Kết luận & Tự động hóa</th>
                    <th className="px-5 py-3.5 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {probationReviews.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-12 text-center text-sm" style={{ color: 'var(--ink-tertiary)' }}>
                        Chưa có phiếu đánh giá thử việc nào. Nhấn &ldquo;Mở phiếu thử việc&rdquo; ở góc trên để khởi tạo.
                      </td>
                    </tr>
                  ) : (
                    probationReviews.map((pr) => (
                      <tr key={pr.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                        <td className="px-5 py-3.5">
                          <div className="font-semibold">{pr.employeeName}</div>
                          <div className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                            {pr.employeeCode} · {pr.jobTitle}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-xs tabular-nums">
                          <div>
                            {pr.probationStartDate} → <strong>{pr.probationEndDate}</strong>
                          </div>
                          <div style={{ color: pr.compliance.isOverdue ? 'var(--status-danger)' : 'var(--ink-secondary)' }}>
                            {pr.compliance.totalProbationDays} ngày ·{' '}
                            {pr.compliance.isOverdue
                              ? `Quá hạn ${Math.abs(pr.compliance.daysRemaining)} ngày`
                              : `Còn ${pr.compliance.daysRemaining} ngày`}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-right tabular-nums font-semibold">
                          {pr.overallScorePct !== null ? `${pr.overallScorePct}%` : '—'}
                        </td>
                        <td className="px-4 py-3.5 text-xs space-y-1">
                          {pr.status === 'COMPLETED' ? (
                            <>
                              <span
                                className={`badge ${
                                  pr.recommendation === 'PASS_TO_OFFICIAL'
                                    ? 'badge-success'
                                    : pr.recommendation === 'TERMINATE'
                                      ? 'badge-danger'
                                      : 'badge-warning'
                                }`}
                              >
                                {PROB_REC_LABEL[pr.recommendation] ?? pr.recommendation}
                              </span>
                              <div className="flex flex-wrap gap-1.5 pt-0.5">
                                {pr.renewedContractId && (
                                  <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: 'var(--status-success)' }}>
                                    <CheckCircle2 className="h-3 w-3" />
                                    Đã chuyển {CONTRACT_LABELS[pr.proposedContractType] ?? pr.proposedContractType}
                                  </span>
                                )}
                                {pr.issuedEsignEnvelopeId && (
                                  <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: 'var(--accent-primary)' }}>
                                    <FileSignature className="h-3 w-3" />
                                    Đã phát hành e-Sign OTP
                                  </span>
                                )}
                              </div>
                            </>
                          ) : (
                            <span className="badge badge-warning">
                              {pr.status === 'PENDING_SELF' ? 'Chờ NV tự đánh giá' : 'Chờ Quản lý quyết định'}
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          {data?.canManagePerformance && pr.status !== 'COMPLETED' && (
                            <button
                              type="button"
                              onClick={() => openDecideProbation(pr)}
                              className="btn-primary min-h-[34px] px-3 py-1 text-xs"
                            >
                              Đánh giá & Chốt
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
      )}

      {/* SHEET 1: CREATE KPI CYCLE */}
      <SlideOverSheet open={cycleSheetOpen} onClose={() => setCycleSheetOpen(false)} title="Mở kỳ đánh giá KPI mới">
        <form onSubmit={handleCreateCycle} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-medium">
              Mã kỳ KPI
              <input
                required
                className="field-input mt-1 uppercase"
                value={cycleForm.code}
                onChange={(e) => setCycleForm({ ...cycleForm, code: e.target.value.toUpperCase() })}
                placeholder="VD: Q2-2027"
              />
            </label>
            <label className="block text-xs font-medium">
              Chu kỳ
              <select
                className="field-input mt-1"
                value={cycleForm.cycleType}
                onChange={(e) => setCycleForm({ ...cycleForm, cycleType: e.target.value as any })}
              >
                <option value="MONTHLY">Hàng tháng</option>
                <option value="QUARTERLY">Hàng quý</option>
                <option value="SEMI_ANNUAL">6 tháng</option>
                <option value="ANNUAL">Hàng năm</option>
              </select>
            </label>
          </div>
          <label className="block text-xs font-medium">
            Tên kỳ đánh giá
            <input
              required
              className="field-input mt-1"
              value={cycleForm.name}
              onChange={(e) => setCycleForm({ ...cycleForm, name: e.target.value })}
            />
          </label>
          <label className="block text-xs font-medium">
            Phạm vi áp dụng
            <select
              className="field-input mt-1"
              value={cycleForm.legalEntityId}
              onChange={(e) => setCycleForm({ ...cycleForm, legalEntityId: e.target.value })}
            >
              <option value="">Toàn doanh nghiệp</option>
              {legalEntities.map((le: any) => (
                <option key={le.id} value={le.id}>
                  {le.name}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-medium">
              Từ ngày
              <input
                type="date"
                required
                className="field-input mt-1"
                value={cycleForm.startDate}
                onChange={(e) => setCycleForm({ ...cycleForm, startDate: e.target.value })}
              />
            </label>
            <label className="block text-xs font-medium">
              Đến ngày
              <input
                type="date"
                required
                className="field-input mt-1"
                value={cycleForm.endDate}
                onChange={(e) => setCycleForm({ ...cycleForm, endDate: e.target.value })}
              />
            </label>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <label className="block text-xs font-medium">
              Chi vào tháng lương
              <input
                type="number"
                min={1}
                max={12}
                required
                className="field-input mt-1 tabular-nums"
                value={cycleForm.payoutPeriodMonth}
                onChange={(e) => setCycleForm({ ...cycleForm, payoutPeriodMonth: Number(e.target.value) })}
              />
            </label>
            <label className="block text-xs font-medium">
              Năm lương
              <input
                type="number"
                min={2020}
                max={2100}
                required
                className="field-input mt-1 tabular-nums"
                value={cycleForm.payoutPeriodYear}
                onChange={(e) => setCycleForm({ ...cycleForm, payoutPeriodYear: Number(e.target.value) })}
              />
            </label>
            <label className="block text-xs font-medium">
              Quỹ thưởng cơ sở (% Lương CB)
              <input
                type="number"
                min={0}
                max={500}
                required
                className="field-input mt-1 tabular-nums"
                value={cycleForm.defaultBonusBasePct}
                onChange={(e) => setCycleForm({ ...cycleForm, defaultBonusBasePct: Number(e.target.value) })}
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={cycleForm.autoEnrollActiveEmployees}
              onChange={(e) => setCycleForm({ ...cycleForm, autoEnrollActiveEmployees: e.target.checked })}
            />
            Tự động tạo phiếu KPI (4 mục tiêu chuẩn, tổng tỷ trọng 100%) cho toàn bộ nhân sự đang làm việc
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCycleSheetOpen(false)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" disabled={busy} className="btn-primary">
              Mở kỳ KPI
            </button>
          </div>
        </form>
      </SlideOverSheet>

      {/* SHEET 2: MANAGER KPI REVIEW */}
      <SlideOverSheet
        open={Boolean(reviewEval)}
        onClose={() => setReviewEval(null)}
        title={reviewEval ? `Chấm điểm KPI — ${reviewEval.employeeName}` : 'Chấm điểm KPI'}
      >
        {reviewEval && (
          <form onSubmit={handleSubmitManagerReview} className="space-y-4">
            <div className="rounded-xl p-3.5 text-xs flex flex-wrap items-center justify-between gap-2" style={{ background: 'var(--surface-canvas)' }}>
              <div>
                <p className="font-semibold">
                  {reviewEval.employeeName} ({reviewEval.employeeCode})
                </p>
                <p style={{ color: 'var(--ink-secondary)' }}>
                  Lương cơ bản hiện tại: <strong className="tabular-nums">{formatVnd(reviewEval.baseSalaryVnd)}</strong>
                </p>
              </div>
              <div className="text-right tabular-nums">
                <span className="text-xs" style={{ color: 'var(--ink-secondary)' }}>Điểm dự kiến: </span>
                <strong className="text-base" style={{ color: 'var(--accent-primary)' }}>
                  {previewWeightedScore}/100 ({previewGrade})
                </strong>
              </div>
            </div>

            {reviewEval.selfComment && (
              <div className="rounded-xl p-3 text-xs" style={{ background: 'var(--surface-canvas)' }}>
                <p className="font-semibold">Nhân viên tự nhận xét:</p>
                <p className="mt-1" style={{ color: 'var(--ink-secondary)' }}>{reviewEval.selfComment}</p>
              </div>
            )}

            <div className="space-y-3">
              {(reviewEval.items ?? []).map((it: any) => (
                <div key={it.id} className="rounded-xl p-3.5 space-y-2" style={{ background: 'var(--surface-canvas)' }}>
                  <div className="flex items-start justify-between gap-2 text-xs">
                    <span className="font-semibold">{it.title}</span>
                    <span className="badge badge-neutral shrink-0">{it.weightPct}%</span>
                  </div>
                  <p className="text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
                    Mục tiêu: {it.targetValue} · NV tự chấm: <strong>{it.selfScore ?? 'Chưa chấm'}</strong>
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-[11px] font-medium">
                      Điểm quản lý (0–100)
                      <input
                        type="number"
                        min={0}
                        max={100}
                        required
                        className="field-input mt-0.5 py-1.5 tabular-nums"
                        value={mgrScores[it.id]?.score ?? 80}
                        onChange={(e) =>
                          setMgrScores({
                            ...mgrScores,
                            [it.id]: { ...(mgrScores[it.id] ?? { actual: '', note: '' }), score: Number(e.target.value) },
                          })
                        }
                      />
                    </label>
                    <label className="block text-[11px] font-medium">
                      Kết quả thực tế
                      <input
                        className="field-input mt-0.5 py-1.5"
                        value={mgrScores[it.id]?.actual ?? ''}
                        onChange={(e) =>
                          setMgrScores({
                            ...mgrScores,
                            [it.id]: { ...(mgrScores[it.id] ?? { score: 80, note: '' }), actual: e.target.value },
                          })
                        }
                        placeholder="VD: 105%"
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>

            <label className="block text-xs font-medium">
              Số tiền thưởng KPI phê duyệt (để trống để tự tính theo hệ số xếp loại S/A/B/C/D)
              <input
                type="number"
                min={0}
                className="field-input mt-1 tabular-nums"
                value={mgrBonusOverride}
                onChange={(e) => setMgrBonusOverride(e.target.value)}
                placeholder="Tự động tính theo hệ số xếp loại..."
              />
            </label>

            <label className="block text-xs font-medium">
              Nhận xét của Quản lý / HR
              <textarea
                rows={3}
                className="field-input mt-1"
                value={mgrComment}
                onChange={(e) => setMgrComment(e.target.value)}
                placeholder="Ghi nhận điểm mạnh và mục tiêu kỳ tiếp theo..."
              />
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setReviewEval(null)} className="btn-secondary">
                Hủy
              </button>
              <button type="submit" disabled={busy} className="btn-primary">
                Chốt điểm & Xếp loại KPI
              </button>
            </div>
          </form>
        )}
      </SlideOverSheet>

      {/* SHEET 3: CREATE PROBATION REVIEW */}
      <SlideOverSheet open={probSheetOpen} onClose={() => setProbSheetOpen(false)} title="Mở phiếu đánh giá thử việc 60 ngày">
        <div className="space-y-4">
          <label className="block text-xs font-medium">
            Chọn nhân viên
            <select
              className="field-input mt-1"
              value={probEmpId}
              onChange={(e) => setProbEmpId(e.target.value)}
            >
              <option value="">-- Chọn nhân viên --</option>
              {(empList?.employees ?? []).map((emp: any) => (
                <option key={emp.id} value={emp.id}>
                  {emp.employeeCode} — {emp.fullName || `${emp.lastName ?? ''} ${emp.firstName ?? ''}`.trim()} ({emp.jobTitle})
                </option>
              ))}
            </select>
          </label>
          <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Hệ thống tự động lấy ngày bắt đầu/kết thúc từ Hợp đồng thử việc (60 ngày theo Điều 25 BLLĐ 2019), tạo bộ 5 tiêu chí đánh giá chuẩn và gửi thông báo tự đánh giá tới ESS của nhân viên.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setProbSheetOpen(false)} className="btn-secondary">
              Hủy
            </button>
            <button
              type="button"
              disabled={busy || !probEmpId}
              onClick={() => handleCreateProbationReview(probEmpId)}
              className="btn-primary"
            >
              Khởi tạo phiếu
            </button>
          </div>
        </div>
      </SlideOverSheet>

      {/* SHEET 4: DECIDE PROBATION REVIEW */}
      <SlideOverSheet
        open={Boolean(decideProb)}
        onClose={() => setDecideProb(null)}
        title={decideProb ? `Quyết định thử việc — ${decideProb.employeeName}` : 'Quyết định thử việc'}
      >
        {decideProb && (
          <form onSubmit={handleDecideProbation} className="space-y-4">
            {decideProb.selfReflection && (
              <div className="rounded-xl p-3 text-xs" style={{ background: 'var(--surface-canvas)' }}>
                <p className="font-semibold">Tự đánh giá của nhân viên:</p>
                <p className="mt-1" style={{ color: 'var(--ink-secondary)' }}>{decideProb.selfReflection}</p>
              </div>
            )}

            <div className="space-y-2.5">
              {(decideProb.criteriaScores ?? []).map((c: any) => (
                <div
                  key={c.key}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl p-3 text-xs"
                  style={{ background: 'var(--surface-canvas)' }}
                >
                  <div>
                    <p className="font-medium">{c.label}</p>
                    <p className="text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
                      Tỷ trọng {c.weightPct}% · NV tự chấm: {c.selfScore ? `${c.selfScore}/5` : '—'}
                    </p>
                  </div>
                  <select
                    className="field-input w-24 py-1 text-xs"
                    value={probScores[c.key] ?? 4}
                    onChange={(e) => setProbScores({ ...probScores, [c.key]: Number(e.target.value) })}
                  >
                    <option value={5}>5 / 5</option>
                    <option value={4}>4 / 5</option>
                    <option value={3}>3 / 5</option>
                    <option value={2}>2 / 5</option>
                    <option value={1}>1 / 5</option>
                  </select>
                </div>
              ))}
            </div>

            <label className="block text-xs font-medium">
              Kết luận của Quản lý / HR
              <select
                className="field-input mt-1"
                value={probRec}
                onChange={(e) => setProbRec(e.target.value as any)}
              >
                <option value="PASS_TO_OFFICIAL">Đạt thử việc → Chuyển sang Hợp đồng chính thức</option>
                <option value="EXTEND_PROBATION">Gia hạn đánh giá (chưa ký HĐ chính thức)</option>
                <option value="TERMINATE">Không đạt thử việc → Chấm dứt & Offboarding</option>
              </select>
            </label>

            {probRec === 'PASS_TO_OFFICIAL' && (
              <div className="rounded-xl p-3.5 space-y-3" style={{ background: 'var(--surface-canvas)' }}>
                <p className="text-xs font-semibold">Thiết lập Hợp đồng chính thức tự động</p>
                <label className="block text-xs font-medium">
                  Loại hợp đồng
                  <select
                    className="field-input mt-1"
                    value={probContractType}
                    onChange={(e) => setProbContractType(e.target.value as any)}
                  >
                    <option value="FIXED_TERM_12M">Hợp đồng xác định thời hạn 12 tháng</option>
                    <option value="FIXED_TERM_36M">Hợp đồng xác định thời hạn 36 tháng</option>
                    <option value="INDEFINITE">Hợp đồng không xác định thời hạn</option>
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-xs font-medium">
                    Lương chính thức (VNĐ)
                    <input
                      type="number"
                      min={1_000_000}
                      required
                      className="field-input mt-1 tabular-nums"
                      value={probBaseSalary}
                      onChange={(e) => setProbBaseSalary(Number(e.target.value))}
                    />
                  </label>
                  <label className="block text-xs font-medium">
                    Lương đóng BHXH (VNĐ)
                    <input
                      type="number"
                      min={1_000_000}
                      required
                      className="field-input mt-1 tabular-nums"
                      value={probInsSalary}
                      onChange={(e) => setProbInsSalary(Number(e.target.value))}
                    />
                  </label>
                </div>
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={autoRenewContract}
                    onChange={(e) => setAutoRenewContract(e.target.checked)}
                  />
                  Tự động tạo Hợp đồng lao động chính thức & cập nhật lương mới
                </label>
                {autoRenewContract && (
                  <label className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={autoIssueEsignContract}
                      onChange={(e) => setAutoIssueEsignContract(e.target.checked)}
                    />
                    Tự động phát hành Hợp đồng ký điện tử OTP (niêm phong SHA-256 Vault)
                  </label>
                )}
              </div>
            )}

            {probRec === 'TERMINATE' && (
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={autoSpawnOffboarding}
                  onChange={(e) => setAutoSpawnOffboarding(e.target.checked)}
                />
                Tự động khởi tạo Checklist Offboarding liên phòng ban (HR, IT, Hành chính)
              </label>
            )}

            <label className="block text-xs font-medium">
              Nhận xét chi tiết của Quản lý
              <textarea
                required
                rows={3}
                className="field-input mt-1"
                value={probFeedback}
                onChange={(e) => setProbFeedback(e.target.value)}
                placeholder="Đánh giá năng lực thực tế trong 60 ngày thử việc và lý do đề xuất..."
              />
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setDecideProb(null)} className="btn-secondary">
                Hủy
              </button>
              <button type="submit" disabled={busy} className="btn-primary">
                Xác nhận quyết định
              </button>
            </div>
          </form>
        )}
      </SlideOverSheet>
    </div>
  );
}
