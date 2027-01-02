import { describe, expect, it } from 'vitest';
import { evaluateSalaryAdvanceEligibility } from './salary-advance';

describe('Salary Advance Eligibility & 50% Accrued Cap (Wave 2)', () => {
  it('calculates exact accrued salary and 50% cap rounded down to 10,000 VND', () => {
    // Base 20,000,000 on day 15 of 30-day month -> accrued = 10,000,000 -> 50% cap = 5,000,000
    const ok = evaluateSalaryAdvanceEligibility({
      baseSalaryVnd: 20_000_000,
      dayOfMonth: 15,
      daysInMonth: 30,
      accruedCapRatioPct: 50,
      alreadyApprovedOrPendingVnd: 0,
      requestedAmountVnd: 4_500_000,
    });
    expect(ok.eligible).toBe(true);
    expect(ok.accruedSalaryVnd).toBe(10_000_000);
    expect(ok.maxEligibleVnd).toBe(5_000_000);
    expect(ok.remainingEligibleVnd).toBe(5_000_000);
  });

  it('blocks advance exceeding remaining cap after prior approved advances in same month', () => {
    const denied = evaluateSalaryAdvanceEligibility({
      baseSalaryVnd: 20_000_000,
      dayOfMonth: 15,
      daysInMonth: 30,
      accruedCapRatioPct: 50,
      alreadyApprovedOrPendingVnd: 3_000_000,
      requestedAmountVnd: 2_500_000,
    });
    expect(denied.eligible).toBe(false);
    expect(denied.remainingEligibleVnd).toBe(2_000_000);
  });
});
