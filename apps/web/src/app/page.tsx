'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { CheckCircle2, ChevronRight, Circle, Rocket } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { CONTRACT_LABELS, PAYROLL_STATUS_LABELS, ROLE_LABELS, formatShortVnd } from '@/lib/format';
import { useWorkspace } from '@/components/WorkspaceProvider';
import { CardGridSkeleton, TableSkeleton } from '@/components/Skeletons';

interface OverviewResponse {
  kpis: {
    totalActiveEmployees: number;
    legalEntityCount: number;
    presentTodayCount: number;
    attendanceAnomaliesCount: number;
    pendingApprovalsCount: number;
    expiringContractsCount: number;
  };
  onboarding: {
    hasLegalEntities: boolean;
    hasEmployees: boolean;
    hasDocuments: boolean;
    hasAttendance: boolean;
    hasPayrollRuns: boolean;
  };
  expiringContracts: Array<{
    contractId: string;
    employeeId: string;
    employeeCode: string;
    employeeName: string;
    legalEntityName: string;
    contractType: string;
    endDate: string;
    daysRemaining: number;
    urgency: string;
    recommendedNextType: string;
  }>;
  latestPayrollRun: {
    periodMonth: number;
    periodYear: number;
    status: string;
    totalNetVnd: number;
  } | null;
}

export default function DashboardPage() {
  const t = useTranslations('dashboard');
  const { apiCtx, bootstrap } = useWorkspace();

  const { data: overview, isLoading } = useQuery({
    queryKey: ['overview', apiCtx.actorEmail, apiCtx.legalEntityId],
    queryFn: () => apiRequest<OverviewResponse>('/api/v1/core-hr/overview', apiCtx),
  });

  if (isLoading || !overview) {
    return (
      <div className="space-y-6">
        <CardGridSkeleton count={4} />
        <TableSkeleton rows={4} />
      </div>
    );
  }

  const onboardingSteps = [
    { done: overview.onboarding.hasLegalEntities, label: t('stepEntity'), href: '/settings' },
    { done: overview.onboarding.hasEmployees, label: t('stepEmployee'), href: '/employees' },
    { done: overview.onboarding.hasDocuments, label: t('stepVault'), href: '/employees' },
    { done: overview.onboarding.hasPayrollRuns, label: t('stepPayroll'), href: '/payroll' },
  ];
  const needsOnboarding = onboardingSteps.some((s) => !s.done);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-[-0.025em]">{t('title')}</h1>
        <p className="mt-1 text-sm" style={{ color: 'var(--ink-secondary)' }}>
          {bootstrap?.enterprise.name} · {t('currentRole')}:{' '}
          <strong>{ROLE_LABELS[bootstrap?.actor.role ?? ''] ?? bootstrap?.actor.role}</strong>
        </p>
      </div>

      {/* Onboarding Checklist Empty State for newly provisioned Enterprises */}
      {needsOnboarding && (
        <div className="apple-card p-5" style={{ borderLeft: '4px solid var(--accent-primary)' }}>
          <div className="flex items-start gap-3">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}
            >
              <Rocket className="h-5 w-5" />
            </div>
            <div className="flex-1">
              <h2 className="text-base font-semibold">{t('onboardingTitle')}</h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-secondary)' }}>
                {t('onboardingSub')}
              </p>
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {onboardingSteps.map((step) => (
                  <Link
                    key={step.label}
                    href={step.href}
                    className="pressable flex items-center justify-between rounded-xl px-3.5 py-2.5 text-xs font-medium"
                    style={{ background: 'var(--surface-canvas)' }}
                  >
                    <span className="flex items-center gap-2">
                      {step.done ? (
                        <CheckCircle2 className="h-4 w-4" style={{ color: 'var(--status-success)' }} />
                      ) : (
                        <Circle className="h-4 w-4" style={{ color: 'var(--ink-tertiary)' }} />
                      )}
                      <span className={step.done ? 'line-through opacity-65' : ''}>{step.label}</span>
                    </span>
                    <ChevronRight className="h-3.5 w-3.5 opacity-60" />
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 4 KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label={t('kpiActive')}
          value={String(overview.kpis.totalActiveEmployees)}
          sub={t('kpiEntities', { count: overview.kpis.legalEntityCount })}
        />
        <KpiCard
          label={t('kpiPresent')}
          value={String(overview.kpis.presentTodayCount)}
          sub={t('kpiAnomalies', { count: overview.kpis.attendanceAnomaliesCount })}
        />
        <KpiCard
          label={t('kpiApprovals')}
          value={String(overview.kpis.pendingApprovalsCount)}
          sub={t('kpiApprovalsSub')}
        />
        <KpiCard
          label={t('kpiPayroll')}
          value={overview.latestPayrollRun ? formatShortVnd(overview.latestPayrollRun.totalNetVnd) : t('kpiPayrollLocked')}
          sub={
            overview.latestPayrollRun
              ? `T${overview.latestPayrollRun.periodMonth}/${overview.latestPayrollRun.periodYear} · ${PAYROLL_STATUS_LABELS[overview.latestPayrollRun.status]}`
              : t('kpiPayrollLockedSub')
          }
        />
      </div>

      {/* Contract Expiry Brief */}
      <div className="apple-card p-5">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--status-warning)' }}>
              {t('expiryBadge')}
            </p>
            <h2 className="mt-0.5 text-base font-semibold">
              {t('expiryTitle', { count: overview.expiringContracts.length })}
            </h2>
          </div>
          <Link
            href="/employees"
            className="pressable inline-flex items-center gap-1 text-xs font-medium"
            style={{ color: 'var(--accent-primary)' }}
          >
            {t('openDirectory')} <ChevronRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="mt-4 divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
          {overview.expiringContracts.length === 0 ? (
            <p className="py-5 text-center text-sm" style={{ color: 'var(--ink-tertiary)' }}>
              Không có hợp đồng nào sắp hết hạn trong 30 ngày tới.
            </p>
          ) : (
            overview.expiringContracts.map((c) => (
              <div key={c.contractId} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <div>
                  <Link href={`/employees/${c.employeeId}`} className="font-medium hover:underline">
                    {c.employeeName}
                  </Link>
                  <span className="ml-2 text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                    {c.employeeCode} · {c.legalEntityName}
                  </span>
                  <div className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                    Hiện tại: {CONTRACT_LABELS[c.contractType] ?? c.contractType} → Đề xuất:{' '}
                    <strong>{CONTRACT_LABELS[c.recommendedNextType] ?? c.recommendedNextType}</strong>
                  </div>
                </div>
                <span
                  className="tabular-nums rounded-full px-2.5 py-0.5 text-xs font-semibold"
                  style={{
                    background: c.daysRemaining <= 7 ? 'var(--status-danger-bg)' : 'var(--status-warning-bg)',
                    color: c.daysRemaining <= 7 ? 'var(--status-danger)' : 'var(--status-warning)',
                  }}
                >
                  Còn {c.daysRemaining} ngày ({c.endDate})
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function KpiCard({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="apple-card p-5">
      <p className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
        {label}
      </p>
      <p className="tabular-nums mt-2 text-2xl font-semibold tracking-[-0.025em]">{value}</p>
      <p className="mt-1 text-xs" style={{ color: 'var(--ink-tertiary)' }}>
        {sub}
      </p>
    </div>
  );
}
