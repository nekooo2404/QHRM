'use client';

import { motion, AnimatePresence } from 'framer-motion';
import { Printer, X } from 'lucide-react';
import { formatVnd } from '@/lib/format';

export interface PayslipViewItem {
  id: string;
  employeeCode: string;
  employeeName: string;
  jobTitle?: string;
  departmentName?: string;
  dependentsCount?: number;
  workedDays: number;
  paidLeaveDays: number;
  baseSalaryVnd: number;
  proratedSalaryVnd: number;
  overtimePayVnd: number;
  taxableAllowanceVnd: number;
  nonTaxableAllowanceVnd: number;
  taxableAdjustmentVnd?: number;
  nonTaxableAdjustmentVnd?: number;
  deductionAdjustmentVnd?: number;
  grossIncomeVnd: number;
  employeeBhxhVnd: number;
  employeeBhytVnd: number;
  employeeBhtnVnd: number;
  employerInsuranceVnd: number;
  taxableIncomeVnd: number;
  pitVnd: number;
  netPayVnd: number;
}

interface Props {
  payslip: PayslipViewItem | null;
  periodLabel: string;
  legalEntityName: string;
  onClose: () => void;
}

export function PayslipSheet({ payslip, periodLabel, legalEntityName, onClose }: Props) {
  return (
    <AnimatePresence>
      {payslip && (
        <motion.div
          className="fixed inset-0 z-50 flex justify-end"
          style={{ background: 'var(--surface-scrim)', backdropFilter: 'blur(4px)' }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.aside
            className="apple-sheet flex h-full w-full max-w-lg flex-col overflow-y-auto p-6"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', bounce: 0, duration: 0.34 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b pb-4" style={{ borderColor: 'var(--border-hairline)' }}>
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--accent-primary)' }}>
                  Phiếu lương chi tiết · {periodLabel}
                </p>
                <h2 className="mt-1 text-xl font-semibold tracking-[-0.02em]">{payslip.employeeName}</h2>
                <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                  {payslip.employeeCode} · {payslip.jobTitle ?? ''} · {legalEntityName}
                </p>
              </div>
              <div className="no-print flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="pressable inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
                  style={{ background: 'var(--surface-subtle)', color: 'var(--ink-primary)' }}
                >
                  <Printer className="h-3.5 w-3.5" />
                  In / PDF
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="pressable rounded-lg p-1.5"
                  style={{ color: 'var(--ink-tertiary)' }}
                  aria-label="Đóng"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Net Pay Highlight */}
            <div
              className="mt-5 rounded-2xl p-5"
              style={{ background: 'var(--accent-soft)' }}
            >
              <p className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
                Thực lĩnh (Net Pay)
              </p>
              <p className="tabular-nums mt-1 text-3xl font-semibold tracking-[-0.025em]" style={{ color: 'var(--accent-primary)' }}>
                {formatVnd(payslip.netPayVnd)}
              </p>
              <p className="mt-1 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                Công thực tế: {payslip.workedDays} ngày · Phép hưởng lương: {payslip.paidLeaveDays} ngày
                {typeof payslip.dependentsCount === 'number' ? ` · Người phụ thuộc: ${payslip.dependentsCount}` : ''}
              </p>
            </div>

            {/* Breakdown Sections */}
            <div className="mt-5 space-y-5 text-sm">
              <section>
                <h3 className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--ink-tertiary)' }}>
                  1. Thu nhập (Gross Earnings)
                </h3>
                <div className="mt-2 space-y-2">
                  <Row label="Lương cơ bản hợp đồng" value={formatVnd(payslip.baseSalaryVnd)} />
                  <Row label="Lương theo ngày công thực tế" value={formatVnd(payslip.proratedSalaryVnd)} />
                  <Row label="Lương tăng ca (OT)" value={formatVnd(payslip.overtimePayVnd)} />
                  <Row label="Phụ cấp chịu thuế" value={formatVnd(payslip.taxableAllowanceVnd)} />
                  <Row label="Phụ cấp miễn thuế (Ăn trưa/Đi lại)" value={formatVnd(payslip.nonTaxableAllowanceVnd)} />
                  {(payslip.taxableAdjustmentVnd ?? 0) > 0 && (
                    <Row label="Thưởng / Truy lĩnh chịu thuế" value={`+ ${formatVnd(payslip.taxableAdjustmentVnd ?? 0)}`} />
                  )}
                  {(payslip.nonTaxableAdjustmentVnd ?? 0) > 0 && (
                    <Row label="Điều chỉnh miễn thuế" value={`+ ${formatVnd(payslip.nonTaxableAdjustmentVnd ?? 0)}`} />
                  )}
                  <Row label="Tổng thu nhập Gross" value={formatVnd(payslip.grossIncomeVnd)} bold />
                </div>
              </section>

              <section>
                <h3 className="text-xs font-semibold uppercase tracking-[0.04em]" style={{ color: 'var(--ink-tertiary)' }}>
                  2. Khấu trừ Bảo hiểm, Thuế TNCN & Tạm ứng (Chuẩn VN)
                </h3>
                <div className="mt-2 space-y-2">
                  <Row label="BHXH người lao động (8%)" value={`- ${formatVnd(payslip.employeeBhxhVnd)}`} tone="danger" />
                  <Row label="BHYT người lao động (1.5%)" value={`- ${formatVnd(payslip.employeeBhytVnd)}`} tone="danger" />
                  <Row label="BHTN người lao động (1%)" value={`- ${formatVnd(payslip.employeeBhtnVnd)}`} tone="danger" />
                  <Row label="Thu nhập tính thuế TNCN" value={formatVnd(payslip.taxableIncomeVnd)} />
                  <Row label="Thuế TNCN lũy tiến 7 bậc" value={`- ${formatVnd(payslip.pitVnd)}`} tone="danger" />
                  {(payslip.deductionAdjustmentVnd ?? 0) > 0 && (
                    <Row
                      label="Khấu trừ sau thuế / Thu hồi tạm ứng"
                      value={`- ${formatVnd(payslip.deductionAdjustmentVnd ?? 0)}`}
                      tone="danger"
                    />
                  )}
                </div>
              </section>

              <section className="rounded-xl p-3.5" style={{ background: 'var(--surface-subtle)' }}>
                <Row
                  label="Chi phí BHXH/BHYT/BHTN/KPCĐ doanh nghiệp đóng"
                  value={formatVnd(payslip.employerInsuranceVnd)}
                  bold
                />
              </section>
            </div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Row({ label, value, bold, tone }: { label: string; value: string; bold?: boolean; tone?: 'danger' }) {
  return (
    <div
      className="flex items-center justify-between border-b py-1.5"
      style={{ borderColor: 'var(--border-hairline)' }}
    >
      <span style={{ color: bold ? 'var(--ink-primary)' : 'var(--ink-secondary)' }} className={bold ? 'font-semibold' : ''}>
        {label}
      </span>
      <span
        className={`tabular-nums ${bold ? 'font-semibold' : 'font-medium'}`}
        style={{ color: tone === 'danger' ? 'var(--status-danger)' : 'var(--ink-primary)' }}
      >
        {value}
      </span>
    </div>
  );
}
