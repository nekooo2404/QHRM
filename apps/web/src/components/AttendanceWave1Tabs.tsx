'use client';

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  MapPin,
  Pencil,
  Plus,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useWorkspace } from './WorkspaceProvider';
import { SlideOverSheet } from './SlideOverSheet';

function getMondayIso(offsetWeeks = 0): string {
  const now = new Date();
  const day = (now.getDay() + 6) % 7;
  const monday = new Date(now);
  monday.setDate(now.getDate() - day + offsetWeeks * 7);
  return monday.toISOString().slice(0, 10);
}

function buildWeekDays(mondayIso: string): Array<{ iso: string; label: string; shortDate: string; isWeekend: boolean }> {
  const names = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
  const base = new Date(`${mondayIso}T00:00:00`);
  return names.map((label, idx) => {
    const d = new Date(base);
    d.setDate(base.getDate() + idx);
    const iso = d.toISOString().slice(0, 10);
    return {
      iso,
      label,
      shortDate: `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`,
      isWeekend: idx >= 5,
    };
  });
}

export function ShiftRosterMatrixTab({ legalEntities }: { legalEntities: any[] }) {
  const { apiCtx, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();
  const [weekOffset, setWeekOffset] = useState(0);
  const [assignSheetOpen, setAssignSheetOpen] = useState(false);

  const mondayIso = useMemo(() => getMondayIso(weekOffset), [weekOffset]);
  const weekDays = useMemo(() => buildWeekDays(mondayIso), [mondayIso]);
  const sundayIso = weekDays[6].iso;

  const { data: roster } = useQuery({
    queryKey: ['shift-roster', apiCtx.actorEmail, apiCtx.legalEntityId, mondayIso],
    queryFn: () =>
      apiRequest<any>(
        `/api/v1/attendance-leave/roster?from=${mondayIso}&to=${sundayIso}`,
        apiCtx,
      ),
  });

  const [selectedEmpIds, setSelectedEmpIds] = useState<string[]>([]);
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [selectedShiftId, setSelectedShiftId] = useState('');
  const [selectedLocId, setSelectedLocId] = useState('');

  const employees: any[] = roster?.employees ?? [];
  const shifts: any[] = roster?.shifts ?? [];
  const locations: any[] = roster?.locations ?? [];
  const assignments: any[] = roster?.assignments ?? [];

  const assignmentMap = useMemo(() => {
    const map = new Map<string, any>();
    for (const a of assignments) {
      map.set(`${a.employeeId}:${a.workDate}`, a);
    }
    return map;
  }, [assignments]);

  function openBulkAssign() {
    setSelectedEmpIds(employees.map((e) => e.id));
    setSelectedDates(weekDays.filter((d) => !d.isWeekend).map((d) => d.iso));
    setSelectedShiftId(shifts[0]?.id ?? '');
    setSelectedLocId('');
    setAssignSheetOpen(true);
  }

  async function handleBulkAssign(e: React.FormEvent) {
    e.preventDefault();
    if (selectedEmpIds.length === 0 || selectedDates.length === 0 || !selectedShiftId) {
      toast.error('Vui lòng chọn ít nhất 1 nhân viên, 1 ngày và 1 ca làm việc.');
      return;
    }
    const targetLeId =
      employees.find((emp) => emp.id === selectedEmpIds[0])?.legalEntityId ??
      legalEntities[0]?.id;
    try {
      const res = await apiRequest<{ upserted: number }>(
        '/api/v1/attendance-leave/roster/assign',
        apiCtx,
        {
          method: 'POST',
          body: JSON.stringify({
            legalEntityId: targetLeId,
            employeeIds: selectedEmpIds,
            dates: selectedDates,
            shiftId: selectedShiftId,
            workLocationId: selectedLocId || null,
          }),
        },
      );
      toast.success(`Đã phân ca thành công cho ${res.upserted} lượt công.`);
      setAssignSheetOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['shift-roster'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleRemoveCell(id: string) {
    try {
      await apiRequest(`/api/v1/attendance-leave/roster/${id}`, apiCtx, { method: 'DELETE' });
      await queryClient.invalidateQueries({ queryKey: ['shift-roster'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setWeekOffset((w) => w - 1)}
            className="btn-secondary px-2.5 py-1.5 text-xs"
            aria-label="Tuần trước"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setWeekOffset(0)}
            className="btn-secondary px-3 py-1.5 text-xs font-medium"
          >
            Tuần {weekDays[0].shortDate} – {weekDays[6].shortDate}
          </button>
          <button
            type="button"
            onClick={() => setWeekOffset((w) => w + 1)}
            className="btn-secondary px-2.5 py-1.5 text-xs"
            aria-label="Tuần sau"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <button type="button" onClick={openBulkAssign} className="btn-primary">
          <Plus className="h-4 w-4" />
          Phân ca hàng loạt
        </button>
      </div>

      <div className="apple-card overflow-x-auto">
        <table className="w-full min-w-[780px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-secondary)' }}>
              <th className="px-4 py-3 font-semibold">Nhân viên</th>
              {weekDays.map((d) => (
                <th
                  key={d.iso}
                  className="px-2.5 py-3 text-center font-semibold"
                  style={{ opacity: d.isWeekend ? 0.65 : 1 }}
                >
                  <div>{d.label}</div>
                  <div className="text-[11px] font-normal tabular-nums">{d.shortDate}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
            {employees.map((emp) => (
              <tr key={emp.id}>
                <td className="px-4 py-2.5">
                  <div className="font-semibold">{emp.fullName}</div>
                  <div className="text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
                    {emp.employeeCode} · {emp.jobTitle}
                  </div>
                </td>
                {weekDays.map((d) => {
                  const cell = assignmentMap.get(`${emp.id}:${d.iso}`);
                  return (
                    <td key={d.iso} className="px-2 py-2 text-center align-middle">
                      {cell ? (
                        <div
                          className="group relative inline-flex flex-col items-center rounded-xl px-2.5 py-1.5 text-[11px] font-medium"
                          style={{
                            background: cell.isNightShift
                              ? 'var(--status-warning-bg)'
                              : 'var(--accent-soft)',
                            color: cell.isNightShift
                              ? 'var(--status-warning)'
                              : 'var(--accent-primary)',
                          }}
                        >
                          <span>{cell.shiftCode}</span>
                          <span className="text-[10px] opacity-80 tabular-nums">
                            {cell.startTime}–{cell.endTime}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleRemoveCell(cell.id)}
                            aria-label="Gỡ ca"
                            className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full opacity-75 transition-opacity hover:opacity-100 focus:opacity-100"
                            style={{ background: 'var(--status-danger)', color: '#ffffff' }}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
                          —
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <SlideOverSheet
        open={assignSheetOpen}
        onClose={() => setAssignSheetOpen(false)}
        title="Phân ca làm việc hàng loạt"
        description="Chọn nhân sự, các ngày trong tuần và ca làm việc áp dụng."
      >
        <form onSubmit={handleBulkAssign} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium">Ca làm việc *</label>
            <select
              required
              className="field-input"
              value={selectedShiftId}
              onChange={(e) => setSelectedShiftId(e.target.value)}
            >
              {shifts.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} — {s.name} ({s.startTime}–{s.endTime})
                </option>
              ))}
            </select>
          </div>

          {locations.length > 0 && (
            <div>
              <label className="mb-1 block text-xs font-medium">Địa điểm chấm công (tùy chọn)</label>
              <select
                className="field-input"
                value={selectedLocId}
                onChange={(e) => setSelectedLocId(e.target.value)}
              >
                <option value="">Mọi địa điểm của pháp nhân</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.code})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium">Các ngày áp dụng trong tuần</label>
            <div className="flex flex-wrap gap-1.5">
              {weekDays.map((d) => {
                const active = selectedDates.includes(d.iso);
                return (
                  <button
                    key={d.iso}
                    type="button"
                    onClick={() =>
                      setSelectedDates((prev) =>
                        active ? prev.filter((x) => x !== d.iso) : [...prev, d.iso],
                      )
                    }
                    className="rounded-xl px-3 py-1.5 text-xs font-medium transition-colors"
                    style={{
                      background: active ? 'var(--accent-primary)' : 'var(--surface-subtle)',
                      color: active ? '#fff' : 'var(--ink-primary)',
                    }}
                  >
                    {d.label} ({d.shortDate})
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-medium">Nhân viên ({selectedEmpIds.length}/{employees.length})</label>
              <button
                type="button"
                onClick={() =>
                  setSelectedEmpIds(
                    selectedEmpIds.length === employees.length ? [] : employees.map((e) => e.id),
                  )
                }
                className="text-xs font-medium hover:underline"
                style={{ color: 'var(--accent-primary)' }}
              >
                {selectedEmpIds.length === employees.length ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
              </button>
            </div>
            <div
              className="max-h-52 space-y-1 overflow-y-auto rounded-xl p-2"
              style={{ background: 'var(--surface-subtle)' }}
            >
              {employees.map((emp) => {
                const checked = selectedEmpIds.includes(emp.id);
                return (
                  <label key={emp.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedEmpIds((prev) =>
                          checked ? prev.filter((x) => x !== emp.id) : [...prev, emp.id],
                        )
                      }
                    />
                    <span className="font-medium">{emp.fullName}</span>
                    <span style={{ color: 'var(--ink-tertiary)' }}>({emp.employeeCode})</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAssignSheetOpen(false)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" className="btn-primary">
              Lưu phân ca
            </button>
          </div>
        </form>
      </SlideOverSheet>
    </div>
  );
}

export function WorkLocationsTab({ legalEntities }: { legalEntities: any[] }) {
  const { apiCtx, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);

  const [form, setForm] = useState({
    legalEntityId: legalEntities[0]?.id ?? '',
    code: '',
    name: '',
    address: '',
    latitude: '',
    longitude: '',
    radiusMeters: 150,
    allowedIpsText: '',
    requireGps: true,
    requireOfficeIp: false,
    allowOutOfZoneFlagged: true,
    active: true,
  });

  const { data: locations = [] } = useQuery({
    queryKey: ['work-locations', apiCtx.actorEmail, apiCtx.legalEntityId],
    queryFn: () => apiRequest<any[]>('/api/v1/attendance-leave/work-locations', apiCtx),
  });

  function openNew() {
    setEditingId(null);
    setForm({
      legalEntityId: legalEntities[0]?.id ?? '',
      code: '',
      name: '',
      address: '',
      latitude: '',
      longitude: '',
      radiusMeters: 150,
      allowedIpsText: '',
      requireGps: true,
      requireOfficeIp: false,
      allowOutOfZoneFlagged: true,
      active: true,
    });
    setSheetOpen(true);
  }

  function openEdit(loc: any) {
    setEditingId(loc.id);
    setForm({
      legalEntityId: loc.legalEntityId,
      code: loc.code,
      name: loc.name,
      address: loc.address ?? '',
      latitude: loc.latitude != null ? String(loc.latitude) : '',
      longitude: loc.longitude != null ? String(loc.longitude) : '',
      radiusMeters: loc.radiusMeters ?? 150,
      allowedIpsText: (loc.allowedIps ?? []).join(', '),
      requireGps: Boolean(loc.requireGps),
      requireOfficeIp: Boolean(loc.requireOfficeIp),
      allowOutOfZoneFlagged: Boolean(loc.allowOutOfZoneFlagged),
      active: Boolean(loc.active),
    });
    setSheetOpen(true);
  }

  function handleUseCurrentGps() {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      toast.error('Trình duyệt không hỗ trợ định vị GPS.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((prev) => ({
          ...prev,
          latitude: pos.coords.latitude.toFixed(6),
          longitude: pos.coords.longitude.toFixed(6),
        }));
        setLocating(false);
        toast.success('Đã lấy tọa độ hiện tại.');
      },
      () => {
        setLocating(false);
        toast.error('Không lấy được vị trí GPS. Vui lòng cấp quyền vị trí hoặc nhập tọa độ thủ công.');
      },
      { enableHighAccuracy: true, timeout: 8_000 },
    );
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    try {
      const allowedIps = form.allowedIpsText
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const payload = {
        legalEntityId: form.legalEntityId,
        code: form.code.trim(),
        name: form.name.trim(),
        address: form.address.trim() || undefined,
        latitude: form.latitude.trim() !== '' ? Number(form.latitude) : null,
        longitude: form.longitude.trim() !== '' ? Number(form.longitude) : null,
        radiusMeters: Number(form.radiusMeters),
        allowedIps,
        requireGps: form.requireGps,
        requireOfficeIp: form.requireOfficeIp,
        allowOutOfZoneFlagged: form.allowOutOfZoneFlagged,
        active: form.active,
      };
      if (editingId) {
        await apiRequest(`/api/v1/attendance-leave/work-locations/${editingId}`, apiCtx, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        toast.success('Đã cập nhật địa điểm chấm công.');
      } else {
        await apiRequest('/api/v1/attendance-leave/work-locations', apiCtx, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        toast.success('Đã thêm địa điểm chấm công mới.');
      }
      setSheetOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['work-locations'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleDelete(id: string) {
    try {
      await apiRequest(`/api/v1/attendance-leave/work-locations/${id}`, apiCtx, { method: 'DELETE' });
      toast.success('Đã xóa địa điểm chấm công.');
      await queryClient.invalidateQueries({ queryKey: ['work-locations'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Địa điểm chấm công (GPS &amp; IP văn phòng)</h2>
          <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Xác thực vị trí bằng bán kính GPS và/hoặc IP văn phòng (không yêu cầu chụp Selfie). Chấm ngoài vùng có thể tự gắn cờ chờ quản lý duyệt.
          </p>
        </div>
        <button type="button" onClick={openNew} className="btn-primary">
          <Plus className="h-4 w-4" />
          Thêm địa điểm
        </button>
      </div>

      {locations.length === 0 ? (
        <div className="apple-card p-8 text-center space-y-2">
          <MapPin className="mx-auto h-7 w-7" style={{ color: 'var(--accent-primary)' }} />
          <p className="text-sm font-semibold">Chưa giới hạn địa điểm chấm công</p>
          <p className="mx-auto max-w-md text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Thêm địa điểm văn phòng hoặc chi nhánh với bán kính GPS / IP công ty để kiểm soát chấm công di động chính xác.
          </p>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {locations.map((loc: any) => (
            <div key={loc.id} className="apple-card flex flex-col justify-between gap-3 p-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold" style={{ color: 'var(--accent-primary)' }}>
                      {loc.code}
                    </span>
                    <span className="text-sm font-semibold">{loc.name}</span>
                  </div>
                  <span className={`badge ${loc.active ? 'badge-success' : 'badge-neutral'}`}>
                    {loc.active ? 'Đang áp dụng' : 'Tạm tắt'}
                  </span>
                </div>
                {loc.address && (
                  <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                    {loc.address}
                  </p>
                )}
                <div className="flex flex-wrap gap-1.5 pt-1 text-[11px]">
                  {loc.requireGps && (
                    <span className="badge badge-info tabular-nums">
                      <MapPin className="mr-1 h-3 w-3" />
                      GPS · bán kính {loc.radiusMeters}m
                    </span>
                  )}
                  {loc.requireOfficeIp && (
                    <span className="badge badge-neutral">
                      <Wifi className="mr-1 h-3 w-3" />
                      IP văn phòng ({(loc.allowedIps ?? []).length})
                    </span>
                  )}
                  <span className={`badge ${loc.allowOutOfZoneFlagged ? 'badge-warning' : 'badge-danger'}`}>
                    {loc.allowOutOfZoneFlagged ? 'Ngoài vùng: Gắn cờ chờ duyệt' : 'Ngoài vùng: Chặn chấm công'}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between border-t pt-2.5 text-xs" style={{ borderColor: 'var(--border-hairline)' }}>
                <span style={{ color: 'var(--ink-tertiary)' }}>{loc.legalEntityName}</span>
                <div className="flex items-center gap-1.5">
                  <button type="button" onClick={() => openEdit(loc)} className="btn-secondary px-2.5 py-1 text-xs">
                    <Pencil className="h-3.5 w-3.5" />
                    Sửa
                  </button>
                  <button type="button" onClick={() => void handleDelete(loc.id)} className="btn-secondary px-2 py-1 text-xs">
                    <Trash2 className="h-3.5 w-3.5" style={{ color: 'var(--status-danger)' }} />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <SlideOverSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={editingId ? 'Sửa địa điểm chấm công' : 'Thêm địa điểm chấm công'}
        description="Thiết lập vùng GPS và/hoặc dải IP văn phòng hợp lệ."
      >
        <form onSubmit={handleSave} className="space-y-4">
          {!editingId && (
            <div>
              <label className="mb-1 block text-xs font-medium">Pháp nhân *</label>
              <select
                required
                className="field-input"
                value={form.legalEntityId}
                onChange={(e) => setForm({ ...form, legalEntityId: e.target.value })}
              >
                {legalEntities.map((le) => (
                  <option key={le.id} value={le.id}>
                    {le.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Mã địa điểm *</label>
              <input
                required
                className="field-input"
                placeholder="HN-HQ"
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
              />
            </div>
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-medium">Tên địa điểm *</label>
              <input
                required
                className="field-input"
                placeholder="Trụ sở chính Hà Nội"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium">Địa chỉ</label>
            <input
              className="field-input"
              placeholder="Số nhà, phố, quận/huyện..."
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
            />
          </div>

          <div className="space-y-2 rounded-xl p-3" style={{ background: 'var(--surface-subtle)' }}>
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={form.requireGps}
                  onChange={(e) => setForm({ ...form, requireGps: e.target.checked })}
                />
                Xác thực tọa độ GPS
              </label>
              <button
                type="button"
                disabled={locating}
                onClick={handleUseCurrentGps}
                className="inline-flex items-center gap-1 text-xs font-medium hover:underline"
                style={{ color: 'var(--accent-primary)' }}
              >
                <Crosshair className="h-3.5 w-3.5" />
                {locating ? 'Đang định vị...' : 'Lấy tọa độ hiện tại'}
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="number"
                step="any"
                className="field-input"
                placeholder="Vĩ độ (21.0285)"
                value={form.latitude}
                onChange={(e) => setForm({ ...form, latitude: e.target.value })}
              />
              <input
                type="number"
                step="any"
                className="field-input"
                placeholder="Kinh độ (105.8048)"
                value={form.longitude}
                onChange={(e) => setForm({ ...form, longitude: e.target.value })}
              />
              <input
                type="number"
                min="10"
                max="10000"
                className="field-input"
                placeholder="Bán kính (m)"
                value={form.radiusMeters}
                onChange={(e) => setForm({ ...form, radiusMeters: Number(e.target.value) })}
              />
            </div>
          </div>

          <div className="space-y-2 rounded-xl p-3" style={{ background: 'var(--surface-subtle)' }}>
            <label className="flex items-center gap-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={form.requireOfficeIp}
                onChange={(e) => setForm({ ...form, requireOfficeIp: e.target.checked })}
              />
              Kiểm tra IP mạng văn phòng (IPv4 / CIDR)
            </label>
            <input
              className="field-input"
              placeholder="VD: 103.75.185.136, 192.168.1.0/24"
              value={form.allowedIpsText}
              onChange={(e) => setForm({ ...form, allowedIpsText: e.target.value })}
            />
          </div>

          <label className="flex items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              checked={form.allowOutOfZoneFlagged}
              onChange={(e) => setForm({ ...form, allowOutOfZoneFlagged: e.target.checked })}
            />
            Cho phép chấm công ngoài vùng ở trạng thái chờ Quản lý duyệt ngoại lệ
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setSheetOpen(false)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" className="btn-primary">
              Lưu địa điểm
            </button>
          </div>
        </form>
      </SlideOverSheet>
    </div>
  );
}
