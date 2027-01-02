import { describe, expect, it } from 'vitest';
import {
  evaluateSafePayrollFormula,
  type PayrollFormulaVariables,
} from './safe-formula-engine';

const sampleVars: PayrollFormulaVariables = {
  baseSalary: 22_000_000,
  standardWorkDays: 22,
  workedDays: 21,
  paidLeaveDays: 1,
  lateMinutes: 45,
  otWeekdayHours: 6,
  otWeekendHours: 4,
  otHolidayHours: 0,
  otNightHours: 2,
  dependentsCount: 1,
  taxableAllowance: 1_500_000,
  nonTaxableAllowance: 730_000,
};

describe('Safe No-Code Payroll Expression AST Engine (Wave 2)', () => {
  it('evaluates nested arithmetic, IF conditionals, MIN/MAX, and ROUND accurately without eval', () => {
    // Attendance bonus: if lateMinutes <= 30 then 500,000 else 0
    const noBonus = evaluateSafePayrollFormula('IF(lateMinutes <= 30, 500000, 0)', sampleVars);
    expect(noBonus).toEqual({ valid: true, valueVnd: 0 });

    const withBonus = evaluateSafePayrollFormula('IF(lateMinutes <= 60, 500000, 0)', sampleVars);
    expect(withBonus).toEqual({ valid: true, valueVnd: 500_000 });

    // Late penalty capped at 300,000: MIN(300000, MAX(0, (lateMinutes - 15) * 5000))
    // (45 - 15) * 5000 = 150,000
    const penalty = evaluateSafePayrollFormula(
      'MIN(300000, MAX(0, (lateMinutes - 15) * 5000))',
      sampleVars,
    );
    expect(penalty).toEqual({ valid: true, valueVnd: 150_000 });

    // Prorated meal allowance: ROUND(730000 * workedDays / standardWorkDays) = ROUND(696818.18) = 696818
    const meal = evaluateSafePayrollFormula(
      'ROUND(730000 * workedDays / standardWorkDays)',
      sampleVars,
    );
    expect(meal).toEqual({ valid: true, valueVnd: 696_818 });
  });

  it('rejects code injection, unknown identifiers, property access, and unsupported functions', () => {
    expect(evaluateSafePayrollFormula('process.exit(1)', sampleVars).valid).toBe(false);
    expect(evaluateSafePayrollFormula('globalThis', sampleVars).valid).toBe(false);
    expect(evaluateSafePayrollFormula('EVAL(1+1)', sampleVars).valid).toBe(false);
    expect(evaluateSafePayrollFormula('baseSalary + secretVar', sampleVars).valid).toBe(false);
  });

  it('guards divide-by-zero safely without throwing NaN/Infinity', () => {
    const res = evaluateSafePayrollFormula('baseSalary / 0', sampleVars);
    expect(res).toEqual({ valid: true, valueVnd: 0 });
  });
});
