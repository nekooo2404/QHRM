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
  const { apiCtx, bootstrap, handleApiError } = useWorkspace();
  const isEmployeeOnly = bootstrap?.actor.role === 'EMPLOYEE';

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
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <Link
          href={isEmployeeOnly ? '/ess' : '/payroll'}
          className="inline-flex items-center gap-1 text-sm font-medium hover:underline"
          style={{ color: 'var(--accent-primary)' }}
        >
          <ChevronLeft className="h-4 w-4" /> {isEmployeeOnly ? 'Quay lại Không gian của tôi' : 'Quay lại Bảng lương'}
        </Link>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="btn-secondary min-h-[38px] px-3 py-1.5 text-xs"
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
            className="btn-primary min-h-[38px] px-3.5 py-1.5 text-xs"
          >
            <Download className="h-3.5 w-3.5" /> Tải PDF
          </button>
        </div>
      </div>

      <div className="apple-card space-y-5 p-6">
        <div className="border-b pb-4" style={{ borderColor: 'var(--border-hairline)' }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-2xl font-semibold tracking-[-0.02em]">{slip.employeeName}</h1>
            <span
              className="rounded-full px-3 py-1 text-xs font-medium"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent-primary)' }}
            >
              Tháng {slip.periodMonth}/{slip.periodYear} · {PAYROLL_STATUS_LABELS[slip.runStatus] ?? slip.runStatus}
            </span>
          </div>
          <p className="mt-1 text-sm" style={{ color: 'var(--ink-secondary)' }}>
            {slip.employeeCode} · {slip.jobTitle} · {slip.departmentName} · {slip.legalEntityName}
          </p>
        </div>

        <div className="rounded-2xl p-5" style={{ background: 'var(--accent-soft)' }}>
          <p className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>Số tiền thực nhận</p>
          <p className="tabular-nums mt-1 text-3xl font-semibold" style={{ color: 'var(--accent-primary)' }}>
            {formatVnd(slip.netPayVnd)}
          </p>
          <p className="mt-1.5 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
            Ngày công: {slip.workedDays} ngày · Phép hưởng lương: {slip.paidLeaveDays} ngày · Người phụ thuộc: {slip.dependentsCount}
          </p>
        </div>

        <div className="space-y-2 text-sm">
          <Row label="Lương theo hợp đồng" value={formatVnd(slip.baseSalaryVnd)} />
          <Row label="Lương theo ngày công thực tế" value={formatVnd(slip.proratedSalaryVnd)} />
          <Row label="Lương tăng ca" value={formatVnd(slip.overtimePayVnd)} />
          <Row label="Phụ cấp chịu thuế" value={formatVnd(slip.taxableAllowanceVnd)} />
          <Row label="Phụ cấp miễn thuế" value={formatVnd(slip.nonTaxableAllowanceVnd)} />
          {Number(slip.taxableAdjustmentVnd ?? 0) > 0 && (
            <Row label="Thưởng / Khoản cộng chịu thuế" value={`+${formatVnd(slip.taxableAdjustmentVnd)}`} />
          )}
          {Number(slip.nonTaxableAdjustmentVnd ?? 0) > 0 && (
            <Row label="Khoản cộng miễn thuế" value={`+${formatVnd(slip.nonTaxableAdjustmentVnd)}`} />
          )}
          <Row label="Tổng thu nhập" value={formatVnd(slip.grossIncomeVnd)} bold />
          <Row label="Bảo hiểm xã hội (8%)" value={`-${formatVnd(slip.employeeBhxhVnd)}`} danger />
          <Row label="Bảo hiểm y tế (1,5%)" value={`-${formatVnd(slip.employeeBhytVnd)}`} danger />
          <Row label="Bảo hiểm thất nghiệp (1%)" value={`-${formatVnd(slip.employeeBhtnVnd)}`} danger />
          <Row label="Thu nhập tính thuế" value={formatVnd(slip.taxableIncomeVnd)} />
          <Row label="Thuế thu nhập cá nhân" value={`-${formatVnd(slip.pitVnd)}`} danger />
          {Number(slip.deductionAdjustmentVnd ?? 0) > 0 && (
            <Row label="Khấu trừ tạm ứng / khác" value={`-${formatVnd(slip.deductionAdjustmentVnd)}`} danger />
          )}
          <Row label="Phần bảo hiểm & công đoàn công ty đóng thêm" value={formatVnd(slip.employerInsuranceVnd)} bold />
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
