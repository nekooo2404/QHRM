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
                <h2 className="text-xl font-semibold tracking-[-0.02em]">{payslip.employeeName}</h2>
                <p className="mt-0.5 text-sm" style={{ color: 'var(--ink-secondary)' }}>
                  Phiếu lương {periodLabel} {legalEntityName ? `— ${legalEntityName}` : ''}
                </p>
                <p className="mt-0.5 text-xs tabular-nums" style={{ color: 'var(--ink-tertiary)' }}>
                  Mã NV: {payslip.employeeCode}
                  {payslip.jobTitle ? ` · ${payslip.jobTitle}` : ''}
                </p>
              </div>
              <div className="no-print flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="btn-secondary min-h-[38px] px-3 py-1.5 text-xs"
                >
                  <Printer className="h-3.5 w-3.5" />
                  In phiếu
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="pressable flex h-9 w-9 items-center justify-center rounded-xl"
                  style={{ background: 'var(--surface-subtle)', color: 'var(--ink-secondary)' }}
                  aria-label="Đóng"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Net Pay Highlight */}
            <div className="mt-5 rounded-2xl p-5" style={{ background: 'var(--accent-soft)' }}>
              <p className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
                Số tiền thực nhận
              </p>
              <p className="tabular-nums mt-1 text-3xl font-semibold tracking-[-0.025em]" style={{ color: 'var(--accent-primary)' }}>
                {formatVnd(payslip.netPayVnd)}
              </p>
              <p className="mt-2 text-xs tabular-nums" style={{ color: 'var(--ink-secondary)' }}>
                Ngày công: {payslip.workedDays} ngày · Phép hưởng lương: {payslip.paidLeaveDays} ngày
                {typeof payslip.dependentsCount === 'number' ? ` · Người phụ thuộc: ${payslip.dependentsCount}` : ''}
              </p>
            </div>

            {/* Breakdown Sections */}
            <div className="mt-6 space-y-6 text-sm">
              <section>
                <h3 className="text-sm font-semibold">1. Các khoản thu nhập</h3>
                <div className="mt-2 space-y-2">
                  <Row label="Lương theo hợp đồng" value={formatVnd(payslip.baseSalaryVnd)} />
                  <Row label="Lương theo ngày công thực tế" value={formatVnd(payslip.proratedSalaryVnd)} />
                  <Row label="Lương tăng ca" value={formatVnd(payslip.overtimePayVnd)} />
                  <Row label="Phụ cấp chịu thuế" value={formatVnd(payslip.taxableAllowanceVnd)} />
                  <Row label="Phụ cấp ăn trưa & đi lại (miễn thuế)" value={formatVnd(payslip.nonTaxableAllowanceVnd)} />
                  {(payslip.taxableAdjustmentVnd ?? 0) > 0 && (
                    <Row label="Thưởng & truy lĩnh" value={`+ ${formatVnd(payslip.taxableAdjustmentVnd ?? 0)}`} />
                  )}
                  {(payslip.nonTaxableAdjustmentVnd ?? 0) > 0 && (
                    <Row label="Khoản cộng miễn thuế" value={`+ ${formatVnd(payslip.nonTaxableAdjustmentVnd ?? 0)}`} />
                  )}
                  <Row label="Tổng thu nhập" value={formatVnd(payslip.grossIncomeVnd)} bold />
                </div>
              </section>

              <section>
                <h3 className="text-sm font-semibold">2. Bảo hiểm & Thuế thu nhập cá nhân</h3>
                <div className="mt-2 space-y-2">
                  <Row label="Bảo hiểm xã hội (8%)" value={`- ${formatVnd(payslip.employeeBhxhVnd)}`} tone="danger" />
                  <Row label="Bảo hiểm y tế (1,5%)" value={`- ${formatVnd(payslip.employeeBhytVnd)}`} tone="danger" />
                  <Row label="Bảo hiểm thất nghiệp (1%)" value={`- ${formatVnd(payslip.employeeBhtnVnd)}`} tone="danger" />
                  <Row label="Thu nhập tính thuế" value={formatVnd(payslip.taxableIncomeVnd)} />
                  <Row label="Thuế TNCN" value={`- ${formatVnd(payslip.pitVnd)}`} tone="danger" />
                  {(payslip.deductionAdjustmentVnd ?? 0) > 0 && (
                    <Row
                      label="Khấu trừ & thu hồi tạm ứng"
                      value={`- ${formatVnd(payslip.deductionAdjustmentVnd ?? 0)}`}
                      tone="danger"
                    />
                  )}
                </div>
              </section>

              <section className="rounded-xl p-4" style={{ background: 'var(--surface-canvas)' }}>
                <Row
                  label="Phần bảo hiểm & công đoàn công ty đóng thêm"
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
