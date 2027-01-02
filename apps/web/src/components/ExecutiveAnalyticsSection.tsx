'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  BarChart3,
  Building2,
  ClipboardCheck,
  FileSignature,
  TrendingUp,
  Users,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { formatShortVnd, formatVnd } from '@/lib/format';
import { useWorkspace } from './WorkspaceProvider';

interface ExecutiveAnalyticsData {
  kpis: {
    activeHeadcount: number;
    terminatedHeadcount: number;
    turnoverRatePct: number;
    latestPeriod: string | null;
    latestGrossVnd: number;
    latestNetVnd: number;
    latestEmployerCostVnd: number;
    openChecklistsCount: number;
    pendingEsignCount: number;
    complianceRisksCount: number;
  };
  monthlyCostSeries: Array<{
    period: string;
    totalGrossVnd: number;
    totalNetVnd: number;
    totalEmployerCostVnd: number;
  }>;
  departmentBreakdown: Array<{
    departmentName: string;
    headcount: number;
    baseSalaryPoolVnd: number;
  }>;
  topAlerts: Array<{
    employeeId: string;
    employeeCode: string;
    employeeName: string;
    legalEntityName: string;
    alertType: string;
    severity: 'HIGH' | 'MEDIUM';
    detail: string;
  }>;
}

export function ExecutiveAnalyticsSection() {
  const { apiCtx, bootstrap } = useWorkspace();
  const isEmployeeOnly = bootstrap?.actor.role === 'EMPLOYEE';

  const { data } = useQuery({
    queryKey: ['executive-analytics', apiCtx.actorEmail, apiCtx.legalEntityId],
    enabled: !isEmployeeOnly,
    queryFn: () => apiRequest<ExecutiveAnalyticsData>('/api/v1/core-hr/analytics/executive', apiCtx),
  });

  if (isEmployeeOnly || !data) return null;

  const { kpis, monthlyCostSeries, departmentBreakdown, topAlerts } = data;
  const maxCost = Math.max(
    1,
    ...monthlyCostSeries.map((m) => m.totalGrossVnd + m.totalEmployerCostVnd),
  );
  const maxDeptSalary = Math.max(1, ...departmentBreakdown.map((d) => d.baseSalaryPoolVnd));

  return (
    <section className="space-y-4" aria-label="Phân tích điều hành CEO / CFO">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
          <h2 className="text-base font-semibold">Phân tích Điều hành &amp; Chi phí Nhân sự</h2>
        </div>
        {kpis.latestPeriod && (
          <span className="badge badge-info tabular-nums">Kỳ gần nhất: {kpis.latestPeriod}</span>
        )}
      </div>

      {/* Executive KPI Bento Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="apple-card p-4">
          <div className="flex items-center justify-between text-xs" style={{ color: 'var(--ink-secondary)' }}>
            <span>Tổng quỹ lương Gross</span>
            <TrendingUp className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
          </div>
          <p className="tabular-nums mt-2 text-xl font-bold">{formatShortVnd(kpis.latestGrossVnd)}</p>
          <p className="mt-1 text-[11px] tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
            Thực nhận Net: {formatShortVnd(kpis.latestNetVnd)}
          </p>
        </div>

        <div className="apple-card p-4">
          <div className="flex items-center justify-between text-xs" style={{ color: 'var(--ink-secondary)' }}>
            <span>Chi phí BHXH / Công ty</span>
            <Building2 className="h-4 w-4" style={{ color: 'var(--status-success)' }} />
          </div>
          <p className="tabular-nums mt-2 text-xl font-bold">
            {formatShortVnd(kpis.latestEmployerCostVnd)}
          </p>
          <p className="mt-1 text-[11px] tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
            Tổng chi phí: {formatShortVnd(kpis.latestGrossVnd + kpis.latestEmployerCostVnd)}
          </p>
        </div>

        <div className="apple-card p-4">
          <div className="flex items-center justify-between text-xs" style={{ color: 'var(--ink-secondary)' }}>
            <span>Tỷ lệ nghỉ việc (Turnover)</span>
            <Users className="h-4 w-4" style={{ color: 'var(--status-warning)' }} />
          </div>
          <p className="tabular-nums mt-2 text-xl font-bold">{kpis.turnoverRatePct}%</p>
          <p className="mt-1 text-[11px] tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
            Đang làm: {kpis.activeHeadcount} · Đã nghỉ: {kpis.terminatedHeadcount}
          </p>
        </div>

        <div className="apple-card p-4">
          <div className="flex items-center justify-between text-xs" style={{ color: 'var(--ink-secondary)' }}>
            <span>Ký số OTP &amp; Rủi ro tuân thủ</span>
            <FileSignature className="h-4 w-4" style={{ color: 'var(--status-danger)' }} />
          </div>
          <p className="tabular-nums mt-2 text-xl font-bold">{kpis.complianceRisksCount} cảnh báo</p>
          <p className="mt-1 text-[11px] tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
            {kpis.pendingEsignCount} HĐ chờ ký OTP · {kpis.openChecklistsCount} checklist đang mở
          </p>
        </div>
      </div>

      {/* 6-Month Payroll Cost Chart + Department Cost Breakdown */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="apple-card p-5 lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Xu hướng Quỹ lương &amp; Chi phí công ty (6 kỳ gần nhất)</h3>
            <div className="flex items-center gap-3 text-[11px]" style={{ color: 'var(--ink-secondary)' }}>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ background: 'var(--accent-primary)' }} />
                Gross
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ background: 'var(--status-success)' }} />
                BHXH Công ty
              </span>
            </div>
          </div>

          {monthlyCostSeries.length === 0 ? (
            <p className="py-8 text-center text-xs" style={{ color: 'var(--ink-tertiary)' }}>
              Chưa có kỳ lương nào được tính để vẽ biểu đồ xu hướng chi phí.
            </p>
          ) : (
            <div className="grid grid-cols-6 items-end gap-3 pt-4" style={{ minHeight: 180 }}>
              {monthlyCostSeries.map((m) => {
                const grossH = Math.max(8, Math.round((m.totalGrossVnd / maxCost) * 130));
                const empH = Math.max(4, Math.round((m.totalEmployerCostVnd / maxCost) * 130));
                return (
                  <div key={m.period} className="flex flex-col items-center gap-1.5">
                    <span className="text-[10px] font-medium tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                      {formatShortVnd(m.totalGrossVnd + m.totalEmployerCostVnd)}
                    </span>
                    <div className="flex w-full max-w-[44px] flex-col justify-end overflow-hidden rounded-t-lg">
                      <div
                        title={`BHXH Công ty: ${formatVnd(m.totalEmployerCostVnd)}`}
                        style={{ height: empH, background: 'var(--status-success)' }}
                      />
                      <div
                        title={`Gross: ${formatVnd(m.totalGrossVnd)}`}
                        style={{ height: grossH, background: 'var(--accent-primary)' }}
                      />
                    </div>
                    <span className="text-[11px] font-medium tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                      {m.period.slice(5)}/{m.period.slice(2, 4)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="apple-card p-5 lg:col-span-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Cơ cấu Nhân sự &amp; Quỹ lương cơ bản</h3>
            <ClipboardCheck className="h-4 w-4" style={{ color: 'var(--ink-tertiary)' }} />
          </div>
          {departmentBreakdown.length === 0 ? (
            <p className="py-6 text-center text-xs" style={{ color: 'var(--ink-tertiary)' }}>
              Chưa có dữ liệu phòng ban.
            </p>
          ) : (
            <div className="space-y-3">
              {departmentBreakdown.slice(0, 6).map((dept) => {
                const pct = Math.max(6, Math.round((dept.baseSalaryPoolVnd / maxDeptSalary) * 100));
                return (
                  <div key={dept.departmentName} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="truncate font-medium">
                        {dept.departmentName}{' '}
                        <span style={{ color: 'var(--ink-tertiary)' }}>({dept.headcount} NV)</span>
                      </span>
                      <span className="tabular-nums font-semibold">
                        {formatShortVnd(dept.baseSalaryPoolVnd)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full" style={{ background: 'var(--surface-subtle)' }}>
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${pct}%`, background: 'var(--accent-primary)' }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Top Compliance & Expiry Risks */}
      {topAlerts.length > 0 && (
        <div className="apple-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" style={{ color: 'var(--status-warning)' }} />
              <h3 className="text-sm font-semibold">Cảnh báo hạn Hợp đồng &amp; Rủi ro tuân thủ</h3>
            </div>
            <Link href="/employees" className="text-xs font-medium hover:underline" style={{ color: 'var(--accent-primary)' }}>
              Xử lý ngay →
            </Link>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {topAlerts.map((a, idx) => (
              <div
                key={`${a.employeeId}-${a.alertType}-${idx}`}
                className="flex items-start justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs"
                style={{ background: 'var(--surface-canvas)' }}
              >
                <div>
                  <span className="font-semibold">{a.employeeName}</span>{' '}
                  <span style={{ color: 'var(--ink-tertiary)' }}>({a.employeeCode})</span>
                  <p className="mt-0.5" style={{ color: 'var(--ink-secondary)' }}>
                    {a.detail}
                  </p>
                </div>
                <span className={`badge ${a.severity === 'HIGH' ? 'badge-danger' : 'badge-warning'}`}>
                  {a.severity === 'HIGH' ? 'Khẩn' : 'Lưu ý'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
