import type { KpiGrade, KpiGradeMultipliers } from '@qhrm/shared';

export interface KpiWeightedItem {
  weightPct: number;
  selfScore?: number | null;
  managerScore?: number | null;
}

export const DEFAULT_KPI_GRADE_MULTIPLIERS: KpiGradeMultipliers = {
  S: 1.5,
  A: 1.2,
  B: 1.0,
  C: 0.5,
  D: 0,
};

export const DEFAULT_KPI_TEMPLATE_ITEMS = [
  {
    title: 'Hoàn thành mục tiêu công việc & KPI chuyên môn chính',
    metricUnit: '%',
    targetValue: '100%',
    weightPct: 50,
  },
  {
    title: 'Chất lượng đầu ra & tiến độ bàn giao đúng hạn',
    metricUnit: '%',
    targetValue: '>= 95% đúng hạn',
    weightPct: 25,
  },
  {
    title: 'Phối hợp liên phòng ban & hỗ trợ nội bộ / khách hàng',
    metricUnit: 'điểm',
    targetValue: '>= 85/100',
    weightPct: 15,
  },
  {
    title: 'Tuân thủ quy trình, nội quy & kỷ luật chấm công',
    metricUnit: 'điểm',
    targetValue: '100% tuân thủ',
    weightPct: 10,
  },
] as const;

export function assertKpiWeightsSumTo100(items: Array<{ weightPct: number }>): void {
  if (items.length === 0) {
    throw new Error('Phiếu đánh giá KPI phải có ít nhất 1 mục tiêu.');
  }
  const total = items.reduce((sum, item) => sum + Number(item.weightPct || 0), 0);
  if (total !== 100) {
    throw new Error(`Tổng tỷ trọng các mục tiêu KPI phải bằng 100% (hiện tại: ${total}%).`);
  }
}

export function computeWeightedKpiScore(
  items: KpiWeightedItem[],
  field: 'selfScore' | 'managerScore',
): number {
  assertKpiWeightsSumTo100(items);
  let weighted = 0;
  for (const item of items) {
    const raw = Number(item[field] ?? 0);
    const clamped = Math.max(0, Math.min(100, Number.isFinite(raw) ? raw : 0));
    weighted += (clamped * item.weightPct) / 100;
  }
  return Math.round(weighted * 100) / 100;
}

export function classifyKpiGrade(finalScore: number): KpiGrade {
  if (finalScore >= 90) return 'S';
  if (finalScore >= 80) return 'A';
  if (finalScore >= 65) return 'B';
  if (finalScore >= 50) return 'C';
  return 'D';
}

export function calculateRecommendedKpiBonus(input: {
  baseSalaryVnd: number;
  defaultBonusBasePct: number;
  finalScore: number;
  gradeMultipliers?: Partial<KpiGradeMultipliers> | null;
}): {
  grade: KpiGrade;
  multiplier: number;
  basePoolVnd: number;
  recommendedBonusVnd: number;
} {
  const grade = classifyKpiGrade(input.finalScore);
  const multipliers: KpiGradeMultipliers = {
    ...DEFAULT_KPI_GRADE_MULTIPLIERS,
    ...(input.gradeMultipliers ?? {}),
  };
  const multiplier = Number(multipliers[grade] ?? 0);
  const baseSalary = Math.max(0, Number(input.baseSalaryVnd || 0));
  const basePct = Math.max(0, Number(input.defaultBonusBasePct || 0));
  const basePoolVnd = Math.round((baseSalary * basePct) / 100);
  const rawBonus = basePoolVnd * multiplier;
  // Round to nearest 1,000 VND for clean Vietnam payroll slips
  const recommendedBonusVnd = Math.round(rawBonus / 1000) * 1000;

  return {
    grade,
    multiplier,
    basePoolVnd,
    recommendedBonusVnd,
  };
}
