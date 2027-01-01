'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import {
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
import { PageHeader } from '@/components/PageHeader';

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

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${getGreetingByTime()}${firstName ? `, ${firstName}` : ''}`}
        description={`${bootstrap?.enterprise.name ?? ''} · ${ROLE_LABELS[bootstrap?.actor.role ?? ''] ?? ''}`}
        actions={
          <Link href="/ess" className="btn-primary">
            <Clock className="h-4 w-4" />
            Chấm công hôm nay
          </Link>
        }
      />

      {/* Quick Actions Strip — 1 click to the most common everyday tasks */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <QuickActionLink
          href="/ess"
          icon={Clock}
          title="Không gian cá nhân"
          subtitle="Chấm công, xin phép, phiếu lương"
        />
        {!isEmployeeOnly && (
          <>
            <QuickActionLink
              href="/attendance"
              icon={CalendarClock}
              title="Duyệt đơn & chấm công"
              subtitle={
                overview.kpis.pendingApprovalsCount > 0
                  ? `${overview.kpis.pendingApprovalsCount} đơn đang chờ bạn xử lý`
                  : 'Không có đơn tồn đọng'
              }
              badge={overview.kpis.pendingApprovalsCount > 0 ? overview.kpis.pendingApprovalsCount : undefined}
            />
            <QuickActionLink
              href="/employees"
              icon={UserPlus}
              title="Quản lý nhân sự"
              subtitle="Thêm nhân viên, xem hồ sơ 360°"
            />
            <QuickActionLink
              href="/payroll"
              icon={Wallet}
              title="Tính & chốt lương"
              subtitle="Bảng lương, thưởng và phiếu lương"
            />
          </>
        )}
      </div>

      {/* Onboarding Checklist for newly set up companies */}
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

      {/* Actionable Key Metrics */}
      {!isEmployeeOnly && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard
            href="/employees"
            icon={Users}
            label={t('kpiActive')}
            value={String(overview.kpis.totalActiveEmployees)}
            sub={t('kpiEntities', { count: overview.kpis.legalEntityCount })}
          />
          <MetricCard
            href="/attendance"
            icon={Clock}
            label={t('kpiPresent')}
            value={String(overview.kpis.presentTodayCount)}
            sub={t('kpiAnomalies', { count: overview.kpis.attendanceAnomaliesCount })}
            tone={overview.kpis.attendanceAnomaliesCount > 0 ? 'warning' : 'default'}
          />
          <MetricCard
            href="/attendance"
            icon={CalendarClock}
            label={t('kpiApprovals')}
            value={String(overview.kpis.pendingApprovalsCount)}
            sub={t('kpiApprovalsSub')}
            tone={overview.kpis.pendingApprovalsCount > 0 ? 'accent' : 'default'}
          />
          <MetricCard
            href="/payroll"
            icon={Wallet}
            label={t('kpiPayroll')}
            value={overview.latestPayrollRun ? formatShortVnd(overview.latestPayrollRun.totalNetVnd) : t('kpiPayrollLocked')}
            sub={
              overview.latestPayrollRun
                ? `Tháng ${overview.latestPayrollRun.periodMonth}/${overview.latestPayrollRun.periodYear} — ${PAYROLL_STATUS_LABELS[overview.latestPayrollRun.status] ?? overview.latestPayrollRun.status}`
                : t('kpiPayrollLockedSub')
            }
          />
        </div>
      )}

      {/* Expiring Contracts Brief */}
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
                  Nhấn vào từng nhân viên để xem hồ sơ và tái ký hợp đồng ngay
                </p>
              </div>
            </div>
            <Link
              href="/employees"
              className="btn-secondary min-h-[36px] px-3 py-1.5 text-xs"
            >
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
                  className="flex flex-wrap items-center justify-between gap-3 py-3.5 text-sm transition-colors hover:opacity-85"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{c.employeeName}</span>
                      <span className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                        {c.employeeCode} · {c.legalEntityName}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-secondary)' }}>
                      {CONTRACT_LABELS[c.contractType] ?? c.contractType} → Gợi ý tái ký:{' '}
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
    </div>
  );
}

function QuickActionLink({
  href,
  icon: Icon,
  title,
  subtitle,
  badge,
}: {
  href: string;
  icon: typeof Clock;
  title: string;
  subtitle: string;
  badge?: number;
}) {
  return (
    <Link href={href} className="apple-card-interactive pressable flex items-center gap-3.5 p-4">
      <div
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
        style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}
      >
        <Icon className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-semibold">{title}</span>
          {badge !== undefined && (
            <span
              className="tabular-nums rounded-full px-2 py-0.5 text-[11px] font-semibold"
              style={{ background: 'var(--status-warning-bg)', color: 'var(--status-warning)' }}
            >
              {badge}
            </span>
          )}
        </div>
        <p className="truncate text-xs" style={{ color: 'var(--ink-secondary)' }}>
          {subtitle}
        </p>
      </div>
    </Link>
  );
}

function MetricCard({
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
    <Link href={href} className="apple-card-interactive block p-5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
          {label}
        </span>
        <Icon className="h-4 w-4" style={{ color: 'var(--ink-tertiary)' }} />
      </div>
      <p className="tabular-nums mt-2.5 text-2xl font-semibold tracking-[-0.025em]" style={{ color: valueColor }}>
        {value}
      </p>
      <p className="mt-1 text-xs" style={{ color: 'var(--ink-tertiary)' }}>
        {sub}
      </p>
    </Link>
  );
}
