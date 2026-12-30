'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Building2,
  Download,
  Eye,
  FileLock2,
  Plus,
  Search,
  ShieldCheck,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type { HrDocumentCategory } from '@qhrm/shared';
import { CONTRACT_LABELS, ROLE_LABELS, formatVnd } from '@/lib/format';
import { API_BASE, type ApiContextHeaders } from '@/lib/api';

const DOC_CATEGORY_LABELS: Record<HrDocumentCategory, string> = {
  CONTRACT: 'Hợp đồng lao động',
  CONTRACT_ADDENDUM: 'Phụ lục hợp đồng (PLHĐ)',
  CONTRACT_RENEWAL: 'Gia hạn hợp đồng',
  SALARY_DECISION: 'Quyết định tăng lương',
  APPOINTMENT_DECISION: 'Quyết định bổ nhiệm',
  OFFBOARDING_DOSSIER: 'Hồ sơ nghỉ việc',
  ID_CARD: 'CCCD / Giấy tờ tùy thân',
};

interface EmployeeRow {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string;
  jobTitle: string;
  role: string;
  status: string;
  hireDate: string;
  legalEntityId: string;
  legalEntityCode: string;
  legalEntityName: string;
  departmentId: string;
  departmentName: string;
  dependentsCount: number;
  sourceVersion: number;
  nationalId?: string;
  phone?: string;
  contract: {
    contractNumber: string;
    contractType: string;
    endDate: string | null;
    baseSalaryVnd: number;
  } | null;
}

interface DocumentVaultData {
  canDownloadRaw: boolean;
  documents: Array<{
    id: string;
    employeeId: string;
    employeeCode: string;
    employeeName: string;
    category: HrDocumentCategory;
    fileName: string;
    mimeType: string;
    uploadedBy: string;
    uploadedAt: string;
    algorithm: string;
    storageBucket?: string;
    objectKey?: string;
    kmsKeyRef?: string;
    byteLength: number;
    sha256Short: string;
  }>;
  complianceAlerts: Array<{
    employeeId: string;
    employeeCode: string;
    employeeName: string;
    missingCategories: HrDocumentCategory[];
    severity: 'OK' | 'WARNING' | 'CRITICAL';
  }>;
}

interface Props {
  employees: EmployeeRow[];
  departments: Array<{ id: string; legalEntityId: string; parentId: string | null; code: string; name: string }>;
  legalEntities: Array<{ id: string; code: string; name: string }>;
  documentVault: DocumentVaultData;
  apiCtx: ApiContextHeaders;
  onCreateEmployee: (payload: {
    legalEntityId: string;
    departmentId: string;
    employeeCode: string;
    email: string;
    firstName: string;
    lastName: string;
    jobTitle: string;
    baseSalaryVnd: number;
    contractType: string;
    nationalId: string;
    phone: string;
  }) => Promise<void>;
  onTransferEmployee: (employeeId: string, toLegalEntityId: string, toDepartmentId: string, reason: string) => Promise<void>;
  onUploadDocument: (payload: {
    employeeId: string;
    category: HrDocumentCategory;
    fileName: string;
    mimeType: string;
    contentBase64: string;
  }) => Promise<void>;
  onPreviewDocument: (docId: string) => Promise<{
    fileName: string;
    category: string;
    algorithm: string;
    canDownloadRaw: boolean;
    copyProtected: boolean;
    watermarkText: string;
    previewSummary: string;
  } | null>;
}

export function CoreHrView({
  employees,
  departments,
  legalEntities,
  documentVault,
  apiCtx,
  onCreateEmployee,
  onTransferEmployee,
  onUploadDocument,
  onPreviewDocument,
}: Props) {
  const [tab, setTab] = useState<'directory' | 'org' | 'vault'>('directory');
  const [query, setQuery] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [transferTarget, setTransferTarget] = useState<EmployeeRow | null>(null);
  const [previewModal, setPreviewModal] = useState<{
    fileName: string;
    category: string;
    algorithm: string;
    canDownloadRaw: boolean;
    copyProtected: boolean;
    watermarkText: string;
    previewSummary: string;
  } | null>(null);

  const [uploadEmpId, setUploadEmpId] = useState(employees[0]?.id ?? '');
  const [uploadCategory, setUploadCategory] = useState<HrDocumentCategory>('CONTRACT');
  const [uploadBusy, setUploadBusy] = useState(false);

  const [form, setForm] = useState({
    legalEntityId: legalEntities[0]?.id ?? '',
    departmentId: departments[0]?.id ?? '',
    employeeCode: 'QTS-099',
    email: 'new.hire@qtstech.vn',
    lastName: 'Nguyễn',
    firstName: 'Gia Bảo',
    jobTitle: 'Full-Stack Engineer',
    baseSalaryVnd: 26_000_000,
    contractType: 'PROBATION',
    nationalId: '079299012345',
    phone: '0909888777',
  });

  const filtered = employees.filter((e) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      e.fullName.toLowerCase().includes(q) ||
      e.employeeCode.toLowerCase().includes(q) ||
      e.email.toLowerCase().includes(q) ||
      e.departmentName.toLowerCase().includes(q) ||
      e.legalEntityCode.toLowerCase().includes(q)
    );
  });

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    await onCreateEmployee({
      ...form,
      legalEntityId: form.legalEntityId || legalEntities[0]?.id || '',
      departmentId: form.departmentId || departments[0]?.id || '',
    });
    setShowAdd(false);
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadBusy(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result ?? '');
          resolve(result.includes(',') ? result.split(',')[1] : result);
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      await onUploadDocument({
        employeeId: uploadEmpId || employees[0]?.id || '',
        category: uploadCategory,
        fileName: file.name,
        mimeType: file.type || (file.name.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
        contentBase64: base64,
      });
      e.target.value = '';
    } finally {
      setUploadBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-xl p-1" style={{ background: 'var(--surface-subtle)' }}>
          <button
            type="button"
            onClick={() => setTab('directory')}
            className="pressable inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium"
            style={{
              background: tab === 'directory' ? 'var(--surface-elevated)' : 'transparent',
              color: tab === 'directory' ? 'var(--ink-primary)' : 'var(--ink-secondary)',
            }}
          >
            <Users className="h-4 w-4" />
            Nhân sự ({employees.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('org')}
            className="pressable inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium"
            style={{
              background: tab === 'org' ? 'var(--surface-elevated)' : 'transparent',
              color: tab === 'org' ? 'var(--ink-primary)' : 'var(--ink-secondary)',
            }}
          >
            <Building2 className="h-4 w-4" />
            Sơ đồ Tổ chức ({departments.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('vault')}
            className="pressable inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium"
            style={{
              background: tab === 'vault' ? 'var(--surface-elevated)' : 'transparent',
              color: tab === 'vault' ? 'var(--ink-primary)' : 'var(--ink-secondary)',
            }}
          >
            <FileLock2 className="h-4 w-4" />
            Kho Hồ sơ Mã hóa ({documentVault.documents.length})
            {documentVault.complianceAlerts.length > 0 && (
              <span
                className="rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                style={{ background: 'var(--status-danger-bg)', color: 'var(--status-danger)' }}
              >
                {documentVault.complianceAlerts.length} thiếu
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2.5">
          <div
            className="flex items-center gap-2 rounded-xl px-3 py-1.5"
            style={{ background: 'var(--surface-elevated)', border: '1px solid var(--border-hairline)' }}
          >
            <Search className="h-4 w-4" style={{ color: 'var(--ink-tertiary)' }} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm mã NV, họ tên, phòng ban..."
              className="w-48 bg-transparent text-sm outline-none"
            />
          </div>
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

      {showAdd && (
        <form onSubmit={handleAdd} className="apple-card grid gap-3 p-5 sm:grid-cols-3">
          <div className="sm:col-span-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold">Tiếp nhận nhân sự mới (Tự động đồng bộ SSO Outbox)</h3>
            <button type="button" onClick={() => setShowAdd(false)} className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
              Đóng
            </button>
          </div>
          <input required placeholder="Mã NV (vd: QTS-099)" value={form.employeeCode} onChange={(e) => setForm({ ...form, employeeCode: e.target.value })} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input required placeholder="Họ và tên đệm" value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input required placeholder="Tên" value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input required type="email" placeholder="Email công ty" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="validated-input rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input required placeholder="Chức danh" value={form.jobTitle} onChange={(e) => setForm({ ...form, jobTitle: e.target.value })} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <input required type="number" placeholder="Lương cơ bản (VND)" value={form.baseSalaryVnd} onChange={(e) => setForm({ ...form, baseSalaryVnd: Number(e.target.value) })} className="tabular-nums rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }} />
          <div>
            <label htmlFor="emp-cccd" className="mb-1 block text-[11px] font-medium" style={{ color: 'var(--ink-secondary)' }}>
              Số CCCD (12 chữ số — mật khẩu mặc định PDF lương)
            </label>
            <input
              id="emp-cccd"
              required
              inputMode="numeric"
              pattern="\d{12}"
              maxLength={12}
              placeholder="079299012345"
              value={form.nationalId}
              onChange={(e) => setForm({ ...form, nationalId: e.target.value })}
              className="validated-input tabular-nums w-full rounded-xl px-3 py-2 text-sm outline-none"
              style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
            />
            <div className="field-error">Lỗi: Vui lòng nhập đúng 12 chữ số CCCD.</div>
          </div>
          <div>
            <label htmlFor="emp-phone" className="mb-1 block text-[11px] font-medium" style={{ color: 'var(--ink-secondary)' }}>
              Số điện thoại (10–11 chữ số bắt đầu bằng 0)
            </label>
            <input
              id="emp-phone"
              required
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              pattern="0\d{9,10}"
              placeholder="0909888777"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="validated-input tabular-nums w-full rounded-xl px-3 py-2 text-sm outline-none"
              style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}
            />
            <div className="field-error">Lỗi: Nhập số điện thoại Việt Nam gồm 10–11 chữ số bắt đầu bằng 0.</div>
          </div>
          <select value={form.legalEntityId} onChange={(e) => setForm({ ...form, legalEntityId: e.target.value })} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}>
            {legalEntities.map((le) => <option key={le.id} value={le.id}>{le.name}</option>)}
          </select>
          <select value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <button type="submit" className="pressable rounded-xl px-4 py-2 text-sm font-medium text-white" style={{ background: 'var(--accent-primary)' }}>
            Lưu hồ sơ & Đẩy SSO
          </button>
        </form>
      )}

      {tab === 'directory' && (
        <div className="apple-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b text-xs uppercase tracking-[0.04em]" style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-tertiary)' }}>
                  <th className="px-4 py-3 font-semibold">Nhân sự</th>
                  <th className="px-4 py-3 font-semibold">Pháp nhân / Phòng ban</th>
                  <th className="px-4 py-3 font-semibold">Vai trò</th>
                  <th className="px-4 py-3 font-semibold">Hợp đồng & Lương</th>
                  <th className="px-4 py-3 font-semibold text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((emp) => (
                  <tr key={emp.id} className="border-b transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02]" style={{ borderColor: 'var(--border-hairline)' }}>
                    <td className="px-4 py-3">
                      <div className="font-medium">{emp.fullName}</div>
                      <div className="text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                        {emp.employeeCode} · {emp.email}
                      </div>
                      {(emp.nationalId || emp.phone) && (
                        <div className="mt-0.5 text-[11px] tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                          CCCD: {emp.nationalId ?? '—'} · SĐT: {emp.phone ?? '—'}
                        </div>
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
                      <div className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>{emp.jobTitle}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="tabular-nums font-medium">{emp.contract ? formatVnd(emp.contract.baseSalaryVnd) : '—'}</div>
                      <div className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                        {emp.contract ? CONTRACT_LABELS[emp.contract.contractType] ?? emp.contract.contractType : 'Chưa có HĐ'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {legalEntities.length > 1 && (
                        <button type="button" onClick={() => setTransferTarget(emp)} className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium" style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}>
                          <ArrowRightLeft className="h-3.5 w-3.5" />
                          Điều chuyển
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

      {tab === 'org' && (
        <div className="grid gap-4 md:grid-cols-2">
          {legalEntities.map((le) => {
            const leDepts = departments.filter((d) => d.legalEntityId === le.id);
            return (
              <div key={le.id} className="apple-card p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--accent-primary)' }}>{le.code}</span>
                    <h3 className="text-base font-semibold">{le.name}</h3>
                  </div>
                  <span className="tabular-nums rounded-full px-2.5 py-0.5 text-xs font-medium" style={{ background: 'var(--surface-subtle)' }}>
                    {employees.filter((e) => e.legalEntityId === le.id).length} nhân sự
                  </span>
                </div>
                <div className="mt-4 space-y-2">
                  {leDepts.map((dept) => {
                    const count = employees.filter((e) => e.departmentId === dept.id).length;
                    return (
                      <div key={dept.id} className="flex items-center justify-between rounded-xl px-3.5 py-2.5" style={{ background: 'var(--surface-canvas)', marginLeft: dept.parentId ? '1.25rem' : 0 }}>
                        <div>
                          <span className="text-xs font-semibold" style={{ color: 'var(--ink-tertiary)' }}>{dept.code}</span>
                          <p className="text-sm font-medium">{dept.name}</p>
                        </div>
                        <span className="tabular-nums text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>{count} người</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'vault' && (
        <div className="space-y-5">
          {/* Missing Document Compliance Checker */}
          {documentVault.complianceAlerts.length > 0 ? (
            <div className="apple-card p-5" style={{ borderLeft: '4px solid var(--status-warning)' }}>
              <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--status-warning)' }}>
                <AlertTriangle className="h-4 w-4" />
                Cảnh báo Kiểm tra Hồ sơ Tự động: {documentVault.complianceAlerts.length} nhân sự thiếu tệp bắt buộc
              </div>
              <div className="mt-3 space-y-2">
                {documentVault.complianceAlerts.map((alert) => (
                  <div key={alert.employeeId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs" style={{ background: 'var(--surface-canvas)' }}>
                    <div>
                      <span className="font-semibold">{alert.employeeName}</span> ({alert.employeeCode})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {alert.missingCategories.map((cat) => (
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
              <ShieldCheck className="h-4 w-4" />
              Toàn bộ nhân sự đã đủ tệp hồ sơ bắt buộc.
            </div>
          )}

          {/* Encrypted Upload Panel (PDF / Word) */}
          <div className="apple-card p-5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold">Upload Hồ sơ mềm (PDF / Word .doc, .docx) — Mã hóa AES-256-GCM</h3>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--ink-secondary)' }}>
                  Tệp được mã hóa theo khóa riêng từng Enterprise. Nhân sự thông thường không thể copy hoặc tải file gốc ra ngoài.
                </p>
              </div>
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <select value={uploadEmpId || employees[0]?.id || ''} onChange={(e) => setUploadEmpId(e.target.value)} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.employeeCode} — {e.fullName}</option>)}
              </select>
              <select value={uploadCategory} onChange={(e) => setUploadCategory(e.target.value as HrDocumentCategory)} className="rounded-xl px-3 py-2 text-sm outline-none" style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-strong)' }}>
                {(Object.keys(DOC_CATEGORY_LABELS) as HrDocumentCategory[]).map((cat) => (
                  <option key={cat} value={cat}>{DOC_CATEGORY_LABELS[cat]}</option>
                ))}
              </select>
              <label className="pressable inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-white" style={{ background: 'var(--accent-primary)' }}>
                <Upload className="h-4 w-4" />
                {uploadBusy ? 'Đang mã hóa...' : 'Chọn file PDF / Word'}
                <input type="file" accept=".pdf,.doc,.docx" className="hidden" onChange={handleFileSelect} disabled={uploadBusy} />
              </label>
            </div>
          </div>

          {/* Encrypted Vault Table */}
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
                  {documentVault.documents.map((doc) => (
                    <tr key={doc.id} className="border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                      <td className="px-4 py-3">
                        <div className="font-medium">{doc.employeeName}</div>
                        <div className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>{doc.employeeCode}</div>
                      </td>
                      <td className="px-4 py-3 text-xs font-medium">{DOC_CATEGORY_LABELS[doc.category]}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium">{doc.fileName}</div>
                        <div className="text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                          {doc.algorithm} · s3://{doc.storageBucket ?? 'qhrm-vault'} · Vault KMS · {doc.byteLength} bytes
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              const data = await onPreviewDocument(doc.id);
                              if (data) setPreviewModal(data);
                            }}
                            className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium"
                            style={{ background: 'var(--surface-subtle)' }}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Xem bảo vệ
                          </button>
                          {documentVault.canDownloadRaw && (
                            <a
                              href={`${API_BASE}/api/v1/core-hr/documents/${doc.id}/download`}
                              onClick={(e) => {
                                e.preventDefault();
                                fetch(`${API_BASE}/api/v1/core-hr/documents/${doc.id}/download`, {
                                  headers: { 'x-actor-email': apiCtx.actorEmail },
                                })
                                  .then((r) => r.blob())
                                  .then((blob) => {
                                    const url = URL.createObjectURL(blob);
                                    const a = document.createElement('a');
                                    a.href = url;
                                    a.download = doc.fileName;
                                    a.click();
                                    URL.revokeObjectURL(url);
                                  });
                              }}
                              className="pressable inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-white"
                              style={{ background: 'var(--accent-primary)' }}
                            >
                              <Download className="h-3.5 w-3.5" />
                              Tải gốc (HR)
                            </a>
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

      {/* Copy-Protected Watermarked Document Preview Modal */}
      {previewModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'var(--surface-scrim)', backdropFilter: 'blur(6px)' }}
          onClick={() => setPreviewModal(null)}
        >
          <div
            className="apple-sheet relative w-full max-w-lg select-none overflow-hidden rounded-2xl p-6"
            onContextMenu={(e) => e.preventDefault()}
            onCopy={(e) => e.preventDefault()}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--accent-primary)' }}>
                  Chế độ Xem Bảo vệ ({previewModal.algorithm})
                </p>
                <h3 className="mt-1 text-base font-semibold">{previewModal.fileName}</h3>
              </div>
              <button type="button" onClick={() => setPreviewModal(null)} className="rounded-lg p-1" style={{ color: 'var(--ink-tertiary)' }}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div
              className="relative mt-4 rounded-xl p-5 text-sm whitespace-pre-wrap"
              style={{ background: 'var(--surface-canvas)', border: '1px solid var(--border-hairline)' }}
            >
              <div
                className="pointer-events-none absolute inset-0 flex items-center justify-center -rotate-12 text-xs font-bold tracking-widest opacity-15"
                style={{ color: 'var(--status-danger)' }}
              >
                {previewModal.watermarkText}
              </div>
              {previewModal.previewSummary}
            </div>
            <p className="mt-3 text-xs" style={{ color: 'var(--ink-tertiary)' }}>
              {previewModal.copyProtected
                ? 'Đã khóa sao chép văn bản, chuột phải và tải file gốc đối với tài khoản không thuộc quyền HR Admin.'
                : 'Tài khoản HR Admin/Company Owner được phép giải mã và tải bản gốc kèm nhật ký kiểm toán.'}
            </p>
          </div>
        </div>
      )}

      {transferTarget && (
        <div className="apple-card p-5">
          <h3 className="text-sm font-semibold">Điều chuyển liên Pháp nhân: {transferTarget.fullName}</h3>
          <p className="mt-1 text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Hiện tại: {transferTarget.legalEntityName}. Chọn Pháp nhân đích trong cùng Enterprise:
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {legalEntities
              .filter((le) => le.id !== transferTarget.legalEntityId)
              .map((le) => {
                const targetDept = departments.find((d) => d.legalEntityId === le.id);
                return (
                  <button
                    key={le.id}
                    type="button"
                    onClick={async () => {
                      if (!targetDept) return;
                      await onTransferEmployee(transferTarget.id, le.id, targetDept.id, 'Điều chuyển nội bộ Tập đoàn');
                      setTransferTarget(null);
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
    </div>
  );
}
