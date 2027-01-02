import type { PayrollRunStatus, VietnamWageRegion } from '@qhrm/shared';

export interface TaxBracket {
  upToVnd: number | null; // null = infinity (top bracket)
  rate: number; // e.g., 0.05, 0.10, ... 0.35
}

export interface StatutoryPolicyConfig {
  effectiveFrom: string;
  baseSalaryCapVnd: number; // 20 x VN base salary (20 * 2,340,000 = 46,800,000)
  regionalMinWageVnd: number; // Default / Zone I min wage (BHTN cap = 20x)
  regionalMinWageZone1Vnd?: number; // Vùng I (4,960,000 - NĐ 74/2024)
  regionalMinWageZone2Vnd?: number; // Vùng II (4,410,000)
  regionalMinWageZone3Vnd?: number; // Vùng III (3,860,000)
  regionalMinWageZone4Vnd?: number; // Vùng IV (3,450,000)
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
  regionalMinWageZone1Vnd: 4_960_000,
  regionalMinWageZone2Vnd: 4_410_000,
  regionalMinWageZone3Vnd: 3_860_000,
  regionalMinWageZone4Vnd: 3_450_000,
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

/**
 * Resolves the exact Vietnam Regional Minimum Wage (Vùng I–IV per Nghị định 74/2024/NĐ-CP)
 * for a Legal Entity so the 20x BHTN cap reflects the entity's actual operating region.
 */
export function resolveRegionalMinWageVnd(
  policy: StatutoryPolicyConfig,
  regionCode: VietnamWageRegion | string = 'I',
): number {
  switch (regionCode) {
    case 'II':
      return policy.regionalMinWageZone2Vnd ?? 4_410_000;
    case 'III':
      return policy.regionalMinWageZone3Vnd ?? 3_860_000;
    case 'IV':
      return policy.regionalMinWageZone4Vnd ?? 3_450_000;
    case 'I':
    default:
      return policy.regionalMinWageZone1Vnd ?? policy.regionalMinWageVnd;
  }
}

export function withRegionMinWage(
  policy: StatutoryPolicyConfig,
  regionCode: VietnamWageRegion | string = 'I',
): StatutoryPolicyConfig {
  return {
    ...policy,
    regionalMinWageVnd: resolveRegionalMinWageVnd(policy, regionCode),
  };
}

export interface PayslipCalculationInput {
  baseSalaryVnd: number;
  insuranceSalaryVnd: number;
  taxableAllowanceVnd: number;
  nonTaxableAllowanceVnd: number;
  taxableAdjustmentVnd?: number; // Bonuses, commissions, retro pay (PIT taxable, BHXH exempt)
  nonTaxableAdjustmentVnd?: number; // Statutory tax-exempt welfare / adjustments
  deductionAdjustmentVnd?: number; // Post-tax deductions (salary advance recovery, etc.)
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
  taxableAdjustmentVnd: number;
  nonTaxableAdjustmentVnd: number;
  deductionAdjustmentVnd: number;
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

/**
 * Thông tư 111/2013/TT-BTC (Phụ lục 02/PL-TNCN):
 * Converts "Thu nhập làm căn cứ quy đổi" (net-of-tax income after personal/dependent deductions)
 * into monthly taxable income ("Thu nhập tính thuế") using exact inverse piecewise linear brackets.
 */
export function convertNetAssessableToTaxableIncome(
  convertedIncomeVnd: number,
  brackets: TaxBracket[],
): number {
  if (convertedIncomeVnd <= 0) return 0;

  let prevGrossUpper = 0;
  let prevNetUpper = 0;

  for (const bracket of brackets) {
    const rate = bracket.rate;
    if (bracket.upToVnd === null) {
      return Math.round(prevGrossUpper + (convertedIncomeVnd - prevNetUpper) / (1 - rate));
    }
    const grossSlice = bracket.upToVnd - prevGrossUpper;
    const netSlice = grossSlice * (1 - rate);
    const nextNetUpper = prevNetUpper + netSlice;

    if (convertedIncomeVnd <= nextNetUpper) {
      return Math.round(prevGrossUpper + (convertedIncomeVnd - prevNetUpper) / (1 - rate));
    }
    prevGrossUpper = bracket.upToVnd;
    prevNetUpper = nextNetUpper;
  }

  return Math.round(convertedIncomeVnd);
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

  const taxableAdjustmentVnd = Math.max(0, Math.round(input.taxableAdjustmentVnd ?? 0));
  const nonTaxableAdjustmentVnd = Math.max(0, Math.round(input.nonTaxableAdjustmentVnd ?? 0));
  const deductionAdjustmentVnd = Math.max(0, Math.round(input.deductionAdjustmentVnd ?? 0));

  const grossIncomeVnd =
    proratedSalaryVnd +
    overtimePayVnd +
    input.taxableAllowanceVnd +
    input.nonTaxableAllowanceVnd +
    taxableAdjustmentVnd +
    nonTaxableAdjustmentVnd;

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
    grossIncomeVnd -
    input.nonTaxableAllowanceVnd -
    nonTaxableAdjustmentVnd -
    taxExemptOvertimePremiumVnd;
  const taxableIncomeVnd = Math.max(0, assessableIncome - deductions);
  const pitVnd = calculateProgressiveVietnamPit(taxableIncomeVnd, policy.taxBrackets);
  const netPayVnd = Math.max(0, grossIncomeVnd - totalEmployeeInsurance - pitVnd - deductionAdjustmentVnd);

  return {
    proratedSalaryVnd,
    overtimePayVnd,
    taxExemptOvertimePremiumVnd,
    taxableAdjustmentVnd,
    nonTaxableAdjustmentVnd,
    deductionAdjustmentVnd,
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

/**
 * Net -> Gross Strategy compliant with Thông tư 111/2013/TT-BTC.
 * Treats `input.baseSalaryVnd` as the target desired Net base salary (at full standard work days),
 * converts net income using the 7-bracket Thông tư 111 inverse table + solves exact VN statutory
 * insurance caps (46.8M BHXH/BHYT & 20x regional min wage BHTN) so forward Gross->Net equals target Net.
 */
export function calculateNetToGrossPayslip(
  input: PayslipCalculationInput,
  policy: StatutoryPolicyConfig,
): PayslipCalculationResult {
  const effectivePaidDays = Math.min(input.standardWorkDays, input.workedDays + input.paidLeaveDays);
  const proratedTargetNet = Math.round(
    (input.baseSalaryVnd * effectivePaidDays) / Math.max(1, input.standardWorkDays),
  );
  const taxableAdj = Math.max(0, Math.round(input.taxableAdjustmentVnd ?? 0));
  const nonTaxableAdj = Math.max(0, Math.round(input.nonTaxableAdjustmentVnd ?? 0));
  const deductionAdj = Math.max(0, Math.round(input.deductionAdjustmentVnd ?? 0));
  const targetNetPayVnd =
    proratedTargetNet +
    input.taxableAllowanceVnd +
    input.nonTaxableAllowanceVnd +
    taxableAdj +
    nonTaxableAdj -
    deductionAdj;

  // Compute initial TT111 analytical estimate for pre-insurance Gross
  const familyDeductions =
    policy.personalDeductionVnd + input.dependentsCount * policy.dependentDeductionVnd;
  const convertedIncome = Math.max(0, targetNetPayVnd - input.nonTaxableAllowanceVnd - familyDeductions);
  const estimatedTaxable = convertNetAssessableToTaxableIncome(convertedIncome, policy.taxBrackets);
  const estimatedPit = calculateProgressiveVietnamPit(estimatedTaxable, policy.taxBrackets);
  const preInsGross = targetNetPayVnd + estimatedPit;

  // Binary search base Gross WITHOUT overtime so OT pay is never absorbed/wiped out by Net->Gross conversion
  const zeroOtInput: PayslipCalculationInput = {
    ...input,
    otWeekdayHours: 0,
    otWeekendHours: 0,
    otHolidayHours: 0,
    otNightHours: 0,
  };
  const evalAtGrossBase = (candidateBaseGross: number): PayslipCalculationResult => {
    const insSalary =
      zeroOtInput.insuranceSalaryVnd > 0 && zeroOtInput.insuranceSalaryVnd !== zeroOtInput.baseSalaryVnd
        ? zeroOtInput.insuranceSalaryVnd
        : candidateBaseGross;
    return calculateGrossToNetPayslip(
      {
        ...zeroOtInput,
        baseSalaryVnd: candidateBaseGross,
        insuranceSalaryVnd: insSalary,
      },
      policy,
    );
  };

  let low = Math.max(0, Math.floor(input.baseSalaryVnd));
  let high = Math.max(low + 1_000_000, Math.ceil(preInsGross * 1.8) + 20_000_000);
  while (evalAtGrossBase(high).netPayVnd < targetNetPayVnd && high < 10_000_000_000) {
    high *= 2;
  }

  let bestGrossBase = low;
  let best = evalAtGrossBase(low);
  let bestDiff = Math.abs(best.netPayVnd - targetNetPayVnd);

  for (let i = 0; i < 42 && low <= high; i++) {
    const mid = Math.floor((low + high) / 2);
    const res = evalAtGrossBase(mid);
    const diff = res.netPayVnd - targetNetPayVnd;
    if (Math.abs(diff) < bestDiff) {
      best = res;
      bestGrossBase = mid;
      bestDiff = Math.abs(diff);
    }
    if (diff === 0) {
      best = res;
      bestGrossBase = mid;
      break;
    }
    if (diff < 0) {
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  // If employee worked overtime, apply real OT hours ON TOP of the solved Gross base
  const hasOvertime =
    (input.otWeekdayHours ?? 0) > 0 ||
    (input.otWeekendHours ?? 0) > 0 ||
    (input.otHolidayHours ?? 0) > 0 ||
    (input.otNightHours ?? 0) > 0;
  if (!hasOvertime) {
    return best;
  }

  const finalInsSalary =
    input.insuranceSalaryVnd > 0 && input.insuranceSalaryVnd !== input.baseSalaryVnd
      ? input.insuranceSalaryVnd
      : bestGrossBase;
  return calculateGrossToNetPayslip(
    {
      ...input,
      baseSalaryVnd: bestGrossBase,
      insuranceSalaryVnd: finalInsSalary,
    },
    policy,
  );
}

export class NetToGrossStrategy implements PayrollCalculationStrategy {
  calculate(input: PayslipCalculationInput, policy: StatutoryPolicyConfig): PayslipCalculationResult {
    return calculateNetToGrossPayslip(input, policy);
  }
}

export interface ThirteenthMonthInput {
  baseSalaryVnd: number;
  monthsWorkedInYear: number; // 0..12 (fractional allowed, e.g. 9.5)
  dependentsCount: number;
  otherMonthlyTaxableIncomeVnd?: number; // if paid alongside December salary
}

export interface ThirteenthMonthResult {
  prorationRatio: number;
  bonusGrossVnd: number;
  taxableBonusVnd: number;
  pitVnd: number;
  bonusNetVnd: number;
}

/**
 * Vietnam 13th-month salary bonus calculation.
 * Per Vietnam Social Insurance Law, 13th-month bonus is NOT subject to BHXH/BHYT/BHTN,
 * but IS subject to progressive PIT (standalone or stacked with December taxable income).
 */
export function calculateThirteenthMonthBonus(
  input: ThirteenthMonthInput,
  policy: StatutoryPolicyConfig,
): ThirteenthMonthResult {
  const clampedMonths = Math.max(0, Math.min(12, input.monthsWorkedInYear));
  const prorationRatio = Math.round((clampedMonths / 12) * 10_000) / 10_000;
  const bonusGrossVnd = Math.round((input.baseSalaryVnd * clampedMonths) / 12);

  if (typeof input.otherMonthlyTaxableIncomeVnd === 'number') {
    const basePit = calculateProgressiveVietnamPit(input.otherMonthlyTaxableIncomeVnd, policy.taxBrackets);
    const combinedPit = calculateProgressiveVietnamPit(
      input.otherMonthlyTaxableIncomeVnd + bonusGrossVnd,
      policy.taxBrackets,
    );
    const pitVnd = Math.max(0, combinedPit - basePit);
    return {
      prorationRatio,
      bonusGrossVnd,
      taxableBonusVnd: bonusGrossVnd,
      pitVnd,
      bonusNetVnd: bonusGrossVnd - pitVnd,
    };
  }

  const familyDeductions =
    policy.personalDeductionVnd + input.dependentsCount * policy.dependentDeductionVnd;
  const taxableBonusVnd = Math.max(0, bonusGrossVnd - familyDeductions);
  const pitVnd = calculateProgressiveVietnamPit(taxableBonusVnd, policy.taxBrackets);
  return {
    prorationRatio,
    bonusGrossVnd,
    taxableBonusVnd,
    pitVnd,
    bonusNetVnd: bonusGrossVnd - pitVnd,
  };
}

export interface AnnualPitSettlementInput {
  totalAnnualAssessableIncomeVnd: number; // Total taxable earnings (12 months + 13th month - non-taxable)
  totalAnnualInsuranceVnd: number; // Sum of employee BHXH + BHYT + BHTN paid in year
  monthsWithPersonalDeduction?: number; // Default 12 for resident full-year
  dependentMonths: number; // e.g., 1 dependent * 12 months = 12
  totalPitWithheldVnd: number; // Sum of monthly PIT already withheld
}

export interface AnnualPitSettlementResult {
  annualPersonalDeductionVnd: number;
  annualDependentDeductionVnd: number;
  annualTaxableIncomeVnd: number;
  annualPitDueVnd: number;
  totalPitWithheldVnd: number;
  /** > 0 = employee must pay additional PIT; < 0 = employee is entitled to PIT refund */
  settlementDeltaVnd: number;
  settlementStatus: 'PAYABLE' | 'REFUNDABLE' | 'BALANCED';
}

/**
 * Quyết toán thuế TNCN năm (Mẫu 05/QTT-TNCN) theo Thông tư 111/2013/TT-BTC.
 */
export function calculateAnnualPitSettlement(
  input: AnnualPitSettlementInput,
  policy: StatutoryPolicyConfig,
): AnnualPitSettlementResult {
  const personalMonths = input.monthsWithPersonalDeduction ?? 12;
  const annualPersonalDeductionVnd = personalMonths * policy.personalDeductionVnd;
  const annualDependentDeductionVnd = Math.max(0, input.dependentMonths) * policy.dependentDeductionVnd;

  const annualTaxableIncomeVnd = Math.max(
    0,
    Math.round(
      input.totalAnnualAssessableIncomeVnd -
        input.totalAnnualInsuranceVnd -
        annualPersonalDeductionVnd -
        annualDependentDeductionVnd,
    ),
  );

  const annualBrackets: TaxBracket[] = policy.taxBrackets.map((b) => ({
    upToVnd: b.upToVnd === null ? null : b.upToVnd * 12,
    rate: b.rate,
  }));

  const annualPitDueVnd = calculateProgressiveVietnamPit(annualTaxableIncomeVnd, annualBrackets);
  const settlementDeltaVnd = annualPitDueVnd - Math.round(input.totalPitWithheldVnd);

  return {
    annualPersonalDeductionVnd,
    annualDependentDeductionVnd,
    annualTaxableIncomeVnd,
    annualPitDueVnd,
    totalPitWithheldVnd: Math.round(input.totalPitWithheldVnd),
    settlementDeltaVnd,
    settlementStatus:
      settlementDeltaVnd > 0 ? 'PAYABLE' : settlementDeltaVnd < 0 ? 'REFUNDABLE' : 'BALANCED',
  };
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
