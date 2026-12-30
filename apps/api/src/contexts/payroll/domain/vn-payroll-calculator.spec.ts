import { describe, it, expect } from 'vitest';
import {
  DEFAULT_VN_2025_POLICY,
  calculateGrossToNetPayslip,
  transitionPayrollRunStatus,
} from './vn-payroll-calculator';

describe('Vietnam Payroll Engine — Gross-to-Net & Immutable Payroll Run', () => {
  it('computes exact hand-verified VND Gross-to-Net for a standard employee with 1 dependent', () => {
    const result = calculateGrossToNetPayslip(
      {
        baseSalaryVnd: 20_000_000,
        insuranceSalaryVnd: 20_000_000,
        taxableAllowanceVnd: 1_000_000,
        nonTaxableAllowanceVnd: 730_000,
        standardWorkDays: 22,
        workedDays: 22,
        paidLeaveDays: 0,
        otWeekdayHours: 0,
        otWeekendHours: 0,
        otHolidayHours: 0,
        otNightHours: 0,
        dependentsCount: 1,
      },
      DEFAULT_VN_2025_POLICY,
    );

    expect(result.proratedSalaryVnd).toBe(20_000_000);
    expect(result.grossIncomeVnd).toBe(21_730_000);
    expect(result.employeeBhxhVnd).toBe(1_600_000);
    expect(result.employeeBhytVnd).toBe(300_000);
    expect(result.employeeBhtnVnd).toBe(200_000);
    expect(result.employerInsuranceVnd).toBe(4_700_000);
    expect(result.taxableIncomeVnd).toBe(3_500_000);
    expect(result.pitVnd).toBe(175_000);
    expect(result.netPayVnd).toBe(19_455_000);
  });

  it('caps BHXH/BHYT at 20x base salary (46,800,000 VND) and exempts OT premium from PIT', () => {
    const result = calculateGrossToNetPayslip(
      {
        baseSalaryVnd: 60_000_000,
        insuranceSalaryVnd: 60_000_000,
        taxableAllowanceVnd: 0,
        nonTaxableAllowanceVnd: 0,
        standardWorkDays: 22,
        workedDays: 22,
        paidLeaveDays: 0,
        otWeekdayHours: 8, // 1 full day hourly = 60,000,000 / 176 = 340,909.09 -> 8h @ 150% = 4,090,909; tax-exempt premium (50%) = 1,363,636
        otWeekendHours: 0,
        otHolidayHours: 0,
        otNightHours: 0,
        dependentsCount: 0,
      },
      DEFAULT_VN_2025_POLICY,
    );

    expect(result.employeeBhxhVnd).toBe(3_744_000); // 46,800,000 * 8%
    expect(result.employeeBhytVnd).toBe(702_000); // 46,800,000 * 1.5%
    expect(result.employeeBhtnVnd).toBe(600_000); // 60,000,000 * 1% (below 99,200,000 cap)
    expect(result.overtimePayVnd).toBe(4_090_909);
    expect(result.taxExemptOvertimePremiumVnd).toBe(1_363_636);
    expect(result.pitVnd).toBeGreaterThan(7_000_000);
    expect(result.netPayVnd).toBe(
      result.grossIncomeVnd -
        (result.employeeBhxhVnd + result.employeeBhytVnd + result.employeeBhtnVnd) -
        result.pitVnd,
    );
  });

  it('enforces strict PayrollRun state machine and freezes LOCKED runs permanently', () => {
    expect(transitionPayrollRunStatus('DRAFT', 'CALCULATED')).toEqual({ allowed: true, nextStatus: 'CALCULATED' });
    expect(transitionPayrollRunStatus('CALCULATED', 'REVIEWED')).toEqual({ allowed: true, nextStatus: 'REVIEWED' });
    expect(transitionPayrollRunStatus('REVIEWED', 'APPROVED')).toEqual({ allowed: true, nextStatus: 'APPROVED' });
    expect(transitionPayrollRunStatus('APPROVED', 'LOCKED')).toEqual({ allowed: true, nextStatus: 'LOCKED' });

    expect(transitionPayrollRunStatus('DRAFT', 'LOCKED').allowed).toBe(false);
    expect(transitionPayrollRunStatus('LOCKED', 'DRAFT').allowed).toBe(false);
    expect(transitionPayrollRunStatus('LOCKED', 'CALCULATED').allowed).toBe(false);
  });
});
