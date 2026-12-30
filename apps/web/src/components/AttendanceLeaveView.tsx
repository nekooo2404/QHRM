'use client';

import { useState } from 'react';
import { AlertTriangle, Check, Clock, Mail, Send, X } from 'lucide-react';

interface AttendanceRow {
  id: string;
  employeeCode: string;
  employeeName: string;
  legalEntityCode: string;
  workDate: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  workedHours: number;
  lateMinutes: number;
  otWeekdayHours: number;
  status: string;
}

interface ApprovalRow {
  id: string;
  employeeCode: string;
  employeeName: string;
  requestType: string;
  leaveCategory?: string;
  startDate: string;
  endDate: string;
  daysOrHours: number;
  reason: string;
  status: string;
  remainingAnnualLeaveDays: number;
}

interface ConfirmationRow {
  id: string;
  employeeCode: string;
  employeeName: string;
  email: string;
  workedDays: number;
  lateMinutes: number;
  otHours: number;
  approvedEarlyLateCount: number;
  status: string;
  emailSentAt: string | null;
  claimReason: string | null;
}

interface Props {
  records: AttendanceRow[];
  approvals: ApprovalRow[];
  confirmations: ConfirmationRow[];
  attendanceEmails: Array<{ id: string; to: string; subject: string; bodyText: string; sentAt: string }>;
  closeBrief: {
    period: string;
    totalEmployees: number;
    anomaliesCount: number;
    pendingApprovalsCount: number;
    approvedEarlyLateCount?: number;
    confirmedCount?: number;
    claimedCount?: number;
  };
  onDecideApproval: (id: string, decision: 'APPROVE' | 'REJECT') => Promise<void>;
  onSendAttendanceEmails: () => Promise<void>;
}

const REQUEST_TYPE_LABELS: Record<string, string> = {
  LEAVE: 'Nghỉ phép',
  OVERTIME: 'Tăng ca (OT)',
  ATTENDANCE_CORRECTION: 'Giải trình công',
  EARLY_ARRIVAL: 'Đăng ký Đi sớm',
  LATE_DEPARTURE: 'Đăng ký Về muộn',
  ATTENDANCE_CLAIM: 'Khiếu nại sai công (Claim)',
};

export function AttendanceLeaveView({
  records,
  approvals,
  confirmations,
  attendanceEmails,
  closeBrief,
  onDecideApproval,
  onSendAttendanceEmails,
}: Props) {
  const [sendingEmails, setSendingEmails] = useState(false);
  const [sentNotice, setSentNotice] = useState('');

  async function handleSendAll() {
    setSendingEmails(true);
    try {
      await onSendAttendanceEmails();
      setSentNotice('Đã gửi email bảng chấm công cá nhân 1-1 cho từng nhân sự.');
      setTimeout(() => setSentNotice(''), 3500);
    } finally {
      setSendingEmails(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Monthly Attendance Close Workflow Brief + Automated 1-to-1 Email Dispatch */}
      <div className="apple-card flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex items-start gap-3">
          <div
            className="flex h-10 w-10 items-center justify-center rounded-xl"
            style={{ background: 'var(--status-warning-bg)', color: 'var(--status-warning)' }}
          >
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--ink-tertiary)' }}>
              Monthly Attendance Close Brief · Kỳ {closeBrief.period}
            </p>
            <h3 className="text-base font-semibold">
              {closeBrief.totalEmployees} nhân sự · {closeBrief.anomaliesCount} bất thường · {closeBrief.approvedEarlyLateCount ?? 0} đơn đi sớm/về muộn đã duyệt
            </h3>
            <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              Xác nhận công: {closeBrief.confirmedCount ?? 0}/{closeBrief.totalEmployees} đã xác nhận · {closeBrief.claimedCount ?? 0} khiếu nại sai công (Claim)
            </p>
            {sentNotice && (
              <p className="mt-1 text-xs font-medium" style={{ color: 'var(--status-success)' }}>
                {sentNotice}
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={handleSendAll}
          disabled={sendingEmails}
          className="pressable inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-white"
          style={{ background: 'var(--accent-primary)' }}
        >
          <Send className="h-4 w-4" />
          {sendingEmails ? 'Đang gửi...' : 'Gửi email chấm công (1-1)'}
        </button>
      </div>

      {/* Approval Inbox (Leave, OT, Early/Late, Attendance Claims) */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold tracking-[-0.01em]">
          Hộp thư Duyệt đơn (Phép · OT · Đi sớm/Về muộn · Claim sai công 2 cấp)
        </h3>
        <div className="grid gap-3 md:grid-cols-2">
          {approvals.map((req) => {
            const isPending = req.status === 'PENDING_MANAGER' || req.status === 'PENDING_HR';
            return (
              <div key={req.id} className="apple-card flex flex-col justify-between gap-3 p-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold">{req.employeeName}</span>
                    <StatusPill status={req.status} />
                  </div>
                  <p className="mt-1 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                    {req.employeeCode} · <strong>{REQUEST_TYPE_LABELS[req.requestType] ?? req.requestType}</strong> · {req.startDate} → {req.endDate} ({req.daysOrHours}{' '}
                    {req.requestType === 'LEAVE' ? 'ngày' : 'giờ/lần'})
                  </p>
                  <p className="mt-2 text-sm">{req.reason}</p>
                  {req.requestType === 'LEAVE' && (
                    <p className="mt-1.5 text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                      Quỹ phép năm còn lại: {req.remainingAnnualLeaveDays} ngày
                    </p>
                  )}
                </div>

                {isPending && (
                  <div className="flex items-center justify-end gap-2 border-t pt-3" style={{ borderColor: 'var(--border-hairline)' }}>
                    <button
                      type="button"
                      onClick={() => onDecideApproval(req.id, 'REJECT')}
                      className="pressable inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium"
                      style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
                    >
                      <X className="h-3.5 w-3.5" />
                      Từ chối
                    </button>
                    <button
                      type="button"
                      onClick={() => onDecideApproval(req.id, 'APPROVE')}
                      className="pressable inline-flex items-center gap-1 rounded-xl px-3.5 py-1.5 text-xs font-medium text-white"
                      style={{ background: 'var(--accent-primary)' }}
                    >
                      <Check className="h-3.5 w-3.5" />
                      Phê duyệt
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Attendance Confirmation & 1-to-1 Email Tracker */}
      <section className="apple-card overflow-hidden">
        <div className="flex items-center justify-between border-b px-5 py-3.5" style={{ borderColor: 'var(--border-hairline)' }}>
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
            <h3 className="text-sm font-semibold">Theo dõi Xác nhận Chấm công & Email cá nhân ({confirmations.length})</h3>
          </div>
          <span className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
            Mỗi email chỉ chứa bảng công của riêng nhân sự đó
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b text-xs uppercase tracking-[0.04em]" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                <th className="px-4 py-2.5">Nhân sự</th>
                <th className="px-4 py-2.5">Công / Đi sớm-Về muộn</th>
                <th className="px-4 py-2.5">Email gửi</th>
                <th className="px-4 py-2.5">Trạng thái xác nhận</th>
              </tr>
            </thead>
            <tbody>
              {confirmations.map((c) => (
                <tr key={c.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                  <td className="px-4 py-2.5">
                    <div className="font-medium">{c.employeeName}</div>
                    <div className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>{c.email}</div>
                  </td>
                  <td className="px-4 py-2.5 tabular-nums text-xs">
                    {c.workedDays} ngày · {c.otHours}h OT · {c.approvedEarlyLateCount} đi sớm/về muộn
                  </td>
                  <td className="px-4 py-2.5 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                    {c.emailSentAt ? `Đã gửi (${c.emailSentAt.slice(11, 16)})` : 'Chưa gửi'}
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusPill status={c.status} />
                    {c.claimReason && (
                      <div className="mt-0.5 text-xs" style={{ color: 'var(--status-danger)' }}>
                        Claim: {c.claimReason}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {attendanceEmails.length > 0 && (
        <section className="apple-card p-5">
          <h3 className="text-sm font-semibold">Mẫu Email Chấm công cá nhân vừa gửi ({attendanceEmails.length})</h3>
          <div className="mt-3 rounded-xl p-4 text-xs whitespace-pre-wrap" style={{ background: 'var(--surface-canvas)' }}>
            <strong>To:</strong> {attendanceEmails[0].to}
            {'\n'}
            <strong>Subject:</strong> {attendanceEmails[0].subject}
            {'\n\n'}
            {attendanceEmails[0].bodyText}
          </div>
        </section>
      )}

      {/* Daily Attendance Matrix */}
      <section className="apple-card overflow-hidden">
        <div className="flex items-center justify-between border-b px-5 py-3.5" style={{ borderColor: 'var(--border-hairline)' }}>
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
            <h3 className="text-sm font-semibold">Bảng chấm công ngày 31/12/2026</h3>
          </div>
          <span className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>Ca chuẩn 08:00 – 17:00 (Ân hạn 15p)</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b text-xs uppercase tracking-[0.04em]" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                <th className="px-4 py-2.5 font-semibold">Nhân sự</th>
                <th className="px-4 py-2.5 font-semibold">Pháp nhân</th>
                <th className="px-4 py-2.5 font-semibold">Check-in</th>
                <th className="px-4 py-2.5 font-semibold">Check-out</th>
                <th className="px-4 py-2.5 font-semibold">Giờ công / OT</th>
                <th className="px-4 py-2.5 font-semibold">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {records.map((r) => (
                <tr key={r.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                  <td className="px-4 py-2.5">
                    <div className="font-medium">{r.employeeName}</div>
                    <div className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>{r.employeeCode}</div>
                  </td>
                  <td className="px-4 py-2.5 text-xs font-medium">{r.legalEntityCode}</td>
                  <td className="px-4 py-2.5 tabular-nums">{r.checkInTime ?? '—'}</td>
                  <td className="px-4 py-2.5 tabular-nums">{r.checkOutTime ?? '—'}</td>
                  <td className="px-4 py-2.5 tabular-nums">
                    {r.workedHours}h {r.otWeekdayHours > 0 ? `(+${r.otWeekdayHours}h OT)` : ''}
                    {r.lateMinutes > 0 && (
                      <span className="ml-2 text-xs" style={{ color: 'var(--status-warning)' }}>
                        Muộn {r.lateMinutes}p
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusPill status={r.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const styles: Record<string, { bg: string; color: string; label: string }> = {
    PRESENT: { bg: 'var(--status-success-bg)', color: 'var(--status-success)', label: 'Đúng giờ' },
    APPROVED: { bg: 'var(--status-success-bg)', color: 'var(--status-success)', label: 'Đã duyệt' },
    CONFIRMED: { bg: 'var(--status-success-bg)', color: 'var(--status-success)', label: 'Đã xác nhận' },
    RESOLVED: { bg: 'var(--status-success-bg)', color: 'var(--status-success)', label: 'Đã xử lý Claim' },
    LATE: { bg: 'var(--status-warning-bg)', color: 'var(--status-warning)', label: 'Đi muộn' },
    PENDING_MANAGER: { bg: 'var(--status-warning-bg)', color: 'var(--status-warning)', label: 'Chờ Quản lý' },
    PENDING_CONFIRMATION: { bg: 'var(--status-warning-bg)', color: 'var(--status-warning)', label: 'Chờ xác nhận' },
    PENDING_HR: { bg: 'var(--accent-soft)', color: 'var(--accent-primary)', label: 'Chờ HR duyệt' },
    MISSING_CHECKOUT: { bg: 'var(--status-danger-bg)', color: 'var(--status-danger)', label: 'Thiếu Check-out' },
    CLAIMED: { bg: 'var(--status-danger-bg)', color: 'var(--status-danger)', label: 'Đang khiếu nại' },
    REJECTED: { bg: 'var(--status-danger-bg)', color: 'var(--status-danger)', label: 'Từ chối' },
  };
  const s = styles[status] ?? { bg: 'var(--surface-subtle)', color: 'var(--ink-secondary)', label: status };
  return (
    <span className="inline-block rounded-full px-2.5 py-0.5 text-xs font-medium" style={{ background: s.bg, color: s.color }}>
      {s.label}
    </span>
  );
}
