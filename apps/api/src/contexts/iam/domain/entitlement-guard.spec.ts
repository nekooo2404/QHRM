import { describe, it, expect } from 'vitest';
import type { EntitlementSnapshot } from '@qhrm/shared';
import { evaluateEntitlementCeiling } from './entitlement-guard';

const activeSnapshot: EntitlementSnapshot = {
  tenantSlug: 'qts-group',
  productCode: 'QHRM',
  governanceMode: 'MULTI_APP_DELEGATED',
  subscriptionState: 'ACTIVE',
  seatLimit: 50,
  activeSeats: 18,
  expiresAt: '2027-06-30T00:00:00.000Z',
  graceEndsAt: '2027-07-07T00:00:00.000Z',
  allowedModules: ['CORE_HR', 'ATTENDANCE_LEAVE', 'PAYROLL', 'MULTI_ENTITY'],
  allowedEmailDomains: ['qtsgroup.vn'],
};

describe('Entitlement Ceiling & Grace Period Guard', () => {
  it('permits actions on an entitled module while subscription is active', () => {
    const result = evaluateEntitlementCeiling({
      snapshot: activeSnapshot,
      requiredModule: 'PAYROLL',
      action: 'payroll:calculate',
      isMutation: true,
      actorRole: 'PAYROLL_ADMIN',
      now: new Date('2026-12-31T00:00:00.000Z'),
    });
    expect(result.allowed).toBe(true);
  });

  it('returns Guided Access Request routed to GLOBAL_ADMIN when Company Owner hits unsubscribed module', () => {
    const limited: EntitlementSnapshot = {
      ...activeSnapshot,
      allowedModules: ['CORE_HR', 'ATTENDANCE_LEAVE'],
    };
    const result = evaluateEntitlementCeiling({
      snapshot: limited,
      requiredModule: 'PAYROLL',
      action: 'payroll:calculate',
      isMutation: true,
      actorRole: 'TENANT_ADMIN',
      now: new Date('2026-12-31T00:00:00.000Z'),
    });
    expect(result.allowed).toBe(false);
    expect(result.guidedError?.code).toBe('ENTITLEMENT_REQUIRED');
    expect(result.guidedError?.routeTo).toBe('GLOBAL_ADMIN');
    expect(result.guidedError?.moduleCode).toBe('PAYROLL');
  });

  it('allows reads but blocks mutations once Enterprise passes Grace Period into READ_ONLY', () => {
    const pastGraceDate = new Date('2027-07-08T00:00:00.000Z');
    const readResult = evaluateEntitlementCeiling({
      snapshot: activeSnapshot,
      requiredModule: 'CORE_HR',
      action: 'employee:read',
      isMutation: false,
      actorRole: 'ENTITY_HR_ADMIN',
      now: pastGraceDate,
    });
    expect(readResult.allowed).toBe(true);

    const writeResult = evaluateEntitlementCeiling({
      snapshot: activeSnapshot,
      requiredModule: 'CORE_HR',
      action: 'employee:write',
      isMutation: true,
      actorRole: 'ENTITY_HR_ADMIN',
      now: pastGraceDate,
    });
    expect(writeResult.allowed).toBe(false);
    expect(writeResult.guidedError?.code).toBe('SUBSCRIPTION_READ_ONLY');
  });

  it('blocks new employee creation when seatLimit is reached', () => {
    const fullSeats: EntitlementSnapshot = { ...activeSnapshot, seatLimit: 18, activeSeats: 18 };
    const result = evaluateEntitlementCeiling({
      snapshot: fullSeats,
      requiredModule: 'CORE_HR',
      action: 'employee:create',
      isMutation: true,
      consumesSeat: true,
      actorRole: 'TENANT_ADMIN',
      now: new Date('2026-12-31T00:00:00.000Z'),
    });
    expect(result.allowed).toBe(false);
    expect(result.guidedError?.code).toBe('ENTITLEMENT_REQUIRED');
  });
});
