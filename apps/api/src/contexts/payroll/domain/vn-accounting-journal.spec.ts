import { describe, expect, it } from 'vitest';
import { buildVietnamPayrollAccountingJournal } from './vn-accounting-journal';

describe('Vietnam Payroll Accounting Journal TT200 / TT133 (Wave 2)', () => {
  const totals = {
    legalEntityName: 'Công ty Cổ phần QTS Group',
    legalEntityTaxCode: '0109998888',
    periodMonth: 1,
    periodYear: 2027,
    totalGrossVnd: 100_000_000,
    totalEmployeeBhxhVnd: 8_000_000,
    totalEmployeeBhytVnd: 1_500_000,
    totalEmployeeBhtnVnd: 1_000_000,
    totalPitVnd: 5_000_000,
    totalDeductionAdjustmentVnd: 4_000_000,
    totalNetPayVnd: 80_500_000,
    totalEmployerBhxhVnd: 17_500_000,
    totalEmployerBhytVnd: 3_000_000,
    totalEmployerBhtnVnd: 1_000_000,
    totalEmployerKpcdVnd: 2_000_000,
  };

  it('produces balanced double-entry TT200 accounts (6421 / 3341 / 338x / 3335 / 141 / 1121)', () => {
    const journal = buildVietnamPayrollAccountingJournal('TT200', totals);
    expect(journal.balanced).toBe(true);
    expect(journal.totalDebitVnd).toBe(journal.totalCreditVnd);
    expect(journal.lines[0].debitAccount).toBe('6421');
    expect(journal.lines[0].creditAccount).toBe('3341');
    // Verify 3341 debits (employee insurance + PIT + advance recovery + net pay) === 3341 credit (Gross)
    const debit3341 = journal.lines
      .filter((l) => l.debitAccount === '3341')
      .reduce((s, l) => s + l.amountVnd, 0);
    expect(debit3341).toBe(totals.totalGrossVnd);
  });

  it('maps SME accounts properly under TT133 (6422 / 334) and detects unbalanced 334 payable totals', () => {
    const journal = buildVietnamPayrollAccountingJournal('TT133', totals);
    expect(journal.balanced).toBe(true);
    expect(journal.lines[0].debitAccount).toBe('6422');
    expect(journal.lines[0].creditAccount).toBe('334');

    const unbalanced = buildVietnamPayrollAccountingJournal('TT200', {
      ...totals,
      totalNetPayVnd: totals.totalNetPayVnd - 500_000,
    });
    expect(unbalanced.balanced).toBe(false);
  });
});
