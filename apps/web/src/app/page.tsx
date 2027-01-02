'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import {
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Circle,
  Clock,
  FileSignature,
  Rocket,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import {
  CONTRACT_LABELS,
  PAYROLL_STATUS_LABELS,
  ROLE_LABELS,
  formatShortVnd,
  getGreetingByTime,
} from '@/lib/format';
import { useWorkspace } from '@/components/WorkspaceProvider';
import { CardGridSkeleton, TableSkeleton } from '@/components/Skeletons';
import { ExecutiveAnalyticsSection } from '@/components/ExecutiveAnalyticsSection';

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

  const { data: overview, isLoading, error } = useQuery({
    queryKey: ['overview', apiCtx.actorEmail, apiCtx.legalEntityId],
    queryFn: () => apiRequest<OverviewResponse>('/api/v1/core-hr/overview', apiCtx),
  });

  if (error) {
    return (
      <div className="apple-card p-6 text-sm" style={{ color: 'var(--status-danger)' }}>
        {error instanceof Error ? error.message : 'Không thể tải dữ liệu tổng quan.'}
      </div>
    );
  }

  if (isLoading || !overview) {
    return (
      <div className="space-y-6">
        <CardGridSkeleton count={4} />
        <TableSkeleton rows={4} />
      </div>
    );
  }

  const isEmployeeOnly = bootstrap?.actor.role === 'EMPLOYEE';
  const onboardingSteps = [
    { done: overview.onboarding.hasLegalEntities, label: t('stepEntity'), href: '/settings' },
    { done: overview.onboarding.hasEmployees, label: t('stepEmployee'), href: '/employees' },
    { done: overview.onboarding.hasDocuments, label: t('stepVault'), href: '/employees' },
    { done: overview.onboarding.hasPayrollRuns, label: t('stepPayroll'), href: '/payroll' },
  ];
  const completedSteps = onboardingSteps.filter((s) => s.done).length;
  const needsOnboarding = !isEmployeeOnly && completedSteps < onboardingSteps.length;

  const firstName = bootstrap?.actor.displayName?.split(' ').slice(-1)[0] ?? '';
  const todayLabel = new Intl.DateTimeFormat('vi-VN', {
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date());

  return (
    <div className="space-y-6">
      {/* Bento Top Composition: Asymmetric Span-8 Workspace Focus + Span-4 Payroll Snapshot */}
      <div className="grid gap-4 lg:grid-cols-12">
        <section
          className={`apple-card flex flex-col justify-between gap-6 p-6 ${
            isEmployeeOnly ? 'lg:col-span-12' : 'lg:col-span-8'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <p className="text-xs font-medium capitalize" style={{ color: 'var(--ink-tertiary)' }}>
                {todayLabel}
              </p>
              <h1 className="text-2xl font-bold tracking-[-0.025em] sm:text-[1.75rem]">
                {getGreetingByTime()}
                {firstName ? `, ${firstName}` : ''}
              </h1>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <span
                  className="rounded-full px-2.5 py-0.5 text-xs font-medium"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}
                >
                  {ROLE_LABELS[bootstrap?.actor.role ?? ''] ?? bootstrap?.actor.role}
                </span>
                <span className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                  {bootstrap?.enterprise.name}
                </span>
              </div>
            </div>

            <Link href="/ess" className="btn-primary">
              <Clock className="h-4 w-4" />
              Chấm công hôm nay
            </Link>
          </div>

          {/* Fast Everyday Actions Strip */}
          <div className="grid gap-2.5 sm:grid-cols-3">
            <CompactAction href="/ess" icon={Clock} label="Không gian cá nhân" />
            {!isEmployeeOnly && (
              <>
                <CompactAction
                  href="/attendance"
                  icon={CalendarClock}
                  label="Duyệt đơn & công"
                  badge={overview.kpis.pendingApprovalsCount > 0 ? overview.kpis.pendingApprovalsCount : undefined}
                />
                <CompactAction href="/employees" icon={UserPlus} label="Hồ sơ nhân sự" />
              </>
            )}
          </div>
        </section>

        {!isEmployeeOnly && (
          <Link
            href="/payroll"
            className="apple-card-interactive flex flex-col justify-between gap-4 p-6 lg:col-span-4"
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className="flex h-10 w-10 items-center justify-center rounded-xl"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}
              >
                <Wallet className="h-5 w-5" />
              </span>
              <ArrowUpRight className="h-4 w-4" style={{ color: 'var(--ink-tertiary)' }} />
            </div>

            <div>
              <p className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
                {t('kpiPayroll')}
              </p>
              <p className="tabular-nums mt-1.5 text-3xl font-bold tracking-[-0.03em]" style={{ color: 'var(--accent-primary)' }}>
                {overview.latestPayrollRun ? formatShortVnd(overview.latestPayrollRun.totalNetVnd) : t('kpiPayrollLocked')}
              </p>
            </div>

            <div className="flex items-center justify-between gap-2 border-t pt-3 text-xs" style={{ borderColor: 'var(--border-hairline)' }}>
              {overview.latestPayrollRun ? (
                <>
                  <span className="tabular-nums font-medium" style={{ color: 'var(--ink-secondary)' }}>
                    Tháng {overview.latestPayrollRun.periodMonth}/{overview.latestPayrollRun.periodYear}
                  </span>
                  <span
                    className="rounded-full px-2.5 py-0.5 font-medium"
                    style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}
                  >
                    {PAYROLL_STATUS_LABELS[overview.latestPayrollRun.status] ?? overview.latestPayrollRun.status}
                  </span>
                </>
              ) : (
                <span style={{ color: 'var(--ink-tertiary)' }}>{t('kpiPayrollLockedSub')}</span>
              )}
            </div>
          </Link>
        )}
      </div>

      {/* Onboarding Checklist for newly provisioned companies */}
      {needsOnboarding && (
        <section className="apple-card p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl"
                style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}
              >
                <Rocket className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold">{t('onboardingTitle')}</h2>
                <p className="mt-0.5 text-sm" style={{ color: 'var(--ink-secondary)' }}>
                  {t('onboardingSub')}
                </p>
              </div>
            </div>
            <span
              className="tabular-nums rounded-full px-3 py-1 text-xs font-semibold"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}
            >
              {completedSteps} / {onboardingSteps.length} hoàn tất
            </span>
          </div>

          <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
            {onboardingSteps.map((step) => (
              <Link
                key={step.label}
                href={step.href}
                className="pressable flex min-h-[46px] items-center justify-between rounded-xl px-4 py-2.5 text-sm font-medium"
                style={{ background: 'var(--surface-canvas)' }}
              >
                <span className="flex items-center gap-2.5">
                  {step.done ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: 'var(--status-success)' }} />
                  ) : (
                    <Circle className="h-4 w-4 shrink-0" style={{ color: 'var(--ink-tertiary)' }} />
                  )}
                  <span className={step.done ? 'line-through opacity-60' : ''}>{step.label}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 opacity-50" />
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Bento Middle Row: 3 Actionable Core Metrics */}
      {!isEmployeeOnly && (
        <div className="grid gap-4 sm:grid-cols-3">
          <BentoMetric
            href="/employees"
            icon={Users}
            label={t('kpiActive')}
            value={String(overview.kpis.totalActiveEmployees)}
            sub={t('kpiEntities', { count: overview.kpis.legalEntityCount })}
          />
          <BentoMetric
            href="/attendance"
            icon={Clock}
            label={t('kpiPresent')}
            value={String(overview.kpis.presentTodayCount)}
            sub={t('kpiAnomalies', { count: overview.kpis.attendanceAnomaliesCount })}
            tone={overview.kpis.attendanceAnomaliesCount > 0 ? 'warning' : 'default'}
          />
          <BentoMetric
            href="/attendance"
            icon={CalendarClock}
            label={t('kpiApprovals')}
            value={String(overview.kpis.pendingApprovalsCount)}
            sub={t('kpiApprovalsSub')}
            tone={overview.kpis.pendingApprovalsCount > 0 ? 'accent' : 'default'}
          />
        </div>
      )}

      {/* Expiring Contracts Focus Panel */}
      {!isEmployeeOnly && (
        <section className="apple-card p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{ background: 'var(--status-warning-bg)', color: 'var(--status-warning)' }}
              >
                <FileSignature className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold">
                  {t('expiryTitle', { count: overview.expiringContracts.length })}
                </h2>
                <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                  Chọn nhân viên để mở hồ sơ và tái ký hợp đồng ngay
                </p>
              </div>
            </div>
            <Link href="/employees" className="btn-secondary min-h-[36px] px-3 py-1.5 text-xs">
              {t('openDirectory')}
              <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="mt-4 divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
            {overview.expiringContracts.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-1.5 py-8 text-center">
                <CheckCircle2 className="h-6 w-6" style={{ color: 'var(--status-success)' }} />
                <p className="text-sm font-medium">Mọi hợp đồng đều đang ổn định</p>
                <p className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                  Không có hợp đồng nào sắp hết hạn trong 30 ngày tới.
                </p>
              </div>
            ) : (
              overview.expiringContracts.map((c) => (
                <Link
                  key={c.contractId}
                  href={`/employees/${c.employeeId}`}
                  className="data-row -mx-2 flex flex-wrap items-center justify-between gap-3 rounded-xl px-2 py-3.5 text-sm transition-colors"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{c.employeeName}</span>
                      <span
                        className="rounded-md px-1.5 py-0.5 text-[11px] font-medium tabular-nums"
                        style={{ background: 'var(--surface-subtle)', color: 'var(--ink-secondary)' }}
                      >
                        {c.employeeCode}
                      </span>
                      <span className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                        {c.legalEntityName}
                      </span>
                    </div>
                    <p className="mt-1 text-xs" style={{ color: 'var(--ink-secondary)' }}>
                      {CONTRACT_LABELS[c.contractType] ?? c.contractType} — Gợi ý tái ký:{' '}
                      <strong style={{ color: 'var(--ink-primary)' }}>
                        {CONTRACT_LABELS[c.recommendedNextType] ?? c.recommendedNextType}
                      </strong>
                    </p>
                  </div>
                  <span
                    className="tabular-nums rounded-full px-3 py-1 text-xs font-semibold"
                    style={{
                      background: c.daysRemaining <= 7 ? 'var(--status-danger-bg)' : 'var(--status-warning-bg)',
                      color: c.daysRemaining <= 7 ? 'var(--status-danger)' : 'var(--status-warning)',
                    }}
                  >
                    Còn {c.daysRemaining} ngày ({c.endDate})
                  </span>
                </Link>
              ))
            )}
          </div>
        </section>
      )}

      {!isEmployeeOnly && <ExecutiveAnalyticsSection />}
    </div>
  );
}

function CompactAction({
  href,
  icon: Icon,
  label,
  badge,
}: {
  href: string;
  icon: typeof Clock;
  label: string;
  badge?: number;
}) {
  return (
    <Link
      href={href}
      className="pressable flex min-h-[44px] items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-sm font-medium"
      style={{ background: 'var(--surface-canvas)', color: 'var(--ink-primary)' }}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <Icon className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} />
        <span className="truncate">{label}</span>
      </span>
      {badge !== undefined ? (
        <span
          className="tabular-nums rounded-full px-2 py-0.5 text-xs font-semibold"
          style={{ background: 'var(--status-warning-bg)', color: 'var(--status-warning)' }}
        >
          {badge}
        </span>
      ) : (
        <ChevronRight className="h-4 w-4 shrink-0 opacity-45" />
      )}
    </Link>
  );
}

function BentoMetric({
  href,
  icon: Icon,
  label,
  value,
  sub,
  tone = 'default',
}: {
  href: string;
  icon: typeof Users;
  label: string;
  value: string;
  sub: string;
  tone?: 'default' | 'accent' | 'warning';
}) {
  const valueColor =
    tone === 'accent'
      ? 'var(--accent-primary)'
      : tone === 'warning'
        ? 'var(--status-warning)'
        : 'var(--ink-primary)';

  return (
    <Link href={href} className="apple-card-interactive flex flex-col justify-between gap-3 p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
          {label}
        </span>
        <span
          className="flex h-8 w-8 items-center justify-center rounded-lg"
          style={{ background: 'var(--surface-canvas)', color: 'var(--ink-secondary)' }}
        >
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <div>
        <p className="tabular-nums text-3xl font-bold tracking-[-0.03em]" style={{ color: valueColor }}>
          {value}
        </p>
        <p className="mt-1 text-xs" style={{ color: 'var(--ink-tertiary)' }}>
          {sub}
        </p>
      </div>
    </Link>
  );
}
