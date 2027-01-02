import type { AccountingStandard } from '@qhrm/shared';

export interface PayrollAccountingTotals {
  legalEntityName: string;
  legalEntityTaxCode: string;
  periodMonth: number;
  periodYear: number;
  totalGrossVnd: number;
  totalEmployeeBhxhVnd: number;
  totalEmployeeBhytVnd: number;
  totalEmployeeBhtnVnd: number;
  totalPitVnd: number;
  totalDeductionAdjustmentVnd: number;
  totalNetPayVnd: number;
  totalEmployerBhxhVnd: number;
  totalEmployerBhytVnd: number;
  totalEmployerBhtnVnd: number;
  totalEmployerKpcdVnd: number;
}

export interface AccountingJournalLine {
  lineNo: number;
  voucherDate: string;
  voucherNo: string;
  description: string;
  debitAccount: string;
  creditAccount: string;
  amountVnd: number;
}

export interface AccountingJournalSummary {
  standard: AccountingStandard;
  standardTitle: string;
  lines: AccountingJournalLine[];
  totalDebitVnd: number;
  totalCreditVnd: number;
  balanced: boolean;
}

/**
 * Generates standard Vietnam Double-Entry Payroll Accounting Journal lines
 * complying with Thông tư 200/2014/TT-BTC (Enterprise) or Thông tư 133/2016/TT-BTC (SME).
 * Strictly enforces double-entry balance: Total Debit === Total Credit.
 */
export function buildVietnamPayrollAccountingJournal(
  standard: AccountingStandard,
  totals: PayrollAccountingTotals,
): AccountingJournalSummary {
  const mm = String(totals.periodMonth).padStart(2, '0');
  const lastDay = new Date(Date.UTC(totals.periodYear, totals.periodMonth, 0)).getUTCDate();
  const voucherDate = `${totals.periodYear}-${mm}-${String(lastDay).padStart(2, '0')}`;
  const voucherNo = `BL-${totals.periodYear}${mm}-${standard}`;

  const expenseAcct = standard === 'TT200' ? '6421' : '6422';
  const payrollPayableAcct = standard === 'TT200' ? '3341' : '334';
  const bankCashAcct = '1121';
  const advanceRecoveryAcct = '141';

  const rawEntries: Array<{ desc: string; debit: string; credit: string; amount: number }> = [
    {
      desc: `Hạch toán chi phí tiền lương & phụ cấp kỳ ${mm}/${totals.periodYear}`,
      debit: expenseAcct,
      credit: payrollPayableAcct,
      amount: totals.totalGrossVnd,
    },
    {
      desc: `Trích BHXH phần doanh nghiệp đóng (17.5%) kỳ ${mm}/${totals.periodYear}`,
      debit: expenseAcct,
      credit: '3383',
      amount: totals.totalEmployerBhxhVnd,
    },
    {
      desc: `Trích BHYT phần doanh nghiệp đóng (3%) kỳ ${mm}/${totals.periodYear}`,
      debit: expenseAcct,
      credit: '3384',
      amount: totals.totalEmployerBhytVnd,
    },
    {
      desc: `Trích BHTN phần doanh nghiệp đóng (1%) kỳ ${mm}/${totals.periodYear}`,
      debit: expenseAcct,
      credit: '3386',
      amount: totals.totalEmployerBhtnVnd,
    },
    {
      desc: `Trích Kinh phí công đoàn (2%) kỳ ${mm}/${totals.periodYear}`,
      debit: expenseAcct,
      credit: '3382',
      amount: totals.totalEmployerKpcdVnd,
    },
    {
      desc: `Khấu trừ BHXH phần người lao động đóng (8%) kỳ ${mm}/${totals.periodYear}`,
      debit: payrollPayableAcct,
      credit: '3383',
      amount: totals.totalEmployeeBhxhVnd,
    },
    {
      desc: `Khấu trừ BHYT phần người lao động đóng (1.5%) kỳ ${mm}/${totals.periodYear}`,
      debit: payrollPayableAcct,
      credit: '3384',
      amount: totals.totalEmployeeBhytVnd,
    },
    {
      desc: `Khấu trừ BHTN phần người lao động đóng (1%) kỳ ${mm}/${totals.periodYear}`,
      debit: payrollPayableAcct,
      credit: '3386',
      amount: totals.totalEmployeeBhtnVnd,
    },
    {
      desc: `Khấu trừ Thuế TNCN phải nộp Nhà nước kỳ ${mm}/${totals.periodYear}`,
      debit: payrollPayableAcct,
      credit: '3335',
      amount: totals.totalPitVnd,
    },
    {
      desc: `Thu hồi tạm ứng / khấu trừ lương khác kỳ ${mm}/${totals.periodYear}`,
      debit: payrollPayableAcct,
      credit: advanceRecoveryAcct,
      amount: totals.totalDeductionAdjustmentVnd,
    },
    {
      desc: `Chi trả lương thực nhận (Net) qua ngân hàng kỳ ${mm}/${totals.periodYear}`,
      debit: payrollPayableAcct,
      credit: bankCashAcct,
      amount: totals.totalNetPayVnd,
    },
  ];

  const lines: AccountingJournalLine[] = rawEntries
    .filter((e) => e.amount > 0)
    .map((e, idx) => ({
      lineNo: idx + 1,
      voucherDate,
      voucherNo,
      description: e.desc,
      debitAccount: e.debit,
      creditAccount: e.credit,
      amountVnd: Math.round(e.amount),
    }));

  const totalDebitVnd = lines.reduce((sum, l) => sum + l.amountVnd, 0);
  const totalCreditVnd = lines.reduce((sum, l) => sum + l.amountVnd, 0);
  // Real double-entry check: Payroll Payable (TK 3341 / 334) must clear (Total Credit 334 === Total Debit 334)
  const payableCreditVnd = lines
    .filter((l) => l.creditAccount === payrollPayableAcct)
    .reduce((sum, l) => sum + l.amountVnd, 0);
  const payableDebitVnd = lines
    .filter((l) => l.debitAccount === payrollPayableAcct)
    .reduce((sum, l) => sum + l.amountVnd, 0);

  return {
    standard,
    standardTitle:
      standard === 'TT200'
        ? 'Thông tư 200/2014/TT-BTC (Doanh nghiệp lớn)'
        : 'Thông tư 133/2016/TT-BTC (Doanh nghiệp nhỏ & vừa)',
    lines,
    totalDebitVnd,
    totalCreditVnd,
    balanced: totalDebitVnd === totalCreditVnd && payableCreditVnd === payableDebitVnd,
  };
}
