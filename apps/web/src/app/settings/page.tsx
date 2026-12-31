'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { RefreshCw, Shield } from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { formatVnd } from '@/lib/format';
import { useWorkspace } from '@/components/WorkspaceProvider';
import { TableSkeleton } from '@/components/Skeletons';

export default function SettingsPage() {
  const { apiCtx, bootstrap, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();

  const { data: outboxData, isLoading: outboxLoading } = useQuery({
    queryKey: ['iam-outbox', apiCtx.actorEmail, apiCtx.legalEntityId],
    queryFn: () => apiRequest<any>('/api/v1/iam/outbox', apiCtx),
    retry: false,
  });

  const { data: auditData } = useQuery({
    queryKey: ['iam-audit-logs', apiCtx.actorEmail],
    queryFn: () => apiRequest<{ logs: any[] }>('/api/v1/iam/audit-logs', apiCtx),
    retry: false,
  });

  const { data: payrollMeta } = useQuery({
    queryKey: ['payroll-policy-meta', apiCtx.actorEmail],
    enabled: Boolean(bootstrap?.entitlement.allowedModules.includes('PAYROLL')),
    queryFn: () => apiRequest<{ activePolicy: any }>('/api/v1/payroll/runs', apiCtx),
    retry: false,
  });

  if (!bootstrap || outboxLoading) return <TableSkeleton rows={5} />;

  const policy = payrollMeta?.activePolicy;
  const outboxEvents = outboxData?.events ?? [];
  const accessRequests = outboxData?.accessRequests ?? [];
  const auditLogs = auditData?.logs ?? [];

  async function handleRetry(id: string) {
    try {
      await apiRequest(`/api/v1/iam/outbox/${id}/retry`, apiCtx, { method: 'POST' });
      toast.success('Đã gửi lại sự kiện SSO Outbox.');
      await queryClient.invalidateQueries({ queryKey: ['iam-outbox'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="apple-card p-5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--accent-primary)' }}>
            <Shield className="h-4 w-4" />
            SSO Entitlement Ceiling ({bootstrap.ssoMode.toUpperCase()} adapter)
          </div>
          <h2 className="mt-2 text-base font-semibold">
            {bootstrap.entitlement.governanceMode} · {bootstrap.entitlement.subscriptionState}
          </h2>
          <p className="mt-1 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
            Hạn mức nhân sự: {bootstrap.entitlement.activeSeats} / {bootstrap.entitlement.seatLimit} seats · Hết hạn:{' '}
            {bootstrap.entitlement.expiresAt.slice(0, 10)} (Grace đến {bootstrap.entitlement.graceEndsAt.slice(0, 10)})
          </p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {bootstrap.entitlement.allowedModules.map((m) => (
              <span key={m} className="rounded-md px-2 py-0.5 text-xs font-medium" style={{ background: 'var(--status-success-bg)', color: 'var(--status-success)' }}>
                {m}
              </span>
            ))}
          </div>
        </div>

        <div className="apple-card p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--ink-tertiary)' }}>
            Chính sách Pháp lý VN (Effective-Dated Statutory Policy)
          </p>
          <h2 className="mt-2 text-base font-semibold">
            Hiệu lực từ {policy?.effectiveFrom ?? '2024-07-01'} (Đọc trực tiếp từ CSDL)
          </h2>
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
            <div>Trần BHXH/BHYT: <strong style={{ color: 'var(--ink-primary)' }}>{formatVnd(policy?.baseSalaryCapVnd ?? 46_800_000)}</strong></div>
            <div>Lương tối thiểu vùng: <strong style={{ color: 'var(--ink-primary)' }}>{formatVnd(policy?.regionalMinWageVnd ?? 4_960_000)}</strong></div>
            <div>Giảm trừ bản thân: <strong style={{ color: 'var(--ink-primary)' }}>{formatVnd(policy?.personalDeductionVnd ?? 11_000_000)}</strong></div>
            <div>Người phụ thuộc: <strong style={{ color: 'var(--ink-primary)' }}>{formatVnd(policy?.dependentDeductionVnd ?? 4_400_000)}</strong></div>
          </div>
        </div>
      </div>

      {/* Legal Entities */}
      <div className="apple-card p-5">
        <h3 className="text-sm font-semibold">Danh sách Pháp nhân (Legal Entities)</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {bootstrap.legalEntities.map((le) => (
            <div key={le.id} className="rounded-xl p-3.5" style={{ background: 'var(--surface-canvas)' }}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold" style={{ color: 'var(--accent-primary)' }}>{le.code}</span>
                <span className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>Vùng {le.regionCode}</span>
              </div>
              <p className="mt-1 text-sm font-medium">{le.name}</p>
              <p className="text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>MST: {le.taxCode}</p>
            </div>
          ))}
        </div>
      </div>

      {/* SSO Transactional Outbox Monitor */}
      <div className="apple-card overflow-hidden">
        <div className="border-b px-5 py-3.5" style={{ borderColor: 'var(--border-hairline)' }}>
          <h3 className="text-sm font-semibold">SSO IdentityLifecycle Transactional Outbox ({outboxEvents.length})</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b text-xs uppercase tracking-[0.04em]" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                <th className="px-4 py-2.5">Mã NV / Version</th>
                <th className="px-4 py-2.5">Sự kiện</th>
                <th className="px-4 py-2.5">Trạng thái</th>
                <th className="px-4 py-2.5 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {outboxEvents.map((ev: any) => (
                <tr key={ev.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                  <td className="px-4 py-2.5 tabular-nums font-medium">{ev.employeeCode} · v{ev.sourceVersion}</td>
                  <td className="px-4 py-2.5 text-xs">{ev.eventType}</td>
                  <td className="px-4 py-2.5">
                    <span className="rounded-full px-2.5 py-0.5 text-xs font-medium" style={{ background: ev.status === 'SENT' ? 'var(--status-success-bg)' : 'var(--status-warning-bg)', color: ev.status === 'SENT' ? 'var(--status-success)' : 'var(--status-warning)' }}>
                      {ev.status} ({ev.attempts} lần)
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => handleRetry(ev.id)}
                      className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      <RefreshCw className="h-3 w-3" /> Gửi lại
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {accessRequests.length > 0 && (
        <div className="apple-card p-5">
          <h3 className="text-sm font-semibold">Lịch sử Guided Access Requests ({accessRequests.length})</h3>
          <div className="mt-3 space-y-2">
            {accessRequests.map((r: any) => (
              <div key={r.id} className="flex items-center justify-between rounded-xl px-3.5 py-2.5 text-xs" style={{ background: 'var(--surface-canvas)' }}>
                <div>
                  <span className="font-semibold">{r.moduleCode}</span> · {r.reason}
                  <div style={{ color: 'var(--ink-tertiary)' }}>Gửi tới {r.routeTo} bởi {r.requesterEmail}</div>
                </div>
                <span className="rounded-full px-2 py-0.5 font-medium" style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}>{r.status}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Immutable Audit Logs */}
      <div className="apple-card overflow-hidden">
        <div className="flex items-center justify-between border-b px-5 py-3.5" style={{ borderColor: 'var(--border-hairline)' }}>
          <h3 className="text-sm font-semibold">Nhật ký Kiểm toán Bất biến ({auditLogs.length})</h3>
          <span className="rounded-full px-2.5 py-0.5 text-[11px] font-medium" style={{ background: 'var(--status-success-bg)', color: 'var(--status-success)' }}>
            Append-Only · DB Trigger Protected
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b uppercase tracking-[0.04em]" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                <th className="px-4 py-2.5">Thời gian</th>
                <th className="px-4 py-2.5">Người thao tác</th>
                <th className="px-4 py-2.5">Hành động</th>
                <th className="px-4 py-2.5">Tài nguyên</th>
                <th className="px-4 py-2.5">IP</th>
              </tr>
            </thead>
            <tbody>
              {auditLogs.map((log: any) => (
                <tr key={log.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                  <td className="px-4 py-2.5 tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                    {log.createdAt.slice(0, 19).replace('T', ' ')}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="font-medium">{log.actorEmail}</span>{' '}
                    <span style={{ color: 'var(--ink-tertiary)' }}>({log.actorRole})</span>
                  </td>
                  <td className="px-4 py-2.5 font-mono font-medium" style={{ color: 'var(--accent-primary)' }}>{log.action}</td>
                  <td className="px-4 py-2.5" style={{ color: 'var(--ink-secondary)' }}>{log.resourceType}</td>
                  <td className="px-4 py-2.5 tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>{log.ipAddress}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
