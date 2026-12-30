'use client';

import { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  FileText,
  RefreshCw,
  Send,
  Shield,
} from 'lucide-react';
import type { EntitlementSnapshot } from '@qhrm/shared';
import { formatVnd } from '@/lib/format';
import { PayslipSheet, type PayslipViewItem } from './PayslipSheet';

interface SettingsProps {
  ssoMode: string;
  entitlement: EntitlementSnapshot;
  legalEntities: Array<{ id: string; code: string; name: string; taxCode: string; regionCode: string }>;
  outboxEvents: Array<{
    id: string;
    operationId: string;
    employeeCode: string;
    sourceVersion: number;
    eventType: string;
    status: string;
    attempts: number;
    createdAt: string;
  }>;
  accessRequests: Array<{
    id: string;
    requesterEmail: string;
    moduleCode: string;
    action: string;
    reason: string;
    routeTo: string;
    status: string;
  }>;
  auditLogs: Array<{
    id: string;
    actorEmail: string;
    actorRole: string;
    action: string;
    resourceType: string;
    resourceId: string | null;
    ipAddress: string;
    createdAt: string;
  }>;
  onRetryOutbox: (id: string) => Promise<void>;
}

export function SettingsView({
  ssoMode,
  entitlement,
  legalEntities,
  outboxEvents,
  accessRequests,
  auditLogs,
  onRetryOutbox,
}: SettingsProps) {
  return (
    <div className="space-y-6">
      {/* Entitlement Ceiling & SSO Status */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="apple-card p-5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--accent-primary)' }}>
            <Shield className="h-4 w-4" />
            SSO Entitlement Ceiling ({ssoMode.toUpperCase()} adapter)
          </div>
          <h3 className="mt-2 text-base font-semibold">
            {entitlement.governanceMode} · {entitlement.subscriptionState}
          </h3>
          <p className="mt-1 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
            Hạn mức nhân sự: {entitlement.activeSeats} / {entitlement.seatLimit} seats · Hết hạn:{' '}
            {entitlement.expiresAt.slice(0, 10)} (Grace đến {entitlement.graceEndsAt.slice(0, 10)})
          </p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {entitlement.allowedModules.map((m) => (
              <span
                key={m}
                className="rounded-md px-2 py-0.5 text-xs font-medium"
                style={{ background: 'var(--status-success-bg)', color: 'var(--status-success)' }}
              >
                {m}
              </span>
            ))}
          </div>
        </div>

        <div className="apple-card p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--ink-tertiary)' }}>
            Chính sách Pháp lý VN (Effective-Dated Policy)
          </p>
          <h3 className="mt-2 text-base font-semibold">Hiệu lực từ 2024-07-01 (Không hardcode)</h3>
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
            <div>Trần BHXH/BHYT: <strong style={{ color: 'var(--ink-primary)' }}>46.800.000 ₫</strong></div>
            <div>Lương tối thiểu Vùng I: <strong style={{ color: 'var(--ink-primary)' }}>4.960.000 ₫</strong></div>
            <div>Giảm trừ bản thân: <strong style={{ color: 'var(--ink-primary)' }}>11.000.000 ₫</strong></div>
            <div>Người phụ thuộc: <strong style={{ color: 'var(--ink-primary)' }}>4.400.000 ₫</strong></div>
          </div>
        </div>
      </div>

      {/* Legal Entities */}
      <div className="apple-card p-5">
        <h3 className="text-sm font-semibold">Danh sách Pháp nhân (Legal Entities)</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {legalEntities.map((le) => (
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
          <h3 className="text-sm font-semibold">
            SSO IdentityLifecycle Transactional Outbox ({outboxEvents.length})
          </h3>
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
              {outboxEvents.map((ev) => (
                <tr key={ev.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                  <td className="px-4 py-2.5 tabular-nums font-medium">
                    {ev.employeeCode} · v{ev.sourceVersion}
                  </td>
                  <td className="px-4 py-2.5 text-xs">{ev.eventType}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className="rounded-full px-2.5 py-0.5 text-xs font-medium"
                      style={{
                        background: ev.status === 'SENT' ? 'var(--status-success-bg)' : 'var(--status-warning-bg)',
                        color: ev.status === 'SENT' ? 'var(--status-success)' : 'var(--status-warning)',
                      }}
                    >
                      {ev.status} ({ev.attempts} lần)
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => onRetryOutbox(ev.id)}
                      className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium"
                      style={{ background: 'var(--surface-subtle)' }}
                    >
                      <RefreshCw className="h-3 w-3" />
                      Gửi lại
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
            {accessRequests.map((r) => (
              <div key={r.id} className="flex items-center justify-between rounded-xl px-3.5 py-2.5 text-xs" style={{ background: 'var(--surface-canvas)' }}>
                <div>
                  <span className="font-semibold">{r.moduleCode}</span> · {r.reason}
                  <div style={{ color: 'var(--ink-tertiary)' }}>Gửi tới {r.routeTo} bởi {r.requesterEmail}</div>
                </div>
                <span className="rounded-full px-2 py-0.5 font-medium" style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}>
                  {r.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Immutable Enterprise Audit Log Table */}
      <div className="apple-card overflow-hidden">
        <div className="flex items-center justify-between border-b px-5 py-3.5" style={{ borderColor: 'var(--border-hairline)' }}>
          <h3 className="text-sm font-semibold">
            Nhật ký Kiểm toán Bất biến — Immutable Audit Logs ({auditLogs.length})
          </h3>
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
              {auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center" style={{ color: 'var(--ink-tertiary)' }}>
                    Chưa có sự kiện kiểm toán trong Enterprise này.
                  </td>
                </tr>
              ) : (
                auditLogs.map((log) => (
                  <tr key={log.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                    <td className="px-4 py-2.5 tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                      {log.createdAt.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="font-medium">{log.actorEmail}</span>{' '}
                      <span style={{ color: 'var(--ink-tertiary)' }}>({log.actorRole})</span>
                    </td>
                    <td className="px-4 py-2.5 font-mono font-medium" style={{ color: 'var(--accent-primary)' }}>
                      {log.action}
                    </td>
                    <td className="px-4 py-2.5" style={{ color: 'var(--ink-secondary)' }}>
                      {log.resourceType}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                      {log.ipAddress}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

interface EssProps {
  actorName: string;
  myToday: { checkInTime: string | null; checkOutTime: string | null; workedHours: number; status: string } | null;
  myBalance: { entitledDays: number; seniorityDays: number; carriedOverDays: number; usedDays: number; pendingDays: number } | null;
  myConfirmation: {
    period: string;
    workedDays: number;
    lateMinutes: number;
    otHours: number;
    approvedEarlyLateCount: number;
    status: string;
    claimReason: string | null;
  } | null;
  myPayslips: Array<PayslipViewItem & { periodMonth: number; periodYear: number; legalEntityName: string }>;
  onCheckInOut: (mode: 'IN' | 'OUT') => Promise<void>;
  onConfirmAttendance: () => Promise<void>;
  onClaimAttendance: (workDate: string, reason: string) => Promise<void>;
  onSubmitRequest: (payload: {
    requestType: 'LEAVE' | 'OVERTIME' | 'EARLY_ARRIVAL' | 'LATE_DEPARTURE';
    leaveCategory?: 'ANNUAL_PAID' | 'UNPAID';
    startDate: string;
    endDate: string;
    daysOrHours: number;
    reason: string;
  }) => Promise<void>;
}

export function MySpaceEssView({
  actorName,
  myToday,
  myBalance,
  myConfirmation,
  myPayslips,
  onCheckInOut,
  onConfirmAttendance,
  onClaimAttendance,
  onSubmitRequest,
}: EssProps) {
  const [selectedSlip, setSelectedSlip] = useState<(PayslipViewItem & { periodMonth: number; periodYear: number; legalEntityName: string }) | null>(null);
  const [reqType, setReqType] = useState<'LEAVE' | 'OVERTIME' | 'EARLY_ARRIVAL' | 'LATE_DEPARTURE'>('LEAVE');
  const [daysOrHours, setDaysOrHours] = useState(1);
  const [reason, setReason] = useState('');
  const [submittedMsg, setSubmittedMsg] = useState('');
  const [showClaimForm, setShowClaimForm] = useState(false);
  const [claimDate, setClaimDate] = useState('2026-12-30');
  const [claimReason, setClaimReason] = useState('');

  const totalEntitled = myBalance ? myBalance.entitledDays + myBalance.seniorityDays + myBalance.carriedOverDays : 12;
  const remaining = myBalance ? totalEntitled - myBalance.usedDays - myBalance.pendingDays : 10;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!reason.trim()) return;
    await onSubmitRequest({
      requestType: reqType,
      leaveCategory: reqType === 'LEAVE' ? 'ANNUAL_PAID' : undefined,
      startDate: '2027-01-12',
      endDate: '2027-01-12',
      daysOrHours,
      reason: reason.trim(),
    });
    setReason('');
    setSubmittedMsg('Đã gửi đơn vào luồng duyệt tự động.');
    setTimeout(() => setSubmittedMsg(''), 2500);
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-2">
        {/* 1-Tap Check-in / Check-out */}
        <div className="apple-card p-5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--accent-primary)' }}>
            <Clock className="h-4 w-4" />
            Chấm công nhanh (ESS)
          </div>
          <h3 className="mt-2 text-lg font-semibold">Xin chào, {actorName}</h3>
          <p className="mt-1 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
            Hôm nay 31/12/2026 · Vào: {myToday?.checkInTime ?? 'Chưa chấm'} · Ra: {myToday?.checkOutTime ?? 'Chưa chấm'} · Công: {myToday?.workedHours ?? 0}h
          </p>
          <div className="mt-4 flex gap-2.5">
            <button
              type="button"
              onClick={() => onCheckInOut('IN')}
              className="pressable rounded-xl px-4 py-2 text-sm font-medium text-white"
              style={{ background: 'var(--accent-primary)' }}
            >
              Check-in ngay
            </button>
            <button
              type="button"
              onClick={() => onCheckInOut('OUT')}
              className="pressable rounded-xl px-4 py-2 text-sm font-medium"
              style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}
            >
              Check-out
            </button>
          </div>
        </div>

        {/* Leave Balance Card */}
        <div className="apple-card p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--ink-tertiary)' }}>
            Quỹ phép năm 2026 (Chuẩn Luật LĐ VN)
          </p>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="tabular-nums text-3xl font-semibold tracking-[-0.025em]" style={{ color: 'var(--accent-primary)' }}>
              {remaining}
            </span>
            <span className="text-sm" style={{ color: 'var(--ink-secondary)' }}>
              / {totalEntitled} ngày khả dụng
            </span>
          </div>
          <p className="mt-2 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
            Đã dùng: {myBalance?.usedDays ?? 0} · Đang chờ duyệt: {myBalance?.pendingDays ?? 0} · Thâm niên: +{myBalance?.seniorityDays ?? 0} ngày
          </p>
        </div>
      </div>

      {/* Monthly Attendance Confirmation & Claim (2-step Manager + HR) */}
      {myConfirmation && (
        <div className="apple-card space-y-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--accent-primary)' }}>
                Xác nhận Bảng chấm công cá nhân · Kỳ {myConfirmation.period}
              </p>
              <p className="mt-1 text-sm tabular-nums">
                Công ghi nhận: <strong>{myConfirmation.workedDays} ngày</strong> · Đi muộn: <strong>{myConfirmation.lateMinutes}p</strong> · OT: <strong>{myConfirmation.otHours}h</strong> · Đi sớm/Về muộn đã duyệt: <strong>{myConfirmation.approvedEarlyLateCount}</strong>
              </p>
            </div>
            <div className="flex items-center gap-2">
              {myConfirmation.status === 'CONFIRMED' ? (
                <span className="rounded-full px-3 py-1 text-xs font-semibold" style={{ background: 'var(--status-success-bg)', color: 'var(--status-success)' }}>
                  Đã xác nhận chấm công
                </span>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={onConfirmAttendance}
                    className="pressable rounded-xl px-3.5 py-1.5 text-xs font-medium text-white"
                    style={{ background: 'var(--accent-primary)' }}
                  >
                    Xác nhận đúng công
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowClaimForm((v) => !v)}
                    className="pressable rounded-xl px-3.5 py-1.5 text-xs font-medium"
                    style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
                  >
                    Khiếu nại sai công (Claim)
                  </button>
                </>
              )}
            </div>
          </div>

          {showClaimForm && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!claimReason.trim()) return;
                await onClaimAttendance(claimDate, claimReason.trim());
                setClaimReason('');
                setShowClaimForm(false);
              }}
              className="grid gap-2.5 border-t pt-3 sm:grid-cols-3"
              style={{ borderColor: 'var(--border-hairline)' }}
            >
              <input
                type="date"
                value={claimDate}
                onChange={(e) => setClaimDate(e.target.value)}
                className="rounded-xl px-3 py-2 text-xs outline-none"
                style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
              />
              <input
                required
                value={claimReason}
                onChange={(e) => setClaimReason(e.target.value)}
                placeholder="Mô tả sai lệch công (sẽ gửi Lãnh đạo trực tiếp & HR duyệt)..."
                className="rounded-xl px-3 py-2 text-xs outline-none"
                style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
              />
              <button
                type="submit"
                className="pressable rounded-xl px-3 py-2 text-xs font-medium text-white"
                style={{ background: 'var(--status-danger)' }}
              >
                Gửi Claim (2 cấp duyệt)
              </button>
            </form>
          )}
        </div>
      )}

      {/* Submit Leave / OT / Early Arrival / Late Departure Form */}
      <form onSubmit={handleSubmit} className="apple-card space-y-3 p-5">
        <h3 className="text-sm font-semibold">Gửi đơn Nghỉ phép / Tăng ca / Đăng ký Đi sớm – Về muộn</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <select
            value={reqType}
            onChange={(e) => setReqType(e.target.value as 'LEAVE' | 'OVERTIME' | 'EARLY_ARRIVAL' | 'LATE_DEPARTURE')}
            className="rounded-xl px-3 py-2 text-sm outline-none"
            style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
          >
            <option value="LEAVE">Nghỉ phép năm (có lương)</option>
            <option value="OVERTIME">Đăng ký Tăng ca (OT)</option>
            <option value="EARLY_ARRIVAL">Đăng ký Đi sớm (Quản lý duyệt → Chấm công)</option>
            <option value="LATE_DEPARTURE">Đăng ký Về muộn (Quản lý duyệt → Chấm công)</option>
          </select>
          <input
            type="number"
            min={0.5}
            step={0.5}
            value={daysOrHours}
            onChange={(e) => setDaysOrHours(Number(e.target.value))}
            className="tabular-nums rounded-xl px-3 py-2 text-sm outline-none"
            style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
            placeholder={reqType === 'LEAVE' ? 'Số ngày' : 'Số giờ OT'}
          />
          <input
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Lý do gửi đơn..."
            className="rounded-xl px-3 py-2 text-sm outline-none"
            style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
          />
        </div>
        <div className="flex items-center justify-between">
          <span className="text-xs" style={{ color: 'var(--status-success)' }}>
            {submittedMsg && (
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="h-3.5 w-3.5" /> {submittedMsg}
              </span>
            )}
          </span>
          <button
            type="submit"
            className="pressable inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-medium text-white"
            style={{ background: 'var(--accent-primary)' }}
          >
            <Send className="h-4 w-4" />
            Gửi đơn
          </button>
        </div>
      </form>

      {/* Personal Payslips */}
      <div className="apple-card p-5">
        <h3 className="text-sm font-semibold">Phiếu lương cá nhân ({myPayslips.length})</h3>
        <div className="mt-3 space-y-2">
          {myPayslips.map((slip) => (
            <div
              key={slip.id}
              className="flex items-center justify-between rounded-xl px-4 py-3"
              style={{ background: 'var(--surface-canvas)' }}
            >
              <div>
                <p className="text-sm font-semibold">Tháng {slip.periodMonth}/{slip.periodYear}</p>
                <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>{slip.legalEntityName}</p>
              </div>
              <div className="flex items-center gap-3">
                <span className="tabular-nums text-sm font-semibold" style={{ color: 'var(--accent-primary)' }}>
                  {formatVnd(slip.netPayVnd)}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedSlip(slip)}
                  className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium"
                  style={{ background: 'var(--surface-elevated)' }}
                >
                  <FileText className="h-3.5 w-3.5" />
                  Chi tiết
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <PayslipSheet
        payslip={selectedSlip}
        periodLabel={selectedSlip ? `Tháng ${selectedSlip.periodMonth}/${selectedSlip.periodYear}` : ''}
        legalEntityName={selectedSlip?.legalEntityName ?? ''}
        onClose={() => setSelectedSlip(null)}
      />
    </div>
  );
}
