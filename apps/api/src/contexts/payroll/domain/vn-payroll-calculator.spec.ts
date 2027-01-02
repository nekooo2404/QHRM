import { describe, it, expect } from 'vitest';
import {
  DEFAULT_VN_2025_POLICY,
  NetToGrossStrategy,
  calculateAnnualPitSettlement,
  calculateGrossToNetPayslip,
  calculateNetToGrossPayslip,
  calculateThirteenthMonthBonus,
  convertNetAssessableToTaxableIncome,
  transitionPayrollRunStatus,
  withRegionMinWage,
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

  it('converts Net-to-Gross per Thông tư 111/2013/TT-BTC accurately across brackets and BHXH cap', () => {
    // Hand-verified TT111 Table 02/PL-TNCN:
    // Converted income = 4,750,000 -> taxable = 5,000,000 (bracket 1: 5%)
    expect(convertNetAssessableToTaxableIncome(4_750_000, DEFAULT_VN_2025_POLICY.taxBrackets)).toBe(5_000_000);
    // Converted income = 9,250,000 -> taxable = 10,000,000 (bracket 2: 10%)
    expect(convertNetAssessableToTaxableIncome(9_250_000, DEFAULT_VN_2025_POLICY.taxBrackets)).toBe(10_000_000);
    // Converted income = 16,050,000 -> taxable = 18,000,000 (bracket 3: 15%)
    expect(convertNetAssessableToTaxableIncome(16_050_000, DEFAULT_VN_2025_POLICY.taxBrackets)).toBe(18_000_000);

    // Full Net-to-Gross round-trip: Target Net = 30,000,000 VND (0 dependents)
    const strategy = new NetToGrossStrategy();
    const res = strategy.calculate(
      {
        baseSalaryVnd: 30_000_000,
        insuranceSalaryVnd: 30_000_000,
        taxableAllowanceVnd: 0,
        nonTaxableAllowanceVnd: 0,
        standardWorkDays: 22,
        workedDays: 22,
        paidLeaveDays: 0,
        otWeekdayHours: 0,
        otWeekendHours: 0,
        otHolidayHours: 0,
        otNightHours: 0,
        dependentsCount: 0,
      },
      DEFAULT_VN_2025_POLICY,
    );
    expect(Math.abs(res.netPayVnd - 30_000_000)).toBeLessThanOrEqual(2);
    expect(res.grossIncomeVnd).toBeGreaterThan(36_000_000);
    expect(res.pitVnd).toBeGreaterThan(2_000_000);
  });

  it('computes pro-rated 13th-month salary bonus (exempt from BHXH, subject to PIT)', () => {
    // 6 months worked out of 12 on 24,000,000 base -> 12,000,000 bonus gross;
    // standalone with 0 dependents: 12,000,000 - 11,000,000 = 1,000,000 taxable -> 5% PIT = 50,000 -> Net = 11,950,000
    const res = calculateThirteenthMonthBonus(
      {
        baseSalaryVnd: 24_000_000,
        monthsWorkedInYear: 6,
        dependentsCount: 0,
      },
      DEFAULT_VN_2025_POLICY,
    );
    expect(res.bonusGrossVnd).toBe(12_000_000);
    expect(res.taxableBonusVnd).toBe(1_000_000);
    expect(res.pitVnd).toBe(50_000);
    expect(res.bonusNetVnd).toBe(11_950_000);
  });

  it('computes Vietnam Annual PIT Settlement (05/QTT-TNCN) detecting refunds and additional payable tax', () => {
    // Annual assessable = 300,000,000; Insurance = 25,200,000; Personal 12m = 132,000,000; 1 dependent 12m = 52,800,000
    // Annual taxable = 300M - 25.2M - 132M - 52.8M = 90,000,000
    // Annual PIT: first 60M @ 5% = 3,000,000 + next 30M @ 10% = 3,000,000 -> Total annual PIT due = 6,000,000
    // If withheld = 7,500,000 -> Refundable 1,500,000 (-1,500,000)
    const settlement = calculateAnnualPitSettlement(
      {
        totalAnnualAssessableIncomeVnd: 300_000_000,
        totalAnnualInsuranceVnd: 25_200_000,
        dependentMonths: 12,
        totalPitWithheldVnd: 7_500_000,
      },
      DEFAULT_VN_2025_POLICY,
    );
    expect(settlement.annualTaxableIncomeVnd).toBe(90_000_000);
    expect(settlement.annualPitDueVnd).toBe(6_000_000);
    expect(settlement.settlementDeltaVnd).toBe(-1_500_000);
    expect(settlement.settlementStatus).toBe('REFUNDABLE');
  });

  it('applies exact 4-zone Vietnam regional minimum wage BHTN cap (Zone III = 20 x 3,860,000 = 77,200,000)', () => {
    const zone3Policy = withRegionMinWage(DEFAULT_VN_2025_POLICY, 'III');
    const res = calculateGrossToNetPayslip(
      {
        baseSalaryVnd: 90_000_000,
        insuranceSalaryVnd: 90_000_000,
        taxableAllowanceVnd: 0,
        nonTaxableAllowanceVnd: 0,
        standardWorkDays: 22,
        workedDays: 22,
        paidLeaveDays: 0,
        otWeekdayHours: 0,
        otWeekendHours: 0,
        otHolidayHours: 0,
        otNightHours: 0,
        dependentsCount: 0,
      },
      zone3Policy,
    );

    expect(res.employeeBhxhVnd).toBe(3_744_000);
    expect(res.employeeBhytVnd).toBe(702_000);
    expect(res.employeeBhtnVnd).toBe(772_000); // Capped at 20 * 3,860,000 = 77,200,000 * 1%
  });

  it('computes hand-verified Payroll Adjustments (taxable bonus, non-taxable welfare, post-tax deduction)', () => {
    const res = calculateGrossToNetPayslip(
      {
        baseSalaryVnd: 20_000_000,
        insuranceSalaryVnd: 20_000_000,
        taxableAllowanceVnd: 0,
        nonTaxableAllowanceVnd: 0,
        taxableAdjustmentVnd: 5_000_000,
        nonTaxableAdjustmentVnd: 1_000_000,
        deductionAdjustmentVnd: 2_000_000,
        standardWorkDays: 22,
        workedDays: 22,
        paidLeaveDays: 0,
        otWeekdayHours: 0,
        otWeekendHours: 0,
        otHolidayHours: 0,
        otNightHours: 0,
        dependentsCount: 0,
      },
      DEFAULT_VN_2025_POLICY,
    );

    expect(res.grossIncomeVnd).toBe(26_000_000);
    expect(res.employeeBhxhVnd).toBe(1_600_000);
    expect(res.taxableIncomeVnd).toBe(11_900_000);
    expect(res.pitVnd).toBe(1_035_000);
    expect(res.deductionAdjustmentVnd).toBe(2_000_000);
    expect(res.netPayVnd).toBe(20_865_000);
  });

  it('preserves overtime pay on top of solved NET_TO_GROSS base salary and clamps negative netPayVnd to 0', () => {
    const baseNetInput = {
      baseSalaryVnd: 20_000_000,
      insuranceSalaryVnd: 20_000_000,
      taxableAllowanceVnd: 0,
      nonTaxableAllowanceVnd: 0,
      standardWorkDays: 22,
      workedDays: 22,
      paidLeaveDays: 0,
      otWeekdayHours: 0,
      otWeekendHours: 0,
      otHolidayHours: 0,
      otNightHours: 0,
      dependentsCount: 0,
    };
    const withoutOt = calculateNetToGrossPayslip(baseNetInput, DEFAULT_VN_2025_POLICY);
    const withWeekendOt = calculateNetToGrossPayslip(
      { ...baseNetInput, otWeekendHours: 8 },
      DEFAULT_VN_2025_POLICY,
    );
    expect(withWeekendOt.overtimePayVnd).toBeGreaterThan(0);
    expect(withWeekendOt.netPayVnd).toBeGreaterThan(withoutOt.netPayVnd + 1_000_000);

    const overDeducted = calculateGrossToNetPayslip(
      { ...baseNetInput, deductionAdjustmentVnd: 99_000_000 },
      DEFAULT_VN_2025_POLICY,
    );
    expect(overDeducted.netPayVnd).toBe(0);
  });
});
