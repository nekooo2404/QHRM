import type { ContractType } from '@qhrm/shared';

export type ContractExpiryUrgency = 'EXPIRED' | 'CRITICAL_7D' | 'WARNING_15D' | 'NOTICE_30D' | 'NONE';

export interface ContractExpiryAssessment {
  daysRemaining: number | null;
  urgency: ContractExpiryUrgency;
}

export function evaluateContractExpiry(
  endDateIso: string | null,
  referenceDate: Date,
): ContractExpiryAssessment {
  if (!endDateIso) {
    return { daysRemaining: null, urgency: 'NONE' };
  }

  const endMs = Date.UTC(
    Number(endDateIso.slice(0, 4)),
    Number(endDateIso.slice(5, 7)) - 1,
    Number(endDateIso.slice(8, 10)),
  );
  const refMs = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate(),
  );
  const daysRemaining = Math.floor((endMs - refMs) / (1000 * 60 * 60 * 24));

  if (daysRemaining < 0) return { daysRemaining, urgency: 'EXPIRED' };
  if (daysRemaining <= 7) return { daysRemaining, urgency: 'CRITICAL_7D' };
  if (daysRemaining <= 15) return { daysRemaining, urgency: 'WARNING_15D' };
  if (daysRemaining <= 30) return { daysRemaining, urgency: 'NOTICE_30D' };
  return { daysRemaining, urgency: 'NONE' };
}

export function recommendNextContractType(
  currentType: ContractType,
  priorFixedTermCount: number,
): ContractType {
  if (currentType === 'PROBATION') return 'FIXED_TERM_12M';
  if (currentType === 'INDEFINITE') return 'INDEFINITE';
  if (priorFixedTermCount >= 2) return 'INDEFINITE';
  return 'FIXED_TERM_36M';
}

export interface ContractRenewalValidationInput {
  employeeStatus: 'ACTIVE' | 'TERMINATED' | 'ON_LEAVE';
  currentContractType: ContractType | null;
  currentPriorFixedTermCount: number;
  nextContractType: ContractType;
  startDate: string;
  endDate: string | null;
}

export type ContractRenewalValidationResult =
  | { valid: true; nextPriorFixedTermCount: number; normalizedEndDate: string | null }
  | { valid: false; reason: string };

/**
 * Bộ luật Lao động Việt Nam 2019 — Điều 20 Khoản 2:
 * Khi hợp đồng lao động xác định thời hạn hết hạn mà người lao động vẫn tiếp tục làm việc,
 * chỉ được ký thêm tối đa 01 lần (tổng cộng tối đa 02 lần HĐ xác định thời hạn liên tiếp);
 * sau đó bắt buộc chuyển sang Hợp đồng không xác định thời hạn (INDEFINITE).
 */
export function validateContractRenewal(
  input: ContractRenewalValidationInput,
): ContractRenewalValidationResult {
  if (input.employeeStatus !== 'ACTIVE') {
    return { valid: false, reason: 'Chỉ có thể tái ký hợp đồng cho nhân sự đang ACTIVE.' };
  }

  const isCurrentFixed =
    input.currentContractType === 'FIXED_TERM_12M' ||
    input.currentContractType === 'FIXED_TERM_36M';
  const isNextFixed =
    input.nextContractType === 'FIXED_TERM_12M' ||
    input.nextContractType === 'FIXED_TERM_36M';

  // Prior fixed-term count already includes the current contract if fixed-term (at least 1)
  const effectiveFixedCount = isCurrentFixed
    ? Math.max(1, input.currentPriorFixedTermCount)
    : input.currentPriorFixedTermCount;

  if (effectiveFixedCount >= 2 && isNextFixed) {
    return {
      valid: false,
      reason:
        'Theo Điều 20 BLLĐ 2019, nhân sự đã ký đủ 2 lần HĐLĐ xác định thời hạn liên tiếp — lần tái ký này bắt buộc phải là Hợp đồng không xác định thời hạn (INDEFINITE).',
    };
  }

  if (input.currentContractType === 'INDEFINITE' && input.nextContractType !== 'INDEFINITE') {
    return {
      valid: false,
      reason: 'Không thể hạ cấp Hợp đồng không xác định thời hạn xuống hợp đồng có thời hạn.',
    };
  }

  if (input.nextContractType === 'INDEFINITE') {
    return {
      valid: true,
      nextPriorFixedTermCount: effectiveFixedCount,
      normalizedEndDate: null,
    };
  }

  if (!input.endDate) {
    return {
      valid: false,
      reason: 'Hợp đồng thử việc hoặc xác định thời hạn bắt buộc phải có ngày kết thúc (endDate).',
    };
  }

  if (input.endDate <= input.startDate) {
    return {
      valid: false,
      reason: 'Ngày kết thúc hợp đồng phải lớn hơn ngày bắt đầu.',
    };
  }

  return {
    valid: true,
    nextPriorFixedTermCount: isNextFixed ? effectiveFixedCount + 1 : effectiveFixedCount,
    normalizedEndDate: input.endDate,
  };
}

export interface EntityTransferValidationInput {
  employeeStatus: 'ACTIVE' | 'TERMINATED' | 'ON_LEAVE';
  fromEnterpriseId: string;
  toEnterpriseId: string;
  fromLegalEntityId: string;
  toLegalEntityId: string;
}

export function validateEntityTransfer(
  input: EntityTransferValidationInput,
): { valid: true } | { valid: false; reason: string } {
  if (input.fromEnterpriseId !== input.toEnterpriseId) {
    return { valid: false, reason: 'Không thể điều chuyển nhân sự xuyên Enterprise khác nhau.' };
  }
  if (input.employeeStatus !== 'ACTIVE') {
    return { valid: false, reason: 'Chỉ có thể điều chuyển nhân sự đang ở trạng thái ACTIVE.' };
  }
  if (input.fromLegalEntityId === input.toLegalEntityId) {
    return { valid: false, reason: 'Pháp nhân đích phải khác Pháp nhân hiện tại.' };
  }
  return { valid: true };
}
