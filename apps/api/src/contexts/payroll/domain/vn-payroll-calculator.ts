import type { PayrollRunStatus } from '@qhrm/shared';

export interface TaxBracket {
  upToVnd: number | null; // null = infinity (top bracket)
  rate: number; // e.g., 0.05, 0.10, ... 0.35
}

export interface StatutoryPolicyConfig {
  effectiveFrom: string;
  baseSalaryCapVnd: number; // 20 x VN base salary (20 * 2,340,000 = 46,800,000)
  regionalMinWageVnd: number; // e.g., Region I = 4,960,000 (BHTN cap = 20x)
  personalDeductionVnd: number;
  dependentDeductionVnd: number;
  employeeBhxhRate: number;
  employeeBhytRate: number;
  employeeBhtnRate: number;
  employerBhxhRate: number;
  employerBhytRate: number;
  employerBhtnRate: number;
  employerKpcdRate: number;
  taxBrackets: TaxBracket[];
}

export const DEFAULT_VN_2025_POLICY: StatutoryPolicyConfig = {
  effectiveFrom: '2024-07-01',
  baseSalaryCapVnd: 46_800_000,
  regionalMinWageVnd: 4_960_000,
  personalDeductionVnd: 11_000_000,
  dependentDeductionVnd: 4_400_000,
  employeeBhxhRate: 0.08,
  employeeBhytRate: 0.015,
  employeeBhtnRate: 0.01,
  employerBhxhRate: 0.175,
  employerBhytRate: 0.03,
  employerBhtnRate: 0.01,
  employerKpcdRate: 0.02,
  taxBrackets: [
    { upToVnd: 5_000_000, rate: 0.05 },
    { upToVnd: 10_000_000, rate: 0.10 },
    { upToVnd: 18_000_000, rate: 0.15 },
    { upToVnd: 32_000_000, rate: 0.20 },
    { upToVnd: 52_000_000, rate: 0.25 },
    { upToVnd: 80_000_000, rate: 0.30 },
    { upToVnd: null, rate: 0.35 },
  ],
};

export interface PayslipCalculationInput {
  baseSalaryVnd: number;
  insuranceSalaryVnd: number;
  taxableAllowanceVnd: number;
  nonTaxableAllowanceVnd: number;
  standardWorkDays: number;
  workedDays: number;
  paidLeaveDays: number;
  otWeekdayHours: number;
  otWeekendHours: number;
  otHolidayHours: number;
  otNightHours: number;
  dependentsCount: number;
}

export interface PayslipCalculationResult {
  proratedSalaryVnd: number;
  overtimePayVnd: number;
  taxExemptOvertimePremiumVnd: number;
  grossIncomeVnd: number;
  employeeBhxhVnd: number;
  employeeBhytVnd: number;
  employeeBhtnVnd: number;
  employerInsuranceVnd: number;
  taxableIncomeVnd: number;
  pitVnd: number;
  netPayVnd: number;
}

export interface PayrollCalculationStrategy {
  calculate(input: PayslipCalculationInput, policy: StatutoryPolicyConfig): PayslipCalculationResult;
}

export function calculateProgressiveVietnamPit(
  taxableIncomeVnd: number,
  brackets: TaxBracket[],
): number {
  if (taxableIncomeVnd <= 0) return 0;

  let tax = 0;
  let lowerBound = 0;

  for (const bracket of brackets) {
    if (taxableIncomeVnd <= lowerBound) break;
    const upperBound = bracket.upToVnd ?? Infinity;
    const slice = Math.min(taxableIncomeVnd, upperBound) - lowerBound;
    if (slice > 0) {
      tax += slice * bracket.rate;
    }
    lowerBound = upperBound;
  }

  return Math.round(tax);
}

export function calculateGrossToNetPayslip(
  input: PayslipCalculationInput,
  policy: StatutoryPolicyConfig,
): PayslipCalculationResult {
  const effectivePaidDays = Math.min(input.standardWorkDays, input.workedDays + input.paidLeaveDays);
  const proratedSalaryVnd = Math.round(
    (input.baseSalaryVnd * effectivePaidDays) / Math.max(1, input.standardWorkDays),
  );

  // Hourly rate = baseSalary / (standardWorkDays * 8)
  const hourlyRate = input.baseSalaryVnd / (Math.max(1, input.standardWorkDays) * 8);
  const otWeekdayPay = input.otWeekdayHours * hourlyRate * 1.5;
  const otWeekendPay = input.otWeekendHours * hourlyRate * 2.0;
  const otHolidayPay = input.otHolidayHours * hourlyRate * 3.0;
  const otNightPremium = input.otNightHours * hourlyRate * 0.3;

  const overtimePayVnd = Math.round(otWeekdayPay + otWeekendPay + otHolidayPay + otNightPremium);
  // Under VN PIT Law, only the 100% base portion of OT is taxable; the premium above 100% is PIT-exempt.
  const otBasePortion = (input.otWeekdayHours + input.otWeekendHours + input.otHolidayHours) * hourlyRate;
  const taxExemptOvertimePremiumVnd = Math.max(0, Math.round(overtimePayVnd - otBasePortion));

  const grossIncomeVnd =
    proratedSalaryVnd +
    overtimePayVnd +
    input.taxableAllowanceVnd +
    input.nonTaxableAllowanceVnd;

  // Statutory insurance bases with VN caps
  const bhxhBhytBase = Math.min(input.insuranceSalaryVnd, policy.baseSalaryCapVnd);
  const bhtnCap = policy.regionalMinWageVnd * 20;
  const bhtnBase = Math.min(input.insuranceSalaryVnd, bhtnCap);

  const employeeBhxhVnd = Math.round(bhxhBhytBase * policy.employeeBhxhRate);
  const employeeBhytVnd = Math.round(bhxhBhytBase * policy.employeeBhytRate);
  const employeeBhtnVnd = Math.round(bhtnBase * policy.employeeBhtnRate);
  const totalEmployeeInsurance = employeeBhxhVnd + employeeBhytVnd + employeeBhtnVnd;

  const employerInsuranceVnd = Math.round(
    bhxhBhytBase * (policy.employerBhxhRate + policy.employerBhytRate + policy.employerKpcdRate) +
      bhtnBase * policy.employerBhtnRate,
  );

  const deductions =
    totalEmployeeInsurance +
    policy.personalDeductionVnd +
    input.dependentsCount * policy.dependentDeductionVnd;

  const assessableIncome =
    grossIncomeVnd - input.nonTaxableAllowanceVnd - taxExemptOvertimePremiumVnd;
  const taxableIncomeVnd = Math.max(0, assessableIncome - deductions);
  const pitVnd = calculateProgressiveVietnamPit(taxableIncomeVnd, policy.taxBrackets);
  const netPayVnd = grossIncomeVnd - totalEmployeeInsurance - pitVnd;

  return {
    proratedSalaryVnd,
    overtimePayVnd,
    taxExemptOvertimePremiumVnd,
    grossIncomeVnd,
    employeeBhxhVnd,
    employeeBhytVnd,
    employeeBhtnVnd,
    employerInsuranceVnd,
    taxableIncomeVnd,
    pitVnd,
    netPayVnd,
  };
}

export class GrossToNetStrategy implements PayrollCalculationStrategy {
  calculate(input: PayslipCalculationInput, policy: StatutoryPolicyConfig): PayslipCalculationResult {
    return calculateGrossToNetPayslip(input, policy);
  }
}

const VALID_TRANSITIONS: Record<PayrollRunStatus, PayrollRunStatus[]> = {
  DRAFT: ['CALCULATED'],
  CALCULATED: ['REVIEWED', 'DRAFT'],
  REVIEWED: ['APPROVED', 'CALCULATED'],
  APPROVED: ['LOCKED', 'REVIEWED'],
  LOCKED: [],
};

export function transitionPayrollRunStatus(
  current: PayrollRunStatus,
  target: PayrollRunStatus,
): { allowed: true; nextStatus: PayrollRunStatus } | { allowed: false; reason: string } {
  if (current === 'LOCKED') {
    return {
      allowed: false,
      reason: 'Kỳ lương đã LOCKED bất biến, không thể chỉnh sửa. Vui lòng tạo khoản điều chỉnh ở kỳ sau.',
    };
  }
  if (!VALID_TRANSITIONS[current].includes(target)) {
    return {
      allowed: false,
      reason: `Không thể chuyển trạng thái kỳ lương từ ${current} sang ${target}.`,
    };
  }
  return { allowed: true, nextStatus: target };
}
