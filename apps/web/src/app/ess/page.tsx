'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Clock, Download, ExternalLink, FileText, Send } from 'lucide-react';
import { apiDownloadBlob, apiRequest } from '@/lib/api';
import { formatVnd } from '@/lib/format';
import { useWorkspace } from '@/components/WorkspaceProvider';
import { PayslipSheet } from '@/components/PayslipSheet';
import { TableSkeleton } from '@/components/Skeletons';

export default function EssPage() {
  const { apiCtx, bootstrap, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();

  const todayIso = new Date().toISOString().slice(0, 10);
  const [selectedSlip, setSelectedSlip] = useState<any>(null);
  const [reqType, setReqType] = useState<'LEAVE' | 'OVERTIME' | 'EARLY_ARRIVAL' | 'LATE_DEPARTURE'>('LEAVE');
  const [startDate, setStartDate] = useState(todayIso);
  const [endDate, setEndDate] = useState(todayIso);
  const [daysOrHours, setDaysOrHours] = useState(1);
  const [reason, setReason] = useState('');
  const [showClaimForm, setShowClaimForm] = useState(false);
  const [claimDate, setClaimDate] = useState(todayIso);
  const [claimReason, setClaimReason] = useState('');

  const { data: attendance, isLoading } = useQuery({
    queryKey: ['ess-attendance', apiCtx.actorEmail],
    queryFn: () => apiRequest<any>('/api/v1/attendance-leave/summary', apiCtx),
  });

  const { data: myPayslips = [] } = useQuery({
    queryKey: ['my-payslips', apiCtx.actorEmail],
    queryFn: () => apiRequest<any[]>('/api/v1/payroll/my-payslips', apiCtx),
  });

  if (isLoading || !bootstrap || !attendance) return <TableSkeleton rows={5} />;

  const myBalance = attendance.myBalance;
  const myToday = attendance.myToday;
  const myConfirmation = attendance.myConfirmation;
  const totalEntitled = myBalance ? myBalance.entitledDays + myBalance.seniorityDays + myBalance.carriedOverDays : 12;
  const remaining = myBalance ? totalEntitled - myBalance.usedDays - myBalance.pendingDays : 10;

  async function handleCheck(mode: 'IN' | 'OUT') {
    try {
      await apiRequest('/api/v1/attendance-leave/check-in', apiCtx, {
        method: 'POST',
        body: JSON.stringify({ mode }),
      });
      toast.success(mode === 'IN' ? 'Đã ghi nhận Check-in!' : 'Đã ghi nhận Check-out!');
      await queryClient.invalidateQueries({ queryKey: ['ess-attendance'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleConfirmAttendance() {
    try {
      await apiRequest('/api/v1/attendance-leave/confirm', apiCtx, { method: 'POST' });
      toast.success('Đã xác nhận bảng chấm công cá nhân.');
      await queryClient.invalidateQueries({ queryKey: ['ess-attendance'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleClaim(e: React.FormEvent) {
    e.preventDefault();
    if (!claimReason.trim()) return;
    try {
      await apiRequest('/api/v1/attendance-leave/claim', apiCtx, {
        method: 'POST',
        body: JSON.stringify({ workDate: claimDate, reason: claimReason.trim() }),
      });
      toast.success('Đã gửi Claim sai công tới Quản lý trực tiếp và HR.');
      setClaimReason('');
      setShowClaimForm(false);
      await queryClient.invalidateQueries({ queryKey: ['ess-attendance'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleSubmitRequest(e: React.FormEvent) {
    e.preventDefault();
    if (!reason.trim()) return;
    try {
      await apiRequest('/api/v1/attendance-leave/requests', apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          requestType: reqType,
          leaveCategory: reqType === 'LEAVE' ? 'ANNUAL_PAID' : undefined,
          startDate,
          endDate,
          daysOrHours,
          reason: reason.trim(),
        }),
      });
      toast.success('Đã gửi đơn vào luồng phê duyệt tự động.');
      setReason('');
      await queryClient.invalidateQueries({ queryKey: ['ess-attendance'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="apple-card p-5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--accent-primary)' }}>
            <Clock className="h-4 w-4" /> Chấm công nhanh (ESS)
          </div>
          <h1 className="mt-2 text-lg font-semibold">Xin chào, {bootstrap.actor.displayName}</h1>
          <p className="mt-1 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
            Ngày {myToday?.workDate ?? todayIso} · Vào: {myToday?.checkInTime ?? 'Chưa chấm'} · Ra: {myToday?.checkOutTime ?? 'Chưa chấm'} · Công: {myToday?.workedHours ?? 0}h
          </p>
          <div className="mt-4 flex gap-2.5">
            <button type="button" onClick={() => handleCheck('IN')} className="pressable rounded-xl px-4 py-2 text-sm font-medium text-white" style={{ background: 'var(--accent-primary)' }}>
              Check-in ngay
            </button>
            <button type="button" onClick={() => handleCheck('OUT')} className="pressable rounded-xl px-4 py-2 text-sm font-medium" style={{ background: 'var(--surface-subtle)' }}>
              Check-out
            </button>
          </div>
        </div>

        <div className="apple-card p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--ink-tertiary)' }}>
            Quỹ phép năm (Chuẩn Điều 113 BLLĐ VN)
          </p>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="tabular-nums text-3xl font-semibold" style={{ color: 'var(--accent-primary)' }}>{remaining}</span>
            <span className="text-sm" style={{ color: 'var(--ink-secondary)' }}>/ {totalEntitled} ngày khả dụng</span>
          </div>
          <p className="mt-2 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
            Đã dùng: {myBalance?.usedDays ?? 0} · Đang chờ duyệt: {myBalance?.pendingDays ?? 0} · Thâm niên: +{myBalance?.seniorityDays ?? 0} ngày
          </p>
        </div>
      </div>

      {myConfirmation && (
        <div className="apple-card space-y-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--accent-primary)' }}>
                Xác nhận Bảng chấm công cá nhân · Kỳ {myConfirmation.period}
              </p>
              <p className="mt-1 text-sm tabular-nums">
                Công ghi nhận: <strong>{myConfirmation.workedDays} ngày</strong> · Đi muộn: <strong>{myConfirmation.lateMinutes}p</strong> · OT: <strong>{myConfirmation.otHours}h</strong>
              </p>
            </div>
            <div className="flex items-center gap-2">
              {myConfirmation.status === 'CONFIRMED' ? (
                <span className="rounded-full px-3 py-1 text-xs font-semibold" style={{ background: 'var(--status-success-bg)', color: 'var(--status-success)' }}>
                  Đã xác nhận chấm công
                </span>
              ) : (
                <>
                  <button type="button" onClick={handleConfirmAttendance} className="pressable rounded-xl px-3.5 py-1.5 text-xs font-medium text-white" style={{ background: 'var(--accent-primary)' }}>
                    Xác nhận đúng công
                  </button>
                  <button type="button" onClick={() => setShowClaimForm((v) => !v)} className="pressable rounded-xl px-3.5 py-1.5 text-xs font-medium" style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}>
                    Khiếu nại sai công (Claim)
                  </button>
                </>
              )}
            </div>
          </div>

          {showClaimForm && (
            <form onSubmit={handleClaim} className="grid gap-2.5 border-t pt-3 sm:grid-cols-3" style={{ borderColor: 'var(--border-hairline)' }}>
              <input type="date" value={claimDate} onChange={(e) => setClaimDate(e.target.value)} className="rounded-xl px-3 py-2 text-xs outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
              <input required value={claimReason} onChange={(e) => setClaimReason(e.target.value)} placeholder="Mô tả sai lệch công..." className="rounded-xl px-3 py-2 text-xs outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
              <button type="submit" className="pressable rounded-xl px-3 py-2 text-xs font-medium text-white" style={{ background: 'var(--status-danger)' }}>
                Gửi Claim (2 cấp duyệt)
              </button>
            </form>
          )}
        </div>
      )}

      {/* Submit Leave / OT / Early-Late Request */}
      <form onSubmit={handleSubmitRequest} className="apple-card space-y-3 p-5">
        <h2 className="text-sm font-semibold">Gửi đơn Nghỉ phép / Tăng ca / Đăng ký Đi sớm – Về muộn</h2>
        <div className="grid gap-3 sm:grid-cols-4">
          <select value={reqType} onChange={(e) => setReqType(e.target.value as typeof reqType)} className="rounded-xl px-3 py-2 text-sm outline-none sm:col-span-2" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}>
            <option value="LEAVE">Nghỉ phép năm (có lương)</option>
            <option value="OVERTIME">Đăng ký Tăng ca (OT)</option>
            <option value="EARLY_ARRIVAL">Đăng ký Đi sớm</option>
            <option value="LATE_DEPARTURE">Đăng ký Về muộn</option>
          </select>
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input type="number" min={0.5} step={0.5} value={daysOrHours} onChange={(e) => setDaysOrHours(Number(e.target.value))} className="tabular-nums rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Lý do gửi đơn..." className="rounded-xl px-3 py-2 text-sm outline-none sm:col-span-2" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <button type="submit" className="pressable inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-sm font-medium text-white" style={{ background: 'var(--accent-primary)' }}>
            <Send className="h-4 w-4" /> Gửi đơn
          </button>
        </div>
      </form>

      {/* Personal Payslips */}
      <div className="apple-card p-5">
        <h2 className="text-sm font-semibold">Phiếu lương cá nhân ({myPayslips.length})</h2>
        <div className="mt-3 space-y-2">
          {myPayslips.map((slip) => (
            <div key={slip.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-3" style={{ background: 'var(--surface-canvas)' }}>
              <div>
                <p className="text-sm font-semibold">Tháng {slip.periodMonth}/{slip.periodYear}</p>
                <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>{slip.legalEntityName}</p>
              </div>
              <div className="flex items-center gap-2">
                <span className="tabular-nums text-sm font-semibold" style={{ color: 'var(--accent-primary)' }}>
                  {formatVnd(slip.netPayVnd)}
                </span>
                <button type="button" onClick={() => setSelectedSlip(slip)} className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium" style={{ background: 'var(--surface-elevated)' }}>
                  <FileText className="h-3.5 w-3.5" /> Chi tiết
                </button>
                <Link href={`/payroll/payslips/${slip.id}`} className="pressable inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium" style={{ background: 'var(--surface-elevated)' }}>
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
                <button
                  type="button"
                  onClick={() =>
                    apiDownloadBlob(
                      `/api/v1/payroll/payslips/${slip.id}/pdf`,
                      apiCtx,
                      `PhieuLuong_${slip.employeeCode}.pdf`,
                    ).catch(handleApiError)
                  }
                  className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-white"
                  style={{ background: 'var(--accent-primary)' }}
                >
                  <Download className="h-3.5 w-3.5" /> PDF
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
