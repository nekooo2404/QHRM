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
  Lock,
  Mail,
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
  const { apiCtx, bootstrap, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();
  const legalEntities = bootstrap?.legalEntities ?? [];

  const [tab, setTab] = useState<'operations' | 'shifts'>('operations');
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

  const { data, isLoading } = useQuery({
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

  if (isLoading || !data) {
    return <TableSkeleton rows={6} />;
  }

  const periods = periodsData ?? [];
  const shifts = shiftsData ?? [];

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

  async function handleAggregatePeriod(e: React.FormEvent) {
    e.preventDefault();
    const targetLe = aggLeId || apiCtx.legalEntityId || legalEntities[0]?.id || '';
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
      toast.success(`Đã tổng hợp công thực tế kỳ ${aggPeriod} cho ${res.aggregatedEmployees} nhân sự ACTIVE.`);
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
      toast.success(`Đã chốt kỳ chấm công ${closeTargetPeriod.period} (CLOSED). Dữ liệu đã khóa sẵn sàng tính lương.`);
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
      toast.success(`Đã mở lại kỳ công ${reopenTargetPeriod.period} (REOPENED) và ghi nhận nhật ký kiểm toán.`);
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
        toast.success('Đã tạo ca làm việc mới.');
      }
      setShiftEditingId(null);
      setShiftForm({
        legalEntityId: targetLe,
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
      await queryClient.invalidateQueries({ queryKey: ['work-shifts'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleDeleteShift(id: string) {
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
      {/* Sub-navigation */}
      <div className="inline-flex rounded-xl p-1" style={{ background: 'var(--surface-subtle)' }}>
        <button
          type="button"
          onClick={() => setTab('operations')}
          className="pressable inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium"
          style={{
            background: tab === 'operations' ? 'var(--surface-elevated)' : 'transparent',
            color: tab === 'operations' ? 'var(--ink-primary)' : 'var(--ink-secondary)',
          }}
        >
          <Clock className="h-4 w-4" /> Chấm công & Chốt kỳ tháng ({periods.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('shifts')}
          className="pressable inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium"
          style={{
            background: tab === 'shifts' ? 'var(--surface-elevated)' : 'transparent',
            color: tab === 'shifts' ? 'var(--ink-primary)' : 'var(--ink-secondary)',
          }}
        >
          <SlidersHorizontal className="h-4 w-4" /> Quản lý Ca làm việc (Work Shifts)
        </button>
      </div>

      {tab === 'shifts' ? (
        <div className="space-y-5">
          <form onSubmit={handleSaveShift} className="apple-card space-y-4 p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">
                {shiftEditingId ? 'Cập nhật Ca làm việc' : 'Thiết lập Ca làm việc mới (Ca hành chính / Ca đêm / Ca xoay)'}
              </h2>
              {shiftEditingId && (
                <button
                  type="button"
                  onClick={() => setShiftEditingId(null)}
                  className="text-xs hover:underline"
                  style={{ color: 'var(--ink-tertiary)' }}
                >
                  Hủy sửa
                </button>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-4 text-xs">
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Pháp nhân</span>
                <select
                  disabled={Boolean(shiftEditingId)}
                  value={shiftForm.legalEntityId || legalEntities[0]?.id || ''}
                  onChange={(e) => setShiftForm({ ...shiftForm, legalEntityId: e.target.value })}
                  className="w-full rounded-xl px-3 py-2 text-sm outline-none disabled:opacity-60"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                >
                  {legalEntities.map((le) => (
                    <option key={le.id} value={le.id}>{le.code} — {le.name}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Mã ca</span>
                <input
                  required
                  placeholder="VD: HC-0800"
                  value={shiftForm.code}
                  onChange={(e) => setShiftForm({ ...shiftForm, code: e.target.value })}
                  className="w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span style={{ color: 'var(--ink-secondary)' }}>Tên ca làm việc</span>
                <input
                  required
                  placeholder="VD: Ca Hành chính 08:00 – 17:00"
                  value={shiftForm.name}
                  onChange={(e) => setShiftForm({ ...shiftForm, name: e.target.value })}
                  className="w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Giờ vào (HH:mm)</span>
                <input
                  required
                  value={shiftForm.startTime}
                  onChange={(e) => setShiftForm({ ...shiftForm, startTime: e.target.value })}
                  className="tabular-nums w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Giờ ra (HH:mm)</span>
                <input
                  required
                  value={shiftForm.endTime}
                  onChange={(e) => setShiftForm({ ...shiftForm, endTime: e.target.value })}
                  className="tabular-nums w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Nghỉ giữa ca (phút)</span>
                <input
                  type="number"
                  min={0}
                  max={240}
                  value={shiftForm.breakMinutes}
                  onChange={(e) => setShiftForm({ ...shiftForm, breakMinutes: Number(e.target.value) })}
                  className="tabular-nums w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Ân hạn trễ (phút) / Giờ chuẩn</span>
                <div className="flex gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={shiftForm.graceMinutes}
                    onChange={(e) => setShiftForm({ ...shiftForm, graceMinutes: Number(e.target.value) })}
                    className="tabular-nums w-1/2 rounded-xl px-2.5 py-2 text-sm outline-none"
                    style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                    aria-label="Phút ân hạn"
                  />
                  <input
                    type="number"
                    step={0.5}
                    min={1}
                    max={16}
                    value={shiftForm.standardHours}
                    onChange={(e) => setShiftForm({ ...shiftForm, standardHours: Number(e.target.value) })}
                    className="tabular-nums w-1/2 rounded-xl px-2.5 py-2 text-sm outline-none"
                    style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                    aria-label="Giờ chuẩn"
                  />
                </div>
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4 text-xs" style={{ color: 'var(--ink-secondary)' }}>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={shiftForm.isNightShift}
                    onChange={(e) => setShiftForm({ ...shiftForm, isNightShift: e.target.checked })}
                  />
                  Ca đêm (22:00–06:00, phụ cấp +{Math.round(shiftForm.nightPremiumRate * 100)}%)
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={shiftForm.isRotating}
                    onChange={(e) => setShiftForm({ ...shiftForm, isRotating: e.target.checked })}
                  />
                  Ca xoay (Rotating Shift)
                </label>
              </div>
              <button
                type="submit"
                className="pressable inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium text-white"
                style={{ background: 'var(--accent-primary)' }}
              >
                <Plus className="h-3.5 w-3.5" /> {shiftEditingId ? 'Lưu ca' : 'Tạo ca làm việc'}
              </button>
            </div>
          </form>

          <div className="apple-card overflow-hidden">
            <div className="border-b px-5 py-3.5" style={{ borderColor: 'var(--border-hairline)' }}>
              <h3 className="text-sm font-semibold">Danh mục Ca làm việc đang hoạt động ({shifts.length})</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-xs uppercase tracking-[0.04em]" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                    <th className="px-4 py-2.5">Pháp nhân</th>
                    <th className="px-4 py-2.5">Mã & Tên ca</th>
                    <th className="px-4 py-2.5">Khung giờ</th>
                    <th className="px-4 py-2.5">Nghỉ / Ân hạn / Chuẩn</th>
                    <th className="px-4 py-2.5">Đặc tính</th>
                    <th className="px-4 py-2.5 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {shifts.map((s: any) => (
                    <tr key={s.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                      <td className="px-4 py-2.5 text-xs font-medium">{s.legalEntityCode}</td>
                      <td className="px-4 py-2.5">
                        <span className="font-mono text-xs font-semibold" style={{ color: 'var(--accent-primary)' }}>{s.code}</span>{' '}
                        <span className="font-medium">{s.name}</span>
                      </td>
                      <td className="px-4 py-2.5 tabular-nums text-xs">{s.startTime} → {s.endTime}</td>
                      <td className="px-4 py-2.5 tabular-nums text-xs" style={{ color: 'var(--ink-secondary)' }}>
                        Nghỉ {s.breakMinutes}p · Trễ ≤{s.graceMinutes}p · {s.standardHours}h
                      </td>
                      <td className="px-4 py-2.5 text-xs">
                        {s.isNightShift ? (
                          <span className="rounded-full px-2 py-0.5 font-medium" style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}>
                            Ca đêm (+{Math.round(s.nightPremiumRate * 100)}%)
                          </span>
                        ) : (
                          <span style={{ color: 'var(--ink-tertiary)' }}>Ca ngày</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right">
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
                            }}
                            className="pressable rounded-lg p-1.5"
                            style={{ background: 'var(--surface-subtle)' }}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteShift(s.id)}
                            className="pressable rounded-lg p-1.5"
                            style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Real Monthly Attendance Aggregation & Period Closing Control */}
          <div className="apple-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--accent-primary)' }}>
                  Kỳ Chấm công Tháng (Attendance Period Aggregation & Lock)
                </p>
                <h2 className="text-sm font-semibold">
                  Tổng hợp ngày công, phép hưởng lương & OT từ chấm công ngày → Chốt khóa kỳ (CLOSED) trước khi tính lương
                </h2>
              </div>
              <form onSubmit={handleAggregatePeriod} className="flex flex-wrap items-center gap-2">
                <select
                  value={aggLeId || apiCtx.legalEntityId || legalEntities[0]?.id || ''}
                  onChange={(e) => setAggLeId(e.target.value)}
                  className="rounded-xl px-2.5 py-1.5 text-xs outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                >
                  {legalEntities.map((le) => (
                    <option key={le.id} value={le.id}>{le.code}</option>
                  ))}
                </select>
                <input
                  type="month"
                  required
                  value={aggPeriod}
                  onChange={(e) => setAggPeriod(e.target.value)}
                  className="tabular-nums rounded-xl px-2.5 py-1.5 text-xs outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={aggStdDays}
                  onChange={(e) => setAggStdDays(Number(e.target.value))}
                  className="tabular-nums w-16 rounded-xl px-2.5 py-1.5 text-xs outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                  title="Công chuẩn tháng"
                />
                <button
                  type="submit"
                  className="pressable inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium text-white"
                  style={{ background: 'var(--accent-primary)' }}
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Tổng hợp công tháng
                </button>
              </form>
            </div>

            {periods.length > 0 && (
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {periods.map((p: any) => (
                  <div key={p.id} className="rounded-xl p-3.5 text-xs space-y-2" style={{ background: 'var(--surface-canvas)' }}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold tabular-nums">
                        {p.legalEntityCode} · Kỳ {p.period}
                      </span>
                      <StatusPill status={p.status} />
                    </div>
                    <p className="tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                      Công chuẩn: {p.standardWorkDays} ngày · Tổng hợp:{' '}
                      {p.aggregatedAt ? p.aggregatedAt.slice(0, 16).replace('T', ' ') : '—'}
                    </p>
                    {p.closedBy && (
                      <p style={{ color: 'var(--ink-tertiary)' }}>Chốt bởi: {p.closedBy}</p>
                    )}
                    <div className="flex justify-end gap-1.5 pt-1">
                      {p.status !== 'CLOSED' ? (
                        <button
                          type="button"
                          onClick={() => setCloseTargetPeriod(p)}
                          className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium text-white"
                          style={{ background: 'var(--accent-primary)' }}
                        >
                          <Lock className="h-3 w-3" /> Chốt kỳ công
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setReopenTargetPeriod(p)}
                          className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium"
                          style={{ background: 'var(--status-warning-bg)', color: 'var(--status-warning)' }}
                        >
                          <Unlock className="h-3 w-3" /> Mở lại kỳ
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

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
                    <th className="px-4 py-2.5">Công / Phép lương / OT</th>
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
                        {c.workedDays} công · {Number(c.paidLeaveDays ?? 0)} phép · {c.otHours}h OT · {c.approvedEarlyLateCount} đi sớm/về muộn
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
                Áp dụng cấu hình Ca làm việc (work_shifts) thực của từng Pháp nhân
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
        </>
      )}

      {/* Reopen Period Modal */}
      {reopenTargetPeriod && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'var(--surface-scrim)', backdropFilter: 'blur(4px)' }}
          onClick={() => setReopenTargetPeriod(null)}
        >
          <form
            onSubmit={handleReopenPeriod}
            onClick={(e) => e.stopPropagation()}
            className="apple-sheet w-full max-w-md rounded-2xl p-6 space-y-4"
          >
            <h3 className="text-base font-semibold">
              Mở lại kỳ công {reopenTargetPeriod.period} ({reopenTargetPeriod.legalEntityCode})
            </h3>
            <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              Mọi thao tác mở lại kỳ công đã chốt đều được lưu vĩnh viễn vào Nhật ký Kiểm toán Bất biến.
            </p>
            <textarea
              required
              minLength={5}
              rows={3}
              value={reopenReason}
              onChange={(e) => setReopenReason(e.target.value)}
              placeholder="Nhập lý do mở lại kỳ chấm công (tối thiểu 5 ký tự)..."
              className="w-full rounded-xl p-3 text-sm outline-none"
              style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReopenTargetPeriod(null)}
                className="pressable rounded-xl px-4 py-2 text-xs font-medium"
                style={{ background: 'var(--surface-subtle)' }}
              >
                Hủy
              </button>
              <button
                type="submit"
                className="pressable rounded-xl px-4 py-2 text-xs font-medium text-white"
                style={{ background: 'var(--accent-primary)' }}
              >
                Xác nhận Mở lại
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmActionDialog
        open={Boolean(closeTargetPeriod)}
        title={`Chốt khóa kỳ chấm công ${closeTargetPeriod?.period ?? ''}`}
        description="Sau khi chuyển sang CLOSED, nhân sự và file Excel sẽ không thể check-in hay ghi đè chấm công vào kỳ này. Kỳ lương tháng sẽ sử dụng số công và phép đã tổng hợp."
        confirmLabel="Chốt kỳ công (CLOSED)"
        confirmKeyword="CLOSE"
        tone="warning"
        onCancel={() => setCloseTargetPeriod(null)}
        onConfirm={() => handleClosePeriod(false)}
      />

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
    OPEN: { bg: 'var(--accent-soft)', color: 'var(--accent-primary)', label: 'Đang mở (OPEN)' },
    CLOSED: { bg: 'var(--status-success-bg)', color: 'var(--status-success)', label: 'Đã chốt (CLOSED)' },
    REOPENED: { bg: 'var(--status-warning-bg)', color: 'var(--status-warning)', label: 'Mở lại (REOPENED)' },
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
