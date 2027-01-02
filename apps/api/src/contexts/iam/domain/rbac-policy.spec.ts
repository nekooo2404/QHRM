import { describe, it, expect } from 'vitest';
import type { RequestContextActor } from '@qhrm/shared';
import { authorizeAction } from './rbac-policy';

const baseActor: RequestContextActor = {
  userId: 'u-1',
  email: 'hr@qtsgroup.vn',
  displayName: 'Nguyễn Minh Anh',
  role: 'ENTITY_HR_ADMIN',
  enterpriseId: 'ent-1',
  enterpriseSlug: 'qts-group',
  legalEntityId: 'le-1',
  allowedLegalEntityIds: ['le-1'],
  departmentId: 'dept-hr',
  employeeId: 'emp-1',
};

describe('RBAC & Data Scope Policy', () => {
  it('allows ENTITY_HR_ADMIN to write employees within an assigned LegalEntity', () => {
    const decision = authorizeAction(baseActor, 'employee:write', {
      enterpriseId: 'ent-1',
      legalEntityId: 'le-1',
    });
    expect(decision.allowed).toBe(true);
  });

  it('denies ENTITY_HR_ADMIN from writing employees in another LegalEntity of the same Enterprise', () => {
    const decision = authorizeAction(baseActor, 'employee:write', {
      enterpriseId: 'ent-1',
      legalEntityId: 'le-2',
    });
    expect(decision.allowed).toBe(false);
    expect(decision.guidedError?.code).toBe('FORBIDDEN_SCOPE');
    expect(decision.guidedError?.routeTo).toBe('COMPANY_OWNER');
  });

  it('separates PAYROLL_ADMIN and ENTITY_HR_ADMIN duties', () => {
    const hrPayroll = authorizeAction(baseActor, 'payroll:calculate', {
      enterpriseId: 'ent-1',
      legalEntityId: 'le-1',
    });
    expect(hrPayroll.allowed).toBe(false);

    const payrollActor: RequestContextActor = { ...baseActor, role: 'PAYROLL_ADMIN' };
    const payrollCalc = authorizeAction(payrollActor, 'payroll:calculate', {
      enterpriseId: 'ent-1',
      legalEntityId: 'le-1',
    });
    expect(payrollCalc.allowed).toBe(true);
  });

  it('allows TENANT_ADMIN (Company Owner) to transfer employees and run full payroll lifecycle', () => {
    const owner: RequestContextActor = {
      ...baseActor,
      role: 'TENANT_ADMIN',
      legalEntityId: null,
      allowedLegalEntityIds: ['le-1', 'le-2'],
    };
    const decision = authorizeAction(owner, 'employee:transfer', {
      enterpriseId: 'ent-1',
      legalEntityId: 'le-2',
    });
    expect(decision.allowed).toBe(true);
    expect(
      authorizeAction(owner, 'payroll:calculate', {
        enterpriseId: 'ent-1',
        legalEntityId: 'le-2',
      }).allowed,
    ).toBe(true);
    expect(
      authorizeAction(owner, 'payroll:review', {
        enterpriseId: 'ent-1',
        legalEntityId: 'le-2',
      }).allowed,
    ).toBe(true);
    expect(
      authorizeAction(owner, 'payroll:lock', {
        enterpriseId: 'ent-1',
        legalEntityId: 'le-2',
      }).allowed,
    ).toBe(true);
  });

  it('restricts LINE_MANAGER leave approval to their own Department', () => {
    const manager: RequestContextActor = {
      ...baseActor,
      role: 'LINE_MANAGER',
      departmentId: 'dept-eng',
    };
    expect(
      authorizeAction(manager, 'leave:approve', {
        enterpriseId: 'ent-1',
        legalEntityId: 'le-1',
        departmentId: 'dept-eng',
      }).allowed,
    ).toBe(true);

    expect(
      authorizeAction(manager, 'leave:approve', {
        enterpriseId: 'ent-1',
        legalEntityId: 'le-1',
        departmentId: 'dept-sales',
      }).allowed,
    ).toBe(false);
  });

  it('restricts EMPLOYEE payslip access strictly to self', () => {
    const employee: RequestContextActor = {
      ...baseActor,
      role: 'EMPLOYEE',
      employeeId: 'emp-42',
    };
    expect(
      authorizeAction(employee, 'payslip:read_self', {
        enterpriseId: 'ent-1',
        legalEntityId: 'le-1',
        employeeId: 'emp-42',
      }).allowed,
    ).toBe(true);

    expect(
      authorizeAction(employee, 'payslip:read_self', {
        enterpriseId: 'ent-1',
        legalEntityId: 'le-1',
        employeeId: 'emp-99',
      }).allowed,
    ).toBe(false);
  });
});
