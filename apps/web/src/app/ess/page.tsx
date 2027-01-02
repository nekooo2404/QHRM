'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertCircle,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileText,
  LogIn,
  LogOut,
  Send,
} from 'lucide-react';
import { apiDownloadBlob, apiRequest } from '@/lib/api';
import { formatVnd, getGreetingByTime } from '@/lib/format';
import { useWorkspace } from '@/components/WorkspaceProvider';
import { PayslipSheet } from '@/components/PayslipSheet';
import { SlideOverSheet } from '@/components/SlideOverSheet';
import { PageHeader } from '@/components/PageHeader';
import { TableSkeleton } from '@/components/Skeletons';
import { EssWave2Cards } from '@/components/EssWave2Cards';
import { EssWave3Card } from '@/components/EssWave3Card';

export default function EssPage() {
  const { apiCtx, bootstrap, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();

  const todayIso = new Date().toISOString().slice(0, 10);
  const [now, setNow] = useState(() => new Date());
  const [selectedSlip, setSelectedSlip] = useState<any>(null);

  const [requestSheetOpen, setRequestSheetOpen] = useState(false);
  const [claimSheetOpen, setClaimSheetOpen] = useState(false);
  const [busyCheck, setBusyCheck] = useState(false);

  const [reqType, setReqType] = useState<'LEAVE' | 'OVERTIME' | 'EARLY_ARRIVAL' | 'LATE_DEPARTURE'>('LEAVE');
  const [startDate, setStartDate] = useState(todayIso);
  const [endDate, setEndDate] = useState(todayIso);
  const [daysOrHours, setDaysOrHours] = useState(1);
  const [reason, setReason] = useState('');

  const [claimDate, setClaimDate] = useState(todayIso);
  const [claimReason, setClaimReason] = useState('');

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const { data: attendance, isLoading, error } = useQuery({
    queryKey: ['ess-attendance', apiCtx.actorEmail],
    queryFn: () => apiRequest<any>('/api/v1/attendance-leave/summary', apiCtx),
  });

  const { data: myPayslips = [] } = useQuery({
    queryKey: ['my-payslips', apiCtx.actorEmail],
    queryFn: () => apiRequest<any[]>('/api/v1/payroll/my-payslips', apiCtx),
  });

  if (error) {
    return (
      <div className="apple-card p-6 text-sm" style={{ color: 'var(--status-danger)' }}>
        {error instanceof Error ? error.message : 'Không thể tải dữ liệu Không gian cá nhân.'}
      </div>
    );
  }

  if (isLoading || !bootstrap || !attendance) return <TableSkeleton rows={5} />;

  const myBalance = attendance.myBalance;
  const myToday = attendance.myToday;
  const myConfirmation = attendance.myConfirmation;
  const totalEntitled = myBalance ? myBalance.entitledDays + myBalance.seniorityDays + myBalance.carriedOverDays : 12;
  const usedDays = myBalance?.usedDays ?? 0;
  const pendingDays = myBalance?.pendingDays ?? 0;
  const remaining = Math.max(0, totalEntitled - usedDays - pendingDays);
  const leavePct = totalEntitled > 0 ? Math.min(100, Math.round((remaining / totalEntitled) * 100)) : 0;

  const hasCheckedIn = Boolean(myToday?.checkInTime);
  const hasCheckedOut = Boolean(myToday?.checkOutTime);

  const liveClock = new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);
  const liveDate = new Intl.DateTimeFormat('vi-VN', {
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(now);

  async function handleCheck(mode: 'IN' | 'OUT') {
    setBusyCheck(true);
    try {
      // Mobile PWA Geofence check-in (GPS + IP only — strictly NO Selfie!)
      let latitude: number | undefined;
      let longitude: number | undefined;
      if (typeof navigator !== 'undefined' && navigator.geolocation) {
        const pos = await new Promise<GeolocationPosition | null>((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (p) => resolve(p),
            () => resolve(null),
            { enableHighAccuracy: true, timeout: 4_500, maximumAge: 60_000 },
          );
        });
        if (pos) {
          latitude = pos.coords.latitude;
          longitude = pos.coords.longitude;
        }
      }
      const rec = await apiRequest<{ verificationStatus?: string; verificationReason?: string }>(
        '/api/v1/attendance-leave/check-in',
        apiCtx,
        {
          method: 'POST',
          body: JSON.stringify({ mode, latitude, longitude }),
        },
      );
      if (rec?.verificationStatus === 'FLAGGED_OUT_OF_ZONE') {
        toast.warning(rec.verificationReason ?? 'Đã ghi nhận chấm công ngoài vùng — chờ quản lý duyệt ngoại lệ.');
      } else {
        toast.success(
          mode === 'IN' ? 'Đã chấm công vào thành công!' : 'Đã chấm công ra. Chúc bạn buổi tối vui vẻ!',
        );
      }
      await queryClient.invalidateQueries({ queryKey: ['ess-attendance'] });
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyCheck(false);
    }
  }

  async function handleConfirmAttendance() {
    try {
      await apiRequest('/api/v1/attendance-leave/confirm', apiCtx, { method: 'POST' });
      toast.success('Đã xác nhận bảng công tháng này.');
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
      toast.success('Đã gửi phản hồi sai công tới quản lý và bộ phận nhân sự.');
      setClaimReason('');
      setClaimSheetOpen(false);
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
      toast.success('Đã gửi đơn thành công! Quản lý của bạn sẽ nhận được thông báo duyệt.');
      setReason('');
      setRequestSheetOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['ess-attendance'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  const firstName = bootstrap.actor.displayName.split(' ').slice(-1)[0];

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${getGreetingByTime()}, ${firstName}`}
        description="Chấm công hằng ngày, gửi đơn nghỉ phép và xem phiếu lương cá nhân trên QHRM."
        actions={
          <button type="button" onClick={() => setRequestSheetOpen(true)} className="btn-primary">
            <CalendarPlus className="h-4 w-4" />
            Gửi đơn nghỉ / tăng ca
          </button>
        }
      />

      {/* Asymmetric Bento Row: Span-7 Live Attendance Hero + Span-5 Leave Balance */}
      <div className="grid gap-4 lg:grid-cols-12">
        <section className="apple-card flex flex-col justify-between gap-5 p-6 lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Clock className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                Chấm công hôm nay
              </div>
              <p className="mt-1 text-xs capitalize" style={{ color: 'var(--ink-tertiary)' }}>
                {liveDate}
                {attendance.myTodayShift
                  ? ` · Ca ${attendance.myTodayShift.code} (${attendance.myTodayShift.startTime}–${attendance.myTodayShift.endTime})`
                  : ''}
              </p>
              {myToday?.verificationReason && (
                <p
                  className="mt-1 text-[11px] font-medium"
                  style={{
                    color:
                      myToday.verificationStatus === 'FLAGGED_OUT_OF_ZONE'
                        ? 'var(--status-warning)'
                        : 'var(--status-success)',
                  }}
                >
                  {myToday.verificationReason}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              <span className="tabular-nums text-2xl font-bold tracking-[-0.03em]">
                {liveClock}
              </span>
              <span
                className="rounded-full px-2.5 py-1 text-xs font-medium"
                style={{
                  background: hasCheckedOut
                    ? 'var(--status-success-bg)'
                    : hasCheckedIn
                      ? 'var(--accent-soft)'
                      : 'var(--surface-subtle)',
                  color: hasCheckedOut
                    ? 'var(--status-success)'
                    : hasCheckedIn
                      ? 'var(--accent-primary)'
                      : 'var(--ink-secondary)',
                }}
              >
                {hasCheckedOut ? 'Đã hoàn thành ca' : hasCheckedIn ? 'Đang trong ca' : 'Chưa chấm công'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5 text-center">
            <div className="rounded-xl p-3.5" style={{ background: 'var(--surface-canvas)' }}>
              <p className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>Giờ vào</p>
              <p className="tabular-nums mt-1 text-lg font-semibold">
                {myToday?.checkInTime ?? '--:--'}
              </p>
            </div>
            <div className="rounded-xl p-3.5" style={{ background: 'var(--surface-canvas)' }}>
              <p className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>Giờ ra</p>
              <p className="tabular-nums mt-1 text-lg font-semibold">
                {myToday?.checkOutTime ?? '--:--'}
              </p>
            </div>
            <div className="rounded-xl p-3.5" style={{ background: 'var(--surface-canvas)' }}>
              <p className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>Số giờ</p>
              <p className="tabular-nums mt-1 text-lg font-semibold" style={{ color: 'var(--accent-primary)' }}>
                {myToday?.workedHours ?? 0}h
              </p>
            </div>
          </div>

          <div className="flex gap-2.5">
            <button
              type="button"
              disabled={busyCheck}
              onClick={() => handleCheck('IN')}
              className={hasCheckedIn ? 'btn-secondary flex-1 min-h-[44px]' : 'btn-primary flex-1 min-h-[44px]'}
            >
              <LogIn className="h-4 w-4" />
              Chấm công vào
            </button>
            <button
              type="button"
              disabled={busyCheck}
              onClick={() => handleCheck('OUT')}
              className={hasCheckedIn && !hasCheckedOut ? 'btn-primary flex-1 min-h-[44px]' : 'btn-secondary flex-1 min-h-[44px]'}
            >
              <LogOut className="h-4 w-4" />
              Chấm công ra
            </button>
          </div>
        </section>

        <section className="apple-card flex flex-col justify-between gap-4 p-6 lg:col-span-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">Ngày phép năm còn lại</span>
              <span className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                Năm {new Date().getFullYear()}
              </span>
            </div>

            <div className="mt-3 flex items-baseline gap-2">
              <span className="tabular-nums text-4xl font-bold tracking-[-0.03em]" style={{ color: 'var(--accent-primary)' }}>
                {remaining}
              </span>
              <span className="text-sm" style={{ color: 'var(--ink-secondary)' }}>
                / {totalEntitled} ngày khả dụng
              </span>
            </div>

            <div className="mt-3.5 h-2 w-full overflow-hidden rounded-full" style={{ background: 'var(--surface-subtle)' }}>
              <div
                className="h-full rounded-full"
                style={{ width: `${leavePct}%`, background: 'var(--accent-primary)' }}
              />
            </div>

            <div className="mt-4 flex flex-wrap gap-2 text-xs tabular-nums">
              <span className="rounded-lg px-2.5 py-1" style={{ background: 'var(--surface-canvas)', color: 'var(--ink-secondary)' }}>
                Đã dùng: <strong style={{ color: 'var(--ink-primary)' }}>{usedDays}</strong>
              </span>
              <span className="rounded-lg px-2.5 py-1" style={{ background: 'var(--surface-canvas)', color: 'var(--ink-secondary)' }}>
                Chờ duyệt: <strong style={{ color: 'var(--ink-primary)' }}>{pendingDays}</strong>
              </span>
              {(myBalance?.seniorityDays ?? 0) > 0 && (
                <span className="rounded-lg px-2.5 py-1" style={{ background: 'var(--surface-canvas)', color: 'var(--ink-secondary)' }}>
                  Thâm niên: <strong style={{ color: 'var(--ink-primary)' }}>+{myBalance.seniorityDays}</strong>
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setReqType('LEAVE');
              setRequestSheetOpen(true);
            }}
            className="btn-secondary min-h-[44px] w-full"
          >
            <CalendarPlus className="h-4 w-4" />
            Xin nghỉ phép / Tăng ca
          </button>
        </section>
      </div>

      {/* Monthly Attendance Confirmation Banner */}
      {myConfirmation && (
        <section className="apple-card flex flex-wrap items-center justify-between gap-4 p-6">
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold">
              Xác nhận công tháng {myConfirmation.period}
            </h2>
            <div className="flex flex-wrap gap-2 text-xs tabular-nums">
              <span className="rounded-lg px-2.5 py-1" style={{ background: 'var(--surface-canvas)', color: 'var(--ink-secondary)' }}>
                Công ghi nhận: <strong style={{ color: 'var(--ink-primary)' }}>{myConfirmation.workedDays} ngày</strong>
              </span>
              <span className="rounded-lg px-2.5 py-1" style={{ background: 'var(--surface-canvas)', color: 'var(--ink-secondary)' }}>
                Đi muộn: <strong style={{ color: 'var(--ink-primary)' }}>{myConfirmation.lateMinutes} phút</strong>
              </span>
              <span className="rounded-lg px-2.5 py-1" style={{ background: 'var(--surface-canvas)', color: 'var(--ink-secondary)' }}>
                Tăng ca: <strong style={{ color: 'var(--ink-primary)' }}>{myConfirmation.otHours} giờ</strong>
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {myConfirmation.status === 'CONFIRMED' ? (
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold"
                style={{ background: 'var(--status-success-bg)', color: 'var(--status-success)' }}
              >
                <CheckCircle2 className="h-4 w-4" />
                Bạn đã xác nhận bảng công
              </span>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setClaimSheetOpen(true)}
                  className="pressable inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-medium"
                  style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
                >
                  <AlertCircle className="h-4 w-4" />
                  Báo sai công
                </button>
                <button type="button" onClick={handleConfirmAttendance} className="btn-primary">
                  <CheckCircle2 className="h-4 w-4" />
                  Xác nhận đúng công
                </button>
              </>
            )}
          </div>
        </section>
      )}

      {/* Wave 2 ESS: OTP e-Sign Contracts & Salary Advance */}
      <EssWave2Cards />

      {/* Wave 3 ESS: KPI & 60-Day Probation Self-Review */}
      <EssWave3Card />

      {/* Personal Payslips */}
      <section className="apple-card p-6">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">Phiếu lương của tôi</h2>
            <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              Chỉ riêng bạn mới xem và tải được phiếu lương cá nhân
            </p>
          </div>
          <span className="tabular-nums text-xs font-medium" style={{ color: 'var(--ink-tertiary)' }}>
            {myPayslips.length} kỳ lương
          </span>
        </div>

        <div className="mt-4 space-y-2.5">
          {myPayslips.length === 0 ? (
            <div className="rounded-2xl py-10 text-center" style={{ background: 'var(--surface-canvas)' }}>
              <FileText className="mx-auto h-7 w-7 opacity-40" />
              <p className="mt-2 text-sm font-medium">Chưa có phiếu lương nào được phát hành</p>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                Khi kỳ lương hoàn tất, phiếu lương sẽ tự động hiển thị tại đây.
              </p>
            </div>
          ) : (
            myPayslips.map((slip) => (
              <div
                key={slip.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3.5"
                style={{ background: 'var(--surface-canvas)' }}
              >
                <div>
                  <p className="text-sm font-semibold">Tháng {slip.periodMonth}/{slip.periodYear}</p>
                  <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>{slip.legalEntityName}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="tabular-nums mr-2 text-base font-bold" style={{ color: 'var(--accent-primary)' }}>
                    {formatVnd(slip.netPayVnd)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedSlip(slip)}
                    className="btn-secondary min-h-[38px] px-3 py-1.5 text-xs"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    Xem chi tiết
                  </button>
                  <Link
                    href={`/payroll/payslips/${slip.id}`}
                    className="pressable flex h-[38px] w-[38px] items-center justify-center rounded-xl"
                    style={{ background: 'var(--surface-elevated)' }}
                    title="Mở trang riêng"
                  >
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
                    className="btn-primary min-h-[38px] px-3 py-1.5 text-xs"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Tải PDF
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Slide-Over Sheet: Submit Request */}
      <SlideOverSheet
        open={requestSheetOpen}
        title="Gửi đơn mới"
        description="Hệ thống sẽ tự động chuyển đơn đến đúng người phê duyệt của bạn."
        onClose={() => setRequestSheetOpen(false)}
        width="md"
        footer={
          <>
            <button type="button" onClick={() => setRequestSheetOpen(false)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" form="ess-request-form" className="btn-primary">
              <Send className="h-4 w-4" />
              Gửi đơn ngay
            </button>
          </>
        }
      >
        <form id="ess-request-form" onSubmit={handleSubmitRequest} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Loại đơn</span>
            <select
              value={reqType}
              onChange={(e) => setReqType(e.target.value as typeof reqType)}
              className="field-input"
            >
              <option value="LEAVE">Nghỉ phép năm (hưởng lương)</option>
              <option value="OVERTIME">Đăng ký tăng ca (OT)</option>
              <option value="EARLY_ARRIVAL">Đăng ký đi sớm</option>
              <option value="LATE_DEPARTURE">Đăng ký về muộn</option>
            </select>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Từ ngày</span>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="field-input tabular-nums"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Đến ngày</span>
              <input
                type="date"
                required
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="field-input tabular-nums"
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-sm font-medium">
              {reqType === 'LEAVE' ? 'Số ngày nghỉ' : 'Số giờ / số lần'}
            </span>
            <input
              type="number"
              min={0.5}
              step={0.5}
              required
              value={daysOrHours}
              onChange={(e) => setDaysOrHours(Number(e.target.value))}
              className="field-input tabular-nums"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Lý do</span>
            <textarea
              rows={3}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ghi ngắn gọn lý do để quản lý dễ duyệt..."
              className="field-input"
            />
          </label>
        </form>
      </SlideOverSheet>

      {/* Slide-Over Sheet: Claim */}
      <SlideOverSheet
        open={claimSheetOpen}
        title="Báo sai công"
        description="Gửi ghi chú ngày bị thiếu hoặc lệch giờ công để quản lý và nhân sự điều chỉnh lại cho bạn."
        onClose={() => setClaimSheetOpen(false)}
        width="md"
        footer={
          <>
            <button type="button" onClick={() => setClaimSheetOpen(false)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" form="ess-claim-form" className="btn-primary">
              Gửi phản hồi
            </button>
          </>
        }
      >
        <form id="ess-claim-form" onSubmit={handleClaim} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Ngày cần kiểm tra lại</span>
            <input
              type="date"
              required
              value={claimDate}
              onChange={(e) => setClaimDate(e.target.value)}
              className="field-input tabular-nums"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Chi tiết sai lệch</span>
            <textarea
              rows={4}
              required
              value={claimReason}
              onChange={(e) => setClaimReason(e.target.value)}
              placeholder="Ví dụ: Ngày 15 mình đi gặp khách hàng nên quên chấm công ra lúc 17:30..."
              className="field-input"
            />
          </label>
        </form>
      </SlideOverSheet>

      <PayslipSheet
        payslip={selectedSlip}
        periodLabel={selectedSlip ? `Tháng ${selectedSlip.periodMonth}/${selectedSlip.periodYear}` : ''}
        legalEntityName={selectedSlip?.legalEntityName ?? ''}
        onClose={() => setSelectedSlip(null)}
      />
    </div>
  );
}
