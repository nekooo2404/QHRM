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
