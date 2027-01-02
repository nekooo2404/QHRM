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
  ClipboardList,
  Download,
  Eye,
  FileLock2,
  FileSignature,
  FileSpreadsheet,
  Plus,
  Search,
  ShieldCheck,
  Upload,
  Users,
} from 'lucide-react';
import type { HrDocumentCategory } from '@qhrm/shared';
import { apiDownloadBlob, apiRequest } from '@/lib/api';
import {
  CONTRACT_LABELS,
  EMPLOYEE_STATUS_LABELS,
  ROLE_LABELS,
  formatFileSize,
  formatVnd,
} from '@/lib/format';
import { useWorkspace } from '@/components/WorkspaceProvider';
import { ProtectedDocumentModal } from '@/components/ProtectedDocumentModal';
import { Employee360Panel } from '@/components/Employee360Panel';
import { SlideOverSheet } from '@/components/SlideOverSheet';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { PageHeader } from '@/components/PageHeader';
import { TableSkeleton } from '@/components/Skeletons';
import { EsignContractsTab, LifecycleChecklistsTab } from '@/components/LifecycleWave2Tabs';
import { IdentityOcrScannerCard, type ScannedImageFile } from '@/components/IdentityOcrScannerCard';

const DOC_CATEGORY_LABELS: Record<HrDocumentCategory, string> = {
  CONTRACT: 'Hợp đồng lao động',
  CONTRACT_ADDENDUM: 'Phụ lục hợp đồng',
  CONTRACT_RENEWAL: 'Gia hạn hợp đồng',
  SALARY_DECISION: 'Quyết định tăng lương',
  APPOINTMENT_DECISION: 'Quyết định bổ nhiệm',
  OFFBOARDING_DOSSIER: 'Hồ sơ nghỉ việc',
  ID_CARD: 'CCCD / Giấy tờ tùy thân',
  DEPENDENT_DOC: 'Giấy tờ người phụ thuộc',
};

export default function EmployeesPage() {
  const { apiCtx, bootstrap, handleApiError } = useWorkspace();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<'directory' | 'esign' | 'checklists' | 'org' | 'vault'>('directory');
  const [page, setPage] = useState(1);
  const [pageSize] = useState(10);
  const [search, setSearch] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('ALL');
  const [contractFilter, setContractFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [missingDocsOnly, setMissingDocsOnly] = useState(false);

  const [showAddSheet, setShowAddSheet] = useState(false);
  const [showUploadSheet, setShowUploadSheet] = useState(false);
  const [transferTarget, setTransferTarget] = useState<any>(null);
  const [drawerEmpId, setDrawerEmpId] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<any>(null);

  const [uploadEmpId, setUploadEmpId] = useState('');
  const [uploadCategory, setUploadCategory] = useState<HrDocumentCategory>('CONTRACT');
  const [uploadBusy, setUploadBusy] = useState(false);

  const [scannedIdFile, setScannedIdFile] = useState<ScannedImageFile | null>(null);
  const [autoSaveIdToVault, setAutoSaveIdToVault] = useState(true);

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
    dateOfBirth: '',
    gender: '' as '' | 'MALE' | 'FEMALE' | 'OTHER',
    permanentAddress: '',
    nationalIdIssueDate: '',
    nationalIdIssuePlace: '',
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

  // Dedicated full list (up to 100) for e-Sign, Checklist, and Upload employee selectors (not truncated to page 1 / 10 rows)
  const { data: selectorEmployeesData } = useQuery({
    queryKey: ['employees-selector', apiCtx.actorEmail, apiCtx.legalEntityId],
    queryFn: () => apiRequest<any>('/api/v1/core-hr/employees?page=1&pageSize=100', apiCtx),
  });

  const employees = hrData?.employees ?? [];
  const allEmployeesForSelectors = selectorEmployeesData?.employees ?? employees;
  const pagination = hrData?.pagination ?? { page: 1, pageSize: 10, total: 0, totalPages: 1 };
  const departments = hrData?.departments ?? [];
  const documentVault = docVault ?? { canDownloadRaw: false, documents: [], complianceAlerts: [] };

  const hasActiveFilters =
    Boolean(search.trim()) ||
    departmentFilter !== 'ALL' ||
    contractFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    missingDocsOnly;

  function resetFilters() {
    setSearch('');
    setDepartmentFilter('ALL');
    setContractFilter('ALL');
    setStatusFilter('ALL');
    setMissingDocsOnly(false);
    setPage(1);
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    try {
      const created = await apiRequest<{ id?: string }>('/api/v1/core-hr/employees', apiCtx, {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          dateOfBirth: form.dateOfBirth || null,
          gender: form.gender || null,
          permanentAddress: form.permanentAddress.trim() || null,
          nationalIdIssueDate: form.nationalIdIssueDate || null,
          nationalIdIssuePlace: form.nationalIdIssuePlace.trim() || null,
          baseSalaryVnd: Number(form.baseSalaryVnd),
          ...(form.insuranceSalaryVnd ? { insuranceSalaryVnd: Number(form.insuranceSalaryVnd) } : {}),
          taxableAllowanceVnd: Number(form.taxableAllowanceVnd || 0),
          nonTaxableAllowanceVnd: Number(form.nonTaxableAllowanceVnd || 0),
          legalEntityId: form.legalEntityId || legalEntities[0]?.id || '',
          departmentId: form.departmentId || departments[0]?.id || '',
        }),
      });

      let vaulted = false;
      if (scannedIdFile && autoSaveIdToVault && created?.id) {
        try {
          await apiRequest('/api/v1/core-hr/documents/upload', apiCtx, {
            method: 'POST',
            body: JSON.stringify({
              employeeId: created.id,
              category: 'ID_CARD',
              fileName: scannedIdFile.fileName,
              mimeType: scannedIdFile.mimeType,
              contentBase64: scannedIdFile.contentBase64,
            }),
          });
          vaulted = true;
        } catch (uploadErr) {
          handleApiError(uploadErr);
        }
      }

      toast.success(
        `Đã thêm nhân viên ${form.lastName} ${form.firstName}${vaulted ? ' và mã hóa lưu CCCD vào Kho hồ sơ Vault' : ''}.`,
      );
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
        dateOfBirth: '',
        gender: '',
        permanentAddress: '',
        nationalIdIssueDate: '',
        nationalIdIssuePlace: '',
        phone: '',
        bankName: 'VCB',
        bankAccountNumber: '',
        bankBranch: '',
      });
      setScannedIdFile(null);
      setAutoSaveIdToVault(true);
      setShowAddSheet(false);
      await queryClient.invalidateQueries({ queryKey: ['employees'] });
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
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
            legalEntityId:
              (apiCtx.legalEntityId && apiCtx.legalEntityId !== 'ALL' ? apiCtx.legalEntityId : undefined) ??
              legalEntities[0]?.id,
          }),
        },
      );
      toast.success(`Đã nhập ${res.importedCount} nhân sự từ Excel${res.errorCount > 0 ? ` (${res.errorCount} dòng chưa hợp lệ)` : ''}.`);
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
            (file.name.toLowerCase().endsWith('.pdf')
              ? 'application/pdf'
              : file.name.toLowerCase().endsWith('.png')
                ? 'image/png'
                : file.name.toLowerCase().endsWith('.jpg') || file.name.toLowerCase().endsWith('.jpeg')
                  ? 'image/jpeg'
                  : file.name.toLowerCase().endsWith('.webp')
                    ? 'image/webp'
                    : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
          contentBase64: base64,
        }),
      });
      toast.success(`Đã lưu bảo mật tài liệu "${file.name}".`);
      e.target.value = '';
      setShowUploadSheet(false);
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
      await queryClient.invalidateQueries({ queryKey: ['employees'] });
    } catch (err) {
      handleApiError(err);
    } finally {
      setUploadBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Nhân sự & Hồ sơ"
        description="Tra cứu thông tin nhân viên, sơ đồ phòng ban và kho tài liệu hợp đồng."
        actions={
          <>
            {tab === 'vault' ? (
              <button type="button" onClick={() => setShowUploadSheet(true)} className="btn-primary">
                <Upload className="h-4 w-4" />
                Tải hồ sơ lên
              </button>
            ) : (
              <>
                <label className="btn-secondary cursor-pointer">
                  <FileSpreadsheet className="h-4 w-4" style={{ color: 'var(--status-success)' }} />
                  Nhập Excel
                  <input type="file" accept=".xlsx" className="hidden" onChange={handleExcelImport} />
                </label>
                <button type="button" onClick={() => setShowAddSheet(true)} className="btn-primary">
                  <Plus className="h-4 w-4" />
                  Thêm nhân viên
                </button>
              </>
            )}
          </>
        }
      />

      {/* Accessible Segmented Control */}
      <SegmentedTabs
        ariaLabel="Chế độ xem Nhân sự"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'directory', label: 'Danh sách', count: pagination.total, icon: Users },
          { id: 'esign', label: 'Hợp đồng & Ký OTP', icon: FileSignature },
          { id: 'checklists', label: 'Onboarding / Offboarding', icon: ClipboardList },
          { id: 'org', label: 'Sơ đồ phòng ban', count: departments.length, icon: Building2 },
          {
            id: 'vault',
            label: 'Hồ sơ & Giấy tờ',
            count: documentVault.documents.length,
            badge: documentVault.complianceAlerts.length > 0 ? `${documentVault.complianceAlerts.length} thiếu` : undefined,
            badgeTone: 'warning',
            icon: FileLock2,
          },
        ]}
      />

      {tab === 'esign' && <EsignContractsTab employees={allEmployeesForSelectors} />}
      {tab === 'checklists' && <LifecycleChecklistsTab employees={allEmployeesForSelectors} />}

      {/* Directory Filter Bar */}
      {tab === 'directory' && (
        <div className="apple-card flex flex-wrap items-center gap-2.5 p-3.5">
          <div
            className="flex min-h-[42px] min-w-[220px] flex-1 items-center gap-2 rounded-xl px-3"
            style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-hairline)' }}
          >
            <Search className="h-4 w-4 shrink-0" style={{ color: 'var(--ink-tertiary)' }} />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Tìm tên, mã nhân viên, email hoặc chức danh..."
              className="w-full bg-transparent text-sm outline-none"
            />
          </div>
          <select
            value={departmentFilter}
            onChange={(e) => {
              setDepartmentFilter(e.target.value);
              setPage(1);
            }}
            className="min-h-[42px] rounded-xl px-3 text-sm outline-none"
            style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
          >
            <option value="ALL">Tất cả phòng ban</option>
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
            className="min-h-[42px] rounded-xl px-3 text-sm outline-none"
            style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
          >
            <option value="ALL">Mọi hợp đồng</option>
            <option value="PROBATION">Thử việc</option>
            <option value="FIXED_TERM_12M">Hợp đồng 12 tháng</option>
            <option value="FIXED_TERM_36M">Hợp đồng 36 tháng</option>
            <option value="INDEFINITE">Không xác định thời hạn</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="min-h-[42px] rounded-xl px-3 text-sm outline-none"
            style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
          >
            <option value="ALL">Mọi trạng thái</option>
            <option value="ACTIVE">Đang làm việc</option>
            <option value="TERMINATED">Đã nghỉ việc</option>
          </select>
          <label
            className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl px-3 text-xs font-medium"
            style={{
              background: missingDocsOnly ? 'var(--status-warning-bg)' : 'var(--surface-canvas)',
              color: missingDocsOnly ? 'var(--status-warning)' : 'var(--ink-secondary)',
            }}
          >
            <input
              type="checkbox"
              checked={missingDocsOnly}
              onChange={(e) => {
                setMissingDocsOnly(e.target.checked);
                setPage(1);
              }}
            />
            Thiếu giấy tờ
          </label>
          {hasActiveFilters && (
            <button type="button" onClick={resetFilters} className="btn-secondary min-h-[42px] px-3 text-xs">
              Xóa bộ lọc
            </button>
          )}
        </div>
      )}

      {/* Paginated Directory */}
      {tab === 'directory' && (
        isLoading ? (
          <TableSkeleton rows={6} />
        ) : employees.length === 0 ? (
          <div className="apple-card flex flex-col items-center justify-center gap-3 py-14 text-center">
            <Users className="h-8 w-8 opacity-40" />
            <div>
              <p className="text-base font-semibold">
                {hasActiveFilters ? 'Không tìm thấy nhân viên phù hợp' : 'Chưa có nhân viên nào'}
              </p>
              <p className="mt-1 text-sm" style={{ color: 'var(--ink-secondary)' }}>
                {hasActiveFilters
                  ? 'Thử thay đổi từ khóa tìm kiếm hoặc bỏ bớt bộ lọc.'
                  : 'Bắt đầu bằng cách thêm nhân viên đầu tiên hoặc nhập nhanh từ file Excel.'}
              </p>
            </div>
            {hasActiveFilters ? (
              <button type="button" onClick={resetFilters} className="btn-secondary">
                Xóa bộ lọc
              </button>
            ) : (
              <button type="button" onClick={() => setShowAddSheet(true)} className="btn-primary">
                <Plus className="h-4 w-4" />
                Thêm nhân viên đầu tiên
              </button>
            )}
          </div>
        ) : (
          <div className="apple-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-xs font-medium" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                    <th className="px-5 py-3.5">Nhân viên</th>
                    <th className="px-4 py-3.5">Đơn vị & Phòng ban</th>
                    <th className="px-4 py-3.5">Chức danh & Trạng thái</th>
                    <th className="px-4 py-3.5">Hợp đồng & Lương</th>
                    <th className="px-5 py-3.5 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {employees.map((emp: any) => {
                    const initial = String(emp.fullName ?? 'N').trim().split(' ').slice(-1)[0]?.charAt(0).toUpperCase() || 'N';
                    return (
                    <tr
                      key={emp.id}
                      onClick={() => setDrawerEmpId(emp.id)}
                      className="data-row cursor-pointer border-b transition-colors"
                      style={{ borderColor: 'var(--border-hairline)' }}
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-start gap-3">
                          <span
                            className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold"
                            style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}
                            aria-hidden="true"
                          >
                            {initial}
                          </span>
                          <div className="min-w-0">
                            <div className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
                              {emp.fullName}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                              <span>{emp.employeeCode}</span>
                              <span className="truncate">{emp.email}</span>
                            </div>
                            {!emp.isDocCompliant && (
                              <span
                                className="mt-1.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium"
                                style={{ background: 'var(--status-warning-bg)', color: 'var(--status-warning)' }}
                              >
                                Thiếu {emp.missingDocCategories.length} giấy tờ
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className="inline-block rounded-md px-2 py-0.5 text-xs font-medium"
                          style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}
                        >
                          {emp.legalEntityCode}
                        </span>
                        <div className="mt-1 text-xs" style={{ color: 'var(--ink-secondary)' }}>
                          {emp.departmentName}
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="text-sm font-medium">{emp.jobTitle}</div>
                        <div className="mt-1 flex items-center gap-2">
                          <span
                            className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                            style={{
                              background: emp.status === 'ACTIVE' ? 'var(--status-success-bg)' : 'var(--status-danger-bg)',
                              color: emp.status === 'ACTIVE' ? 'var(--status-success)' : 'var(--status-danger)',
                            }}
                          >
                            {EMPLOYEE_STATUS_LABELS[emp.status] ?? emp.status}
                          </span>
                          <span className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                            {ROLE_LABELS[emp.role] ?? emp.role}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="tabular-nums font-semibold">
                          {emp.contract && emp.contract.baseSalaryVnd > 0 ? formatVnd(emp.contract.baseSalaryVnd) : 'Riêng tư'}
                        </div>
                        <div className="mt-0.5 text-xs" style={{ color: 'var(--ink-secondary)' }}>
                          {emp.contract ? CONTRACT_LABELS[emp.contract.contractType] ?? emp.contract.contractType : 'Chưa có hợp đồng'}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setDrawerEmpId(emp.id)}
                            className="btn-secondary min-h-[36px] px-3 py-1 text-xs"
                          >
                            Xem hồ sơ
                          </button>
                          {legalEntities.length > 1 && emp.status === 'ACTIVE' && (
                            <button
                              type="button"
                              onClick={() => setTransferTarget(emp)}
                              className="pressable flex h-9 w-9 items-center justify-center rounded-xl"
                              style={{ background: 'var(--surface-subtle)' }}
                              title="Điều chuyển công ty thành viên"
                            >
                              <ArrowRightLeft className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between border-t px-5 py-3.5 text-xs" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-secondary)' }}>
              <span className="tabular-nums">
                Trang {pagination.page} / {pagination.totalPages} · {pagination.total} nhân viên
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={pagination.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="btn-secondary min-h-[36px] px-3 py-1 text-xs"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Trước
                </button>
                <button
                  type="button"
                  disabled={pagination.page >= pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="btn-secondary min-h-[36px] px-3 py-1 text-xs"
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
              <div key={le.id} className="apple-card p-6">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-semibold">{le.name}</h3>
                  <span className="rounded-md px-2 py-0.5 text-xs font-medium" style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}>
                    {le.code}
                  </span>
                </div>
                <div className="mt-4 space-y-2">
                  {leDepts.length === 0 ? (
                    <p className="py-4 text-sm" style={{ color: 'var(--ink-tertiary)' }}>
                      Chưa có phòng ban nào. Bạn có thể tạo phòng ban trong mục Cài đặt.
                    </p>
                  ) : (
                    leDepts.map((dept: any) => (
                      <div
                        key={dept.id}
                        className="flex items-center justify-between rounded-xl px-4 py-3"
                        style={{ background: 'var(--surface-canvas)', marginLeft: dept.parentId ? '1.25rem' : 0 }}
                      >
                        <div>
                          <p className="text-sm font-medium">{dept.name}</p>
                          <span className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>Mã: {dept.code}</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Document Vault Tab */}
      {tab === 'vault' && (
        <div className="space-y-5">
          {documentVault.complianceAlerts.length > 0 ? (
            <div className="apple-card p-5">
              <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--status-warning)' }}>
                <AlertTriangle className="h-4 w-4" />
                {documentVault.complianceAlerts.length} nhân viên chưa nộp đủ giấy tờ bắt buộc
              </div>
              <div className="mt-3 space-y-2">
                {documentVault.complianceAlerts.map((alert: any) => (
                  <div
                    key={alert.employeeId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-3 text-xs"
                    style={{ background: 'var(--surface-canvas)' }}
                  >
                    <Link href={`/employees/${alert.employeeId}`} className="text-sm font-semibold hover:underline">
                      {alert.employeeName} <span className="font-normal opacity-70">({alert.employeeCode})</span>
                    </Link>
                    <div className="flex flex-wrap gap-1.5">
                      {alert.missingCategories.map((cat: HrDocumentCategory) => (
                        <span
                          key={cat}
                          className="rounded-full px-2.5 py-0.5 font-medium"
                          style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
                        >
                          Thiếu {DOC_CATEGORY_LABELS[cat]}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="apple-card flex items-center gap-2.5 p-4 text-sm font-medium" style={{ color: 'var(--status-success)' }}>
              <ShieldCheck className="h-4 w-4" /> Tất cả nhân viên đã hoàn thiện đầy đủ hồ sơ bắt buộc.
            </div>
          )}

          <div className="apple-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-xs font-medium" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                    <th className="px-5 py-3.5">Nhân viên</th>
                    <th className="px-4 py-3.5">Loại tài liệu</th>
                    <th className="px-4 py-3.5">Tên file</th>
                    <th className="px-5 py-3.5 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {documentVault.documents.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-5 py-10 text-center text-sm" style={{ color: 'var(--ink-tertiary)' }}>
                        Chưa có tài liệu nào được lưu. Nhấn &ldquo;Tải hồ sơ lên&rdquo; để bắt đầu.
                      </td>
                    </tr>
                  ) : (
                    documentVault.documents.map((doc: any) => (
                      <tr key={doc.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                        <td className="px-5 py-3.5">
                          <div className="font-medium">{doc.employeeName}</div>
                          <div className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>{doc.employeeCode}</div>
                        </td>
                        <td className="px-4 py-3.5 text-xs font-medium">
                          {DOC_CATEGORY_LABELS[doc.category as HrDocumentCategory] ?? doc.category}
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="font-medium">{doc.fileName}</div>
                          <div className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                            {formatFileSize(doc.byteLength)} · Lưu trữ bảo mật
                          </div>
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center gap-2">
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
                              className="btn-secondary min-h-[36px] px-3 py-1 text-xs"
                            >
                              <Eye className="h-3.5 w-3.5" /> Xem tài liệu
                            </button>
                            {documentVault.canDownloadRaw && (
                              <button
                                type="button"
                                onClick={() =>
                                  apiDownloadBlob(`/api/v1/core-hr/documents/${doc.id}/download`, apiCtx, doc.fileName).catch(handleApiError)
                                }
                                className="btn-primary min-h-[36px] px-3 py-1 text-xs"
                              >
                                <Download className="h-3.5 w-3.5" /> Tải bản gốc
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Slide-Over Sheet: Add Employee */}
      <SlideOverSheet
        open={showAddSheet}
        title="Thêm nhân viên mới"
        description="Hệ thống sẽ tự động tạo hợp đồng ban đầu và đồng bộ tài khoản cho nhân viên."
        onClose={() => setShowAddSheet(false)}
        width="lg"
        footer={
          <>
            <button type="button" onClick={() => setShowAddSheet(false)} className="btn-secondary">
              Hủy
            </button>
            <button type="submit" form="add-employee-form" className="btn-primary">
              Lưu nhân viên
            </button>
          </>
        }
      >
        <form id="add-employee-form" onSubmit={handleAdd} className="space-y-6">
          <IdentityOcrScannerCard
            documentType="CCCD"
            apiCtx={apiCtx}
            onError={handleApiError}
            onClear={() => setScannedIdFile(null)}
            onScanned={({ extracted, file }) => {
              setScannedIdFile(file);
              setForm((prev) => ({
                ...prev,
                lastName: extracted.lastName || prev.lastName,
                firstName: extracted.firstName || prev.firstName,
                nationalId: extracted.nationalId || prev.nationalId,
                dateOfBirth: extracted.dateOfBirth || prev.dateOfBirth,
                gender: extracted.gender || prev.gender,
                permanentAddress: extracted.permanentAddress || prev.permanentAddress,
                nationalIdIssueDate: extracted.issueDate || prev.nationalIdIssueDate,
                nationalIdIssuePlace: extracted.issuePlace || prev.nationalIdIssuePlace,
              }));
            }}
          />

          {scannedIdFile && (
            <label
              className="flex cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs"
              style={{ borderColor: 'var(--border-hairline)', background: 'var(--surface-canvas)' }}
            >
              <input
                type="checkbox"
                checked={autoSaveIdToVault}
                onChange={(e) => setAutoSaveIdToVault(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              <ShieldCheck className="h-4 w-4 shrink-0" style={{ color: 'var(--status-success)' }} />
              <span>
                Tự động mã hóa AES-256-GCM và lưu ảnh <strong>{scannedIdFile.fileName}</strong> vào Kho hồ sơ Vault (CCCD) sau khi tạo nhân viên.
              </span>
            </label>
          )}

          <div className="space-y-3">
            <h3 className="text-sm font-semibold">1. Thông tin cá nhân</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Mã nhân viên *">
                <input required placeholder="VD: NV-012" value={form.employeeCode} onChange={(e) => setForm({ ...form, employeeCode: e.target.value })} className="field-input" />
              </Field>
              <Field label="Email công ty *">
                <input required type="email" placeholder="ten@congty.vn" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="field-input validated-input" />
              </Field>
              <Field label="Họ và tên đệm *">
                <input required placeholder="Nguyễn Văn" value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} className="field-input" />
              </Field>
              <Field label="Tên *">
                <input required placeholder="An" value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} className="field-input" />
              </Field>
              <Field label="Số CCCD (9–12 số) *">
                <input required pattern="\d{9,12}" maxLength={12} placeholder="079095001234" value={form.nationalId} onChange={(e) => setForm({ ...form, nationalId: e.target.value })} className="field-input validated-input tabular-nums" />
              </Field>
              <Field label="Số điện thoại *">
                <input required pattern="0\d{9,10}" placeholder="0901234567" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="field-input validated-input tabular-nums" />
              </Field>
              <Field label="Ngày sinh">
                <input type="date" value={form.dateOfBirth} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} className="field-input tabular-nums" />
              </Field>
              <Field label="Giới tính">
                <select value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value as '' | 'MALE' | 'FEMALE' | 'OTHER' })} className="field-input">
                  <option value="">— Chọn giới tính —</option>
                  <option value="MALE">Nam</option>
                  <option value="FEMALE">Nữ</option>
                  <option value="OTHER">Khác</option>
                </select>
              </Field>
              <Field label="Ngày cấp CCCD">
                <input type="date" value={form.nationalIdIssueDate} onChange={(e) => setForm({ ...form, nationalIdIssueDate: e.target.value })} className="field-input tabular-nums" />
              </Field>
              <Field label="Nơi cấp CCCD">
                <input placeholder="Cục Cảnh sát QLHC về TTXH" value={form.nationalIdIssuePlace} onChange={(e) => setForm({ ...form, nationalIdIssuePlace: e.target.value })} className="field-input" />
              </Field>
              <div className="sm:col-span-2">
                <Field label="Địa chỉ thường trú">
                  <input placeholder="Số nhà, đường, phường/xã, quận/huyện, tỉnh/TP" value={form.permanentAddress} onChange={(e) => setForm({ ...form, permanentAddress: e.target.value })} className="field-input" />
                </Field>
              </div>
            </div>
          </div>

          <div className="space-y-3 border-t pt-5" style={{ borderColor: 'var(--border-hairline)' }}>
            <h3 className="text-sm font-semibold">2. Công việc & Lương</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {legalEntities.length > 1 && (
                <Field label="Công ty thành viên">
                  <select value={form.legalEntityId || legalEntities[0]?.id || ''} onChange={(e) => setForm({ ...form, legalEntityId: e.target.value })} className="field-input">
                    {legalEntities.map((le) => <option key={le.id} value={le.id}>{le.name}</option>)}
                  </select>
                </Field>
              )}
              <Field label="Phòng ban">
                <select value={form.departmentId || departments[0]?.id || ''} onChange={(e) => setForm({ ...form, departmentId: e.target.value })} className="field-input">
                  {departments.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </Field>
              <Field label="Chức danh *">
                <input required placeholder="VD: Chuyên viên Kinh doanh" value={form.jobTitle} onChange={(e) => setForm({ ...form, jobTitle: e.target.value })} className="field-input" />
              </Field>
              <Field label="Loại hợp đồng">
                <select value={form.contractType} onChange={(e) => setForm({ ...form, contractType: e.target.value })} className="field-input">
                  <option value="PROBATION">Thử việc</option>
                  <option value="FIXED_TERM_12M">Hợp đồng 12 tháng</option>
                  <option value="FIXED_TERM_36M">Hợp đồng 36 tháng</option>
                  <option value="INDEFINITE">Không xác định thời hạn</option>
                </select>
              </Field>
              <Field label="Lương cơ bản (VNĐ) *">
                <input required type="number" min={1000000} step={500000} placeholder="15000000" value={form.baseSalaryVnd} onChange={(e) => setForm({ ...form, baseSalaryVnd: e.target.value })} className="field-input tabular-nums" />
              </Field>
              <Field label="Lương đóng bảo hiểm (để trống = tự động)">
                <input type="number" min={0} step={500000} placeholder="Tự động theo quy định" value={form.insuranceSalaryVnd} onChange={(e) => setForm({ ...form, insuranceSalaryVnd: e.target.value })} className="field-input tabular-nums" />
              </Field>
              <Field label="Phụ cấp chịu thuế (VNĐ)">
                <input type="number" min={0} step={100000} value={form.taxableAllowanceVnd} onChange={(e) => setForm({ ...form, taxableAllowanceVnd: e.target.value })} className="field-input tabular-nums" />
              </Field>
              <Field label="Phụ cấp miễn thuế (VNĐ)">
                <input type="number" min={0} step={100000} value={form.nonTaxableAllowanceVnd} onChange={(e) => setForm({ ...form, nonTaxableAllowanceVnd: e.target.value })} className="field-input tabular-nums" />
              </Field>
            </div>
          </div>

          <div className="space-y-3 border-t pt-5" style={{ borderColor: 'var(--border-hairline)' }}>
            <h3 className="text-sm font-semibold">3. Tài khoản nhận lương (tuỳ chọn)</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Ngân hàng">
                <select value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} className="field-input">
                  <option value="VCB">Vietcombank</option>
                  <option value="TCB">Techcombank</option>
                  <option value="BIDV">BIDV</option>
                  <option value="ACB">ACB</option>
                  <option value="VPB">VPBank</option>
                  <option value="MB">MB Bank</option>
                </select>
              </Field>
              <Field label="Số tài khoản">
                <input placeholder="Nhập số tài khoản" value={form.bankAccountNumber} onChange={(e) => setForm({ ...form, bankAccountNumber: e.target.value })} className="field-input tabular-nums" />
              </Field>
              <div className="sm:col-span-2">
                <Field label="Chi nhánh">
                  <input placeholder="VD: Chi nhánh TP.HCM" value={form.bankBranch} onChange={(e) => setForm({ ...form, bankBranch: e.target.value })} className="field-input" />
                </Field>
              </div>
            </div>
          </div>
        </form>
      </SlideOverSheet>

      {/* Slide-Over Sheet: Upload Document */}
      <SlideOverSheet
        open={showUploadSheet}
        title="Tải hồ sơ lên"
        description="Hỗ trợ PDF, Word (.doc, .docx) và ảnh CCCD/Giấy tờ (.jpg, .png, .webp) tối đa 10 MB. Mã hóa AES-256-GCM tự động."
        onClose={() => setShowUploadSheet(false)}
        width="md"
      >
        <div className="space-y-4">
          <Field label="Chọn nhân viên">
            <select
              value={uploadEmpId || allEmployeesForSelectors[0]?.id || ''}
              onChange={(e) => setUploadEmpId(e.target.value)}
              className="field-input"
            >
              {allEmployeesForSelectors.map((e: any) => (
                <option key={e.id} value={e.id}>
                  {e.employeeCode} — {e.fullName}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Loại giấy tờ">
            <select
              value={uploadCategory}
              onChange={(e) => setUploadCategory(e.target.value as HrDocumentCategory)}
              className="field-input"
            >
              {(Object.keys(DOC_CATEGORY_LABELS) as HrDocumentCategory[]).map((cat) => (
                <option key={cat} value={cat}>{DOC_CATEGORY_LABELS[cat]}</option>
              ))}
            </select>
          </Field>
          <label className="btn-primary w-full cursor-pointer py-3">
            <Upload className="h-4 w-4" />
            {uploadBusy ? 'Đang mã hóa & tải lên...' : 'Chọn file PDF, Word hoặc Ảnh giấy tờ'}
            <input type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp" className="hidden" onChange={handleDocUpload} disabled={uploadBusy} />
          </label>
        </div>
      </SlideOverSheet>

      {/* Slide-Over Sheet: Entity Transfer */}
      <SlideOverSheet
        open={Boolean(transferTarget)}
        title="Điều chuyển đơn vị công tác"
        description={transferTarget ? `Chọn công ty thành viên mới cho ${transferTarget.fullName}` : ''}
        onClose={() => setTransferTarget(null)}
        width="md"
      >
        {transferTarget && (
          <div className="space-y-2.5">
            {legalEntities
              .filter((le) => le.id !== transferTarget.legalEntityId)
              .map((le) => {
                const targetDept = departments.find((d: any) => d.legalEntityId === le.id);
                return (
                  <button
                    key={le.id}
                    type="button"
                    disabled={!targetDept}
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
                    className="apple-card-interactive pressable flex w-full items-center justify-between p-4 text-left disabled:opacity-50"
                  >
                    <div>
                      <p className="text-sm font-semibold">{le.name}</p>
                      <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                        {targetDept ? `Phòng tiếp nhận: ${targetDept.name}` : 'Chưa có phòng ban để tiếp nhận'}
                      </p>
                    </div>
                    <ArrowRightLeft className="h-4 w-4" style={{ color: 'var(--accent-primary)' }} />
                  </button>
                );
              })}
          </div>
        )}
      </SlideOverSheet>

      {/* Slide-Over Sheet: Employee 360° Profile */}
      <SlideOverSheet
        open={Boolean(drawerEmpId)}
        title="Hồ sơ nhân viên"
        onClose={() => setDrawerEmpId(null)}
        width="xl"
      >
        {drawerEmpId && <Employee360Panel employeeId={drawerEmpId} compact />}
      </SlideOverSheet>

      <ProtectedDocumentModal doc={previewDoc} apiCtx={apiCtx} onClose={() => setPreviewDoc(null)} />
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
