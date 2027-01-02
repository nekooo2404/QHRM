import { describe, it, expect } from 'vitest';
import {
  mapQhrmEventToSsoPayload,
  mapSiloSnapshotToEntitlement,
} from './sso-adapters';

describe('QHRM ↔ QTS SSO Anti-Corruption Layer Contracts', () => {
  it('maps QHRM domain identity events to QTS SSO HrmEventType enum values', () => {
    const base = {
      operationId: 'op-1001',
      tenantSlug: 'qts',
      employeeCode: 'NV-009',
      sourceVersion: 3,
      email: 'anh.nguyen@qtsgroup.vn',
      firstName: 'Anh',
      lastName: 'Nguyễn',
    };

    expect(mapQhrmEventToSsoPayload({ ...base, eventType: 'EMPLOYEE_CREATED' }).eventType).toBe('USER_CREATED');
    expect(mapQhrmEventToSsoPayload({ ...base, eventType: 'EMPLOYEE_UPDATED' }).eventType).toBe('USER_UPDATED');
    expect(mapQhrmEventToSsoPayload({ ...base, eventType: 'EMPLOYEE_TERMINATED' }).eventType).toBe('USER_DISABLED');
    expect(mapQhrmEventToSsoPayload({ ...base, eventType: 'EMPLOYEE_REACTIVATED' }).eventType).toBe('USER_ENABLED');
  });

  it('parses QTS SSO nested SiloEntitlementSnapshotResponse including commercial ceiling & owners', () => {
    const ssoResponse = {
      tenantId: 'feb4b96d-1001-4623-8d32-090cedc6be71',
      tenantSlug: 'qts',
      productCode: 'hrm',
      governanceMode: 'MULTI_APP_DELEGATED',
      activeProductCount: 2,
      productEnabled: true,
      enabledModules: ['CORE_HR', 'ATTENDANCE_LEAVE', 'PAYROLL', 'MULTI_ENTITY'],
      enabledFeatures: ['qhrm.directory', 'qhrm.payroll'],
      commercial: {
        commercialStatus: 'GRACE_PERIOD',
        seatLimit: 500,
        activeSeats: 42,
        expiresAt: '2027-06-01T00:00:00Z',
        graceEndsAt: '2027-06-08T00:00:00Z',
        allowedEmailDomains: ['qtsgroup.vn'],
      },
      companyOwner: {
        email: 'thaomn@qtsgroup.vn',
        subject: '419fb310-6325-4a8b-8ec6-a24a237cd5dd',
        fullName: 'Mai Thảo',
      },
      effectiveAppAdmins: [
        { email: 'thaomn@qtsgroup.vn', autoInherited: true },
        { email: 'hoabd@qtsgroup.vn', autoInherited: false },
      ],
    };

    const parsed = mapSiloSnapshotToEntitlement(ssoResponse, 'qts', 'hrm');
    expect(parsed.entitlement.tenantSlug).toBe('qts');
    expect(parsed.entitlement.productCode).toBe('hrm');
    expect(parsed.entitlement.subscriptionState).toBe('GRACE_PERIOD');
    expect(parsed.entitlement.seatLimit).toBe(500);
    expect(parsed.entitlement.allowedModules).toEqual([
      'CORE_HR',
      'ATTENDANCE_LEAVE',
      'PAYROLL',
      'MULTI_ENTITY',
    ]);
    expect(parsed.ownership.companyOwnerEmail).toBe('thaomn@qtsgroup.vn');
    expect(parsed.ownership.appAdminEmails).toEqual(['thaomn@qtsgroup.vn', 'hoabd@qtsgroup.vn']);
  });

  it('marks subscriptionState as SUSPENDED when productEnabled=false', () => {
    const parsed = mapSiloSnapshotToEntitlement(
      { tenantSlug: 'acme', productCode: 'hrm', productEnabled: false, commercial: { commercialStatus: 'ACTIVE' } },
      'acme',
      'hrm',
    );
    expect(parsed.entitlement.subscriptionState).toBe('SUSPENDED');
  });
});
