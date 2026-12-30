import type { HrmIdentityEventPayload } from '@qhrm/shared';

export interface IdentityProfileState {
  employeeCode: string;
  email: string;
  firstName: string;
  lastName: string;
  status: 'ACTIVE' | 'TERMINATED';
  sourceVersion: number;
}

export interface IdentityReconcileResult {
  outcome: 'APPLIED' | 'IGNORED_STALE';
  nextState: IdentityProfileState;
}

/**
 * Single IdentityLifecycle reconciliation seam (ADR-0002):
 * Enforces monotonic sourceVersion Last-Write-Wins between QHrm and SSO Core HRM.
 */
export function reconcileIdentityEvent(
  current: IdentityProfileState | null,
  incoming: HrmIdentityEventPayload,
): IdentityReconcileResult {
  if (current && incoming.sourceVersion <= current.sourceVersion) {
    return { outcome: 'IGNORED_STALE', nextState: current };
  }

  const nextStatus: 'ACTIVE' | 'TERMINATED' =
    incoming.eventType === 'EMPLOYEE_TERMINATED' ? 'TERMINATED' : 'ACTIVE';

  return {
    outcome: 'APPLIED',
    nextState: {
      employeeCode: incoming.employeeCode,
      email: incoming.email || current?.email || '',
      firstName: incoming.firstName || current?.firstName || '',
      lastName: incoming.lastName || current?.lastName || '',
      status: nextStatus,
      sourceVersion: incoming.sourceVersion,
    },
  };
}
