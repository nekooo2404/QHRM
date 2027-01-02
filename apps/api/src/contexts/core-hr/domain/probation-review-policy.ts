import type { ProbationCriterionScore } from '@qhrm/shared';

export const DEFAULT_PROBATION_CRITERIA: ProbationCriterionScore[] = [
  { key: 'professional_skill', label: 'Năng lực chuyên môn & nghiệp vụ', weightPct: 35, selfScore: null, managerScore: null },
  { key: 'delivery_quality', label: 'Tiến độ & chất lượng bàn giao công việc', weightPct: 25, selfScore: null, managerScore: null },
  { key: 'teamwork_culture', label: 'Phối hợp đội nhóm & phù hợp văn hóa QTS', weightPct: 15, selfScore: null, managerScore: null },
  { key: 'discipline_compliance', label: 'Kỷ luật, tác phong & tuân thủ quy định', weightPct: 15, selfScore: null, managerScore: null },
  { key: 'growth_potential', label: 'Tinh thần chủ động & tiềm năng phát triển', weightPct: 10, selfScore: null, managerScore: null },
];

export function computeProbationScorePct(criteria: ProbationCriterionScore[]): number {
  const totalWeight = criteria.reduce((sum, c) => sum + Number(c.weightPct || 0), 0);
  if (totalWeight <= 0) return 0;

  let weightedSum = 0;
  for (const c of criteria) {
    const score = Math.max(0, Math.min(5, Number(c.managerScore ?? 0)));
    weightedSum += (score / 5) * 100 * c.weightPct;
  }
  return Math.round((weightedSum / totalWeight) * 100) / 100;
}

export function evaluateVietnamProbationCompliance(input: {
  startDateIso: string;
  endDateIso: string;
  referenceDateIso: string;
}): {
  totalProbationDays: number;
  daysElapsed: number;
  daysRemaining: number;
  exceeds60DayStandard: boolean;
  isDueSoon: boolean;
  isOverdue: boolean;
} {
  const msPerDay = 86_400_000;
  const start = new Date(`${input.startDateIso}T00:00:00Z`).getTime();
  const end = new Date(`${input.endDateIso}T00:00:00Z`).getTime();
  const ref = new Date(`${input.referenceDateIso}T00:00:00Z`).getTime();

  const totalProbationDays = Math.max(1, Math.round((end - start) / msPerDay) + 1);
  const daysElapsed = Math.max(0, Math.round((ref - start) / msPerDay) + 1);
  const daysRemaining = Math.round((end - ref) / msPerDay);

  return {
    totalProbationDays,
    daysElapsed,
    daysRemaining,
    exceeds60DayStandard: totalProbationDays > 60,
    isDueSoon: daysRemaining >= 0 && daysRemaining <= 14,
    isOverdue: daysRemaining < 0,
  };
}

export function computeOfficialContractDates(input: {
  probationEndDateIso: string;
  contractType: 'FIXED_TERM_12M' | 'FIXED_TERM_36M' | 'INDEFINITE';
}): { startDate: string; endDate: string | null } {
  const start = new Date(`${input.probationEndDateIso}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() + 1);
  const startDate = start.toISOString().slice(0, 10);

  if (input.contractType === 'INDEFINITE') {
    return { startDate, endDate: null };
  }

  const months = input.contractType === 'FIXED_TERM_36M' ? 36 : 12;
  const end = new Date(start.getTime());
  end.setUTCMonth(end.getUTCMonth() + months);
  end.setUTCDate(end.getUTCDate() - 1);

  return {
    startDate,
    endDate: end.toISOString().slice(0, 10),
  };
}
