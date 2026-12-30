import { describe, it, expect } from 'vitest';
import {
  evaluateContractExpiry,
  recommendNextContractType,
  validateEntityTransfer,
} from './contract-and-transfer';

describe('Core HR — Vietnam Contract Expiry & Entity Transfer', () => {
  it('classifies expiring contracts into <=7, <=15, <=30 day urgency buckets', () => {
    const today = new Date('2026-12-31T00:00:00.000Z');

    expect(evaluateContractExpiry('2027-01-05', today)).toEqual({
      daysRemaining: 5,
      urgency: 'CRITICAL_7D',
    });
    expect(evaluateContractExpiry('2027-01-12', today)).toEqual({
      daysRemaining: 12,
      urgency: 'WARNING_15D',
    });
    expect(evaluateContractExpiry('2027-01-25', today)).toEqual({
      daysRemaining: 25,
      urgency: 'NOTICE_30D',
    });
    expect(evaluateContractExpiry('2027-06-01', today)).toEqual({
      daysRemaining: 152,
      urgency: 'NONE',
    });
    expect(evaluateContractExpiry(null, today)).toEqual({
      daysRemaining: null,
      urgency: 'NONE',
    });
  });

  it('recommends INDEFINITE after two consecutive fixed-term contracts per Vietnam Labor Law', () => {
    expect(recommendNextContractType('PROBATION', 0)).toBe('FIXED_TERM_12M');
    expect(recommendNextContractType('FIXED_TERM_12M', 1)).toBe('FIXED_TERM_36M');
    expect(recommendNextContractType('FIXED_TERM_36M', 2)).toBe('INDEFINITE');
  });

  it('validates EntityTransfer stays within the same Enterprise and changes LegalEntity', () => {
    expect(
      validateEntityTransfer({
        employeeStatus: 'ACTIVE',
        fromEnterpriseId: 'ent-1',
        toEnterpriseId: 'ent-1',
        fromLegalEntityId: 'le-1',
        toLegalEntityId: 'le-2',
      }).valid,
    ).toBe(true);

    expect(
      validateEntityTransfer({
        employeeStatus: 'ACTIVE',
        fromEnterpriseId: 'ent-1',
        toEnterpriseId: 'ent-2',
        fromLegalEntityId: 'le-1',
        toLegalEntityId: 'le-3',
      }),
    ).toEqual({
      valid: false,
      reason: 'Không thể điều chuyển nhân sự xuyên Enterprise khác nhau.',
    });

    expect(
      validateEntityTransfer({
        employeeStatus: 'TERMINATED',
        fromEnterpriseId: 'ent-1',
        toEnterpriseId: 'ent-1',
        fromLegalEntityId: 'le-1',
        toLegalEntityId: 'le-2',
      }).valid,
    ).toBe(false);
  });
});
