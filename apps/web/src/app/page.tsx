'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  CalendarClock,
  Wallet,
  Settings,
  UserCircle,
  ExternalLink,
  Moon,
  Sun,
  Building2,
  AlertCircle,
  ChevronRight,
  Lock,
} from 'lucide-react';
import type {
  EntitlementSnapshot,
  GuidedAccessRequestError,
  PayrollRunStatus,
  PayslipPasswordRule,
  RequestContextActor,
} from '@qhrm/shared';
import { apiRequest, GuidedAccessException, type ApiContextHeaders } from '@/lib/api';
import { CONTRACT_LABELS, PAYROLL_STATUS_LABELS, ROLE_LABELS, formatShortVnd } from '@/lib/format';
import { GuidedAccessModal } from '@/components/GuidedAccessModal';
import { CoreHrView } from '@/components/CoreHrView';
import { AttendanceLeaveView } from '@/components/AttendanceLeaveView';
import { PayrollView, type PayrollRunViewItem } from '@/components/PayrollView';
import { MySpaceEssView, SettingsView } from '@/components/SettingsAndEssViews';
import type { PayslipViewItem } from '@/components/PayslipSheet';

type NavSection = 'dashboard' | 'core-hr' | 'attendance' | 'payroll' | 'settings' | 'ess';

interface BootstrapData {
  ssoMode: string;
  ssoWorkspaceHubUrl: string;
  actor: RequestContextActor;
  enterprise: { id: string; slug: string; name: string };
  legalEntities: Array<{ id: string; code: string; name: string; taxCode: string; regionCode: string }>;
  entitlement: EntitlementSnapshot;
  demoPersonas: Array<{
    email: string;
    displayName: string;
    role: string;
    enterpriseId: string;
    enterpriseName: string;
  }>;
}

export default function QhrmWorkspacePage() {
  const [section, setSection] = useState<NavSection>('dashboard');
  const [dark, setDark] = useState(false);
  const [actorEmail, setActorEmail] = useState('owner@qtsgroup.vn');
  const [selectedEntityId, setSelectedEntityId] = useState<string>('ALL');
  const [guidedError, setGuidedError] = useState<GuidedAccessRequestError | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [overview, setOverview] = useState<{
    kpis: Record<string, number>;
    expiringContracts: Array<{
      contractId: string;
      employeeCode: string;
      employeeName: string;
      legalEntityName: string;
      contractType: string;
      endDate: string;
      daysRemaining: number;
      urgency: string;
      recommendedNextType: string;
    }>;
    latestPayrollRun: { periodMonth: number; periodYear: number; status: string; totalNetVnd: number } | null;
  } | null>(null);

  const [coreHr, setCoreHr] = useState<{ employees: any[]; departments: any[] }>({ employees: [], departments: [] });
  const [documentVault, setDocumentVault] = useState<any>({
    canDownloadRaw: false,
    documents: [],
    complianceAlerts: [],
  });
  const [attendance, setAttendance] = useState<any>(null);
  const [payrollRuns, setPayrollRuns] = useState<PayrollRunViewItem[]>([]);
  const [passwordPolicy, setPasswordPolicy] = useState<{
    rule: PayslipPasswordRule;
    customPrefix?: string;
    customHint?: string;
  }>({ rule: 'CCCD' });
  const [payslipEmails, setPayslipEmails] = useState<any[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [runPayslips, setRunPayslips] = useState<PayslipViewItem[]>([]);
  const [myPayslips, setMyPayslips] = useState<any[]>([]);
  const [outboxData, setOutboxData] = useState<{ events: any[]; accessRequests: any[] }>({
    events: [],
    accessRequests: [],
  });
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  const ctx: ApiContextHeaders = {
    actorEmail,
    legalEntityId: selectedEntityId,
  };

  const handleApiError = useCallback((err: unknown) => {
    if (err instanceof GuidedAccessException) {
      setGuidedError(err.guided);
      return;
    }
    setErrorBanner(err instanceof Error ? err.message : 'Đã xảy ra lỗi kết nối API');
  }, []);

  const loadWorkspace = useCallback(async () => {
    setErrorBanner(null);
    try {
      const boot = await apiRequest<BootstrapData>('/api/v1/iam/bootstrap', ctx);
      setBootstrap(boot);

      const [ov, hr, docs, att, ob, mine, aud] = await Promise.all([
        apiRequest<any>('/api/v1/core-hr/overview', ctx),
        apiRequest<any>('/api/v1/core-hr/employees', ctx),
        apiRequest<any>('/api/v1/core-hr/documents', ctx),
        apiRequest<any>('/api/v1/attendance-leave/summary', ctx),
        apiRequest<any>('/api/v1/iam/outbox', ctx),
        apiRequest<any>('/api/v1/payroll/my-payslips', ctx),
        apiRequest<any>('/api/v1/iam/audit-logs', ctx),
      ]);
      setOverview(ov);
      setCoreHr(hr);
      setDocumentVault(docs);
      setAttendance(att);
      setOutboxData(ob);
      setMyPayslips(mine);
      setAuditLogs(aud.logs ?? []);

      if (boot.entitlement.allowedModules.includes('PAYROLL')) {
        const pr = await apiRequest<{
          runs: PayrollRunViewItem[];
          passwordPolicy: { rule: PayslipPasswordRule; customPrefix?: string; customHint?: string };
          payslipEmails: any[];
        }>('/api/v1/payroll/runs', ctx);
        setPayrollRuns(pr.runs);
        setPasswordPolicy(pr.passwordPolicy ?? { rule: 'CCCD' });
        setPayslipEmails(pr.payslipEmails ?? []);
        const targetRun = pr.runs[0]?.id ?? null;
        setSelectedRunId(targetRun);
        if (targetRun) {
          const slips = await apiRequest<{ payslips: PayslipViewItem[] }>(
            `/api/v1/payroll/runs/${targetRun}/payslips`,
            ctx,
          );
          setRunPayslips(slips.payslips);
        } else {
          setRunPayslips([]);
        }
      } else {
        setPayrollRuns([]);
        setRunPayslips([]);
      }
    } catch (err) {
      handleApiError(err);
    }
  }, [actorEmail, selectedEntityId, handleApiError]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  async function selectSection(target: NavSection) {
    if (
      target === 'payroll' &&
      bootstrap &&
      !bootstrap.entitlement.allowedModules.includes('PAYROLL')
    ) {
      try {
        await apiRequest('/api/v1/payroll/runs', ctx);
      } catch (err) {
        handleApiError(err);
      }
      return;
    }
    if (target === 'settings') {
      apiRequest<{ logs: any[] }>('/api/v1/iam/audit-logs', ctx)
        .then((aud) => setAuditLogs(aud.logs ?? []))
        .catch(() => {});
    }
    setSection(target);
  }

  async function handleSelectPayrollRun(runId: string) {
    setSelectedRunId(runId);
    try {
      const slips = await apiRequest<{ payslips: PayslipViewItem[] }>(
        `/api/v1/payroll/runs/${runId}/payslips`,
        ctx,
      );
      setRunPayslips(slips.payslips);
    } catch (err) {
      handleApiError(err);
    }
  }

  const navItems: Array<{ id: NavSection; label: string; icon: any; locked?: boolean }> = [
    { id: 'dashboard', label: 'Tổng quan', icon: LayoutDashboard },
    { id: 'core-hr', label: 'Nhân sự & Tổ chức', icon: Users },
    { id: 'attendance', label: 'Chấm công & Phép', icon: CalendarClock },
    {
      id: 'payroll',
      label: 'Bảng lương',
      icon: Wallet,
      locked: bootstrap ? !bootstrap.entitlement.allowedModules.includes('PAYROLL') : false,
    },
    { id: 'settings', label: 'Cấu hình & SSO', icon: Settings },
    { id: 'ess', label: 'Cổng Cá nhân (ESS)', icon: UserCircle },
  ];

  return (
    <div className="flex min-h-screen">
      {/* macOS Source List Translucent Sidebar */}
      <aside className="apple-sidebar no-print sticky top-0 hidden h-screen w-64 shrink-0 flex-col justify-between p-4 lg:flex">
        <div className="space-y-6">
          <div className="flex items-center justify-between px-2 pt-1">
            <div>
              <div className="flex items-center gap-2">
                <span
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-xs font-bold text-white"
                  style={{ background: 'var(--accent-primary)' }}
                >
                  Q
                </span>
                <span className="text-base font-semibold tracking-[-0.02em]">QHrm</span>
              </div>
              <p className="mt-1 text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
                Multi-Tenant Enterprise HRM
              </p>
            </div>
          </div>

          <nav className="space-y-1">
            <p className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-[0.05em]" style={{ color: 'var(--ink-tertiary)' }}>
              Không gian làm việc
            </p>
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectSection(item.id)}
                  className="pressable flex w-full items-center justify-between rounded-xl px-3 py-2 text-sm font-medium"
                  style={{
                    background: active ? 'var(--accent-soft)' : 'transparent',
                    color: active ? 'var(--accent-primary)' : 'var(--ink-primary)',
                  }}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </span>
                  {item.locked && <Lock className="h-3.5 w-3.5 opacity-60" />}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--border-hairline)' }}>
          {bootstrap && (
            <a
              href={bootstrap.ssoWorkspaceHubUrl}
              target="_blank"
              rel="noreferrer"
              className="pressable flex items-center justify-between rounded-xl px-3 py-2 text-xs font-medium"
              style={{ background: 'var(--surface-elevated)', boxShadow: 'var(--shadow-card)' }}
            >
              <span>SSO Workspace Hub</span>
              <ExternalLink className="h-3.5 w-3.5" style={{ color: 'var(--accent-primary)' }} />
            </a>
          )}
          <div className="px-2 text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
            SSO Adapter: <strong>{bootstrap?.ssoMode.toUpperCase() ?? 'LOCAL'}</strong> · RLS Enabled
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Translucent Top Toolbar with Enterprise / LegalEntity / Persona Switcher */}
        <header className="apple-toolbar no-print sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 px-5 py-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
              <span className="text-sm font-semibold">
                {bootstrap?.enterprise.name ?? 'Đang tải...'}
              </span>
            </div>

            {bootstrap && bootstrap.legalEntities.length > 0 && (
              <select
                aria-label="Chọn Pháp nhân"
                value={selectedEntityId}
                onChange={(e) => setSelectedEntityId(e.target.value)}
                className="rounded-xl px-3 py-1.5 text-xs font-medium outline-none"
                style={{
                  background: 'var(--surface-elevated)',
                  border: '1px solid var(--border-strong)',
                  color: 'var(--ink-primary)',
                }}
              >
                {bootstrap.actor.role === 'TENANT_ADMIN' && (
                  <option value="ALL">Toàn Tập đoàn ({bootstrap.legalEntities.length} Pháp nhân)</option>
                )}
                {bootstrap.legalEntities.map((le) => (
                  <option key={le.id} value={le.id}>
                    {le.code} — {le.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {bootstrap && (
              <select
                aria-label="Chuyển đổi tài khoản Demo SSO"
                value={actorEmail}
                onChange={(e) => {
                  setActorEmail(e.target.value);
                  setSelectedEntityId('ALL');
                }}
                className="max-w-[260px] rounded-xl px-3 py-1.5 text-xs font-medium outline-none"
                style={{
                  background: 'var(--surface-elevated)',
                  border: '1px solid var(--border-strong)',
                  color: 'var(--ink-primary)',
                }}
              >
                {bootstrap.demoPersonas.map((p) => (
                  <option key={p.email} value={p.email}>
                    {p.displayName} · {ROLE_LABELS[p.role] ?? p.role} ({p.enterpriseName})
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              className="pressable rounded-xl p-2"
              style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}
              aria-label="Chuyển giao diện Sáng / Tối"
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Mobile Nav Strip */}
        <div className="no-print flex gap-1.5 overflow-x-auto border-b px-4 py-2 lg:hidden" style={{ borderColor: 'var(--border-hairline)' }}>
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => selectSection(item.id)}
              className="shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium"
              style={{
                background: section === item.id ? 'var(--accent-primary)' : 'var(--surface-subtle)',
                color: section === item.id ? '#fff' : 'var(--ink-primary)',
              }}
            >
              {item.label}
            </button>
          ))}
        </div>

        <main className="mx-auto w-full max-w-6xl flex-1 p-5 sm:p-7">
          {errorBanner && (
            <div
              className="mb-5 flex items-center justify-between rounded-xl px-4 py-3 text-sm"
              style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
            >
              <span className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4" /> {errorBanner}
              </span>
              <button type="button" onClick={() => setErrorBanner(null)} className="text-xs underline">
                Đóng
              </button>
            </div>
          )}

          {section === 'dashboard' && overview && (
            <div className="space-y-6">
              <div>
                <h1 className="text-2xl font-semibold tracking-[-0.025em]">Tổng quan Điều hành Nhân sự</h1>
                <p className="mt-1 text-sm" style={{ color: 'var(--ink-secondary)' }}>
                  {bootstrap?.enterprise.name} · Vai trò hiện tại:{' '}
                  <strong>{ROLE_LABELS[bootstrap?.actor.role ?? ''] ?? bootstrap?.actor.role}</strong>
                </p>
              </div>

              {/* 4 KPI Cards */}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <KpiCard label="Nhân sự đang làm việc" value={String(overview.kpis.totalActiveEmployees)} sub={`${overview.kpis.legalEntityCount} Pháp nhân`} />
                <KpiCard label="Chấm công hôm nay" value={String(overview.kpis.presentTodayCount)} sub={`${overview.kpis.attendanceAnomaliesCount} bất thường cần xử lý`} />
                <KpiCard label="Đơn chờ phê duyệt" value={String(overview.kpis.pendingApprovalsCount)} sub="Nghỉ phép, OT, giải trình" />
                <KpiCard
                  label="Kỳ lương mới nhất"
                  value={overview.latestPayrollRun ? formatShortVnd(overview.latestPayrollRun.totalNetVnd) : 'Chưa bật'}
                  sub={
                    overview.latestPayrollRun
                      ? `T${overview.latestPayrollRun.periodMonth}/${overview.latestPayrollRun.periodYear} · ${PAYROLL_STATUS_LABELS[overview.latestPayrollRun.status]}`
                      : 'Yêu cầu mở Entitlement PAYROLL'
                  }
                />
              </div>

              {/* Contract Expiry Brief (Employee Lifecycle Workflow) */}
              <div className="apple-card p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--status-warning)' }}>
                      Contract Expiry Brief (≤ 30 ngày)
                    </p>
                    <h2 className="mt-0.5 text-base font-semibold">
                      Hợp đồng sắp hết hạn cần tái ký ({overview.expiringContracts.length})
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSection('core-hr')}
                    className="pressable inline-flex items-center gap-1 text-xs font-medium"
                    style={{ color: 'var(--accent-primary)' }}
                  >
                    Mở Hồ sơ <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="mt-4 divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
                  {overview.expiringContracts.map((c) => (
                    <div key={c.contractId} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                      <div>
                        <span className="font-medium">{c.employeeName}</span>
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
                  ))}
                </div>
              </div>
            </div>
          )}

          {section === 'core-hr' && bootstrap && (
            <CoreHrView
              employees={coreHr.employees}
              departments={coreHr.departments}
              legalEntities={bootstrap.legalEntities}
              documentVault={documentVault}
              apiCtx={ctx}
              onCreateEmployee={async (payload) => {
                try {
                  await apiRequest('/api/v1/core-hr/employees', ctx, {
                    method: 'POST',
                    body: JSON.stringify(payload),
                  });
                  await loadWorkspace();
                } catch (err) {
                  handleApiError(err);
                }
              }}
              onTransferEmployee={async (employeeId, toLegalEntityId, toDepartmentId, reason) => {
                try {
                  await apiRequest(`/api/v1/core-hr/employees/${employeeId}/transfer`, ctx, {
                    method: 'POST',
                    body: JSON.stringify({ toLegalEntityId, toDepartmentId, reason }),
                  });
                  await loadWorkspace();
                } catch (err) {
                  handleApiError(err);
                }
              }}
              onUploadDocument={async (payload) => {
                try {
                  await apiRequest('/api/v1/core-hr/documents/upload', ctx, {
                    method: 'POST',
                    body: JSON.stringify(payload),
                  });
                  await loadWorkspace();
                } catch (err) {
                  handleApiError(err);
                }
              }}
              onPreviewDocument={async (docId) => {
                try {
                  return await apiRequest<any>(`/api/v1/core-hr/documents/${docId}/preview`, ctx);
                } catch (err) {
                  handleApiError(err);
                  return null;
                }
              }}
            />
          )}

          {section === 'attendance' && attendance && (
            <AttendanceLeaveView
              records={attendance.records}
              approvals={attendance.approvals}
              confirmations={attendance.confirmations ?? []}
              attendanceEmails={attendance.attendanceEmails ?? []}
              closeBrief={attendance.closeBrief}
              onDecideApproval={async (id, decision) => {
                try {
                  await apiRequest(`/api/v1/attendance-leave/requests/${id}/decide`, ctx, {
                    method: 'POST',
                    body: JSON.stringify({ decision }),
                  });
                  await loadWorkspace();
                } catch (err) {
                  handleApiError(err);
                }
              }}
              onSendAttendanceEmails={async () => {
                try {
                  await apiRequest('/api/v1/attendance-leave/send-confirmation-emails', ctx, {
                    method: 'POST',
                  });
                  await loadWorkspace();
                } catch (err) {
                  handleApiError(err);
                }
              }}
            />
          )}

          {section === 'payroll' && bootstrap && (
            <PayrollView
              runs={payrollRuns}
              payslips={runPayslips}
              selectedRunId={selectedRunId}
              legalEntities={bootstrap.legalEntities}
              passwordPolicy={passwordPolicy}
              payslipEmails={payslipEmails}
              apiCtx={ctx}
              onSelectRun={handleSelectPayrollRun}
              onCalculateNewRun={async (legalEntityId) => {
                try {
                  await apiRequest('/api/v1/payroll/runs/calculate', ctx, {
                    method: 'POST',
                    body: JSON.stringify({ legalEntityId, periodYear: 2026, periodMonth: 12 }),
                  });
                  await loadWorkspace();
                } catch (err) {
                  handleApiError(err);
                }
              }}
              onTransitionRun={async (runId, targetStatus: PayrollRunStatus) => {
                try {
                  await apiRequest(`/api/v1/payroll/runs/${runId}/transition`, ctx, {
                    method: 'POST',
                    body: JSON.stringify({ targetStatus }),
                  });
                  await loadWorkspace();
                } catch (err) {
                  handleApiError(err);
                }
              }}
              onUpdatePasswordPolicy={async (policy) => {
                try {
                  await apiRequest('/api/v1/payroll/password-policy', ctx, {
                    method: 'POST',
                    body: JSON.stringify(policy),
                  });
                  await loadWorkspace();
                } catch (err) {
                  handleApiError(err);
                }
              }}
              onSendPayslipEmails={async (runId) => {
                try {
                  await apiRequest(`/api/v1/payroll/runs/${runId}/send-payslip-emails`, ctx, {
                    method: 'POST',
                  });
                  await loadWorkspace();
                } catch (err) {
                  handleApiError(err);
                }
              }}
            />
          )}

          {section === 'settings' && bootstrap && (
            <SettingsView
              ssoMode={bootstrap.ssoMode}
              entitlement={bootstrap.entitlement}
              legalEntities={bootstrap.legalEntities}
              outboxEvents={outboxData.events}
              accessRequests={outboxData.accessRequests}
              auditLogs={auditLogs}
              onRetryOutbox={async (id) => {
                try {
                  await apiRequest(`/api/v1/iam/outbox/${id}/retry`, ctx, { method: 'POST' });
                  await loadWorkspace();
                } catch (err) {
                  handleApiError(err);
                }
              }}
            />
          )}

          {section === 'ess' && bootstrap && attendance && (
            <MySpaceEssView
              actorName={bootstrap.actor.displayName}
              myToday={attendance.myToday}
              myBalance={attendance.myBalance}
              myConfirmation={attendance.myConfirmation ?? null}
              myPayslips={myPayslips}
              onCheckInOut={async (mode) => {
                try {
                  await apiRequest('/api/v1/attendance-leave/check-in', ctx, {
                    method: 'POST',
                    body: JSON.stringify({ mode }),
                  });
                  await loadWorkspace();
                } catch (err) {
                  handleApiError(err);
                }
              }}
              onConfirmAttendance={async () => {
                try {
                  await apiRequest('/api/v1/attendance-leave/confirm', ctx, { method: 'POST' });
                  await loadWorkspace();
                } catch (err) {
                  handleApiError(err);
                }
              }}
              onClaimAttendance={async (workDate, reason) => {
                try {
                  await apiRequest('/api/v1/attendance-leave/claim', ctx, {
                    method: 'POST',
                    body: JSON.stringify({ workDate, reason }),
                  });
                  await loadWorkspace();
                } catch (err) {
                  handleApiError(err);
                }
              }}
              onSubmitRequest={async (payload) => {
                try {
                  await apiRequest('/api/v1/attendance-leave/requests', ctx, {
                    method: 'POST',
                    body: JSON.stringify(payload),
                  });
                  await loadWorkspace();
                } catch (err) {
                  handleApiError(err);
                }
              }}
            />
          )}
        </main>
      </div>

      <GuidedAccessModal
        error={guidedError}
        onClose={() => setGuidedError(null)}
        onSubmit={async (reason) => {
          if (!guidedError) return;
          await apiRequest('/api/v1/iam/access-requests', ctx, {
            method: 'POST',
            body: JSON.stringify({
              moduleCode: guidedError.moduleCode ?? 'CORE_HR',
              action: guidedError.action,
              reason,
              routeTo: guidedError.routeTo,
            }),
          });
          await loadWorkspace();
        }}
      />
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
