'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  Clock,
  FileSpreadsheet,
  Mail,
  Send,
  X,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useWorkspace } from '@/components/WorkspaceProvider';
import { ConfirmActionDialog } from '@/components/ConfirmActionDialog';
import { TableSkeleton } from '@/components/Skeletons';

const REQUEST_TYPE_LABELS: Record<string, string> = {
  LEAVE: 'Nghỉ phép',
  OVERTIME: 'Tăng ca (OT)',
  ATTENDANCE_CORRECTION: 'Giải trình công',
  EARLY_ARRIVAL: 'Đăng ký Đi sớm',
  LATE_DEPARTURE: 'Đăng ký Về muộn',
  ATTENDANCE_CLAIM: 'Khiếu nại sai công (Claim)',
};

export default function AttendancePage() {
  const { apiCtx, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();
  const [vendor, setVendor] = useState<'ZKTECO' | 'HIKVISION' | 'RONALD_JACK' | 'GENERIC'>('ZKTECO');
  const [confirmBulkEmail, setConfirmBulkEmail] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['attendance-summary', apiCtx.actorEmail, apiCtx.legalEntityId],
    queryFn: () => apiRequest<any>('/api/v1/attendance-leave/summary', apiCtx),
  });

  if (isLoading || !data) {
    return <TableSkeleton rows={6} />;
  }

  async function handleDecide(id: string, decision: 'APPROVE' | 'REJECT') {
    try {
      await apiRequest(`/api/v1/attendance-leave/requests/${id}/decide`, apiCtx, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      toast.success(decision === 'APPROVE' ? 'Đã phê duyệt đơn thành công.' : 'Đã từ chối đơn.');
      await queryClient.invalidateQueries({ queryKey: ['attendance-summary'] });
      await queryClient.invalidateQueries({ queryKey: ['overview'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleSendBulkAttendanceEmails() {
    try {
      const res = await apiRequest<{ queuedCount: number; queueMode: string }>(
        '/api/v1/attendance-leave/send-confirmation-emails',
        apiCtx,
        { method: 'POST' },
      );
      toast.success(`Đã đưa ${res.queuedCount} email bảng chấm công vào hàng đợi nền (${res.queueMode}).`);
      setConfirmBulkEmail(false);
      await queryClient.invalidateQueries({ queryKey: ['attendance-summary'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleImportExcel(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const r = String(reader.result ?? '');
          resolve(r.includes(',') ? r.split(',')[1] : r);
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const res = await apiRequest<{ importedCount: number; errorCount: number; vendor: string }>(
        '/api/v1/attendance-leave/import-excel',
        apiCtx,
        {
          method: 'POST',
          body: JSON.stringify({ fileName: file.name, contentBase64: base64, vendor }),
        },
      );
      toast.success(`Đã nhập ${res.importedCount} dòng công từ máy ${res.vendor} (${res.errorCount} dòng lỗi).`);
      e.target.value = '';
      await queryClient.invalidateQueries({ queryKey: ['attendance-summary'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  return (
    <div className="space-y-6">
      {/* Close Brief + Biometric Excel Import + Queued 1-1 Email Dispatch */}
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
              Monthly Attendance Close Brief · Kỳ {data.closeBrief.period}
            </p>
            <h1 className="text-base font-semibold">
              {data.closeBrief.totalEmployees} nhân sự · {data.closeBrief.anomaliesCount} bất thường · {data.closeBrief.approvedEarlyLateCount ?? 0} đi sớm/về muộn đã duyệt
            </h1>
            <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              Xác nhận công: {data.closeBrief.confirmedCount ?? 0}/{data.closeBrief.totalEmployees} đã xác nhận · {data.closeBrief.claimedCount ?? 0} khiếu nại sai công (Claim)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={vendor}
            onChange={(e) => setVendor(e.target.value as typeof vendor)}
            className="rounded-xl px-2.5 py-2 text-xs font-medium outline-none"
            style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
          >
            <option value="ZKTECO">Máy ZKTeco (.xlsx)</option>
            <option value="HIKVISION">Máy Hikvision (.xlsx)</option>
            <option value="RONALD_JACK">Máy Ronald Jack (.xlsx)</option>
            <option value="GENERIC">Mẫu Excel Chuẩn</option>
          </select>
          <label
            className="pressable inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium"
            style={{ background: 'var(--surface-subtle)' }}
          >
            <FileSpreadsheet className="h-4 w-4" style={{ color: 'var(--status-success)' }} />
            Import Công Excel
            <input type="file" accept=".xlsx" className="hidden" onChange={handleImportExcel} />
          </label>
          <button
            type="button"
            onClick={() => setConfirmBulkEmail(true)}
            className="pressable inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-white"
            style={{ background: 'var(--accent-primary)' }}
          >
            <Send className="h-4 w-4" />
            Gửi email công (Queue 1-1)
          </button>
        </div>
      </div>

      {/* Vietnam Statutory Public Holidays Banner */}
      {data.publicHolidays?.length > 0 && (
        <div className="apple-card p-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--accent-primary)' }}>
            <CalendarDays className="h-4 w-4" />
            Lịch Ngày lễ Quốc gia Việt Nam ({data.activePeriod?.slice(0, 4)} — Dương lịch, Âm lịch & Nghỉ bù BLLĐ)
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {data.publicHolidays.map((h: any) => (
              <span
                key={h.date}
                className="rounded-lg px-2.5 py-1 text-xs tabular-nums"
                style={{ background: 'var(--surface-canvas)', color: 'var(--ink-secondary)' }}
              >
                <strong style={{ color: 'var(--ink-primary)' }}>{h.date}</strong> · {h.name}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Approval Inbox */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Hộp thư Duyệt đơn (Phép · OT · Đi sớm/Về muộn · Claim 2 cấp)</h2>
        <div className="grid gap-3 md:grid-cols-2">
          {data.approvals.map((req: any) => {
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
                </div>
                {isPending && (
                  <div className="flex items-center justify-end gap-2 border-t pt-3" style={{ borderColor: 'var(--border-hairline)' }}>
                    <button
                      type="button"
                      onClick={() => handleDecide(req.id, 'REJECT')}
                      className="pressable inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium"
                      style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
                    >
                      <X className="h-3.5 w-3.5" /> Từ chối
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDecide(req.id, 'APPROVE')}
                      className="pressable inline-flex items-center gap-1 rounded-xl px-3.5 py-1.5 text-xs font-medium text-white"
                      style={{ background: 'var(--accent-primary)' }}
                    >
                      <Check className="h-3.5 w-3.5" /> Phê duyệt
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Confirmation & Email Delivery Queue Tracker */}
      <section className="apple-card overflow-hidden">
        <div className="flex items-center justify-between border-b px-5 py-3.5" style={{ borderColor: 'var(--border-hairline)' }}>
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
            <h3 className="text-sm font-semibold">Theo dõi Xác nhận Chấm công ({data.confirmations.length})</h3>
          </div>
          <span className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
            Hàng đợi BullMQ + Idempotency Key chống gửi trùng
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b text-xs uppercase tracking-[0.04em]" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                <th className="px-4 py-2.5">Nhân sự</th>
                <th className="px-4 py-2.5">Công / OT / Đi sớm-Về muộn</th>
                <th className="px-4 py-2.5">Email gửi</th>
                <th className="px-4 py-2.5">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {data.confirmations.map((c: any) => (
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
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Daily Attendance Matrix */}
      <section className="apple-card overflow-hidden">
        <div className="flex items-center justify-between border-b px-5 py-3.5" style={{ borderColor: 'var(--border-hairline)' }}>
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
            <h3 className="text-sm font-semibold">Bảng chấm công ngày {data.activeWorkDate}</h3>
          </div>
          <span className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
            Ca hành chính 08:00–17:00 & Hỗ trợ ca đêm 22:00–06:00 (+30%)
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b text-xs uppercase tracking-[0.04em]" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                <th className="px-4 py-2.5">Nhân sự</th>
                <th className="px-4 py-2.5">Pháp nhân</th>
                <th className="px-4 py-2.5">Check-in</th>
                <th className="px-4 py-2.5">Check-out</th>
                <th className="px-4 py-2.5">Giờ công / OT / Ca đêm</th>
                <th className="px-4 py-2.5">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {data.records.map((r: any) => (
                <tr key={r.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                  <td className="px-4 py-2.5">
                    <div className="font-medium">{r.employeeName}</div>
                    <div className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>{r.employeeCode}</div>
                  </td>
                  <td className="px-4 py-2.5 text-xs font-medium">{r.legalEntityCode}</td>
                  <td className="px-4 py-2.5 tabular-nums">{r.checkInTime ?? '—'}</td>
                  <td className="px-4 py-2.5 tabular-nums">{r.checkOutTime ?? '—'}</td>
                  <td className="px-4 py-2.5 tabular-nums text-xs">
                    {r.workedHours}h {r.otWeekdayHours > 0 ? `· +${r.otWeekdayHours}h OT` : ''}{' '}
                    {r.otNightHours > 0 ? `· ${r.otNightHours}h đêm` : ''}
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

      <ConfirmActionDialog
        open={confirmBulkEmail}
        title="Xác nhận gửi Email bảng chấm công hàng loạt"
        description={`Hệ thống sẽ đưa ${data.confirmations.length} email bảng chấm công cá nhân 1-1 kỳ ${data.closeBrief.period} vào hàng đợi nền BullMQ / SMTP để gửi tới từng nhân sự.`}
        confirmLabel="Xác nhận đẩy hàng đợi Email"
        tone="warning"
        onCancel={() => setConfirmBulkEmail(false)}
        onConfirm={handleSendBulkAttendanceEmails}
      />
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
