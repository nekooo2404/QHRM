'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Building2,
  CalendarClock,
  FolderTree,
  Plus,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useWorkspace } from '@/components/WorkspaceProvider';
import { SlideOverSheet } from '@/components/SlideOverSheet';
import { TableSkeleton } from '@/components/Skeletons';

const PERMISSION_GROUPS: Array<{
  label: string;
  items: Array<{ code: string; label: string }>;
}> = [
  {
    label: 'Hồ sơ Nhân sự & Hợp đồng',
    items: [
      { code: 'employee:read', label: 'Xem danh bạ & hồ sơ nhân sự' },
      { code: 'employee:write', label: 'Thêm / sửa / cho nghỉ việc nhân sự' },
      { code: 'employee:transfer', label: 'Điều chuyển giữa các pháp nhân' },
      { code: 'contract:read', label: 'Xem hợp đồng & kho tài liệu mã hóa' },
      { code: 'contract:write', label: 'Tái ký hợp đồng & tải lên hồ sơ' },
    ],
  },
  {
    label: 'Chấm công & Nghỉ phép',
    items: [
      { code: 'attendance:read', label: 'Xem bảng chấm công' },
      { code: 'attendance:write', label: 'Nhập công & điều chỉnh ca làm việc' },
      { code: 'attendance:close', label: 'Tổng hợp & chốt kỳ công tháng' },
      { code: 'leave:approve', label: 'Duyệt đơn nghỉ phép / tăng ca' },
    ],
  },
  {
    label: 'Tiền lương, Thuế & Chính sách',
    items: [
      { code: 'payroll:read', label: 'Xem bảng lương & báo cáo' },
      { code: 'payroll:calculate', label: 'Khởi tạo & tính bảng lương' },
      { code: 'payroll:review', label: 'Rà soát bảng lương' },
      { code: 'payroll:approve', label: 'Phê duyệt bảng lương' },
      { code: 'payroll:lock', label: 'Khóa bảng lương & gửi phiếu lương PDF' },
      { code: 'policy:manage', label: 'Cấu hình chính sách BHXH / Thuế' },
    ],
  },
  {
    label: 'Tổ chức & Hệ thống',
    items: [
      { code: 'entity:manage', label: 'Quản lý Công ty, Phòng ban & Phân quyền' },
      { code: 'sso_sync:manage', label: 'Quản lý đồng bộ SSO & nhật ký kiểm toán' },
    ],
  },
];

interface RbacOverviewData {
  payrollFourEyesEnabled: boolean;
  canToggleFourEyes: boolean;
  roles: Array<{
    id: string;
    code: string;
    name: string;
    description: string | null;
    isSystem: boolean;
    baseRole: string;
    permissionsJson: string[];
  }>;
  assignments: Array<{
    id: string;
    employeeId: string;
    roleId: string;
    scopeType: 'ENTERPRISE' | 'LEGAL_ENTITIES' | 'DEPARTMENT_SUBTREE' | 'SELF';
    legalEntityIds: string[];
    departmentId: string | null;
    assignedBy: string;
    createdAt: string;
  }>;
  delegations: Array<{
    id: string;
    delegatorEmployeeId: string;
    delegateEmployeeId: string;
    departmentId: string | null;
    startsAt: string;
    endsAt: string;
    reason: string;
    active: boolean;
  }>;
  employees: Array<{
    id: string;
    employeeCode: string;
    email: string;
    firstName: string;
    lastName: string;
    role: string;
    jobTitle: string;
    legalEntityId: string;
    departmentId: string | null;
    status: string;
    ssoSubject: string | null;
  }>;
  legalEntities: Array<{ id: string; code: string; name: string }>;
  departments: Array<{ id: string; code: string; name: string; parentId: string | null; legalEntityId: string }>;
}

const SCOPE_LABELS: Record<string, string> = {
  ENTERPRISE: 'Toàn tập đoàn (Mọi công ty)',
  LEGAL_ENTITIES: 'Theo công ty thành viên đã chọn',
  DEPARTMENT_SUBTREE: 'Phòng ban & toàn bộ nhóm trực thuộc',
  SELF: 'Chỉ bản thân',
};

export function RbacAccessTab() {
  const { apiCtx, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();

  const [roleSheetOpen, setRoleSheetOpen] = useState(false);
  const [assignSheetOpen, setAssignSheetOpen] = useState(false);
  const [delegationSheetOpen, setDelegationSheetOpen] = useState(false);

  const [roleForm, setRoleForm] = useState({
    code: '',
    name: '',
    description: '',
    permissions: ['employee:read', 'attendance:read'] as string[],
  });

  const [assignForm, setAssignForm] = useState({
    employeeId: '',
    roleId: '',
    scopeType: 'LEGAL_ENTITIES' as 'ENTERPRISE' | 'LEGAL_ENTITIES' | 'DEPARTMENT_SUBTREE' | 'SELF',
    legalEntityIds: [] as string[],
    departmentId: '',
  });

  const [delegationForm, setDelegationForm] = useState({
    delegatorEmployeeId: '',
    delegateEmployeeId: '',
    departmentId: '',
    startsAt: new Date().toISOString().slice(0, 10),
    endsAt: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
    reason: '',
  });

  const { data, isLoading } = useQuery<RbacOverviewData>({
    queryKey: ['iam-rbac-overview', apiCtx.actorEmail],
    queryFn: () => apiRequest<RbacOverviewData>('/api/v1/iam/rbac/overview', apiCtx),
    retry: false,
  });

  if (isLoading) return <TableSkeleton rows={5} />;
  if (!data) {
    return (
      <section className="apple-card p-6 text-sm" style={{ color: 'var(--ink-secondary)' }}>
        Chỉ Chủ doanh nghiệp hoặc Quản trị viên hệ thống mới có quyền xem và thiết lập Ma trận Phân quyền.
      </section>
    );
  }

  const empMap = new Map(data.employees.map((e) => [e.id, e]));
  const roleMap = new Map(data.roles.map((r) => [r.id, r]));
  const leMap = new Map(data.legalEntities.map((le) => [le.id, le]));
  const deptMap = new Map(data.departments.map((d) => [d.id, d]));

  async function handleToggleFourEyes(next: boolean) {
    try {
      await apiRequest('/api/v1/iam/enterprise-policy', apiCtx, {
        method: 'PATCH',
        body: JSON.stringify({ payrollFourEyesEnabled: next }),
      });
      toast.success(
        next
          ? 'Đã bật chính sách Khóa bảng lương 2 người độc lập (4-Eyes).'
          : 'Đã tắt chính sách Khóa bảng lương 2 người.',
      );
      await queryClient.invalidateQueries({ queryKey: ['iam-rbac-overview'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleCreateRole(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/v1/iam/rbac/roles', apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          code: roleForm.code.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_'),
          name: roleForm.name.trim(),
          description: roleForm.description.trim() || undefined,
          baseRole: 'EMPLOYEE',
          permissions: roleForm.permissions,
        }),
      });
      toast.success('Đã tạo vai trò tùy chỉnh mới.');
      setRoleSheetOpen(false);
      setRoleForm({ code: '', name: '', description: '', permissions: ['employee:read', 'attendance:read'] });
      await queryClient.invalidateQueries({ queryKey: ['iam-rbac-overview'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleDeleteRole(id: string) {
    if (!window.confirm('Bạn có chắc muốn xóa vai trò tùy chỉnh này?')) return;
    try {
      await apiRequest(`/api/v1/iam/rbac/roles/${id}`, apiCtx, { method: 'DELETE' });
      toast.success('Đã xóa vai trò tùy chỉnh.');
      await queryClient.invalidateQueries({ queryKey: ['iam-rbac-overview'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleAssignRole(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/v1/iam/rbac/assignments', apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          employeeId: assignForm.employeeId,
          roleId: assignForm.roleId,
          scopeType: assignForm.scopeType,
          legalEntityIds: assignForm.scopeType === 'LEGAL_ENTITIES' ? assignForm.legalEntityIds : [],
          departmentId: assignForm.scopeType === 'DEPARTMENT_SUBTREE' ? assignForm.departmentId || null : null,
        }),
      });
      toast.success('Đã gán vai trò & phạm vi dữ liệu cho nhân sự.');
      setAssignSheetOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['iam-rbac-overview'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleDeleteAssignment(id: string) {
    try {
      await apiRequest(`/api/v1/iam/rbac/assignments/${id}`, apiCtx, { method: 'DELETE' });
      toast.success('Đã thu hồi phân công vai trò.');
      await queryClient.invalidateQueries({ queryKey: ['iam-rbac-overview'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleCreateDelegation(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/v1/iam/rbac/delegations', apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          delegatorEmployeeId: delegationForm.delegatorEmployeeId || undefined,
          delegateEmployeeId: delegationForm.delegateEmployeeId,
          departmentId: delegationForm.departmentId || null,
          startsAt: delegationForm.startsAt,
          endsAt: delegationForm.endsAt,
          reason: delegationForm.reason.trim(),
        }),
      });
      toast.success('Đã thiết lập ủy quyền duyệt đơn có thời hạn.');
      setDelegationSheetOpen(false);
      setDelegationForm((f) => ({ ...f, reason: '' }));
      await queryClient.invalidateQueries({ queryKey: ['iam-rbac-overview'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleRevokeDelegation(id: string) {
    try {
      await apiRequest(`/api/v1/iam/rbac/delegations/${id}`, apiCtx, { method: 'DELETE' });
      toast.success('Đã thu hồi ủy quyền duyệt đơn.');
      await queryClient.invalidateQueries({ queryKey: ['iam-rbac-overview'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  const togglePermission = (code: string) => {
    setRoleForm((prev) => ({
      ...prev,
      permissions: prev.permissions.includes(code)
        ? prev.permissions.filter((p) => p !== code)
        : [...prev.permissions, code],
    }));
  };

  const toggleEntitySelection = (id: string) => {
    setAssignForm((prev) => ({
      ...prev,
      legalEntityIds: prev.legalEntityIds.includes(id)
        ? prev.legalEntityIds.filter((x) => x !== id)
        : [...prev.legalEntityIds, id],
    }));
  };

  return (
    <div className="space-y-6">
      {/* 1. Enterprise Governance Policy (4-Eyes Payroll Lock — Company Owner Only) */}
      <section className="apple-card flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex items-start gap-3">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
            style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}
          >
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold">Khóa bảng lương 2 người độc lập (4-Eyes)</h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-secondary)' }}>
              Khi bật, người lập/tính bảng lương không thể tự khóa (LOCKED) bảng lương đó — bắt buộc có người phê duyệt thứ hai.
              {!data.canToggleFourEyes && ' Chỉ Chủ doanh nghiệp (Company Owner) mới có quyền thay đổi.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={!data.canToggleFourEyes}
          onClick={() => handleToggleFourEyes(!data.payrollFourEyesEnabled)}
          className={data.payrollFourEyesEnabled ? 'btn-primary' : 'btn-secondary'}
        >
          {data.payrollFourEyesEnabled ? 'Đang bật (4-Eyes)' : 'Đang tắt (Linh hoạt SME)'}
        </button>
      </section>

      {/* 2. Role Templates + Custom Roles */}
      <section className="apple-card p-5">
        <div
          className="flex items-center justify-between gap-3 border-b pb-3"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div>
            <h2 className="text-sm font-semibold">Bộ vai trò chuẩn & Vai trò tùy chỉnh ({data.roles.length})</h2>
            <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              Dùng ngay 5 vai trò chuẩn cho SME hoặc tạo vai trò riêng (VD: Kế toán chỉ xem lương, Tuyển dụng không xem lương).
            </p>
          </div>
          <button type="button" onClick={() => setRoleSheetOpen(true)} className="btn-secondary">
            <Plus className="h-4 w-4" />
            Tạo vai trò tùy chỉnh
          </button>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {data.roles.map((r) => (
            <div
              key={r.id}
              className="rounded-xl border p-4"
              style={{ borderColor: 'var(--border-hairline)', background: 'var(--surface-subtle)' }}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold">{r.name}</span>
                    <span
                      className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                      style={{
                        background: r.isSystem ? 'var(--accent-soft)' : 'var(--status-success-bg)',
                        color: r.isSystem ? 'var(--accent-primary)' : 'var(--status-success)',
                      }}
                    >
                      {r.isSystem ? 'Chuẩn' : 'Tùy chỉnh'}
                    </span>
                  </div>
                  <p className="mt-1 text-xs" style={{ color: 'var(--ink-secondary)' }}>
                    {r.description || `Mã: ${r.code}`}
                  </p>
                </div>
                {!r.isSystem && (
                  <button
                    type="button"
                    onClick={() => handleDeleteRole(r.id)}
                    className="rounded-lg p-1.5 text-xs hover:opacity-80"
                    style={{ color: 'var(--status-danger)' }}
                    aria-label={`Xóa vai trò ${r.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <p className="mt-2.5 text-[11px] font-medium tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                {r.permissionsJson.length} quyền được cấp
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* 3. Scoped Multi-Role Assignments */}
      <section className="apple-card p-5">
        <div
          className="flex items-center justify-between gap-3 border-b pb-3"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div>
            <h2 className="text-sm font-semibold">
              Phân công vai trò kiêm nhiệm & Phạm vi dữ liệu ({data.assignments.length})
            </h2>
            <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              Mỗi vai trò áp dụng chặt chẽ trong đúng phạm vi được gán (nhiều công ty con hoặc cây phòng ban cha–con), không trộn chéo quyền.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setAssignForm({
                employeeId: data.employees[0]?.id ?? '',
                roleId: data.roles[0]?.id ?? '',
                scopeType: 'LEGAL_ENTITIES',
                legalEntityIds: data.legalEntities[0] ? [data.legalEntities[0].id] : [],
                departmentId: data.departments[0]?.id ?? '',
              });
              setAssignSheetOpen(true);
            }}
            className="btn-primary"
          >
            <UserCheck className="h-4 w-4" />
            Gán vai trò & phạm vi
          </button>
        </div>

        {data.assignments.length === 0 ? (
          <p className="py-6 text-center text-xs" style={{ color: 'var(--ink-tertiary)' }}>
            Chưa có phân công kiêm nhiệm bổ sung nào. Các nhân sự hiện đang áp dụng vai trò chính trên hồ sơ.
          </p>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
            {data.assignments.map((a) => {
              const emp = empMap.get(a.employeeId);
              const role = roleMap.get(a.roleId);
              const scopeDetail =
                a.scopeType === 'LEGAL_ENTITIES'
                  ? a.legalEntityIds.map((id) => leMap.get(id)?.name ?? id).join(', ')
                  : a.scopeType === 'DEPARTMENT_SUBTREE'
                    ? `${deptMap.get(a.departmentId ?? '')?.name ?? 'Phòng ban'} (+ toàn bộ nhóm con)`
                    : SCOPE_LABELS[a.scopeType];
              return (
                <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">
                        {emp ? `${emp.lastName} ${emp.firstName}` : a.employeeId}
                      </span>
                      <span className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                        ({emp?.email})
                      </span>
                      <span
                        className="rounded-md px-2 py-0.5 text-[11px] font-semibold"
                        style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}
                      >
                        {role?.name ?? a.roleId}
                      </span>
                    </div>
                    <p className="mt-1 flex items-center gap-1.5 text-xs" style={{ color: 'var(--ink-secondary)' }}>
                      {a.scopeType === 'DEPARTMENT_SUBTREE' ? (
                        <FolderTree className="h-3.5 w-3.5" />
                      ) : (
                        <Building2 className="h-3.5 w-3.5" />
                      )}
                      {scopeDetail}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteAssignment(a.id)}
                    className="btn-secondary text-xs"
                    style={{ color: 'var(--status-danger)' }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Thu hồi
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Time-Bounded Approval Delegations */}
      <section className="apple-card p-5">
        <div
          className="flex items-center justify-between gap-3 border-b pb-3"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div>
            <h2 className="text-sm font-semibold">
              Ủy quyền duyệt đơn có thời hạn ({data.delegations.filter((d) => d.active).length})
            </h2>
            <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              Người được ủy quyền chỉ duyệt nghỉ phép/tăng ca trong phòng ban được giao, không kế thừa quyền xem lương/CCCD và tự hết hạn sau ngày kết thúc.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setDelegationForm((prev) => ({
                ...prev,
                delegatorEmployeeId: data.employees[0]?.id ?? '',
                delegateEmployeeId: data.employees[1]?.id ?? data.employees[0]?.id ?? '',
                departmentId: data.departments[0]?.id ?? '',
              }));
              setDelegationSheetOpen(true);
            }}
            className="btn-secondary"
          >
            <CalendarClock className="h-4 w-4" />
            Tạo ủy quyền duyệt
          </button>
        </div>

        {data.delegations.filter((d) => d.active).length === 0 ? (
          <p className="py-6 text-center text-xs" style={{ color: 'var(--ink-tertiary)' }}>
            Hiện chưa có ủy quyền duyệt đơn nào đang hiệu lực.
          </p>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
            {data.delegations
              .filter((d) => d.active)
              .map((d) => {
                const delegator = empMap.get(d.delegatorEmployeeId);
                const delegate = empMap.get(d.delegateEmployeeId);
                const dept = deptMap.get(d.departmentId ?? '');
                return (
                  <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                    <div>
                      <p className="text-sm font-semibold">
                        {delegator ? `${delegator.lastName} ${delegator.firstName}` : 'Quản lý'} →{' '}
                        {delegate ? `${delegate.lastName} ${delegate.firstName}` : 'Người nhận'}
                      </p>
                      <p className="mt-0.5 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                        {dept?.name ?? 'Phòng ban'} · Hiệu lực: {d.startsAt} → {d.endsAt} · {d.reason}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRevokeDelegation(d.id)}
                      className="btn-secondary text-xs"
                      style={{ color: 'var(--status-danger)' }}
                    >
                      Thu hồi sớm
                    </button>
                  </div>
                );
              })}
          </div>
        )}
      </section>

      {/* Sheet 1: Create Custom Role */}
      <SlideOverSheet
        open={roleSheetOpen}
        onClose={() => setRoleSheetOpen(false)}
        title="Tạo vai trò tùy chỉnh"
        description="Chọn chính xác các quyền nghiệp vụ cho vai trò mới (VD: Kế toán chỉ xem lương)."
      >
        <form onSubmit={handleCreateRole} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-xs font-medium">
              <span>Mã vai trò</span>
              <input
                required
                placeholder="VD: PAYROLL_VIEWER"
                value={roleForm.code}
                onChange={(e) => setRoleForm({ ...roleForm, code: e.target.value })}
                className="field-input"
              />
            </label>
            <label className="block space-y-1 text-xs font-medium">
              <span>Tên hiển thị</span>
              <input
                required
                placeholder="VD: Kế toán xem bảng lương"
                value={roleForm.name}
                onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })}
                className="field-input"
              />
            </label>
          </div>
          <label className="block space-y-1 text-xs font-medium">
            <span>Mô tả ngắn</span>
            <input
              placeholder="Mô tả phạm vi công việc của vai trò này"
              value={roleForm.description}
              onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })}
              className="field-input"
            />
          </label>
          <div className="space-y-3">
            {PERMISSION_GROUPS.map((group) => (
              <div
                key={group.label}
                className="rounded-xl border p-3.5"
                style={{ borderColor: 'var(--border-hairline)' }}
              >
                <p className="mb-2 text-xs font-semibold">{group.label}</p>
                <div className="space-y-1.5">
                  {group.items.map((item) => (
                    <label key={item.code} className="flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={roleForm.permissions.includes(item.code)}
                        onChange={() => togglePermission(item.code)}
                      />
                      <span>{item.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <button type="submit" className="btn-primary w-full">
            Lưu vai trò tùy chỉnh
          </button>
        </form>
      </SlideOverSheet>

      {/* Sheet 2: Assign Scoped Role */}
      <SlideOverSheet
        open={assignSheetOpen}
        onClose={() => setAssignSheetOpen(false)}
        title="Gán vai trò & Phạm vi dữ liệu"
        description="Hỗ trợ kiêm nhiệm nhiều vai trò, chọn nhiều Công ty thành viên hoặc Cây phòng ban cha–con."
      >
        <form onSubmit={handleAssignRole} className="space-y-4">
          <label className="block space-y-1 text-xs font-medium">
            <span>Nhân sự</span>
            <select
              required
              value={assignForm.employeeId}
              onChange={(e) => setAssignForm({ ...assignForm, employeeId: e.target.value })}
              className="field-input"
            >
              {data.employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.lastName} {e.firstName} ({e.email})
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1 text-xs font-medium">
            <span>Vai trò áp dụng</span>
            <select
              required
              value={assignForm.roleId}
              onChange={(e) => setAssignForm({ ...assignForm, roleId: e.target.value })}
              className="field-input"
            >
              {data.roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1 text-xs font-medium">
            <span>Phạm vi dữ liệu</span>
            <select
              value={assignForm.scopeType}
              onChange={(e) =>
                setAssignForm({
                  ...assignForm,
                  scopeType: e.target.value as typeof assignForm.scopeType,
                })
              }
              className="field-input"
            >
              <option value="LEGAL_ENTITIES">Chọn nhiều công ty thành viên</option>
              <option value="DEPARTMENT_SUBTREE">Phòng ban & toàn bộ nhóm trực thuộc</option>
              <option value="ENTERPRISE">Toàn tập đoàn (Mọi công ty)</option>
              <option value="SELF">Chỉ bản thân</option>
            </select>
          </label>

          {assignForm.scopeType === 'LEGAL_ENTITIES' && (
            <div
              className="space-y-2 rounded-xl border p-3.5"
              style={{ borderColor: 'var(--border-hairline)' }}
            >
              <p className="text-xs font-semibold">Chọn các công ty thành viên phụ trách</p>
              {data.legalEntities.map((le) => (
                <label key={le.id} className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={assignForm.legalEntityIds.includes(le.id)}
                    onChange={() => toggleEntitySelection(le.id)}
                  />
                  <span>
                    {le.name} ({le.code})
                  </span>
                </label>
              ))}
            </div>
          )}

          {assignForm.scopeType === 'DEPARTMENT_SUBTREE' && (
            <label className="block space-y-1 text-xs font-medium">
              <span>Phòng ban gốc (tự bao gồm tất cả phòng/nhóm con)</span>
              <select
                required
                value={assignForm.departmentId}
                onChange={(e) => setAssignForm({ ...assignForm, departmentId: e.target.value })}
                className="field-input"
              >
                {data.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.code})
                  </option>
                ))}
              </select>
            </label>
          )}

          <button type="submit" className="btn-primary w-full">
            Xác nhận phân công
          </button>
        </form>
      </SlideOverSheet>

      {/* Sheet 3: Create Approval Delegation */}
      <SlideOverSheet
        open={delegationSheetOpen}
        onClose={() => setDelegationSheetOpen(false)}
        title="Tạo ủy quyền duyệt đơn có thời hạn"
        description="Người nhận chỉ được duyệt đơn nghỉ phép/tăng ca trong phòng ban được ủy quyền, tự động hết hạn."
      >
        <form onSubmit={handleCreateDelegation} className="space-y-4">
          <label className="block space-y-1 text-xs font-medium">
            <span>Người ủy quyền (Trưởng bộ phận / Quản lý)</span>
            <select
              required
              value={delegationForm.delegatorEmployeeId}
              onChange={(e) => setDelegationForm({ ...delegationForm, delegatorEmployeeId: e.target.value })}
              className="field-input"
            >
              {data.employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.lastName} {e.firstName} ({e.jobTitle})
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1 text-xs font-medium">
            <span>Người nhận ủy quyền</span>
            <select
              required
              value={delegationForm.delegateEmployeeId}
              onChange={(e) => setDelegationForm({ ...delegationForm, delegateEmployeeId: e.target.value })}
              className="field-input"
            >
              {data.employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.lastName} {e.firstName} ({e.email})
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1 text-xs font-medium">
            <span>Phòng ban áp dụng (bao gồm nhóm trực thuộc)</span>
            <select
              required
              value={delegationForm.departmentId}
              onChange={(e) => setDelegationForm({ ...delegationForm, departmentId: e.target.value })}
              className="field-input"
            >
              {data.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.code})
                </option>
              ))}
            </select>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-xs font-medium">
              <span>Từ ngày</span>
              <input
                type="date"
                required
                value={delegationForm.startsAt}
                onChange={(e) => setDelegationForm({ ...delegationForm, startsAt: e.target.value })}
                className="field-input"
              />
            </label>
            <label className="block space-y-1 text-xs font-medium">
              <span>Đến hết ngày</span>
              <input
                type="date"
                required
                value={delegationForm.endsAt}
                onChange={(e) => setDelegationForm({ ...delegationForm, endsAt: e.target.value })}
                className="field-input"
              />
            </label>
          </div>

          <label className="block space-y-1 text-xs font-medium">
            <span>Lý do ủy quyền</span>
            <input
              required
              placeholder="VD: Công tác Đà Nẵng / Nghỉ phép năm"
              value={delegationForm.reason}
              onChange={(e) => setDelegationForm({ ...delegationForm, reason: e.target.value })}
              className="field-input"
            />
          </label>

          <button type="submit" className="btn-primary w-full">
            Kích hoạt ủy quyền
          </button>
        </form>
      </SlideOverSheet>
    </div>
  );
}
