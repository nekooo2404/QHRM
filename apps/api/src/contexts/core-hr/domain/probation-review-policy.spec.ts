import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROBATION_CRITERIA,
  computeOfficialContractDates,
  computeProbationScorePct,
  evaluateVietnamProbationCompliance,
} from './probation-review-policy';

describe('Wave 3 60-Day Probation Review Policy (VN Labor Code 2019)', () => {
  it('calculates weighted 5-point probation score percentage accurately', () => {
    // Hand calc: (4/5)*35 + (5/5)*25 + (4/5)*15 + (5/5)*15 + (4/5)*10 = 28 + 25 + 12 + 15 + 8 = 88%
    const scored = DEFAULT_PROBATION_CRITERIA.map((c, idx) => ({
      ...c,
      managerScore: idx === 1 || idx === 3 ? 5 : 4,
    }));
    expect(computeProbationScorePct(scored)).toBe(88);
  });

  it('evaluates 60-day BLLD 2019 window and computes official contract start/end dates', () => {
    const window60 = evaluateVietnamProbationCompliance({
      startDateIso: '2027-01-01',
      endDateIso: '2027-03-01',
      referenceDateIso: '2027-02-20',
    });
    expect(window60.totalProbationDays).toBe(60);
    expect(window60.exceeds60DayStandard).toBe(false);
    expect(window60.daysRemaining).toBe(9);
    expect(window60.isDueSoon).toBe(true);
    expect(window60.isOverdue).toBe(false);

    const fixed12 = computeOfficialContractDates({
      probationEndDateIso: '2027-03-01',
      contractType: 'FIXED_TERM_12M',
    });
    expect(fixed12).toEqual({
      startDate: '2027-03-02',
      endDate: '2028-03-01',
    });

    const indef = computeOfficialContractDates({
      probationEndDateIso: '2027-03-01',
      contractType: 'INDEFINITE',
    });
    expect(indef).toEqual({
      startDate: '2027-03-02',
      endDate: null,
    });
  });
});
