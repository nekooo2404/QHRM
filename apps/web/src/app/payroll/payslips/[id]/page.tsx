'use client';

import { use } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, Download, Printer } from 'lucide-react';
import { apiDownloadBlob, apiRequest } from '@/lib/api';
import { formatVnd, PAYROLL_STATUS_LABELS } from '@/lib/format';
import { useWorkspace } from '@/components/WorkspaceProvider';
import { TableSkeleton } from '@/components/Skeletons';

export default function ShareablePayslipDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const { apiCtx, handleApiError } = useWorkspace();

  const { data: slip, isLoading, error } = useQuery({
    queryKey: ['payslip-detail', id, apiCtx.actorEmail],
    queryFn: () => apiRequest<any>(`/api/v1/payroll/payslips/${id}`, apiCtx),
  });

  if (isLoading) return <TableSkeleton rows={5} />;
  if (error || !slip) {
    return (
      <div className="apple-card p-6 text-sm" style={{ color: 'var(--status-danger)' }}>
        {error instanceof Error ? error.message : 'Không tìm thấy phiếu lương.'}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="no-print flex items-center justify-between">
        <Link
          href="/payroll"
          className="inline-flex items-center gap-1 text-xs font-medium hover:underline"
          style={{ color: 'var(--accent-primary)' }}
        >
          <ChevronLeft className="h-3.5 w-3.5" /> Quay lại Bảng lương
        </Link>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="pressable inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
            style={{ background: 'var(--surface-subtle)' }}
          >
            <Printer className="h-3.5 w-3.5" /> In phiếu
          </button>
          <button
            type="button"
            onClick={() =>
              apiDownloadBlob(
                `/api/v1/payroll/payslips/${slip.id}/pdf`,
                apiCtx,
                `PhieuLuong_${slip.employeeCode}.pdf`,
              ).catch(handleApiError)
            }
            className="pressable inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-white"
            style={{ background: 'var(--accent-primary)' }}
          >
            <Download className="h-3.5 w-3.5" /> Tải PDF Mật khẩu
          </button>
        </div>
      </div>

      <div className="apple-card space-y-5 p-6">
        <div className="border-b pb-4" style={{ borderColor: 'var(--border-hairline)' }}>
          <p className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--accent-primary)' }}>
            Phiếu lương chi tiết · Tháng {slip.periodMonth}/{slip.periodYear} · {PAYROLL_STATUS_LABELS[slip.runStatus] ?? slip.runStatus}
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-[-0.02em]">{slip.employeeName}</h1>
          <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
            {slip.employeeCode} · {slip.jobTitle} · {slip.departmentName} · {slip.legalEntityName}
          </p>
        </div>

        <div className="rounded-2xl p-5" style={{ background: 'var(--accent-soft)' }}>
          <p className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>Thực lĩnh (Net Pay)</p>
          <p className="tabular-nums mt-1 text-3xl font-semibold" style={{ color: 'var(--accent-primary)' }}>
            {formatVnd(slip.netPayVnd)}
          </p>
          <p className="mt-1 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
            Công thực tế: {slip.workedDays} ngày · Phép hưởng lương: {slip.paidLeaveDays} ngày · Người phụ thuộc: {slip.dependentsCount}
          </p>
        </div>

        <div className="space-y-2 text-sm">
          <Row label="Lương cơ bản hợp đồng" value={formatVnd(slip.baseSalaryVnd)} />
          <Row label="Lương theo ngày công thực tế" value={formatVnd(slip.proratedSalaryVnd)} />
          <Row label="Lương tăng ca (OT)" value={formatVnd(slip.overtimePayVnd)} />
          <Row label="Phụ cấp chịu thuế" value={formatVnd(slip.taxableAllowanceVnd)} />
          <Row label="Phụ cấp miễn thuế" value={formatVnd(slip.nonTaxableAllowanceVnd)} />
          <Row label="Tổng thu nhập Gross" value={formatVnd(slip.grossIncomeVnd)} bold />
          <Row label="BHXH NLĐ (8%)" value={`-${formatVnd(slip.employeeBhxhVnd)}`} danger />
          <Row label="BHYT NLĐ (1.5%)" value={`-${formatVnd(slip.employeeBhytVnd)}`} danger />
          <Row label="BHTN NLĐ (1%)" value={`-${formatVnd(slip.employeeBhtnVnd)}`} danger />
          <Row label="Thu nhập tính thuế TNCN" value={formatVnd(slip.taxableIncomeVnd)} />
          <Row label="Thuế TNCN lũy tiến 7 bậc" value={`-${formatVnd(slip.pitVnd)}`} danger />
          <Row label="BHXH/BHYT/BHTN/KPCĐ Doanh nghiệp đóng" value={formatVnd(slip.employerInsuranceVnd)} bold />
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, bold, danger }: { label: string; value: string; bold?: boolean; danger?: boolean }) {
  return (
    <div className="flex items-center justify-between border-b py-2" style={{ borderColor: 'var(--border-hairline)' }}>
      <span className={bold ? 'font-semibold' : ''} style={{ color: bold ? 'var(--ink-primary)' : 'var(--ink-secondary)' }}>
        {label}
      </span>
      <span className={`tabular-nums ${bold ? 'font-semibold' : ''}`} style={{ color: danger ? 'var(--status-danger)' : 'var(--ink-primary)' }}>
        {value}
      </span>
    </div>
  );
}
