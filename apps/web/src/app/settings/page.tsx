'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Building2,
  FolderTree,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Scale,
  Shield,
  Trash2,
} from 'lucide-react';
import type { VietnamWageRegion } from '@qhrm/shared';
import { apiRequest } from '@/lib/api';
import { formatVnd } from '@/lib/format';
import { useWorkspace } from '@/components/WorkspaceProvider';
import { TableSkeleton } from '@/components/Skeletons';

export default function SettingsPage() {
  const { apiCtx, bootstrap, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'org' | 'policy' | 'sso'>('org');

  // Legal Entity form state
  const [leEditingId, setLeEditingId] = useState<string | null>(null);
  const [leForm, setLeForm] = useState({
    code: '',
    name: '',
    taxCode: '',
    address: '',
    regionCode: 'I' as VietnamWageRegion,
    isDefault: false,
  });

  // Department form state
  const [deptEditingId, setDeptEditingId] = useState<string | null>(null);
  const [deptFilterLeId, setDeptFilterLeId] = useState('ALL');
  const [deptForm, setDeptForm] = useState({
    legalEntityId: '',
    parentId: '',
    code: '',
    name: '',
  });

  // Statutory Policy form state
  const [policyEditingId, setPolicyEditingId] = useState<string | null>(null);
  const [policyForm, setPolicyForm] = useState({
    effectiveFrom: new Date().toISOString().slice(0, 10),
    baseSalaryCapVnd: 46_800_000,
    regionalMinWageZone1Vnd: 4_960_000,
    regionalMinWageZone2Vnd: 4_410_000,
    regionalMinWageZone3Vnd: 3_860_000,
    regionalMinWageZone4Vnd: 3_450_000,
    personalDeductionVnd: 11_000_000,
    dependentDeductionVnd: 4_400_000,
    employeeBhxhRate: 0.08,
    employeeBhytRate: 0.015,
    employeeBhtnRate: 0.01,
    employerBhxhRate: 0.175,
    employerBhytRate: 0.03,
    employerBhtnRate: 0.01,
    employerKpcdRate: 0.02,
    notes: 'Nghị định 74/2024/NĐ-CP & Thông tư 111/2013/TT-BTC',
  });

  const { data: entitiesData, isLoading: entitiesLoading } = useQuery({
    queryKey: ['core-hr-legal-entities', apiCtx.actorEmail],
    queryFn: () => apiRequest<any[]>('/api/v1/core-hr/legal-entities', apiCtx),
  });

  const { data: departmentsData } = useQuery({
    queryKey: ['core-hr-departments', apiCtx.actorEmail, deptFilterLeId],
    queryFn: () =>
      apiRequest<any[]>(
        `/api/v1/core-hr/departments${deptFilterLeId !== 'ALL' ? `?legalEntityId=${deptFilterLeId}` : ''}`,
        apiCtx,
      ),
  });

  const { data: policiesData } = useQuery({
    queryKey: ['statutory-policies', apiCtx.actorEmail],
    queryFn: () => apiRequest<any[]>('/api/v1/payroll/statutory-policies', apiCtx),
    retry: false,
  });

  const { data: outboxData } = useQuery({
    queryKey: ['iam-outbox', apiCtx.actorEmail, apiCtx.legalEntityId],
    enabled: tab === 'sso',
    queryFn: () => apiRequest<any>('/api/v1/iam/outbox', apiCtx),
    retry: false,
  });

  const { data: auditData } = useQuery({
    queryKey: ['iam-audit-logs', apiCtx.actorEmail],
    enabled: tab === 'sso',
    queryFn: () => apiRequest<{ logs: any[] }>('/api/v1/iam/audit-logs', apiCtx),
    retry: false,
  });

  if (!bootstrap || entitiesLoading) return <TableSkeleton rows={5} />;

  const entities = entitiesData ?? [];
  const departments = departmentsData ?? [];
  const policies = policiesData ?? [];
  const outboxEvents = outboxData?.events ?? [];
  const accessRequests = outboxData?.accessRequests ?? [];
  const auditLogs = auditData?.logs ?? [];

  async function handleSaveLegalEntity(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (leEditingId) {
        await apiRequest(`/api/v1/core-hr/legal-entities/${leEditingId}`, apiCtx, {
          method: 'PATCH',
          body: JSON.stringify(leForm),
        });
        toast.success('Đã cập nhật thông tin Pháp nhân.');
      } else {
        await apiRequest('/api/v1/core-hr/legal-entities', apiCtx, {
          method: 'POST',
          body: JSON.stringify(leForm),
        });
        toast.success('Đã tạo Pháp nhân mới.');
      }
      setLeEditingId(null);
      setLeForm({ code: '', name: '', taxCode: '', address: '', regionCode: 'I', isDefault: false });
      await queryClient.invalidateQueries({ queryKey: ['core-hr-legal-entities'] });
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleDeleteLegalEntity(id: string) {
    try {
      await apiRequest(`/api/v1/core-hr/legal-entities/${id}`, apiCtx, { method: 'DELETE' });
      toast.success('Đã xóa Pháp nhân.');
      await queryClient.invalidateQueries({ queryKey: ['core-hr-legal-entities'] });
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleSaveDepartment(e: React.FormEvent) {
    e.preventDefault();
    const targetLeId = deptForm.legalEntityId || entities[0]?.id || '';
    if (!targetLeId) return;
    try {
      if (deptEditingId) {
        await apiRequest(`/api/v1/core-hr/departments/${deptEditingId}`, apiCtx, {
          method: 'PATCH',
          body: JSON.stringify({
            code: deptForm.code,
            name: deptForm.name,
            parentId: deptForm.parentId || null,
          }),
        });
        toast.success('Đã cập nhật Phòng ban.');
      } else {
        await apiRequest('/api/v1/core-hr/departments', apiCtx, {
          method: 'POST',
          body: JSON.stringify({
            legalEntityId: targetLeId,
            parentId: deptForm.parentId || null,
            code: deptForm.code,
            name: deptForm.name,
          }),
        });
        toast.success('Đã tạo Phòng ban mới.');
      }
      setDeptEditingId(null);
      setDeptForm({ legalEntityId: targetLeId, parentId: '', code: '', name: '' });
      await queryClient.invalidateQueries({ queryKey: ['core-hr-departments'] });
      await queryClient.invalidateQueries({ queryKey: ['core-hr-legal-entities'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleDeleteDepartment(id: string) {
    try {
      await apiRequest(`/api/v1/core-hr/departments/${id}`, apiCtx, { method: 'DELETE' });
      toast.success('Đã xóa Phòng ban.');
      await queryClient.invalidateQueries({ queryKey: ['core-hr-departments'] });
      await queryClient.invalidateQueries({ queryKey: ['core-hr-legal-entities'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleSavePolicy(e: React.FormEvent) {
    e.preventDefault();
    try {
      const payload = {
        ...policyForm,
        baseSalaryCapVnd: Number(policyForm.baseSalaryCapVnd),
        regionalMinWageZone1Vnd: Number(policyForm.regionalMinWageZone1Vnd),
        regionalMinWageZone2Vnd: Number(policyForm.regionalMinWageZone2Vnd),
        regionalMinWageZone3Vnd: Number(policyForm.regionalMinWageZone3Vnd),
        regionalMinWageZone4Vnd: Number(policyForm.regionalMinWageZone4Vnd),
        personalDeductionVnd: Number(policyForm.personalDeductionVnd),
        dependentDeductionVnd: Number(policyForm.dependentDeductionVnd),
        employeeBhxhRate: Number(policyForm.employeeBhxhRate),
        employeeBhytRate: Number(policyForm.employeeBhytRate),
        employeeBhtnRate: Number(policyForm.employeeBhtnRate),
        employerBhxhRate: Number(policyForm.employerBhxhRate),
        employerBhytRate: Number(policyForm.employerBhytRate),
        employerBhtnRate: Number(policyForm.employerBhtnRate),
        employerKpcdRate: Number(policyForm.employerKpcdRate),
      };
      if (policyEditingId) {
        await apiRequest(`/api/v1/payroll/statutory-policies/${policyEditingId}`, apiCtx, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        toast.success('Đã cập nhật Chính sách Pháp lý VN.');
      } else {
        await apiRequest('/api/v1/payroll/statutory-policies', apiCtx, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        toast.success('Đã ban hành phiên bản Chính sách Pháp lý VN mới.');
      }
      setPolicyEditingId(null);
      await queryClient.invalidateQueries({ queryKey: ['statutory-policies'] });
      await queryClient.invalidateQueries({ queryKey: ['payroll-runs'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleRetry(id: string) {
    try {
      await apiRequest(`/api/v1/iam/outbox/${id}/retry`, apiCtx, { method: 'POST' });
      toast.success('Đã gửi lại sự kiện SSO Outbox.');
      await queryClient.invalidateQueries({ queryKey: ['iam-outbox'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleSyncEntitlements() {
    try {
      await apiRequest('/api/v1/iam/entitlements/sync', apiCtx, { method: 'POST' });
      toast.success('Đã đồng bộ Entitlement Ceiling mới nhất từ SSO Control Plane.');
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  return (
    <div className="space-y-6">
      {/* Sub-navigation */}
      <div className="inline-flex flex-wrap rounded-xl p-1" style={{ background: 'var(--surface-subtle)' }}>
        {[
          { id: 'org', label: `Pháp nhân (${entities.length}) & Phòng ban (${departments.length})`, icon: Building2 },
          { id: 'policy', label: `Chính sách Pháp lý & 4 Vùng lương (${policies.length})`, icon: Scale },
          { id: 'sso', label: 'SSO Entitlement, Outbox & Kiểm toán', icon: Shield },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as typeof tab)}
              className="pressable inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium"
              style={{
                background: active ? 'var(--surface-elevated)' : 'transparent',
                color: active ? 'var(--ink-primary)' : 'var(--ink-secondary)',
              }}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === 'org' && (
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Legal Entities CRUD */}
          <div className="space-y-4">
            <form onSubmit={handleSaveLegalEntity} className="apple-card space-y-3 p-5">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <Building2 className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                  {leEditingId ? 'Cập nhật Pháp nhân' : 'Thêm Pháp nhân mới (Legal Entity)'}
                </h2>
                {leEditingId && (
                  <button
                    type="button"
                    onClick={() => {
                      setLeEditingId(null);
                      setLeForm({ code: '', name: '', taxCode: '', address: '', regionCode: 'I', isDefault: false });
                    }}
                    className="text-xs hover:underline"
                    style={{ color: 'var(--ink-tertiary)' }}
                  >
                    Hủy sửa
                  </button>
                )}
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 text-xs">
                <input
                  required
                  placeholder="Mã Pháp nhân (VD: QTS-HN)"
                  value={leForm.code}
                  onChange={(e) => setLeForm({ ...leForm, code: e.target.value })}
                  className="rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
                <input
                  required
                  placeholder="Mã số thuế (10–14 số)"
                  value={leForm.taxCode}
                  onChange={(e) => setLeForm({ ...leForm, taxCode: e.target.value })}
                  className="tabular-nums rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
                <input
                  required
                  placeholder="Tên đầy đủ Pháp nhân"
                  value={leForm.name}
                  onChange={(e) => setLeForm({ ...leForm, name: e.target.value })}
                  className="rounded-xl px-3 py-2 text-sm outline-none sm:col-span-2"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
                <select
                  value={leForm.regionCode}
                  onChange={(e) => setLeForm({ ...leForm, regionCode: e.target.value as VietnamWageRegion })}
                  className="rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                >
                  <option value="I">Vùng I (TP.HCM, Hà Nội, Hải Phòng...)</option>
                  <option value="II">Vùng II (Đà Nẵng, Cần Thơ, Bắc Ninh...)</option>
                  <option value="III">Vùng III (Các tỉnh/thành phố loại II)</option>
                  <option value="IV">Vùng IV (Các địa bàn còn lại)</option>
                </select>
                <input
                  placeholder="Địa chỉ trụ sở (tuỳ chọn)"
                  value={leForm.address}
                  onChange={(e) => setLeForm({ ...leForm, address: e.target.value })}
                  className="rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              </div>
              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--ink-secondary)' }}>
                  <input
                    type="checkbox"
                    checked={leForm.isDefault}
                    onChange={(e) => setLeForm({ ...leForm, isDefault: e.target.checked })}
                  />
                  Đặt làm Pháp nhân mặc định
                </label>
                <button
                  type="submit"
                  className="pressable inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium text-white"
                  style={{ background: 'var(--accent-primary)' }}
                >
                  <Plus className="h-3.5 w-3.5" /> {leEditingId ? 'Lưu Pháp nhân' : 'Tạo Pháp nhân'}
                </button>
              </div>
            </form>

            <div className="apple-card divide-y p-4" style={{ borderColor: 'var(--border-hairline)' }}>
              {entities.map((le) => (
                <div key={le.id} className="flex items-start justify-between gap-3 py-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold" style={{ color: 'var(--accent-primary)' }}>{le.code}</span>
                      <span className="rounded-md px-2 py-0.5 text-[11px] font-medium" style={{ background: 'var(--surface-subtle)' }}>
                        Vùng {le.regionCode}
                      </span>
                      {le.isDefault && (
                        <span className="rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ background: 'var(--status-success-bg)', color: 'var(--status-success)' }}>
                          Mặc định
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm font-medium">{le.name}</p>
                    <p className="text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                      MST: {le.taxCode} · {le.departmentCount} phòng ban · {le.activeEmployeeCount} nhân sự ACTIVE
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setLeEditingId(le.id);
                        setLeForm({
                          code: le.code,
                          name: le.name,
                          taxCode: le.taxCode,
                          address: le.address ?? '',
                          regionCode: le.regionCode,
                          isDefault: le.isDefault,
                        });
                      }}
                      className="pressable rounded-lg p-1.5"
                      style={{ background: 'var(--surface-subtle)' }}
                      title="Sửa Pháp nhân"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteLegalEntity(le.id)}
                      className="pressable rounded-lg p-1.5"
                      style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
                      title="Xóa Pháp nhân (chỉ khi trống)"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Departments CRUD */}
          <div className="space-y-4">
            <form onSubmit={handleSaveDepartment} className="apple-card space-y-3 p-5">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <FolderTree className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                  {deptEditingId ? 'Cập nhật Phòng ban' : 'Thêm Phòng ban mới (Department)'}
                </h2>
                {deptEditingId && (
                  <button
                    type="button"
                    onClick={() => {
                      setDeptEditingId(null);
                      setDeptForm({ legalEntityId: entities[0]?.id ?? '', parentId: '', code: '', name: '' });
                    }}
                    className="text-xs hover:underline"
                    style={{ color: 'var(--ink-tertiary)' }}
                  >
                    Hủy sửa
                  </button>
                )}
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2 text-xs">
                <select
                  disabled={Boolean(deptEditingId)}
                  value={deptForm.legalEntityId || entities[0]?.id || ''}
                  onChange={(e) => setDeptForm({ ...deptForm, legalEntityId: e.target.value })}
                  className="rounded-xl px-3 py-2 text-sm outline-none disabled:opacity-60"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                >
                  {entities.map((le) => (
                    <option key={le.id} value={le.id}>{le.code} — {le.name}</option>
                  ))}
                </select>
                <input
                  required
                  placeholder="Mã Phòng ban (VD: ENG-CORE)"
                  value={deptForm.code}
                  onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value })}
                  className="rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
                <input
                  required
                  placeholder="Tên Phòng ban (VD: Khối Kỹ thuật)"
                  value={deptForm.name}
                  onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })}
                  className="rounded-xl px-3 py-2 text-sm outline-none sm:col-span-2"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="pressable inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium text-white"
                  style={{ background: 'var(--accent-primary)' }}
                >
                  <Plus className="h-3.5 w-3.5" /> {deptEditingId ? 'Lưu Phòng ban' : 'Tạo Phòng ban'}
                </button>
              </div>
            </form>

            <div className="apple-card p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--ink-tertiary)' }}>
                  Cây Phòng ban ({departments.length})
                </h3>
                <select
                  value={deptFilterLeId}
                  onChange={(e) => setDeptFilterLeId(e.target.value)}
                  className="rounded-lg px-2.5 py-1 text-xs outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                >
                  <option value="ALL">Tất cả Pháp nhân</option>
                  {entities.map((le) => (
                    <option key={le.id} value={le.id}>{le.code}</option>
                  ))}
                </select>
              </div>
              <div className="divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
                {departments.map((d) => (
                  <div key={d.id} className="flex items-center justify-between py-2.5 text-sm">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold" style={{ color: 'var(--accent-primary)' }}>{d.code}</span>
                        <span className="font-medium">{d.name}</span>
                      </div>
                      <p className="text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                        {d.legalEntityCode} · {d.employeeCount} nhân sự ACTIVE
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setDeptEditingId(d.id);
                          setDeptForm({
                            legalEntityId: d.legalEntityId,
                            parentId: d.parentId ?? '',
                            code: d.code,
                            name: d.name,
                          });
                        }}
                        className="pressable rounded-lg p-1.5"
                        style={{ background: 'var(--surface-subtle)' }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteDepartment(d.id)}
                        className="pressable rounded-lg p-1.5"
                        style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'policy' && (
        <div className="space-y-6">
          <form onSubmit={handleSavePolicy} className="apple-card space-y-4 p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold">
                  {policyEditingId
                    ? 'Chỉnh sửa Chính sách Pháp lý VN (chưa bị khóa bởi kỳ lương LOCKED)'
                    : 'Ban hành Phiên bản Chính sách Pháp lý VN mới (Effective-Dated)'}
                </h2>
                <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                  Hỗ trợ đầy đủ Lương tối thiểu 4 vùng (NĐ 74/2024/NĐ-CP) — hệ thống tự áp trần BHTN 20× theo vùng của từng Pháp nhân.
                </p>
              </div>
              {policyEditingId && (
                <button
                  type="button"
                  onClick={() => setPolicyEditingId(null)}
                  className="text-xs hover:underline"
                  style={{ color: 'var(--ink-tertiary)' }}
                >
                  Chuyển sang Tạo mới
                </button>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-4 text-xs">
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Ngày hiệu lực</span>
                <input
                  type="date"
                  required
                  value={policyForm.effectiveFrom}
                  onChange={(e) => setPolicyForm({ ...policyForm, effectiveFrom: e.target.value })}
                  className="tabular-nums w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Trần BHXH/BHYT (20× LCB)</span>
                <input
                  type="number"
                  required
                  value={policyForm.baseSalaryCapVnd}
                  onChange={(e) => setPolicyForm({ ...policyForm, baseSalaryCapVnd: Number(e.target.value) })}
                  className="tabular-nums w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Giảm trừ bản thân</span>
                <input
                  type="number"
                  required
                  value={policyForm.personalDeductionVnd}
                  onChange={(e) => setPolicyForm({ ...policyForm, personalDeductionVnd: Number(e.target.value) })}
                  className="tabular-nums w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Giảm trừ người phụ thuộc</span>
                <input
                  type="number"
                  required
                  value={policyForm.dependentDeductionVnd}
                  onChange={(e) => setPolicyForm({ ...policyForm, dependentDeductionVnd: Number(e.target.value) })}
                  className="tabular-nums w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              </label>

              {/* 4 Regional Minimum Wages */}
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Lương TTV Vùng I (VNĐ)</span>
                <input
                  type="number"
                  required
                  value={policyForm.regionalMinWageZone1Vnd}
                  onChange={(e) => setPolicyForm({ ...policyForm, regionalMinWageZone1Vnd: Number(e.target.value) })}
                  className="tabular-nums w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Lương TTV Vùng II (VNĐ)</span>
                <input
                  type="number"
                  required
                  value={policyForm.regionalMinWageZone2Vnd}
                  onChange={(e) => setPolicyForm({ ...policyForm, regionalMinWageZone2Vnd: Number(e.target.value) })}
                  className="tabular-nums w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Lương TTV Vùng III (VNĐ)</span>
                <input
                  type="number"
                  required
                  value={policyForm.regionalMinWageZone3Vnd}
                  onChange={(e) => setPolicyForm({ ...policyForm, regionalMinWageZone3Vnd: Number(e.target.value) })}
                  className="tabular-nums w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              </label>
              <label className="space-y-1">
                <span style={{ color: 'var(--ink-secondary)' }}>Lương TTV Vùng IV (VNĐ)</span>
                <input
                  type="number"
                  required
                  value={policyForm.regionalMinWageZone4Vnd}
                  onChange={(e) => setPolicyForm({ ...policyForm, regionalMinWageZone4Vnd: Number(e.target.value) })}
                  className="tabular-nums w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              </label>

              <label className="space-y-1 sm:col-span-3">
                <span style={{ color: 'var(--ink-secondary)' }}>Căn cứ văn bản pháp lý (Nghị định / Thông tư)</span>
                <input
                  value={policyForm.notes}
                  onChange={(e) => setPolicyForm({ ...policyForm, notes: e.target.value })}
                  className="w-full rounded-xl px-3 py-2 text-sm outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                />
              </label>
              <div className="flex items-end">
                <button
                  type="submit"
                  className="pressable w-full rounded-xl px-4 py-2 text-xs font-medium text-white"
                  style={{ background: 'var(--accent-primary)' }}
                >
                  {policyEditingId ? 'Cập nhật Policy' : 'Lưu phiên bản Policy mới'}
                </button>
              </div>
            </div>
          </form>

          <div className="apple-card overflow-hidden">
            <div className="border-b px-5 py-3.5" style={{ borderColor: 'var(--border-hairline)' }}>
              <h3 className="text-sm font-semibold">Lịch sử Chính sách Pháp lý VN ({policies.length})</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b uppercase tracking-[0.04em]" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                    <th className="px-4 py-2.5">Hiệu lực từ</th>
                    <th className="px-4 py-2.5">Trần BHXH</th>
                    <th className="px-4 py-2.5">4 Vùng Lương TTV (I / II / III / IV)</th>
                    <th className="px-4 py-2.5">Giảm trừ TNCN</th>
                    <th className="px-4 py-2.5 text-right">Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {policies.map((p) => (
                    <tr key={p.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                      <td className="px-4 py-3 tabular-nums font-semibold">
                        <div>{p.effectiveFrom}</div>
                        {p.notes && <div className="font-normal text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>{p.notes}</div>}
                      </td>
                      <td className="px-4 py-3 tabular-nums font-medium">{formatVnd(p.baseSalaryCapVnd)}</td>
                      <td className="px-4 py-3 tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                        {formatVnd(p.regionalMinWageZone1Vnd)} · {formatVnd(p.regionalMinWageZone2Vnd)} ·{' '}
                        {formatVnd(p.regionalMinWageZone3Vnd)} · {formatVnd(p.regionalMinWageZone4Vnd)}
                      </td>
                      <td className="px-4 py-3 tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                        BT: {formatVnd(p.personalDeductionVnd)} · NPT: {formatVnd(p.dependentDeductionVnd)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {p.isLockedByRun ? (
                          <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-medium" style={{ background: 'var(--surface-subtle)', color: 'var(--ink-secondary)' }}>
                            <Lock className="h-3 w-3" /> Ghim kỳ LOCKED
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setPolicyEditingId(p.id);
                              setPolicyForm({
                                effectiveFrom: p.effectiveFrom,
                                baseSalaryCapVnd: p.baseSalaryCapVnd,
                                regionalMinWageZone1Vnd: p.regionalMinWageZone1Vnd,
                                regionalMinWageZone2Vnd: p.regionalMinWageZone2Vnd,
                                regionalMinWageZone3Vnd: p.regionalMinWageZone3Vnd,
                                regionalMinWageZone4Vnd: p.regionalMinWageZone4Vnd,
                                personalDeductionVnd: p.personalDeductionVnd,
                                dependentDeductionVnd: p.dependentDeductionVnd,
                                employeeBhxhRate: p.employeeBhxhRate,
                                employeeBhytRate: p.employeeBhytRate,
                                employeeBhtnRate: p.employeeBhtnRate,
                                employerBhxhRate: p.employerBhxhRate,
                                employerBhytRate: p.employerBhytRate,
                                employerBhtnRate: p.employerBhtnRate,
                                employerKpcdRate: p.employerKpcdRate,
                                notes: p.notes ?? '',
                              });
                            }}
                            className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium"
                            style={{ background: 'var(--surface-subtle)' }}
                          >
                            <Pencil className="h-3 w-3" /> Sửa
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'sso' && (
        <div className="space-y-6">
          <div className="apple-card p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--accent-primary)' }}>
                <Shield className="h-4 w-4" />
                SSO Entitlement Ceiling ({bootstrap.ssoMode.toUpperCase()} adapter)
              </div>
              <button
                type="button"
                onClick={handleSyncEntitlements}
                className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium"
                style={{ background: 'var(--surface-subtle)' }}
              >
                <RefreshCw className="h-3 w-3" /> Đồng bộ SSO
              </button>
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
      )}
    </div>
  );
}
