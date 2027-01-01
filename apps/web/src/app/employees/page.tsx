'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle,
  ArrowRightLeft,
  Building2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileLock2,
  FileSpreadsheet,
  Plus,
  Search,
  ShieldCheck,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type { HrDocumentCategory } from '@qhrm/shared';
import { apiDownloadBlob, apiRequest } from '@/lib/api';
import { CONTRACT_LABELS, ROLE_LABELS, formatVnd } from '@/lib/format';
import { useWorkspace } from '@/components/WorkspaceProvider';
import { ProtectedDocumentModal } from '@/components/ProtectedDocumentModal';
import { Employee360Panel } from '@/components/Employee360Panel';
import { TableSkeleton } from '@/components/Skeletons';

const DOC_CATEGORY_LABELS: Record<HrDocumentCategory, string> = {
  CONTRACT: 'Hợp đồng lao động',
  CONTRACT_ADDENDUM: 'Phụ lục hợp đồng (PLHĐ)',
  CONTRACT_RENEWAL: 'Gia hạn hợp đồng',
  SALARY_DECISION: 'Quyết định tăng lương',
  APPOINTMENT_DECISION: 'Quyết định bổ nhiệm',
  OFFBOARDING_DOSSIER: 'Hồ sơ nghỉ việc',
  ID_CARD: 'CCCD / Giấy tờ tùy thân',
};

export default function EmployeesPage() {
  const { apiCtx, bootstrap, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<'directory' | 'org' | 'vault'>('directory');
  const [page, setPage] = useState(1);
  const [pageSize] = useState(10);
  const [search, setSearch] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('ALL');
  const [contractFilter, setContractFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [missingDocsOnly, setMissingDocsOnly] = useState(false);

  const [showAdd, setShowAdd] = useState(false);
  const [transferTarget, setTransferTarget] = useState<any>(null);
  const [drawerEmpId, setDrawerEmpId] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<any>(null);

  const [uploadEmpId, setUploadEmpId] = useState('');
  const [uploadCategory, setUploadCategory] = useState<HrDocumentCategory>('CONTRACT');
  const [uploadBusy, setUploadBusy] = useState(false);

  const legalEntities = bootstrap?.legalEntities ?? [];

  const [form, setForm] = useState({
    legalEntityId: '',
    departmentId: '',
    employeeCode: '',
    email: '',
    lastName: '',
    firstName: '',
    jobTitle: '',
    baseSalaryVnd: '',
    insuranceSalaryVnd: '',
    taxableAllowanceVnd: '0',
    nonTaxableAllowanceVnd: '0',
    contractType: 'PROBATION',
    nationalId: '',
    phone: '',
    bankName: 'VCB',
    bankAccountNumber: '',
    bankBranch: '',
  });

  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(departmentFilter !== 'ALL' ? { departmentId: departmentFilter } : {}),
    ...(contractFilter !== 'ALL' ? { contractType: contractFilter } : {}),
    ...(statusFilter !== 'ALL' ? { status: statusFilter } : {}),
    ...(missingDocsOnly ? { missingDocsOnly: 'true' } : {}),
  });

  const { data: hrData, isLoading } = useQuery({
    queryKey: [
      'employees',
      apiCtx.actorEmail,
      apiCtx.legalEntityId,
      page,
      search,
      departmentFilter,
      contractFilter,
      statusFilter,
      missingDocsOnly,
    ],
    queryFn: () => apiRequest<any>(`/api/v1/core-hr/employees?${params.toString()}`, apiCtx),
  });

  const { data: docVault } = useQuery({
    queryKey: ['documents', apiCtx.actorEmail, apiCtx.legalEntityId],
    queryFn: () => apiRequest<any>('/api/v1/core-hr/documents', apiCtx),
  });

  const employees = hrData?.employees ?? [];
  const pagination = hrData?.pagination ?? { page: 1, pageSize: 10, total: 0, totalPages: 1 };
  const departments = hrData?.departments ?? [];
  const documentVault = docVault ?? { canDownloadRaw: false, documents: [], complianceAlerts: [] };

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/v1/core-hr/employees', apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          baseSalaryVnd: Number(form.baseSalaryVnd),
          ...(form.insuranceSalaryVnd ? { insuranceSalaryVnd: Number(form.insuranceSalaryVnd) } : {}),
          taxableAllowanceVnd: Number(form.taxableAllowanceVnd || 0),
          nonTaxableAllowanceVnd: Number(form.nonTaxableAllowanceVnd || 0),
          legalEntityId: form.legalEntityId || legalEntities[0]?.id || '',
          departmentId: form.departmentId || departments[0]?.id || '',
        }),
      });
      toast.success(`Đã tiếp nhận ${form.lastName} ${form.firstName} và đẩy sự kiện SSO Outbox.`);
      setForm({
        legalEntityId: '',
        departmentId: '',
        employeeCode: '',
        email: '',
        lastName: '',
        firstName: '',
        jobTitle: '',
        baseSalaryVnd: '',
        insuranceSalaryVnd: '',
        taxableAllowanceVnd: '0',
        nonTaxableAllowanceVnd: '0',
        contractType: 'PROBATION',
        nationalId: '',
        phone: '',
        bankName: 'VCB',
        bankAccountNumber: '',
        bankBranch: '',
      });
      setShowAdd(false);
      await queryClient.invalidateQueries({ queryKey: ['employees'] });
      await queryClient.invalidateQueries({ queryKey: ['overview'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleExcelImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const base64 = await readFileBase64(file);
      const res = await apiRequest<{ importedCount: number; errorCount: number }>(
        '/api/v1/core-hr/employees/import-excel',
        apiCtx,
        {
          method: 'POST',
          body: JSON.stringify({
            fileName: file.name,
            contentBase64: base64,
            legalEntityId: legalEntities[0]?.id,
          }),
        },
      );
      toast.success(`Import Excel hoàn tất: ${res.importedCount} nhân sự mới (${res.errorCount} dòng lỗi).`);
      e.target.value = '';
      await queryClient.invalidateQueries({ queryKey: ['employees'] });
    } catch (err) {
      handleApiError(err);
    }
  }

  async function handleDocUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadBusy(true);
    try {
      const base64 = await readFileBase64(file);
      await apiRequest('/api/v1/core-hr/documents/upload', apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          employeeId: uploadEmpId || employees[0]?.id || '',
          category: uploadCategory,
          fileName: file.name,
          mimeType:
            file.type ||
            (file.name.endsWith('.pdf')
              ? 'application/pdf'
              : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
          contentBase64: base64,
        }),
      });
      toast.success(`Đã mã hóa AES-256-GCM và lưu tệp ${file.name} lên RustFS S3.`);
      e.target.value = '';
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
      await queryClient.invalidateQueries({ queryKey: ['employees'] });
    } catch (err) {
      handleApiError(err);
    } finally {
      setUploadBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-xl p-1" style={{ background: 'var(--surface-subtle)' }}>
          <TabBtn active={tab === 'directory'} onClick={() => setTab('directory')} icon={Users}>
            Nhân sự ({pagination.total})
          </TabBtn>
          <TabBtn active={tab === 'org'} onClick={() => setTab('org')} icon={Building2}>
            Sơ đồ Tổ chức ({departments.length})
          </TabBtn>
          <TabBtn active={tab === 'vault'} onClick={() => setTab('vault')} icon={FileLock2}>
            Kho Hồ sơ Mã hóa ({documentVault.documents.length})
            {documentVault.complianceAlerts.length > 0 && (
              <span
                className="rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
              >
                {documentVault.complianceAlerts.length} thiếu
              </span>
            )}
          </TabBtn>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label
            className="pressable inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium"
            style={{ background: 'var(--surface-elevated)', boxShadow: 'var(--shadow-card)' }}
          >
            <FileSpreadsheet className="h-4 w-4" style={{ color: 'var(--status-success)' }} />
            Import Excel NV
            <input type="file" accept=".xlsx" className="hidden" onChange={handleExcelImport} />
          </label>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="pressable inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium text-white"
            style={{ background: 'var(--accent-primary)' }}
          >
            <Plus className="h-4 w-4" />
            Thêm nhân sự
          </button>
        </div>
      </div>

      {/* Advanced Multi-Filter Bar for 500-2,000+ employees */}
      {tab === 'directory' && (
        <div className="apple-card flex flex-wrap items-center gap-2.5 p-3.5">
          <div
            className="flex min-w-[210px] flex-1 items-center gap-2 rounded-xl px-3 py-1.5"
            style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-hairline)' }}
          >
            <Search className="h-4 w-4" style={{ color: 'var(--ink-tertiary)' }} />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Tìm mã NV, họ tên, email, chức danh..."
              className="w-full bg-transparent text-sm outline-none"
            />
          </div>
          <select
            value={departmentFilter}
            onChange={(e) => {
              setDepartmentFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-xl px-3 py-1.5 text-xs outline-none"
            style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
          >
            <option value="ALL">Tất cả Phòng ban</option>
            {departments.map((d: any) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
          <select
            value={contractFilter}
            onChange={(e) => {
              setContractFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-xl px-3 py-1.5 text-xs outline-none"
            style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
          >
            <option value="ALL">Mọi loại HĐ</option>
            <option value="PROBATION">Thử việc</option>
            <option value="FIXED_TERM_12M">HĐ 12 tháng</option>
            <option value="FIXED_TERM_36M">HĐ 36 tháng</option>
            <option value="INDEFINITE">Không xác định thời hạn</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-xl px-3 py-1.5 text-xs outline-none"
            style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
          >
            <option value="ALL">Mọi trạng thái</option>
            <option value="ACTIVE">Đang làm việc (ACTIVE)</option>
            <option value="TERMINATED">Đã nghỉ việc (TERMINATED)</option>
          </select>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium" style={{ background: missingDocsOnly ? 'var(--status-warning-bg)' : 'var(--surface-canvas)', color: missingDocsOnly ? 'var(--status-warning)' : 'var(--ink-secondary)' }}>
            <input
              type="checkbox"
              checked={missingDocsOnly}
              onChange={(e) => {
                setMissingDocsOnly(e.target.checked);
                setPage(1);
              }}
            />
            Thiếu hồ sơ bắt buộc
          </label>
        </div>
      )}

      {/* Add Employee Form */}
      {showAdd && (
        <form onSubmit={handleAdd} className="apple-card grid gap-3 p-5 sm:grid-cols-3">
          <div className="flex items-center justify-between sm:col-span-3">
            <h3 className="text-sm font-semibold">Tiếp nhận nhân sự mới (Tự động đồng bộ SSO Outbox)</h3>
            <button type="button" onClick={() => setShowAdd(false)} className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
              Đóng
            </button>
          </div>
          <input required placeholder="Mã nhân viên *" value={form.employeeCode} onChange={(e) => setForm({ ...form, employeeCode: e.target.value })} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input required placeholder="Họ và tên đệm *" value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input required placeholder="Tên *" value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input required type="email" placeholder="Email công ty *" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="validated-input rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input required placeholder="Chức danh *" value={form.jobTitle} onChange={(e) => setForm({ ...form, jobTitle: e.target.value })} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input required type="number" min={1000000} placeholder="Lương cơ bản (VND) *" value={form.baseSalaryVnd} onChange={(e) => setForm({ ...form, baseSalaryVnd: e.target.value })} className="tabular-nums rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input type="number" min={0} placeholder="Lương đóng BH (để trống = theo trần)" value={form.insuranceSalaryVnd} onChange={(e) => setForm({ ...form, insuranceSalaryVnd: e.target.value })} className="tabular-nums rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input type="number" min={0} placeholder="Phụ cấp chịu thuế (VND)" value={form.taxableAllowanceVnd} onChange={(e) => setForm({ ...form, taxableAllowanceVnd: e.target.value })} className="tabular-nums rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input type="number" min={0} placeholder="Phụ cấp miễn thuế (VND)" value={form.nonTaxableAllowanceVnd} onChange={(e) => setForm({ ...form, nonTaxableAllowanceVnd: e.target.value })} className="tabular-nums rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input required pattern="\d{9,12}" maxLength={12} placeholder="Số CCCD/CMND (9–12 số) *" value={form.nationalId} onChange={(e) => setForm({ ...form, nationalId: e.target.value })} className="validated-input tabular-nums rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input required pattern="0\d{9,10}" placeholder="Số điện thoại VN *" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="validated-input tabular-nums rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input placeholder="Số TK ngân hàng (UNC)" value={form.bankAccountNumber} onChange={(e) => setForm({ ...form, bankAccountNumber: e.target.value })} className="tabular-nums rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <select value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}>
            <option value="VCB">Vietcombank (VCB)</option>
            <option value="TCB">Techcombank (TCB)</option>
            <option value="BIDV">BIDV</option>
            <option value="ACB">ACB</option>
            <option value="VPB">VPBank</option>
            <option value="MB">MB Bank</option>
          </select>
          <input placeholder="Chi nhánh ngân hàng" value={form.bankBranch} onChange={(e) => setForm({ ...form, bankBranch: e.target.value })} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <select value={form.contractType} onChange={(e) => setForm({ ...form, contractType: e.target.value })} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}>
            <option value="PROBATION">Thử việc</option>
            <option value="FIXED_TERM_12M">HĐ 12 tháng</option>
            <option value="FIXED_TERM_36M">HĐ 36 tháng</option>
            <option value="INDEFINITE">Không xác định thời hạn</option>
          </select>
          <select value={form.legalEntityId || legalEntities[0]?.id || ''} onChange={(e) => setForm({ ...form, legalEntityId: e.target.value })} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}>
            {legalEntities.map((le) => <option key={le.id} value={le.id}>{le.name}</option>)}
          </select>
          <select value={form.departmentId || departments[0]?.id || ''} onChange={(e) => setForm({ ...form, departmentId: e.target.value })} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}>
            {departments.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <button type="submit" className="pressable rounded-xl px-4 py-2 text-sm font-medium text-white" style={{ background: 'var(--accent-primary)' }}>
            Lưu hồ sơ & Đẩy SSO
          </button>
        </form>
      )}

      {/* Paginated Directory */}
      {tab === 'directory' && (
        isLoading ? (
          <TableSkeleton rows={6} />
        ) : (
          <div className="apple-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-xs uppercase tracking-[0.04em]" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                    <th className="px-4 py-3 font-semibold">Nhân sự (Bấm xem 360°)</th>
                    <th className="px-4 py-3 font-semibold">Pháp nhân / Phòng ban</th>
                    <th className="px-4 py-3 font-semibold">Vai trò & Trạng thái</th>
                    <th className="px-4 py-3 font-semibold">Hợp đồng & Lương</th>
                    <th className="px-4 py-3 font-semibold text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {employees.map((emp: any) => (
                    <tr key={emp.id} className="border-b transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02]" style={{ borderColor: 'var(--border-hairline)' }}>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => setDrawerEmpId(emp.id)}
                          className="text-left font-medium hover:underline"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          {emp.fullName}
                        </button>
                        <div className="text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                          {emp.employeeCode} · {emp.email}
                        </div>
                        {!emp.isDocCompliant && (
                          <span className="mt-1 inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold" style={{ background: 'var(--status-warning-bg)', color: 'var(--status-warning)' }}>
                            Thiếu {emp.missingDocCategories.length} hồ sơ bắt buộc
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-block rounded-md px-2 py-0.5 text-xs font-medium" style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}>
                          {emp.legalEntityCode}
                        </span>
                        <div className="mt-0.5 text-xs" style={{ color: 'var(--ink-secondary)' }}>{emp.departmentName}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-xs font-medium">{ROLE_LABELS[emp.role] ?? emp.role}</div>
                        <div className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>{emp.jobTitle} · {emp.status}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="tabular-nums font-medium">
                          {emp.contract && emp.contract.baseSalaryVnd > 0 ? formatVnd(emp.contract.baseSalaryVnd) : 'Bảo mật'}
                        </div>
                        <div className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                          {emp.contract ? CONTRACT_LABELS[emp.contract.contractType] ?? emp.contract.contractType : 'Chưa có HĐ'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Link
                            href={`/employees/${emp.id}`}
                            className="pressable rounded-lg px-2.5 py-1 text-xs font-medium"
                            style={{ background: 'var(--surface-subtle)' }}
                          >
                            Hồ sơ 360°
                          </Link>
                          {legalEntities.length > 1 && emp.status === 'ACTIVE' && (
                            <button
                              type="button"
                              onClick={() => setTransferTarget(emp)}
                              className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium"
                              style={{ background: 'var(--surface-subtle)' }}
                            >
                              <ArrowRightLeft className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Server-side Pagination Controls */}
            <div className="flex items-center justify-between border-t px-4 py-3 text-xs" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-secondary)' }}>
              <span className="tabular-nums">
                Trang {pagination.page} / {pagination.totalPages} · Tổng {pagination.total} nhân sự
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={pagination.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium disabled:opacity-40"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Trước
                </button>
                <button
                  type="button"
                  disabled={pagination.page >= pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium disabled:opacity-40"
                  style={{ background: 'var(--surface-subtle)' }}
                >
                  Sau <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )
      )}

      {/* Org Chart Tab */}
      {tab === 'org' && (
        <div className="grid gap-4 md:grid-cols-2">
          {legalEntities.map((le) => {
            const leDepts = departments.filter((d: any) => d.legalEntityId === le.id);
            return (
              <div key={le.id} className="apple-card p-5">
                <span className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--accent-primary)' }}>{le.code}</span>
                <h3 className="text-base font-semibold">{le.name}</h3>
                <div className="mt-4 space-y-2">
                  {leDepts.map((dept: any) => (
                    <div key={dept.id} className="flex items-center justify-between rounded-xl px-3.5 py-2.5" style={{ background: 'var(--surface-canvas)', marginLeft: dept.parentId ? '1.25rem' : 0 }}>
                      <div>
                        <span className="text-xs font-semibold" style={{ color: 'var(--ink-tertiary)' }}>{dept.code}</span>
                        <p className="text-sm font-medium">{dept.name}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Encrypted Document Vault Tab */}
      {tab === 'vault' && (
        <div className="space-y-5">
          {documentVault.complianceAlerts.length > 0 ? (
            <div className="apple-card p-5" style={{ borderLeft: '4px solid var(--status-warning)' }}>
              <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--status-warning)' }}>
                <AlertTriangle className="h-4 w-4" />
                Cảnh báo Kiểm tra Hồ sơ Tự động: {documentVault.complianceAlerts.length} nhân sự thiếu tệp bắt buộc
              </div>
              <div className="mt-3 space-y-2">
                {documentVault.complianceAlerts.map((alert: any) => (
                  <div key={alert.employeeId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs" style={{ background: 'var(--surface-canvas)' }}>
                    <Link href={`/employees/${alert.employeeId}`} className="font-semibold hover:underline">
                      {alert.employeeName} ({alert.employeeCode})
                    </Link>
                    <div className="flex flex-wrap gap-1.5">
                      {alert.missingCategories.map((cat: HrDocumentCategory) => (
                        <span key={cat} className="rounded-md px-2 py-0.5 font-medium" style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}>
                          Thiếu: {DOC_CATEGORY_LABELS[cat]}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="apple-card flex items-center gap-2 p-4 text-sm font-medium" style={{ color: 'var(--status-success)' }}>
              <ShieldCheck className="h-4 w-4" /> Toàn bộ nhân sự đã đủ tệp hồ sơ bắt buộc.
            </div>
          )}

          <div className="apple-card p-5">
            <h3 className="text-sm font-semibold">Upload Hồ sơ mềm (PDF / Word .doc, .docx) — Mã hóa AES-256-GCM + Vault KMS</h3>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-secondary)' }}>
              Kiểm tra magic-bytes nhị phân, giới hạn 10MB, lưu trên RustFS S3. Người xem không có quyền HR chỉ thấy ảnh PNG đóng dấu Watermark động từ server.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <select value={uploadEmpId || employees[0]?.id || ''} onChange={(e) => setUploadEmpId(e.target.value)} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}>
                {employees.map((e: any) => <option key={e.id} value={e.id}>{e.employeeCode} — {e.fullName}</option>)}
              </select>
              <select value={uploadCategory} onChange={(e) => setUploadCategory(e.target.value as HrDocumentCategory)} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}>
                {(Object.keys(DOC_CATEGORY_LABELS) as HrDocumentCategory[]).map((cat) => (
                  <option key={cat} value={cat}>{DOC_CATEGORY_LABELS[cat]}</option>
                ))}
              </select>
              <label className="pressable inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-white" style={{ background: 'var(--accent-primary)' }}>
                <Upload className="h-4 w-4" />
                {uploadBusy ? 'Đang mã hóa...' : 'Chọn file PDF / Word'}
                <input type="file" accept=".pdf,.doc,.docx" className="hidden" onChange={handleDocUpload} disabled={uploadBusy} />
              </label>
            </div>
          </div>

          <div className="apple-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-xs uppercase tracking-[0.04em]" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                    <th className="px-4 py-3">Nhân sự</th>
                    <th className="px-4 py-3">Loại hồ sơ</th>
                    <th className="px-4 py-3">Tên tệp & Mã hóa</th>
                    <th className="px-4 py-3 text-right">Truy cập bảo vệ</th>
                  </tr>
                </thead>
                <tbody>
                  {documentVault.documents.map((doc: any) => (
                    <tr key={doc.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                      <td className="px-4 py-3">
                        <div className="font-medium">{doc.employeeName}</div>
                        <div className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>{doc.employeeCode}</div>
                      </td>
                      <td className="px-4 py-3 text-xs font-medium">{DOC_CATEGORY_LABELS[doc.category as HrDocumentCategory]}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium">{doc.fileName}</div>
                        <div className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                          {doc.algorithm} · s3://{doc.storageBucket ?? 'qhrm-vault'} · {doc.byteLength} bytes
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const data = await apiRequest<any>(`/api/v1/core-hr/documents/${doc.id}/preview`, apiCtx);
                                setPreviewDoc(data);
                              } catch (err) {
                                handleApiError(err);
                              }
                            }}
                            className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium"
                            style={{ background: 'var(--surface-subtle)' }}
                          >
                            <Eye className="h-3.5 w-3.5" /> Xem PNG Watermark
                          </button>
                          {documentVault.canDownloadRaw && (
                            <button
                              type="button"
                              onClick={() =>
                                apiDownloadBlob(`/api/v1/core-hr/documents/${doc.id}/download`, apiCtx, doc.fileName).catch(handleApiError)
                              }
                              className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-white"
                              style={{ background: 'var(--accent-primary)' }}
                            >
                              <Download className="h-3.5 w-3.5" /> Tải gốc (HR)
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Entity Transfer Card */}
      {transferTarget && (
        <div className="apple-card p-5">
          <h3 className="text-sm font-semibold">Điều chuyển liên Pháp nhân: {transferTarget.fullName}</h3>
          <div className="mt-3 flex flex-wrap gap-2">
            {legalEntities
              .filter((le) => le.id !== transferTarget.legalEntityId)
              .map((le) => {
                const targetDept = departments.find((d: any) => d.legalEntityId === le.id);
                return (
                  <button
                    key={le.id}
                    type="button"
                    onClick={async () => {
                      if (!targetDept) return;
                      try {
                        await apiRequest(`/api/v1/core-hr/employees/${transferTarget.id}/transfer`, apiCtx, {
                          method: 'POST',
                          body: JSON.stringify({
                            toLegalEntityId: le.id,
                            toDepartmentId: targetDept.id,
                            reason: 'Điều chuyển nội bộ Tập đoàn',
                          }),
                        });
                        toast.success(`Đã điều chuyển ${transferTarget.fullName} sang ${le.name}.`);
                        setTransferTarget(null);
                        await queryClient.invalidateQueries({ queryKey: ['employees'] });
                      } catch (err) {
                        handleApiError(err);
                      }
                    }}
                    className="pressable rounded-xl px-3.5 py-2 text-xs font-medium text-white"
                    style={{ background: 'var(--accent-primary)' }}
                  >
                    Chuyển sang {le.name}
                  </button>
                );
              })}
            <button type="button" onClick={() => setTransferTarget(null)} className="pressable rounded-xl px-3.5 py-2 text-xs font-medium" style={{ background: 'var(--surface-subtle)' }}>
              Hủy
            </button>
          </div>
        </div>
      )}

      {/* Slide-Over Employee 360° Drawer */}
      {drawerEmpId && (
        <div
          className="fixed inset-0 z-40 flex justify-end"
          style={{ background: 'var(--surface-scrim)', backdropFilter: 'blur(4px)' }}
          onClick={() => setDrawerEmpId(null)}
        >
          <aside
            className="apple-sheet h-full w-full max-w-2xl overflow-y-auto p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--accent-primary)' }}>
                Hồ sơ Nhân sự 360°
              </span>
              <button type="button" onClick={() => setDrawerEmpId(null)} className="rounded-lg p-1" style={{ color: 'var(--ink-tertiary)' }}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <Employee360Panel employeeId={drawerEmpId} compact />
          </aside>
        </div>
      )}

      <ProtectedDocumentModal doc={previewDoc} apiCtx={apiCtx} onClose={() => setPreviewDoc(null)} />
    </div>
  );
}

function TabBtn({
  active,
  onClick,
  icon: Icon,
  children,
}: {
  active: boolean;
  onClick: () => void;
  icon: any;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="pressable inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium"
      style={{
        background: active ? 'var(--surface-elevated)' : 'transparent',
        color: active ? 'var(--ink-primary)' : 'var(--ink-secondary)',
      }}
    >
      <Icon className="h-4 w-4" />
      {children}
    </button>
  );
}

function readFileBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve(result.includes(',') ? result.split(',')[1] : result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
