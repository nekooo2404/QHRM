import { describe, it, expect } from 'vitest';
import { computeHrmSignature, verifyHrmSignature } from './sso-hmac';
import { reconcileIdentityEvent } from './identity-lifecycle';

describe('SSO HMAC & IdentityLifecycle LWW', () => {
  it('computes and verifies per-tenant HMAC-SHA256 signatures using timing-safe comparison', () => {
    const body = JSON.stringify({ tenantSlug: 'qts-group', employeeCode: 'NV-001', sourceVersion: 2 });
    const sig = computeHrmSignature(body, 'tenant-secret-123');

    expect(verifyHrmSignature(body, sig, 'tenant-secret-123')).toBe(true);
    expect(verifyHrmSignature(body, sig, 'wrong-secret')).toBe(false);
    expect(verifyHrmSignature(body + ' ', sig, 'tenant-secret-123')).toBe(false);
  });

  it('applies newer sourceVersion events and ignores stale or duplicate versions', () => {
    const current = {
      employeeCode: 'NV-001',
      email: 'anh.nguyen@qtsgroup.vn',
      firstName: 'Minh Anh',
      lastName: 'Nguyễn',
      status: 'ACTIVE' as const,
      sourceVersion: 3,
    };

    const stale = reconcileIdentityEvent(current, {
      operationId: 'op-1',
      tenantSlug: 'qts-group',
      employeeCode: 'NV-001',
      sourceVersion: 3,
      eventType: 'EMPLOYEE_UPDATED',
      email: 'old@qtsgroup.vn',
      firstName: 'Old',
      lastName: 'Name',
    });
    expect(stale.outcome).toBe('IGNORED_STALE');
    expect(stale.nextState.email).toBe('anh.nguyen@qtsgroup.vn');

    const fresh = reconcileIdentityEvent(current, {
      operationId: 'op-2',
      tenantSlug: 'qts-group',
      employeeCode: 'NV-001',
      sourceVersion: 4,
      eventType: 'EMPLOYEE_TERMINATED',
      email: 'anh.nguyen@qtsgroup.vn',
      firstName: 'Minh Anh',
      lastName: 'Nguyễn',
    });
    expect(fresh.outcome).toBe('APPLIED');
    expect(fresh.nextState.status).toBe('TERMINATED');
    expect(fresh.nextState.sourceVersion).toBe(4);
  });
});
