import type { EntitlementSnapshot, HrmIdentityEventPayload } from '@qhrm/shared';

export interface SsoPushResult {
  outcome: 'PROCESSED' | 'IGNORED_STALE' | 'THROTTLED' | 'FAILED';
  retryAfterSeconds?: number;
  error?: string;
}

export interface SsoAccessRequestInput {
  tenantSlug: string;
  requesterEmail: string;
  moduleCode: string;
  action: string;
  reason: string;
  routeTo: 'COMPANY_OWNER' | 'APP_ADMIN' | 'GLOBAL_ADMIN';
}

export interface SsoIntegrationPort {
  readonly mode: 'live' | 'local';
  pushIdentityEvent(
    payload: HrmIdentityEventPayload,
    idempotencyKey: string,
    hmacSecretOverride?: string,
  ): Promise<SsoPushResult>;
  fetchEntitlementSnapshot(tenantSlug: string, productCode: string): Promise<EntitlementSnapshot>;
  submitAccessRequest(input: SsoAccessRequestInput): Promise<{ id: string; status: string }>;
}

export const SSO_INTEGRATION_PORT = Symbol('SSO_INTEGRATION_PORT');
