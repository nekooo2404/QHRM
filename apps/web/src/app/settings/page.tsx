'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Bell,
  Building2,
  FolderTree,
  GitBranch,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Scale,
  Shield,
  Trash2,
  UserCheck,
} from 'lucide-react';
import type { VietnamWageRegion } from '@qhrm/shared';
import { apiRequest } from '@/lib/api';
import { formatVnd } from '@/lib/format';
import { useWorkspace } from '@/components/WorkspaceProvider';
import { SlideOverSheet } from '@/components/SlideOverSheet';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { PageHeader } from '@/components/PageHeader';
import { TableSkeleton } from '@/components/Skeletons';
import { RbacAccessTab } from '@/components/RbacAccessTab';
import {
  NotificationChannelsTab,
  WorkflowRulesTab,
} from '@/components/WorkflowNotificationSettingsTabs';

export default function SettingsPage() {
  const { apiCtx, bootstrap, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'org' | 'rbac' | 'workflows' | 'notifications' | 'policy' | 'system'>('org');

  // Slide-over sheets
  const [leSheetOpen, setLeSheetOpen] = useState(false);
  const [deptSheetOpen, setDeptSheetOpen] = useState(false);
  const [policySheetOpen, setPolicySheetOpen] = useState(false);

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
    enabled: tab === 'system',
    queryFn: () => apiRequest<any>('/api/v1/iam/outbox', apiCtx),
    retry: false,
  });

  const { data: auditData } = useQuery({
    queryKey: ['iam-audit-logs', apiCtx.actorEmail],
    enabled: tab === 'system',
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

  function openNewEntitySheet() {
    setLeEditingId(null);
    setLeForm({ code: '', name: '', taxCode: '', address: '', regionCode: 'I', isDefault: false });
    setLeSheetOpen(true);
  }

  function openNewDeptSheet() {
    setDeptEditingId(null);
    setDeptForm({ legalEntityId: entities[0]?.id ?? '', parentId: '', code: '', name: '' });
    setDeptSheetOpen(true);
  }

  function openNewPolicySheet() {
    setPolicyEditingId(null);
    setPolicyForm({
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
    setPolicySheetOpen(true);
  }

  async function handleSaveLegalEntity(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (leEditingId) {
        await apiRequest(`/api/v1/core-hr/legal-entities/${leEditingId}`, apiCtx, {
          method: 'PATCH',
          body: JSON.stringify(leForm),
        });
        toast.success('Đã cập nhật thông tin công ty.');
      } else {
        await apiRequest('/api/v1/core-hr/legal-entities', apiCtx, {
          method: 'POST',
          body: JSON.stringify(leForm),
        });
        toast.success('Đã thêm công ty thành viên mới.');
      }
      setLeSheetOpen(false);
      setLeEditingId(null);
      await queryClient.invalidateQueries({ queryKey: ['core-hr-legal-entities'] });
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleDeleteLegalEntity(id: string) {
    if (!window.confirm('Bạn có chắc muốn xóa công ty thành viên này? Thao tác không thể hoàn tác.')) return;
    try {
      await apiRequest(`/api/v1/core-hr/legal-entities/${id}`, apiCtx, { method: 'DELETE' });
      toast.success('Đã xóa công ty thành viên.');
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
        toast.success('Đã cập nhật phòng ban.');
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
        toast.success('Đã thêm phòng ban mới.');
      }
      setDeptSheetOpen(false);
      setDeptEditingId(null);
      await queryClient.invalidateQueries({ queryKey: ['core-hr-departments'] });
      await queryClient.invalidateQueries({ queryKey: ['core-hr-legal-entities'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleDeleteDepartment(id: string) {
    try {
      await apiRequest(`/api/v1/core-hr/departments/${id}`, apiCtx, { method: 'DELETE' });
      toast.success('Đã xóa phòng ban.');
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
        toast.success('Đã cập nhật chính sách bảo hiểm & thuế.');
      } else {
        await apiRequest('/api/v1/payroll/statutory-policies', apiCtx, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        toast.success('Đã ban hành chính sách bảo hiểm & thuế mới.');
      }
      setPolicySheetOpen(false);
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
      toast.success('Đã gửi lại yêu cầu đồng bộ.');
      await queryClient.invalidateQueries({ queryKey: ['iam-outbox'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleSyncEntitlements() {
    try {
      await apiRequest('/api/v1/iam/entitlements/sync', apiCtx, { method: 'POST' });
      toast.success('Đã cập nhật gói dịch vụ mới nhất.');
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cài đặt doanh nghiệp"
        description="Quản lý cơ cấu công ty, phòng ban và các mức quy định bảo hiểm, thuế."
        actions={
          tab === 'org' ? (
            <>
              <button type="button" onClick={openNewEntitySheet} className="btn-secondary">
                <Plus className="h-4 w-4" />
                Thêm công ty
              </button>
              <button type="button" onClick={openNewDeptSheet} className="btn-primary">
                <Plus className="h-4 w-4" />
                Thêm phòng ban
              </button>
            </>
          ) : tab === 'policy' ? (
            <button type="button" onClick={openNewPolicySheet} className="btn-primary">
              <Plus className="h-4 w-4" />
              Cập nhật chính sách mới
            </button>
          ) : (
            <button type="button" onClick={handleSyncEntitlements} className="btn-secondary">
              <RefreshCw className="h-4 w-4" />
              Đồng bộ gói dịch vụ
            </button>
          )
        }
      />

      {/* Accessible Segmented Tabs */}
      <SegmentedTabs
        ariaLabel="Danh mục Cài đặt"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'org', label: 'Công ty & Phòng ban', icon: Building2 },
          { id: 'rbac', label: 'Phân quyền & Vai trò', icon: UserCheck },
          { id: 'workflows', label: 'Luồng phê duyệt', icon: GitBranch },
          { id: 'notifications', label: 'Kênh thông báo', icon: Bell },
          { id: 'policy', label: 'Bảo hiểm & Thuế', icon: Scale },
          { id: 'system', label: 'Hệ thống & Bảo mật (IT)', icon: Shield },
        ]}
      />

      {tab === 'rbac' && <RbacAccessTab />}
      {tab === 'workflows' && <WorkflowRulesTab entities={entities} />}
      {tab === 'notifications' && <NotificationChannelsTab />}

      {/* TAB 1: Companies & Departments */}
      {tab === 'org' && (
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Companies List */}
          <section className="apple-card p-5">
            <div className="flex items-center justify-between pb-3 border-b" style={{ borderColor: 'var(--border-hairline)' }}>
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                <h2 className="text-sm font-semibold">Công ty thành viên ({entities.length})</h2>
              </div>
              <button type="button" onClick={openNewEntitySheet} className="text-xs font-medium" style={{ color: 'var(--accent-primary)' }}>
                + Thêm mới
              </button>
            </div>
            <div className="divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
              {entities.map((le) => (
                <div key={le.id} className="flex items-start justify-between gap-3 py-3.5">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{le.name}</span>
                      <span className="rounded-md px-2 py-0.5 text-[11px] font-medium" style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}>
                        {le.code}
                      </span>
                      <span className="rounded-md px-2 py-0.5 text-[11px] font-medium" style={{ background: 'var(--surface-subtle)' }}>
                        Vùng {le.regionCode}
                      </span>
                      {le.isDefault && (
                        <span className="rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ background: 'var(--status-success-bg)', color: 'var(--status-success)' }}>
                          Mặc định
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                      MST: {le.taxCode} · {le.departmentCount} phòng ban · {le.activeEmployeeCount} nhân viên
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
                        setLeSheetOpen(true);
                      }}
                      className="pressable flex h-9 w-9 items-center justify-center rounded-xl"
                      style={{ background: 'var(--surface-subtle)' }}
                      aria-label="Sửa công ty"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteLegalEntity(le.id)}
                      className="pressable flex h-9 w-9 items-center justify-center rounded-xl"
                      style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
                      aria-label="Xóa công ty"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Departments List */}
          <section className="apple-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: 'var(--border-hairline)' }}>
              <div className="flex items-center gap-2">
                <FolderTree className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                <h2 className="text-sm font-semibold">Phòng ban ({departments.length})</h2>
              </div>
              {entities.length > 1 && (
                <select
                  value={deptFilterLeId}
                  onChange={(e) => setDeptFilterLeId(e.target.value)}
                  className="min-h-[34px] rounded-xl px-2.5 text-xs outline-none"
                  style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
                >
                  <option value="ALL">Tất cả công ty</option>
                  {entities.map((le) => (
                    <option key={le.id} value={le.id}>{le.code}</option>
                  ))}
                </select>
              )}
            </div>
            <div className="divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
              {departments.length === 0 ? (
                <p className="py-8 text-center text-sm" style={{ color: 'var(--ink-tertiary)' }}>
                  Chưa có phòng ban nào.
                </p>
              ) : (
                departments.map((d) => (
                  <div key={d.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{d.name}</span>
                        <span className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>({d.code})</span>
                      </div>
                      <p className="text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                        {d.legalEntityCode} · {d.employeeCount} nhân viên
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
                          setDeptSheetOpen(true);
                        }}
                        className="pressable flex h-9 w-9 items-center justify-center rounded-xl"
                        style={{ background: 'var(--surface-subtle)' }}
                        aria-label="Sửa phòng ban"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteDepartment(d.id)}
                        className="pressable flex h-9 w-9 items-center justify-center rounded-xl"
                        style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
                        aria-label="Xóa phòng ban"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: Insurance & Tax Policies */}
      {tab === 'policy' && (
        <div className="apple-card overflow-hidden">
          <div className="border-b px-5 py-4" style={{ borderColor: 'var(--border-hairline)' }}>
            <h2 className="text-sm font-semibold">Quy định Bảo hiểm, Lương tối thiểu 4 vùng & Thuế TNCN ({policies.length})</h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-secondary)' }}>
              Hệ thống tự động chọn mức quy định có hiệu lực đúng theo từng kỳ lương.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b font-medium" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                  <th className="px-5 py-3">Áp dụng từ</th>
                  <th className="px-4 py-3">Trần BHXH</th>
                  <th className="px-4 py-3">Lương tối thiểu 4 vùng (I / II / III / IV)</th>
                  <th className="px-4 py-3">Giảm trừ gia cảnh</th>
                  <th className="px-5 py-3 text-right">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {policies.map((p) => (
                  <tr key={p.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                    <td className="px-5 py-3.5 tabular-nums font-semibold">
                      <div>{p.effectiveFrom}</div>
                      {p.notes && <div className="mt-0.5 font-normal text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>{p.notes}</div>}
                    </td>
                    <td className="px-4 py-3.5 tabular-nums font-medium">{formatVnd(p.baseSalaryCapVnd)}</td>
                    <td className="px-4 py-3.5 tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                      {formatVnd(p.regionalMinWageZone1Vnd)} · {formatVnd(p.regionalMinWageZone2Vnd)} ·{' '}
                      {formatVnd(p.regionalMinWageZone3Vnd)} · {formatVnd(p.regionalMinWageZone4Vnd)}
                    </td>
                    <td className="px-4 py-3.5 tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                      Bản thân: {formatVnd(p.personalDeductionVnd)} · Phụ thuộc: {formatVnd(p.dependentDeductionVnd)}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      {p.isLockedByRun ? (
                        <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium" style={{ background: 'var(--surface-subtle)', color: 'var(--ink-secondary)' }}>
                          <Lock className="h-3 w-3" /> Đang khóa theo kỳ lương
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
                            setPolicySheetOpen(true);
                          }}
                          className="btn-secondary min-h-[34px] px-3 py-1 text-xs"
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
      )}

      {/* TAB 3: System & Security (IT) */}
      {tab === 'system' && (
        <div className="space-y-6">
          <div className="apple-card p-6">
            <h2 className="text-base font-semibold">Gói dịch vụ & Hạn mức nhân sự</h2>
            <p className="mt-1 text-sm tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
              Đang sử dụng: <strong style={{ color: 'var(--ink-primary)' }}>{bootstrap.entitlement.activeSeats} / {bootstrap.entitlement.seatLimit} nhân sự</strong> · Hiệu lực đến{' '}
              {bootstrap.entitlement.expiresAt.slice(0, 10)}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {bootstrap.entitlement.allowedModules.map((m) => (
                <span key={m} className="rounded-full px-3 py-1 text-xs font-medium" style={{ background: 'var(--status-success-bg)', color: 'var(--status-success)' }}>
                  {m}
                </span>
              ))}
            </div>
          </div>

          <div className="apple-card overflow-hidden">
            <div className="border-b px-5 py-4" style={{ borderColor: 'var(--border-hairline)' }}>
              <h3 className="text-sm font-semibold">Đồng bộ tài khoản công ty ({outboxEvents.length})</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-xs font-medium" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                    <th className="px-5 py-3">Nhân sự</th>
                    <th className="px-4 py-3">Sự kiện</th>
                    <th className="px-4 py-3">Trạng thái</th>
                    <th className="px-5 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {outboxEvents.map((ev: any) => (
                    <tr key={ev.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                      <td className="px-5 py-3 tabular-nums font-medium">{ev.employeeCode}</td>
                      <td className="px-4 py-3 text-xs">{ev.eventType}</td>
                      <td className="px-4 py-3">
                        <span
                          className="rounded-full px-2.5 py-0.5 text-xs font-medium"
                          style={{
                            background: ev.status === 'SENT' ? 'var(--status-success-bg)' : 'var(--status-warning-bg)',
                            color: ev.status === 'SENT' ? 'var(--status-success)' : 'var(--status-warning)',
                          }}
                        >
                          {ev.status === 'SENT' ? 'Đã đồng bộ' : ev.status} ({ev.attempts} lần)
                        </span>
                      </td>
                      <td className="px-5 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleRetry(ev.id)}
                          className="btn-secondary min-h-[34px] px-3 py-1 text-xs"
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
              <h3 className="text-sm font-semibold">Yêu cầu cấp quyền ({accessRequests.length})</h3>
              <div className="mt-3 space-y-2">
                {accessRequests.map((r: any) => (
                  <div key={r.id} className="flex items-center justify-between rounded-xl px-4 py-3 text-xs" style={{ background: 'var(--surface-canvas)' }}>
                    <div>
                      <span className="font-semibold">{r.moduleCode}</span> · {r.reason}
                      <div className="mt-0.5" style={{ color: 'var(--ink-tertiary)' }}>Người gửi: {r.requesterEmail}</div>
                    </div>
                    <span className="rounded-full px-2.5 py-0.5 font-medium" style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}>
                      {r.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="apple-card overflow-hidden">
            <div className="border-b px-5 py-4" style={{ borderColor: 'var(--border-hairline)' }}>
              <h3 className="text-sm font-semibold">Nhật ký hoạt động ({auditLogs.length})</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b font-medium" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                    <th className="px-5 py-3">Thời gian</th>
                    <th className="px-4 py-3">Người thực hiện</th>
                    <th className="px-4 py-3">Hành động</th>
                    <th className="px-4 py-3">Đối tượng</th>
                    <th className="px-5 py-3">Địa chỉ IP</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((log: any) => (
                    <tr key={log.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                      <td className="px-5 py-2.5 tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                        {log.createdAt.slice(0, 19).replace('T', ' ')}
                      </td>
                      <td className="px-4 py-2.5 font-medium">{log.actorEmail}</td>
                      <td className="px-4 py-2.5 font-medium" style={{ color: 'var(--accent-primary)' }}>{log.action}</td>
                      <td className="px-4 py-2.5" style={{ color: 'var(--ink-secondary)' }}>{log.resourceType}</td>
                      <td className="px-5 py-2.5 tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>{log.ipAddress}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Slide-Over Sheet: Legal Entity */}
      <SlideOverSheet
        open={leSheetOpen}
        title={leEditingId ? 'Cập nhật công ty thành viên' : 'Thêm công ty thành viên'}
        description="Thiết lập mã số thuế và vùng lương tối thiểu để tính bảo hiểm tự động."
        onClose={() => setLeSheetOpen(false)}
        width="md"
        footer={
          <>
            <button type="button" onClick={() => setLeSheetOpen(false)} className="btn-secondary">Hủy</button>
            <button type="submit" form="le-form" className="btn-primary">
              {leEditingId ? 'Lưu thay đổi' : 'Tạo công ty'}
            </button>
          </>
        }
      >
        <form id="le-form" onSubmit={handleSaveLegalEntity} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Mã viết tắt *">
              <input required placeholder="VD: QTS-HN" value={leForm.code} onChange={(e) => setLeForm({ ...leForm, code: e.target.value })} className="field-input" />
            </Field>
            <Field label="Mã số thuế *">
              <input required placeholder="10–14 chữ số" value={leForm.taxCode} onChange={(e) => setLeForm({ ...leForm, taxCode: e.target.value })} className="field-input tabular-nums" />
            </Field>
          </div>
          <Field label="Tên đầy đủ công ty *">
            <input required placeholder="Công ty TNHH..." value={leForm.name} onChange={(e) => setLeForm({ ...leForm, name: e.target.value })} className="field-input" />
          </Field>
          <Field label="Vùng lương tối thiểu">
            <select value={leForm.regionCode} onChange={(e) => setLeForm({ ...leForm, regionCode: e.target.value as VietnamWageRegion })} className="field-input">
              <option value="I">Vùng I (TP.HCM, Hà Nội, Hải Phòng...)</option>
              <option value="II">Vùng II (Đà Nẵng, Cần Thơ, Bắc Ninh...)</option>
              <option value="III">Vùng III (Các tỉnh/thành phố loại II)</option>
              <option value="IV">Vùng IV (Các địa bàn còn lại)</option>
            </select>
          </Field>
          <Field label="Địa chỉ trụ sở (tuỳ chọn)">
            <input placeholder="Nhập địa chỉ..." value={leForm.address} onChange={(e) => setLeForm({ ...leForm, address: e.target.value })} className="field-input" />
          </Field>
          <label className="flex cursor-pointer items-center gap-2.5 text-sm">
            <input type="checkbox" checked={leForm.isDefault} onChange={(e) => setLeForm({ ...leForm, isDefault: e.target.checked })} />
            Đặt làm công ty mặc định
          </label>
        </form>
      </SlideOverSheet>

      {/* Slide-Over Sheet: Department */}
      <SlideOverSheet
        open={deptSheetOpen}
        title={deptEditingId ? 'Cập nhật phòng ban' : 'Thêm phòng ban mới'}
        onClose={() => setDeptSheetOpen(false)}
        width="md"
        footer={
          <>
            <button type="button" onClick={() => setDeptSheetOpen(false)} className="btn-secondary">Hủy</button>
            <button type="submit" form="dept-form" className="btn-primary">
              {deptEditingId ? 'Lưu thay đổi' : 'Tạo phòng ban'}
            </button>
          </>
        }
      >
        <form id="dept-form" onSubmit={handleSaveDepartment} className="space-y-4">
          {entities.length > 1 && (
            <Field label="Thuộc công ty">
              <select
                disabled={Boolean(deptEditingId)}
                value={deptForm.legalEntityId || entities[0]?.id || ''}
                onChange={(e) => setDeptForm({ ...deptForm, legalEntityId: e.target.value })}
                className="field-input"
              >
                {entities.map((le) => (
                  <option key={le.id} value={le.id}>{le.name}</option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Mã phòng ban *">
            <input required placeholder="VD: KINH-DOANH" value={deptForm.code} onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value })} className="field-input" />
          </Field>
          <Field label="Tên phòng ban *">
            <input required placeholder="VD: Phòng Kinh doanh" value={deptForm.name} onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })} className="field-input" />
          </Field>
        </form>
      </SlideOverSheet>

      {/* Slide-Over Sheet: Statutory Policy */}
      <SlideOverSheet
        open={policySheetOpen}
        title={policyEditingId ? 'Chỉnh sửa chính sách bảo hiểm & thuế' : 'Thêm phiên bản chính sách mới'}
        description="Hệ thống sẽ tự động áp dụng mức này cho các kỳ lương từ ngày hiệu lực trở đi."
        onClose={() => setPolicySheetOpen(false)}
        width="lg"
        footer={
          <>
            <button type="button" onClick={() => setPolicySheetOpen(false)} className="btn-secondary">Hủy</button>
            <button type="submit" form="policy-form" className="btn-primary">
              {policyEditingId ? 'Lưu cập nhật' : 'Lưu chính sách'}
            </button>
          </>
        }
      >
        <form id="policy-form" onSubmit={handleSavePolicy} className="grid gap-4 sm:grid-cols-2">
          <Field label="Ngày bắt đầu hiệu lực">
            <input type="date" required value={policyForm.effectiveFrom} onChange={(e) => setPolicyForm({ ...policyForm, effectiveFrom: e.target.value })} className="field-input tabular-nums" />
          </Field>
          <Field label="Trần đóng BHXH / BHYT (VNĐ)">
            <input type="number" required value={policyForm.baseSalaryCapVnd} onChange={(e) => setPolicyForm({ ...policyForm, baseSalaryCapVnd: Number(e.target.value) })} className="field-input tabular-nums" />
          </Field>
          <Field label="Giảm trừ bản thân (VNĐ)">
            <input type="number" required value={policyForm.personalDeductionVnd} onChange={(e) => setPolicyForm({ ...policyForm, personalDeductionVnd: Number(e.target.value) })} className="field-input tabular-nums" />
          </Field>
          <Field label="Giảm trừ mỗi người phụ thuộc (VNĐ)">
            <input type="number" required value={policyForm.dependentDeductionVnd} onChange={(e) => setPolicyForm({ ...policyForm, dependentDeductionVnd: Number(e.target.value) })} className="field-input tabular-nums" />
          </Field>
          <Field label="Lương tối thiểu Vùng I (VNĐ)">
            <input type="number" required value={policyForm.regionalMinWageZone1Vnd} onChange={(e) => setPolicyForm({ ...policyForm, regionalMinWageZone1Vnd: Number(e.target.value) })} className="field-input tabular-nums" />
          </Field>
          <Field label="Lương tối thiểu Vùng II (VNĐ)">
            <input type="number" required value={policyForm.regionalMinWageZone2Vnd} onChange={(e) => setPolicyForm({ ...policyForm, regionalMinWageZone2Vnd: Number(e.target.value) })} className="field-input tabular-nums" />
          </Field>
          <Field label="Lương tối thiểu Vùng III (VNĐ)">
            <input type="number" required value={policyForm.regionalMinWageZone3Vnd} onChange={(e) => setPolicyForm({ ...policyForm, regionalMinWageZone3Vnd: Number(e.target.value) })} className="field-input tabular-nums" />
          </Field>
          <Field label="Lương tối thiểu Vùng IV (VNĐ)">
            <input type="number" required value={policyForm.regionalMinWageZone4Vnd} onChange={(e) => setPolicyForm({ ...policyForm, regionalMinWageZone4Vnd: Number(e.target.value) })} className="field-input tabular-nums" />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Ghi chú căn cứ văn bản">
              <input value={policyForm.notes} onChange={(e) => setPolicyForm({ ...policyForm, notes: e.target.value })} className="field-input" />
            </Field>
          </div>
        </form>
      </SlideOverSheet>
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
