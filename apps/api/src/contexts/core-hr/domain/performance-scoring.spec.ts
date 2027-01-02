import { describe, expect, it } from 'vitest';
import {
  assertKpiWeightsSumTo100,
  calculateRecommendedKpiBonus,
  classifyKpiGrade,
  computeWeightedKpiScore,
} from './performance-scoring';

describe('Wave 3 KPI Performance Scoring & Bonus Multiplier Engine', () => {
  it('computes exact weighted score and rejects weights not summing to 100%', () => {
    expect(() => assertKpiWeightsSumTo100([{ weightPct: 60 }, { weightPct: 30 }])).toThrow(/100%/);

    // Hand calculation: 95*0.5 + 88*0.25 + 90*0.15 + 100*0.10 = 47.5 + 22 + 13.5 + 10 = 93.0
    const score = computeWeightedKpiScore(
      [
        { weightPct: 50, managerScore: 95 },
        { weightPct: 25, managerScore: 88 },
        { weightPct: 15, managerScore: 90 },
        { weightPct: 10, managerScore: 100 },
      ],
      'managerScore',
    );
    expect(score).toBe(93);
    expect(classifyKpiGrade(score)).toBe('S');
  });

  it('classifies all 5 enterprise grades and computes VND bonus rounded to 1,000 VND', () => {
    expect(classifyKpiGrade(90)).toBe('S');
    expect(classifyKpiGrade(80)).toBe('A');
    expect(classifyKpiGrade(65)).toBe('B');
    expect(classifyKpiGrade(50)).toBe('C');
    expect(classifyKpiGrade(49.9)).toBe('D');

    // Hand calculation: baseSalary 20,000,000 * 15% = 3,000,000 basePool
    // Grade A (score 84) -> multiplier 1.2 -> 3,600,000 VND
    const gradeA = calculateRecommendedKpiBonus({
      baseSalaryVnd: 20_000_000,
      defaultBonusBasePct: 15,
      finalScore: 84,
    });
    expect(gradeA).toEqual({
      grade: 'A',
      multiplier: 1.2,
      basePoolVnd: 3_000_000,
      recommendedBonusVnd: 3_600_000,
    });

    // Grade D -> multiplier 0 -> 0 VND
    const gradeD = calculateRecommendedKpiBonus({
      baseSalaryVnd: 25_000_000,
      defaultBonusBasePct: 20,
      finalScore: 42,
    });
    expect(gradeD.grade).toBe('D');
    expect(gradeD.recommendedBonusVnd).toBe(0);
  });
});
