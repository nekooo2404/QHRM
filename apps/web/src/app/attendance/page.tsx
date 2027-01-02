'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  BellRing,
  CalendarDays,
  CalendarRange,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  FileSpreadsheet,
  Lock,
  Mail,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useWorkspace } from '@/components/WorkspaceProvider';
import { ConfirmActionDialog } from '@/components/ConfirmActionDialog';
import { SlideOverSheet } from '@/components/SlideOverSheet';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { PageHeader } from '@/components/PageHeader';
import { TableSkeleton } from '@/components/Skeletons';
import {
  ShiftRosterMatrixTab,
  WorkLocationsTab,
} from '@/components/AttendanceWave1Tabs';

const REQUEST_TYPE_LABELS: Record<string, string> = {
  LEAVE: 'Nghỉ phép',
  OVERTIME: 'Tăng ca',
  ATTENDANCE_CORRECTION: 'Giải trình công',
  EARLY_ARRIVAL: 'Đăng ký đi sớm',
  LATE_DEPARTURE: 'Đăng ký về muộn',
  ATTENDANCE_CLAIM: 'Báo sai công',
};

export default function AttendancePage() {
  const { apiCtx, bootstrap, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();
  const legalEntities = bootstrap?.legalEntities ?? [];

  const [tab, setTab] = useState<'daily' | 'roster' | 'locations' | 'periods' | 'shifts'>('daily');
  const [showHolidays, setShowHolidays] = useState(false);
  const [sendingReminders, setSendingReminders] = useState(false);

  // Slide-over sheets
  const [importSheetOpen, setImportSheetOpen] = useState(false);
  const [aggregateSheetOpen, setAggregateSheetOpen] = useState(false);
  const [shiftSheetOpen, setShiftSheetOpen] = useState(false);

  const [vendor, setVendor] = useState<'ZKTECO' | 'HIKVISION' | 'RONALD_JACK' | 'GENERIC'>('ZKTECO');
  const [confirmBulkEmail, setConfirmBulkEmail] = useState(false);

  // Period aggregation & close state
  const [aggLeId, setAggLeId] = useState('');
  const [aggPeriod, setAggPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [aggStdDays, setAggStdDays] = useState(22);
  const [closeTargetPeriod, setCloseTargetPeriod] = useState<any>(null);
  const [reopenTargetPeriod, setReopenTargetPeriod] = useState<any>(null);
  const [reopenReason, setReopenReason] = useState('');

  // Shift CRUD state
  const [shiftEditingId, setShiftEditingId] = useState<string | null>(null);
  const [shiftForm, setShiftForm] = useState({
    legalEntityId: '',
    code: '',
    name: '',
    startTime: '08:00',
    endTime: '17:00',
    breakMinutes: 60,
    graceMinutes: 15,
    standardHours: 8,
    isNightShift: false,
    isRotating: false,
    nightStartTime: '22:00',
    nightEndTime: '06:00',
    nightPremiumRate: 0.3,
  });

  const { data, isLoading, error } = useQuery({
    queryKey: ['attendance-summary', apiCtx.actorEmail, apiCtx.legalEntityId],
    queryFn: () => apiRequest<any>('/api/v1/attendance-leave/summary', apiCtx),
  });

  const { data: periodsData } = useQuery({
    queryKey: ['attendance-periods', apiCtx.actorEmail, apiCtx.legalEntityId],
    queryFn: () => apiRequest<any[]>('/api/v1/attendance-leave/periods', apiCtx),
  });

  const { data: shiftsData } = useQuery({
    queryKey: ['work-shifts', apiCtx.actorEmail, apiCtx.legalEntityId],
    enabled: tab === 'shifts',
    queryFn: () => apiRequest<any[]>('/api/v1/attendance-leave/shifts', apiCtx),
  });

  if (error) {
    return (
      <div className="apple-card p-6 text-sm" style={{ color: 'var(--status-danger)' }}>
        {error instanceof Error ? error.message : 'Không thể tải dữ liệu chấm công.'}
      </div>
    );
  }

  if (isLoading || !data) {
    return <TableSkeleton rows={6} />;
  }

  const periods = periodsData ?? [];
  const shifts = shiftsData ?? [];
  const pendingApprovals = (data.approvals ?? []).filter(
    (r: any) =>
      r.status === 'PENDING_MANAGER' || r.status === 'PENDING_HR' || r.status === 'PENDING_ADMIN',
  );

  async function handleApproveFlagged(recordId: string) {
    try {
      await apiRequest(`/api/v1/attendance-leave/records/${recordId}/approve-exception`, apiCtx, {
        method: 'POST',
        body: JSON.stringify({ note: 'Đã xác nhận ngoại lệ chấm công' }),
      });
      toast.success('Đã duyệt hợp lệ lượt chấm công ngoài vùng.');
      await queryClient.invalidateQueries({ queryKey: ['attendance-summary'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleSendReminders() {
    setSendingReminders(true);
    try {
      const res = await apiRequest<{ remindedCount: number; workDate: string }>(
        `/api/v1/attendance-leave/send-reminders?workDate=${encodeURIComponent(data.activeWorkDate)}`,
        apiCtx,
        { method: 'POST' },
      );
      if (res.remindedCount === 0) {
        toast.info(`Ngày ${res.workDate} không có nhân viên nào quên chấm công.`);
      } else {
        toast.success(`Đã gửi nhắc chấm công (In-App + Email) tới ${res.remindedCount} nhân viên.`);
      }
    } catch (err) {
      handleApiError(err);
    } finally {
      setSendingReminders(false);
    }
  }

  function openNewShiftSheet() {
    setShiftEditingId(null);
    setShiftForm({
      legalEntityId: legalEntities[0]?.id ?? '',
      code: '',
      name: '',
      startTime: '08:00',
      endTime: '17:00',
      breakMinutes: 60,
      graceMinutes: 15,
      standardHours: 8,
      isNightShift: false,
      isRotating: false,
      nightStartTime: '22:00',
      nightEndTime: '06:00',
      nightPremiumRate: 0.3,
    });
    setShiftSheetOpen(true);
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
      const res = await apiRequest<{ queuedCount: number }>(
        '/api/v1/attendance-leave/send-confirmation-emails',
        apiCtx,
        { method: 'POST' },
      );
      toast.success(`Đang gửi email xác nhận công tới ${res.queuedCount} nhân viên.`);
      setConfirmBulkEmail(false);
      await queryClient.invalidateQueries({ queryKey: ['attendance-summary'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleAggregatePeriod(e: React.FormEvent) {
    e.preventDefault();
    const scopedEntity =
      apiCtx.legalEntityId && apiCtx.legalEntityId !== 'ALL' ? apiCtx.legalEntityId : '';
    const targetLe = aggLeId || scopedEntity || legalEntities[0]?.id || '';
    if (!targetLe) return;
    try {
      const res = await apiRequest<{ aggregatedEmployees: number }>(
        '/api/v1/attendance-leave/periods/aggregate',
        apiCtx,
        {
          method: 'POST',
          body: JSON.stringify({
            legalEntityId: targetLe,
            period: aggPeriod,
            standardWorkDays: Number(aggStdDays),
          }),
        },
      );
      toast.success(`Đã tổng hợp xong công tháng ${aggPeriod} cho ${res.aggregatedEmployees} nhân viên.`);
      setAggregateSheetOpen(false);
      setTab('periods');
      await queryClient.invalidateQueries({ queryKey: ['attendance-periods'] });
      await queryClient.invalidateQueries({ queryKey: ['attendance-summary'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleClosePeriod(allowPendingOverride = false) {
    if (!closeTargetPeriod) return;
    try {
      await apiRequest(`/api/v1/attendance-leave/periods/${closeTargetPeriod.id}/close`, apiCtx, {
        method: 'POST',
        body: JSON.stringify({ allowPendingOverride }),
      });
      toast.success(`Đã chốt kỳ công tháng ${closeTargetPeriod.period}. Bạn có thể chuyển sang tính lương.`);
      setCloseTargetPeriod(null);
      await queryClient.invalidateQueries({ queryKey: ['attendance-periods'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleReopenPeriod(e: React.FormEvent) {
    e.preventDefault();
    if (!reopenTargetPeriod) return;
    try {
      await apiRequest(`/api/v1/attendance-leave/periods/${reopenTargetPeriod.id}/reopen`, apiCtx, {
        method: 'POST',
        body: JSON.stringify({ reason: reopenReason }),
      });
      toast.success(`Đã mở lại kỳ công tháng ${reopenTargetPeriod.period}.`);
      setReopenTargetPeriod(null);
      setReopenReason('');
      await queryClient.invalidateQueries({ queryKey: ['attendance-periods'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleSaveShift(e: React.FormEvent) {
    e.preventDefault();
    const targetLe = shiftForm.legalEntityId || legalEntities[0]?.id || '';
    if (!targetLe) return;
    try {
      const payload = {
        ...shiftForm,
        legalEntityId: targetLe,
        breakMinutes: Number(shiftForm.breakMinutes),
        graceMinutes: Number(shiftForm.graceMinutes),
        standardHours: Number(shiftForm.standardHours),
        nightPremiumRate: Number(shiftForm.nightPremiumRate),
      };
      if (shiftEditingId) {
        const { legalEntityId: _le, ...patch } = payload;
        await apiRequest(`/api/v1/attendance-leave/shifts/${shiftEditingId}`, apiCtx, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
        toast.success('Đã cập nhật ca làm việc.');
      } else {
        await apiRequest('/api/v1/attendance-leave/shifts', apiCtx, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        toast.success('Đã thêm ca làm việc mới.');
      }
      setShiftSheetOpen(false);
      setShiftEditingId(null);
      await queryClient.invalidateQueries({ queryKey: ['work-shifts'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleDeleteShift(id: string) {
    if (!window.confirm('Bạn có chắc muốn xóa ca làm việc này?')) return;
    try {
      await apiRequest(`/api/v1/attendance-leave/shifts/${id}`, apiCtx, { method: 'DELETE' });
      toast.success('Đã xóa ca làm việc.');
      await queryClient.invalidateQueries({ queryKey: ['work-shifts'] });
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
      const res = await apiRequest<{ importedCount: number; errorCount: number }>(
        '/api/v1/attendance-leave/import-excel',
        apiCtx,
        {
          method: 'POST',
          body: JSON.stringify({ fileName: file.name, contentBase64: base64, vendor }),
        },
      );
      toast.success(`Đã nhập ${res.importedCount} dòng chấm công từ Excel${res.errorCount > 0 ? ` (${res.errorCount} dòng chưa hợp lệ)` : ''}.`);
      e.target.value = '';
      setImportSheetOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['attendance-summary'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Chấm công & Nghỉ phép"
        description="Duyệt đơn hằng ngày, nhập dữ liệu máy chấm công và chốt công cuối tháng."
        actions={
          tab === 'shifts' ? (
            <button type="button" onClick={openNewShiftSheet} className="btn-primary">
              <Plus className="h-4 w-4" />
              Thêm ca làm việc
            </button>
          ) : (
            <>
              <button type="button" onClick={() => setImportSheetOpen(true)} className="btn-secondary">
                <FileSpreadsheet className="h-4 w-4" style={{ color: 'var(--status-success)' }} />
                Nhập công Excel
              </button>
              <button type="button" onClick={() => setAggregateSheetOpen(true)} className="btn-primary">
                <RefreshCw className="h-4 w-4" />
                Tổng hợp công tháng
              </button>
            </>
          )
        }
      />

      {/* Accessible Segmented Tabs */}
      <SegmentedTabs
        ariaLabel="Chế độ xem Chấm công"
        value={tab}
        onChange={setTab}
        items={[
          {
            id: 'daily',
            label: 'Hằng ngày & Duyệt đơn',
            badge: pendingApprovals.length > 0 ? String(pendingApprovals.length) : undefined,
            badgeTone: 'warning',
            icon: Clock,
          },
          { id: 'roster', label: 'Bảng phân ca', icon: CalendarRange },
          { id: 'locations', label: 'Địa điểm chấm công', icon: MapPin },
          { id: 'periods', label: 'Chốt công tháng', count: periods.length, icon: Lock },
          { id: 'shifts', label: 'Ca làm việc', icon: SlidersHorizontal },
        ]}
      />

      {tab === 'roster' && <ShiftRosterMatrixTab legalEntities={legalEntities} />}
      {tab === 'locations' && <WorkLocationsTab legalEntities={legalEntities} />}

      {/* TAB 1: Daily Operations & Approvals */}
      {tab === 'daily' && (
        <div className="space-y-6">
          {/* Calm Status Summary Strip */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="apple-card p-5">
              <p className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>Kỳ chấm công hiện tại</p>
              <p className="tabular-nums mt-1.5 text-xl font-semibold">{data.closeBrief.period}</p>
              <p className="mt-1 text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                {data.closeBrief.totalEmployees} nhân viên · {data.closeBrief.anomaliesCount} bất thường
              </p>
            </div>
            <div className="apple-card p-5">
              <p className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>Xác nhận bảng công</p>
              <p className="tabular-nums mt-1.5 text-xl font-semibold" style={{ color: 'var(--accent-primary)' }}>
                {data.closeBrief.confirmedCount ?? 0} / {data.closeBrief.totalEmployees}
              </p>
              <p className="mt-1 text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                {data.closeBrief.claimedCount ?? 0} phản hồi sai công cần xử lý
              </p>
            </div>
            <div className="apple-card flex flex-col justify-between gap-2 p-5">
              <div>
                <p className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>Gửi nhân viên kiểm tra công</p>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                  Hệ thống tự gửi email riêng tới từng nhân viên
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmBulkEmail(true)}
                className="btn-secondary w-full min-h-[38px] text-xs"
              >
                <Send className="h-3.5 w-3.5" />
                Gửi email xác nhận công
              </button>
            </div>
          </div>

          {/* Approval Inbox */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">
                Đơn từ cần duyệt ({data.approvals.length})
              </h2>
            </div>

            {data.approvals.length === 0 ? (
              <div className="apple-card flex flex-col items-center justify-center gap-1.5 py-10 text-center">
                <CheckCircle2 className="h-7 w-7" style={{ color: 'var(--status-success)' }} />
                <p className="text-sm font-medium">Không có đơn nào đang chờ duyệt</p>
                <p className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                  Mọi đơn nghỉ phép, tăng ca và giải trình đều đã được xử lý gọn gàng.
                </p>
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {data.approvals.map((req: any) => {
                  const isPending =
                    req.status === 'PENDING_MANAGER' ||
                    req.status === 'PENDING_HR' ||
                    req.status === 'PENDING_ADMIN';
                  return (
                    <div key={req.id} className="apple-card flex flex-col justify-between gap-3 p-5">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold">{req.employeeName}</span>
                          <StatusPill status={req.status} />
                        </div>
                        <p className="mt-1 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                          {REQUEST_TYPE_LABELS[req.requestType] ?? req.requestType} · {req.startDate} → {req.endDate} ({req.daysOrHours}{' '}
                          {req.requestType === 'LEAVE' ? 'ngày' : 'giờ/lần'})
                        </p>
                        <p className="mt-2.5 text-sm leading-relaxed">{req.reason}</p>
                      </div>
                      {isPending && (
                        <div className="flex items-center justify-end gap-2 border-t pt-3" style={{ borderColor: 'var(--border-hairline)' }}>
                          <button
                            type="button"
                            onClick={() => handleDecide(req.id, 'REJECT')}
                            className="pressable inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium"
                            style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
                          >
                            <X className="h-3.5 w-3.5" /> Từ chối
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDecide(req.id, 'APPROVE')}
                            className="btn-primary min-h-[38px] px-4 py-1.5 text-xs"
                          >
                            <Check className="h-3.5 w-3.5" /> Phê duyệt
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Daily Attendance Matrix */}
          <section className="apple-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-4" style={{ borderColor: 'var(--border-hairline)' }}>
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                <h2 className="text-sm font-semibold">Bảng chấm công ngày {data.activeWorkDate}</h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={sendingReminders}
                  onClick={() => void handleSendReminders()}
                  className="btn-secondary min-h-[34px] px-3 py-1 text-xs"
                >
                  <BellRing className="h-3.5 w-3.5" style={{ color: 'var(--status-warning)' }} />
                  {sendingReminders ? 'Đang nhắc...' : 'Nhắc quên chấm công'}
                </button>
              {data.publicHolidays?.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowHolidays((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium"
                  style={{ color: 'var(--accent-primary)' }}
                >
                  <CalendarDays className="h-3.5 w-3.5" />
                  Lịch nghỉ lễ năm nay ({data.publicHolidays.length})
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showHolidays ? 'rotate-180' : ''}`} />
                </button>
              )}
              </div>
            </div>

            {showHolidays && data.publicHolidays?.length > 0 && (
              <div className="flex flex-wrap gap-2 border-b px-5 py-3.5" style={{ borderColor: 'var(--border-hairline)', background: 'var(--surface-canvas)' }}>
                {data.publicHolidays.map((h: any) => (
                  <span
                    key={h.date}
                    className="rounded-lg px-2.5 py-1 text-xs tabular-nums"
                    style={{ background: 'var(--surface-elevated)', color: 'var(--ink-secondary)' }}
                  >
                    <strong style={{ color: 'var(--ink-primary)' }}>{h.date}</strong> · {h.name}
                  </span>
                ))}
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-xs font-medium" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                    <th className="px-5 py-3">Nhân viên</th>
                    <th className="px-4 py-3">Đơn vị</th>
                    <th className="px-4 py-3">Giờ vào</th>
                    <th className="px-4 py-3">Giờ ra</th>
                    <th className="px-4 py-3">Tổng giờ</th>
                    <th className="px-5 py-3">Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {data.records.map((r: any) => (
                    <tr key={r.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                      <td className="px-5 py-3">
                        <div className="font-medium">{r.employeeName}</div>
                        <div className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>{r.employeeCode}</div>
                      </td>
                      <td className="px-4 py-3 text-xs font-medium">{r.legalEntityCode}</td>
                      <td className="px-4 py-3 tabular-nums">{r.checkInTime ?? '--:--'}</td>
                      <td className="px-4 py-3 tabular-nums">{r.checkOutTime ?? '--:--'}</td>
                      <td className="px-4 py-3 tabular-nums text-xs">
                        {r.workedHours}h
                        {r.otWeekdayHours > 0 ? ` (+${r.otWeekdayHours}h tăng ca)` : ''}
                        {r.otNightHours > 0 ? ` · ${r.otNightHours}h đêm` : ''}
                      </td>
                      <td className="px-5 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusPill status={r.status} />
                          {r.verificationStatus === 'FLAGGED_OUT_OF_ZONE' && (
                            <button
                              type="button"
                              onClick={() => void handleApproveFlagged(r.id)}
                              title={r.verificationReason ?? 'Ngoài vùng chấm công'}
                              className="pressable inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                              style={{
                                background: 'var(--status-warning-bg)',
                                color: 'var(--status-warning)',
                              }}
                            >
                              <MapPin className="h-3 w-3" />
                              Ngoài vùng · Duyệt
                            </button>
                          )}
                          {r.verificationStatus === 'APPROVED_EXCEPTION' && (
                            <span
                              className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                              style={{
                                background: 'var(--status-success-bg)',
                                color: 'var(--status-success)',
                              }}
                            >
                              Đã duyệt ngoại lệ
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: Monthly Period Close & Confirmations */}
      {tab === 'periods' && (
        <div className="space-y-6">
          {/* Guided 3-step visual strip */}
          <div className="apple-card grid gap-3 p-5 sm:grid-cols-3">
            <StepGuide step="1" title="Tổng hợp công tháng" desc="Tự động gom ngày công, phép và tăng ca của cả tháng." />
            <StepGuide step="2" title="Gửi nhân viên xác nhận" desc="Nhân viên kiểm tra số công và báo sai nếu có." />
            <StepGuide step="3" title="Chốt kỳ công" desc="Khóa dữ liệu để chuyển sang tính bảng lương chính xác." />
          </div>

          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">Danh sách kỳ công ({periods.length})</h2>
              <button
                type="button"
                onClick={() => setConfirmBulkEmail(true)}
                className="btn-secondary min-h-[38px] text-xs"
              >
                <Send className="h-3.5 w-3.5" />
                Gửi email xác nhận công
              </button>
            </div>

            {periods.length === 0 ? (
              <div className="apple-card flex flex-col items-center justify-center gap-3 py-12 text-center">
                <p className="text-sm font-medium">Chưa có kỳ công tháng nào được tổng hợp</p>
                <button type="button" onClick={() => setAggregateSheetOpen(true)} className="btn-primary">
                  <RefreshCw className="h-4 w-4" />
                  Tổng hợp kỳ công đầu tiên
                </button>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {periods.map((p: any) => (
                  <div key={p.id} className="apple-card flex flex-col justify-between gap-3 p-5 text-sm">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold tabular-nums">
                          Tháng {p.period} · {p.legalEntityCode}
                        </span>
                        <StatusPill status={p.status} />
                      </div>
                      <p className="mt-2 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                        Công chuẩn: {p.standardWorkDays} ngày
                      </p>
                      <p className="mt-0.5 text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                        Tổng hợp lúc: {p.aggregatedAt ? p.aggregatedAt.slice(0, 16).replace('T', ' ') : '—'}
                      </p>
                      {p.closedBy && (
                        <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                          Người chốt: {p.closedBy}
                        </p>
                      )}
                    </div>
                    <div className="flex justify-end border-t pt-3" style={{ borderColor: 'var(--border-hairline)' }}>
                      {p.status !== 'CLOSED' ? (
                        <button
                          type="button"
                          onClick={() => setCloseTargetPeriod(p)}
                          className="btn-primary min-h-[38px] px-3.5 py-1.5 text-xs"
                        >
                          <Lock className="h-3.5 w-3.5" /> Chốt kỳ công
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setReopenTargetPeriod(p)}
                          className="pressable inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium"
                          style={{ background: 'var(--status-warning-bg)', color: 'var(--status-warning)' }}
                        >
                          <Unlock className="h-3.5 w-3.5" /> Mở lại kỳ
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Employee Confirmations Tracker */}
          <section className="apple-card overflow-hidden">
            <div className="flex items-center gap-2 border-b px-5 py-4" style={{ borderColor: 'var(--border-hairline)' }}>
              <Mail className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
              <h3 className="text-sm font-semibold">
                Tình trạng xác nhận công của nhân viên ({data.confirmations.length})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-xs font-medium" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                    <th className="px-5 py-3">Nhân viên</th>
                    <th className="px-4 py-3">Công · Phép · Tăng ca</th>
                    <th className="px-4 py-3">Gửi email</th>
                    <th className="px-5 py-3">Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {data.confirmations.map((c: any) => (
                    <tr key={c.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                      <td className="px-5 py-3">
                        <div className="font-medium">{c.employeeName}</div>
                        <div className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>{c.email}</div>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-xs">
                        {c.workedDays} công · {Number(c.paidLeaveDays ?? 0)} phép · {c.otHours}h tăng ca
                      </td>
                      <td className="px-4 py-3 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                        {c.emailSentAt ? `Đã gửi (${c.emailSentAt.slice(11, 16)})` : 'Chưa gửi'}
                      </td>
                      <td className="px-5 py-3">
                        <StatusPill status={c.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: Work Shifts */}
      {tab === 'shifts' && (
        <div className="apple-card overflow-hidden">
          <div className="border-b px-5 py-4" style={{ borderColor: 'var(--border-hairline)' }}>
            <h2 className="text-sm font-semibold">Danh sách ca làm việc ({shifts.length})</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b text-xs font-medium" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                  <th className="px-5 py-3">Đơn vị</th>
                  <th className="px-4 py-3">Tên ca</th>
                  <th className="px-4 py-3">Khung giờ</th>
                  <th className="px-4 py-3">Quy định nghỉ & đi trễ</th>
                  <th className="px-4 py-3">Loại ca</th>
                  <th className="px-5 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {shifts.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-sm" style={{ color: 'var(--ink-tertiary)' }}>
                      Chưa có ca làm việc nào. Nhấn &ldquo;Thêm ca làm việc&rdquo; để thiết lập.
                    </td>
                  </tr>
                ) : (
                  shifts.map((s: any) => (
                    <tr key={s.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                      <td className="px-5 py-3 text-xs font-medium">{s.legalEntityCode}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium">{s.name}</div>
                        <div className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>Mã ca: {s.code}</div>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-sm font-medium">{s.startTime} – {s.endTime}</td>
                      <td className="px-4 py-3 tabular-nums text-xs" style={{ color: 'var(--ink-secondary)' }}>
                        Nghỉ {s.breakMinutes} phút · Ân hạn {s.graceMinutes} phút · {s.standardHours} giờ/ca
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {s.isNightShift ? (
                          <span className="rounded-full px-2.5 py-0.5 font-medium" style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}>
                            Ca đêm (+{Math.round(s.nightPremiumRate * 100)}%)
                          </span>
                        ) : (
                          <span style={{ color: 'var(--ink-secondary)' }}>Ca hành chính</span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setShiftEditingId(s.id);
                              setShiftForm({
                                legalEntityId: s.legalEntityId,
                                code: s.code,
                                name: s.name,
                                startTime: s.startTime,
                                endTime: s.endTime,
                                breakMinutes: s.breakMinutes,
                                graceMinutes: s.graceMinutes,
                                standardHours: s.standardHours,
                                isNightShift: s.isNightShift,
                                isRotating: s.isRotating,
                                nightStartTime: s.nightStartTime,
                                nightEndTime: s.nightEndTime,
                                nightPremiumRate: s.nightPremiumRate,
                              });
                              setShiftSheetOpen(true);
                            }}
                            className="pressable flex h-9 w-9 items-center justify-center rounded-xl"
                            style={{ background: 'var(--surface-subtle)' }}
                            aria-label="Sửa ca"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteShift(s.id)}
                            className="pressable flex h-9 w-9 items-center justify-center rounded-xl"
                            style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
                            aria-label="Xóa ca"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Slide-Over Sheet: Import Biometric Excel */}
      <SlideOverSheet
        open={importSheetOpen}
        title="Nhập dữ liệu máy chấm công"
        description="Chọn dòng máy chấm công công ty đang dùng rồi tải file Excel (.xlsx) lên."
        onClose={() => setImportSheetOpen(false)}
        width="md"
      >
        <div className="space-y-4">
          <Field label="Loại máy chấm công">
            <select value={vendor} onChange={(e) => setVendor(e.target.value as typeof vendor)} className="field-input">
              <option value="ZKTECO">Máy ZKTeco (.xlsx)</option>
              <option value="HIKVISION">Máy Hikvision (.xlsx)</option>
              <option value="RONALD_JACK">Máy Ronald Jack (.xlsx)</option>
              <option value="GENERIC">File Excel mẫu chuẩn</option>
            </select>
          </Field>
          <label className="btn-primary w-full cursor-pointer py-3">
            <FileSpreadsheet className="h-4 w-4" />
            Chọn file Excel từ máy tính
            <input type="file" accept=".xlsx" className="hidden" onChange={handleImportExcel} />
          </label>
        </div>
      </SlideOverSheet>

      {/* Slide-Over Sheet: Aggregate Monthly Attendance */}
      <SlideOverSheet
        open={aggregateSheetOpen}
        title="Tổng hợp công tháng"
        description="Hệ thống sẽ tự động cộng dồn ngày công, nghỉ phép hưởng lương và giờ tăng ca của toàn bộ nhân viên."
        onClose={() => setAggregateSheetOpen(false)}
        width="md"
        footer={
          <>
            <button type="button" onClick={() => setAggregateSheetOpen(false)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" form="aggregate-period-form" className="btn-primary">
              Bắt đầu tổng hợp
            </button>
          </>
        }
      >
        <form id="aggregate-period-form" onSubmit={handleAggregatePeriod} className="space-y-4">
          {legalEntities.length > 1 && (
            <Field label="Công ty thành viên">
              <select
                value={aggLeId || apiCtx.legalEntityId || legalEntities[0]?.id || ''}
                onChange={(e) => setAggLeId(e.target.value)}
                className="field-input"
              >
                {legalEntities.map((le) => (
                  <option key={le.id} value={le.id}>{le.name}</option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Tháng cần tổng hợp">
            <input type="month" required value={aggPeriod} onChange={(e) => setAggPeriod(e.target.value)} className="field-input tabular-nums" />
          </Field>
          <Field label="Số ngày công chuẩn trong tháng">
            <input type="number" min={1} max={31} required value={aggStdDays} onChange={(e) => setAggStdDays(Number(e.target.value))} className="field-input tabular-nums" />
          </Field>
        </form>
      </SlideOverSheet>

      {/* Slide-Over Sheet: Create / Edit Shift */}
      <SlideOverSheet
        open={shiftSheetOpen}
        title={shiftEditingId ? 'Cập nhật ca làm việc' : 'Thêm ca làm việc mới'}
        description="Cấu hình khung giờ vào ra, thời gian nghỉ trưa và quy định đi muộn."
        onClose={() => setShiftSheetOpen(false)}
        width="lg"
        footer={
          <>
            <button type="button" onClick={() => setShiftSheetOpen(false)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" form="shift-form" className="btn-primary">
              {shiftEditingId ? 'Lưu thay đổi' : 'Tạo ca làm việc'}
            </button>
          </>
        }
      >
        <form id="shift-form" onSubmit={handleSaveShift} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {legalEntities.length > 1 && (
              <Field label="Công ty thành viên">
                <select
                  disabled={Boolean(shiftEditingId)}
                  value={shiftForm.legalEntityId || legalEntities[0]?.id || ''}
                  onChange={(e) => setShiftForm({ ...shiftForm, legalEntityId: e.target.value })}
                  className="field-input"
                >
                  {legalEntities.map((le) => (
                    <option key={le.id} value={le.id}>{le.name}</option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Mã ca">
              <input required placeholder="VD: HC-0800" value={shiftForm.code} onChange={(e) => setShiftForm({ ...shiftForm, code: e.target.value })} className="field-input" />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Tên ca làm việc">
                <input required placeholder="VD: Ca hành chính 08:00 – 17:00" value={shiftForm.name} onChange={(e) => setShiftForm({ ...shiftForm, name: e.target.value })} className="field-input" />
              </Field>
            </div>
            <Field label="Giờ vào (HH:mm)">
              <input required value={shiftForm.startTime} onChange={(e) => setShiftForm({ ...shiftForm, startTime: e.target.value })} className="field-input tabular-nums" />
            </Field>
            <Field label="Giờ ra (HH:mm)">
              <input required value={shiftForm.endTime} onChange={(e) => setShiftForm({ ...shiftForm, endTime: e.target.value })} className="field-input tabular-nums" />
            </Field>
            <Field label="Nghỉ giữa ca (phút)">
              <input type="number" min={0} max={240} value={shiftForm.breakMinutes} onChange={(e) => setShiftForm({ ...shiftForm, breakMinutes: Number(e.target.value) })} className="field-input tabular-nums" />
            </Field>
            <Field label="Cho phép đi muộn (phút)">
              <input type="number" min={0} max={120} value={shiftForm.graceMinutes} onChange={(e) => setShiftForm({ ...shiftForm, graceMinutes: Number(e.target.value) })} className="field-input tabular-nums" />
            </Field>
            <Field label="Số giờ công chuẩn / ca">
              <input type="number" step={0.5} min={1} max={16} value={shiftForm.standardHours} onChange={(e) => setShiftForm({ ...shiftForm, standardHours: Number(e.target.value) })} className="field-input tabular-nums" />
            </Field>
          </div>
          <div className="space-y-2.5 rounded-xl p-4" style={{ background: 'var(--surface-canvas)' }}>
            <label className="flex cursor-pointer items-center gap-2.5 text-sm">
              <input
                type="checkbox"
                checked={shiftForm.isNightShift}
                onChange={(e) => setShiftForm({ ...shiftForm, isNightShift: e.target.checked })}
              />
              Ca làm đêm (22:00 – 06:00, tự động cộng phụ cấp +{Math.round(shiftForm.nightPremiumRate * 100)}%)
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 text-sm">
              <input
                type="checkbox"
                checked={shiftForm.isRotating}
                onChange={(e) => setShiftForm({ ...shiftForm, isRotating: e.target.checked })}
              />
              Ca xoay linh hoạt
            </label>
          </div>
        </form>
      </SlideOverSheet>

      {/* Slide-Over Sheet: Reopen Period */}
      <SlideOverSheet
        open={Boolean(reopenTargetPeriod)}
        title={`Mở lại kỳ công ${reopenTargetPeriod?.period ?? ''}`}
        description="Vui lòng ghi rõ lý do mở lại để lưu lịch sử điều chỉnh."
        onClose={() => setReopenTargetPeriod(null)}
        width="md"
        footer={
          <>
            <button type="button" onClick={() => setReopenTargetPeriod(null)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" form="reopen-period-form" className="btn-primary">
              Xác nhận mở lại
            </button>
          </>
        }
      >
        <form id="reopen-period-form" onSubmit={handleReopenPeriod} className="space-y-4">
          <Field label="Lý do mở lại kỳ công">
            <textarea
              required
              minLength={5}
              rows={4}
              value={reopenReason}
              onChange={(e) => setReopenReason(e.target.value)}
              placeholder="Ví dụ: Bổ sung giải trình công ngày 28 cho phòng Kinh doanh..."
              className="field-input"
            />
          </Field>
        </form>
      </SlideOverSheet>

      <ConfirmActionDialog
        open={Boolean(closeTargetPeriod)}
        title={`Chốt kỳ công tháng ${closeTargetPeriod?.period ?? ''}`}
        description="Sau khi chốt, nhân viên sẽ không thể chấm công bổ sung vào tháng này và hệ thống sẽ dùng số công này để tính bảng lương."
        confirmLabel="Chốt kỳ công"
        confirmKeyword="CHOT CONG"
        tone="warning"
        onCancel={() => setCloseTargetPeriod(null)}
        onConfirm={() => handleClosePeriod(false)}
      />

      <ConfirmActionDialog
        open={confirmBulkEmail}
        title="Gửi email xác nhận bảng công"
        description={`Hệ thống sẽ tự động gửi email tổng hợp giờ công tháng ${data.closeBrief.period} tới từng người trong ${data.confirmations.length} nhân viên.`}
        confirmLabel="Gửi ngay"
        tone="warning"
        onCancel={() => setConfirmBulkEmail(false)}
        onConfirm={handleSendBulkAttendanceEmails}
      />
    </div>
  );
}

function StepGuide({ step, title, desc }: { step: string; title: string; desc: string }) {
  return (
    <div className="flex items-start gap-3">
      <span
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
        style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}
      >
        {step}
      </span>
      <div>
        <p className="text-sm font-semibold">{title}</p>
        <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-secondary)' }}>{desc}</p>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
        {label}
      </span>
      {children}
    </label>
  );
}

function StatusPill({ status }: { status: string }) {
  const styles: Record<string, { bg: string; color: string; label: string }> = {
    OPEN: { bg: 'var(--accent-soft)', color: 'var(--accent-primary)', label: 'Đang mở' },
    CLOSED: { bg: 'var(--status-success-bg)', color: 'var(--status-success)', label: 'Đã chốt' },
    REOPENED: { bg: 'var(--status-warning-bg)', color: 'var(--status-warning)', label: 'Đang mở lại' },
    PRESENT: { bg: 'var(--status-success-bg)', color: 'var(--status-success)', label: 'Đúng giờ' },
    APPROVED: { bg: 'var(--status-success-bg)', color: 'var(--status-success)', label: 'Đã duyệt' },
    CONFIRMED: { bg: 'var(--status-success-bg)', color: 'var(--status-success)', label: 'Đã xác nhận' },
    RESOLVED: { bg: 'var(--status-success-bg)', color: 'var(--status-success)', label: 'Đã xử lý' },
    LATE: { bg: 'var(--status-warning-bg)', color: 'var(--status-warning)', label: 'Đi muộn' },
    PENDING_MANAGER: { bg: 'var(--status-warning-bg)', color: 'var(--status-warning)', label: 'Chờ quản lý' },
    PENDING_CONFIRMATION: { bg: 'var(--status-warning-bg)', color: 'var(--status-warning)', label: 'Chờ xác nhận' },
    PENDING_HR: { bg: 'var(--accent-soft)', color: 'var(--accent-primary)', label: 'Chờ nhân sự' },
    PENDING_ADMIN: { bg: 'var(--accent-soft)', color: 'var(--accent-primary)', label: 'Chờ lãnh đạo' },
    MISSING_CHECKOUT: { bg: 'var(--status-danger-bg)', color: 'var(--status-danger)', label: 'Quên chấm ra' },
    CLAIMED: { bg: 'var(--status-danger-bg)', color: 'var(--status-danger)', label: 'Có phản hồi' },
    REJECTED: { bg: 'var(--status-danger-bg)', color: 'var(--status-danger)', label: 'Từ chối' },
  };
  const s = styles[status] ?? { bg: 'var(--surface-subtle)', color: 'var(--ink-secondary)', label: status };
  return (
    <span className="inline-block rounded-full px-2.5 py-0.5 text-xs font-medium" style={{ background: s.bg, color: s.color }}>
      {s.label}
    </span>
  );
}
