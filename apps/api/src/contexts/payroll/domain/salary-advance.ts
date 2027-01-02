export interface SalaryAdvanceEligibilityInput {
  baseSalaryVnd: number;
  dayOfMonth: number;
  daysInMonth: number;
  accruedCapRatioPct?: number; // default 50%
  alreadyApprovedOrPendingVnd: number;
  requestedAmountVnd: number;
}

export type SalaryAdvanceEligibilityResult =
  | {
      eligible: true;
      accruedSalaryVnd: number;
      maxEligibleVnd: number;
      remainingEligibleVnd: number;
      accruedCapRatioPct: number;
    }
  | {
      eligible: false;
      accruedSalaryVnd: number;
      maxEligibleVnd: number;
      remainingEligibleVnd: number;
      accruedCapRatioPct: number;
      reason: string;
    };

/**
 * Pure Vietnam Salary Advance (Tạm ứng lương) eligibility calculator:
 * - Accrued salary = baseSalaryVnd * (clampedDayOfMonth / daysInMonth)
 * - Max eligible cap = floor(accruedSalary * capRatioPct / 100), rounded down to nearest 10,000 VND
 * - Remaining eligible = max(0, maxEligible - alreadyApprovedOrPendingVnd)
 */
export function evaluateSalaryAdvanceEligibility(
  input: SalaryAdvanceEligibilityInput,
): SalaryAdvanceEligibilityResult {
  const capPct = Math.max(10, Math.min(80, input.accruedCapRatioPct ?? 50));
  const clampedDaysInMonth = Math.max(28, Math.min(31, input.daysInMonth));
  const clampedDay = Math.max(1, Math.min(clampedDaysInMonth, input.dayOfMonth));

  const accruedSalaryVnd = Math.round((input.baseSalaryVnd * clampedDay) / clampedDaysInMonth);
  const rawMax = Math.floor((accruedSalaryVnd * capPct) / 100);
  const maxEligibleVnd = Math.floor(rawMax / 10_000) * 10_000;
  const remainingEligibleVnd = Math.max(0, maxEligibleVnd - input.alreadyApprovedOrPendingVnd);

  if (input.requestedAmountVnd <= 0) {
    return {
      eligible: false,
      accruedSalaryVnd,
      maxEligibleVnd,
      remainingEligibleVnd,
      accruedCapRatioPct: capPct,
      reason: 'Số tiền tạm ứng phải lớn hơn 0.',
    };
  }

  if (input.requestedAmountVnd > remainingEligibleVnd) {
    return {
      eligible: false,
      accruedSalaryVnd,
      maxEligibleVnd,
      remainingEligibleVnd,
      accruedCapRatioPct: capPct,
      reason: `Số tiền xin ứng (${input.requestedAmountVnd.toLocaleString('vi-VN')}đ) vượt quá hạn mức còn lại (${remainingEligibleVnd.toLocaleString('vi-VN')}đ, tối đa ${capPct}% lương tích lũy đến ngày ${clampedDay}/${clampedDaysInMonth}).`,
    };
  }

  return {
    eligible: true,
    accruedSalaryVnd,
    maxEligibleVnd,
    remainingEligibleVnd,
    accruedCapRatioPct: capPct,
  };
}
